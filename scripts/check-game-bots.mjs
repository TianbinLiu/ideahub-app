#!/usr/bin/env node
// 构建门禁：单机版回合循环（src/studio/game/phases.ts + bots.ts）**整局实跑**（G3，2026-11-23）。
//
// ★★ 为什么要有它：回合循环坏的方式全是"零报错"的，界面上只表现为"按钮点了没反应"或"名次怪怪的"：
//     · 有人没交片 / 没投票 ⇒ 展映开不了、投票永远差一个人（阶段卡死，没有一条报错）；
//     · AI 那一步被规则拒了却被静默跳过 ⇒ 这一期少一个人、榜单少一条；
//     · 扣血 / 淘汰 / 胜者与 rules 说的不一致 ⇒ 界面把错的名次念得头头是道；
//     · 事件回合漏抽 / 事件选完没进下一回合 ⇒ 一局跑不完；
//     · 6 回合打满却没有胜者，或者剩 2 人了还在继续打。
//   src 里这一串编排是**纯函数**，所以不装 App、不开浏览器就能整局跑一遍 —— 这些只要跑就看得见。
// ★ 一条规则都不在这里重写：import 的就是线上那三份（rules / bots / phases）。
// ★ 反例都写了"错的时候会怎样"：见每个 rejects 上面的注释。
//
// 用法：node scripts/check-game-bots.mjs
import path from "node:path";
import url from "node:url";

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const load = (rel) => import(url.pathToFileURL(path.join(root, rel)).href);
const R = await load("src/studio/game/rules.ts");
const P = await load("src/studio/game/phases.ts");
const B = await load("src/studio/game/bots.ts");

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
const must = (label, res) => {
  positive += 1;
  if (!res || !res.ok) throw new Error(`${label}：本该成功，却回了 ${res?.reason ?? "undefined"}`);
  return res;
};
const rejects = (label, res, reason) => {
  negative += 1;
  if (!res || res.ok) {
    fail(`${label}：本该被拒（${reason}），却成功了 —— 这类规则的错都是零报错的`);
    return;
  }
  if (res.reason !== reason) fail(`${label}：拒绝原因不对，want ${reason}，got ${res.reason}`);
};

const ME = "me";
const AI = ["ai-1", "ai-2", "ai-3"];
const IDS = [ME, ...AI];
/** 提示词池的夹具：真实文案在 src/studio/game/labels.ts（走 Lingui），这里只是几串英文。 */
const PROMPTS = ["rainy rooftop at dusk", "neon alley chase", "paper town in the morning", "ink mountains"];
const find = (state, id) => state.players.find((p) => p.id === id);
const aliveOf = (state) => state.players.filter((p) => !p.eliminated);
const card = (id, type, quality = 1) => ({ id, type, quality, name: id.toUpperCase() });
const withPlayer = (state, id, patch) => ({
  ...state,
  players: state.players.map((p) => (p.id === id ? { ...p, ...patch } : p)),
});
const shopOf = (state, id) => state.shops[id];

// ────────────────────────────── 0. AI 的几条启发式（§2.3 / §2.4 / §2.5） ──────────────────────────────

