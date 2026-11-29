// 大厅对游客关闭（2026-11-29，主人拍板「游客登录后直接落竖屏首页，不进大厅」）。
//
// ★★ 为什么是**路由这一层**的闸，而不是等 StudioPage 挂起来再判：
//   大厅那一屏要先把 3D 窗景 / 月亮 / 模型挂起来（模拟器冷启动 ~6 s，docs/app-pivot-phase2.md §7.3），
//   游客在这儿等 6 秒之后看到的是一张"你不能玩"的卡 —— 那 6 秒买不到任何东西。闸在挂载之前，
//   游客从任何入口（三入口的深链、直接输 `/studio`、`/studio?lobby=1`、扫码进房、以后的分享链接）
//   进来都是**一帧之内**回竖屏首页 + 一句轻提示。
// ★ 判据只有 data/account.isGuest()（服务端 `user.guest` 的权威值；本机游客也打同一个字段）。
//   能力位（data/guestCaps）决定"进大厅之后能点什么"，与"进不进得来"是两件事 —— 这里不读它。
// ★ 为什么用 effect 里 navigate 而不是 render 里 `<Navigate>`：轻提示要**先**弹出来，两条都在
//   同一拍（effect）做，顺序确定；render 里发 toast 是渲染期副作用，StrictMode 下还会重复。
// ★ 挂在哪：App.tsx 的 `/studio` 路由里，套在 RequireAuth 里面（没登录的人由 RequireAuth 管，
//   他连"游客"都还不是，不该看到"升级后可进大厅"这句话）。
import { useEffect } from "react";
import { useNavigate } from "react-router";
import { useLingui } from "@lingui/react/macro";
import { useAuthState, useCurrentUser } from "../../hooks/useAccount";
import { showToast } from "../../data/toast";

export default function GuestLobbyGate({ children }: { children: React.ReactNode }) {
  const auth = useAuthState();
  const user = useCurrentUser();
  const navigate = useNavigate();
  const { t } = useLingui();
  const blocked = auth === "in" && user?.guest === true;

  useEffect(() => {
    if (!blocked) return;
    // 3200ms：整句 14 个字，默认 1800ms 在真机上刚读到一半（与 GuestGateHost 同一档）
    showToast(t`升级为正式账号后可进入对局大厅`, 3200);
    // replace：这一格历史不该留着一个游客进不去的地址（安卓返回键不会再撞回来）
    navigate("/", { replace: true });
  }, [blocked, navigate, t]);

  // 拦下的这一帧什么都不挂：StudioPage（含 3D 场景、大厅 store 的 openLobby）一个字节都不执行
  if (blocked) return null;
  return <>{children}</>;
}
