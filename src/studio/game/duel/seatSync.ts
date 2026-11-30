/**
 * 对对碰：段内桌面快照的**节流上报**（2026-11-30 跨设备恢复，服务端 PR #168）。
 *
 * ★★ 为什么要节流：摆卡 / 换卡 / 装备都会走 `store.done()`（那里同时写本机存档），而拖一次卡
 *   会连打好几拍。服务端收的是**整份覆盖**的桌面 —— 中间那几拍没有任何价值，照直发就是
 *   "拖动过程中每 100ms 一条 PUT"。这里做 400ms 尾部去抖：连续 5 次摆卡只发 1 次
 *   （构建期 `scripts/check-game-duel-seat.mjs` 拿假计时器钉着这条读数）。
 *
 * ★ 这个文件是**纯逻辑**（只 import type）：发送函数与计时器都注入 —— 所以 Node 检查脚本能直接
 *   import 它跑正反例。生产那一个实例在 `seatUploader.ts`（那里才认识 `api/game/rounds`；
 *   api/client 读 `import.meta.env`，Node 里起不来 —— 两个文件就是为了这条边界）。
 *
 * ★★ 错误策略（任务口径，三层各不同）：
 *   · `STALE_TABLE`：服务端当前段已经不是这一份的段了 —— 这一发**本来就该被丢**（已翻段），
 *     静默：不弹错、不重试、不写日志（每翻一段就会有一发落在窗口里，warn 起来是噪音）；
 *   · `NOT_DUEL`：这间房不是对对碰（老房间 / 服务端把玩法关了）—— **只 warn 一次**，
 *     之后这一局不再发（再发也都是同一个 409）；
 *   · 其它 4xx / 5xx / 断网：不阻塞游戏、不重试（**不在成功之前记 `lastSent`**），
 *     下一次摆卡自然把最新桌面再发一遍。
 *
 * ★ 为什么不弹错：桌面快照是"重连能恢复"的锦上添花；为它摆一条红字会让人以为摆卡失败了。
 *   UI 上唯一该出现的是"下一次重连桌面上少了那几张卡"，而 localStorage 那一份兜住同一台设备。
 */
import type { DuelSeatTable } from "./seatTable";

/** 尾部去抖窗口：拖动一次卡（摆上 → 换下 → 装备）大约 3~5 拍，400ms 内能全部收进一次请求。 */
export const SEAT_SYNC_DEBOUNCE_MS = 400;

/** 一次上报的结局：成功，或者服务端明确说了哪个码（`code === null` = 传输失败 / 认不出）。 */
export type SeatSyncSendResult = { ok: true } | { ok: false; code: string | null };

/**
 * 上报要用的全部外部能力（**唯一的副作用出口**，生产与检查脚本各给一份）。
 */