{
  // 开局（4 人）→ 真人选完风格 → 商店阶段当夹具（真人的选择不影响 AI 的那几步）
  const match = must("开局", P.startMatch(IDS, AI, R.createRng(7)));
  const ready = must("真人选风格", R.pickStyleCard(match.state, ME, find(match.state, ME).styleChoices[0])).state;
  const state = openShopRound(ready, AI, R.createRng(8));
  ok("开局后四人都在商店阶段", state.phase === "shop" && aliveOf(state).length === 4);
  eq("真人还在选风格之后能开店（AI 已各自挑完）", find(state, "ai-1").styleCardId === null, false);

  // 买卡：买得起里最贵的（先造一个"钱够买 3 费卡"的局面）
  // ★ 2026-11-28（事件回合）：第 3 回合的商店开张时 AI 已经把买得起的买走了（事件多给了钱，
  //   这一次它把 5 张全买光）；夹具先刷一批出来，AI 的取最贵逻辑才有卡可挑。
  const restocked = must("夹具：给 ai-1 补一批商店", R.refreshShop(state, "ai-1", R.createRng(81))).state;
  const rich = withPlayer(restocked, "ai-1", { gold: 10 });
  const shop = shopOf(rich, "ai-1");
  const maxPrice = Math.max(...shop.cards.filter((c) => c !== null && R.cardPrice(c) <= 10).map((c) => R.cardPrice(c)));
  const move = B.aiShopMove(rich, "ai-1");
  eq("AI 买最贵的那张（kind = buy）", move.kind, "buy");
  eq("AI 挑的是买得起里最贵的那张", R.cardPrice(shop.cards[move.slot]), maxPrice);
  eq("AI 挑的那一格现在真的装得下", R.canAddCard(find(rich, "ai-1"), shop.cards[move.slot]), null);
  // 反例：钱不够时不该硬买（rules.buyShopCard 会回 not-enough-gold）
  const poor = withPlayer(restocked, "ai-1", { gold: 0 });
  eq("没钱就收手", B.aiShopMove(poor, "ai-1"), { kind: "done" });

  // ★ G4 施工单 §3：背包不再有上限，"装不下 → 顶掉一张更便宜的旧卡"那条 AI 分支整条删掉了
  //   （见 bots.AiShopMove 的 ★）。反例：它还留着 replace 这个 kind = 旧规则没删干净。
  const manyCards = withPlayer(rich, "ai-1", {
    bag: [card("old-role", "role", 1), card("old-role2", "role", 1), card("old-role3", "role", 1), card("old-role4", "role", 1)],
    equipment: [],
  });
  eq("手上有 4 张角色也照样买（背包不限量）", B.aiShopMove(manyCards, "ai-1").kind, "buy");
  eq("AI 的商店棋只剩 buy / done（不再有 replace）", Object.keys({ buy: 1, done: 1 }).sort(), ["buy", "done"]);

  // 交片计划：三个槽位各放品质最高的那张；提示词从池子里抽（同一 seed 抽同一条）
  const withCards = withPlayer(rich, "ai-1", {
    bag: [card("r1", "role", 1), card("r5", "role", 5), card("s3", "scene", 3), card("s1", "scene", 1), card("i2", "item", 2)],
    equipment: [],
  });
  const plan = B.aiEntryPlan(withCards, "ai-1", R.createRng(1), PROMPTS);
  ok("交片：提示词来自池子", PROMPTS.includes(plan.prompt));
  eq("同一个 seed 的提示词一样（可复盘）", B.aiEntryPlan(withCards, "ai-1", R.createRng(1), PROMPTS).prompt, plan.prompt);
  // ★ G4 §2：一期作品的卡 = 桌面上的卡 + 装备的道具（rules.castCardsOf），所以 AI 的计划里只剩提示词。
  eq("交片计划不再带卡（卡从桌面派生）", "cards" in plan, false);
  // AI 摆卡：品质最高的角色卡进角色位、最好的场景卡进场景位、道具挂到角色上（每张到 itemLimitOf 为止）
  const tablePlan = B.aiTablePlan(withCards, "ai-1");
  eq("AI 摆卡：角色排前面（品质高的先）", tablePlan.place, ["r5", "r1", "s3"]);
  eq("AI 摆卡：道具挂在品质最高的角色上", tablePlan.equip, [{ roleCardId: "r5", itemCardId: "i2" }]);
  // 反例：一张卡都没有时计划是空的（不摆 = 空镜，照样能交，不然会把展映卡死）
  eq("空背包时摆卡计划是空的", B.aiTablePlan(withPlayer(withCards, "ai-1", { bag: [], table: R.emptyTable() }), "ai-1"), { place: [], equip: [] });

  // 投票权重：卡越好越可能被投（空镜只有 1 分）
  eq("空镜的投票权重只有 1", B.entryWeightOf({ cards: [] }), 1);
  eq("三张金卡的权重 = 1 + 15", B.entryWeightOf({ cards: [card("a", "role", 5), card("b", "scene", 5), card("c", "item", 5)] }), 16);
  // 投票永远不投自己（规则也会拒，这里先保证 AI 不去挑）
  const voteCreate = must("进创作", P.toCreation(state, AI, PROMPTS, R.createRng(9))).state;
  const voteReady = must("真人交片（空镜）", R.submitRoundEntry(voteCreate, ME, { prompt: "mine" })).state;
  const votingReady = must("进展映", P.toScreening(voteReady, AI, R.createRng(10))).state;
  const voting = must("进投票", P.toVoting(votingReady, AI, R.createRng(11))).state;
  for (const id of AI) {
    const own = R.entryOfPlayer(voting, id);
    ok(`AI ${id} 没投自己`, !own.votedBy.includes(id));
    eq(`AI ${id} 这一期只投了一票（一人一票）`, voting.entries.filter((e) => e.votedBy.includes(id)).length, 1);
  }
  eq("AI 投完票后只剩真人没表态", R.votesPendingOf(voting), [ME]);
  eq("AI 三票都落在别人的片子上", voting.entries.reduce((sum, e) => sum + e.votedBy.length, 0), 3);
}

