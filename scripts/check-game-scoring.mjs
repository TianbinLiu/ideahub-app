#!/usr/bin/env node
// 构建门禁：对局**计分链**（2026-11-28，主人规格）—— 段分公式 / 利息 / 点赞投票合法性 / 6 段 60 秒。
//
// ★★ 为什么必须有这一道：这三样**错了都不报错**。
//   · 段分公式：系数写错只表现为"排行榜顺序怪怪的"，而玩家从屏幕上看不出是 20 写成了 2；
//   · 利息：10~19→1 … ≥50→5 是主人逐格钉的，边界（9 / 10 / 19 / 20 / 49 / 50）错一格就是白送或白扣金币；
//   · 投票合法性：不能投自己 / 一人一票 / 不能赞自己 —— 界面禁用态与 rules 回执读的是同一份纯函数，
//     但"读同一份"这件事本身要靠这里钉住，否则哪天有人在组件里又拼一遍 if，症状是"按钮能点、点下去被拒"。
//   · 6 段 × 10 秒：段数或时长写回 5/8，界面不会有任何异常，只有"每人 60 秒"这条规格当场不成立。
//   所以与 rules / matchflow 的检查同一条纪律：**import 线上那一份纯模块**跑正反例，
//   接线（store / UI / 生成）用源码断言钉住，不重写一遍逻辑。
//
// 用法：node scripts/check-game-scoring.mjs
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const load = (rel) => import(url.pathToFileURL(path.join(root, rel)).href);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const S = await load("src/studio/game/scoring.ts");
const R = await load("src/studio/game/rules.ts");
// 联机结算的段分账本（2026-11-28，服务端 PR #164）：解析 / 全量替换 / 闸门都是零依赖纯函数
const L = await load("src/studio/game/phaseLedger.ts");

const problems = [];
let positive = 0;
const fail = (msg) => problems.push(msg);
const eq = (label, got, want) => {
  positive += 1;
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) fail(`${label}\n      want ${w}\n      got  ${g}`);
};
const ok = (label, cond) => {
  positive += 1;
  if (!cond) fail(`${label}：期待成立，实际是假`);
};
const must = (label, result) => {
  positive += 1;
  if (!result?.ok) {
    fail(`${label}：被拒（${result?.reason ?? "?"}）`);
    throw new Error(`${label} rejected: ${result?.reason}`);
  }
  return result;
};

// ── 1. 规格常量：10 秒 / 6 段 / 60 秒（主人逐字钉的那三格）────────────────────
console.log("1) 规格常量（SEGMENT_SECONDS / MATCH_PHASES / MATCH_SECONDS）");
{
  eq("每段固定 10 秒", S.SEGMENT_SECONDS, 10);
  eq("一局 6 个阶段", S.MATCH_PHASES, 6);
  eq("每人一局 60 秒", S.MATCH_SECONDS, 60);
  eq("规则层的占位视频时长 = 10 秒（转发 scoring，不另写）", R.VIDEO_SECONDS, 10);
  // ★ 2026-11-28（事件回合）：MAX_ROUNDS 不再是 MATCH_PHASES —— 8 = 2 个事件回合 + 6 个出片回合。
  //   段数仍由 scoring.MATCH_PHASES 一处说了算；rules 从它推回合上限（见 rules.ts 的 EVENT_ROUNDS 头 ★）。
  eq("规则层的回合上限 = 8（2 个事件回合 + 6 个出片回合）", R.MAX_ROUNDS, 8);
  eq("事件回合 = 第 1、2 回合", R.EVENT_ROUNDS, [1, 2]);
  eq("出片回合 = 第 3~8 回合（正好 6 段）", R.SEGMENT_ROUNDS, [3, 4, 5, 6, 7, 8]);
  eq("段号与回合号分开：第 3 回合 = 第 1 段、第 8 回合 = 第 6 段", [R.segmentNoOf(3), R.segmentNoOf(8)], [1, 6]);
  eq("事件回合没有段号 / 段分", [R.segmentNoOf(1), R.segmentNoOf(2)], [0, 0]);
  eq("段分系数：基础 100 / 人物 20 / 道具 6 / 赞 4 / 投 12", [
    S.BASE_SEGMENT_SCORE,
    S.ROLE_CARD_SCORE,
    S.ITEM_CARD_SCORE,
    S.LIKE_SCORE,
    S.VOTE_SCORE,
  ], [100, 20, 6, 4, 12]);
  eq("利息步长 10 / 上限 5", [S.INTEREST_STEP_GOLD, S.INTEREST_CAP], [10, 5]);
}

