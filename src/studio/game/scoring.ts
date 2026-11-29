/**
 * 对局**计分链**（2026-11-28，主人规格）—— 每阶段一段 10 秒视频、6 阶段、投票点赞、利息、累计排行。
 *
 * ★★ 这一层只算数，不认识 store / React / 生成：
 *   · 值导出一个都不 import（只在编译期 `import type` 两个形状）—— `scripts/check-game-scoring.mjs`
 *     用 Node 直接 import 这一份跑正反例；规则层（./rules）与界面（./view、ui/*）都只调用它，
 *     不在别处再写一遍公式（同一件事两份实现必然漂，而分数漂了不报错，只有"排行榜怪怪的"）。
 *   · 失败回**原因码**（`ScoringReject`），话由界面按界面语言拼（与 rules / reasons 的分工一致）。
 *
 * ★ 主人给的规格逐条落在这里：
 *   ① 每段固定 10 秒、共 6 段 ⇒ 每人一局 60 秒（SEGMENT_SECONDS / MATCH_PHASES / MATCH_SECONDS，
 *      规则层的 VIDEO_SECONDS、MAX_ROUNDS 都从这里取，不另写 10 / 6）；
 *   ② 段分 = 基础分 + 人物卡分 + 道具卡分 + 点赞分 + 投票分（segmentScoreOf）；
 *   ③ 利息 = min(5, floor(金币 / 10))（interestOf，10~19→1 … ≥50→5；9 金及以下没有）；
 *   ④ 投票合法性 = 不能投自己 / 一人一票 / 不能赞自己 / 一条只能赞一次（voteRejectionOf / likeRejectionOf）。
 *
 * ★ 为什么是**线性**公式而不是对数：主人要的是"多一张人物卡就多一截"这种玩家能心算的口径 ——
 *   对数分在屏上解释不清（"为什么第 4 张卡只加 4.3 分"），而且 4 个角色位、每角色最多 3 张道具的
 *   上限很小（4 / 12），线性不会失控；等以后卡位变多再引入递减，也只改这一处的系数。
 */

import type { PhaseScore, PhaseScoreEntry } from "./types";

// ────────────────────────────── 规格常量（别在别处再写 10 / 6 / 5） ──────────────────────────────

/** 每阶段一段视频的固定时长（秒）。主人规格：10 秒。 */
export const SEGMENT_SECONDS = 10;
/** 一局几个阶段。主人规格：6 段 ⇒ 每人一局 60 秒。 */
export const MATCH_PHASES = 6;
/** 每人一局的总时长（6 × 10 = 60 秒）：核对规格与文档读它。 */
export const MATCH_SECONDS = SEGMENT_SECONDS * MATCH_PHASES;

/**
 * 段分的五个系数（改这里 = 改全游戏的分数，界面与规则都读同一份）。
 *
 * ★ 为什么是这几个数（按 4 人桌、4 角色位 × 每角色 3 张道具的上限推的）：
 *   · BASE 100：交了片就有一份底分，空镜不至于 0 分（但后面四项也很容易让空镜垫底）；
 *   · ROLE 20：4 个角色位全摆满 +80 —— 人物是段子的主体，但单项不超过基础分，
 *     所以"基础分"仍然是每一段的主要构成；
 *   · ITEM 6：每角色 3 张 ⇒ 单人满配 +18、12 件满配 +72（**小于** 4 个角色卡的 80）——
 *     "被点名人物卡上的道具越多分越高"，但堆道具压不过点名人物；
 *   · LIKE 4 / VOTE 12：一票 = 三个赞。投票是"专业评价"、点赞是"热度"，主人点名投一票权重更大；
 *     4 人局里一轮最多 3 票（不能投自己）⇒ 投票分上限 36，点赞上限 12，投票是玩家还能翻盘的一档。
 */
export const BASE_SEGMENT_SCORE = 100;
export const ROLE_CARD_SCORE = 20;
export const ITEM_CARD_SCORE = 6;
export const LIKE_SCORE = 4;
export const VOTE_SCORE = 12;

/** 利息：每 10 金 1 点、上限 5（主人规格：10~19→1 … 40~49→4、≥50→5）。 */
export const INTEREST_STEP_GOLD = 10;
export const INTEREST_CAP = 5;

/** 可以点赞的阶段（展映 / 投票同一屏：主人规格的"投票/点赞页"两个动作都能点）。 */
export const LIKE_PHASES: readonly string[] = ["screening", "voting"];
/** 可以投票的阶段（只能一票；不能投自己）。 */
export const VOTE_PHASES: readonly string[] = ["voting"];

// ────────────────────────────── 段分：基础 + 人物 + 道具 + 赞 + 投 ──────────────────────────────