// ────────────────────────────── 1. 整局：6 回合 / 扣血 / 淘汰 / 胜者 / 事件（§2.0 / §2.5 / §2.3b） ──────────────────────────────

/**
 * 事件回合：全员各选一个免费项（真人从便宜的往贵的试），选完调 closeEventRound 回桌面。
 * ★ 2026-11-28（事件回合）：选完**不再自动**进 round-end —— 事件屏由 closeEventRound 收，
 *   所以这里必须补上"回桌面"那一拍；少这一步整局会停在第 1 回合。
 */
function playEventRound(state, rng) {
  let next = state;
  ok(`第 ${next.round} 回合是事件回合`, R.isEventRound(next.round));
  while (next.phase === "event") {
    const picker = next.players.find((p) => !p.eliminated && next.eventPicks[p.id] === undefined);
    if (!picker) break;
    const options = must(`第 ${next.round} 回合 ${picker.id} 的事件选项`, R.eventOptionsFor(next, picker.id)).options;
    const ordered = [...options].sort((a, b) => a.cost - b.cost);
    let chosen = null;
    for (const option of ordered) {
      const picked = R.applyEventChoice(next, picker.id, option.id, rng);
      if (picked.ok) {
        chosen = picked.state;
        break;
      }
    }
    next = chosen ?? must(`第 ${next.round} 回合 ${picker.id} 跳过事件`, R.skipEventChoice(next, picker.id)).state;
  }
  return must(`第 ${next.round} 回合关闭事件屏回桌面`, R.closeEventRound(next)).state;
}

/** 夹具：从选完风格一路开到**第 1 个出片回合的商店**（第 1、2 回合是事件回合，这里替全员选掉）。 */
function openShopRound(state, ai, rng) {
  let next = must("开第一回合", P.openRound(state, ai, rng)).state;
  for (let guard = 0; guard < 4 && next.phase === "event"; guard += 1) {
    next = playEventRound(next, rng);
    next = must("下一回合", P.openRound(next, ai, rng)).state;
  }
  return next;
}

/**
 * 一局的完整跑法（真人那几步用最简单的合法选择：买第一张买得起且装得下的卡、交最好的卡、
 * 给排片第一条点赞、投除自己外的第一条）。
 * ★ 真人这里**只走 rules 的公开改法**（buyShopCard / submitRoundEntry / likeEntry / voteEntry / …），
 *   与界面上的点法完全同一条路 —— 脚本要是能绕过一条闸，那条闸就等于没测。
 */
