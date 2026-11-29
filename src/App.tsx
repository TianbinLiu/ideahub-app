import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from "react-router";
import GuideGate from "./components/guide/GuideGate";
import InfoDialog from "./components/InfoDialog";
import { AGREEMENTS, recordTermsAccepted, termsAccepted, type AgreementId } from "./data/agreements";
import GenerationPill from "./components/GenerationPill";
import LobbyReturnGate from "./studio/game/ui/LobbyReturnGate";
import ErrorBoundary from "./components/ErrorBoundary";
import Toast from "./components/Toast";
import { showToast } from "./data/toast";
import { signOutBlocker } from "./studio/signOutGuard";
import AuthPending from "./components/AuthPending";
import FeedPage from "./pages/FeedPage";
import DiscoverPage from "./pages/DiscoverPage";
import WorkshopPage from "./pages/WorkshopPage";
import WorkshopMinePage from "./pages/WorkshopMinePage";
import ProfilePage from "./pages/ProfilePage";
import SettingsPage from "./pages/SettingsPage";
import SettingsProfilePage from "./pages/SettingsProfilePage";
import SettingsVoicePage from "./pages/SettingsVoicePage";
import SettingsQualityPage from "./pages/SettingsQualityPage";
import SettingsStoragePage from "./pages/SettingsStoragePage";
import SettingsBlockedPage from "./pages/SettingsBlockedPage";
import SettingsDeactivatePage from "./pages/SettingsDeactivatePage";
import AdminPage from "./pages/AdminPage";
import NotificationsPage from "./pages/NotificationsPage";
import LoginPage from "./pages/LoginPage";
import StartPage from "./pages/StartPage";
import OauthCallbackPage from "./pages/OauthCallbackPage";
import { VideoRoute } from "./pages/VideoPage";
import RecipePage from "./pages/RecipePage";
import PublishPage from "./pages/PublishPage";
import EditPage from "./pages/EditPage";
import CardDetailPage from "./pages/CardDetailPage";
import CustomCardPage from "./pages/CustomCardPage";
import DraftsPage from "./pages/DraftsPage";
import DeckDetailPage from "./pages/DeckDetailPage";
import TemplateDetailPage from "./pages/TemplateDetailPage";
import TemplateMarketPage from "./pages/TemplateMarketPage";
import CutPage from "./pages/CutPage";
import VideoEditorPage from "./pages/VideoEditorPage";
import CreatePage from "./pages/CreatePage";
import FlowPage from "./pages/FlowPage";
import SimpleModePage from "./pages/SimpleModePage";
import QuickModePage from "./pages/QuickModePage";
import SupportPage from "./pages/SupportPage";
import SupportModelsPage from "./pages/SupportModelsPage";
import SupportPersonasPage from "./pages/SupportPersonasPage";
import SupportCreatePage from "./pages/SupportCreatePage";
import SupportModelNewPage from "./pages/SupportModelNewPage";
import SupportPersonaNewPage from "./pages/SupportPersonaNewPage";
import TutorHomePage from "./pages/tutor/TutorHomePage";
import TutorNewPage from "./pages/tutor/TutorNewPage";
import TutorRunPage from "./pages/tutor/TutorRunPage";
import StudioPage from "./studio/StudioPage";
import OnlineResumeGate from "./studio/game/ui/OnlineResumeGate";
import TabBar from "./components/TabBar";
import { bootData, type BootFailure } from "./data/boot";
import { installGlobalFailureHooks } from "./data/clientEvents";
import BootFailed from "./components/BootFailed";
import DataLossNotice from "./components/DataLossNotice";
import {
  checkUpdateForPrompt,
  forcedUpdate,
  isMandatory,
  raiseForcedUpdate,
  subscribeForcedUpdate,
  type UpdateInfo,
} from "./data/appUpdate";
import UpdateSheet from "./components/UpdateSheet";
import { useAuthState, useCurrentUser } from "./hooks/useAccount";
import { useLingui } from "@lingui/react";
// ★ 宏包这里只引 Trans：上一行的 useLingui 来自运行时包，根组件调它只为订阅语言变化（整棵树跟着重渲，见 App() 里那段 ★）；再从宏包引同名的会撞标识符
import { Trans } from "@lingui/react/macro";
import useOrientationLock from "./hooks/useOrientationLock";
import PlayPurchaseSweep from "./components/PlayPurchaseSweep";
import { signInWithOauthToken, signOut } from "./data/account";
import { initOauthDeepLink, onOauthResult } from "./utils/oauth";
import { loginFailPath, loginNextOf, oauthReturnOnStart } from "./data/oauthState";
import BootScreen from "./components/BootScreen";
import GuestGateHost from "./components/auth/GuestGateHost";
import GuestLobbyGate from "./components/auth/GuestLobbyGate";
import RequireFullAccount from "./components/auth/RequireFullAccount";
import { refreshGuestCaps, resetGuestCaps } from "./data/guestCaps";
import { isGameBoot } from "./data/bootEntry";