/** `segmentScoreOf` 的入参：四项计数（越界 / 小数 / NaN 一律按 0 或下限兜住，不让 NaN 进排行榜）。 */
export interface SegmentScoreInput {
  roles?: number;
  items?: number;
  likes?: number;
  votes?: number;
  /** 缺省 BASE_SEGMENT_SCORE；只有规则改了基础分时才传（检查脚本用它试算） */
  base?: number;
}

/** 一段的分数明细（每一项都能在界面上单独念出来，别只回一个 total）。 */
export interface SegmentScore {
  base: number;
  rolePoints: number;
  itemPoints: number;
  likePoints: number;
  votePoints: number;
  total: number;
}

/** 计数规范化：非有限数 / 负数按 0，小数向下取整（卡数 / 赞数没有半个）。 */
function whole(value: number | undefined, fallback = 0): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.floor(value));
}

/**
 * 一段的段分：`BASE + 20×角色 + 6×道具 + 4×赞 + 12×票`。
 * ★ 纯函数、无副作用：规则层结算、界面预览、检查脚本试算走同一份。
 */
export function segmentScoreOf(input: SegmentScoreInput = {}): SegmentScore {
  const base = whole(input.base, BASE_SEGMENT_SCORE);
  const rolePoints = whole(input.roles) * ROLE_CARD_SCORE;
  const itemPoints = whole(input.items) * ITEM_CARD_SCORE;
  const likePoints = whole(input.likes) * LIKE_SCORE;
  const votePoints = whole(input.votes) * VOTE_SCORE;
  return {
    base,
    rolePoints,
    itemPoints,
    likePoints,
    votePoints,
    total: base + rolePoints + itemPoints + likePoints + votePoints,
  };
}

/**
 * 一段**用于计分**的最小读数：一段作品里有哪些卡、被赞几、被投几。
 * ★ 故意不直接收 GameCard / RoundEntry：这一层不认识游戏数据形状，检查脚本可以拿最简对象试算。
 * ★ `cards` 只认 `type`：角色卡数 = cards 里 type === "role" 的张数；道具卡数同理。
 *   一期作品的卡来自 rules.castCardsOf（桌面卡 + 挂在角色身上的道具），所以道具天然只属于被点名的人物卡。
 * ★ 时长**不进段分**：主人规格钉死"每段 10 秒"，账本里的秒数一律记 SEGMENT_SECONDS ——
 *   真出片实测可能是 10.04 秒，但计分口径不跟着抖（否则 6 段合计就不是 60 秒）。
 */
export interface ScoreableSegment {
  playerId: string;
  cards: readonly { readonly type: string }[];
  likes: number;
  votes: number;
}

/**
 * 一张卡 → 这一期计分/上报要的两个读数：角色卡数 / 道具卡数（场景卡两项都不算）。
 *
 * ★ 只有这一处按 `type` 数卡：单机账本（`phaseScoreOf`）与联机交片上报（`rules.castCountsOf` →
 *   `ui/entryPayload`）读同一份 —— 两处各 filter 一遍，哪天卡种枚举变了就会"本机榜按人物算、
 *   服务端收到 0"，而屏幕上只看得出"分怪怪的"。
 * ★ 与服务端 `config/gameScoring.phaseScoreEntryOf` 同一口径（服务端只认传来的数，数错不会报错）。
 */
export function castCountsOf(cards: readonly { readonly type: string }[]): { roles: number; items: number } {
  let roles = 0;
  let items = 0;
  for (const card of cards) {
    if (card.type === "role") roles += 1;
    else if (card.type === "item") items += 1;
  }
  return { roles, items };
}

/**
 * 一期的段分账本：把这一期的每条作品折成 PhaseScoreEntry。
 * ★ 只有这一处从作品推出"角色数 / 道具数"（`castCountsOf`），规则层结算时调一次，界面不再自己数卡。
 * ★ 顺序 = 传进来的顺序（规则层传 state.entries 的本期顺序，回放 / 检查脚本可复现）。
 */
export function phaseScoreOf(round: number, segments: readonly ScoreableSegment[]): PhaseScore {
  const entries: PhaseScoreEntry[] = segments.map((segment) => {
    const { roles, items } = castCountsOf(segment.cards);
    const score = segmentScoreOf({ roles, items, likes: segment.likes, votes: segment.votes });
    return {
      playerId: segment.playerId,
      seconds: SEGMENT_SECONDS,
      roles,
      items,
      likes: whole(segment.likes),
      votes: whole(segment.votes),
      ...score,
    };
  });
  return { round: whole(round, 1) || 1, entries };
}

// ────────────────────────────── 一局的累计排行（6 期段分相加） ──────────────────────────────

