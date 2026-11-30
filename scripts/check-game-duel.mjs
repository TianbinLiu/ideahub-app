#!/usr/bin/env node
// 构建门禁：创意对对碰的**卡组模型 / 校验 / 抽牌**（src/studio/game/duel/draft.ts）正反例实跑（2026-11-29）。
//
// ★★ 为什么要它：这一层的错全是「零报错」的 ——
//     · 39 张的卡组照样进匹配 ⇒ 第 6 段抽到一半没牌了，界面上只是"这一段只有 3 张"；
//     · 首段没凑成 1 场景 + 2 人物 + 2 道具 ⇒ 开局桌面天然缺人 / 缺景，玩家以为是自己卡组组错了；
//     · 同一张卡在第 1 段和第 4 段各出现一次 ⇒ 卡组里那张卡被"用了两次"，而任何地方都不报错；
//     · 保底卡补了却忘了标 fallback ⇒ 界面上「空白地图」看起来像玩家自己带的卡；
//     · 抽牌用 Math.random ⇒ 断线重连 / 回放换个手牌，同一个 seed 复现不出来。
//   这些只有拿正反例跑才看得见。
// ★ 一条规则都不在这里重写：直接 import 线上那份 draft.ts（Node 只剥类型，所以它零运行时依赖）。
// ★ 随机源用 rules.createRng（与对局同一个 mulberry32）：检查脚本与线上共用一套"同 seed 同顺序"。
//
// 用法：node scripts/check-game-duel.mjs
import path from "node:path";
import url from "node:url";

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const D = await import(url.pathToFileURL(path.join(root, "src/studio/game/duel/draft.ts")).href);
const R = await import(url.pathToFileURL(path.join(root, "src/studio/game/rules.ts")).href);

const problems = [];
let positive = 0;
let negative = 0;
const show = (v) => JSON.stringify(v);
const fail = (msg) => problems.push(msg);
const eq = (label, got, want) => {
  positive += 1;
  if (show(got) !== show(want)) fail(`${label}\n      want ${show(want)}\n      got  ${show(got)}`);
};
const ok = (label, cond) => {
  positive += 1;
  if (!cond) fail(`${label}：期待成立，实际是假`);
};
/** 反例：期待被判不合法，而且原因码要说对（原因错 = 界面会说错话） */
const rejects = (label, check, code) => {
  negative += 1;
  if (!check || check.ok) {
    fail(`${label}：本该被判不合法（${code}），却通过了 —— 这类错误的形状是"39 张也能开局"`);
    return;
  }
  const first = check.issues[0]?.code;
  if (first !== code) fail(`${label}：第一条原因不对，want ${code}，got ${first}（全部：${check.issues.map((i) => i.code).join(",")}）`);
};
const hasIssue = (label, check, code) => {
  positive += 1;
  if (!check.issues.some((i) => i.code === code)) fail(`${label}：原因列表里没有 ${code}（got ${check.issues.map((i) => i.code).join(",")}）`);
};
const throwsNot = (label, fn) => {
  negative += 1;
  let out;
  try {
    out = fn();
  } catch (e) {
    fail(`${label}：不该抛，却抛了 ${e?.message ?? e}`);
    return null;
  }
  positive += 1;
  return out;
};

// ────────────────────────────── 造卡 / 造组 ──────────────────────────────
const cards = [];
let seq = 0;
const mk = (type, n = 1) => Array.from({ length: n }, () => {
  seq += 1;
  const id = `card_${type}_${seq}`;
  cards.push({ id, type });
  return id;
});
const deckOf = (ids, name = "测试卡组", id = "deck_test") => D.duelDeckOf({ id, name, cardIds: ids });
const validIds = () => [...mk("scene", 3), ...mk("character", 5), ...mk("prop", 34)]; // 42 张
const draw = (ids, seed = 7, fallbacks) =>
  D.drawDuelDraft({ deck: { cardIds: ids }, cards, rng: R.createRng(seed), ...(fallbacks ? { fallbacks } : {}) });

// ────────────────────────────── 0. 常量（主人定的数只有一份） ──────────────────────────────
{
  eq("6 段", D.DUEL_SEGMENTS, 6);
  eq("每段 5 张", D.DUEL_SEGMENT_SIZE, 5);
  eq("卡组 40~50 张", [D.DUEL_DECK_MIN_CARDS, D.DUEL_DECK_MAX_CARDS], [40, 50]);
  eq("人物卡 ≥3、场景卡 ≥1", [D.DUEL_MIN_CHARACTERS, D.DUEL_MIN_SCENES], [3, 1]);
  eq("首段形状 = 1 场景 + 2 人物 + 2 道具", D.DUEL_FIRST_SEGMENT_SHAPE, ["scene", "character", "character", "prop", "prop"]);
  eq("三张保底卡各是什么卡种", D.DUEL_FALLBACK_KINDS, {
    [D.DUEL_FALLBACK_IDS.scene]: "scene",
    [D.DUEL_FALLBACK_IDS.character]: "character",
    [D.DUEL_FALLBACK_IDS.prop]: "prop",
  });
  eq("默认保底卡就是那三张", D.DEFAULT_FALLBACKS, D.DUEL_FALLBACK_IDS);
  ok("三张保底卡 id 互不相同", new Set(Object.values(D.DUEL_FALLBACK_IDS)).size === 3);
}

// ────────────────────────────── 1. 卡种映射（背景 / 风格不参与） ──────────────────────────────
{
  eq("人物 / 场景 / 道具原样认", [D.duelKindOf("character"), D.duelKindOf("scene"), D.duelKindOf("prop")], ["character", "scene", "prop"]);
  eq("背景卡 / 风格卡 / 垃圾值都不参与", [D.duelKindOf("background"), D.duelKindOf("style"), D.duelKindOf(""), D.duelKindOf(undefined)], [null, null, null, null]);
}

