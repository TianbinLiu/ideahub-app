// 短视频 App 式底栏：**首页 / 分区**两格。
//
// ★★ 2026-11-29（App 转向 · 底栏收窄，feat/navbar-scope）：底栏从五格收成两格。
//   中间那三样（➕ 创作 / 工坊 / 我的）现在都由**大厅入口**承担 —— 大厅底下那三颗 44×54
//   方钮就是「看视频 / 创意工坊 / 我的」；底栏再留一遍等于同一件事有两个入口。
//   而且创意工坊与我的这两页已经是横屏独立页：竖屏底栏挂在那儿既白占 56px，点一下还要转屏。
//   ⇒ 底栏只挂「首页」「分区」两条竖屏路由（App.tsx 的 TabLayout 只包这两条）。
//
// ★ 两项**不再用 flex-1 摊满**：那样两项会落在 1/4、3/4，正中空出一大块。
//   现在是一个居中的一对（每格 w-28 = 112px、gap-2），左右留白对称 —— 这就是"重新居中"。
//   高度仍然是 h-14（56px）：首页底缘那串进度条 / 时长 / 操作栏全都按 --tabbar-h 算，
//   底栏高度一变，那一片的几何全要重量（CLAUDE.md「动了首页底缘任何一个元素」那条）。
//
// ★ 原来中间 ➕ 直达 /create，登录与否由路由那层的 RequireAuth 一处说了算（不在底栏判 ——
//   冷启动会话还在水合时判一次会把已登录的人弹去登录页，2026-08-20 真机上踩过）。
//   创作入口现在在大厅里，这条历史取舍保留在这里，免得有人再在别处写第二道门。
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { NavLink, useLocation } from "react-router";
import Icon, { type IconName } from "./Icon";
import CharacterPerch, { usePerchBurst, type PerchPose } from "./CharacterPerch";

// pose 决定激活时角色的姿势【和】动效（见 CharacterPerch）。
// 两个 Tab 各不相同：挥手 / 张望 ——
// 共用一套的话，切 Tab 的反馈就完全分不出切到了哪。
const TABS: ReadonlyArray<{ to: string; icon: IconName; label: MessageDescriptor; pose: PerchPose }> = [
  { to: "/", icon: "home", label: msg`首页`, pose: "home" },
  // 分区用启梦自己的那枚字形（2026-10-21，Icon 的 "discover"）；首页是通用概念，照旧用通用图形
  { to: "/discover", icon: "discover", label: msg`分区`, pose: "explore" },
];

type Tab = (typeof TABS)[number];

/** 单个 Tab 的内容。
 *  ★ 必须拆成独立组件：usePerchBurst 是 Hook，而 NavLink 的 children 是
 *    render prop（每次渲染都是新调用），在里面调 Hook 违反 Hook 规则。 */
function TabInner({ tab, isActive }: { tab: Tab; isActive: boolean }) {
  // 切【到】这个 Tab 的那一下演一次；停在这个 Tab 上不会一直杵着（见 usePerchBurst）。
  // ref 初值取当前值，所以应用启动时停在首页也不会平白演一遍。
  const perchOn = usePerchBurst(isActive);
  const { t } = useLingui();
  return (
    <>
      {/* relative 只包图标：角色相对【图标】定位，包住文字会偏高。
          isolate：角色用负 z-index 沉到图标下面，需要独立层叠上下文兜住。 */}
      <span className="relative isolate flex items-center justify-center">
        {/* key={perchOn}：快速来回切 Tab 时若不换 key，元素不重挂载，动画不会重播 */}
        {perchOn > 0 && <CharacterPerch key={perchOn} pose={tab.pose} size={23} />}
        <Icon name={tab.icon} size={23} filled={isActive} />
      </span>
      <span>{t(tab.label)}</span>
    </>
  );
}

export default function TabBar() {
  const path = useLocation().pathname;
  // 首页是全出血视频，底栏浮在渐变上而不是压一条实心板（对标抖音/TikTok/Reels）
  const onFeed = path === "/";
  // ★ 两项居中是一段**固定宽度**的一对（见文件头）：w-28 × 2 + gap-2 = 232px，在 412 宽的
  //   竖屏上是左右各留 90px 的对称留白，不再有 50% 的空缺。
  // ★ TabBar 挂在 TabLayout 上、切首页/分区时不重挂载，角色挂件的定时器不会被打断。

  return (
    <nav
      /* data-tabbar：首页进沉浸/全屏时 body[data-immersive] 靠它把底栏一并收掉
         （见 index.css）。底栏不归 FeedPage 渲染，只能这样跨层通知 */
      data-tabbar
      className={`safe-bottom fixed inset-x-0 bottom-0 z-40 ${
        onFeed
          ? "bg-gradient-to-t from-black/85 via-black/45 to-transparent"
          : "border-t border-slate-700/60 bg-ink/95 backdrop-blur"
      }`}
    >
      {/* 固定 h-14：内容区的 padding-bottom 用同一个 --tabbar-h 计算，
          否则底栏（带安全区）比内容让出的高度更高，每页最后一行会被系统手势条盖住 */}
      <div className="mx-auto flex h-14 max-w-lg items-stretch justify-center gap-2 px-2">
        {TABS.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.to === "/"}
            className={({ isActive }) =>
              // 激活态用「描边→实心」而不是换色：品牌青留给主 CTA 与互动角标，
              // 否则同一条底栏里出现两种强调色，谁都不像"当前这一页"
              `flex min-h-[44px] w-28 flex-none flex-col items-center justify-center gap-0.5 text-[10px] transition ${
                isActive ? "text-white" : onFeed ? "text-white/70" : "text-slate-500"
              }`
            }
          >
            {({ isActive }) => <TabInner tab={tab} isActive={isActive} />}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
