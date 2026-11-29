// 「从大厅去竖屏页面」的返回契约（2026-11-29，App 转向 阶段 1）。
//
// ★ 三个入口在大厅（B 卡片桌游）右上角，点击走**现有 hash 路由**（/、/workshop、/me）——
//   不新造 router、也不新建页面：它们就是底栏那三个 Tab 的落点。
// ★ 返回大厅不新造路由：落点是 StudioPage 早就支持的 `/studio?lobby=1`
//   （CreatePage 的「开始做完整作品」同一条），进来就把大厅铺开、地址里的标记用完自动抹掉。
//   所以「从哪来回哪去」里的"来处"就是大厅本人，不需要大厅另开一条路由。
// ★ 为什么"从大厅进来"记在模块变量里，而不是路由 state：
//   三个落点就是底栏那三个 Tab，用户完全可能在大厅进来之后再拿底栏切 Tab（`/` → `/me`）。
//   路由 state 会在切 Tab 那一下丢掉，返回键随之消失；模块变量跟一整场会话，
//   直到真的返回大厅（或关闭 App）才清掉。**不落盘**：App 重启后不该还挂着"从大厅来"。
// ★ 只在这三条竖屏路由上生效（见 isVerticalPage）：进了作品详情 / 设置 / 客服那些页之后，
//   系统返回键归各页自己（utils/backButton 的层栈），别把整场会话的返回语义都换掉。
import { useNavigate } from "react-router";

/** 大厅能去的三个竖屏落点（现有路由；改这里等于改入口的意图，别顺手加第四个） */
export const LOBBY_VERTICAL_PATHS = ["/", "/workshop", "/me"] as const;
export type LobbyVerticalPath = (typeof LOBBY_VERTICAL_PATHS)[number];

/** 返回大厅的地址：StudioPage 的 `?lobby=1` boot 标记（开大厅 + 进匹配页机位） */
export const LOBBY_HOME = "/studio?lobby=1";

/** 这一场会话是不是从大厅进的竖屏页面 */
let fromLobby = false;

/** 大厅入口点击时记下来（与 navigate 同一拍，App 根上的返回层下一帧就能读到） */
export function markLobbyOrigin(): void {
  fromLobby = true;
}

/** 真的回到大厅之后清掉（再进竖屏页面时不再摆返回键） */
export function clearLobbyOrigin(): void {
  fromLobby = false;
}

/** 当前是不是"从大厅来的"（页面在导航那一拍重挂，读一次就够；不需要订阅） */
export function isFromLobby(): boolean {
  return fromLobby;
}

/** 这三个竖屏路由才归大厅返回键管（其它页的返回语义一律不动） */
export function isVerticalPage(pathname: string): boolean {
  return (LOBBY_VERTICAL_PATHS as readonly string[]).includes(pathname);
}

/** 大厅 → 竖屏页面：先记来源，再走现有路由（push：系统返回键也留着一格可退） */
export function useEnterVerticalPage(): (to: LobbyVerticalPath) => void {
  const navigate = useNavigate();
  return (to) => {
    markLobbyOrigin();
    navigate(to);
  };
}

/**
 * 竖屏页面 → 大厅：清掉来源，落到 `/studio?lobby=1`。
 * ★ replace 而不是 push：这一下是"离开竖屏页"，历史里再压一层它只会让下一次返回点不明所以。
 * ★ StudioPage 卸载时会 closeLobby（那个 cleanup 管的是"没点关就离开"的正常路），
 *   我们走的是它的 boot 标记，进来重新铺开——两条路互不干扰。
 */
export function useReturnToLobby(): () => void {
  const navigate = useNavigate();
  return () => {
    clearLobbyOrigin();
    navigate(LOBBY_HOME, { replace: true });
  };
}