// ────────────────────────────── 2. 卡组构造 ──────────────────────────────
{
  const source = { id: "d1", name: "夜航", cardIds: ["a", "b"] };
  const deck = D.duelDeckOf(source);
  eq("卡组模型 = id / 名字 / 卡 id 列表 / 总张数", deck, { id: "d1", name: "夜航", cardIds: ["a", "b"], total: 2 });
  source.cardIds.push("c");
  eq("构造时拷一份（外面再改不影响这一份）", deck.cardIds, ["a", "b"]);
  eq("缺 cardIds 的老数据当空组", D.duelDeckOf({ id: "d2", name: "空", cardIds: undefined }).total, 0);
}

// ────────────────────────────── 3. 卡组合法性（正例） ──────────────────────────────
{
  const ids = validIds();
  const check = D.validateDuelDeck({ cardIds: ids }, cards);
  ok("42 张（3 场景 / 5 人物 / 34 道具）合法", check.ok);
  eq("统计按卡种给", check.counts, { character: 5, scene: 3, prop: 34, total: 42 });
  eq("合法时原因列表是空的", check.issues, []);

  const min = [...mk("scene", 1), ...mk("character", 3), ...mk("prop", 36)];
  ok("40 张刚好合法（下限含）", D.validateDuelDeck({ cardIds: min }, cards).ok);
  const max = [...mk("scene", 1), ...mk("character", 3), ...mk("prop", 46)];
  ok("50 张刚好合法（上限含）", D.validateDuelDeck({ cardIds: max }, cards).ok);
  const noProps = [...mk("scene", 1), ...mk("character", 39)];
  ok("道具 0 张也合法（「道具不限」= 可以一张都没有，首段由保底卡补）", D.validateDuelDeck({ cardIds: noProps }, cards).ok);
}

// ────────────────────────────── 4. 卡组合法性（反例：每个原因码各一条） ──────────────────────────────
{
  rejects("空卡组", D.validateDuelDeck({ cardIds: [] }, cards), "empty-deck");
  eq("空卡组只报一条（不叠「人物不够」「场景不够」）", D.validateDuelDeck({ cardIds: [] }, cards).issues.length, 1);

  const few = [...mk("scene", 1), ...mk("character", 3), ...mk("prop", 35)]; // 39
  const fewCheck = D.validateDuelDeck({ cardIds: few }, cards);
  rejects("39 张", fewCheck, "count-too-few");
  eq("39 张：need 40 / actual 39", [fewCheck.issues[0].need, fewCheck.issues[0].actual], [40, 39]);

  const many = [...mk("scene", 1), ...mk("character", 3), ...mk("prop", 47)]; // 51
  const manyCheck = D.validateDuelDeck({ cardIds: many }, cards);
  rejects("51 张", manyCheck, "count-too-many");
  eq("51 张：need 50 / actual 51", [manyCheck.issues[0].need, manyCheck.issues[0].actual], [50, 51]);

  const twoChars = [...mk("scene", 1), ...mk("character", 2), ...mk("prop", 37)]; // 40
  const twoCheck = D.validateDuelDeck({ cardIds: twoChars }, cards);
  rejects("人物只有 2 个", twoCheck, "characters-too-few");
  eq("人物不够：need 3 / actual 2", [twoCheck.issues[0].need, twoCheck.issues[0].actual], [3, 2]);

  const noScene = [...mk("character", 4), ...mk("prop", 36)]; // 40
  rejects("场景一张都没有", D.validateDuelDeck({ cardIds: noScene }, cards), "scenes-too-few");

  const base = validIds();
  const dup = [...base, base[0]]; // 42 + 重复一张
  const dupCheck = D.validateDuelDeck({ cardIds: dup }, cards);
  rejects("同一张卡出现两次", dupCheck, "duplicate-card");
  eq("重复卡：去重后按 42 张算（不是 43）", dupCheck.counts.total, 42);
  eq("重复卡原因带上那张 id", dupCheck.issues[0].cardIds, [base[0]]);

  const unknownIds = [...base.slice(0, 41), "card_ghost"];
  const unknownCheck = D.validateDuelDeck({ cardIds: unknownIds }, cards);
  rejects("卡库里没有这张卡（被删了 / 别人的）", unknownCheck, "unknown-card");
  eq("unknown 原因带 id", unknownCheck.issues[0].cardIds, ["card_ghost"]);

  const bg = mk("background", 1)[0];
  const st = mk("style", 1)[0];
  const mixed = [...base.slice(0, 40), bg, st];
  const mixedCheck = D.validateDuelDeck({ cardIds: mixed }, cards);
  rejects("背景卡 / 风格卡混进来", mixedCheck, "unsupported-kind");
  eq("不参与的卡不计进张数（42 张里只有 40 张参与）", mixedCheck.counts.total, 40);
  eq("不参与的卡 id 都列出来", mixedCheck.issues[0].cardIds, [bg, st]);
  const shortMixed = [...base.slice(0, 39), bg]; // 39 张参与 + 1 张背景
  const shortMixedCheck = D.validateDuelDeck({ cardIds: shortMixed }, cards);
  ok("同一份卡组同时有多条原因时全部都报", !shortMixedCheck.ok && shortMixedCheck.issues.length >= 2);
  ok("排在前面的永远是「这张卡本身有问题」（认不出 / 不参与 / 重复），再轮到张数与卡种下限", shortMixedCheck.issues[0].code === "unsupported-kind");
  hasIssue("39 张 + 1 张背景卡：张数原因也在列表里", shortMixedCheck, "count-too-few");
}