/**
 * 第三方登录的深链回程收口（只在原生壳里有事做）。
 *
 * ★ 必须挂在【路由顶层】而不是登录页里：用户跳去系统浏览器授权那几十秒里，
 *   Android 随时可能回收 App 进程；授权完深链回来是**冷启动**，登录页早已不在，
 *   挂在它身上的监听器自然也不在——token 就被静默丢掉了，用户回到 App 仍是未登录
 *   且没有任何提示。（真机实测过：深链能把 App 拉起来，但 JS 侧收不到东西。）
 */
function OauthDeepLinkBridge() {
  const navigate = useNavigate();
  useEffect(() => {
    void initOauthDeepLink();
    return onOauthResult((r) => {
      // 起跳时登录页上的 next 接着带（data/oauthState.loginNextOf：原来失败把它换没、成功一律回首页）
      const onStart = oauthReturnOnStart(window.location.hash);
      const next = loginNextOf(window.location.hash);
      if (r.token) {
        void signInWithOauthToken(r.token)
          // 启动页发起的（阶段 2）：落回 /start，由 StartPage 自己把人送进大厅；
          // next 为 null 时仍是老行为（回首页）
          .then(() => navigate(next ?? (onStart ? "/start" : "/"), { replace: true }))
          .catch((e) =>
            navigate(onStart ? loginFailPath(e instanceof Error ? e.message : String(e), null, "/start") : loginFailPath(e instanceof Error ? e.message : String(e), next), {
              replace: true,
            }),
          );
      } else if (r.error) {
        navigate(
          onStart ? loginFailPath(r.error, null, "/start") : loginFailPath(r.error, next),
          { replace: true },
        );
      }
    });
  }, [navigate]);
  return null;
}

/** 带底部 TabBar 的页面骨架（内容区留出底栏高度，含系统手势条）。
 *  ★★ 2026-11-29（App 转向 · 底栏收窄）：只有「首页」「分区」两条竖屏路由挂这里。
 *    创意工坊 / 我的 / 我的仓库 / 创作者主页都不再是 Tab 页 —— 前两页是横屏独立页
 *    （从大厅入口进出），后两页跟着走。撤掉底栏之后那 56px 不再让：这几页的根自己按
 *    `h-[100dvh]` 排满屏、底边只用 `env(safe-area-inset-bottom)` 避开系统手势条
 *    （各页根上的类名写着数值与原因）。 */
function TabLayout() {
  return (
    <div className="min-h-full" style={{ paddingBottom: "var(--tabbar-h)" }}>
      <Outlet />
      <TabBar />
    </div>
  );
}

/** 屏幕方向看门人：除工坊外全锁竖屏（逻辑在 hooks/useOrientationLock） */
function OrientationGuard() {
  useOrientationLock();
  return null;
}

/**
 * 启动时查一次有没有新版（只在自己发出去的侧载包里，见 data/appUpdate）。
 *
 * ★ 延后 3 秒再查：开屏那几秒 CPU 和网络都在抢着装作品库、拉首页第一条视频的流，
 *   这时候插一发下载清单只会让首屏更慢；而"有新版"这件事晚三秒说完全不影响。
 * ★ 查不到一律安静收场（没网、清单还没发都会走到这儿）。手动检查那条路
 *   （设置页）才会把失败原因显示出来 —— 两种场景对"安静"的容忍度不一样。
 * ★ 强制更新（清单的 minVersionCode，2026-10-10）**只**从这里弹：那一版不认「以后再说」的记录、弹层关不掉（onClose 不会被调到，
 *   见 components/UpdateSheet 文件头 ★★）。它挂在 <Routes> 外面，安卓返回键退的是底下那一页，退不掉它。
 *   设置页「检查更新」查到强制的那一版也交到这里来画（data/appUpdate.raiseForcedUpdate 的 ★）—— 画在设置页里的话，返回键连页带弹层一起退掉。
 *   ⚠ 自动检查只在冷启动查一次（延后 3 秒那一发）：App 一直开着时清单上调了 minVersionCode，要等下一次冷启动（或人去设置页点「检查更新」）才弹 ——
 *   服务端**不会**替这里拦：请求头 X-App-Version 只进服务端日志、不做任何放行判断（头是客户端写的，谁都能伪造；
 *   2.62 及以前的包也不发它），见 docs/api-contract.md「请求头 X-App-Version」。拦老包的只有这一张弹层自己。
 */
