/**
 * 对局界面读的那一份视图模型（G2 第二块：把规则引擎接到工坊界面上）。
 *
 * ★ 这里**一条规则都不算**：利息、档位、背包占用、类型上限、连胜口径全部问 ./rules
 *   （铁律六：同一件事只有一处实现）。这个文件存在的理由是"三个面板要读同一份数" ——
 *   HUD、商店、背包各自在组件里 find player + incomeFor 一遍，就是三份会各自漂的派生逻辑。
 * ★ 纯函数、不碰 store / React：G3 的回合循环、G4 的出片翻译层也要读同一份视图时直接复用。
 *   （唯一的例外是"这个账号能不能升档"——那是 `genTier.modelUpgradeGate()` 问 data/account 的一句话，
 *    不是规则；在这里问一次，界面就不必各自去问，也不会有"摆着能升、点了才拒"的两份真相。）
 * ★ 规则层只回事实、不回"L1 草稿"这类中文（见 rules.CARD_LIBRARY 的 ★），名字与档位说法在
 *   labels.ts，失败原因的人话在 reasons.ts —— 三个文件各管一段，别混。
 */
import { modelUpgradeGate } from "./genTier";
import { playerName } from "./labels";
import { leaderboardPhasesOf } from "./phaseLedger";
import { matchLeaderboardOf, likeStateOf, voteStateOf } from "./scoring";
import type { LikeState, MatchScoreRow, VoteState } from "./scoring";
// 对对碰（阶段 3B）：段号 / 手牌 / 废纸篓 / 玩法判定都只在 duel/duelGame 一处算
import { duelInfoOf, duelSegmentOf, modeOf, type DuelInfo } from "./duel/duelGame";
import type { RemoteSettlement } from "../../api/game/rounds";
import {
  bagUsage,
  entryById,
  entryOfPlayer,
  eventOptionsFor,
  eventPicksComplete,
  gameEventById,
  incomeFor,
  itemLimitOf,
  ownedCards,
  screeningOrderOf,
  styleCardById,
  styleCardOf,
  tableSlotsOf,
  votesPendingOf,
} from "./rules";
import type {
  GameCard,
  GameEvent,
  GameEventOption,
  GameMode,
  GamePhase,
  GamePlayer,
  GameState,
  PhaseScore,
  RoundEntry,
  RoundSettlement,
  RoundTally,
  ShopState,
  StyleCard,
  TableSlots,
} from "./types";

/** rules.bagUsage 的返回形状（G4 §3 起只是"手上有几张"，没有上限） */
export type BagUsage = ReturnType<typeof bagUsage>;

/** HUD 一条里要显示的全部数（每一项都能在 rules 里找到出处，见各字段注释） */
export interface HudModel {
  round: number;
  gold: number;
  hp: number;
  /** 下一次 beginRound 会发的钱。interest 按**现在的金币**算（rules.incomeFor 一处） */
  income: ReturnType<typeof incomeFor>;
  /** rules.bagUsage：背包里还有几张（没有上限；上限在桌面卡位与"每角色 3 张道具"上） */
  bag: BagUsage;
  /**
   * 第几段（1~6）：
   *   · 经典 = rules.segmentNoOf（第 3~8 回合 = 第 1~6 段，事件回合回 0）；
   *   · 对对碰 = 回合号本身就是段号（没有事件回合）。
   * ★ 判据在 duel/duelGame.duelSegmentOf 一处：排行榜 / 投票页 / HUD 都读它，别各判一遍。
   */
  segment: number;
  /**
   * 对对碰读数（段号 / 手牌 / 废纸篓 / 卡组名）；经典局 = null。
   * ★ HUD 的 duel 变体只读这一格 —— 组件里不数卡、不判 mode。
   */
  duel: DuelInfo | null;
}

export interface GameView {
  /** 这一局是哪一种玩法（duel 时 HUD / 底带 / 面板换成对对碰那一套） */
  mode: GameMode;
  player: GamePlayer;
  hud: HudModel;
  /** 现在在哪个阶段（HUD 的「第 N 回合 · 阶段名」读它；阶段名的中文在 labels.phaseName） */
  phase: GamePhase;
  /** 开局抽到的三张风格卡（已解析成 StyleCard）。一局只抽这一次，选定锁死 */
  styleChoices: StyleCard[];
  /** 已锁定的风格；null = 还没选 */
  style: StyleCard | null;
  /** 本回合商店（不在商店阶段 / 这个人的商店还没开出来时是 null） */
  shop: ShopState | null;
  /**
   * 背包：手上没摆到桌上的卡。界面按用途分两处显示 ——
   * `roles/scenes` 进底部条（拖到桌面卡位），`items` 进右侧道具栏（拖到角色卡上装备）。
   */
  bag: { cards: GameCard[]; roles: GameCard[]; scenes: GameCard[]; items: GameCard[] };
  /** roleCardId → 挂在它身上的道具（G4 第 3 步起最多 rules.itemLimitOf 张） */
  equippedOnRole: Record<string, GameCard[]>;
  /** 每张角色能挂几张道具（事件会 +1，判据只在 rules.itemLimitOf） */
  itemLimit: number;
  /** G4：3D 桌面 5 个卡位的**真实状态**（4 角色 + 1 场景；来自 rules.tableSlotsOf） */
  table: TableSlots;
}