/** 排行榜的一行（数值全是账本里的累加，界面只负责念）。 */
export interface MatchScoreRow {
  playerId: string;
  /** 6 期段分相加（还没打满时是已结算那几期） */
  total: number;
  /** 已结算的段数（≤ MATCH_PHASES） */
  phases: number;
  /** 已结算段的时长相加（满局 = 60 秒） */
  seconds: number;
  roles: number;
  items: number;
  likes: number;
  votes: number;
  /** 最近一期（phaseScores 最后一条）的段分；没有账本时 0 */
  lastPhaseTotal: number;
  /** 竞赛名次：1 + 总分比自己高的人数（同分同名次；显示顺序由 tie-break 定） */
  rank: number;
}

/**
 * 累计排行：把账本里每期的段分按 playerId 累加，再按总分从高到低排。
 *
 * ★ 名次 = **竞赛名次**（同分同名次，2,2,1 → 1,1,3）：与 rules.tallyRound 的榜单口径一致。
 *   显示顺序另用 tie-break（总分 → 票 → 赞 → playerId）定死，保证同一份账本永远同一个顺序
 *   （回放 / 截图 / 检查脚本要求确定性）。
 * ★ `playerIds` 用来补上"还没交过片 / 已被淘汰、账本里没有段分"的人（界面上显示 0 分，而不是从榜上消失）。
 *   不传就只列账本里出现过的人。
 */
export function matchLeaderboardOf(
  phases: readonly PhaseScore[],
  playerIds: readonly string[] = [],
): MatchScoreRow[] {
  const rows = new Map<string, MatchScoreRow>();
  const ensure = (playerId: string): MatchScoreRow => {
    const known = rows.get(playerId);
    if (known) return known;
    const row: MatchScoreRow = {
      playerId,
      total: 0,
      phases: 0,
      seconds: 0,
      roles: 0,
      items: 0,
      likes: 0,
      votes: 0,
      lastPhaseTotal: 0,
      rank: 1,
    };
    rows.set(playerId, row);
    return row;
  };
  for (const id of playerIds) ensure(id);
  for (const phase of phases) {
    for (const entry of phase.entries) {
      const row = ensure(entry.playerId);
      row.total += entry.total;
      row.phases += 1;
      row.seconds += entry.seconds;
      row.roles += entry.roles;
      row.items += entry.items;
      row.likes += entry.likes;
      row.votes += entry.votes;
    }
  }
  const last = phases.length > 0 ? phases[phases.length - 1] : null;
  if (last) {
    for (const entry of last.entries) {
      const row = rows.get(entry.playerId);
      if (row) row.lastPhaseTotal = entry.total;
    }
  }
  const sorted = [...rows.values()].sort(
    (a, b) =>
      b.total - a.total ||
      b.votes - a.votes ||
      b.likes - a.likes ||
      (a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0),
  );
  for (const row of sorted) {
    row.rank = 1 + sorted.filter((other) => other.total > row.total).length;
  }
  return sorted;
}

/** 账本里某个人某一期的段分（界面"这一段我拿了多少"用它，不在组件里 find 一遍）。 */
export function phaseEntryOf(phase: PhaseScore | null | undefined, playerId: string): PhaseScoreEntry | null {
  if (!phase) return null;
  return phase.entries.find((entry) => entry.playerId === playerId) ?? null;
}

// ────────────────────────────── 利息（每阶段回桌面按当前金币发） ──────────────────────────────

/**
 * 利息：`min(5, floor(金币 / 10))`。主人规格逐格：
 *   0~9 → 0、10~19 → 1、20~29 → 2、30~39 → 3、40~49 → 4、≥50 → 5（上限 5）。
 * ★ 按**发放之前**的金币算（规则层的 incomeFor / beginRound 已经这么用了，别写反）；
 *   坏值（NaN / 负数）按 0 —— 不让 NaN 把整局收入变成 NaN。
 */
export function interestOf(gold: number): number {
  if (!Number.isFinite(gold) || gold <= 0) return 0;
  return Math.min(INTEREST_CAP, Math.floor(gold / INTEREST_STEP_GOLD));
}

/** 一次利息发放的读数：发之前多少、利息几点、发之后多少（界面提示"金币 21 → 22"用它）。 */
export function interestGrantOf(gold: number): { before: number; interest: number; after: number } {
  const before = Number.isFinite(gold) ? Math.max(0, Math.floor(gold)) : 0;
  const interest = interestOf(before);
  return { before, interest, after: before + interest };
}

/** 已结算的段数够不够 6 段（满局 = 每人 60 秒；界面 / 检查脚本读它）。 */
export function matchCompleteOf(phases: readonly PhaseScore[]): boolean {
  return phases.length >= MATCH_PHASES;
}

/** 账本里所有段的时间相加（满局 60 秒；被淘汰的人只算他真交过的那几段）。 */
export function totalSecondsOf(phases: readonly PhaseScore[]): number {
  return phases.reduce(
    (sum, phase) => sum + phase.entries.reduce((inner, entry) => inner + entry.seconds, 0),
    0,
  );
}