// ── 2. 段分公式：每一项单独算一遍 + 上限组合 + 坏值兜底 ──────────────────────
console.log("2) 段分公式（segmentScoreOf）");
{
  const score = (input) => S.segmentScoreOf(input);
  eq("空镜 / 没赞没票 = 基础分 100", score({}).total, 100);
  eq("1 张人物卡 = 120", score({ roles: 1 }).total, 120);
  eq("4 张人物卡 = 180（4 个角色位）", score({ roles: 4 }).total, 180);
  eq("1 张道具 = 106", score({ items: 1 }).total, 106);
  eq("12 张道具（4 角色 × 3 张上限）= 172", score({ items: 12 }).total, 172);
  eq("2 个赞 = 108", score({ likes: 2 }).total, 108);
  eq("1 票 = 112", score({ votes: 1 }).total, 112);
  eq("满了：100 + 80 + 72 + 3×4 + 3×12 = 300", score({ roles: 4, items: 12, likes: 3, votes: 3 }).total, 300);
  eq("段分五项明细", score({ roles: 2, items: 1, likes: 1, votes: 1 }), {
    base: 100,
    rolePoints: 40,
    itemPoints: 6,
    likePoints: 4,
    votePoints: 12,
    total: 162,
  });
  // 公式方向（主人：投票权重 > 点赞；人物越多分越高；道具越多分越高）
  ok("一票的权重是点赞的 3 倍（12 vs 4）", S.VOTE_SCORE === 3 * S.LIKE_SCORE);
  ok("多一张人物卡一定更高（严格单调）", [1, 2, 3, 4].every((n) => score({ roles: n }).total > score({ roles: n - 1 }).total));
  ok("多一张道具一定更高", Array.from({ length: 12 }, (_, i) => i + 1).every((n) => score({ items: n }).total > score({ items: n - 1 }).total));
  ok("4 张人物卡的分 > 12 张道具的分（堆道具压不过点名人物）", score({ roles: 4 }).total > score({ items: 12 }).total - S.BASE_SEGMENT_SCORE);
  // 坏值：负数 / 小数 / NaN / 字符串都不许让 total 变成 NaN 或负数
  eq("负数按 0", score({ roles: -3 }).total, 100);
  eq("小数向下取整", score({ items: 1.9 }).total, 106);
  eq("NaN 按 0", score({ likes: Number.NaN, votes: Number.NaN }).total, 100);
  eq("字符串按 0（不让无类型调用混进来）", score({ votes: "3" }).total, 100);
  eq("可以试算别的基础分（检查脚本专用口）", score({ base: 50, roles: 1 }).total, 70);
}

// ── 3. 一期段分账本：从作品折角色数 / 道具数（场景卡不计） ────────────────────
console.log("3) 一期的段分账本（phaseScoreOf）");
{
  const cards = (...types) => types.map((type) => ({ type }));
  const phase = S.phaseScoreOf(3, [
    { playerId: "p1", cards: cards("role", "role", "item", "item", "scene"), likes: 2, votes: 1 },
    { playerId: "p2", cards: cards("scene"), likes: 0, votes: 2 },
    { playerId: "p3", cards: [], likes: 1, votes: 0 },
  ]);
  eq("回合号写进账本", phase.round, 3);
  eq("三个人各一条", phase.entries.map((e) => e.playerId), ["p1", "p2", "p3"]);
  eq("p1：2 人物 + 2 道具 + 2 赞 + 1 票", phase.entries[0], {
    playerId: "p1",
    seconds: 10,
    roles: 2,
    items: 2,
    likes: 2,
    votes: 1,
    base: 100,
    rolePoints: 40,
    itemPoints: 12,
    likePoints: 8,
    votePoints: 12,
    total: 172,
  });
  eq("场景卡不计进人物 / 道具（p2 只有场景 = 空镜底分）", [phase.entries[1].roles, phase.entries[1].items, phase.entries[1].total], [0, 0, 124]);
  eq("空镜 + 1 赞 = 104", phase.entries[2].total, 104);
  eq("每段秒数**钉死 10**（真出片 10.04 秒也不让计分口径抖）", phase.entries.map((e) => e.seconds), [10, 10, 10]);
  eq("同一份输入同一份输出（纯函数）", S.phaseScoreOf(3, [
    { playerId: "p1", cards: cards("role", "role", "item", "item", "scene"), likes: 2, votes: 1 },
    { playerId: "p2", cards: cards("scene"), likes: 0, votes: 2 },
    { playerId: "p3", cards: [], likes: 1, votes: 0 },
  ]), phase);
}