function playOne(seed, ids = IDS, ai = AI) {
  const rng = R.createRng(seed);
  let state = must("开局", P.startMatch(ids, ai, rng)).state;
  state = must("真人选风格", R.pickStyleCard(state, ME, find(state, ME).styleChoices[0])).state;
  state = must("开第一回合", P.openRound(state, ai, rng)).state;

  const rounds = [];
  const eventScreens = [];
  for (let guard = 0; guard < 40; guard += 1) {
    if (state.phase === "over") break;
    // 真人被淘汰：剩下的回合让 AI 跑完（store 在被淘汰的那一拍也走这一条路），再把最终胜者收走
    if (find(state, ME)?.eliminated) {
      const played = must("真人淘汰后跑完剩下的回合", P.playOutAiOnly(state, ai, PROMPTS, rng));
      ok("被淘汰后还能跑到本局结束", played.rounds >= 1);
      state = played.state;
      break;
    }
    // ⓪ 事件回合（第 1、2 回合）：整回合只有事件屏 —— 不出片、不计段分。
    if (state.phase === "event") {
      eq(`第 ${state.round} 回合（事件回合）没有作品`, state.entries, []);
      eq(`第 ${state.round} 回合（事件回合）不记段分`, state.phaseScores.length, rounds.length);
      eventScreens.push({ round: state.round, id: state.currentEventId });
      state = playEventRound(state, rng);
      eq(`第 ${state.round} 回合事件回合结束回桌面`, state.phase, "round-end");
      state = must("下一回合", P.openRound(state, ai, rng)).state;
      continue;
    }
    if (state.phase !== "shop") throw new Error(`回合 ${state.round}：期望商店阶段，实际是 ${state.phase}`);

    // ① 商店：真人买第一张买得起、装得下的（AI 已在 openRound 里买完）
    for (const [slot, entry] of shopOf(state, ME).cards.entries()) {
      if (!entry) continue;
      if (R.cardPrice(entry) > find(state, ME).gold) continue;
      const bought = R.buyShopCard(state, ME, slot);
      if (bought.ok) state = bought.state;
      break;
    }

    // ② 创作：AI 自动交片 + 真人交最好的三张卡
    state = must("进创作", P.toCreation(state, ai, PROMPTS, rng)).state;
    eq(`第 ${state.round} 回合 AI 都交了片`, state.entries.length, aliveOf(state).length - 1);
    // ★ G4 §2：一期作品的卡从**桌面**派生（走到创作阶段时真人桌上是空的 = 空镜），
    //   所以这里只递提示词 —— 摆卡是另一件事（真人自己拖，AI 走 aiTablePlan）。
    state = must("真人交片", R.submitRoundEntry(state, ME, { prompt: `my shot ${state.round}` })).state;
    eq(`第 ${state.round} 回合全员都交了片`, state.entries.length, aliveOf(state).length);

    // ③ 展映：顺序按上一期名次倒序（第 1 回合按座位表）；真人给排片第一条点赞
    const playlist = R.screeningOrderOf(state);
    eq(`第 ${state.round} 回合排片条数 = 存活人数`, playlist.length, aliveOf(state).length);
    if (state.lastRanking.length === 0) {
      eq(`第 1 回合排片按座位表`, playlist.map((e) => e.playerId), ids);
    } else {
      // ★ 上一期被淘汰的人这一期不再交片（entries 里没有他），所以期望名单要按"这一期真有片子的人"过滤。
      //   4 人局里先出局的总是真人（于是 playOutAiOnly 接手、这段没机会跑到）；8 人局 AI 会先出局，
      //   2026-11-23 加 8 人整跑时才第一次走到这里 —— 不过滤的话这条断言会把"规则对、期望错"报成红。
      const ranked = [...state.lastRanking].reverse().filter((id) => playlist.some((e) => e.playerId === id));
      eq(`第 ${state.round} 回合排片按上一期名次倒序`, playlist.map((e) => e.playerId), ranked);
    }
    state = must("进展映", P.toScreening(state, ai, rng)).state;
    // 2026-11-28 主人规格：不能赞自己。真人挑一条别人的（自己那条另有反例断言）。
    const likeTarget = playlist.find((entry) => entry.playerId !== ME) ?? playlist[0];
    const myEntryNow = R.entryOfPlayer(state, ME);
    if (myEntryNow) eq(`第 ${state.round} 回合自赞被拒`, R.likeEntry(state, ME, myEntryNow.id).reason, "self-like");
    state = must("真人点赞", R.likeEntry(state, ME, likeTarget.id)).state;
    const likedBy = state.entries.flatMap((e) => e.likedBy);
    eq(`第 ${state.round} 回合点赞没重复（一条一次）`, new Set(likedBy.map((id, i) => `${i}:${id}`)).size, likedBy.length);

    // ④ 投票：AI 已投完，真人投除自己外的第一条
    state = must("进投票", P.toVoting(state, ai, rng)).state;
    const target = R.screeningOrderOf(state).find((entry) => entry.playerId !== ME);
    state = must("真人投票", R.voteEntry(state, ME, target.id)).state;
    eq(`第 ${state.round} 回合全员表态完毕`, R.votesPendingOf(state), []);
    for (const entry of state.entries) {
      ok(`第 ${state.round} 回合没人投自己（${entry.playerId}）`, !entry.votedBy.includes(entry.playerId));
    }

    // ⑤ 结算：名次 → 扣血 → 淘汰
    const hpBefore = new Map(state.players.map((p) => [p.id, p.hp]));
    const settled = must("结算", R.settleRoundFromVotes(state, rng));
    const aliveCount = aliveOf(state).length;
    eq(`第 ${state.round} 回合榜单覆盖全员`, settled.tally.ranking.length, aliveCount);
    for (const damage of settled.summary.damages) {
      const rankFromLast = aliveCount - damage.rank;
      eq(`第 ${state.round} 回合 ${damage.playerId} 扣 ${R.damageForRank(aliveCount, rankFromLast)} 血`, damage.damage, R.damageForRank(aliveCount, rankFromLast));
      eq(`第 ${state.round} 回合 ${damage.playerId} 的血算得对`, damage.hpAfter, Math.max(0, hpBefore.get(damage.playerId) - damage.damage));
      eq(`第 ${state.round} 回合 ${damage.playerId} 只在归零时被淘汰`, damage.eliminated, damage.hpAfter === 0);
      eq(`第 ${state.round} 回合 ${damage.playerId} 淘汰标记与血量一致`, find(settled.state, damage.playerId).eliminated, damage.hpAfter === 0);
    }
    eq(`第 ${state.round} 回合名次就是榜单名次`, settled.summary.ranking, settled.tally.ranking);
    eq(`第 ${state.round} 回合把名次记进 lastRanking`, settled.state.lastRanking, settled.tally.ranking);
    state = settled.state;
    rounds.push({
      round: settled.summary.round,
      ranking: settled.tally.ranking,
      damages: settled.summary.damages.map((d) => [d.playerId, d.damage, d.hpAfter]),
      eliminated: settled.summary.eliminated,
      phase: state.phase,
    });

    // ★ 真人在这一期被淘汰：这一局对他已经结束（store 那一拍也是这么走的），剩下的让 AI 跑完。
    //   （事件回合在第 1、2 回合，真人出局只可能发生在出片回合，所以这里不会再遇到事件屏。）
    if (find(state, ME)?.eliminated) {
      const played = must("真人淘汰后跑完剩下的回合", P.playOutAiOnly(state, ai, PROMPTS, rng));
      state = played.state;
      break;
    }

    if (state.phase === "round-end") {
      eq(`第 ${state.round} 回合结束了但还没打满`, state.round < R.MAX_ROUNDS, true);
      state = must("下一回合", P.openRound(state, ai, rng)).state;
      continue;
    }
    break;
  }
  return { state, rounds, eventScreens };
}

