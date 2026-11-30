/**
 * 一局对局的全部状态（G2 第二块起的门面；G3 把回合循环接上；G4 第 3 步接摆卡与出片）。
 *
 * ★ 为什么单开一个 store（不塞进 StudioPage 的 useState、也不塞进 studioStore）：
 *   · 工坊里切到画布浮层、去挂卡页再回来，这一页会整个重挂 —— 局部 state 归零，一局的钱与卡就没了；
 *   · G3 的回合循环 / G4 的出片翻译层 / G5 的房间同步要认同一份 GameState，放在页面里它们够不着。
 * ★★ 这一层**不写一条规则**（铁律六）：每个动作只做三件事 —— 把当前 state 递给 rules 里的同名函数、
 *   把成功结果写回、把失败原因（RuleFailure）原样留下来交给界面说人话（铁律八：不静默失败）。
 *   金币 / 利息 / 桌面卡位 / 每角色 3 张道具 / 风格锁死 / 商店刷新与锁定的语义全部在 rules；
 *   交片 / 点赞 / 投票 / 榜单 / 扣血也在 rules；"一局怎么走"（AI 陪玩的那几步）在 phases。
 *   这里连一个 `if (gold >= price)` 都不许出现。
 * ★ G4 第 3 步起这一层还多扛一件事：**拖拽手势的状态**（`drag`）。它必须住在 store 而不是组件里 ——
 *   拖动的起点在 2D 背包条 / 右侧道具栏（DOM），落点可能是 3D 桌面上的五个卡位（canvas 里的投影），
 *   而 3D 那一侧要按同一个"现在正拖着什么、悬在哪一格"高亮（scene/TableScene 的 SlotPlate）。
 *   两处各自 useState 就会一边亮一边不亮（屏幕上最像"拖坏了"的那种症状）。
 * ★ 单机版：本地玩家叫 "me"，另外 3 个是 AI 陪玩。AI 的行为在 game/bots.ts（纯函数），
 *   编排在 game/phases.ts（纯函数），两边都能在脚本里整局跑（scripts/check-game-bots.mjs）。
 * ★ 随机源住模块作用域（不进 state）：一局的 rng 是一个**有位置的序列**，放进 zustand 状态里会被
 *   devtools / 持久化那类东西当成普通字段；而它必须与 seed 一一对应才能复盘（rules.createRng 的 ★）。
 */
import { create } from "zustand";
import {
  buyShopCard,
  cardSellValue,
  closeEventRound,
  createRng,
  equipItem,
  EVENT_ROUNDS,
  isEventRound,
  likeEntry,
  pickStyleCard,
  placeOnTable,
  refreshShop,
  returnToBag,
  sellCard,
  skipEventChoice,
  START_HP,
  submitRoundEntry,
  toggleShopLock,
  unequipAll,
  voteEntry,
  abstainVote,
  applyEventChoice,
  applyOnlineEventChoice,
  incomeFor,
  interestFor,
  settleRoundFromVotes,
  MODEL_LEVEL_TIERS,
  winnersOf,
  type OnlineEventChoice,
  type RuleFailure,
  type StateResult,
} from "./rules";
import {
  beginOnlineRound as beginOnlineRoundPhases,
  fillLocalOpponents,
  onlineEventPhase,
  onlinePhaseTo,
  openRound,
  playOutAiOnly,
  resumeOnlineRound as resumeOnlineRoundPhases,
  startMatch,
  toCreation,
  toScreening,
  toVoting,
} from "./phases";
import { aiPromptPool, gameCardName, playerName } from "./labels";
import { effectiveModelLevel, modelUpgradeGate } from "./genTier";
// 创意对对碰（阶段 3B）：对局玩法全在零依赖的 duel/duelGame.ts 里；这一层只做"递进去 → 写回来"，
// ★ 经典那几条路径（startGame / nextRound / buy / settle）一个判据都没动 —— duel 分支一律先看 isDuel。
import {
  advanceDuelSegment,
  aiDuelPlay,
  aiDuelSetup,
  beginOnlineDuelRound,
  createDuelGame,
  dealDuelSegment,
  duelEquipItem,
  duelPlaceCard,
  duelReturnCard,
  duelUnequipAll,
  isDuel,
  settleDuelSegment,
  type DuelCardMeta,
  type DuelSeatSetup,
} from "./duel/duelGame";
// 对局流程机（2026-11-28）：阶段 / 相机 / 第 1 轮不开商店的唯一真相在这一份纯模块里。
// ★ 这一层只**跟着它写**（reconcileMatchFlow），不自己判 stage —— 组件也不许各自判 phase+shopOpen。
import {
  INITIAL_MATCH_FLOW,
  finishGenerating,
  markSubmitted,
  matchFlowAfterDuelStart,
  phaseIndexOf,
  reconcileMatchFlow,
  setShopOpen,
  shopAutoOpen,
  startGenerating,
  type MatchFlowState,
} from "./matchFlow";
// 座位 id 与人数换算在 lobby.ts（大厅和这一层认同一份：大厅给几个座位、这里就开几个人的局）
import { LOCAL_SEAT_ID, seatIdsFor } from "./lobby";
// 本机战绩（2026-11-24 晚）：每期结算那一刻收一条，对局结束落盘；读回来的是联机 history 同一份形状
import { localGameOf, localRoundOf, saveLocalGame, type LocalGameOutcome } from "./localHistory";
import { localGameOwner } from "./localHistoryOwner";
// 联机结算的段分账本（2026-11-28）：解析在 api/game/rounds.ts（走 phaseLedger），这里只做
// "全量替换 + 幂等"与"弹不弹排行榜"两件事 —— 判据都收在零依赖的 phaseLedger 一处。
import { applySettlementLedger, leaderboardPhasesOf } from "./phaseLedger";
// 联机路径真机验收的调试钩子（2026-11-29）：只在下面 acceptHooksOn 那一处安装，生产包无 effect。
import { installDevOnlineAccept } from "./devOnlineAccept";
// 段内牌桌快照（2026-11-29 刷新恢复；2026-11-30 跨设备恢复）：翻译 / 恢复在 tableSnapshot，
// 本机落盘在 tableStorage，服务端那一份的节流上报在 duel/seatSync（唯一副作用出口）。
// ★ 只有联机对对碰会写它；单机局与经典局一个字节都不碰（`persistDuelTable` 里先问 isDuel + online）。
import { duelSeatSnapshotOf, restoreDuelSeat, restoreDuelSeatTable } from "./duel/tableSnapshot";
import { clearDuelTable, saveDuelTable } from "./duel/tableStorage";
import { pickDuelSeatTable, type DuelResumeSeat } from "./duel/seatTable";
import { seatSync } from "./duel/seatUploader";
import type { RemoteHistoryRound, RemoteSettlement, RemoteWinner } from "../../api/game/rounds";
import type { GameCard, GameState, RoundSettlement, RoundTally, Rng, TableSlot } from "./types";

/**
 * 本地玩家的座位 id（单机版的"我"；G5 联机时换成服务端下发的 playerId）。
 * ★ 值本身在 lobby.LOCAL_SEAT_ID：大厅、房间成员表、这一层是同一个"我" —— 三处各写一个字面量
 *   就是三个会漂的值（联机换成服务端 id 时更是一改三处漏两处）。这里留个名字是为了 README / 旧代码可读。
 */
export const LOCAL_PLAYER_ID = LOCAL_SEAT_ID;

/**
 * 这一局对手的 id（= 除我之外的全部座位）。4 人桌 3 个、8 人桌 7 个、2 人桌 1 个。
 * ★ 从 state 里**现算**而不是存一份常量：人数由大厅决定（4 人匹配 / 8 人匹配 / 自定义房间 2~8），
 *   存常量就得再维护一份"当前这一局几个 AI"，两处一对不上就是"少了两个对手在买卡"。
 * ★ 顺序 = 座位表的顺序（建局时给的，见 lobby.seatIdsFor）：AI 的每一步都按这个顺序走，
 *   同一 seed 才能复盘。
 */
function aiIdsOf(state: GameState): string[] {
  return state.players.filter((player) => player.id !== LOCAL_PLAYER_ID).map((player) => player.id);
}

/** 动作成功后那条轻提示的**种类**（不带文案：文案在界面里按语言拼，见 ui/GameLayer） */
export type GameNoticeKind =
  | "bought"
  | "sold"
  | "placed"
  | "returned"
  | "equipped"
  | "unequipped"
  | "refreshed"
  | "locked"
  | "unlocked"
  // G3：创作 / 展映 / 投票那几下
  | "entry-saved"
  | "generated"
  /** 事件回合：这一下三选一记下了（选完 = 全员选完就摆「回桌面」） */
  | "event-picked"
  | "liked"
  | "voted"
  | "abstained"
  // 计分链：每阶段回桌面按当前金币发的利息（2026-11-28 主人规格，必须有一句可见提示）
  | "interest"
  // 联机回合：交片已经交给服务端（任务点名要显式说"已交片，等其他人"）
  | "online-submitted"
  // 对对碰（阶段 3B）：换下台的卡 / 卸下的道具进了废纸篓（不回手牌）
  | "discarded";

export interface GameNotice {
  kind: GameNoticeKind;
  /** 同一个动作连按两次也要重新播一遍动画（组件拿它当 key） */
  at: number;
  /** 卖卡回的钱（rules.cardSellValue —— 界面不自己算） */
  gold?: number;
  /**
   * 利息那一条的读数（kind === "interest"）：发之前多少、发了几点、发之后多少、
   * 这一期总收入（基础 + 利息 + 连胜）。数全由 rules.incomeFor 给，界面只负责念。
   */
  interest?: { amount: number; goldBefore: number; goldAfter: number; total: number };
}

/** 规则拒绝的那一下：原因原样留着，界面用 reasons.ruleFailureText 说成人话 */
export interface GameRejection {
  failure: RuleFailure;
  at: number;
}

/**
 * 正在拖的东西（G4 第 3 步）。
 *   place  = 从背包条拖一张角色 / 场景卡 → 桌面卡位
 *   equip  = 从右侧道具栏拖一张道具 → 某张角色卡
 *   remove = 右侧道具栏的拆除工具 → 某张角色卡（一次卸下它身上的全部道具）
 *   return = 从桌面卡位拖一张已经摆好的卡 → 拖回背包（或拖到别的卡位上换位）
 * ★ `hover` 是"现在悬在哪一格"：3D 卡位靠它高亮，落点判定也只认它（松手那一刻不再重算，
 *   屏幕上亮着哪一格就落在哪一格 —— 否则手指抬起前的一两像素抖动会落到旁边的位子上）。
 */
