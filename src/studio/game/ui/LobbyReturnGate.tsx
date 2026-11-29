// 「从大厅来的」返回层（2026-11-29，App 转向 阶段 1）。
//
// 只做一件事：从大厅进到竖屏页面（/、/workshop、/me）之后，**安卓返回键先回大厅**，
// 而不是退回历史里那半截（大厅在 StudioPage 卸载时已经收掉了，退回去只会看到 3D 桌面）。
//
// ★ 为什么挂在 App 根（<Routes> 外面）：返回键是全局的（utils/backButton 的层栈），
//   而这三页是三个互不相同的页面 —— 挂在任何一页里都只管得住自己那一页。
// ★ 只在那三条路由上占层（active）：作品详情 / 设置 / 客服这些页的返回语义一律照旧。
// ★ 可见的返回键不在这里：工坊市场 / 我的那两页用 PageHeader 自己的返回箭头，
//   首屏视频流用顶栏那颗「← 大厅」小键 —— 三处都走同一个 useReturnToLobby（一份实现）。
import { useLocation } from "react-router";
import { useBackLayer } from "../../../hooks/useBackLayer";
import { isFromLobby, isVerticalPage, useReturnToLobby } from "./lobbyEntryReturn";

export default function LobbyReturnGate() {
  const { pathname } = useLocation();
  const back = useReturnToLobby();
  /** 这一场会话从大厅进来过、而且眼前就在那三个竖屏页之一 */
  const active = isFromLobby() && isVerticalPage(pathname);
  useBackLayer(active, back, "lobby-entry-return");
  return null;
}