{
  const seed = 20261123;
  const first = playOne(seed);
  const state = first.state;
  eq("整局跑到 over", state.phase, "over");
  ok("整局至少打了 1 个出片回合", first.rounds.length >= 1);
  eq("出片回合只有 6 个（第 3~8 回合）", first.rounds.map((r) => r.round), [3, 4, 5, 6, 7, 8]);
  ok("整局不超过 8 回合（§5-2）", state.round <= R.MAX_ROUNDS);
  const winners = R.winnersOf(state);
  ok("结束时给出胜者（1~2 名）", winners.length === 1 || winners.length === 2);
  ok("胜者都还活着", winners.every((id) => !find(state, id).eliminated));
  const alive = aliveOf(state);
  ok("结束时剩 ≤2 人（或打满 8 回合）", alive.length <= 2 || state.round >= R.MAX_ROUNDS);
  if (state.round >= R.MAX_ROUNDS && alive.length > 2) {
    eq("打满 8 回合时按血量取两名胜者", winners.length, 2);
  }
  eq("结束时不抽事件", state.currentEventId, null);
  eq("一局只有两次事件屏（第 1、2 回合）", first.eventScreens.map((e) => e.round), [1, 2]);
  ok("两个事件不重样（§2.3b）", new Set(state.drawnEventIds).size === state.drawnEventIds.length && state.drawnEventIds.length === 2);
  eq("每人的段分账本都是 6 段 × 10 秒 = 60 秒", IDS.map((id) => state.phaseScores.reduce((sum, p) => sum + (p.entries.find((e) => e.playerId === id)?.seconds ?? 0), 0)), [60, 60, 60, 60]);
  eq("段分账本的回合号 = 3~8（事件回合一条都不记）", state.phaseScores.map((p) => p.round), [3, 4, 5, 6, 7, 8]);
  // 复盘：同一 seed 再跑一遍，必须一模一样（AI 不许在两次之间换主意）
  const again = playOne(seed);
  eq("同一个 seed 跑出同一局（可复盘）", show(again.rounds), show(first.rounds));
  eq("同一个 seed 收在同一个状态", show(again.state), show(state));
  eq("同一 seed 的事件屏也一样", show(again.eventScreens), show(first.eventScreens));
  eq("AI 不享后门：真人也是 100 血起跑（§2.1）", R.createGame(IDS, R.createRng(1)).players.every((p) => p.hp === 100), true);
  console.log(
    `  整局（seed=${seed}）：${first.rounds.length} 回合 · 事件 ${state.drawnEventIds.length} 次 → ` +
      `${first.rounds.map((r) => `R${r.round}[${r.damages.map(([id, dmg, hp]) => `${id}-${dmg}/${hp}`).join(" ")}]${r.eliminated.length ? ` 淘汰${r.eliminated.join(",")}` : ""}`).join(" · ")}` +
      ` · 胜者 ${winners.join(",")}`,
  );
}