// ────────────────────────────── 5. 抽牌（正例：42 张的卡组） ──────────────────────────────
{
  const ids = validIds();
  const draft = draw(ids);
  eq("6 段", draft.segments.length, D.DUEL_SEGMENTS);
  ok("每段 5 张", draft.segments.every((s) => s.cards.length === D.DUEL_SEGMENT_SIZE));
  eq("第 1 段 = 1 场景 + 2 人物 + 2 道具", D.draftKindCounts(draft.segments[0]), { character: 2, scene: 1, prop: 2, total: 5 });
  eq("第 1 段的顺序就是形状表（界面按它画）", draft.segments[0].cards.map((c) => c.kind), ["scene", "character", "character", "prop", "prop"]);
  const all = draft.segments.flatMap((s) => s.cards);
  eq("一局抽 30 张", all.length, 30);
  eq("全部来自卡组（没有保底）", draft.fallbackCount, 0);
  eq("realCount = 30 / unused = 12", [draft.realCount, draft.unusedCount], [30, 12]);
  eq("deckTotal = 42", draft.deckTotal, 42);
  eq("同一张卡整局只出现一次", new Set(all.map((c) => c.id)).size, 30);
  ok("没有任何一张 fallback", all.every((c) => c.fallback === false));
  ok("全部 id 都真的在卡组里", all.every((c) => ids.includes(c.id)));

  // 可复现：同 seed 逐字段相同；换 seed 顺序不同（42 张里抽 30 张，两个 seed 抽到同一顺序的概率可忽略）
  eq("同一 seed 同一份抽牌", draw(ids, 7), draft);
  ok("换 seed 抽牌顺序会变（不是写死的）", show(draw(ids, 99)) !== show(draft));

  // 纯函数：不改入参
  const before = show(ids);
  draw(ids, 3);
  eq("抽牌不改卡组", show(ids), before);

  // 抽牌的随机源坏掉（NaN）也不许崩：夹成 0，顺序固定
  const nanDraft = D.drawDuelDraft({ deck: { cardIds: ids }, cards, rng: () => NaN });
  ok("rng 回 NaN 也不崩（夹成 0）", nanDraft.segments.length === 6 && nanDraft.realCount === 30);
}

// ────────────────────────────── 6. 保底卡：第 1 段道具补位（0 道具的合法卡组） ──────────────────────────────
{
  const ids = [...mk("scene", 1), ...mk("character", 39)];
  const check = D.validateDuelDeck({ cardIds: ids }, cards);
  ok("1 场景 + 39 人物（0 道具）合法", check.ok);
  const draft = draw(ids);
  const first = draft.segments[0].cards;
  eq("首段仍是 1 场景 + 2 人物 + 2 道具", D.draftKindCounts(draft.segments[0]), { character: 2, scene: 1, prop: 2, total: 5 });
  eq("两张道具都是保底卡", first.filter((c) => c.kind === "prop").map((c) => [c.id, c.fallback]), [
    [D.DUEL_FALLBACK_IDS.prop, true],
    [D.DUEL_FALLBACK_IDS.prop, true],
  ]);
  eq("保底计数 = 2", draft.fallbackCount, 2);
  eq("真卡仍抽了 28 张（30 - 2）", draft.realCount, 28);
  eq("剩下的真卡一张不少", draft.unusedCount, 40 - 28);
  ok("保底卡不影响「同卡只出现一次」", new Set(draft.segments.flatMap((s) => s.cards).filter((c) => !c.fallback).map((c) => c.id)).size === draft.realCount);
}

// ────────────────────────────── 7. 保底卡：人物 / 场景补位（坏卡组也要抽得出来） ──────────────────────────────
{
  const ids = [...mk("scene", 1), ...mk("character", 1), ...mk("prop", 38)]; // 40 张，人物只有 1
  const draft = draw(ids);
  const first = draft.segments[0].cards;
  eq("首段 1 场景 + 2 人物（一个真 + 一个保底）+ 2 道具", first.map((c) => [c.kind, c.fallback]), [
    ["scene", false],
    ["character", false],
    ["character", true],
    ["prop", false],
    ["prop", false],
  ]);
  eq("人物保底卡用的是「路人甲」那张 id", first[2].id, D.DUEL_FALLBACK_IDS.character);
}

// ────────────────────────────── 8. 卡池耗尽 / 张数不足：补满 6×5 ──────────────────────────────
{
  const ids = [...mk("scene", 1), ...mk("character", 3), ...mk("prop", 8)]; // 12 张
  const draft = draw(ids);
  eq("12 张也能抽满 30 格", draft.segments.flatMap((s) => s.cards).length, 30);
  eq("真卡 12 张全用上 / 保底 18 张", [draft.realCount, draft.fallbackCount], [12, 18]);
  eq("没牌剩下", draft.unusedCount, 0);
  ok("每段仍是 5 张", draft.segments.every((s) => s.cards.length === 5));
  const real = draft.segments.flatMap((s) => s.cards).filter((c) => !c.fallback);
  eq("真卡没有重复", new Set(real.map((c) => c.id)).size, 12);
  ok("保底卡都标了 fallback", draft.segments.flatMap((s) => s.cards).filter((c) => c.fallback).every((c) => c.id in D.DUEL_FALLBACK_KINDS));

  const tiny = [...mk("scene", 1), ...mk("character", 2), ...mk("prop", 1)]; // 4 张
  const t = draw(tiny);
  eq("4 张：真卡 4 + 保底 26", [t.realCount, t.fallbackCount], [4, 26]);
  ok("4 张也凑满 30 格", t.segments.flatMap((s) => s.cards).length === 30);
  eq("首段仍按形状填（道具只有一个真卡，另一个保底）", t.segments[0].cards.map((c) => c.fallback), [false, false, false, false, true]);

  const none = [];
  const n = draw(none);
  eq("空组：30 张全是保底", [n.realCount, n.fallbackCount], [0, 30]);
}

// ────────────────────────────── 9. 重复卡 / 不参与的卡 / 自定义保底卡 ──────────────────────────────
{
  const one = mk("scene", 1)[0];
  const person = mk("character", 1)[0];
  const prop = mk("prop", 3)[0];
  const dupIds = [one, person, prop, person, person];
  const draft = draw(dupIds);
  const flat = draft.segments.flatMap((s) => s.cards);
  eq("重复的 id 只算一次（同一张卡不许出现两次）", flat.filter((c) => c.id === person).length, 1);
  eq("去重后的 deckTotal = 3", draft.deckTotal, 3);

  const bg = mk("background", 1)[0];
  const withBg = draw([one, person, prop, bg]);
  ok("背景卡抽不到", withBg.segments.flatMap((s) => s.cards).every((c) => c.id !== bg));

  const fallbacks = { scene: "fb_scene", character: "fb_character", prop: "fb_prop" };
  const custom = draw([], 1, fallbacks);
  const ids = new Set(custom.segments.flatMap((s) => s.cards).map((c) => c.id));
  eq("自定义保底卡生效（三张全用上）", [...ids].sort(), ["fb_character", "fb_prop", "fb_scene"]);

  eq("每段的卡种统计（第 6 段）", D.draftKindCounts(custom.segments[5]).total, 5);
}