// ────────────────────────────── 点赞 / 投票合法性（界面禁用态与 rules 共用） ──────────────────────────────

/** 这个阶段能不能点赞（规则层在查作品之前先用它把 wrong-phase 说清楚）。 */
export function likePhaseOpen(phase: string): boolean {
  return LIKE_PHASES.includes(phase);
}

/** 这个阶段能不能投票。 */
export function votePhaseOpen(phase: string): boolean {
  return VOTE_PHASES.includes(phase);
}

/**
 * 一条点赞 / 投票被拒的原因码。
 * ★ 名字与 rules.RuleFailure.reason 逐字一致（规则层直接把它交出去，不在中间再翻译一次）：
 *   UI 也读同一批码来画禁用态，保证"按钮灰着说的理由"与"真点下去的回执"是同一句。
 */
export type ScoringReject =
  | "wrong-phase"
  | "entry-not-found"
  | "entry-already-liked"
  | "self-like"
  | "already-voted"
  | "self-vote";

/** 一次点赞尝试的判据（只判"这一下合不合法"，玩家是否在场 / 淘汰由 rules 先判）。 */
export interface LikeAttempt {
  viewerId: string;
  ownerId: string;
  /** 当前规则阶段（screening / voting 可赞；voting 也可赞 —— 投票页上两个动作并排） */
  phase: string;
  /** 这条作品在不在本期 */
  entryExists: boolean;
  /** 这条作品已经被谁点过赞 */
  likedBy: readonly string[];
}

/**
 * 点赞合法性：不能赞自己（主人规格）> 一条只能赞一次 > 阶段 > 作品存在。
 * ★ 顺序有讲究：同一条自己已经赞过的作品，报 `self-like` 比报"已赞过"更贴玩家的动作
 *   （他点的是自己那条，不是重复操作）；检查脚本两条都钉着。
 */
export function likeRejectionOf(attempt: LikeAttempt): ScoringReject | null {
  if (!LIKE_PHASES.includes(attempt.phase)) return "wrong-phase";
  if (!attempt.entryExists) return "entry-not-found";
  if (attempt.ownerId === attempt.viewerId) return "self-like";
  if (attempt.likedBy.includes(attempt.viewerId)) return "entry-already-liked";
  return null;
}

/** 一次投票尝试的判据（一人一票、不能投自己；`spoken` = 投过**或**弃过权）。 */
export interface VoteAttempt {
  viewerId: string;
  ownerId: string;
  phase: string;
  entryExists: boolean;
  /** 这个人这一期已经表过态了（投过或弃权过） */
  spoken: boolean;
}

/** 投票合法性：阶段 > 作品存在 > 不能投自己 > 一人一票。 */
export function voteRejectionOf(attempt: VoteAttempt): ScoringReject | null {
  if (!VOTE_PHASES.includes(attempt.phase)) return "wrong-phase";
  if (!attempt.entryExists) return "entry-not-found";
  if (attempt.ownerId === attempt.viewerId) return "self-vote";
  if (attempt.spoken) return "already-voted";
  return null;
}

// ────────────────────────────── 界面用的读数（禁用态与提示） ──────────────────────────────

/** 一条作品的点赞按钮态（enabled + 禁用理由；界面按 reason 说是哪一条）。 */
export interface LikeState {
  enabled: boolean;
  reason: "self" | "liked" | "closed" | null;
}

/**
 * 这条作品此刻能不能点赞 / 为什么不能（投票页的按钮态只读它，组件不自己拼 if）。
 * ★ `mine` / `likedByMe` 由调用方从 GameState 现读；这一层不认识 state。
 */
export function likeStateOf(input: { phase: string; mine: boolean; likedByMe: boolean }): LikeState {
  if (input.mine) return { enabled: false, reason: "self" };
  if (input.likedByMe) return { enabled: false, reason: "liked" };
  if (!LIKE_PHASES.includes(input.phase)) return { enabled: false, reason: "closed" };
  return { enabled: true, reason: null };
}

/** 一条作品的投票按钮态（enabled + 禁用理由：自己 / 已投 / 已表过态 / 还没到投票阶段）。 */
export interface VoteState {
  enabled: boolean;
  reason: "self" | "voted" | "spoken" | "closed" | null;
}

/** 这条作品此刻能不能投票 / 为什么不能（不能选自己、一人一票、还没进投票阶段）。 */
export function voteStateOf(input: {
  phase: string;
  mine: boolean;
  votedByMe: boolean;
  spoken: boolean;
}): VoteState {
  if (!VOTE_PHASES.includes(input.phase)) return { enabled: false, reason: "closed" };
  if (input.mine) return { enabled: false, reason: "self" };
  if (input.votedByMe) return { enabled: false, reason: "voted" };
  if (input.spoken) return { enabled: false, reason: "spoken" };
  return { enabled: true, reason: null };
}