// ── 4. 6 期累计排行：总分相加 / 60 秒 / 同分同名次 / 定序 ─────────────────────
console.log("4) 累计排行（matchLeaderboardOf）");
{
  const phase = (round, rows) => ({
    round,
    entries: rows.map(([playerId, total, likes, votes]) => ({ playerId, seconds: 10, likes, votes, total })),
  });
  const phases = [
    phase(1, [["p1", 116, 1, 1], ["p2", 120, 2, 1]]),
    phase(2, [["p1", 120, 2, 1], ["p2", 116, 1, 1]]),
    phase(3, [["p1", 100, 0, 1], ["p2", 100, 0, 1]]),
    phase(4, [["p1", 140, 1, 2], ["p2", 100, 0, 1]]),
    phase(5, [["p1", 0, 0, 0], ["p2", 120, 2, 1]]),
    phase(6, [["p1", 116, 1, 1], ["p2", 116, 1, 1]]),
  ];
  const rows = S.matchLeaderboardOf(phases, ["p1", "p2", "p3"]);
  eq("按总分从高到低（p2 672 / p1 592 / p3 0）", rows.map((r) => [r.playerId, r.total]), [["p2", 672], ["p1", 592], ["p3", 0]]);
  eq("6 期合计 = 每条段分直接相加（p2 120+116+100+100+120+116）", rows[0].total, 672);
  eq("已结算段数 / 满局 60 秒", [rows[0].phases, rows[0].seconds], [6, 60]);
  eq("最近一期的段分（第 6 期 116）", rows[0].lastPhaseTotal, 116);
  eq("名次：p2 第 1、p1 第 2、0 分的 p3 第 3", rows.map((r) => r.rank), [1, 2, 3]);
  eq("账本里没有的人补 0 分（不淘汰出榜）", rows[2].total, 0);
  // 同分：同名次；显示顺序按 票 → 赞 → playerId 定死
  const tied = S.matchLeaderboardOf(
    [phase(1, [["a", 100, 1, 1], ["b", 100, 2, 2], ["c", 100, 1, 1]])],
    [],
  );
  eq("同分同名次", tied.map((r) => r.rank), [1, 1, 1]);
  eq("同分时票多的人排前（b 2 票）", tied[0].playerId, "b");
  eq("票也同时按 playerId 定序（a 在 c 前）", tied.slice(1).map((r) => r.playerId), ["a", "c"]);
  // 被淘汰 / 中途没交片的人：只算他真有的那几段，不满 60 秒
  const partial = S.matchLeaderboardOf([phase(1, [["p1", 100, 0, 0], ["p2", 100, 0, 0]]), phase(2, [["p1", 100, 0, 0]])], ["p1", "p2"]);
  eq("中途退出的人只有已结算的段", [partial[0].phases, partial[0].seconds, partial[1].phases, partial[1].seconds], [2, 20, 1, 10]);
  eq("账本总秒数：2 人 × 6 段 × 10 秒 = 120", S.totalSecondsOf(phases), 120);
  eq("6 期账本 = 满局", S.matchCompleteOf(phases), true);
  eq("5 期账本 = 还没打满", S.matchCompleteOf(phases.slice(0, 5)), false);
}

// ── 5. 利息：主人逐格钉的边界（9 / 10 / 19 / 20 / 49 / 50）──────────────────
console.log("5) 利息（interestOf / interestGrantOf / rules.interestFor）");
{
  const table = [
    [0, 0],
    [9, 0],
    [10, 1],
    [19, 1],
    [20, 2],
    [29, 2],
    [30, 3],
    [39, 3],
    [40, 4],
    [49, 4],
    [50, 5],
    [51, 5],
    [100, 5],
    [-5, 0],
    [Number.NaN, 0],
    [19.9, 1],
  ];
  for (const [gold, want] of table) eq(`利息 ${gold} 金 → ${want}`, S.interestOf(gold), want);
  eq("19 金发 1 点，发之后 20（下一格刚好卡在 20→2）", S.interestGrantOf(19), { before: 19, interest: 1, after: 20 });
  eq("坏金币不产生 NaN", S.interestGrantOf(Number.NaN), { before: 0, interest: 0, after: 0 });
  // 规则层转发同一份：边界逐格对一遍（两处不一致 = HUD 说 +1、结算扣 +2）
  eq("rules.interestFor 与 scoring.interestOf 逐格一致", table.map(([gold]) => R.interestFor(gold)), table.map(([, want]) => want));
  eq("rules 的利息常量也是 10 / 5（转发 scoring）", [R.INTEREST_PER, R.INTEREST_CAP], [S.INTEREST_STEP_GOLD, S.INTEREST_CAP]);
  // incomeFor 的利息那一项按**发钱前**的金币算
  const rich = { gold: 35, winStreak: 0, loseStreak: 0 };
  eq("35 金时本回合利息 = 3（incomeFor 一处算）", R.incomeFor(rich).interest, 3);
}

