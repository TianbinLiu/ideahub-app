// 登录/注册页（独立路由 `/login?next=…`）。
//
// ★ 2026-11-29（App 转向 阶段 2）：表单主体整体搬进 **components/auth/AuthPanel** ——
//   `pages/StartPage` 的登录窗口与这一页是同一份实现（密码 / 邮箱验证码 / 手机 / 第三方 /
//   协议门 / ?err= 回程 / 验证码冷却一样不少）。这一页只剩"外壳"：
//   返回键、语言切换、品牌头，以及把 next 交给 AuthPanel。
// ★ 这一页仍然必要（不能删）：RequireAuth 在竖屏 / 横屏各页面里弹人时落的是 `/login`，
//   第三方登录深链回程在冷启动时也会落在这里（见 App.tsx::OauthDeepLinkBridge）；
//   `next` 连 query 一起带回来（App.tsx 的 RequireAuth 那段 ★）。
// ★ 给哪几种登录方式仍由服务端 capabilities 决定（判定全在 AuthPanel / api/auth，这里不判）。
import { Trans, useLingui } from "@lingui/react/macro";
import { BackButton } from "../components/IconTapButton";
import LangChip from "../components/LangChip";
import { useBackOr } from "../hooks/useBackOr";
import { useSearchParams } from "react-router";
import AuthPanel from "../components/auth/AuthPanel";

export default function LoginPage() {
  const { t } = useLingui();
  // ★ 返回键的兜底是首页：被 RequireAuth 弹到这里的人、或从分享链接冷启动的人历史里没有上一页，
  //   裸 navigate(-1) 在 WebView 里就是退出到白屏；首页游客照常能逛
  const back = useBackOr("/");
  const [params] = useSearchParams();
  const next = params.get("next") || "/";

  return (
    <div className="safe-top relative flex min-h-full flex-col items-center justify-center px-6 py-10">
      {/* 登录页不在 TabLayout 里（没有底栏），必须自带出口——
          否则用户点了「创意工坊」Tab 被弹到这里就出不去了 */}
      {/* ★ 位置与 PageHeader 同一条线（状态栏 + 10px 呼吸，48px 行内居中）：此前 `absolute top-3`
          是相对容器顶边算的，容器的 safe-top 留白被它跳过，真机上箭头压在状态栏里 */}
      <div className="absolute left-4 flex h-12 items-center" style={{ top: "calc(env(safe-area-inset-top, 0px) + 10px)" }}>
        <BackButton size={22} tone="text-slate-400" onClick={back} />
      </div>
      {/* 右上角：没登录也能换界面语言（设置页在 RequireAuth 后面，进不去）。与返回键同一条线 */}
      <div className="absolute right-4 flex h-12 items-center" style={{ top: "calc(env(safe-area-inset-top, 0px) + 10px)" }}>
        <LangChip />
      </div>

      <div className="mb-7 text-center">
        {/* App 图标本体（Q版看板娘 + 亮着的灯泡），见 design/gen-app-icon.mjs。
            ★ 用圆形而不是 rounded-3xl：图标底是**径向发光**，圆角方框会把四角的蓝光
              斜切一刀，切口在深色页面上格外明显。圆形正好贴着那圈光晕的形状。
            ★ 外面再套一圈同色辉光，让它和页面背景过渡开，不是硬贴上去的一块。 */}
        <span className="relative mx-auto block h-24 w-24">
          <span className="absolute inset-0 rounded-full bg-brand/20 blur-xl" aria-hidden />
          <img
            src="/icon.png"
            alt={t`启梦`}
            width={96}
            height={96}
            className="relative h-24 w-24 rounded-full ring-1 ring-white/10"
          />
        </span>
        <h1 className="mt-3 text-2xl font-bold tracking-wide text-slate-100"><Trans>启梦</Trans></h1>
        <p className="mt-1.5 text-sm text-slate-400"><Trans>有想法，就是梦想启程的第一步</Trans></p>
      </div>

      <AuthPanel next={next} />
    </div>
  );
}