export interface GameDragState {
  kind: "place" | "equip" | "remove" | "return";
  /** 拖的是哪张卡（remove 没有卡：拆除工具不是卡） */
  cardId: string | null;
  /** 桌面上的悬停卡位；null = 没悬在任何一格上 */
  hover: TableSlot | null;
}

/** 上一期的结算摘要 + 两个榜（结算 / 事件 / 对局结束那几屏读它）。 */
export interface RoundReport {
  summary: RoundSettlement;
  tally: RoundTally;
}

/**
 * 刚打完的那一局本机对局**存下来了没有**（2026-11-24 晚，任务第二件）。
 * 三态的理由与"为什么不能只看存储"写在 `localHistory.LocalGameOutcome` 的 ★ 里（判据也只在那里）。
 */
export type LocalHistoryOutcome = LocalGameOutcome;

/**
 * 这一局是不是"从服务端房间开出来的"（联机回合）。
 * ★ 只记**开局那一刻**从大厅/DOM 接过的事实：房间码、我是哪个服务端账号、我是不是房主、开局时我的血。
 *   之后的回合事实（entries / 点赞 / 投票 / 结算）全在 `roundsStore`，这一层不重复存 ——
 *   两边各存一份，"榜显示了新 hp、HUD 还是旧 hp"这种漂就是必然的。
 * ★ 单机版这一格恒为 null（协议与流程一个字都没变）。
 */
export interface OnlineGameHandoff {
  roomCode: string;
  /** 服务端账号 id（快照 entries 里的 userId）；不是本机座位的 "me" */
  myUserId: string;
  myName: string;
  isHost: boolean;
  /** 开局时服务端记的血（房间快照 members[].hp；老房间按满血兜底） */
  hp: number;
  eliminated: boolean;
}

export interface GameStore {
  /** null = 没在对局里（工坊照旧，一个新按钮都不多） */
  state: GameState | null;
  meId: string;
  /** 这一局的种子（复盘：startGame(seed) 能重放同一局） */
  seed: number;
  /** 商店面板收起来没有（收起后仍能从背包条那颗键打开）。★ 写入口只有 toggleShop；
   *  读"现在是不是商店"问 `match.stage`，不要把这个布尔与 phase 自己拼（见 matchFlow 的文件头）。 */
  shopOpen: boolean;
  /**
   * 对局流程机（2026-11-28，matchFlow.ts）：**阶段 / 相机 / 第 1 轮不开商店**都读它。
   * ★ 不散在组件里：GameLayer / StylePick 的浮层、scene/gameCam 的三机位、阶段起点的商店开关
   *   全部从这里取。写入口只有这一层（每个动作写完 state 之后经 reconcileMatchFlow 同步）。
   */
  match: MatchFlowState;
  rejection: GameRejection | null;
  notice: GameNotice | null;
  /** 最近一次结算（§2.5）：结算屏 / 事件屏 / 结束屏读它 */
  report: RoundReport | null;
  /**
   * 实时排行榜小窗立起来没有（2026-11-28 主人规格：全员投票/点赞结束、结算完就弹）。
   * ★ 只由**这一拍的账本**决定，判据只有一处：`phaseLedger.leaderboardPhasesOf`（零依赖模块，
   *   构建期正反例在 check-game-scoring）。单机 `settle` 与联机 `applyOnlineSettlement` 都问它：
   *   · 单机：rules 结算时追加了一段 → 有账本 → 弹；
   *   · 联机：服务端下发 `phaseScores`（PR #164 之后）并替换进本机账本 → 有账本 → 弹；
   *     老服务端没有这一位 → 没有账本 → **不弹**，界面退回旧的结算屏。
   * ★ `nextRound` / `dismissLeaderboard` 置假：小窗只由这一个布尔控制，
   *   不在组件里猜"这一期是不是已经弹过"（猜法漏一个阶段就是弹两次或永远不弹）。
   */
  leaderboardOpen: boolean;
  /** 我在第几回合被淘汰的（结束屏要说"你在第 N 回合出局"）；null = 还活着 */
  eliminatedAtRound: number | null;
  /** 正在拖的东西；null = 没在拖（见 GameDragState 的 ★） */
  drag: GameDragState | null;
  /**
   * 这一期要交的那句提示词（创作面板输入、生成小窗读同一份）。
   * ★ 放 store 而不是组件 state：提示词会被**两处**读（面板上的输入框、生成那一发拼进
   *   node.requirement / plot），生成小窗一开一关就丢一半字符的话，发出去的句子和屏幕上不是同一句。
   */
  createPrompt: string;
  /** 工作流面板（纯预览）开着没有 */
  previewOpen: boolean;
  /**
   * 这一局几个座位（2~8，由大厅定：4 人匹配 / 8 人匹配 / 自定义房间 2~8）。
   * ★ 存着是为了「🔁 再来一局」：restart 要接着开**同样人数**的一局，
   *   不然玩家在 8 人局点再来一次会掉回默认桌（他自己不会知道人数变了）。
   */
  playerCount: number;

  // ── 联机回合（2026-11-24；null = 单机那一套） ──
  /** 这一局从服务端房间开出来的凭据（null = 单机；单机流程一个字段都不读它） */
  online: OnlineGameHandoff | null;
  /** 服务端给的结算（联机时结算屏**只渲染它**，不在本机重算榜 / 扣血） */
  onlineSettlement: RemoteSettlement | null;
  /** 服务端给的胜者；null = 还没结束，[] = 结束但平局 */
  onlineWinners: RemoteWinner[] | null;
  /**
   * 联机局里**事件只在本机生效**（服务端事件能力位为假 / 那一发不可用 → 退回本机事件）。
   * ★ 只有这一条路会置真：界面据此写明「事件只在本机生效」（不假装跨端一致）。
   */
  onlineLocalEvents: boolean;
  /**
   * 这一场会话里最近一局本机对局的落盘结果（见 LocalHistoryOutcome 的 ★）。
   * ★ 由 `settle` 在"这一局打到 over"那一刻写；`startGame` 清回 null。
   *   `endGame`（中途退出）**不清** —— 回大厅之后还要靠它分辨"这一局没存下来"与"上一局"。
   */
  localHistory: LocalHistoryOutcome;
  /**
   * 这一局对对碰的开局输入（卡组 + 账号卡库快照）：只给「🔁 再来一局」用。
   * ★ 经典局恒 null（`restart` 走原来的 startGame，人数沿用）。不放进 GameState：
   *   它是"这一局是怎么开出来的"，不是对局事实（重开一局要重新抽牌）。
   */
  duelSetup: { deck: { id: string; name: string; cardIds: string[] }; cards: DuelCardMeta[]; playerCount: number } | null;

  /**
   * 开一局。`playerCount` = 大厅给的座位数（缺省沿用上一局，首次是 4）。
   * `online` = 这一局从服务端房间开出来（联机回合）；缺省就是原来那份单机循环。
   * ★ 回 boolean：大厅那一屏要知道"这一局开没开起来"（开不起来就把失败原因留在界面上，
   *   别先把大厅收掉、让玩家对着没开局的桌面猜）。
   */
  startGame: (seed?: number, opts?: { playerCount?: number; online?: OnlineGameHandoff }) => boolean;
  /**
   * 开一局**创意对对碰**（阶段 3B；2026-11-29 联机接线）。预选卡组 + 账号卡库快照 → 6 段（每段抽 5 张手牌）。
   * ★ 不走 `startGame` 的经典那一套（那条路会抽风格卡、发金币、进选风格屏）：建局由
   *   `duel/duelGame.createDuelGame` 直接落在 `round = 1 / phase = "create"`。
   * ★ AI 对手用合成卡组（CARD_LIBRARY ×2）补位；单机局开局的 AI 手牌 / 摆卡 / 交片在这一拍办好。
   * ★ 联机（2026-11-29）：`online` = 这一局从服务端房间开出来 —— 那时**不替 AI 摆卡交片**
   *   （对手是真人在别的设备上交，本机替他们演的每一条都会与服务端 entries 打架），
   *   座位表仍用本机 id（`me` / `ai-N`，服务端 userId 只活在 `online.myUserId`）。
   *   `resumeRound` = 重连时服务端已经打到第 N 段：建局后直接翻到那一段并重发那 5 张手牌。
   */
  startDuelGame: (input: {
    deck: { id: string; name: string; cardIds: string[] };
    cards: DuelCardMeta[];
    playerCount?: number;
    seed?: number;
    /** 联机 handoff（单机局不传）：房间码 / 我的服务端账号 / 房主 / 开局血 */
    online?: OnlineGameHandoff;
    /** 重连：服务端当前段（≥1；1 = 正常开局，不用翻） */
    resumeRound?: number;
    /**
     * 重连：段内牌桌快照从哪儿来（**唯一判据**在 `duel/seatTable.duelResumeSeatOf`，这里只执行）：
     * `server` = 服务端那一段桌面（跨设备 / 清 App 数据也能恢复）＞ `local` = 本机存档（断网兜底）
     * ＞ 不传 = 空桌。★ 段号与 `resumeRound` 对不上时**整份不用**（越段快照会把上一段的卡摆回这一段的桌面）。
     */
    resumeSeat?: DuelResumeSeat | null;
  }) => boolean;
  /** 对对碰：结算完关掉排行榜 → 下一段（清台进废纸篓 + 发手牌 + AI 摆卡交片） */
  nextDuelSegment: () => void;
  /** 轮询读到服务端新回合（round + 1）→ 本机也开下一回合（收入 + 商店；AI 不在联机里行动） */
  beginOnlineRound: (serverRound: number) => void;
  /**
   * 重连：把本机直接放到服务端**当前回合**的商店（App 被杀 / 刷新之后恢复那一局）。
   * 回 false = 跳不过去（原因已经进 rejection）；调用方（ui/startFromLobby）据此决定要不要继续接。
   */
  resumeOnlineRound: (serverRound: number) => boolean;
  /** 服务端推进到展映 / 投票 → 本机阶段跟着走（本机的全员闸不适用，见 phases.onlinePhaseTo） */
  syncOnlinePhase: (phase: "screening" | "voting") => void;
  /** 服务端结算：写回我的 hp / 淘汰，渲染那一屏；事件按 `eventStart` 走服务端那条还是退回本机 */
  applyOnlineSettlement: (
    settlement: RemoteSettlement,
    winners: RemoteWinner[] | null,
    eventStart?: OnlineEventStart,
  ) => void;
  /** 服务端出题的事件读回来了（比结算晚到一拍）：本机进事件屏（题面在 roundsStore.event） */
  applyOnlineEvent: (start: { round: number; eventId: string }) => void;
  /**
   * 服务端**已经**记下我这一选（`myChoice` 非空，例如中途刷新回来）：本机只补这个表态并收屏。
   * ★ 不重放 `effects.client`：本机那份效果随刷新 / 杀进程一起丢了（金币 / 卡组都是本机事实），
   *   再补一次会与重开后的资源对不上（回血那一半是服务端落库的，不会丢）。
   */
  markOnlineEventChosen: (optionId: string, allChosen: boolean) => void;
  /** 服务端那一发事件不可用：退回本机事件（抽一张 + AI 选掉），并记号「只在本机生效」 */
  fallbackToLocalEvents: () => void;
  /**
   * 落一次联机事件选择：扣 `cost` + 只应用 `effects.client`。
   * ★ hp 不在这里：服务端已经落库，新血量由 `syncOnlineHp` 从房间快照读回来。
   * ★★ `allChosen` 是服务端 POST 回包里的那一格（本机不自己判全员）：还没全员选完就留在事件屏等人，
   *   全员选完才收屏回桌面 —— 这就是"联机时等服务端全员提交"。
   */
  chooseOnlineEvent: (choice: OnlineEventChoice, allChosen: boolean) => void;
  /** 把本机 hp 对齐服务端房间快照里那一份（事件回血由服务端落库） */
  syncOnlineHp: (hp: number) => void;
  /** 这局已经结束（GAME_OVER，含平局）：本机进 over 并把胜者摆出来 */
  markOnlineOver: (winners: RemoteWinner[]) => void;
  /** 回合服务不可用 / 掉线：把这一局接回**现有本机循环**（补齐 AI 这一期的动作，不留半局） */
  fallbackToLocal: () => void;
  /** 交片已经交给服务端（轻提示「已交片，等其他人」） */
  markOnlineSubmitted: () => void;
  endGame: () => void;
  /** 选风格卡：选定后（连同 3 个 AI 的选择）进第一回合商店 */
  pickStyle: (styleCardId: string) => void;
  /** 本地玩家已选、但有人的选择没落完时补一刀（正常路径用不到，见 aiFinishStyle） */
  finishStyle: () => void;
  toggleShop: (open?: boolean) => void;
  /**
   * 生成这一段视频开始 / 结束（2026-11-28 流程机的 generating 格）。
   * ★ 只有**真出片那一发**打这两下：画首帧不算（它是预览，玩家可能要重画几次）；
   *   打点的是 ui/GenSheet 的 generate 前后，失败也走 end（回到 placing 才能改词重试）。
   */
  beginGenerating: () => void;
  endGenerating: () => void;
  buy: (slot: number) => void;
  refresh: () => void;
  toggleLock: () => void;
  sell: (cardId: string) => void;