function UpdateGate() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [closed, setClosed] = useState(false);
  const forced = useSyncExternalStore(subscribeForcedUpdate, forcedUpdate);
  useEffect(() => {
    const t = setTimeout(() => {
      void checkUpdateForPrompt().then((r) => {
        if (r && isMandatory(r)) raiseForcedUpdate(r);
        else setInfo(r);
      });
    }, 3000);
    return () => clearTimeout(t);
  }, []);
  // 强制的那一版压过普通提示；它的 onClose 永远不会被调到（UpdateSheet 里强制时没有任何关的出口）
  if (forced) return <UpdateSheet info={forced} onClose={() => {}} />;
  if (!info || closed) return null;
  return <UpdateSheet info={info} onClose={() => setClosed(true)} />;
}

/**
 * 协议补签门（2026-08-28）：已登录、但本机没有当前版本协议同意记录的人，开屏补一次。
 *
 * ★ 为什么不能只靠登录页那道勾选门：已登录的存量用户、QQ 深链自动登录回来的用户
 *   都**不经过登录页**；协议更新（TERMS_UPDATED 变了）后也只有这里能触达他们。
 * ★ 点背景**不关**：这张卡只有两个出口，都得明确表态（同意 / 不同意并退出登录）。
 *   误触背景就把人登出是事故；不同意也只退登录态、不拦浏览——首页本来就能逛。
 * ★ 全文小窗渲染在门后面（同 z 的 portal 后挂载者在上），从卡里点《用户协议》
 *   能在其上层展开，与登录页那张「同意并继续」卡同一套关系。
 */
function TermsGate() {
  const user = useCurrentUser();
  const navigate = useNavigate();
  // 同意/退出都不改本组件的 props，靠这个空 bump 让 termsAccepted() 重新求值
  const [, bump] = useState(0);
  const [viewDoc, setViewDoc] = useState<AgreementId | null>(null);
  if (!user || termsAccepted(user.id)) return null;
  return (
    <>
      {createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
          <div className="w-full max-w-xs rounded-2xl border border-slate-700 bg-ink p-4">
            <h3 className="text-sm font-bold text-slate-100">
              <Trans>用户协议与隐私政策</Trans>
            </h3>
            {/* 整句一条、两颗按钮包在句子里面（英文语序不同），与登录页那张「同意并继续」卡同一个形状 */}
            <div className="mt-2 text-xs leading-relaxed text-slate-400">
              <Trans>
                继续使用前，请阅读并同意
                <button onClick={() => setViewDoc("terms")} className="text-brand">
                  《用户协议》
                </button>
                与
                <button onClick={() => setViewDoc("privacy")} className="text-brand">
                  《隐私政策》
                </button>
                。
              </Trans>
            </div>
            <button
              onClick={() => {
                recordTermsAccepted(user.id);
                bump((n) => n + 1);
              }}
              className="mt-4 w-full rounded-xl bg-brand py-2.5 text-sm font-bold text-ink"
            >
              <Trans>同意并继续</Trans>
            </button>
            <button
              onClick={() => {
                // 还有花钱的活在跑就先不退（见 studio/signOutGuard）；门还摆着，等跑完再来表态
                const why = signOutBlocker();
                if (why) {
                  showToast(why, 4500); // 整句说清要等什么，默认那 1.8 秒读不完
                  return;
                }
                signOut();
                bump((n) => n + 1);
                // 阶段 2：退出后回启动页的登录窗口（不是竖屏首页）；启动入口关掉时保持原行为
                navigate(isGameBoot() ? "/start" : "/", { replace: true });
              }}
              className="mt-2 w-full py-1.5 text-center text-[11px] text-slate-500"
            >
              <Trans>不同意，退出登录</Trans>
            </button>
          </div>
        </div>,
        document.body,
      )}
      {viewDoc && (
        <InfoDialog title={AGREEMENTS[viewDoc].title} onClose={() => setViewDoc(null)}>
          {AGREEMENTS[viewDoc].body}
        </InfoDialog>
      )}
    </>
  );
}