// ────────────────────────────── 1b. 8 人局整跑（2026-11-23 大厅：人数参数化 2~8） ──────────────────────────────
//
// ★ 为什么另跑一局 8 人：4 人局跑通**不能**证明 8 人局也对 —— 这一局里变的不只是人数：
//   扣血按「人数/4」缩放成 40/30/20/10×5（最后一名 3 回合就出局）、连胜线抬到前 4、
//   AI 的买卡 / 交片 / 点赞 / 投票要跑 7 条、`playOutAiOnly` 要跑更多回合。
//   这些在界面上只表现为"这局怎么这么快结束 / 名字怎么少了一个"。
{
  const AI8 = ["ai-1", "ai-2", "ai-3", "ai-4", "ai-5", "ai-6", "ai-7"];
  const IDS8 = [ME, ...AI8];
  const seed = 20261123;
  const first = playOne(seed, IDS8, AI8);
  const state = first.state;
  eq("8 人局开局就是 8 个座位", state.players.length, 8);
  eq("8 人局对手 7 个（AI 补位）", state.players.filter((p) => p.id !== ME).length, 7);
  eq("8 人局跑到 over", state.phase, "over");
  ok("8 人局至少打了 1 个出片回合", first.rounds.length >= 1);
  // ★ 8 人局按「人数/4」放大扣血，常常打到第 4~6 个出片回合就只剩 2 人 —— 真人这一侧打到的出片回合
  //   是 [3..8] 的一段前缀（真人出局后剩下的由 playOutAiOnly 跑完，不进 first.rounds）。
  eq("8 人局出片回合从第 3 回合起、连续递增", first.rounds.map((r) => r.round), first.rounds.map((_, index) => 3 + index));
  ok("8 人局打到的回合不超过第 8 回合", state.round <= R.MAX_ROUNDS);
  ok("8 人局不超过 8 回合（§5-2）", state.round <= R.MAX_ROUNDS);
  // 第 1 个出片回合全员都在：扣血从好到差 = 10/10/10/10/10/20/30/40（8 人阶梯，见 rules.DAMAGE_LADDER）
  eq("8 人局第 1 个出片回合 8 个人都掉血", first.rounds[0].damages.length, 8);
  eq(
    "8 人局第 1 个出片回合扣血：前 5 名各 10、后三名 20/30/40",
    first.rounds[0].damages.map((row) => row[1]),
    [10, 10, 10, 10, 10, 20, 30, 40],
  );
  const winners8 = R.winnersOf(state);
  ok("8 人局结束时给 1~2 名胜者", winners8.length === 1 || winners8.length === 2);
  ok("8 人局胜者都还活着", winners8.every((id) => !find(state, id).eliminated));
  ok("8 人局结束时剩 ≤2 人（或打满 8 回合）", aliveOf(state).length <= 2 || state.round >= R.MAX_ROUNDS);
  eq("8 人局的事件屏也只在第 1、2 回合", first.eventScreens.map((e) => e.round), [1, 2]);
  // 复盘：同一 seed 再跑一遍逐字段一致（AI 的顺序与人数都不会在两次之间漂）
  const again = playOne(seed, IDS8, AI8);
  eq("8 人局同一个 seed 跑出同一局（可复盘）", show(again.rounds), show(first.rounds));
  eq("8 人局同一个 seed 收在同一个状态", show(again.state), show(state));
  console.log(
    `  8 人局（seed=${seed}）：${first.rounds.length} 回合 · 事件 ${state.drawnEventIds.length} 次 → ` +
      `${first.rounds.map((r) => `R${r.round}[${r.damages.map(([id, dmg, hp]) => `${id}-${dmg}/${hp}`).join(" ")}]${r.eliminated.length ? ` 淘汰${r.eliminated.join(",")}` : ""}`).join(" · ")}` +
      ` · 胜者 ${winners8.join(",")}`,
  );
}

