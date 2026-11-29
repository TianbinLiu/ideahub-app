/**
 * 联机结算下发的**段分账本**（`settlement.phaseScores`）→ 本机账本的唯一翻译与闸门（2026-11-28）。
 *
 * ★★ 这一层只做三件事，一个数都不算：
 *   · `parsePhaseScores`：服务端 wire 形状 → `PhaseScore[]`（形状与 App 逐字同形，见服务端
 *     `config/gameScoring.js` 的文件头）；**认不出 / 没有 / 空数组一律回 null**（= 没有可用账本）；
 *   · `applySettlementLedger`：收到结算时**全量替换**本机账本（不是追加 —— 服务端给的是"到这一回合为止"
 *     的整本账，追加一次就翻倍一次）；同一份重复收到时返回原引用（`changed=false`，幂等）；
 *   · `leaderboardPhasesOf`：实时排行榜小窗「这一拍弹不弹」的**唯一判据**（单机 / 联机 / 历史结算都问它）。
 *
 * ★ 为什么单开一个零依赖模块：解析与闸门要有构建期正反例（`scripts/check-game-scoring.mjs` 直接
 *   import 这一份跑），而 `api/game/rounds.ts`（HTTP 解析）与 `store.ts`（落账）是两个消费方 ——
 *   各写一遍"缺字段怎么办 / 重复回合怎么办"就是两把尺，症状是联机榜与单机账本各说各话、零报错。
 *
 * ★ 兼容（老服务端 / 老房间）：服务端 PR #164 之前没有 `phaseScores`（也没有 `ranking[].roles/items`）。
 *   这里**回 null / 原样保留本机账本**：不崩、不清空本机账本、不弹联机排行榜（界面退回旧面板）。
 *   ★ 不要拿本机卡数硬拼一份账本：那会把服务端不知道的数据算进排名（服务端契约原文也这么写）。
 *
 * ★ 为什么空数组也当"没有账本"：`phaseScores` 是"到这一回合为止每段一条"，一次结算至少有一条；
 *   空数组只可能是服务端 bug / 还没结算。按"有账本"处理会清空已经累起来的分，还会弹一张空榜 ——
 *   两种做法都比"如实当成没有"更坏。
 *
 * ★ 同一回合出现多次（服务端重发 / 历史拼接 / 手工构造）：**只认最后一份**，按回合号升序排。
 *   账本会被 `scoring.matchLeaderboardOf` 逐段相加，重复一条就是整段分翻倍（幂等要求见
 *   `applySettlementLedger`）—— 去重放在解析这一处，别让每个消费方自己防。
 */
import type { PhaseScore, PhaseScoreEntry } from "./types";

/** 一条账本项里必须**是非负有限数**的那几格（缺一格 = 形状不认识，整份不认）。 */
const ENTRY_NUMBERS = [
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
] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/**
 * 一条账本项。
 * ★ 只验形状（非负有限数 / 玩家 id 非空），**不重算**分项与 total：段分是服务端算的，
 *   App 再算一遍就是第二份真相（系数漂了、或四舍五入口径不同，两边榜必然对不上）。
 */
function entryOf(raw: unknown): PhaseScoreEntry | null {
  const entry = asRecord(raw);
  if (!entry) return null;
  const playerId = entry.playerId;
  if (typeof playerId !== "string" || playerId.length === 0) return null;
  const out = { playerId } as PhaseScoreEntry;
  for (const field of ENTRY_NUMBERS) {
    const value = entry[field];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
    out[field] = Math.floor(value);
  }
  return out;
}

/** 一段账本：`round` 是 1 起的整数，`entries` 必须是数组（空数组允许，见文件头 ★）。 */
function phaseOf(raw: unknown): PhaseScore | null {
  const phase = asRecord(raw);
  if (!phase) return null;
  const round = phase.round;
  if (typeof round !== "number" || !Number.isInteger(round) || round < 1) return null;
  if (!Array.isArray(phase.entries)) return null;
  const entries: PhaseScoreEntry[] = [];
  for (const one of phase.entries) {
    const entry = entryOf(one);
    if (!entry) return null;
    entries.push(entry);
  }
  return { round, entries };
}

/**
 * `settlement.phaseScores` → 本机账本。
 * @returns 可用账本（按回合号升序、同一回合只留最后一份）；`null` = 没有可用账本
 *          （字段缺省 / 空数组 / 形状不认识 —— 三条都走老服务端那条退路，见文件头 ★）。
 */
export function parsePhaseScores(raw: unknown): PhaseScore[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const byRound = new Map<number, PhaseScore>();
  for (const one of raw) {
    const phase = phaseOf(one);
    if (!phase) return null; // 半份账本会让累计分静默缺一段：整份不认比"能读多少读多少"更安全
    byRound.set(phase.round, phase);
  }
  return [...byRound.values()].sort((a, b) => a.round - b.round);
}

/** 两份账本内容是否一致（小对象：整本 ≤ 8 段 × ≤ 8 人，序列化比较足够且不引新依赖）。 */
export function sameLedger(a: readonly PhaseScore[], b: readonly PhaseScore[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** `applySettlementLedger` 的结果。 */
export interface LedgerApply {
  /** 结算后本机该用的账本。引用稳定：没有可用账本 / 同一份重复收到时原样返回入参。 */
  ledger: PhaseScore[];
  /** 这一份是不是真的替换掉了本机账本（同一份重复收到 = false，界面据此不重弹小窗）。 */
  changed: boolean;
}

/**
 * 收到一份结算：用服务端下发的**全量**替换本机账本。
 *
 * @param local 本机现在这本（`GameState.phaseScores`）
 * @param incoming `parsePhaseScores(settlement.phaseScores)` 的结果；`null` = 服务端没给 / 不可用
 *
 * ★ 幂等：同一份重复收到 → 返回本机原来那本、`changed=false`（不追加、不翻倍、不重弹）。
 * ★ 兼容：`incoming === null` 时**原样保留**本机账本（老服务端不清空已经累起来的分）。
 */
export function applySettlementLedger(
  local: readonly PhaseScore[] | null | undefined,
  incoming: PhaseScore[] | null,
): LedgerApply {
  const current = local ?? [];
  // `incoming.length === 0` 也走"没有可用账本"：parsePhaseScores 不会产出空数组（空数组 → null），
  // 但手写调用 / 未来第二个解析方可能直接递 [] —— 清空本机账本是这里最不能发生的事。
  if (incoming === null || incoming.length === 0 || sameLedger(current, incoming)) {
    return { ledger: current as PhaseScore[], changed: false };
  }
  return { ledger: incoming, changed: true };
}

/**
 * 实时排行榜小窗的**唯一闸门**：有可显示的账本才弹。
 * ★ 单机（`rules` 结算时追加的本机账本）、联机（`applyOnlineSettlement` 替换进来的服务端账本）、
 *   历史回合（`rounds/history` 的 `settlement.phaseScores`，走同一份解析）都问这一处 ——
 *   `!= null` 就是"弹"，`null` 就是"退回旧面板"。组件里不再写 `if (online) return null`。
 */
export function leaderboardPhasesOf(phases: readonly PhaseScore[] | null | undefined): PhaseScore[] | null {
  return phases && phases.length > 0 ? (phases as PhaseScore[]) : null;
}