/**
 * 把一份 GameState 折成界面要的视图。找不到这个玩家 → null（上层照 null 判，不猜）。
 * ★ 每个数一次问清：incomeFor / bagUsage / itemLimitOf / tableSlotsOf 都只在这里被调用，
 *   面板不再各算一遍。
 */
export function gameViewOf(state: GameState, playerId: string): GameView | null {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return null;

  const equippedOnRole: Record<string, GameCard[]> = {};
  for (const entry of player.equipment) {
    (equippedOnRole[entry.roleCardId] ??= []).push(entry.item);
  }

  const styleChoices: StyleCard[] = [];
  for (const id of player.styleChoices) {
    const card = styleCardById(id);
    if (card) styleChoices.push(card);
  }

  return {
    mode: modeOf(state),
    player,
    hud: {
      round: state.round,
      gold: player.gold,
      hp: player.hp,
      income: incomeFor(player),
      bag: bagUsage(player),
      segment: duelSegmentOf(state),
      duel: duelInfoOf(state, playerId),
    },
    phase: state.phase,
    styleChoices,
    style: styleCardOf(player),
    shop: state.shops[playerId] ?? null,
    bag: {
      cards: player.bag,
      roles: player.bag.filter((card) => card.type === "role"),
      scenes: player.bag.filter((card) => card.type === "scene"),
      items: player.bag.filter((card) => card.type === "item"),
    },
    equippedOnRole,
    itemLimit: itemLimitOf(player),
    table: tableSlotsOf(player),
  };
}

// ────────────────────────────── 一期作品：展映 / 投票 / 结算（§2.4 / §2.5，G3） ──────────────────────────────

/** 展映 / 投票屏里的一条片子：作品本身 + 这一期读出来的点赞 / 投票状态。 */
export interface EntryView {
  entry: RoundEntry;
  /** 作者（界面用 labels.playerName 念名字） */
  playerId: string;
  likes: number;
  likedByMe: boolean;
  votes: number;
  /** 我这一票投给了它没有 */
  votedByMe: boolean;
  /** 是不是我自己的片子（投票屏不列自己那条：§2.5「不能投自己」） */
  mine: boolean;
}

/**
 * 一期作品的界面读数（展映排片 / 投票候选 / 结算榜都用这一份）。
 * ★ 顺序问 rules.screeningOrderOf（上一期名次倒序），界面不自己排。
 */
export interface RoundView {
  /** 展映排片（§2.5 上一期综合名次倒序；第 1 回合按座位表） */
  playlist: EntryView[];
  /** 我这一期的片子（还没交是 null） */
  mine: EntryView | null;
  /** 我能点赞的那几条：展映阶段 = 全部（每条一次，点过的由 likedByMe 标出来） */
  canLike: boolean;
  /** 我能投的：投票阶段里除自己外的所有片子（§2.5「不能投自己」） */
  votable: EntryView[];
  /** 我这一期表过态没有（投过 / 弃权过算表过态） */
  spoken: boolean;
  /** 全员还差几个没表态（§2.5 全员看完才结算） */
  pending: number;
}

function entryViewOf(entry: RoundEntry, viewerId: string): EntryView {
  return {
    entry,
    playerId: entry.playerId,
    likes: entry.likedBy.length,
    likedByMe: entry.likedBy.includes(viewerId),
    votes: entry.votedBy.length,
    votedByMe: entry.votedBy.includes(viewerId),
    mine: entry.playerId === viewerId,
  };
}

export function roundViewOf(state: GameState, playerId: string): RoundView | null {
  if (!state.players.some((player) => player.id === playerId)) return null;
  const playlist = screeningOrderOf(state).map((entry) => entryViewOf(entry, playerId));
  const mineEntry = entryOfPlayer(state, playerId);
  const spoken =
    state.abstained.includes(playerId) ||
    state.entries.some((entry) => entry.round === state.round && entry.votedBy.includes(playerId));
  return {
    playlist,
    mine: mineEntry ? entryViewOf(mineEntry, playerId) : null,
    // 点赞在展映与投票两个阶段都能点（2026-11-28：投票页把"♥ / ◆"摆在同一屏）
    canLike: state.phase === "screening" || state.phase === "voting",
    votable: playlist.filter((view) => !view.mine),
    spoken,
    pending: votesPendingOf(state).length,
  };
}

