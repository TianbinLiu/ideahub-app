/**
 * 对局**流程机**（相机与浮层唯一的阶段真相）——2026-11-28 主人这一轮点名的第一件事。
 *
 * 为什么要有它：在这之前"现在该摆哪一屏、相机该在哪"是散在组件里的 —— `GameLayer` 判 `state.phase`、
 * `shopOpen`、`previewOpen`，`GameLayer` 的商店 effect 又单独判一次 `phase === "shop" && shopOpen`，
 * `TableCatcher` 再按 `st.orbit` 判相机归谁。同一个问题（"现在在商店吗"）有三处在答，
 * 任何一处改口径（比如第 1 轮不自动开商店）另外两处就继续按老规矩走，界面上表现为"相机进了商店、
 * 商店栏没开"或"商店栏开了、相机还在俯视"。这一轮把**所有阶段判断**收进这一个文件：
 *
 *   matching → stylePick → event → table → shop → placing → generating → waiting → voting → leaderboard → nextPhase
 *
 * ★ 与 rules 的 `GamePhase` 是两层，不是替换：`GamePhase` 是**规则闸**（卖卡只能在 shop、交片只能在
 *   create……；见 types.GamePhase 的 ★），这一份是**流程/镜头**（哪一屏、相机在哪）。
 *   两层一一对应由 `reconcileMatchFlow` 一处翻译，组件不再自己拼条件。
 *   继承关系：`event` = rules.phase "event"（纯事件回合，第 1/2 回合）；`table` = rules.phase "shop"
 *   且商店栏收起；`placing` = rules.phase "create"；`voting` 含老界面的 screening + voting 两屏；
 *   `leaderboard` 含结算屏 / 结束屏（出片回合的 round-end / over）。
 * ★★ 2026-11-28 第二轮（事件回合）：规则层的 "event" 原来被翻译成 leaderboard（"事件是结算之后弹出的
 *   一屏"）；现在事件**独占一个回合**，所以有了自己的 `event` 格 —— 事件屏不再是排行榜的附属。
 *   事件回合结束后 rules.phase 是 round-end，但它**回桌面**（table）而不是弹出排行榜（见 reconcile）。
 * ★ 零运行时依赖：只 `import type` 规则层的 GamePhase。scripts/check-game-matchflow.mjs 直接 import
 *   这一份跑正反例（与 rules / phases 同一条纪律：检查脚本用的就是线上那一份，不另写一遍）。
 * ★ 界面**不许**再自己写 `phase === "shop" && shopOpen` 这种组合：要阶段就问 `stage`，要开关就问
 *   store.toggleShop / matchFlow.setShopOpen。
 */

/** 一局从匹配到下一阶段的全过程。顺序与主人给的那条链严格一致（事件回合插在选风格之后、桌面之前）。 */
export type MatchStage =
  | "matching"
  | "stylePick"
  | "event"
  | "table"
  | "shop"
  | "placing"
  | "generating"
  | "waiting"
  | "voting"
  | "leaderboard"
  | "nextPhase";

/**
 * 阶段顺序的唯一一份（检查脚本与文档都读它）。
 * ★ 它**不是**"只能沿这个方向走"：商店可以从 table 打开、也可以回到 table；生成失败可以回 placing；
 *   事件回合结束可以从 event 回 table。允许的转移在下面每个函数里逐条写（不写一个万能 transition 表
 *   —— 那样错误转移会被静默吞掉）。
 */
export const MATCH_STAGES: readonly MatchStage[] = [
  "matching",
  "stylePick",
  "event",
  "table",
  "shop",
  "placing",
  "generating",
  "waiting",
  "voting",
  "leaderboard",
  "nextPhase",
];