  // ── 摆卡与装备（G4 第 3 步）──
  beginDrag: (drag: GameDragState) => void;
  hoverSlot: (slot: TableSlot | null) => void;
  /** 松手：按悬停的那一格落地（null = 没悬在任何卡位上，交给各动作自己决定去背包 / 自动占位） */
  endDrag: () => void;
  /** 直接摆一张（不经过拖拽：自动化脚本 / 键盘可达的退路） */
  placeCard: (cardId: string, slot?: TableSlot | null) => void;
  /** 把一个卡位上的卡拖回背包 */
  returnCard: (slot: TableSlot) => void;
  /** 道具装到角色身上（右侧栏拖到角色卡） */
  equipOn: (roleCardId: string, itemCardId: string) => void;
  /** 拆除工具：一次卸下这张角色身上的所有道具 */
  unequipFrom: (roleCardId: string) => void;
  setCreatePrompt: (text: string) => void;
  setPreviewOpen: (open: boolean) => void;
  clearRejection: () => void;

  // ── G3 回合循环 ──
  /** 商店 → 创作（AI 在这一拍把片子交了） */
  enterCreate: () => void;
  /**
   * 交片：用**桌面上的卡**（+ 挂在角色身上的道具）+ 一句提示词。
   * ★ 卡不再由调用方递进来（G4 第 3 步）：一期作品的卡 = rules.castCardsOf(我)，桌面就是"这一期拍什么"。
   * ★ `videoUrl` / `seconds` = 真出片那一发的结果（game/gen 传进来）；没出片就是空镜占位片。
   * ★ `posterUrl` = 同一发画的那张首帧：本机战绩拿它当回放条封面（联机交片另走 entryPayload.posterUrl）。
   */
  saveEntry: (patch?: { videoUrl?: string; posterUrl?: string; seconds?: number }) => void;
  /** 创作 → 展映（AI 在这一拍点完赞） */
  enterScreening: () => void;
  /** 展映里给一条点赞（每条一次） */
  like: (entryId: string) => void;
  /** 展映 → 投票（AI 在这一拍投完票） */
  enterVoting: () => void;
  /** 投票（不能投自己，一人一票） */
  vote: (entryId: string) => void;
  /** 弃权（也算表过态） */
  abstain: () => void;
  /** 结算：榜单由 rules 算、扣血由 rules 扣 */
  settle: () => void;
  /**
   * 计分链的"看排行榜"（2026-11-28）：投票/点赞页那一颗主键。
   * 还在展映阶段就先 enterVoting（AI 的票在这一拍投完），再 settle。
   * ★ 为什么收进 store：页面组件连调两个 action 时，第二次读的是不是第一次写完的 state
   *   取决于 zustand 的同步时序；收成一个 action 就只有一次"读 → 改"。
   */
  finishScoring: () => void;
  /**
   * 关掉实时排行榜小窗（2026-11-28 主人规格：可关闭回桌面进下一阶段）。
   * ★ round-end：先关小窗、再 nextRound（发收入 + 开下一期，利息提示在那一拍留下）；
   * ★ event / over：只关小窗（事件屏 / 结束屏在下面，阶段不再前进）。
   */
  dismissLeaderboard: () => void;
  /** 事件三选一 */
  chooseEvent: (optionId: string) => void;
  /** 这次事件不要了（三选一全落不了账时的出口，见 rules.skipEventChoice） */
  skipEvent: () => void;
  /**
   * 关闭事件屏、回桌面（2026-11-28 事件回合）：事件回合的唯一出口。
   * ★ 单机：全员（AI 即时 + 我）选完之后由事件屏的「回桌面」按；
   *   联机：服务端 `allChosen` 之后由 `useOnlineRounds` 的 effect 自动调用（本机不自己判全员）。
   * ★ 规则层 `rules.closeEventRound` 是同一份闸：没选完回 event-pending、不是事件回合回 wrong-phase。
   */
  closeEvent: () => void;
  /** 下一回合（发收入 + 刷商店 + AI 买卡） */
  nextRound: () => void;
  /** 再来一局（= 用新种子开一局） */
  restart: () => void;
}

/**
 * 联机结算之后**事件从哪来**（由 ui/useOnlineRounds 现算好递进 store）：
 *   · `server` = 服务端出题（同一房间同一回合同一道题；题面在 roundsStore.event）；
 *   · `local`  = **退回本机事件**（能力位为假 / 接口不可用）—— 界面写明「事件只在本机生效」；
 *   · `none`   = 这一回合没有事件（第 1/3/5… 回合 / 我已被淘汰 / 能力位还没探到）。
 * ★ 为什么是界面算：`roundsStore` 与 `game/store` 互不认识（见 roundsStore 文件头），
 *   而"事件读取的结局"只有界面那一层同时看得见两边。
 */
export type OnlineEventStart =
  | { kind: "server"; round: number; eventId: string }
  | { kind: "local" }
  | { kind: "none" };

/** 这一局的随机源（模块作用域，见文件头 ★） */
let rng: Rng = createRng(1);

/** 新开一局的种子：时间 + 一点随机，够散；复盘时把 seed 记下来即可重放 */
function freshSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffff)) >>> 0;
}

/**
 * 本地玩家选完之后，替 AI 把风格选完，再开第一回合。
 * ★ AI 的风格与买卡都走 phases / rules（不直接改 styleChoices）：规则里"一人一次 / 只能选自己那三张 /
 *   全员选完才 ready"这三条与真人共用一处，AI 不该有后门。
 * ★ AI 是谁从 state 现算（aiIdsOf）：4 人桌 3 个、8 人桌 7 个 —— 这里不再有一份固定的 AI 名单。
 * ★ 单机第 1 回合是事件回合（openRound 抽事件、AI 当场选好）；联机没有事件回合（skipEventRounds）。
 */
function beginFirstRound(state: GameState, skipEventRounds: boolean): StateResult {
  if (state.phase !== "ready") return { ok: true, state };
  return openRound(state, aiIdsOf(state), rng, { skipEventRounds });
}