/**
 * 「投票/点赞页」的读数（2026-11-28 主人规格）：一屏里两个动作的**开关与禁用理由**。
 * ★ 判据来自零依赖的 scoring.likeStateOf / voteStateOf（按钮灰着说的理由与 rules 回执同一份），
 *   组件只负责画，不自己拼 `phase === … && !mine && …`。
 */
export interface ScoringEntryView extends EntryView {
  like: LikeState;
  vote: VoteState;
}

export interface ScoringView {
  phase: GamePhase;
  /** 这一期按展映顺序排好的片子（含自己那条：自己那条只展示、按钮是禁用态） */
  playlist: ScoringEntryView[];
  mine: ScoringEntryView | null;
  /** 我这一期表过态没有（投过 / 弃权过） */
  spoken: boolean;
  /** 还差几个人表态（全员表态后能看排行榜） */
  pending: number;
  /** 这一期已经能结算了吗（我表过态 + 全员表态；点「看排行榜」会先走投票阶段再结算） */
  readyForLeaderboard: boolean;
}

export function scoringViewOf(state: GameState, playerId: string): ScoringView | null {
  const base = roundViewOf(state, playerId);
  if (!base) return null;
  const playlist: ScoringEntryView[] = base.playlist.map((entry) => ({
    ...entry,
    like: likeStateOf({ phase: state.phase, mine: entry.mine, likedByMe: entry.likedByMe }),
    vote: voteStateOf({
      phase: state.phase,
      mine: entry.mine,
      votedByMe: entry.votedByMe,
      spoken: base.spoken,
    }),
  }));
  return {
    phase: state.phase,
    playlist,
    mine: playlist.find((entry) => entry.mine) ?? null,
    spoken: base.spoken,
    pending: base.pending,
    // 投票阶段 + 我表过态 + 全员表过态 ⇒ 可以结算（AI 的票在 enterVoting 那一拍投完）
    readyForLeaderboard: base.spoken && base.pending === 0,
  };
}

/** 最近一期（当前那一期）的段分账本；还没结算过就是 null。 */
export function lastPhaseScoreOf(state: GameState): PhaseScore | null {
  const phases = state.phaseScores ?? [];
  return phases.length > 0 ? phases[phases.length - 1] : null;
}

/**
 * 一局的累计排行（实时排行榜小窗读它）：6 期段分相加，名次 / 顺序 / 同分规则都在 zero-dep 的
 * scoring.matchLeaderboardOf 一处。★ 这里只补上"账本里没有段分的人"（淘汰 / 还没交片的人显示 0 分），
 * 不重算任何一个数。
 * ★ 单机专用：补的人是**本机座位 id**。联机那一路的行是服务端 userId，补不得（见 leaderboardViewOf）。
 */
export function scoreboardOf(state: GameState): MatchScoreRow[] {
  return matchLeaderboardOf(
    state.phaseScores ?? [],
    state.players.map((player) => player.id),
  );
}

/** 实时排行榜小窗要的全部读数（`ui/LeaderboardWindow` 一行都不自己拼）。 */
export interface LeaderboardView {
  /** 要用哪本账（已过闸：非空才返回这一份视图） */
  phases: PhaseScore[];
  /** 累计排行（含 0 分的补位；联机不补 —— 座位 id 不是服务端 userId） */
  rows: MatchScoreRow[];
  /** 最近一期（小窗抬头"第 N 期"与本段 +N 读它） */
  last: PhaseScore | null;
  /**
   * 关闭键是不是"回桌面进下一期（发利息）"。
   * ★ 只有**单机**的 round-end 是：联机的回合由服务端推进，客户端绝不能自己 nextRound
   *   （见 store.dismissLeaderboard —— 那里按同一个判据分流）。
   */
  nextRoundOnClose: boolean;
  /** 行里的 playerId → 展示名（联机是服务端昵称，来自结算榜；单机是座位名） */
  nameOf: (playerId: string) => string;
}

/**
 * 实时排行榜小窗的**唯一取数 + 闸门**（2026-11-28 联机接账本时收的口子）。
 *
 * ★ 弹不弹只看一本账：`phaseLedger.leaderboardPhasesOf(state.phaseScores)`。
 *   · 单机：`rules.settleRoundFromVotes` 结算那一拍追加了一段 → 有账本 → 弹（与改版前一致）；
 *   · 联机：`store.applyOnlineSettlement` 用服务端下发的 `phaseScores` **全量替换**本机账本 →
 *     服务端给了才有一本 → 弹；老服务端 / 空数组 → 没有可用账本 → 这一份视图回 null，界面退回旧面板；
 *   · 历史回合：`rounds/history` 的 `settlement.phaseScores` 走同一份解析，若将来从历史屏开榜也是同一判据。
 *   ★ 组件里不再写 `if (online) return null` 那种第二把尺 —— 联机不再单独判一次。
 *
 * ★ 联机为什么**不补 0 分的人**：本机 state.players 是座位 id（me / ai-N），服务端账本是 userId，
 *   两组 id 不是一个世界；补进去会出现一排 0 分的假行。
 */