// ── 6. 点赞 / 投票合法性（纯函数，界面禁用态读同一份）────────────────────────
console.log("6) 点赞 / 投票合法性（likeRejectionOf / voteRejectionOf / 禁用态）");
{
  const like = (patch = {}) =>
    S.likeRejectionOf({ viewerId: "me", ownerId: "you", phase: "screening", entryExists: true, likedBy: [], ...patch });
  eq("给别人点赞（展映）= 合法", like(), null);
  eq("投票阶段也能点赞（投票页两个动作同屏）", like({ phase: "voting" }), null);
  eq("不能赞自己", like({ ownerId: "me" }), "self-like");
  eq("自己那条已经赞过也先说'不能赞自己'", like({ ownerId: "me", likedBy: ["me"] }), "self-like");
  eq("同一条只能赞一次", like({ likedBy: ["me"] }), "entry-already-liked");
  eq("别条别人赞过不影响我", like({ likedBy: ["other"] }), null);
  eq("商店阶段不能点赞", like({ phase: "shop" }), "wrong-phase");
  eq("作品不存在", like({ entryExists: false }), "entry-not-found");

  const vote = (patch = {}) =>
    S.voteRejectionOf({ viewerId: "me", ownerId: "you", phase: "voting", entryExists: true, spoken: false, ...patch });
  eq("给别人投票 = 合法", vote(), null);
  eq("不能投自己", vote({ ownerId: "me" }), "self-vote");
  eq("一人一票（投过 / 弃过都算表态）", vote({ spoken: true }), "already-voted");
  eq("展映阶段还不能投票", vote({ phase: "screening" }), "wrong-phase");
  eq("作品不存在", vote({ entryExists: false }), "entry-not-found");

  // 禁用态（界面只读它，不自己拼 if）
  eq("自己那条：点赞禁用理由是 self", S.likeStateOf({ phase: "screening", mine: true, likedByMe: false }), { enabled: false, reason: "self" });
  eq("已赞：禁用理由是 liked", S.likeStateOf({ phase: "voting", mine: false, likedByMe: true }), { enabled: false, reason: "liked" });
  eq("别人那条：可以赞", S.likeStateOf({ phase: "screening", mine: false, likedByMe: false }), { enabled: true, reason: null });
  eq("自己那条：投票禁用理由是 self", S.voteStateOf({ phase: "voting", mine: true, votedByMe: false, spoken: false }), { enabled: false, reason: "self" });
  eq("已投：禁用理由是 voted", S.voteStateOf({ phase: "voting", mine: false, votedByMe: true, spoken: true }), { enabled: false, reason: "voted" });
  eq("投过别人之后其余人禁用理由是 spoken", S.voteStateOf({ phase: "voting", mine: false, votedByMe: false, spoken: true }), { enabled: false, reason: "spoken" });
  eq("还没到投票阶段：禁用理由是 closed", S.voteStateOf({ phase: "screening", mine: false, votedByMe: false, spoken: false }), { enabled: false, reason: "closed" });
}

// ── 7. 规则接线：自赞 / 自投被 rules 拒、赞的阶段、6 期账本真的记满 ────────────
console.log("7) 规则接线（likeEntry / voteEntry / settleRoundFromVotes / 6 期账本）");
{
  const IDS = ["p1", "p2"];
  const entryId = (state, playerId) => R.roundEntryId(state.round, playerId);
  /** 事件回合全员跳过 + 关闭事件屏（计分这一节不关心事件收益，金币也不影响段分）。 */
  const closeEventRound = (state) => {
    let next = state;
    while (next.phase === "event") {
      const picker = next.players.find((p) => !p.eliminated && next.eventPicks[p.id] === undefined);
      if (!picker) break;
      next = must(`${picker.id} 跳过事件`, R.skipEventChoice(next, picker.id)).state;
    }
    return must("关闭事件屏回桌面", R.closeEventRound(next)).state;
  };
  const toScreening = () => {
    const rng = R.createRng(21);
    let state = R.createGame(IDS, rng);
    for (const id of IDS) {
      const player = state.players.find((p) => p.id === id);
      state = must(`选风格 ${id}`, R.pickStyleCard(state, id, player.styleChoices[0])).state;
    }
    // 单机第 1、2 回合是事件回合：跳过 + 关屏，第 3 回合才是商店 / 出片回合。
    state = must("开第 1 回合（事件回合）", R.beginRound(state, rng)).state;
    state = closeEventRound(state);
    state = must("开第 2 回合（事件回合）", R.beginRound(state, rng)).state;
    state = closeEventRound(state);
    state = must("开第 3 回合（第 1 个出片回合）", R.beginRound(state, rng)).state;
    state = must("进创作", R.enterCreation(state)).state;
    for (const id of IDS) state = must(`交片 ${id}`, R.submitRoundEntry(state, id, { prompt: `${id} round 3` })).state;
    state = must("进第一期的展映", R.enterScreening(state)).state;
    return { state, rng };
  };

  const { state: screened, rng } = toScreening();
  eq("交片默认时长 = 10 秒（VIDEO_SECONDS 转发）", screened.entries.map((e) => e.seconds), [10, 10]);
  // 自赞：rules 拒，且原因码与纯函数一致
  eq("rules.likeEntry 拒自赞（self-like）", R.likeEntry(screened, "p1", entryId(screened, "p1")).reason, "self-like");
  const liked = must("给对手点赞", R.likeEntry(screened, "p1", entryId(screened, "p2"))).state;
  eq("点赞数落在作品上", R.entryById(liked, entryId(liked, "p2")).likedBy, ["p1"]);
  eq("同一条再点一次被拒", R.likeEntry(liked, "p1", entryId(liked, "p2")).reason, "entry-already-liked");
  const voting = must("进展映→投票", R.enterVoting(liked)).state;
  eq("投票阶段还能补赞（投票页同屏）", R.likeEntry(voting, "p1", entryId(voting, "p1")).reason, "self-like");
  eq("rules.voteEntry 拒自投（self-vote）", R.voteEntry(voting, "p1", entryId(voting, "p1")).reason, "self-vote");
  const voted = must("投给对手", R.voteEntry(voting, "p1", entryId(voting, "p2"))).state;
  eq("一人一票", R.voteEntry(voted, "p1", entryId(voted, "p2")).reason, "already-voted");
  eq("投完不能弃权", R.abstainVote(voted, "p1").reason, "already-voted");
}