export interface SeatSyncBackend {
  send(roomCode: string, table: DuelSeatTable): Promise<SeatSyncSendResult>;
  setTimer(callback: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  warn(message: string, detail?: unknown): void;
}

/** 一次游戏里累积的上报读数（检查脚本直接读它；生产只在排查时看）。 */
export interface SeatSyncStats {
  /** 真发出去的 PUT 条数（**去抖的证据**） */
  sent: number;
  /** 内容与上一次成功那一份相同 → 没发的次数 */
  skipped: number;
  /** 409 STALE_TABLE（已翻段，静默丢掉） */
  stale: number;
  /** 409 NOT_DUEL（只 warn 一次，之后这一局不再发） */
  notDuel: number;
  /** 其它失败（断网 / 5xx / 老服务端没有这条路） */
  failed: number;
}

export interface SeatSync {
  /** 记下这一拍桌面：去抖之后发最新的一份（同一份内容重复调 = 不发） */
  publish(roomCode: string, table: DuelSeatTable): void;
  /**
   * 交片会把桌面**内联**带进那一发（与交片同一次原子写）：撤掉还压着没发的这一份，
   * 避免同一次事实发两趟。只在同一间房时撤（换房了说明已经不是那一局）。
   */
  settle(roomCode: string): void;
  /** 收掉一切待发 / 去重状态（开新局 / 退局时调）：不清统计，只清"这一局"的记忆 */
  cancel(): void;
  readonly stats: SeatSyncStats;
  /** NOT_DUEL 之后这一局是否已经停发 */
  readonly muted: boolean;
}

/** 桌面内容的去重键：段号 + 三个字段（顺序有意义，直接用 JSON 比）。 */
function keyOf(roomCode: string, table: DuelSeatTable): string {
  return `${roomCode}|${table.round}|${JSON.stringify([table.roles, table.scene, table.items])}`;
}

/**
 * 造一个上报器（**唯一实现**；生产 / 检查脚本只差 backend）。
 * @param backend 计时器 + 发送 + 日志的出口
 * @param opts.debounceMs 去抖窗口（检查脚本调小 / 调大来钉行为）
 */
export function createSeatSync(backend: SeatSyncBackend, opts: { debounceMs?: number } = {}): SeatSync {
  const debounceMs = Math.max(0, Math.floor(opts.debounceMs ?? SEAT_SYNC_DEBOUNCE_MS));
  const stats: SeatSyncStats = { sent: 0, skipped: 0, stale: 0, notDuel: 0, failed: 0 };
  /** 压着还没发的那一份（新的覆盖旧的：整份覆盖语义，中间态没有价值） */
  let pending: { roomCode: string; table: DuelSeatTable; key: string } | null = null;
  let timer: unknown = null;
  /** 最后一次**成功**发出去的那一份：内容没变就不再发（`done()` 也会被点赞 / 结算那类动作触发） */
  let lastSent: { roomCode: string; key: string } | null = null;
  /** 正在飞的请求：同一份内容在飞时不再排队 */
  let inFlightKey: string | null = null;
  /** 串行链：两个请求同时在飞时后发的可能先到（整份覆盖谁后到谁赢），排队保证顺序 */
  let chain: Promise<void> = Promise.resolve();
  let muted = false;
  let notDuelLogged = false;

  const dropPending = () => {
    if (timer !== null) backend.clearTimer(timer);
    timer = null;
    pending = null;
  };

  const flush = () => {
    timer = null;
    const job = pending;
    pending = null;
    if (!job || muted) return;
    if (lastSent && lastSent.roomCode === job.roomCode && lastSent.key === job.key) {
      stats.skipped += 1;
      return;
    }
    if (inFlightKey === job.key) {
      stats.skipped += 1;
      return;
    }
    inFlightKey = job.key;
    const key = job.key;
    chain = chain.then(async () => {
      let result: SeatSyncSendResult;
      try {
        result = await backend.send(job.roomCode, job.table);
      } catch (err) {
        // send 自己应该把失败折成结果；真抛了也只当"这一发没成"，绝不让链断掉
        // i18n-ignore-next-line: 开发期日志（只有 console.warn，不进界面）
        backend.warn("[game] 桌面快照上报抛了（不影响这一局）", err);
        result = { ok: false, code: null };
      }
      if (inFlightKey === key) inFlightKey = null;
      if (result.ok) {
        stats.sent += 1;
        lastSent = { roomCode: job.roomCode, key };
        return;
      }
      if (result.code === "STALE_TABLE") {
        // 已翻段：这一发本来就该被丢。静默（见文件头 ★★）
        stats.stale += 1;
        return;
      }
      if (result.code === "NOT_DUEL") {
        stats.notDuel += 1;
        if (!notDuelLogged) {
          notDuelLogged = true;
          // i18n-ignore-next-line: 开发期日志（只有 console.warn，不进界面）
          backend.warn("[game] 这间房不是对对碰，桌面快照不再上报（这一局不再重试）");
        }
        muted = true;
        return;
      }
      stats.failed += 1;
      // i18n-ignore-next-line: 开发期日志（只有 console.warn，不进界面）
      backend.warn("[game] 桌面快照这一发没上报成功（不影响这一局；下一次摆卡会再发）", result.code);
    });
  };

  return {
    publish(roomCode, table) {
      if (muted) return;
      const key = keyOf(roomCode, table);
      if (lastSent && lastSent.roomCode === roomCode && lastSent.key === key) {
        stats.skipped += 1;
        return;
      }
      if (inFlightKey === key) {
        stats.skipped += 1;
        return;
      }
      if (pending && pending.key === key) return;
      pending = { roomCode, table, key };
      if (timer !== null) backend.clearTimer(timer);
      timer = backend.setTimer(flush, debounceMs);
    },
    settle(roomCode) {
      // 交片那一发会内联带上这份桌面：压着的这一份不用再单独发了（服务端那一发是原子写）
      if (pending && pending.roomCode === roomCode) dropPending();
    },
    cancel() {
      dropPending();
      lastSent = null;
      inFlightKey = null;
      muted = false;
      notDuelLogged = false;
    },
    stats,
    get muted() {
      return muted;
    },
  };
}