/**
 * 流程机的全部状态。
 * ★ `phaseIndex` 是**0 起始的第几个出片回合**（第 1 个出片回合 = 0）。单机一局第 1、2 回合是事件回合，
 *   所以第 3 回合 = 第 1 段 = 0、第 4 回合 = 1……（规则层的 `GameState.round` 是 1 起始的**回合号**，
 *   两者差的不再固定是 1 —— 差多少取决于前面有几个事件回合，见 `phaseIndexOf`）。
 *   第 1 个出片回合不开商店这条判据必须拿这个 0 起始值来判（`shopAutoOpen(phaseIndex)`）。
 */
export interface MatchFlowState {
  stage: MatchStage;
  /** 0 起始：第几个出片回合（第 1 个 = 0，第 2 个 = 1……） */
  phaseIndex: number;
}

/** 还没开一局 / 正在匹配：镜头归大厅那一套（scene/matchCam），流程机什么都不管。 */
export const INITIAL_MATCH_FLOW: MatchFlowState = { stage: "matching", phaseIndex: 0 };

/** 对局建起来（匹配完成）：整屏浮层选视频风格（3D 已切到室内，浮层盖在上面）。 */
export function matchFlowAfterStart(): MatchFlowState {
  return { stage: "stylePick", phaseIndex: 0 };
}

/** 对对碰开局（阶段 3B）：**直接落在桌面** —— 没有选风格、没有事件、没有商店。 */
export function matchFlowAfterDuelStart(): MatchFlowState {
  return { stage: "table", phaseIndex: 0 };
}

/**
 * 规则层的回合号（1 起始）→ **出片回合的序号**（0 起始）—— 只数"已经打过的出片回合"，事件回合不算。
 *
 * ★★ 2026-11-28（事件回合）：单机一局 8 回合里有 2 个纯事件回合（rules.EVENT_ROUNDS = 第 1、2 回合），
 *   出片回合是第 3~8 回合。`phaseIndex` 的语义是**第几段**（不是第几回合）：第 3 回合 = 第 1 段 = 0。
 *   拿回合号直接减 1 会让第 4 回合变成 "phaseIndex 3"，`shopAutoOpen(3)` 又是 true —— 看上去没坏，
 *   但第 4 回合本来该是第 2 段，利息 / 商店自动开这些"第几段"的判断会把事件回合也算进去。
 * ★ `eventRoundCount` 由调用方给（单机 = rules.EVENT_ROUNDS.length，联机 = 0）：
 *   联机的回合号就是服务端回合号，没有事件回合，语义退化成"回合号 − 1"（与接这一轮之前一致）。
 * ★ 坏值按第 1 段算，不把 NaN 传给镜头。
 */
export function phaseIndexOf(round: number, eventRoundCount = 0): number {
  if (!Number.isFinite(round)) return 0;
  const events = Number.isFinite(eventRoundCount) ? Math.max(0, Math.floor(eventRoundCount)) : 0;
  return Math.max(0, Math.floor(round) - events - 1);
}

/**
 * 这一回合是不是**事件回合**（按"事件回合排在最前面"的排布数）。
 * ★ 单机传 rules.EVENT_ROUNDS.length = 2；联机传 0（服务端没有事件回合）。
 * ★ 判据放在这一份里是为了让 reconcile 不必值 import rules（流程机保持零运行时依赖、Node 直接 import）。
 */
export function isEventRoundOf(round: number | null | undefined, eventRoundCount: number): boolean {
  if (round === null || round === undefined || !Number.isFinite(round)) return false;
  const events = Number.isFinite(eventRoundCount) ? Math.max(0, Math.floor(eventRoundCount)) : 0;
  return Math.floor(round) >= 1 && Math.floor(round) <= events;
}

/**
 * ★★ 第 1 个出片回合**不**自动开商店（主人点名，2026-11-28；原来判的是"第 1 回合"）。
 *
 * 原来 finishStyle / nextRound 都无条件 `shopOpen: true`，第一轮一进来就是商店栏 + 相机贴着铸卡师 ——
 * 而这一轮要的是"先看桌子、选完风格回桌面，玩家手上没有卡，自己点商店才开"。
 * 判据只在**这一个函数**里：`phaseIndex === 0` = 第 1 个出片回合 = 不开；第 2 个出片回合起照旧自动开
 * （回合间要发利息、要买卡，跳过商店等于让玩家多按一次键）。
 * ★ 事件回合（第 1、2 回合）根本进不到商店，调用方传的 phaseIndex 对它们恒为 0，也就不会误开。
 */