{
  // 一整局 2 人 × 6 段（第 1、2 回合是事件回合，第 3~8 回合出片）：每段两人互相点赞 / 投票，
  // 段分应恒为 116，账本 6 条、每人 60 秒。
  const rng = R.createRng(31);
  const IDS = ["p1", "p2"];
  let state = R.createGame(IDS, rng);
  for (const id of IDS) {
    const player = state.players.find((p) => p.id === id);
    state = must(`整局选风格 ${id}`, R.pickStyleCard(state, id, player.styleChoices[0])).state;
  }
  const phaseTotals = [];
  for (let round = 1; round <= R.MAX_ROUNDS; round += 1) {
    state = must(`第 ${round} 回合开张`, R.beginRound(state, rng)).state;
    if (state.phase === "event") {
      // 事件回合：只选事件、不加段分（账本这一拍不许长）。
      eq(`第 ${round} 回合（事件回合）不记段分`, state.phaseScores.length, phaseTotals.length);
      while (state.phase === "event") {
        const picker = state.players.find((p) => !p.eliminated && state.eventPicks[p.id] === undefined);
        if (!picker) break;
        state = must(`第 ${round} 期 ${picker.id} 跳过事件`, R.skipEventChoice(state, picker.id)).state;
      }
      state = must(`第 ${round} 回合关闭事件屏`, R.closeEventRound(state)).state;
      continue;
    }
    state = must(`第 ${round} 期创作`, R.enterCreation(state)).state;
    for (const id of IDS) state = must(`第 ${round} 期交片 ${id}`, R.submitRoundEntry(state, id, { prompt: `${id} round ${round}` })).state;
    state = must(`第 ${round} 期展映`, R.enterScreening(state)).state;
    for (const id of IDS) {
      const target = IDS.find((other) => other !== id);
      state = must(`第 ${round} 期点赞 ${id}`, R.likeEntry(state, id, R.roundEntryId(state.round, target))).state;
    }
    state = must(`第 ${round} 期投票`, R.enterVoting(state)).state;
    for (const id of IDS) {
      const target = IDS.find((other) => other !== id);
      state = must(`第 ${round} 期投票 ${id}`, R.voteEntry(state, id, R.roundEntryId(state.round, target))).state;
    }
    const settled = must(`第 ${round} 期结算`, R.settleRoundFromVotes(state, rng));
    state = settled.state;
    phaseTotals.push(state.phaseScores[state.phaseScores.length - 1]);
  }
  eq("一局结算满 6 段账本（事件回合一条都不记）", state.phaseScores.length, 6);
  eq("账本回合号 3..8（事件回合 1/2 没有段分）", state.phaseScores.map((p) => p.round), [3, 4, 5, 6, 7, 8]);
  eq("每段两人各一条", state.phaseScores.map((p) => p.entries.map((e) => e.playerId)), Array.from({ length: 6 }, () => ["p1", "p2"]));
  eq("互相赞 + 互相投 ⇒ 每段 100 + 4 + 12 = 116", phaseTotals.map((p) => p.entries.map((e) => e.total)), Array.from({ length: 6 }, () => [116, 116]));
  eq("每段记 10 秒", phaseTotals.map((p) => p.entries.map((e) => e.seconds)), Array.from({ length: 6 }, () => [10, 10]));
  eq("一局结束在 over（第 8 回合打满 = 2 事件 + 6 段）", [state.round, state.phase], [8, "over"]);
  const board = S.matchLeaderboardOf(state.phaseScores, IDS);
  eq("最终排行：两人同分同名次（每人 6×116=696）", board.map((r) => [r.playerId, r.total, r.rank, r.seconds]), [
    ["p1", 696, 1, 60],
    ["p2", 696, 1, 60],
  ]);
  eq("view.scoreboardOf 读同一份账本（界面不重算）", S.matchLeaderboardOf(state.phaseScores, IDS).map((r) => r.total), board.map((r) => r.total));
}