// ────────────────────────────── 10. 洗牌 / 预览种子本身 ──────────────────────────────
{
  const src = [1, 2, 3, 4, 5, 6, 7, 8];
  const a = D.shuffled(src, R.createRng(4));
  const b = D.shuffled(src, R.createRng(4));
  eq("同一 seed 洗出同一顺序", a, b);
  eq("洗牌不改原数组", src, [1, 2, 3, 4, 5, 6, 7, 8]);
  eq("洗牌是排列（一张不多一张不少）", a.slice().sort((x, y) => x - y), src);

  eq("卡组 id → 预览种子（同一个 id 每次都一样）", D.draftSeedOf("deck_abc"), D.draftSeedOf("deck_abc"));
  ok("换一个卡组 id 种子就变", D.draftSeedOf("deck_abc") !== D.draftSeedOf("deck_abd"));
  ok("空字符串也给一个非 0 种子（createRng 的边界）", D.draftSeedOf("") !== 0);
}

// ────────────────────────────── 11. 整局 headless：抽牌 → 摆卡 → 废纸篓 → 交片 → 投票 → 结算 ×6 段 ──────────────────────────────
// ★ 阶段 3B（2026-11-29）：这一节把「一局」真的跑完 —— 用的就是线上那一份 duelGame.ts + rules.ts +
//   scoring.ts（不重写任何判据）。它钉住的是四类"零报错"的错：
//   ① 手牌发了双份 / 卡池耗尽没保底 → 段数 × 5 张这条不变量破了；
//   ② 换下的卡回到手牌 / 下一段又抽到同一张卡 → 「废纸篓不回手牌」破了；
//   ③ 悄悄走了经典的经济流程（发金币 / 开商店 / 抽事件 / 选风格）→ 金币与 shop 不再是 0 / 空；
//   ④ 6 段累计 ≠ 逐段和 → 排行榜上的总分与界面念的对不上。
{
  const DG = await import(url.pathToFileURL(path.join(root, "src/studio/game/duel/duelGame.ts")).href);
  const S = await import(url.pathToFileURL(path.join(root, "src/studio/game/scoring.ts")).href);

  /** 造一套**合法**（40 张 / 人物 5 / 场景 3 / 道具 32）的本机卡组 + 卡片库 */
  const humanCards = [];
  const humanIds = [];
  const push = (id, type) => {
    humanCards.push({ id, type, name: id });
    humanIds.push(id);
  };
  for (let i = 0; i < 5; i += 1) push(`ch-char-${i}`, "character");
  for (let i = 0; i < 3; i += 1) push(`ch-scene-${i}`, "scene");
  for (let i = 0; i < 32; i += 1) push(`ch-prop-${i}`, "prop");
  eq("本机卡组 40 张", humanIds.length, 40);
  eq("本机卡组合法（3A 的校验同一条）", D.validateDuelDeck({ cardIds: humanIds }, humanCards).ok, true);

  const aiSeats = [DG.aiDuelSetup("ai-1"), DG.aiDuelSetup("ai-2"), DG.aiDuelSetup("ai-3")];
  eq("AI 合成卡组也是 40 张（20 张目录 × 2）", aiSeats[0].deck.cardIds.length, 40);

  const setup = [
    { playerId: "me", deck: { id: "deck_me", name: "夜航四人组", cardIds: humanIds }, cards: humanCards },
    ...aiSeats,
  ];

  const create = () => {
    let state = DG.createDuelGame(setup, R.createRng(90563420));
    const dealt = DG.dealDuelSegment(state);
    if (!dealt.ok) throw new Error(`dealDuelSegment: ${dealt.reason}`);
    state = dealt.state;
    const played = DG.aiDuelPlay(state, ["ai-1", "ai-2", "ai-3"], ["雨夜里，一个女孩回头"], R.createRng(7));
    if (!played.ok) throw new Error(`aiDuelPlay: ${played.reason}`);
    return played.state;
  };

  /** 规则层的拒绝：回 `{ ok: false, reason }`（与 rejects 那份 deck 校验不同形状） */
  const rejectsReason = (label, result, code) => {
    negative += 1;
    if (!result || result.ok) {
      fail(`${label}：本该被拒（${code}），却通过了`);
      return;
    }
    if (result.reason !== code) fail(`${label}：原因码不对，want ${code}，got ${result.reason}`);
  };

  let state = create();
  eq("对对碰建局：mode", state.mode, "duel");
  eq("第 1 段开局就是 create（不经过 beginRound）", [state.round, state.phase], [1, "create"]);
  eq("没有金币（开局 0，整局都不会涨）", state.players.map((p) => p.gold), [0, 0, 0, 0]);
  eq("没有商店", Object.keys(state.shops).length, 0);
  eq("没有事件", [state.currentEventId, state.drawnEventIds.length], [null, 0]);
  eq("没有风格选择（styleCardId / styleChoices 都是空）", state.players.map((p) => [p.styleCardId, p.styleChoices.length]), [
    [null, 0],
    [null, 0],
    [null, 0],
    [null, 0],
  ]);
  eq("第 1 段发了 5 张手牌", state.players[0].bag.length, 5);
  eq("第 1 段手牌 = 1 场景 + 2 人物 + 2 道具", [
    state.players[0].bag.filter((c) => c.type === "scene").length,
    state.players[0].bag.filter((c) => c.type === "role").length,
    state.players[0].bag.filter((c) => c.type === "item").length,
  ], [1, 2, 2]);
  eq("AI 也各发 5 张、也交了这一段的片", state.players.slice(1).map((p) => p.bag.length), [0, 0, 0]);
  eq("AI 的段分素材：桌面上的角色 / 场景（第 1 段固定 2 人 + 1 景）", [
    state.players[1].table.roles.filter(Boolean).length,
    Boolean(state.players[1].table.scene),
  ], [2, true]);
  eq("HUD 读数：段 1 / 手牌 5 / 废纸篓 0", (() => {
    const info = DG.duelInfoOf(state, "me");
    return [info.segment, info.segments, info.hand, info.trash];
  })(), [1, 6, 5, 0]);

  // ── 换卡：同一格换第二张角色 → 第一张进废纸篓（**不回手牌**） ──
  const firstRoles = state.players[0].bag.filter((c) => c.type === "role");
  const placedA = (() => {
    const r = DG.duelPlaceCard(state, "me", firstRoles[0].id, { kind: "role", index: 0 });
    if (!r.ok) throw new Error(`place A: ${r.reason}`);
    state = r.state;
    eq("摆上一张角色：手牌 5 → 4", state.players[0].bag.length, 4);
    return r.state;
  })();
  eq("摆上去的那张不在手牌里了", placedA.players[0].bag.some((c) => c.id === firstRoles[0].id), false);
  const replaced = (() => {
    const r = DG.duelPlaceCard(state, "me", firstRoles[1].id, { kind: "role", index: 0 });
    if (!r.ok) throw new Error(`place B: ${r.reason}`);
    return r.state;
  })();
  state = replaced;
  eq("换下来的那张进废纸篓（1 张）", DG.duelInfoOf(state, "me").trash, 1);
  eq("换下来的那张**没有**回到手牌", state.players[0].bag.some((c) => c.id === firstRoles[0].id), false);
  eq("废纸篓里就是它", DG.duelInfoOf(state, "me").discarded.map((c) => c.id), [firstRoles[0].id]);
  eq("同一格上是新摆的那张", state.players[0].table.roles[0].id, firstRoles[1].id);

  // 场景 + 剩下的道具（道具要挂在桌上的角色上）
  const sceneCard = state.players[0].bag.find((c) => c.type === "scene");
  if (sceneCard) {
    const r = DG.duelPlaceCard(state, "me", sceneCard.id, { kind: "scene" });
    ok("场景卡能摆进场景位", r.ok);
    if (r.ok) state = r.state;
  }
  for (const role of state.players[0].table.roles.filter(Boolean)) {
    const item = state.players[0].bag.find((c) => c.type === "item");
    if (!item) break;
    const r = DG.duelEquipItem(state, "me", role.id, item.id);
    if (!r.ok) fail(`道具挂到角色上失败：${r.reason}`);
    else state = r.state;
  }
  eq("道具挂在角色身上（计分只数桌上 + 装备的卡）", state.players[0].equipment.length > 0, true);

  /**
   * 把这个人这一手能摆的都摆上去（与玩家拖拽 / 点击走同一批改法）：
   * 角色进空位、场景进场景位、道具挂在桌上有空位的角色上。摆不上去（卡位满）就跳过。
   */
  const playHumanTable = (input) => {
    let next = input;
    for (const card of next.players[0].bag.filter((c) => c.type === "role")) {
      const placed = DG.duelPlaceCard(next, "me", card.id, null);
      if (placed.ok) next = placed.state;
    }
    for (const card of next.players[0].bag.filter((c) => c.type === "scene")) {
      const placed = DG.duelPlaceCard(next, "me", card.id, null);
      if (placed.ok) next = placed.state;
    }
    for (;;) {
      const me = next.players[0];
      const item = me.bag.find((c) => c.type === "item");
      const role = me.table.roles.find((c) => c && (me.equipment.filter((e) => e.roleCardId === c.id).length < 3));
      if (!item || !role) break;
      const equipped = DG.duelEquipItem(next, "me", role.id, item.id);
      if (!equipped.ok) break;
      next = equipped.state;
    }
    return next;
  };

  // ── 六段：交片 → 展映 / 点赞 → 投票 → 结算 → 下一段 ──
  const perSegment = [];
  let dealtTotal = 5;
  let goldSeen = 0;
  let badPhase = null;

  for (let segment = 1; segment <= 6; segment += 1) {
    eq(`第 ${segment} 段：round = 段号`, [state.round, DG.duelSegmentOf(state)], [segment, segment]);
    if (segment > 1) {
      eq(`第 ${segment} 段开局手牌 5 张`, state.players[0].bag.length, 5);
    }
    if (state.phase !== "create") badPhase = state.phase;

    // 每段都把这一手能摆的摆上桌（第 1 段外面已经摆过一次，这里是剩下那几张）
    state = playHumanTable(state);

    // 交片（用的就是 rules.submitRoundEntry：卡从桌面派生）
    const submitted = R.submitRoundEntry(state, "me", { prompt: `第 ${segment} 段：雨夜回头` });
    if (!submitted.ok) {
      fail(`第 ${segment} 段交片失败：${submitted.reason}`);
      break;
    }
    state = submitted.state;
    const mineEntry = state.entries.find((e) => e.playerId === "me");
    // ★ 这一段作品里的卡 = **这一段的桌面 + 装备**（不做"牌库 / 手牌参与计分"）
    eq(`第 ${segment} 段：作品里的卡与桌面（含装备）逐张相等`, mineEntry.cards.map((c) => c.id).sort(), R.castCardsOf(state.players[0]).map((c) => c.id).sort());
    if (segment === 1) eq("第 1 段（首段 1 景 + 2 人 + 2 具）交上去的卡 ≥ 3 张", mineEntry.cards.length >= 3, true);

    // 展映：每条都能被"别人"点赞（不能赞自己）；AI 各点一条
    const screened = R.enterScreening(state);
    if (!screened.ok) {
      fail(`第 ${segment} 段 enterScreening 失败：${screened.reason}`);
      break;
    }
    state = screened.state;
    for (const ai of ["ai-1", "ai-2", "ai-3"]) {
      const target = state.entries.find((e) => e.playerId !== ai);
      if (!target) continue;
      const liked = R.likeEntry(state, ai, target.id);
      if (liked.ok) state = liked.state;
    }
    const voting = R.enterVoting(state);
    if (!voting.ok) {
      fail(`第 ${segment} 段 enterVoting 失败：${voting.reason}`);
      break;
    }
    state = voting.state;

    // 投票：一人一票、不能投自己；我投给第一条别人的，AI 各投一条别人的
    for (const voter of ["me", "ai-1", "ai-2", "ai-3"]) {
      const target = state.entries.find((e) => e.playerId !== voter);
      if (!target) {
        const abstained = R.abstainVote(state, voter);
        if (abstained.ok) state = abstained.state;
        continue;
      }
      const voted = R.voteEntry(state, voter, target.id);
      if (voted.ok) state = voted.state;
    }
    eq(`第 ${segment} 段：全员表态完毕`, R.votesPendingOf(state).length, 0);

    const hpBefore = state.players.map((p) => p.hp);
    const settled = DG.settleDuelSegment(state);
    if (!settled.ok) {
      fail(`第 ${segment} 段结算失败：${settled.reason}`);
      break;
    }
    state = settled.state;
    eq(`第 ${segment} 段：结算只追加一段账本`, state.phaseScores.length, segment);
    eq(`第 ${segment} 段：不扣血（6 段都没有 HP）`, state.players.map((p) => p.hp), hpBefore);
    eq(`第 ${segment} 段：没有淘汰`, state.players.every((p) => !p.eliminated), true);
    const entry = state.phaseScores[segment - 1].entries.find((e) => e.playerId === "me");
    perSegment.push(entry.total);
    // 段分 = 100 + 20×角色 + 6×道具 + 4×赞 + 12×票（公式只在 scoring 一处）
    const expect = S.segmentScoreOf({ roles: entry.roles, items: entry.items, likes: entry.likes, votes: entry.votes }).total;
    eq(`第 ${segment} 段：段分与 scoring.segmentScoreOf 逐项相等`, entry.total, expect);
    goldSeen = Math.max(goldSeen, ...state.players.map((p) => p.gold));

    if (segment < 6) {
      eq(`第 ${segment} 段结算后是 round-end`, state.phase, "round-end");
      const next = DG.advanceDuelSegment(state);
      if (!next.ok) {
        fail(`第 ${segment} 段推进失败：${next.reason}`);
        break;
      }
      state = next.state;
      eq(`第 ${segment} 段清台：手牌 / 桌面 / 装备都空了`, [
        state.players[0].bag.length,
        state.players[0].table.roles.filter(Boolean).length,
        state.players[0].table.scene,
        state.players[0].equipment.length,
      ], [0, 0, null, 0]);
      eq(`第 ${segment} 段清台：废纸篓涨了（手牌 + 桌面 + 装备都进去了）`, DG.duelInfoOf(state, "me").trash > 1, true);
      // ★ 废纸篓**只进不出**：已经进过废纸篓的卡不可能再出现在之后任何一手牌里
      const trashIds = DG.duelInfoOf(state, "me").discarded.map((c) => c.id);
      ok(`第 ${segment} 段：废纸篓里的卡一张都不在手上`, trashIds.every((id) => !state.players[0].bag.some((c) => c.id === id)));
      const dealt = DG.dealDuelSegment(state);
      if (!dealt.ok) {
        fail(`第 ${segment} 段发牌失败：${dealt.reason}`);
        break;
      }
      state = dealt.state;
      dealtTotal += 5;
      eq(`第 ${segment} 段之后接着发牌：手牌 5 张`, state.players[0].bag.length, 5);
      eq(`第 ${segment} 段之后同一段不会重复发（再调一次是 no-op）`, DG.dealDuelSegment(state).state.players[0].bag.length, 5);
      // 新一手的卡不能有"早就进过废纸篓"的
      const trashed = new Set(DG.duelInfoOf(state, "me").discarded.map((c) => c.id));
      ok(`第 ${segment} 段之后：新手牌与废纸篓零交集`, state.players[0].bag.every((c) => !trashed.has(c.id)));
      const played = DG.aiDuelPlay(state, ["ai-1", "ai-2", "ai-3"], [`第 ${segment + 1} 段：夜路`], R.createRng(segment + 100));
      if (!played.ok) {
        fail(`第 ${segment + 1} 段 AI 摆卡失败：${played.reason}`);
        break;
      }
      state = played.state;
    }
  }

  eq("打完 6 段：phase = over（没有第 7 段）", state.phase, "over");
  eq("整局没有走过 shop / event / style 任何一格", badPhase, null);
  eq("整局金币恒为 0（没有发过一分钱 / 利息）", goldSeen, 0);
  eq("整局商店恒为空", Object.keys(state.shops).length, 0);
  eq("发了 6 段 × 5 张 = 30 张手牌", dealtTotal, 30);
  eq("整局账本 6 段", state.phaseScores.length, 6);
  const sumOfSegments = perSegment.reduce((sum, n) => sum + n, 0);
  const board = S.matchLeaderboardOf(state.phaseScores, state.players.map((p) => p.id));
  const mineRow = board.find((row) => row.playerId === "me");
  eq("6 段累计 = 逐段和", mineRow.total, sumOfSegments);
  eq("账本里 6 段的秒数各 10、累计 60", mineRow.seconds, 60);
  eq("段分逐段都记下来（6 个正数）", perSegment.every((n) => n > 0), true);
  ok("累计排行名次是竞赛名次（同分同名次）", board.every((row) => row.rank >= 1));

  // ── 闸：投票没结算不许翻段、第 6 段之后不许再推进 ──
  const notVoting = DG.advanceDuelSegment({ ...state, phase: "create" });
  rejectsReason("不是 round-end 时不许推进下一段", notVoting, "wrong-phase");
  const over = DG.advanceDuelSegment(state);
  rejectsReason("6 段打完（over）不许再推进", over, "wrong-phase");
  const settleEarly = DG.settleDuelSegment({ ...state, phase: "round-end" });
  rejectsReason("不是 voting 时不许结算", settleEarly, "wrong-phase");
  const pending = DG.settleDuelSegment({ ...state, phase: "voting", abstained: [], entries: [] });
  rejectsReason("没人交片时结算被拒（votes-pending）", pending, "votes-pending");

  // ── 下架 / 卸道具也进废纸篓（同样不回手牌）──
  {
    let mini = create();
    const role = mini.players[0].bag.find((c) => c.type === "role");
    const placed = DG.duelPlaceCard(mini, "me", role.id, { kind: "role", index: 0 });
    ok("下架前：角色摆上了桌", placed.ok && placed.state.players[0].table.roles[0]?.id === role.id);
    mini = placed.state;
    const returned = DG.duelReturnCard(mini, "me", { kind: "role", index: 0 });
    ok("下架（拖回桌面外）成功", returned.ok);
    if (returned.ok) {
      eq("下架的卡进废纸篓", DG.duelInfoOf(returned.state, "me").trash, 1);
      eq("下架的卡不在手牌里", returned.state.players[0].bag.some((c) => c.id === role.id), false);
      eq("角色位空了", returned.state.players[0].table.roles[0], null);
    }
  }
  {
    let mini = create();
    const role = mini.players[0].bag.find((c) => c.type === "role");
    const placed = DG.duelPlaceCard(mini, "me", role.id, { kind: "role", index: 0 });
    mini = placed.ok ? placed.state : mini;
    const item = mini.players[0].bag.find((c) => c.type === "item");
    const equipped = DG.duelEquipItem(mini, "me", role.id, item.id);
    ok("道具挂到角色上", equipped.ok);
    mini = equipped.ok ? equipped.state : mini;
    const stripped = DG.duelUnequipAll(mini, "me", role.id);
    ok("拆除工具卸下道具", stripped.ok);
    if (stripped.ok) {
      eq("卸下的道具进废纸篓（不回手牌）", [DG.duelInfoOf(stripped.state, "me").trash, stripped.state.players[0].equipment.length], [1, 0]);
      eq("卸下的道具不在手牌里", stripped.state.players[0].bag.some((c) => c.id === item.id), false);
    }
  }

  // ── 玩法判定 / 段号两个口径（经典仍然走 rules.segmentNoOf）──
  eq("modeOf 兜住老状态（没有 mode 位 → classic）", DG.modeOf({ mode: undefined }), "classic");
  eq("duelSegmentOf：对对碰回合号就是段号", DG.duelSegmentOf({ mode: "duel", round: 4 }), 4);
  eq("duelSegmentOf：经典第 3 回合 = 第 1 段（事件回合不算）", DG.duelSegmentOf({ mode: "classic", round: 3 }), 1);
  eq("duelCardOf 两种卡种写法都认", [DG.duelTypeOf("character"), DG.duelTypeOf("role"), DG.duelTypeOf("prop"), DG.duelTypeOf("item"), DG.duelTypeOf("style")], [
    "role",
    "role",
    "item",
    "item",
    null,
  ]);

  // ── 建局的程序员错误（不是玩家操作被拒）：直接抛 ──
  let threw = false;
  try {
    DG.createDuelGame([setup[0]], R.createRng(1));
  } catch {
    threw = true;
  }
  ok("1 个座位时 createDuelGame 直接抛（程序员的错）", threw);
}