export function shopAutoOpen(phaseIndex: number): boolean {
  return phaseIndex > 0;
}

/** 商店按钮能按的两个阶段（桌面 / 商店本身）。生成中、投票页、排行榜里都没有商店可开。 */
export function canToggleShop(stage: MatchStage): boolean {
  return stage === "table" || stage === "shop";
}

/**
 * 商店开关（**幂等**）：目标态与当前一致就原样返回同一个对象。
 * ★ 为什么"同一个对象"也要保证：store 的 set 里 `match` 引用变了就会触发订阅重渲；
 *   而这一下通常来自 StrictMode 的双跑 / 连点商店键 —— 引用不变 = 不抖。
 * ★ 不在可开商店的阶段（placing / generating / waiting / voting / leaderboard）**什么都不做**，
 *   绝不"顺手把 stage 改成 shop"：那会把创建页顶掉、把生成中的相机抢走。
 */
export function setShopOpen(flow: MatchFlowState, open: boolean): MatchFlowState {
  if (!canToggleShop(flow.stage)) return flow;
  const stage: MatchStage = open ? "shop" : "table";
  return flow.stage === stage ? flow : { ...flow, stage };
}

/** 开始出片（画首帧不算；真的点了生成/出片那一发才进来）。只能在桌面 / 摆卡两格进。 */
export function startGenerating(flow: MatchFlowState): MatchFlowState {
  if (flow.stage !== "placing" && flow.stage !== "table") return flow;
  return { ...flow, stage: "generating" };
}

/** 出片结束（成功 / 失败都回摆卡页：失败要能改提示词重试）。 */
export function finishGenerating(flow: MatchFlowState): MatchFlowState {
  return flow.stage === "generating" ? { ...flow, stage: "placing" } : flow;
}

/** 交片了：这一期在等其他人（联机的"等其他人"、单机交给 AI 也是同一格）。 */
export function markSubmitted(flow: MatchFlowState): MatchFlowState {
  if (flow.stage === "waiting") return flow;
  if (flow.stage !== "placing" && flow.stage !== "generating" && flow.stage !== "table") return flow;
  return { ...flow, stage: "waiting" };
}

/** 重交 / 改片：从"等其他人"回到摆卡页（rules 允许改提示词重交）。 */
export function backToPlacing(flow: MatchFlowState): MatchFlowState {
  return flow.stage === "waiting" ? { ...flow, stage: "placing" } : flow;
}

/**
 * 全员就绪 → 视频投票页（专用全屏页，轮流播放每人的段）。
 * ★ 投票页本身是下一轮的事；这一轮只保证流程机能**进得去、出得来**（占位）。
 */
export function enterVoting(flow: MatchFlowState): MatchFlowState {
  if (flow.stage === "voting") return flow;
  // 只从"等其他人 / 桌面 / 摆卡"进；从 stylePick 直接进投票是坏状态，按不动处理。
  if (flow.stage !== "waiting" && flow.stage !== "placing" && flow.stage !== "table") return flow;
  return { ...flow, stage: "voting" };
}

/**
 * 事件回合开始（规则层 beginRound 抽到事件 / 联机退回本机事件）→ event 格。
 * ★ 能进的两格：`stylePick`（第 1 回合就是事件回合）与 `table` / `nextPhase`（下一回合是事件回合）。
 *   其他阶段（出片、投票、结算）进来是坏状态，按不动处理 —— 事件屏不许从出片中途弹出来。
 * ★ 与 reconcile 是两条路：正常推进由 reconcile 从 rules.phase 翻译过来（唯一同步点）；
 *   这个函数给显式转移 / 检查脚本用，语义与 reconcile 的 `event` 分支逐条一致（进出同一格）。
 */