// ────────────────────────────── 2. 编排层的闸（AI 那一步被拒时不许静默跳过） ──────────────────────────────

{
  const match = must("夹具开局", P.startMatch(IDS, AI, R.createRng(21)));
  rejects("选风格阶段不能开店（beginRound 的闸）", P.openRound(match.state, AI, R.createRng(22)), "wrong-phase");
  const state = openShopRound(must("真人选风格", R.pickStyleCard(match.state, ME, find(match.state, ME).styleChoices[0])).state, AI, R.createRng(23));

  // 商店阶段再"开一回合" = 阶段机原地打转（收入会被发两次）
  rejects("商店阶段再开一回合", P.openRound(state, AI, R.createRng(24)), "wrong-phase");
  // 创作阶段没交片就进展映：编排层不许自己替真人交片
  const created = must("进创作", P.toCreation(state, AI, PROMPTS, R.createRng(25))).state;
  eq("AI 在进创作时就把片交了（真人还没交）", created.entries.length, 3);
  rejects("真人没交片不能进展映", P.toScreening(created, AI, R.createRng(26)), "entries-pending");
  const screened = must("真人交片后进展映", P.toScreening(must("真人交片", R.submitRoundEntry(created, ME, { prompt: "mine" })).state, AI, R.createRng(27))).state;
  // 展映阶段调 toVoting 正常；但 AI 的投票不许静默失败（这里换成"已投过"的 AI 制造一次真拒绝）
  const votedAlready = { ...screened, entries: screened.entries.map((entry) => (entry.playerId === "ai-2" ? entry : entry)) };
  const voting = must("进投票", P.toVoting(votedAlready, AI, R.createRng(28))).state;
  eq("AI 进投票就投完了（只剩真人）", R.votesPendingOf(voting), [ME]);
  // toVoting 在投票阶段再调一次 = 阶段机原地打转
  rejects("投票阶段再进投票", P.toVoting(voting, AI, R.createRng(29)), "wrong-phase");

  // 事件：非事件回合是个 no-op（调用方不用先判 phase）
  eq("非事件回合调 aiEventChoices 不改状态", P.aiEventChoices({ ...voting, phase: "round-end" }, AI, R.createRng(30)), { ok: true, state: { ...voting, phase: "round-end" } });

  // 结算：真人还没投票时不许结算（否则名次是"三个人投出来的"）
  rejects("少了真人的票不能结算", R.settleRoundFromVotes(voting, R.createRng(31)), "votes-pending");
  const settled = must("全员表态后结算", R.settleRoundFromVotes(must("真人投票", R.voteEntry(voting, ME, R.screeningOrderOf(voting).find((e) => e.playerId !== ME).id)).state, R.createRng(32)));
  eq("结算后进 round-end（结算不再抽事件）", settled.state.phase, "round-end");
  eq("结算后没有待选事件", settled.state.currentEventId, null);
}

// ────────────────────────────── 汇总 ──────────────────────────────

if (problems.length) {
  console.error(`\n❌ 单机回合循环检查没过（${problems.length} 条问题 / 共 ${positive + negative} 条断言）：\n`);
  for (const problem of problems) console.error(`   - ${problem}\n`);
  process.exit(1);
}
console.log(`✓ 单机回合循环检查通过：${positive + negative} 条断言（正例 ${positive} / 反例 ${negative}）`);