// ────────────────────────────── 12. 联机接线（2026-11-29：匹配请求体 / hash / 开局分流 / 能力位） ──
// ★★ 这一节的错全是「零报错」的：hash 算法差一位 → 每次匹配都 400 BAD_DECK（卡组本身合法）；
//   请求体少带 `cards` → 服务端跳过人物 / 场景下限，坏卡组也进得了房；能力位 false 时主卡还在 →
//   点进去吃 400 BAD_MODE；对局翻段没走 beginOnlineDuelRound → 第 2 段发不出手牌（或掉进经典经济流程）。
//   所以这里拿**服务端同一份算法**的固定输出钉住，并把三条新判据各跑正反例。
{
  const M = await import(url.pathToFileURL(path.join(root, "src/studio/game/duel/deckMeta.ts")).href);
  const G = await import(url.pathToFileURL(path.join(root, "src/studio/game/duel/lobbyGate.ts")).href);
  const DG = await import(url.pathToFileURL(path.join(root, "src/studio/game/duel/duelGame.ts")).href);

  // ── hash：与服务端 config/gameDuel.deckHashOf **同一份固定用例**（这四条是拿服务端代码算出来的）──
  eq("hash 固定用例 1（服务端 deckHashOf 的输出）", M.deckHashOf(["c1", "c2", "c3"]), "4abcb948");
  eq("hash 固定用例 2（同一套卡换顺序 / 带重复）", M.deckHashOf(["c3", "c1", "c2", "c1"]), "4abcb948");
  eq("hash 固定用例 3（服务端另一组用例）", M.deckHashOf(["deck-a-c0", "deck-a-c1", "deck-a-c2", "deck-a-c3"]), "fbca2875");
  eq("hash 固定用例 4（空组 = FNV 偏移基数）", M.deckHashOf([]), "811c9dc5");
  const hv = M.deckHashOf(["b", "a", "a", "c"]);
  eq("hash 8 位小写 hex", /^[0-9a-f]{8}$/.test(hv), true);
  eq("hash 去重 + 排序（与服务端同一份口径）", hv, M.deckHashOf(["a", "b", "c"]));
  eq("hash 值（服务端 deckHashOf 对同一组的输出）", hv, "d5eb74f7");
  eq("hash 对非字符串 / 空 id 不参与", M.deckHashOf(["a", "", null, undefined, "b"]), M.deckHashOf(["a", "b"]));

  // ── 匹配请求体形状：字段名 / 顺序 / 卡种表 / 张数 / hash 都照服务端契约 ──
  const reqCards = [...mk("scene", 2), ...mk("character", 4), ...mk("prop", 36)];
  const request = M.duelDeckRequestOf({ deck: { id: "deck-net", name: "夜航四人组", cardIds: [...reqCards, reqCards[0]] }, cards });
  ok("合法卡组拼得出请求体", request !== null);
  const rq = request ?? {};
  eq("请求体字段与顺序 = 服务端 parseDeck 认的那七个", Object.keys(request), [
    "id",
    "name",
    "cardCount",
    "hash",
    "cardIds",
    "cards",
    "counts",
  ]);
  eq("请求体：id / 名字照搬", [rq.id, rq.name], ["deck-net", "夜航四人组"]);
  eq("请求体：cardIds 去重（重复卡只发一次）", rq.cardIds.length, 42);
  eq("请求体：cardCount = 有效卡去重后的总张数", rq.cardCount, 42);
  eq("请求体：三个卡种计数", rq.counts, { character: 4, scene: 2, prop: 36 });
  eq("请求体：cards 每张都有 id + 卡种", rq.cards.length, 42);
  ok("请求体：hash 与 cardIds 同一套（服务端会复算比对）", rq.hash === M.deckHashOf(rq.cardIds));
  const withBackground = M.duelDeckRequestOf({
    deck: { id: "deck-bad", name: "混了背景卡", cardIds: ["bg-1", "c-1"] },
    cards: [
      { id: "bg-1", type: "background" },
      { id: "c-1", type: "character" },
    ],
  });
  eq("请求体：背景卡照发给服务端（它才判得出 unsupported-kind）", withBackground.cards, [
    { id: "bg-1", type: "background" },
    { id: "c-1", type: "character" },
  ]);
  eq("请求体：背景卡不算进有效张数", [withBackground.cardCount, withBackground.counts], [1, { character: 1, scene: 0, prop: 0 }]);
  eq("空卡组 / 没 id 拼不出请求体（不发空 deck 上去）", [
    M.duelDeckRequestOf({ deck: { id: "", name: "x", cardIds: ["a"] }, cards }),
    M.duelDeckRequestOf({ deck: { id: "d", name: "x", cardIds: [] }, cards }),
  ], [null, null]);

  // ── 重连：服务端只存卡组元数据（没有 cardIds），按 id / hash 对回本机那一副 ──
  const localDeck = { id: "deck-r", name: "重连套", cardIds: ["c1", "c2", "c3"] };
  const sameHash = M.deckHashOf(localDeck.cardIds);
  eq("重连：id + hash 都对得上 → 找回同一副牌", M.duelDeckForResume({ stored: { id: "deck-r", hash: sameHash }, decks: [localDeck] }).deck?.id, "deck-r");
  eq("重连：id 被改过但 hash 对得上 → 仍按 hash 找回", M.duelDeckForResume({ stored: { id: "old-id", hash: sameHash }, decks: [localDeck] }).deck?.id, "deck-r");
  eq("重连：同 id 但内容变了 → changed（不能拿新卡组假装同一副）", M.duelDeckForResume({
    stored: { id: "deck-r", hash: "deadbeef" },
    decks: [localDeck],
  }).issue, "changed");
  eq("重连：本机没有这套卡组 → missing", M.duelDeckForResume({ stored: { id: "nope", hash: sameHash }, decks: [] }).issue, "missing");
  eq("重连种子：同一房间同一个人恒定（刷新前后抽到同一份 6 段牌）", M.duelSeedOf("K7M2QX", "u1") === M.duelSeedOf("K7M2QX", "u1"), true);
  ok("重连种子：换房间 / 换人不同", M.duelSeedOf("K7M2QX", "u1") !== M.duelSeedOf("K7M2QX", "u2") && M.duelSeedOf("K7M2QX", "u1") !== M.duelSeedOf("AAAAAA", "u1"));
  ok("重连种子是 32 位无符号数（createRng 认它）", Number.isInteger(M.duelSeedOf("K7M2QX", "u1")) && M.duelSeedOf("K7M2QX", "u1") >= 0);

  // ── 能力位缺失时主卡隐藏（大厅首屏那条唯一判据）──
  eq("能力位为真 → 摆「创意对对碰」主卡", G.duelLobbyCardVisible(true), true);
  eq("能力位为假（老服务端 / GAME_DUEL=off）→ 藏", G.duelLobbyCardVisible(false), false);
  eq("能力位读不到（null）→ 也藏（不先摆出来再点空）", G.duelLobbyCardVisible(null), false);

  // ── 联机翻段：服务端说第 N 段 → 本机清台 + 重发那 5 张（**不经过 beginRound**）──
  const netSeats = ["me", "ai-1", "ai-2", "ai-3"];
  const netSetups = netSeats.map((id, index) =>
    index === 0
      ? { playerId: id, deck: { id: "deck-net", name: "夜航", cardIds: reqCards }, cards }
      : DG.aiDuelSetup(id),
  );
  let netState = DG.createDuelGame(netSetups, R.createRng(11));
  const netDealt = DG.dealDuelSegment(netState);
  ok("联机建局：第 1 段发 5 张手牌", netDealt.ok && netDealt.state.players[0].bag.length === 5);
  netState = netDealt.state;
  const jumped = DG.beginOnlineDuelRound(netState, 3);
  ok("联机翻段：服务端说第 3 段 → 本机翻到第 3 段", jumped.ok && jumped.state.round === 3);
  if (jumped.ok) {
    eq("联机翻段：第 3 段手牌仍是 5 张", jumped.state.players[0].bag.length, 5);
    eq("联机翻段：前两段的手牌进了废纸篓（10 张）", DG.duelInfoOf(jumped.state, "me").trash, 10);
    eq("联机翻段：不发金币 / 商店仍空 / 没有事件", [
      jumped.state.players.every((p) => p.gold === 0),
      Object.keys(jumped.state.shops).length,
      jumped.state.drawnEventIds.length,
    ], [true, 0, 0]);
    // 与"单机逐段推进"拿到同一份手牌（同 seed → 同一份 6 段牌）
    let step = netDealt.state;
    for (let i = 0; i < 2; i += 1) {
      const atEnd = { ...step, phase: "round-end" };
      const advanced = DG.advanceDuelSegment(atEnd);
      step = DG.dealDuelSegment(advanced.state).state;
    }
    eq("联机翻段 = 单机逐段推进（同一份抽牌，手牌逐张相等）", jumped.state.players[0].bag.map((c) => c.id), step.players[0].bag.map((c) => c.id));
    eq("联机翻段：服务端回头说第 2 段 → 本机不动", DG.beginOnlineDuelRound(jumped.state, 2).state === jumped.state, true);
    eq("联机翻段：服务端说超过 6 段 → 停在 6（不造第 7 段）", DG.beginOnlineDuelRound(jumped.state, 99).state.round, 6);
  }
}

// ────────────────────────────── 汇总 ──────────────────────────────
if (problems.length) {
  console.error(`\n❌ 创意对对碰卡组/抽牌检查没过（${problems.length} 条）：\n`);
  for (const p of problems) console.error(`   ${p}\n`);
  process.exit(1);
}
console.log(`✓ 创意对对碰卡组/抽牌检查通过（正例 ${positive} 条，反例 ${negative} 条）`);