export function leaderboardViewOf(input: {
  state: GameState;
  online: boolean;
  /** 联机结算（名字从 `ranking[].name` 来；单机 / 老服务端为 null） */
  settlement: RemoteSettlement | null;
}): LeaderboardView | null {
  const phases = leaderboardPhasesOf(input.state.phaseScores);
  if (!phases) return null;
  const names = new Map<string, string>();
  if (input.online) {
    for (const row of input.settlement?.ranking ?? []) {
      const name = row.name?.trim();
      if (name) names.set(row.userId, name);
    }
  }
  return {
    phases,
    rows: input.online ? matchLeaderboardOf(phases) : scoreboardOf(input.state),
    last: phases[phases.length - 1] ?? null,
    nextRoundOnClose: !input.online && input.state.phase === "round-end",
    nameOf: (playerId) => names.get(playerId) ?? playerName(playerId),
  };
}

/** 一条作品按 entryId 取出来（结算屏要把榜单上的 entryId 换回卡名 / 提示词）。 */
export function entryViewById(state: GameState, entryId: string, viewerId: string): EntryView | null {
  const entry = entryById(state, entryId);
  return entry ? entryViewOf(entry, viewerId) : null;
}

/** 结算屏的一行扣血（数字全部来自 rules.settleRound 的摘要，界面只负责念）。 */
export interface DamageView {
  playerId: string;
  rank: number;
  damage: number;
  hpAfter: number;
  eliminated: boolean;
}

export function damagesViewOf(summary: RoundSettlement): DamageView[] {
  return summary.damages.map((damage) => ({
    playerId: damage.playerId,
    rank: damage.rank,
    damage: damage.damage,
    hpAfter: damage.hpAfter,
    eliminated: damage.eliminated,
  }));
}

/** 结算屏的两个榜（entryId 顺序来自 rules.tallyRound，界面按 id 去查那一条作品）。 */
export function boardsOf(tally: RoundTally): { likeBoard: string[]; voteBoard: string[] } {
  return { likeBoard: tally.likeBoard, voteBoard: tally.voteBoard };
}

// ────────────────────────────── 对手与事件（HUD / 事件屏） ──────────────────────────────

/** 一个对手（AI 陪玩）的读数：对手条按它画。 */
export interface OpponentView {
  id: string;
  hp: number;
  gold: number;
  cards: number;
  eliminated: boolean;
}

export function opponentsOf(state: GameState, playerId: string): OpponentView[] {
  return state.players
    .filter((player) => player.id !== playerId)
    .map((player) => ({
      id: player.id,
      hp: player.hp,
      gold: player.gold,
      cards: ownedCards(player).length,
      eliminated: player.eliminated,
    }));
}

/** §2.3b 事件屏要的全部数：事件本身 + 这个玩家现在能看到的选项 + 他选过没有。 */
export interface EventView {
  event: GameEvent;
  options: GameEventOption[];
  gold: number;
  /** 我这一期已经选过的选项 id（"skip" = 跳过） */
  picked: string | null;
  /**
   * 全员（还活着的）都表过态了吗（2026-11-28 事件回合）。
   * ★ 单机：AI 在开回合那一拍已选好，我这一下选完就为真 → 事件屏摆出「回桌面」。
   * ★ 联机：这一格只反映**本机**这台机器（本机 AI 座位不算联机的"全员"）——联机的收屏判据是
   *   服务端的 allChosen（见 ui/OnlineEventPanel / store.markOnlineEventChosen），不用这一格。
   */
  allPicked: boolean;
}

export function eventViewOf(state: GameState, playerId: string): EventView | null {
  if (state.currentEventId === null) return null;
  const event = gameEventById(state.currentEventId);
  const player = state.players.find((candidate) => candidate.id === playerId);
  if (!event || !player) return null;
  // eventOptionsFor 会在"已经选过"时拒 —— 这时选项就是空的，界面照样能把事件摆出来（只是不能再点）
  // ★ gate 与 store.chooseEvent / 出片档位是同一个（免费账号看不到 L2 / L3 的升级项，见 rules.ModelGate）
  const options = eventOptionsFor(state, playerId, modelUpgradeGate());
  return {
    event,
    options: options.ok ? options.options : [],
    gold: player.gold,
    picked: state.eventPicks[playerId] ?? null,
    allPicked: eventPicksComplete(state),
  };
}