// ── 8. 联机结算的段分账本（2026-11-28，服务端 PR #164）───────────────────────
// ★★ 为什么必须正反例：服务端下发 `settlement.phaseScores` 之后，App 的联机榜与单机账本读的是
//   同一本账 —— 解析错一格 / 重复回合没去重 / 老服务端缺字段时清空了本机账本，**都不报错**，
//   只表现为"联机榜的分比单机低一截"或"打完一局分没了"。闸门（弹不弹）也收在这里，判据只有一处。
console.log("8) 联机段分账本（parsePhaseScores / applySettlementLedger / leaderboardPhasesOf）");
{
  const entry = (patch = {}) => ({
    playerId: "u1",
    seconds: 10,
    roles: 2,
    items: 1,
    likes: 3,
    votes: 1,
    base: 100,
    rolePoints: 40,
    itemPoints: 6,
    likePoints: 12,
    votePoints: 12,
    total: 170,
    ...patch,
  });
  const phase = (round, entries = [entry()]) => ({ round, entries });

  // ── 正例：一份正常账本原样认得 ──
  eq("一份 2 段的正常账本原样认得", L.parsePhaseScores([phase(1), phase(2, [entry({ playerId: "u2", total: 120 })])]), [
    phase(1),
    phase(2, [entry({ playerId: "u2", total: 120 })]),
  ]);
  eq("形状与 App PhaseScore 逐字同形（字段一个不多一个不少）", Object.keys(L.parsePhaseScores([phase(1)])[0].entries[0]), [
    "playerId",
    "seconds",
    "roles",
    "items",
    "likes",
    "votes",
    "base",
    "rolePoints",
    "itemPoints",
    "likePoints",
    "votePoints",
    "total",
  ]);
  eq("小数计数向下取整（卡数 / 秒数没有半个）", L.parsePhaseScores([phase(1, [entry({ roles: 2.9, total: 170.9 })])])[0].entries[0], {
    ...entry({ roles: 2, total: 170 }),
  });

  // ── 反例：缺字段 / 空数组 / 坏形状 → 没有可用账本（老服务端那条退路）──
  eq("缺字段（老服务端没有这一位）→ null", L.parsePhaseScores(undefined), null);
  eq("null → null", L.parsePhaseScores(null), null);
  eq("空数组 → null（不是一份 0 段的账本，见 phaseLedger 文件头）", L.parsePhaseScores([]), null);
  eq("不是数组 → null", L.parsePhaseScores("[{\"round\":1}]"), null);
  eq("回合号 0 / 小数 → null", [L.parsePhaseScores([phase(0)]), L.parsePhaseScores([phase(1.5)])], [null, null]);
  eq("缺 entries → null", L.parsePhaseScores([{ round: 1 }]), null);
  eq("entries 不是数组 → null", L.parsePhaseScores([{ round: 1, entries: "u1" }]), null);
  eq("playerId 空串 → null", L.parsePhaseScores([phase(1, [entry({ playerId: "" })])]), null);
  eq("缺一个分项 → null", L.parsePhaseScores([phase(1, [{ ...entry(), total: undefined }])]), null);
  eq("total 是字符串 → null", L.parsePhaseScores([phase(1, [entry({ total: "170" })])]), null);
  eq("total 是 NaN → null", L.parsePhaseScores([phase(1, [entry({ total: Number.NaN })])]), null);
  eq("负数 → null", L.parsePhaseScores([phase(1, [entry({ roles: -1 })])]), null);
  eq(
    "半份坏的整份不认（不做'能读多少读多少'：少一段的累计分是静默错）",
    L.parsePhaseScores([phase(1), { round: 2, entries: [{ playerId: "u1" }] }]),
    null,
  );

  // ── 重复回合：只留最后一份、按回合号升序（累计分不翻倍）──
  const dedup = L.parsePhaseScores([
    phase(2, [entry({ playerId: "late", total: 999 })]),
    phase(1),
    phase(2, [entry({ playerId: "u1", total: 130 })]),
  ]);
  eq("同一回合出现多次：只留最后一份（不是两条相加）", dedup.length, 2);
  eq("按回合号升序（不依赖下发顺序）", dedup.map((one) => one.round), [1, 2]);
  eq("重复的那一段用的是最后一份的内容", [dedup[1].entries.length, dedup[1].entries[0].total], [1, 130]);

  // ── 全量替换（幂等）+ 老服务端兼容 ──
  const one = L.parsePhaseScores([phase(1)]);
  const two = L.parsePhaseScores([phase(1), phase(2)]);
  const first = L.applySettlementLedger([], one);
  eq("第一次收到：替换本机账本（changed=true）", [first.changed, first.ledger === one], [true, true]);
  const duplicate = L.applySettlementLedger(first.ledger, L.parsePhaseScores([phase(1)]));
  eq("重复收到同一份：changed=false、账本引用不变（幂等不翻倍）", [duplicate.changed, duplicate.ledger === first.ledger], [false, true]);
  const grown = L.applySettlementLedger(first.ledger, two);
  eq("下一回合：全量替换（2 段 = 服务端那 2 段，不是在本机 1 段上又追加 2 段）", [grown.changed, grown.ledger.length], [true, 2]);
  const legacy = L.applySettlementLedger(grown.ledger, L.parsePhaseScores(undefined));
  eq("老服务端（缺字段）：账本原样保留、不清空", [legacy.changed, legacy.ledger === grown.ledger, legacy.ledger.length], [false, true, 2]);
  const emptyIncoming = L.applySettlementLedger(grown.ledger, []);
  eq("空数组也不清空本机账本（最不能发生的事）", [emptyIncoming.changed, emptyIncoming.ledger.length], [false, 2]);

  // ── 闸门：有账本就弹、没有就退回旧面板（弹不弹只问这一处）──
  eq("闸门：null / undefined / 空数组都不弹", [L.leaderboardPhasesOf(null), L.leaderboardPhasesOf(undefined), L.leaderboardPhasesOf([])], [null, null, null]);
  eq("闸门：有账本就弹（引用原样交出）", L.leaderboardPhasesOf(one) === one, true);
  eq("带 phaseScores 的结算 → 账本非空 → 弹", L.leaderboardPhasesOf(L.applySettlementLedger([], one).ledger) !== null, true);
  eq("不带 phaseScores 的结算 → 本机空账本 → 不弹", L.leaderboardPhasesOf(L.applySettlementLedger([], null).ledger), null);

  // ── 重复收到同一份结算：累计分 / 段数不翻倍 ──
  const boardOnce = S.matchLeaderboardOf(first.ledger);
  const twice = L.applySettlementLedger(first.ledger, L.parsePhaseScores([phase(1)])).ledger;
  eq("重复收到不翻倍：累计分不变", S.matchLeaderboardOf(twice).map((row) => row.total), boardOnce.map((row) => row.total));
  eq("重复收到不翻倍：段数仍是 1", [twice.length, twice[0].entries.length], [1, 1]);

  // ── 交片上报的两个数：与单机账本同一张卡表（castCardsOf）──
  const card = (type, id) => ({ id, type, quality: 1, name: id });
  const player = (patch = {}) => ({ table: { roles: [null, null, null, null], scene: null }, equipment: [], bag: [], ...patch });
  eq(
    "交片计数：2 人物 + 1 场景 + 2 件道具 = 2/2（场景卡不算人物，背包里没摆的不算）",
    R.castCountsOf(
      player({
        table: { roles: [card("role", "r1"), card("role", "r2"), null, null], scene: card("scene", "s1") },
        equipment: [
          { roleCardId: "r1", item: card("item", "i1") },
          { roleCardId: "r2", item: card("item", "i2") },
        ],
        bag: [card("role", "r3"), card("item", "i3")],
      }),
    ),
    { roles: 2, items: 2 },
  );
  eq("空桌 = 0/0（空镜照样能交片）", R.castCountsOf(player()), { roles: 0, items: 0 });
  eq(
    "只有场景卡：不算人物也不算道具",
    R.castCountsOf(player({ table: { roles: [null, null, null, null], scene: card("scene", "s1") } })),
    { roles: 0, items: 0 },
  );
  eq("scoring.castCountsOf 与 rules.castCountsOf 同一份实现", S.castCountsOf([card("role", "a"), card("item", "b"), card("scene", "c")]), {
    roles: 1,
    items: 1,
  });
}