export function enterEvent(flow: MatchFlowState): MatchFlowState {
  if (flow.stage === "event") return flow;
  if (flow.stage !== "stylePick" && flow.stage !== "table" && flow.stage !== "nextPhase") return flow;
  return { ...flow, stage: "event" };
}

/**
 * 事件回合结束 → **回桌面**（不是排行榜：事件回合没有段分、不弹排行榜）。
 * ★ 这是主人那条流程里的"关闭事件屏 → 回桌面"；之后由 PhaseBar 的「下一回合」进下一格。
 */
export function closeEvent(flow: MatchFlowState): MatchFlowState {
  return flow.stage === "event" ? { ...flow, stage: "table" } : flow;
}

/** 投票页全部投完 → 当前分数排行榜小窗（下一轮做；先占位）。 */
export function openLeaderboard(flow: MatchFlowState): MatchFlowState {
  if (flow.stage === "leaderboard") return flow;
  if (flow.stage !== "voting" && flow.stage !== "waiting") return flow;
  return { ...flow, stage: "leaderboard" };
}

/** 关掉排行榜 → nextPhase（发利息、进下一期之前的过渡格）。 */
export function closeLeaderboard(flow: MatchFlowState): MatchFlowState {
  return flow.stage === "leaderboard" ? { ...flow, stage: "nextPhase" } : flow;
}

/**
 * nextPhase → 下一期的桌面 / 商店（事件回合由 reconcile 从 rules.phase 翻到 event 格）。
 * ★ 第 2 个出片回合起自动开商店（`shopAutoOpen(1) === true`）；第 1 个出片回合理论上走不到 nextPhase，
 *   但真走到也只会回到桌面（不开商店）—— 判据与 finishStyle 同一条，不另写。
 */
export function advancePhase(flow: MatchFlowState, nextPhaseIndex: number): MatchFlowState {
  if (flow.stage !== "nextPhase") return flow;
  const phaseIndex = Number.isFinite(nextPhaseIndex) ? Math.max(0, Math.floor(nextPhaseIndex)) : flow.phaseIndex;
  return { stage: shopAutoOpen(phaseIndex) ? "shop" : "table", phaseIndex };
}

/**
 * 规则阶段 → 流程阶段（store 的**唯一同步点**，每个动作写回 state 之后自动跑一次）。
 *
 * ★ 为什么要"从规则阶段反推"而不是让每个 action 各写一次 match：这一层有 20 多个动作，
 *   漏一个的后果是那一屏/那台相机停在上一格。反推只有这一份翻译表，漏不了。
 * ★ `generating` / `waiting` 在 rules.phase 里**看不出来**（都属于 create），所以这两格在 create 时
 *   原样保留；一旦离开 create（进 screening / 下一期商店），它们被下面这张表覆盖掉 —— 不会残留。
 * ★ `style` 与 `ready` 都算 stylePick：ready 是"我选完了、AI 还没选完"，那一屏仍旧是风格卡
 *   （StylePick 自己有"接着开局"的兜底），切换到一个空白对局桌面反而像是卡住了。
 * ★★ 2026-11-28（事件回合）：`event` 翻成自己的 `event` 格（不再是 leaderboard）。事件回合结束那一拍
 *   rules.phase 是 round-end，但**要回桌面**（主人流程：关闭事件屏 → 回桌面 → 下一回合）——
 *   判据是"这一回合是不是事件回合"（`round` + `eventRoundCount` 两格，见 phaseIndexOf 的 ★）。
 *   出片回合的 round-end / over 仍翻 leaderboard（结算屏 / 结束屏）。
 */
