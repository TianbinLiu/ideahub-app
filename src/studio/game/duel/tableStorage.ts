/**
 * 段内桌面快照的**本机落盘**（2026-11-29 刷新恢复；2026-11-30 跨设备恢复起是**兜底**那一路）。
 *
 * ★★ 2026-11-30 起服务端也有桌面了（`PUT/GET …/rounds/seat-table`，服务端 PR #168）：
 *   这一份 localStorage 从"唯一来源"降级成**兜底**——
 *   · 服务端有本人这一份 → 用服务端的（换设备 / 清 App 数据也能恢复，见 `seatTable.duelResumeSeatOf`）；
 *   · 服务端没有 / 老服务端 / 断网这一拍没上报成功 → 用这里这一份（同一台设备的刷新最靠得住）；
 *   · 两边都没有 → 空桌。
 *   写法与读取条件一个字没变（仍每拍 `store.done` 写一次），因为它兜的正是"服务端那一份不在"。
 *
 * ★ 只留**一条**记录（房间 + 账号 + 当前段）：同时只会打一局，按房间号存一张表会越积越多；
 *   而一条记录在"换房"时被覆盖掉正好是想要的语义。
 * ★ 读写都包 try/catch：隐私模式 / 存储满时抛异常不该让摆卡这一拍挂掉（铁律八：这条存档是锦上添花）。
 */
import { parseDuelSeatTable } from "./seatTable.ts";
import type { DuelSeatSnapshot } from "./tableSnapshot.ts";

const KEY = "ideahub.game.duelTable";

interface DuelTableRecord {
  roomCode: string;
  myUserId: string;
  at: number;
  seat: DuelSeatSnapshot;
}

/** 落一次盘（`store.done` 每拍调一次；快照 ~200 字节，同步写不卡手）。 */
export function saveDuelTable(roomCode: string, myUserId: string, seat: DuelSeatSnapshot): void {
  if (!roomCode || !myUserId) return;
  try {
    const record: DuelTableRecord = { roomCode, myUserId, at: Date.now(), seat };
    localStorage.setItem(KEY, JSON.stringify(record));
  } catch (err) {
    console.warn("[game] 记不下这一段的牌桌快照（刷新后桌面恢复不了，不影响这一局）", err);
  }
}

/**
 * 形状检查：认不出 = 没有（一条坏记录不该把恢复卡住，与 onlineResume 同一条）。
 * ★ 桌面那四个字段的形状判据**不在这里**：与服务端回包共用 `seatTable.parseDuelSeatTable`
 *   （同一份 `DuelSeatTable`，2026-11-30 跨设备恢复起两份快照同一形状）。这里只多判手牌 / 废纸篓。
 */
function seatOf(raw: unknown): DuelSeatSnapshot | null {
  const table = parseDuelSeatTable(raw);
  const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null;
  if (!table || !record) return null;
  const strings = (value: unknown): string[] | null =>
    Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && id.length > 0) : null;
  const hand = strings(record.hand);
  const trash = strings(record.trash);
  if (!hand || !trash) return null;
  return { ...table, hand, trash };
}

/** 读这一局**这一段**的快照；房间 / 账号 / 段号任一不符 = null（返回端不猜）。 */
export function readDuelTable(roomCode: string, myUserId: string, round: number): DuelSeatSnapshot | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    if (record.roomCode !== roomCode || record.myUserId !== myUserId) return null;
    const seat = seatOf(record.seat);
    if (!seat || seat.round !== round) return null;
    return seat;
  } catch (err) {
    console.warn("[game] 读牌桌快照失败（当没有处理）", err);
    return null;
  }
}

/** 收掉这条存档：退出对局 / 这一局结束 / 房间没了（由 `clearOnlineResume` 一起调）。 */
export function clearDuelTable(): void {
  try {
    localStorage.removeItem(KEY);
  } catch (err) {
    console.warn("[game] 清牌桌快照失败（下次恢复会因段号对不上被丢掉）", err);
  }
}
