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

// ────────────────────────────── 汇总 ──────────────────────────────
if (problems.length) {
  console.error(`\n❌ 创意对对碰卡组/抽牌检查没过（${problems.length} 条）：\n`);
  for (const p of problems) console.error(`   ${p}\n`);
  process.exit(1);
}
console.log(`✓ 创意对对碰卡组/抽牌检查通过（正例 ${positive} 条，反例 ${negative} 条）`);