export const useGame = create<GameStore>((rawSet, get) => {
  /**
   * ★★ 流程机的**唯一同步点**（2026-11-28）：每个动作照旧只写自己那几个字段，
   *   流程阶段在写回的同一拍由 `reconcileMatchFlow(旧阶段, 新 state, 新 shopOpen)` 校正。
   *
   *   为什么在 set 这一层而不是让 20 多个动作各写一次 match：漏一个的后果是那一屏 / 那台相机
   *   停在上一格（界面上看不出来是"流程机漏了一步"）。这里收一次，任何改到 `state.phase` 的动作
   *   自动把阶段带上；还想显式给阶段的动作（交片 → waiting）传 `match` 覆盖即可。
   * ★ phaseIndex 永远从 round 现算（0 起始的**出片回合序号**）：单机前面有 2 个事件回合，
   *   所以传 `EVENT_ROUNDS.length`；联机传 0（服务端回合号，没有事件回合）。判据见 phaseIndexOf 的 ★。
   */
  const set = (patch: Partial<GameStore>) => {
    rawSet((prev) => {
      const state = patch.state !== undefined ? patch.state : prev.state;
      const shopOpen = patch.shopOpen !== undefined ? patch.shopOpen : prev.shopOpen;
      const online = patch.online !== undefined ? patch.online : prev.online;
      const eventRoundCount = online ? 0 : EVENT_ROUNDS.length;
      const next =
        patch.match ??
        reconcileMatchFlow(prev.match, {
          phase: state?.phase ?? null,
          shopOpen,
          round: state?.round ?? null,
          eventRoundCount,
          // 玩法（阶段 3B）：duel 时流程机跳过 shop / stylePick / event（见 matchFlow.reconcileMatchFlow）
          mode: state?.mode,
        });
      return {
        ...prev,
        ...patch,
        // 显式 match（交片 / 生成）不走 reconcile，但 phaseIndex 仍以 state 为准
        match: { ...next, phaseIndex: state ? phaseIndexOf(state.round, eventRoundCount) : next.phaseIndex },
      };
    });
  };
  /** 失败统一从这里落地：原因原样留着，界面说人话；轻提示让位给失败 */
  const fail = (failure: RuleFailure) => {
    set({ rejection: { failure, at: Date.now() }, notice: null });
  };
  /**
   * 联机对对碰：把**当前这一段**的桌面 / 手牌 / 废纸篓存档（刷新 / 重连恢复的唯一写入口）。
   * 单机局、经典局、不在局里 = no-op（不写盘，也不清别人的记录）。
   * ★ 两个落点同一拍写（2026-11-30 跨设备恢复）：本机 localStorage（兜底那一路）+ 服务端
   *   `PUT …/rounds/seat-table`（跨设备那一路，经 seatSync 去抖）。服务端只收桌面四字段
   *   （手牌 / 废纸篓是本机事实，不发），所以这里显式 `pickDuelSeatTable`，不直接展开快照。
   */
  const persistDuelTable = () => {
    const { state, online, meId } = get();
    if (!state || !online || !isDuel(state)) return;
    const snapshot = duelSeatSnapshotOf(state, meId);
    if (!snapshot) return;
    saveDuelTable(online.roomCode, online.myUserId, snapshot);
    seatSync.publish(online.roomCode, pickDuelSeatTable(snapshot));
  };
  const done = (patch: Partial<GameStore>) => {
    set({ rejection: null, ...patch });
    // 牌桌是这一局的本机事实，不随任何 store 动作落盘的话刷新就只剩"段 + 手牌"（见 tableSnapshot 的 ★）。
    // 每一拍都写：摆卡 / 换卡 / 装备 / 翻段 / 结算都走 done，漏一处就是那一处之后刷新桌面少一张。
    persistDuelTable();
  };

  /** 卡位比较（角色位按下标、场景位只有一个）：拖拽高亮与落点都认它，别各处自己比字段 */
  const sameSlot = (a: TableSlot | null, b: TableSlot | null): boolean => {
    if (!a || !b) return a === b;
    if (a.kind !== b.kind) return false;
    return a.kind === "scene" || (b.kind === "role" && a.index === b.index);
  };

  /** 这一格上是哪张卡（给"拖回背包 / 拆除工具"认人；空位回 null） */
  const cardAt = (slot: TableSlot): GameCard | null => {
    const state = get().state;
    if (!state) return null;
    const player = state.players.find((p) => p.id === get().meId);
    if (!player) return null;
    const table = player.table;
    if (slot.kind === "scene") return table.scene;
    return table.roles[slot.index] ?? null;
  };

  /**
   * 本机这一局**每回合**的战绩（2026-11-24 晚，任务第二件）。
   * ★ 不进 store state：界面一个字段都不读它（只读"存下来了没有"那个 `localHistory`），
   *   进了 state 就等于每期结算都让整棵树重渲一次；而它只在 `settle` / `playOutAiOnly` 里追加。
   * ★ 每期结算那一刻收一条：`state.entries` 在 `beginRound` 就被清掉，过了这一拍就再也拿不到
   *   "我这一期交的片子"。淘汰之后 AI 跑完的回合由 `playOutAiOnly` 的回调补进来。
   */
  let localRounds: RemoteHistoryRound[] = [];

  /** 把刚结算的一期收进本机战绩（联机局不记：服务端有它自己那份历史）。 */
  const noteLocalRound = (settledState: GameState, summary: RoundSettlement, tally: RoundTally): void => {
    if (get().online) return;
    const me = settledState.players.find((player) => player.id === get().meId);
    localRounds.push(
      localRoundOf({
        summary,
        tally,
        entries: settledState.entries,
        meId: get().meId,
        // 展示名 / 卡名归界面语言那一层（labels）：这一层只把两份函数递下去
        nameOf: playerName,
        cardNameOf: gameCardName,
        // 这一期按哪一档出片（与联机交片的 entryPayload 同一个来源）；拿不到就不编
        modelTier: me ? MODEL_LEVEL_TIERS[effectiveModelLevel(me.modelLevel)].tier : null,
      }),
    );
  };

  /**
   * 这一局打到 `over`：把每回合的战绩落盘，并记下**存下来了没有**。
   * ★ 只在本机局调；写失败不抛也不重试（一次就够，界面会说"这一局的回放没存下来"）。
   * ★ 落完清空累积：`restart` 会走 `startGame` 再开一局，留着就是两局的回合混在一起。
   */
  const saveLocalHistory = (finalState: GameState): void => {
    if (get().online) return;
    const record = saveLocalGame({
      owner: localGameOwner(),
      meId: get().meId,
      history: localGameOf({
        rounds: localRounds,
        players: finalState.players,
        winners: winnersOf(finalState),
        finishedAt: new Date().toISOString(),
        nameOf: playerName,
      }),
    });
    localRounds = [];
    set({ localHistory: record ? { kind: "saved", at: record.savedAt } : { kind: "failed" } });
  };

  return {
    state: null,
    meId: LOCAL_PLAYER_ID,
    seed: 0,
    shopOpen: false,
    // 还没开一局 = matching（镜头归大厅那一套）；startGame 建局之后自动进 stylePick
    match: INITIAL_MATCH_FLOW,
    rejection: null,
    notice: null,
    report: null,
    // 计分链的实时排行榜小窗：结算完才弹（见 leaderboardOpen 的 ★）
    leaderboardOpen: false,
    eliminatedAtRound: null,
    drag: null,
    createPrompt: "",
    previewOpen: false,
    // 还没开过局时的默认桌 = 4 人（§5-1 的默认值；大厅一进来就是 4 人匹配那张卡）
    playerCount: 4,
    online: null,
    onlineSettlement: null,
    onlineWinners: null,
    onlineLocalEvents: false,
    localHistory: null,
    // 还没开过对对碰：经典局与开局失败时都留 null（见 duelSetup 的 ★）
    duelSetup: null,

    startGame: (seed, opts) => {
      const nextSeed = typeof seed === "number" && Number.isFinite(seed) ? seed >>> 0 : freshSeed();
      // 人数由大厅给（2~8，rules.MIN_PLAYERS~MAX_PLAYERS 里夹一道）：座位表与 AI 名单同一处算
      //（lobby.seatIdsFor），这里不另拼一份 id 数组。
      const playerCount = typeof opts?.playerCount === "number" && Number.isFinite(opts.playerCount) ? opts.playerCount : get().playerCount;
      const seats = seatIdsFor(playerCount);
      // 开局用**同一个** rng：抽风格卡、AI 选风格、之后的商店 / 事件 / 随机卡都接着这条序列走
      // （两处各 createRng(seed) 会抽出一模一样的序列，复盘就对不上了）。
      const r = createRng(nextSeed);
      const started = startMatch(seats, seats.slice(1), r);
      rng = r;
      if (!started.ok) {
        fail(started);
        return false;
      }
      let state = started.state;
      const online = opts?.online ?? null;
      if (online) {
        // 开局血用**服务端快照里的那一份**（房间可能已经打过几回合？今天不会，但接进同一份口径最省事）。
        // 夹 0~START_HP：服务端记的血不会超出这个范围，本地 HUD 按 100 归一画条。
        const hp = Math.max(0, Math.min(START_HP, Math.floor(online.hp)));
        state = {
          ...state,
          players: state.players.map((player) =>
            player.id === LOCAL_PLAYER_ID ? { ...player, hp, eliminated: online.eliminated || hp <= 0 } : player,
          ),
        };
      }
      set({
        state,
        seed: nextSeed,
        playerCount: seats.length,
        shopOpen: false,
        rejection: null,
        notice: null,
        report: null,
        leaderboardOpen: false,
        eliminatedAtRound: online?.eliminated ? 1 : null,
        drag: null,
        createPrompt: "",
        previewOpen: false,
        online,
        onlineSettlement: null,
        onlineWinners: null,
        onlineLocalEvents: false,
        // 新的一局：上一局记没记下来归上一局（回放已经落盘或已经说了没存下来）
        localHistory: null,
        // 经典局：上一次对对碰的开局输入不再有效（见 GameStore.duelSetup 的 ★）
        duelSetup: null,
      });
      // 本机战绩的累积从开局清起：`restart` 也走这里（留着就是两局的回合混在一起）
      localRounds = [];
      return true;
    },

    // ─────────────────────────── 创意对对碰（阶段 3B） ───────────────────────────
    // ★ 这一节只做三件事：建局（duelGame.createDuelGame）、发手牌（dealDuelSegment）、
    //   AI 摆卡交片（aiDuelPlay）。一条玩法规则都不在这里写 —— 全在零依赖的 duel/duelGame.ts，
    //   构建期 scripts/check-game-duel.mjs 直接 import 那一份把一局跑完。
    startDuelGame: (input) => {
      // 上一局的待发上报不许落到这一局（换房 / 重开时房号对不上，发出去也只会是脏数据）
      seatSync.cancel();
      const nextSeed = typeof input.seed === "number" && Number.isFinite(input.seed) ? input.seed >>> 0 : freshSeed();
      const playerCount = Math.max(2, Math.min(8, Math.floor(input.playerCount ?? get().playerCount)));
      const seats = seatIdsFor(playerCount);
      // 座位表第一个是本机（与经典同一份 seatIdsFor）；其余 AI 用合成卡组 —— 真卡组是玩家的，抽给 AI 就等于玩家少一张
      // ★ 联机局：对手仍是这一批本机 id（服务端 userId 只活在 online.myUserId），但**不跑 aiDuelPlay** ——
      //   别的设备上的真人会交自己的片；本机替他们摆卡 / 交片只会在画面上「我已经交了别人却还没交」时露馅。
      const setups: DuelSeatSetup[] = seats.map((id, index) =>
        index === 0
          ? { playerId: id, deck: input.deck, cards: input.cards }
          : aiDuelSetup(id),
      );
      const r = createRng(nextSeed);
      rng = r;
      let state = createDuelGame(setups, r);
      // 第 1 段手牌（单机下一拍替 AI 摆卡 / 交片；联机只发自己的那 5 张）
      const dealt = dealDuelSegment(state);
      if (!dealt.ok) {
        fail(dealt);
        return false;
      }
      state = dealt.state;
      const online = input.online ?? null;
      if (online) {
        const resumeRound = Math.max(1, Math.min(6, Math.floor(input.resumeRound ?? 1)));
        if (resumeRound > 1) {
          // 重连：服务端已经打到第 N 段 → 本机按同一条 advance + deal 的循环补到那一段
          //（不补发收入 / 不抽事件：对对碰本来就没有这些）。第 1 段发下去的手牌会被逐段清台。
          const jumped = beginOnlineDuelRound(state, resumeRound);
          if (!jumped.ok) {
            fail(jumped);
            return false;
          }
          state = jumped.state;
        }
        /**
         * 段内桌面恢复（2026-11-29 本机存档；2026-11-30 起服务端优先，判据在 seatTable.duelResumeSeatOf）：
         * 重放只能把段与手牌摆出来（`advanceDuelSegment` 每段清台），桌面是空的 ——
         *   · `server`：服务端那一份只有桌面（没有手牌 / 废纸篓），只把角色 / 场景 / 道具摆回原卡位；
         *   · `local`：本机存档，桌面 + 手牌 + 废纸篓三者一并对齐（`restoreDuelSeat`）。
         * 段号不符 / 卡认不全 = 整份不用，保留重发的手牌；不拦开局（恢复不了是"桌面空着"，
         * 开不了局是"这一局没了"，前者轻得多）。
         */
        const seat = input.resumeSeat ?? null;
        if (seat?.source === "server") {
          const restored = restoreDuelSeatTable(state, LOCAL_PLAYER_ID, seat.table);
          if (restored.ok) state = restored.state;
          else console.warn("[game] 服务端桌面快照没能恢复（保留重发的手牌）", restored.reason, seat.table.round);
        } else if (seat?.source === "local") {
          const restored = restoreDuelSeat(state, LOCAL_PLAYER_ID, seat.snapshot);
          if (restored.ok) state = restored.state;
          else console.warn("[game] 段内牌桌快照没能恢复（保留重发的手牌）", restored.reason, seat.snapshot.round);
        }
      } else {
        const played = aiDuelPlay(state, seats.slice(1), aiPromptPool(), r);
        if (!played.ok) {
          fail(played);
          return false;
        }
        state = played.state;
      }
      set({
        state,
        seed: nextSeed,
        playerCount: seats.length,
        shopOpen: false,
        rejection: null,
        notice: null,
        report: null,
        leaderboardOpen: false,
        // 对对碰没有 HP / 淘汰：这一格只给经典用（阶段 3B 明确不做淘汰）
        eliminatedAtRound: null,
        drag: null,
        createPrompt: "",
        previewOpen: false,
        online,
        onlineSettlement: null,
        onlineWinners: null,
        onlineLocalEvents: false,
        localHistory: null,
        // 开局直接落桌面：没有选风格 / 没有事件 / 没有商店（判据在 matchFlow.matchFlowAfterDuelStart）
        match: matchFlowAfterDuelStart(),
        duelSetup: { deck: input.deck, cards: input.cards, playerCount: seats.length },
      });
      // 开局 / 重连成功那一拍就把这一段的牌桌存下来：否则"刚恢复完又刷新一次"会回到空桌面。
      persistDuelTable();
      localRounds = [];
      return true;
    },

    nextDuelSegment: () => {
      const { state } = get();
      if (!state || !isDuel(state)) return;
      const advanced = advanceDuelSegment(state);
      if (!advanced.ok) {
        fail(advanced);
        return;
      }
      const dealt = dealDuelSegment(advanced.state);
      if (!dealt.ok) {
        fail(dealt);
        return;
      }
      const played = aiDuelPlay(dealt.state, aiIdsOf(dealt.state), aiPromptPool(), rng);
      if (!played.ok) {
        fail(played);
        return;
      }
      // 段首：桌面清空、手牌 5 张、AI 已交片；小窗收起（下一段的人还没投，榜不立着）
      done({ state: played.state, shopOpen: false, leaderboardOpen: false, drag: null, notice: null });
    },

    endGame: () => {
      rng = createRng(1);
      // 中途结束不是"对局结束"：累积丢掉、不落盘（本机战绩只记打完的整局）。
      // ★ `localHistory`（刚打完那局存没存下来）**不清**：回大厅之后点「最近一局回放」还要靠它
      //   分辨"这一局没存下来"与"看的是上一局"；下一局开局（startGame）才清。
      localRounds = [];
      // 段内牌桌快照只对这一局有效：退房 / 收局之后留着，下一局同房间码的恢复会拿旧桌面来摆。
      // 服务端那一份的待发上报一并在这一拍收掉（退局之后发出去的只会是 404 / STALE_TABLE）。
      clearDuelTable();
      seatSync.cancel();
      set({
        state: null,
        seed: 0,
        shopOpen: false,
        rejection: null,
        notice: null,
        report: null,
        leaderboardOpen: false,
        eliminatedAtRound: null,
        drag: null,
        createPrompt: "",
        previewOpen: false,
        online: null,
        onlineSettlement: null,
        onlineWinners: null,
        onlineLocalEvents: false,
        // 中途结束：这一局的对对碰开局输入不留（「再来一局」是"打完这一局"的出口）
        duelSetup: null,
      });
    },

    // ─────────────────────────── 联机回合（服务端是真相） ───────────────────────────
    // ★ 这一节只做两件事：把服务端推来的阶段 / 回合写进本机状态（单机 rules 的闸不在这里重跑），
    //   以及把服务端的 hp / 结算原样摆给界面。**一个名次、一滴血都不重算**（任务：榜与扣血只渲染服务端回包）。

    beginOnlineRound: (serverRound) => {
      const { state, online } = get();
      if (!state || !online) return;
      /**
       * 创意对对碰（2026-11-29 联机接线）：服务端翻段 → `beginOnlineDuelRound`（清台 + 发下一段手牌）。
       * ★ **绝不能**掉进下面那条 `beginOnlineRoundPhases`：那是经典的经济回合（发金币 / 刷商店 /
       *   抽事件），对对碰整局没有这些东西（设计正本 §9「不走 beginRound」）。
       */
      if (isDuel(state)) {
        const jumped = beginOnlineDuelRound(state, serverRound);
        if (!jumped.ok) {
          fail(jumped);
          return;
        }
        if (jumped.state === state) return;
        done({
          state: jumped.state,
          shopOpen: false,
          onlineSettlement: null,
          onlineWinners: null,
          leaderboardOpen: false,
          drag: null,
        });
        return;
      }
      const opened = beginOnlineRoundPhases(state, serverRound, rng);
      if (!opened.ok) {
        fail(opened);
        return;
      }
      if (opened.state === state) return;
      done({
        state: opened.state,
        shopOpen: shopAutoOpen(phaseIndexOf(opened.state.round)),
        onlineSettlement: null,
        onlineWinners: null,
        leaderboardOpen: false,
        drag: null,
      });
    },

    resumeOnlineRound: (serverRound) => {
      const { state, online } = get();
      if (!state || !online) return false;
      const jumped = resumeOnlineRoundPhases(state, serverRound, rng);
      if (!jumped.ok) {
        fail(jumped);
        return false;
      }
      if (jumped.state === state) return true;
      done({
        state: jumped.state,
        shopOpen: shopAutoOpen(phaseIndexOf(jumped.state.round)),
        drag: null,
      });
      return true;
    },

    syncOnlinePhase: (phase) => {
      const { state, online } = get();
      if (!state || !online) return;
      const next = onlinePhaseTo(state, phase);
      if (next === state) return;
      // 阶段是服务端推的：本机的 entries / spoken 闸不适用（联机版的全员 = 服务端房间成员）
      set({ state: next, shopOpen: false, drag: null });
    },

    applyOnlineSettlement: (settlement, winners, eventStart) => {
      const { state, online } = get();
      if (!state || !online) return;
      /**
       * ★★ 段分账本（2026-11-28，服务端 PR #164）：用服务端下发的**全量**替换本机账本。
       *   · `settlement.phaseScores` 在 api/game/rounds.ts 已经解析好（去重 / 升序 / 空数组与坏形状
       *     都折成"没有这一位"），这里只做替换 —— 不追加。追加一次就翻倍一次，而"重复收到同一份
       *     结算"（轮询 / 重连 / 两个设备同时结算）在联机里是常态。
       *   · `applySettlementLedger` 在**同一份重复收到**时返回原引用、`changed=false`：
       *     分数不翻倍，也不会把玩家已经关掉的小窗重新弹出来（幂等）。
       *   · 老服务端没有 `phaseScores` → incoming = null → 账本原样保留、不弹新榜，其余照旧。
       */
      const ledger = applySettlementLedger(state.phaseScores, settlement.phaseScores ?? null);
      /**
       * ★★ 创意对对碰（2026-11-29）：服务端结算**没有** hp / damage / eliminated 三格
       *   （`docs/api-contract.md`「回合引擎（rules: "duel"）」第 3 条）。照经典那条路算
       *   `Math.floor(myRow.hp)` 会拿到 NaN（`Math.min(100, undefined)` = NaN），HUD 上就是
       *   「❤ NaN」—— 所以 duel 在这里单独落地：只换账本 / 阶段 / 胜者，血一格都不碰，事件也不弹。
       */
      if (isDuel(state)) {
        const over = winners !== null;
        done({
          state: {
            ...state,
            phaseScores: ledger.ledger,
            phase: over ? "over" : "round-end",
            ...(over ? {} : { currentEventId: null, eventPicks: {} }),
          },
          onlineSettlement: settlement,
          onlineWinners: winners,
          onlineLocalEvents: false,
          eliminatedAtRound: null,
          shopOpen: false,
          leaderboardOpen: ledger.changed ? leaderboardPhasesOf(ledger.ledger) !== null : get().leaderboardOpen,
          drag: null,
          report: null,
        });
        return;
      }
      const myRow = settlement.ranking.find((row) => row.userId === online.myUserId);
      const meBefore = state.players.find((player) => player.id === LOCAL_PLAYER_ID);
      const players = myRow
        ? state.players.map((player) =>
            player.id === LOCAL_PLAYER_ID
              ? { ...player, hp: Math.max(0, Math.min(START_HP, Math.floor(myRow.hp))), eliminated: myRow.eliminated }
              : player,
          )
        : state.players;
      const over = winners !== null;
      // ★ 事件从哪来由界面算好递进来（OnlineEventStart，判据在 roundsStore 的事件读取结局）：
      //   server = 服务端出题（同一房间同一回合同一道题）、local = 退回本机事件、none = 这回合没有事件。
      const start: OnlineEventStart = eventStart ?? { kind: "none" };
      let next: GameState = {
        ...state,
        players,
        phaseScores: ledger.ledger,
        phase: over ? "over" : "round-end",
        // 上一期的事件已经消费掉（单机那一路在 settleRound 里清；联机这一路从来不经它）
        ...(over ? {} : { currentEventId: null, eventPicks: {} }),
      };
      let localEvents = false;
      if (!over) {
        // 我这一期被淘汰就不弹事件了 —— 后面的回合已经跟我无关。
        const eliminatedNow = myRow ? myRow.eliminated : (meBefore?.eliminated ?? false);
        if (!eliminatedNow && start.kind === "server") {
          // ★ 服务端出题：**不在本机抽**（各抽各的就会两端不是同一道题）。本机只把这一屏切到事件，
          //   题面（title / options / myChoice / allChosen）在 roundsStore.event，由 ui/OnlineEventPanel 渲染。
          next = { ...next, phase: "event", currentEventId: start.eventId, eventPicks: {} };
        } else if (!eliminatedNow && start.kind === "local") {
          // 退回本机事件（能力位为假 / 接口不可用）：抽一张 + AI 选掉，剩下真人那一屏。
          // ★ 界面必须写明「事件只在本机生效」（onlineLocalEvents）—— 它影响不到别人，hp 也不回写服务端。
          const evented = onlineEventPhase(next, aiIdsOf(next), rng);
          if (!evented.ok) {
            fail(evented);
            return;
          }
          next = evented.state;
          localEvents = true;
        }
      }
      done({
        state: next,
        onlineSettlement: settlement,
        onlineWinners: winners,
        onlineLocalEvents: localEvents,
        eliminatedAtRound: myRow?.eliminated ? state.round : get().eliminatedAtRound,
        shopOpen: false,
        // 账本**换了**（新的一段到了）才按闸门决定弹不弹；同一份重复收到时保持现状（幂等，见上面 ★★）。
        // 判据 `leaderboardPhasesOf` 只有一处 —— 与单机 settle / LeaderboardWindow 同一个。
        leaderboardOpen: ledger.changed ? leaderboardPhasesOf(ledger.ledger) !== null : get().leaderboardOpen,
        drag: null,
        report: null,
      });
    },

    applyOnlineEvent: ({ round, eventId }) => {
      const { state, online } = get();
      if (!state || !online) return;
      // 只认这一回合、且还停在结算屏：读事件回来时回合可能已经翻篇（房主点了下一回合）
      if (state.phase !== "round-end" || state.round !== round) return;
      const me = state.players.find((player) => player.id === get().meId);
      if (me?.eliminated) return;
      set({
        state: { ...state, phase: "event", currentEventId: eventId, eventPicks: {} },
        onlineLocalEvents: false,
        shopOpen: false,
        drag: null,
      });
    },

    fallbackToLocalEvents: () => {
      const { state, online } = get();
      if (!state || !online) return;
      // 只在"结算屏还停着、我还在打"时补：已经进了下一回合 / 已结束 / 已淘汰都不该再弹
      if (state.phase !== "round-end") return;
      const me = state.players.find((player) => player.id === get().meId);
      if (me?.eliminated) return;
      const evented = onlineEventPhase(state, aiIdsOf(state), rng);
      if (!evented.ok) {
        fail(evented);
        return;
      }
      done({ state: evented.state, onlineLocalEvents: evented.state.phase === "event" });
    },

    chooseOnlineEvent: (choice, allChosen) => {
      const { state, meId } = get();
      if (!state) return;
      // gate 与"摆哪些选项"那一次同一个（免费账号升不了档；服务端不知道套餐，筛与判都在本机）
      const chosen = applyOnlineEventChoice(state, meId, choice, rng, modelUpgradeGate());
      if (!chosen.ok) {
        fail(chosen);
        return;
      }
      // ★ 联机"全员选完"只认服务端：还没全选完就留在事件屏（等其他人），全选完才收屏回桌面。
      const phase = allChosen ? "round-end" : "event";
      done({
        state: { ...chosen.state, phase },
        onlineLocalEvents: false,
      });
      // 选择已经记下（服务端那一份也是），但某条 client 效果没落上（罕见：随机卡把背包撑破）：
      // 状态照常前进，原因说出来 —— 不整项回滚（回滚会跟服务端各说各话）。
      if (chosen.effectFailure) fail(chosen.effectFailure);
    },

    markOnlineEventChosen: (optionId, allChosen) => {
      const { state, online, meId } = get();
      if (!state || !online) return;
      if (state.phase !== "event") return;
      const me = state.players.find((player) => player.id === meId);
      if (!me || me.eliminated) return;
      // 已经记过这一选（刷新回来 / 别人选完那一拍又读到一次）：只补"全员选完 → 收屏"，不再记一次。
      if (state.eventPicks[meId] !== undefined) {
        if (allChosen && state.phase === "event") {
          set({ state: { ...state, phase: "round-end" }, drag: null });
        }
        return;
      }
      // ★ 2026-11-28（事件回合）：服务端回包说**还没全员选完**时留在事件屏（等其他人提交），
      //   全员选完才收屏回桌面。联机时"全员"是服务端房间成员，本机这些 AI 座位不参与 ——
      //   所以这一步只看服务端给的 `allChosen`，不在本机数人头（数了会把几位真人当成 AI 漏掉）。
      //   ★ 服务端刻意不拿 allChosen 拦 next（见 OnlineEventPanel 的 ★）：房主在事件屏上仍有
      //     「下一回合」那颗键，等不到人也能推进 —— 否则一个人掉线就整桌卡在事件屏上。
      // ★ 不重放 client 效果（理由见接口注释）；hp 那一半服务端早就落了，下一拍从房间快照对齐。
      set({
        state: {
          ...state,
          eventPicks: { ...state.eventPicks, [meId]: optionId },
          phase: allChosen ? "round-end" : "event",
        },
        drag: null,
      });
    },

    syncOnlineHp: (hp) => {
      const { state, online, onlineLocalEvents, meId } = get();
      if (!state || !online) return;
      // 对对碰没有 HP（服务端 members[].hp 恒 null）：这一格是经典局的血条专用，别把 100 写来写去
      if (isDuel(state)) return;
      // 本机事件那条路（onlineLocalEvents）下 hp 是本地事实（事件能回血），下一回合结算再被服务端盖回；
      // 服务端出题时 hp 只有服务端那一份 —— 这里把它对齐（事件回血由服务端落库，本机不应用）。
      if (onlineLocalEvents) return;
      const next = Math.max(0, Math.min(START_HP, Math.floor(hp)));
      const me = state.players.find((player) => player.id === meId);
      if (!me || me.hp === next) return;
      set({ state: { ...state, players: state.players.map((player) => (player.id === meId ? { ...player, hp: next } : player)) } });
    },

    markOnlineOver: (winners) => {
      const { state, online } = get();
      if (!state || !online) return;
      if (state.phase === "over" && get().onlineWinners !== null) {
        // 结算那一拍已经判定结束了；这里只把 GAME_OVER / 房间快照的胜者补上（同一份名单，顺序也一样）
        set({ onlineWinners: winners });
        return;
      }
      set({ state: { ...state, phase: "over" }, onlineWinners: winners, shopOpen: false, drag: null });
    },

    fallbackToLocal: () => {
      const { state } = get();
      if (!state) {
        set({ online: null, onlineSettlement: null, onlineWinners: null, onlineLocalEvents: false });
        return;
      }
      /**
       * 对对碰：联机中途断了**不往单机经典那一套里凑**（fillLocalOpponents 会按经典交片 / 点赞 / 投票
       * 补 AI，而对对碰的对手是真人的服务端 entries；补出来的第二份作品只会让界面出现两份"我"）。
       * 这里只摘掉联机那一层：这一局留在屏幕上的段与手牌不动，原因由 roundsReasons 说。
       * 下一段由服务端翻页那条路继续（轮询恢复后 beginOnlineDuelRound 会追上）。
       */
      if (isDuel(state)) {
        set({ online: null, onlineSettlement: null, onlineWinners: null, onlineLocalEvents: false, drag: null });
        return;
      }
      const filled = fillLocalOpponents(state, aiIdsOf(state), aiPromptPool(), rng);
      if (!filled.ok) {
        // 补不齐也要退：把原因留着、状态原样切回单机（别再停在一个走不下去的联机阶段上）
        fail(filled);
        set({ online: null, onlineSettlement: null, onlineWinners: null, onlineLocalEvents: false, drag: null });
        return;
      }
      set({
        state: filled.state,
        online: null,
        onlineSettlement: null,
        onlineWinners: null,
        onlineLocalEvents: false,
        drag: null,
        // 单机事件 / 商店的提示照旧；这里只把"联机"这一层摘掉，不重置这一局的任何进度
        rejection: null,
      });
    },

    markOnlineSubmitted: () => set({ notice: { kind: "online-submitted", at: Date.now() } }),

    pickStyle: (styleCardId) => {
      const { state, meId } = get();
      if (!state) return;
      // 对对碰没有风格选择（整局 styleCardId 恒 null，出片走默认风格）
      if (isDuel(state)) return;
      const picked = pickStyleCard(state, meId, styleCardId);
      if (!picked.ok) {
        fail(picked);
        return;
      }
      // 先把"我选好了"写回去：后面替 AI 开第一回合的那几步万一失败，玩家这一下不该白点（界面会显示原因）。
      set({ state: picked.state, rejection: null });
      get().finishStyle();
    },

    finishStyle: () => {
      const { state, online } = get();
      if (!state) return;
      if (state.phase !== "style" && state.phase !== "ready") return; // 不在选风格阶段：按钮不该出现
      const advanced = beginFirstRound(state, online !== null);
      if (!advanced.ok) {
        fail(advanced);
        return;
      }
      // ★★ 2026-11-28（主人点名）：**第 1 个出片回合不自动开商店**。选完风格回桌面 / 进事件屏，
      //   玩家手上没有卡，点「商店」才开（相机那时候才移到铸卡师正前方）。判据只有 matchFlow.shopAutoOpen：
      //   phaseIndex === 0 → false；第 2 个出片回合起 nextRound 照旧自动开。
      // ★ 单机第 1 回合是事件回合：这里落点是事件屏（shopOpen 恒 false），事件收完才回桌面。
      const eventRoundCount = online ? 0 : EVENT_ROUNDS.length;
      done({
        state: advanced.state,
        shopOpen: isEventRound(advanced.state.round) && !online ? false : shopAutoOpen(phaseIndexOf(advanced.state.round, eventRoundCount)),
      });
    },

    toggleShop: (open) => {
      const { match, state } = get();
      if (!state) return;
      // 对对碰没有商店（流程机也不会有 shop 这一格，见 matchFlow.reconcileMatchFlow）
      if (isDuel(state)) return;
      // 目标态：显式传了就按它；没传就按**流程机**的当前阶段取反（不读另一个布尔，两个来源迟早漂）
      const desired = open ?? match.stage !== "shop";
      // ★ 幂等：同一目标态重复调用（连点 / StrictMode 双跑）什么都不写 —— setShopOpen 原样返回同一个对象
      const next = setShopOpen(match, desired);
      if (next === match) return;
      set({ match: next, shopOpen: next.stage === "shop" });
    },

    beginGenerating: () => {
      const next = startGenerating(get().match);
      if (next === get().match) return;
      set({ match: next });
    },

    endGenerating: () => {
      const next = finishGenerating(get().match);
      if (next === get().match) return;
      set({ match: next });
    },

    buy: (slot) => {
      const { state, meId } = get();
      if (!state) return;
      if (isDuel(state)) return; // 对对碰没有商店
      const bought = buyShopCard(state, meId, slot);
      if (!bought.ok) {
        fail(bought);
        return;
      }
      done({ state: bought.state, notice: { kind: "bought", at: Date.now() } });
    },

    refresh: () => {
      const { state, meId } = get();
      if (!state) return;
      if (isDuel(state)) return; // 对对碰没有商店
      // 有免费刷新券时 rules 自己先用券（界面只在提示里显示券数，不判）
      const refreshed = refreshShop(state, meId, rng);
      if (!refreshed.ok) {
        fail(refreshed);
        return;
      }
      done({ state: refreshed.state, notice: { kind: "refreshed", at: Date.now() } });
    },

    toggleLock: () => {
      const { state, meId } = get();
      if (!state) return;
      if (isDuel(state)) return; // 对对碰没有商店
      const toggled = toggleShopLock(state, meId);
      if (!toggled.ok) {
        fail(toggled);
        return;
      }
      const locked = toggled.state.shops[meId]?.locked ?? false;
      done({ state: toggled.state, notice: { kind: locked ? "locked" : "unlocked", at: Date.now() } });
    },

    sell: (cardId) => {
      const { state, meId } = get();
      if (!state) return;
      if (isDuel(state)) return; // 对对碰没有金币：卖卡换不了任何东西
      const card = state.players.find((p) => p.id === meId)?.bag.find((c) => c.id === cardId);
      if (!card) {
        // 走到这里说明界面画了一张背包里已经没有的卡（卖掉 / 摆到桌上之后没重渲）：说清楚，别当没点。
        fail({ ok: false, reason: "card-not-in-bag" });
        return;
      }
      const sold = sellCard(state, meId, cardId);
      if (!sold.ok) {
        fail(sold);
        return;
      }
      done({
        state: sold.state,
        notice: { kind: "sold", at: Date.now(), gold: cardSellValue(card) },
      });
    },

    // ─────────────────────── 摆卡与装备（G4 第 3 步） ───────────────────────
    // ★ 这些动作全是"递给 rules → 写回 → 失败原因原样留着"，一条规则都不在这里。

    beginDrag: (drag) => set({ drag, rejection: null }),

    hoverSlot: (slot) => {
      const { drag } = get();
      // 没在拖的时候不改 hover：3D 那一层每帧都会按悬停值高亮，一个残留的 hover 会一直亮着
      if (!drag) return;
      if (sameSlot(drag.hover, slot)) return;
      set({ drag: { ...drag, hover: slot } });
    },

    endDrag: () => {
      const { drag, meId, state } = get();
      set({ drag: null });
      if (!drag || !state) return;
      const hover = drag.hover;
      if (drag.kind === "place") {
        if (!drag.cardId) return;
        // 悬在某一格上就落那一格；否则（拖到桌面空处）让 rules 自己找这一类的第一个空位
        get().placeCard(drag.cardId, hover);
        return;
      }
      if (drag.kind === "return") {
        // 落到另一格 = 换位；落到桌面空处 = 回背包（施工单：已占的位可以拖回背包）
        if (hover && drag.cardId) {
          const target = cardAt(hover);
          if (!target || target.id !== drag.cardId) {
            get().placeCard(drag.cardId, hover);
            return;
          }
        }
        const from = state.players.find((p) => p.id === meId)?.table;
        if (!from || !drag.cardId) return;
        const slot = findSlotOfCard(from.roles, from.scene, drag.cardId);
        if (slot) get().returnCard(slot);
        return;
      }
      // equip / remove：落点必须是角色卡（悬在空的角色位上 = 没对准人，说清楚）
      if (!hover || hover.kind !== "role") {
        fail({ ok: false, reason: "not-a-role" });
        return;
      }
      const roleId = cardAt(hover)?.id ?? null;
      if (!roleId) {
        fail({ ok: false, reason: "table-slot-empty", cardType: "role" });
        return;
      }
      if (drag.kind === "remove") {
        get().unequipFrom(roleId);
        return;
      }
      if (drag.cardId) get().equipOn(roleId, drag.cardId);
    },

    placeCard: (cardId, slot = null) => {
      const { state, meId } = get();
      if (!state) return;
      // 对对碰：被替换下来的卡进废纸篓（duel/duelGame.duelPlaceCard，判据仍走 rules）
      const placed = isDuel(state) ? duelPlaceCard(state, meId, cardId, slot) : placeOnTable(state, meId, cardId, slot);
      if (!placed.ok) {
        fail(placed);
        return;
      }
      done({ state: placed.state, notice: { kind: "placed", at: Date.now() } });
    },

    returnCard: (slot) => {
      const { state, meId } = get();
      if (!state) return;
      // 对对碰：从桌面下架的卡**进废纸篓**（不回手牌、不回卡组 —— 主人 2026-11-29 的规则）
      if (isDuel(state)) {
        const discarded = duelReturnCard(state, meId, slot);
        if (!discarded.ok) {
          fail(discarded);
          return;
        }
        done({ state: discarded.state, notice: { kind: "discarded", at: Date.now() } });
        return;
      }
      const returned = returnToBag(state, meId, slot);
      if (!returned.ok) {
        fail(returned);
        return;
      }
      done({ state: returned.state, notice: { kind: "returned", at: Date.now() } });
    },

    equipOn: (roleCardId, itemCardId) => {
      const { state, meId } = get();
      if (!state) return;
      const equipped = isDuel(state) ? duelEquipItem(state, meId, roleCardId, itemCardId) : equipItem(state, meId, roleCardId, itemCardId);
      if (!equipped.ok) {
        fail(equipped);
        return;
      }
      done({ state: equipped.state, notice: { kind: "equipped", at: Date.now() } });
    },

    unequipFrom: (roleCardId) => {
      const { state, meId } = get();
      if (!state) return;
      // 对对碰：卸下来的道具进废纸篓（不回手牌）
      if (isDuel(state)) {
        const discarded = duelUnequipAll(state, meId, roleCardId);
        if (!discarded.ok) {
          fail(discarded);
          return;
        }
        done({ state: discarded.state, notice: { kind: "discarded", at: Date.now() } });
        return;
      }
      const unequipped = unequipAll(state, meId, roleCardId);
      if (!unequipped.ok) {
        fail(unequipped);
        return;
      }
      done({ state: unequipped.state, notice: { kind: "unequipped", at: Date.now() } });
    },

    setCreatePrompt: (text) => set({ createPrompt: text }),

    setPreviewOpen: (open) => set({ previewOpen: open }),

    clearRejection: () => {
      set({ rejection: null });
    },

    // ─────────────────────────── G3 回合循环 ───────────────────────────
    // 每一步都是"递给 phases / rules → 写回 → 失败原因原样留着"，没有一条规则住在这里。

    enterCreate: () => {
      const { state } = get();
      if (!state) return;
      // 对对碰段首就是创作（没有商店那一步）：AI 的摆卡 / 交片在段首（nextDuelSegment）已经办好
      if (isDuel(state)) return;
      // AI 的片子在这一拍就交好（先摆好它自己的桌面，再用它的卡 + 一句随机提示词）
      const created = toCreation(state, aiIdsOf(state), aiPromptPool(), rng);
      if (!created.ok) {
        fail(created);
        return;
      }
      done({ state: created.state, shopOpen: false, drag: null });
    },

    saveEntry: (patch) => {
      const { state, meId, createPrompt } = get();
      if (!state) return;
      const saved = submitRoundEntry(state, meId, {
        prompt: createPrompt,
        videoUrl: patch?.videoUrl,
        posterUrl: patch?.posterUrl,
        seconds: patch?.seconds,
      });
      if (!saved.ok) {
        fail(saved);
        return;
      }
      done({
        state: saved.state,
        // 交片 → 流程机进 waiting（等其他人 / 等开投票）；显式给，因为 rules.phase 仍是 create
        match: markSubmitted(get().match),
        notice: { kind: patch?.videoUrl ? "generated" : "entry-saved", at: Date.now() },
      });
    },

    enterScreening: () => {
      const { state } = get();
      if (!state) return;
      const screened = toScreening(state, aiIdsOf(state), rng);
      if (!screened.ok) {
        fail(screened);
        return;
      }
      done({ state: screened.state });
    },

    like: (entryId) => {
      const { state, meId } = get();
      if (!state) return;
      const liked = likeEntry(state, meId, entryId);
      if (!liked.ok) {
        fail(liked);
        return;
      }
      done({ state: liked.state, notice: { kind: "liked", at: Date.now() } });
    },

    enterVoting: () => {
      const { state } = get();
      if (!state) return;
      const voting = toVoting(state, aiIdsOf(state), rng);
      if (!voting.ok) {
        fail(voting);
        return;
      }
      done({ state: voting.state });
    },

    vote: (entryId) => {
      const { state, meId } = get();
      if (!state) return;
      const voted = voteEntry(state, meId, entryId);
      if (!voted.ok) {
        fail(voted);
        return;
      }
      done({ state: voted.state, notice: { kind: "voted", at: Date.now() } });
    },

    abstain: () => {
      const { state, meId } = get();
      if (!state) return;
      const abstained = abstainVote(state, meId);
      if (!abstained.ok) {
        fail(abstained);
        return;
      }
      done({ state: abstained.state, notice: { kind: "abstained", at: Date.now() } });
    },

    settle: () => {
      const { state, meId } = get();
      if (!state) return;
      /**
       * 对对碰（阶段 3B）：结算走 `duel/settleDuelSegment` —— 两个榜 / 段分公式与经典同一份
       * （rules.tallyRound + scoring.phaseScoreOf），但**不扣血、不淘汰**，第 6 段之后直接 over。
       * ★ 不落本机战绩（那是经典的回放形状：扣血 / 淘汰 / 8 回合），也不发利息（没有金币）。
       */
      if (isDuel(state)) {
        const settled = settleDuelSegment(state);
        if (!settled.ok) {
          fail(settled);
          return;
        }
        done({
          state: settled.state,
          report: null,
          shopOpen: false,
          leaderboardOpen: leaderboardPhasesOf(settled.state.phaseScores) !== null,
        });
        return;
      }
      const settled = settleRoundFromVotes(state, rng);
      if (!settled.ok) {
        fail(settled);
        return;
      }
      let next = settled.state;
      const report: RoundReport = { summary: settled.summary, tally: settled.tally };
      // 本机战绩：这一期先收进来（entries 下一回合就清了，这里是唯一还能拿到"我这一期片子"的一拍）
      noteLocalRound(settled.state, settled.summary, settled.tally);
      // ★★ 2026-11-28（事件回合）：结算这一拍**不再抽事件** —— 事件是第 1、2 回合整回合的事，
      //   出片回合的结算是"扣血 + 排行榜"的收尾。原来这里先让 AI 选事件、再把事件屏压在排行榜
      //   下面，那一套顺序逻辑已随事件回合删掉（一个回合只有一件事）。
      const me = next.players.find((player) => player.id === meId);
      let eliminatedAtRound = get().eliminatedAtRound;
      // ★ 淘汰发生在**这一期**：先记下回合数再跑后台回合 —— playOutAiOnly 会把 round 推到最后一回合，
      //   晚一步记就会把"你在第 N 回合被淘汰"说成错的回合（实机验过：第 6 回合出局被念成第 8 回合）。
      if (me?.eliminated) eliminatedAtRound = eliminatedAtRound ?? next.round;
      // ★ 真人被淘汰：这一局对他已经结束，但胜者要等"剩 ≤2 人 / 打满 8 回合"才出 ——
      //   所以让剩下的回合在后台按 AI 自动跑完（phases.playOutAiOnly），玩家直接看到最终胜者。
      if (me?.eliminated && next.phase !== "over") {
        // 淘汰之后 AI 跑完的那几期也收进本机战绩（否则回放条只到出局那一回合，"共 N 回合"与结束屏对不上）
        const played = playOutAiOnly(next, aiIdsOf(next), aiPromptPool(), rng, (one) =>
          noteLocalRound(one.state, one.summary, one.tally),
        );
        if (!played.ok) {
          fail(played);
          return;
        }
        next = played.state;
      }
      // 这一局打完了：把每回合的战绩落盘（结束屏与大厅的「最近一局回放」都读这一份）
      if (next.phase === "over") saveLocalHistory(next);
      // 计分链（2026-11-28 主人规格）：出片回合结算完就把实时排行榜小窗立起来（全员表态这一拍已经过了）。
      // ★ 判据与联机同一个（phaseLedger.leaderboardPhasesOf）：settleRoundFromVotes 刚追加了一段账本，
      //   所以这里一定非空 —— 写成一格常量就与联机那条路各判各的（以后谁改闸门都会漏一边）。
      // ★ 事件回合从不走这一拍（它们不结算、不计段分、不弹排行榜），所以这里不需要再判回合类型。
      done({
        state: next,
        report,
        eliminatedAtRound,
        shopOpen: false,
        leaderboardOpen: leaderboardPhasesOf(next.phaseScores) !== null,
      });
    },

    finishScoring: () => {
      const { state } = get();
      if (!state) return;
      // 还在展映（= 投票/点赞页前半段）：先走一次 enterVoting 把 AI 的票投完。
      // ★ 人自己的票在页面上随时都投（投票阶段一进来就能投），这里不替他投。
      if (state.phase === "screening") {
        const voting = toVoting(state, aiIdsOf(state), rng);
        if (!voting.ok) {
          fail(voting);
          return;
        }
        done({ state: voting.state });
      }
      get().settle();
    },

    dismissLeaderboard: () => {
      const { state, online } = get();
      if (!state) return;
      set({ leaderboardOpen: false, drag: null });
      // 对对碰：关掉排行榜 = 下一段（清台进废纸篓 + 重抽手牌 + AI 摆卡）；第 6 段后只关小窗。
      // ★ 联机时**不在这里翻段**：段是服务端 `rounds/next` 翻的，本机自己 +1 会跑到服务端前面
      //   （下一次轮询又把本机按服务端的段号拽回来，表现为「手牌闪一下又没了」）—— 与经典同一条纪律。
      if (isDuel(state)) {
        if (!online && state.phase === "round-end") get().nextDuelSegment();
        return;
      }
      // 出片回合结算那一屏：关闭小窗 = 回桌面进下一回合（利息在 nextRound 那一拍发并留提示）。
      // ★ 主人规格明写"关闭回桌面"：nextRound 会按 shopAutoOpen 把商店打开（第 2 个出片回合起），
      //   这里再收起一次，落点就是**桌子**（利息提示看得见，想买卡点商店键）。
      // ★ 联机**绝不能**在这儿调本机 nextRound：回合是服务端翻的，本机自己 +1 会跑到服务端前面
      //   （下一次轮询又把本机按服务端的回合拽回来，表现为"商店闪一下又没了"）。联机只关小窗，
      //   下面的联机结算屏 / 阶段条照旧等房主推进（与 view.leaderboardViewOf.nextRoundOnClose 同一份判据）。
      // ★ 事件回合不会弹这个小窗（它们不结算、不计段分），所以这里只剩出片回合的 round-end / over 两格。
      if (!online && state.phase === "round-end") {
        get().nextRound();
        if (get().match.stage === "shop") get().toggleShop(false);
      }
      // ★ over：只关小窗 —— 下面就是结束屏，阶段不再前进。
    },

    chooseEvent: (optionId) => {
      const { state, meId } = get();
      if (!state) return;
      if (isDuel(state)) return; // 对对碰没有事件回合
      // gate 与 view.eventViewOf（摆哪些选项）/ genTier.genTierIdOf（发哪一档）同一个：
      // 免费账号的 L2 / L3 升级项既摆不出来、也扣不动钱（见 rules.ModelGate）
      const chosen = applyEventChoice(state, meId, optionId, rng, modelUpgradeGate());
      if (!chosen.ok) {
        fail(chosen);
        return;
      }
      // ★ 选完**不换屏**（rules.applyEventChoice 也只在 eventPicks 里记一笔）：单机 AI 已在开回合那一拍
      //   选好，我这一下选完 = 全员选完，事件屏随即摆出「回桌面」那颗键（store.closeEvent）。
      done({
        state: chosen.state,
        notice: { kind: "event-picked", at: Date.now() },
      });
    },

    skipEvent: () => {
      const { state, meId } = get();
      if (!state) return;
      if (isDuel(state)) return; // 对对碰没有事件回合
      const skipped = skipEventChoice(state, meId);
      if (!skipped.ok) {
        fail(skipped);
        return;
      }
      done({
        state: skipped.state,
        notice: { kind: "event-picked", at: Date.now() },
      });
    },

    closeEvent: () => {
      const { state } = get();
      if (!state) return;
      if (isDuel(state)) return; // 对对碰没有事件回合
      const closed = closeEventRound(state);
      if (!closed.ok) {
        fail(closed);
        return;
      }
      // 回桌面 = 事件屏收起 + 商店不开（事件回合不是买东西的回合）；下一回合由 PhaseBar 那颗键进。
      done({ state: closed.state, shopOpen: false, drag: null, notice: null });
    },

    nextRound: () => {
      const { state, meId, online } = get();
      if (!state) return;
      // 对对碰没有"下一回合发收入"这一步：推进段只有 nextDuelSegment（清台 + 抽手牌）
      if (isDuel(state)) return;
      // 利息（主人规格：每阶段回到桌面按**当前金币**发；10~19→1 … ≥50→5，上限 5）：
      // 在 openRound 之前读金币 —— 利息按发钱前算（rules.incomeFor 一条式子，界面只说这一句）。
      const goldBefore = state.players.find((player) => player.id === meId)?.gold ?? 0;
      const interest = interestFor(goldBefore);
      // ★ 联机推进回合要跳过单机的事件回合（服务端没有事件回合，见 rules.beginRound 的 skipEventRounds）。
      const opened = openRound(state, aiIdsOf(state), rng, { skipEventRounds: online !== null });
      if (!opened.ok) {
        fail(opened);
        return;
      }
      const meAfter = opened.state.players.find((player) => player.id === meId);
      const income = meAfter ? incomeFor(state.players.find((player) => player.id === meId) ?? meAfter) : null;
      // 新的回合：第 2 个出片回合起按状态机的 shopAutoOpen 自动开商店（第 1 个出片回合那条判据是 false）；
      // 事件回合根本没有商店（stage 是 event），shopOpen 一律 false。
      // ★ 利息提示只在真的发到钱（amount > 0）时留；没有利息不摆一条"利息 +0"。
      const eventRoundCount = online ? 0 : EVENT_ROUNDS.length;
      done({
        state: opened.state,
        shopOpen: isEventRound(opened.state.round) && !online ? false : shopAutoOpen(phaseIndexOf(opened.state.round, eventRoundCount)),
        leaderboardOpen: false,
        notice:
          interest > 0
            ? {
                kind: "interest",
                at: Date.now(),
                interest: {
                  amount: interest,
                  goldBefore,
                  goldAfter: meAfter?.gold ?? goldBefore + (income?.total ?? interest),
                  total: income?.total ?? interest,
                },
              }
            : null,
      });
    },

    restart: () => {
      // 联机局不在这里重开：服务端那间房还挂着，重开本机局会把对局和房间拆成两份（界面在联机局结束
      // 时走的是「返回大厅」，由 ui/PhaseBar 决定；这里留一道防线，真被调到时什么也不做）。
      if (get().online) return;
      // 对对碰：同一套卡组、同一张桌再来一局（新种子 → 新的一手牌）
      const duel = get().duelSetup;
      if (duel) {
        get().startDuelGame(duel);
        return;
      }
      // 同一张桌（人数沿用）：8 人局点「再来一局」还是 8 人，不掉回默认 4 人
      get().startGame(undefined, { playerCount: get().playerCount });
    },
  };
});