// ── 9. 接线（源码断言：生成 10 秒 / store 结算记账 / UI 读纯函数）────────────
console.log("9) 接线（gen / store / view / UI / 构建串 / 依赖方向）");
{
  const gen = read("src/studio/game/gen.ts");
  ok("真出片那一发按 VIDEO_SECONDS 下单（10 秒，不再是写死的 5）", /durationSec:\s*VIDEO_SECONDS/.test(gen));
  ok("gen.ts 不写死 5 秒", !/durationSec:\s*5\b/.test(gen));
  const rulesSrc = read("src/studio/game/rules.ts");
  ok(
    "rules 的 MAX_ROUNDS / VIDEO_SECONDS 从 scoring 取（8 = 2 事件回合 + MATCH_PHASES 段）",
    /MAX_ROUNDS = EVENT_ROUNDS\.length \+ MATCH_PHASES/.test(rulesSrc) && /VIDEO_SECONDS = SEGMENT_SECONDS/.test(rulesSrc),
  );
  ok("事件回合表与出片回合表各自只有一份", /EVENT_ROUNDS: readonly number\[\] = \[1, 2\]/.test(rulesSrc) && /SEGMENT_ROUNDS/.test(rulesSrc));
  ok("rules 结算时写 phaseScores 账本", /phaseScores:\s*\[\.\.\.\(state\.phaseScores/.test(rulesSrc));
  ok("结算不再抽事件（旧顺序删干净）", !/drawEventAfterRound/.test(rulesSrc) && !/export const EVENT_AFTER_ROUNDS/.test(rulesSrc));
  ok("事件回合靠 closeEventRound 收口（选完不自动走）", /export function closeEventRound/.test(rulesSrc) && /export function eventPicksComplete/.test(rulesSrc));
  ok("rules 的点赞 / 投票合法性问 scoring（不各写一遍 if）", rulesSrc.includes("likeRejectionOf(") && rulesSrc.includes("voteRejectionOf("));
  const store = read("src/studio/game/store.ts");
  ok("store 的结算走 rules.settleRoundFromVotes", /settleRoundFromVotes\(state, rng\)/.test(store));
  ok("排行榜只在出片回合结算那一拍置真（事件回合不结算、不弹榜）", /leaderboardOpen:\s*leaderboardPhasesOf\(next\.phaseScores\)/.test(store));
  const view = read("src/studio/game/view.ts");
  ok("view 的累计排行问 scoring.matchLeaderboardOf", /matchLeaderboardOf\(/.test(view) && /scoreboardOf/.test(view));
  ok("view 的按钮禁用态问 scoring.likeStateOf / voteStateOf", /likeStateOf\(/.test(view) && /voteStateOf\(/.test(view));
  ok("事件屏的读数带上全员选完（allPicked）", /allPicked: eventPicksComplete\(state\)/.test(view));
  // 界面把"回合号"换成"段号"念（账本里记的是 3~8，屏上不能印 8/6）
  const leaderboardSrc = read("src/studio/game/ui/LeaderboardWindow.tsx");
  ok("实时排行榜念段号（rules.segmentNoOf，不拿 round 直接印）", /segmentNoOf\(/.test(leaderboardSrc) && !/last\?\.round \?\? state\.round\} \/ \{MATCH_PHASES\} 期/.test(leaderboardSrc));
  const scoreStageSrc = read("src/studio/game/ui/ScoringVoteStage.tsx");
  ok("投票页念段号（第 X / 6 段）", /segmentNoOf\(round\)/.test(scoreStageSrc));

  // 构建串 + 零依赖表
  const pkg = JSON.parse(read("package.json"));
  ok("check-game-scoring 接进 build 串", (pkg.scripts?.build ?? "").includes("node scripts/check-game-scoring.mjs"));
  const direction = read("scripts/check-import-direction.mjs");
  ok("scoring.ts 在 check-import-direction 的零依赖表里", /"src\/studio\/game\/scoring\.ts"/.test(direction));
  ok("phaseLedger.ts 在 check-import-direction 的零依赖表里", /"src\/studio\/game\/phaseLedger\.ts"/.test(direction));
  // scoring.ts 值导出为零依赖：只允许 import type
  const scoringSrc = read("src/studio/game/scoring.ts");
  ok("scoring.ts 只 import type（Node 能直接 import 它跑）", !/^\s*import\s+(?!type\b)/m.test(scoringSrc));
  ok("phaseLedger.ts 只 import type（Node 能直接 import 它跑）", !/^\s*import\s+(?!type\b)/m.test(read("src/studio/game/phaseLedger.ts")));
  // 6 段 = 60 秒这条规格在文档里也钉着（下面文档段会读它）
  ok("docs/game-scoring.md 存在", fs.existsSync(path.join(root, "docs/game-scoring.md")));

  // ── 联机段分账本的接线（2026-11-28，服务端 PR #164）──
  // ★ 一处判据 / 一处取数：解析与闸门在 phaseLedger，store 只做全量替换 + 问闸门，
  //   交片上报问 rules.castCountsOf。任何一处退回"自己数 / 自己判 online"，这里当场变红。
  const payload = read("src/studio/game/ui/entryPayload.ts");
  ok("交片请求带上 roles / items（数的是 castCountsOf，不是 cardNames.length）", /castCountsOf\(view\.player\)/.test(payload) && /roles,\s*\n\s*items,/.test(payload));
  const rounds = read("src/api/game/rounds.ts");
  ok("settlement.phaseScores 的解析只在 phaseLedger（api 层不自己抄一份）", /parsePhaseScores\(s\.phaseScores\)/.test(rounds));
  ok("结算榜每行读 roles / items（老服务端缺省 0）", /roles:\s*numOf\(row\.roles\)\s*\?\?\s*0/.test(rounds) && /items:\s*numOf\(row\.items\)\s*\?\?\s*0/.test(rounds));
  ok("联机结算全量替换本机账本（不是追加）", /applySettlementLedger\(state\.phaseScores/.test(store) && /phaseScores:\s*ledger\.ledger/.test(store));
  ok("联机结算也走同一道闸门", /leaderboardPhasesOf\(ledger\.ledger\)/.test(store));
  ok("单机 settle 走同一道闸门（不再写死 true）", /leaderboardOpen:\s*leaderboardPhasesOf\(next\.phaseScores\)/.test(store));
  ok("排行榜取数 + 闸门只有一处（view.leaderboardViewOf 问 leaderboardPhasesOf）", /leaderboardPhasesOf\(input\.state\.phaseScores\)/.test(view));
  ok("排行榜不再按 online 单独判一次", !/if \(!open \|\| online \|\| !state\)/.test(read("src/studio/game/ui/LeaderboardWindow.tsx")));
  const docs = read("docs/game-scoring.md");
  ok("文档写明联机 phaseScores 的来源与降级", docs.includes("phaseScores") && docs.includes("PR #164"));
}

// ── 汇总 ───────────────────────────────────────────────────────────────────
console.log("");
if (problems.length > 0) {
  console.error(`✗ check-game-scoring: ${problems.length} 条不通过（共 ${positive} 条断言）`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`✓ check-game-scoring: ${positive} 条断言全部通过`);
