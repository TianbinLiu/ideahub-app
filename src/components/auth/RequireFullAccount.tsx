// 路由级「正式账号才成立」的页面闸（2026-11-29，主人收紧游客权限）。
//
// ★★ 判据只有 data/account.isGuest()（一处），能力矩阵在 data/guest.guestAllows。
//   这一层只管"整页换掉"，不判具体是哪一项能力 —— 页面本身的文案在 components/auth/GuestDenied。
// ★ 为什么订阅账号版本：游客从 /start?upgrade=1 绑成正式账号是**同一个账号 id** 变 guest:false，
//   路由不会重挂。不订阅的话升级成功回来还是那张"要正式账号"的说明（零报错、最容易被当成没生效）。
// ★ 顺序：这一层**排在 RequireAuth 里面**（见 App.tsx 的 fullOnly）——
//   "没登录"由 RequireAuth 送去登录，"登录了但是游客"才由这里解释。
import type { ReactNode } from "react";
import { useAccountVersion } from "../../hooks/useAccount";
import { isGuest } from "../../data/account";
import GuestDenied, { type GuestDeniedProps } from "./GuestDenied";

export default function RequireFullAccount({
  children,
  ...denied
}: { children: ReactNode } & GuestDeniedProps) {
  useAccountVersion();
  if (isGuest()) return <GuestDenied {...denied} />;
  return <>{children}</>;
}