/** 一张卡在桌面上的位置（拖回背包时认它；不在桌上回 null）。 */
function findSlotOfCard(
  roles: (GameCard | null)[],
  scene: GameCard | null,
  cardId: string,
): TableSlot | null {
  const index = roles.findIndex((card) => card?.id === cardId);
  if (index >= 0) return { kind: "role", index };
  if (scene?.id === cardId) return { kind: "scene" };
  return null;
}

// 给界面读的派生：胜者（结算屏 / 结束屏"谁赢了"只有 rules 一份实现，界面不自己比血量）
export function winnersOfState(state: GameState | null): string[] {
  return state ? winnersOf(state) : [];
}

// 调试挂钩（与 __cut / __studio / __flow 同款）：自动化脚本要直接驱动对局，不必去点 2D 面板。
// ★ 2026-11-28：验收机（模拟器 / 真机）装的是 `vite build` 出来的生产包，`import.meta.env.DEV` 为假 ——
//   而本轮验收要读三机位 pos/look、要驱动"选风格 → 开商店 → 点 NPC 拉近"。所以与 `__gsAccept`
//   同一条约定：写了 localStorage `gsAcceptDebug=1` 的包也挂这一份（刷新后生效）。
//   生产里没人写这个键 = 完全不存在；键名与本仓既有验收钩子一致，不新增一套开关。
const acceptHooksOn =
  import.meta.env?.DEV === true ||
  (typeof localStorage !== "undefined" && localStorage.getItem("gsAcceptDebug") === "1");
if (acceptHooksOn) {
  (window as unknown as Record<string, unknown>).__game = useGame;
  // 联机结算 / 排行榜真机验收（2026-11-29）：构造一份契约同形的回包喂 applyOnlineSettlement。
  // ★ 与 __game 同一道门：没写 gsAcceptDebug=1 的包（= 所有正式用户）里它从不安装。
  installDevOnlineAccept(useGame);
}
