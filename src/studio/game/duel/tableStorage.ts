/**
 * 段内桌面快照的**落盘**（2026-11-29，刷新 / 重连恢复）。
 *
 * ★★ 为什么先落在 localStorage 而不是服务端：服务端回合引擎今天只存「谁交了片 / 谁点了赞 / 谁投了票」，
 *   牌桌（卡组、抽牌、手牌、桌面、废纸篓）是**本机事实**（docs/duel-mode.md §9）。要把桌面写进服务端，
 *   得在回合快照里加一整块座位数据并让服务端跟着建房 / 每拍更新 —— 那是另一个契约改动，
 *   本轮先走"本机存档 + 重连合并"，把刷新场景（同一台设备、同一局）救回来。
 *   **降级就是**：换设备 / 清 App 数据 / 换账号之后重连，桌面与手牌回不到原样（段号与手牌仍按
 *   同一 seed 重放，桌面是空的）；服务端加上字段之后再把这个文件换成"读服务端快照"即可，
 *   `tableSnapshot.restoreDuelSeat` 那份合并逻辑不用动。
 *
 * ★ 只留**一条**记录（房间 + 账号 + 当前段）：同时只会打一局，按房间号存一张表会越积越多；
 *   而一条记录在"换房"时被覆盖掉正好是想要的语义。
 * ★ 读写都包 try/catch：隐私模式 / 存储满时抛异常不该让摆卡这一拍挂掉（铁律八：这条存档是锦上添花）。
 */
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

/** 形状检查：认不出 = 没有（一条坏记录不该把恢复卡住，与 onlineResume 同一条）。 */
function seatOf(raw: unknown): DuelSeatSnapshot | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const round = typeof r.round === "number" && Number.isFinite(r.round) ? Math.floor(r.round) : 0;
  const roles = Array.isArray(r.roles) ? r.roles.map((id) => (typeof id === "string" && id ? id : null)) : null;
  const scene = r.scene === null || r.scene === undefined ? null : typeof r.scene === "string" ? r.scene : undefined;
  const items = Array.isArray(r.items)
    ? r.items
        .map((entry) => {
          if (typeof entry !== "object" || entry === null) return null;
          const e = entry as Record<string, unknown>;
          return typeof e.roleCardId === "string" && typeof e.itemCardId === "string"
            ? { roleCardId: e.roleCardId, itemCardId: e.itemCardId }
            : null;
        })
        .filter((entry): entry is { roleCardId: string; itemCardId: string } => !!entry)
    : null;
  const strings = (value: unknown): string[] | null =>
    Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && id.length > 0) : null;
  const hand = strings(r.hand);
  const trash = strings(r.trash);
  if (!round || !roles || scene === undefined || !items || !hand || !trash) return null;
  // 角色位恒 4 格：长度不对说明是别的版本写的，按"没有"处理（别把 3 格硬塞进 4 格的桌面）
  if (roles.length !== 4) return null;
  return { round, roles, scene, items, hand, trash };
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
