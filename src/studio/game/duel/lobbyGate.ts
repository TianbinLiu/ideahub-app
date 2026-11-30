/**
 * 大厅首屏「创意对对碰」主卡**摆不摆**的判据（2026-11-29 联机接线，零依赖）。
 *
 * ★ 为什么单独一份、而不是在 `ui/LobbyModeSelect` 里写一个 `cap === true`：
 *   任务要求"能力位缺失时主卡隐藏"，而这句话的边界（false **和 null 都藏**、dev / 离线包
 *   反而是 true）正是最容易在界面里改歪的那一格。放进零依赖模块之后：
 *   `scripts/check-game-duel.mjs` 直接跑三种取值，界面只负责画 —— 两处各写一个 `=== true`，改一处就漂。
 *
 * ★ 判据的三种输入：
 *   · `true`  = 这台服务器报 `gameDuel`（服务端 PR #167 起）或**没有服务端那一层**
 *               （dev / 离线包：主卡进本机 AI 对局，不是远程匹配）；
 *   · `false` = 老服务端 / 运维急停（`GAME_DUEL=off`）：点进去只会吃 400 `BAD_MODE` → 藏；
 *   · `null`  = 还没探到 / 探测失败：也藏（先藏后现只闪一下；反过来是先摆出来再点空）。
 *     ★ dev 的 `serverGameDuel()` 在 noServerLayer 时直接答 true，所以离线演示包不受这一条影响。
 *
 * 这只是"大厅首屏摆不摆"，不是开局门禁：真正能不能远程匹配仍看 `gameRooms`
 * （`lobbyStore.startDuelSearch` 自己会再问一次，没接通就停在准备页给「先用 AI 开一局」）。
 */
export function duelLobbyCardVisible(cap: boolean | null | undefined): boolean {
  return cap === true;
}