export function reconcileMatchFlow(
  flow: MatchFlowState,
  input: {
    phase: import("./types").GamePhase | null;
    shopOpen: boolean;
    /** 规则层的回合号（1 起始）；不传 = 不判事件回合（老调用方，round-end 仍落排行榜）。 */
    round?: number | null;
    /** 事件回合有几个（单机 = rules.EVENT_ROUNDS.length，联机 = 0）。 */
    eventRoundCount?: number;
    /** 玩法（阶段 3B）：duel 时下面那张表换成"跳过 shop / stylePick / event"那一份。 */
    mode?: import("./types").GameMode;
  },
): MatchFlowState {
  const { phase, shopOpen } = input;
  const round = input.round ?? null;
  const eventRoundCount = input.eventRoundCount ?? 0;
  if (phase === null) return INITIAL_MATCH_FLOW;

  /**
   * ★★ 对对碰（阶段 3B）：阶段表是
   *   table → generating → waiting → voting → leaderboard（→ 下一段回 table）
   *   规则层的 style / ready / event / shop 在对对碰里**根本不存在**（建局不经过 rules.beginRound，
   *   没有金币 / 商店 / 事件 / 风格），真落到这几格也一律回桌面 —— 一整屏商店或事件屏在这套玩法里
   *   没有一个可用的动作，摆出来只会让人以为点错了。
   * ★ create 保留 generating / waiting 两格（同经典：那两格不在规则阶段里）。
   * ★ 投票页仍然复用 classic 的 screening / voting 两格（点赞在展映页、投票在投票页，界面同一屏）。
   */
  if (input.mode === "duel") {
    let duelStage: MatchStage;
    switch (phase) {
      case "create":
        duelStage = flow.stage === "generating" || flow.stage === "waiting" ? flow.stage : "table";
        break;
      case "screening":
      case "voting":
        duelStage = "voting";
        break;
      case "round-end":
      case "over":
        duelStage = "leaderboard";
        break;
      default:
        // style / ready / shop / event：对对碰没有这几格（见上面 ★★）
        duelStage = "table";
        break;
    }
    if (flow.stage === duelStage) return flow;
    return { ...flow, stage: duelStage };
  }

  let stage: MatchStage;
  switch (phase) {
    case "style":
    case "ready":
      stage = "stylePick";
      break;
    case "event":
      // 纯事件回合：整屏（事件屏）盖住桌面，相机停在桌面机位。
      stage = "event";
      break;
    case "shop":
      // 商店栏开着 = shop；收起 = 桌面（第 1 个出片回合不自动开商店就落在这里：phase 是 shop、shopOpen 是 false）
      stage = shopOpen ? "shop" : "table";
      break;
    case "create":
      // 出片 / 等其他人这两格不在规则阶段里，保留现场（见函数头 ★）
      stage = flow.stage === "generating" || flow.stage === "waiting" ? flow.stage : "placing";
      break;
    case "screening":
    case "voting":
      stage = "voting";
      break;
    case "round-end":
      // ★ 事件回合收尾 → 回桌面；出片回合收尾 → 结算屏 / 实时排行榜。
      stage = isEventRoundOf(round, eventRoundCount) ? "table" : "leaderboard";
      break;
    case "over":
      stage = "leaderboard";
      break;
  }
  if (flow.stage === stage) return flow;
  return { ...flow, stage };
}

/**
 * 流程阶段 → 对局相机（三机位里的哪一台）。
 * ★ `off` = 镜头不归这一套（大厅 / 匹配页 / 工坊日常），交给 scene/matchCam 与 studioStore 原有那一套。
 *   `shop` 是唯一允许自由环视的一格（见 scene/gameCam.ts 的 freeLookEnabled）。
 * ★ 投票页 / 排行榜是下一轮的全屏页：这一轮相机仍停在桌面机位（全屏页会盖住它），
 *   等那两屏做出来时把这里改成 `off` 即可 —— 判据只在这一处。
 */
export function cameraModeOf(stage: MatchStage): "off" | "tableTop" | "npcFront" {
  if (stage === "matching") return "off";
  if (stage === "shop") return "npcFront";
  return "tableTop";
}

/** 自由环视只在这一格允许（离开商店立即禁用 —— 主人点名的那条）。 */
export function freeLookOf(stage: MatchStage): boolean {
  return stage === "shop";
}