/**
 * 需要登录的路由：**确定**没登录才跳登录页并带回跳地址。
 *
 * ★★ 判据是 authState() 的三态，不是 `!user`（2026-08-20 真机报的 bug）：
 *   冷启动后立刻点底栏 ➕ 会弹出登录页，而那个人明明登录着 —— 退出去点「我的」，
 *   头像昵称钱包全在，再点 ➕ 就正常了。原因是那一刻会话还在水合／联网自愈，
 *   `currentUser()` 是 null，而 `!user` 把「还不知道」和「确定没登录」判成了同一件事。
 *   对用户来说那不是一次加载，是**「我被登出了」**。
 * ★ pending 时给加载态而不是放行：放行的话页面会拿着一个空账号库往下跑
 *   （myCards() 返回空、扣费判余额不足…），那是另一种更难懂的坏。
 * ★ 这是全 app **唯一**的一处硬登录墙（铁律六）：底栏 ➕ 那类入口只管 navigate，
 *   不许自己再判一遍 —— 判两遍就必然有一遍先跑。
 */
function RequireAuth({ children }: { children: React.ReactNode }) {
  const auth = useAuthState();
  const loc = useLocation();
  if (auth === "pending") return <AuthPending />;
  // ★ 回跳地址连 query 一起带：/support?tab=tickets&ticket=…、/me?wallet=1、/tutor/new?course=… 登录一圈回来要落在同一屏上
  //   （LoginPage 的 next 经 useSearchParams 解码后原样 navigate，带 ? 的地址走得通；个人页的关注键是同一写法）
  if (auth === "out") {
    // ★ 阶段 2：游戏启动时，「没登录被弹回来」的落点是启动页的登录窗口（/start）——
    //   那里有游客入口；回跳地址照旧连 query 一起带。启动入口关掉时仍是原来的 /login。
    const to = `/login?next=${encodeURIComponent(`${loc.pathname}${loc.search}`)}`;
    return <Navigate to={isGameBoot() ? `/start?next=${encodeURIComponent(`${loc.pathname}${loc.search}`)}` : to} replace />;
  }
  return <>{children}</>;
}

/**
 * 游客能力位探针（2026-11-29，主人收紧游客权限）。
 *
 * ★★ 为什么挂在 App 根而不是启动页：冷启动可能直接落在任何一页（深链、分享链接、底栏 Tab、
 *   启动入口关掉时的 `/`），`/start` 不一定被走到；而"游客能不能玩 / 能不能生成"必须在
 *   第一屏就有结论。这里在"已登录 + 是游客"时问一次 GET /api/auth/capabilities
 *   （data/guestCaps 单飞 + 节流），把 guestPlay / guestAi / guestTickets / guestWallet
 *   落进规则层（data/guest.guestAllows 一处判）。
 * ★ 退出登录 / 换账号当场作废：不拿上一个人的服务器结论决定这个人能做什么。
 * ★ 正式账号不占这次请求：它们的能力不看游客那四位（isGuest 为假时一次都不发）。
 */
function GuestCapsProbe() {
  const auth = useAuthState();
  const user = useCurrentUser();
  const guest = user?.guest === true;
  useEffect(() => {
    if (auth !== "in") {
      resetGuestCaps();
      return;
    }
    if (guest) void refreshGuestCaps();
  }, [auth, guest]);
  return null;
}

/**
 * 「正式账号才成立」的页面（生成 / 售卖 / 编辑 / AI 服务）：没登录先登录 → 游客整页说明 → 真页。
 * ★ 2026-11-29 主人收紧游客权限后新加：这些页面游客能直达（底栏 ➕ / 深链 / 分享链接），
 *   而它们的第一个动作必然 403（服务端 GUEST_FORBIDDEN），所以在**路由这一层**就换成说明页。
 * ★ 创意工坊与它的「我的仓库」不套 RequireAuth（不登录也能逛），但游客同样被拦：
 *   那一页今天是"造内容 / 买东西"的地方（主人点名"游客不能进商店"）。
 */
