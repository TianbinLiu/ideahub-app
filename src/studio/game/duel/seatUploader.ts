/**
 * 段内桌面快照上报器的**生产实例**（2026-11-30 跨设备恢复）。
 *
 * ★ 为什么和 `seatSync.ts` 分成两个文件：那一份是纯逻辑（注入计时器 / 发送函数），Node 检查脚本
 *   直接 import 它跑正反例；这一份认识 `api/game/rounds`，而 api/client 读 `import.meta.env`
 *   （只有 Vite 里才有）—— 合在一起 check 脚本就起不来。副作用出口只此一处。
 */
import { putSeatTable } from "../../../api/game/rounds";
import { createSeatSync, type SeatSync } from "./seatSync";

/**
 * 生产实例（**唯一**）：真定时器 + `api/game/rounds.putSeatTable`。
 * ★ 只在 store.done / ui/startFromLobby 的联机对对碰那一支用；单机与经典局不会走到
 *   （`persistDuelTable` 先问 `isDuel + online`）。
 */
export const seatSync: SeatSync = createSeatSync({
  send: async (roomCode, table) => {
    const res = await putSeatTable(roomCode, table);
    if (res.ok) return { ok: true };
    // 只认服务端明确说的业务码；网络 / 超时 / 形状不对（unavailable）一律当"这一发没成"
    return { ok: false, code: res.reason === "code" ? res.code : null };
  },
  setTimer: (callback, ms) => setTimeout(callback, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  warn: (message, detail) => console.warn(message, detail),
});