function fullOnly(el: React.ReactNode) {
  return (
    <RequireAuth>
      <RequireFullAccount>{el}</RequireFullAccount>
    </RequireAuth>
  );
}

export default function App() {
  // ★ 多语言：根组件订阅当前语言。切换语言时它重渲、并在渲染里重建整棵子树的元素 —— 整棵树自顶向下重渲
  //   （不重挂：状态与在途 Promise 都保留）。不订阅的话，只有自己调了 useLingui / <Trans> 的组件跟着换，
  //   渲染时调 .ts 助手（errText、relativeTime、显示字典）的组件停在旧语言，界面半中半英且零报错（方案 §5.4）。
  useLingui();
  // 路由级渲染边界按 pathname 复位（components/ErrorBoundary）：hook 排在早退之前（CLAUDE.md 坑表「hook 写在早退之后」）
  const loc = useLocation();
  // 数据层是 IndexedDB（异步）：装载完成前不渲染路由，避免各页读到空库。
  // null = 还在装；[] = 可以进（局部没读出来的库各自在用到它的那一屏说）；非空 = 核心库没打开，整页拦。
  // ★ 拦哪几样、为什么，只在 data/boot 一处（铁律六），别在别处再写一道开机闸
  const [boot, setBoot] = useState<BootFailure[] | null>(null);
  const load = useCallback(() => {
    setBoot(null);
    // ★ bootData 按构造不会 reject（allSettled + 兜底 catch），这里的 void 吞不掉任何东西
    void bootData().then(setBoot);
  }, []);
  useEffect(load, [load]);
  // 失败上报（humble-delivery-4）：window 的 error / unhandledrejection 只在 App 根挂一次（幂等），只带错误类型名 —— 实现与「发不发」都在 data/clientEvents
  useEffect(installGlobalFailureHooks, []);

  if (!boot) {
    // ★ 阶段 2：开机闸这一段也按「游戏式加载页」画（与 /start 的加载页同一份 BootScreen），
    //   不再是一句「正在打开作品库…」。横屏方向的主人照旧是 hooks/useOrientationLock，
    //   这里也要挂上：冷启动第一屏就该是横的（/start 在 LANDSCAPE_ROUTES 里），
    //   否则会先在竖屏画一帧加载页、等路由挂载后才转过去（看起来像闪一下）。
    return (
      <>
        <OrientationGuard />
        <BootScreen />
      </>
    );
  }
  if (boot.length > 0) return <BootFailed failures={boot} onRetry={load} />;

  return (
    <>
      {/* 挂在路由树里（需要 useNavigate / useLocation），但不渲染任何东西 */}
      <OauthDeepLinkBridge />
      {/* App 被杀 / 刷新之后回到同一局联机（2026-11-24 轻量重连）：没有记录时它一次请求都不发 */}
      <OnlineResumeGate />
      <OrientationGuard />
      <UpdateGate />
      <PlayPurchaseSweep />
      {/* 游客能力位（guestPlay / guestAi / guestTickets / guestWallet）：已登录且是游客时问一次服务端，
          结论落进 data/guest 的规则层。2026-11-29 主人收紧游客权限（见 data/guest 头部的 ★★） */}
      <GuestCapsProbe />
      <TermsGate />
      {/* 本机数据库被系统判为损坏、清空重建过：开机如实说一次（data/db 的 noteDataLoss ★★） */}
      <DataLossNotice />
      {/* 新手引导的遮罩。★ 必须在 <Routes> **外面**：每一页自己的根容器多半是
          `fixed inset-0`（首页/创作页/剪辑页/工作流页），挂在里面会跟着路由卸载，
          而遮罩要能盖住任何一页。弹哪一份由每一屏自己 useAutoGuide 声明。 */}
      <GuideGate />
      {/* 出片状态胶囊：生成期间人不在 /flow 时显示进度，出完显示"回去继续"的通知。
          与 GuideGate 同一条理由挂在 Routes 外面（要盖住任何一页，不随路由卸载） */}
      <GenerationPill />
      {/* 大厅 → 竖屏页面之后的返回层（2026-11-29，App 转向 阶段 1）：不渲染任何东西，
          只在那三条竖屏路由上把安卓返回键交给"回大厅"（见 studio/game/ui/LobbyReturnGate） */}
      <LobbyReturnGate />
      {/* 游客受限入口的统一提示卡（阶段 2）：发布 / 关注评论 / 充值 被挡时由各自的入口
          调 data/guestGate.blockedForGuest，卡片在这里画（挂 Routes 外面，任何一页都盖得住） */}
      <GuestGateHost />
      <Toast />
      {/* 路由级渲染边界（2026-10-15）：一页抛错只换掉那一页，顶上的胶囊 / 轻提示 / 引导与各 store 都还在；
          换路由自动复位。3D 桌面、导演台、工作流画布各自再包一层，坏了只重挂那一块（理由见 ErrorBoundary 文件头） */}
      <ErrorBoundary full resetKey={loc.pathname}>
      <Routes>
      <Route element={<TabLayout />}>
        <Route path="/" element={<FeedPage />} />
        <Route path="/discover" element={<DiscoverPage />} />
      </Route>
      {/* ★★ 2026-11-29（底栏收窄）：创意工坊 / 我的 / 我的仓库 / 创作者主页移出 TabLayout。
          底栏现在只回答「首页 / 分区」两条竖屏路由；这三件事都由大厅入口承担 ——
          看视频（/）、创意工坊（/workshop）、我的（/me），从大厅进来、用 PageHeader 的
          返回箭头或安卓返回键回大厅（studio/game/ui/LobbyReturnGate 一行没动）。
          没挂在 TabLayout 上就没有 `padding-bottom: var(--tabbar-h)`：页面自己排满 100dvh，
          底部只让出系统手势条（见各页根上的 env(safe-area-inset-bottom)）。
          创作者主页（/user/:id、/u/:author，以下两条与 /me 同一个 ProfilePage）也跟着撤：
          它本质是「翻别人的我的页」，底栏留两格只会让人以为还能切回工坊/我的。
          ★ 这几页仍然**不做硬登录墙**：未登录时页面自己显示软提示（与底栏还在时一致），
            硬弹到登录页会让大厅的一个入口变成「点进去就出不来」。
          ★ 2026-11-29（收紧游客权限）：创意工坊今天是「造内容 / 逛市场」的地方，
            游客整页换成说明（主人点名"游客不能进商店"）；未登录的访问照旧能逛。 */}
      <Route path="/workshop" element={<RequireFullAccount><WorkshopPage /></RequireFullAccount>} />
      <Route path="/workshop/mine" element={<RequireFullAccount><WorkshopMinePage /></RequireFullAccount>} />
      <Route path="/me" element={<ProfilePage />} />
      {/* 创作者主页（首页点头像进的就是它）。与 /me 同一个组件——是不是我自己由组件判断。
          ★★ 两条路由指向同一个组件，**身份以 id 那条为准**：
            /user/:id  新路径。展示名可变、可重名，拿它当身份必然出错（两个同名的人
                       只能进到其中一个；老服务端不返回 displayName 时退回的 username
                       与任何一条缓存作品都对不上，于是静默进错人的主页）。
            /u/:author 老路径，**必须留着**：分享出去的链接、老包缓存、已经发出去的
                       评论里都还带着它。ProfilePage 会先拿名字去登记处反查 id，
                       查得到就当 id 那条用。 */}
      <Route path="/user/:userId" element={<ProfilePage />} />
      <Route path="/u/:author" element={<ProfilePage />} />
      <Route path="/login" element={<LoginPage />} />
      {/* 游戏启动页（阶段 2）：加载 → 登录/注册窗口（游客优先）→ 直接进大厅。
          ★ 不套 RequireAuth（它本身就是"还没登录"时要去的地方）；也不进 TabLayout（没有底栏）。
          ★ 启动入口开关（data/bootEntry）关掉之后这一页仍然存在、可直达，只是不再被当成默认入口
            —— 与 /login 一样"存在但不主动去"。 */}
      <Route path="/start" element={<StartPage />} />
      {/* 第三方登录的 web 回程（原生端走自定义 scheme，不经过这条路由） */}
      <Route path="/oauth/callback" element={<OauthCallbackPage />} />
      {/* 设置系：/settings 只是入口列表，单功能子页各占一条路由（2026-08-27 拆分）。
          ★ 全部套 RequireAuth（2026-08-28 改）：拆分前的老写法是页面自己在 render 里
            navigate 去登录页——而 navigate 本质是 setState，渲染期间调用会被 React
            丢弃，真机实测未登录直开 /settings 就是白屏卡死、hash 不动。
            RequireAuth 用 <Navigate> 声明式跳转没有这个问题，还自带当前路径回跳。 */}
      <Route path="/settings" element={<RequireAuth><SettingsPage /></RequireAuth>} />
      <Route path="/settings/profile" element={<RequireAuth><SettingsProfilePage /></RequireAuth>} />
      <Route path="/settings/voice" element={<RequireAuth><SettingsVoicePage /></RequireAuth>} />
      <Route path="/settings/quality" element={<RequireAuth><SettingsQualityPage /></RequireAuth>} />
      <Route path="/settings/storage" element={<RequireAuth><SettingsStoragePage /></RequireAuth>} />
      <Route path="/settings/blocked" element={<RequireAuth><SettingsBlockedPage /></RequireAuth>} />
      <Route path="/settings/deactivate" element={<RequireAuth><SettingsDeactivatePage /></RequireAuth>} />
      {/* 管理后台。全屏推入页，入口在设置页（非管理员看不见那一行）。
          ★★ 两道门缺一不可：RequireAuth 管"没登录"（带 next 回跳），
            AdminPage 自己管"登录了但不是管理员" —— 直接输 hash 进来会看到一句
            能读懂的解释 + 返回首页，**不是白屏、也不是不声不响地跳走**。
          ★ 真正的门在服务端（requireRole("admin")）；这两道只决定看不看得见。 */}
      <Route
        path="/admin"
        element={
          <RequireAuth>
            <AdminPage />
          </RequireAuth>
        }
      />
      {/* 通知：与 /settings 一样是**全屏推入**页，不进 TabLayout。
          ★ 刻意不给底栏加第六格：TabBar 是五格，而底缘那 100px 里进度条 / 时长文字 /
            右侧栏 / 看板娘的位置是互相咬着算出来的（CLAUDE.md 有整段说明），
            动底栏等于把那几个数全部重算。入口放在个人页顶栏的铃铛上。 */}
      <Route
        path="/notifications"
        element={
          <RequireAuth>
            <NotificationsPage />
          </RequireAuth>
        }
      />
      <Route path="/video/:id" element={<VideoRoute />} />
      {/* 制作过程（公开配方，2026-10-02）：作者公开了才有内容；不套 RequireAuth —— 看是公开的，「做同款」跳 /flow 时那边的 RequireAuth 自然接住 */}
      <Route path="/video/:id/recipe" element={<RecipePage />} />
      <Route path="/card/:id" element={<CardDetailPage />} />
      {/* 自己传图做卡片（入口在创意工坊）。★ 路径刻意**不**挂在 /card/ 下面：
          `/card/new` 与 `/card/:id` 只靠路由排序分胜负，哪天有人真铸出一张 id 为
          "new" 的卡就会撞车。全屏推入页，不进 TabLayout（与 /publish 同形态）。
          ★ RequireAuth：这一页的终点是 addCards，而它在没有登录用户时**静默返回空**，
            不拦的话直接输 hash 进来会走到最后一步才发现"卡没了"。 */}
      <Route
        path="/custom-card"
        element={fullOnly(<CustomCardPage />)}
      />
      {/* 草稿箱整页（2026-08-29）。不设登录墙：草稿是这台设备的 IndexedDB，与账号无关 */}
      <Route path="/drafts" element={<DraftsPage />} />
      <Route path="/deck/:id" element={<DeckDetailPage />} />
      <Route path="/template/:id" element={<TemplateDetailPage />} />
      <Route path="/templates" element={<TemplateMarketPage />} />
      {/* ★ 2026-11-29（收紧游客权限）：/create 这一屏三扇门全都是"生成内容"，
          游客进来整页换成说明（判据 data/guest.guestAllows，页面见 components/auth/GuestDenied）。 */}
      <Route
        path="/create"
        element={fullOnly(<CreatePage />)}
      />
      {/* ★★ 大厅（/studio）**对游客关闭**（2026-11-29 主人拍板「游客登录后直接落竖屏首页，不进大厅」）：
          GuestLobbyGate 在挂载 StudioPage **之前**把游客送回 `/` 并轻提示一句（不在 3D 挂起来之后拦，
          那要白等 ~6 s）。任何入口（三入口的深链、直输 /studio、`?lobby=1`、分享链接）都走这一道闸。
          ★ 正式账号照旧：进来就是 3D 工坊桌面 / 大厅，一个字节都没动。
          ★ 游客的升级入口不在这里 —— 竖屏首页右上角那颗胶囊（pages/FeedPage）。 */}
      <Route
        path="/studio"
        element={
          <RequireAuth>
            <GuestLobbyGate>
              <StudioPage />
            </GuestLobbyGate>
          </RequireAuth>
        }
      />
      {/* 简约模式：一步一屏的向导（2026-08-23 从 /flow 独立出来） */}
      <Route
        path="/simple"
        element={fullOnly(<SimpleModePage />)}
      />
      {/* 快速模式：从一句想法到成片的流水线向导（2026-11-16，docs/quick-mode-design.md） */}
      <Route
        path="/quick"
        element={fullOnly(<QuickModePage />)}
      />
      <Route
        path="/flow"
        element={fullOnly(<FlowPage />)}
      />
      <Route
        path="/cut"
        element={fullOnly(<CutPage />)}
      />
      {/* 视频编辑页（白模 V2）：一个页面两种模式——作者的「选段 + 裁掉水印」与
          套用者的「给人偶挂卡」。全屏推入页，不进 TabLayout（与 /cut 同形态）。
          ★ 入参/出参走 location.state（形状见 VideoEditorPage 顶部注释），页面自己
            按形状验收：拿不到入参时显示一句能读懂的解释 + 回首页，不是白屏。
          ★ RequireAuth：两种模式的终点都要登录才成立——白模化打的是 requireAuth 的
            blockoutize 端点，挂卡读的是**本账号**的素材库（未登录时 myCards 返回空，
            不拦的话直接输 hash 进来会看到一个"我的卡都没了"的空列表）。 */}
      <Route
        path="/video-editor"
        element={fullOnly(<VideoEditorPage />)}
      />
      <Route
        path="/publish"
        element={
          <RequireAuth>
            <PublishPage />
          </RequireAuth>
        }
      />
      <Route
        path="/edit/:id"
        element={fullOnly(<EditPage />)}
      />
      {/* AI 客服（看板娘数字人 + 转人工工单）：全屏推入页，入口在个人页顶栏耳机图标与设置页。
          服务端 /api/support/chat 本身就要求登录，这里套 RequireAuth 让未登录的人先去登录再回来。 */}
      <Route
        path="/support"
        element={fullOnly(<SupportPage />)}
      />
      {/* 数字人的形象 / 人格市场：入口在客服页顶栏那一列小键（与设置页）。设置接口 /api/companion/settings 要登录 */}
      <Route
        path="/support/models"
        element={fullOnly(<SupportModelsPage />)}
      />
      <Route
        path="/support/personas"
        element={fullOnly(<SupportPersonasPage />)}
      />
      {/* 创作中心（2026-09-07）：三扇门 + 两个向导。入口在客服页顶栏那一列小键的第四颗与设置页。
          三条都要登录 —— 建模型 / 建人格 / 列「我的作品」在服务端全是 requireAuth，
          不套 RequireAuth 的话未登录的人会走到向导最后一步才吃 401，前面填的全白填。 */}
      <Route
        path="/support/create"
        element={fullOnly(<SupportCreatePage />)}
      />
      <Route
        path="/support/models/new"
        element={fullOnly(<SupportModelNewPage />)}
      />
      <Route
        path="/support/personas/new"
        element={fullOnly(<SupportPersonaNewPage />)}
      />
      {/* 启梦老师（2026-09-29 M4，tutor 仓 docs/06 §6）：课程列表 / 在 App 里上课 / 用 md·txt 建课。三条都套 RequireAuth
          （服务端 /api/tutor 全线 requireAuth；判据是 RequireAuth 里的 authState 三态，不是 !user —— CLAUDE.md 坑表）。
          离线模式（API_BASE 为空）里页面进门就整句说「需要联网」，教学记录是服务端真相、不进 IndexedDB */}
      {/* ★ 2026-11-29：上课要花 token、建课是生成内容 —— 游客整页换成说明，一次请求都不发。 */}
      <Route path="/tutor" element={fullOnly(<TutorHomePage />)} />
      <Route path="/tutor/new" element={fullOnly(<TutorNewPage />)} />
      <Route path="/tutor/run/:id" element={fullOnly(<TutorRunPage />)} />
      <Route path="*" element={<Navigate to={isGameBoot() ? "/start" : "/"} replace />} />
      </Routes>
      </ErrorBoundary>
    </>
  );
}
