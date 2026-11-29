// 启动页（2026-11-29，App 转向 阶段 2）：**游戏式加载 → 登录/注册窗口 → 落点看身份**。
//
// 流程（设计正本 docs/app-pivot-plan.md §C2；落点在 2026-11-29 由主人改口，见 docs/app-pivot-phase2.md §13）：
//   空 hash 冷启动 → main.tsx 改写到 /start（启动入口开关 game 时）→
//     ① 加载页（BootScreen：品牌 / 看板娘 / 进度；最短 1.5s，等会话水合最多 4.5s）
//     ② 会话结论：
//        · 已登录正式账号 → replace 到 /studio?lobby=1
//        · 已登录**游客** → replace 到 /（竖屏视频流；大厅对游客关闭）
//        · 未登录 → 登录/注册窗口（游客优先；密码 / 邮箱验证码 / 手机 / 第三方照旧）
//     ③ 正式登录成功 → 大厅；游客登录成功 → 竖屏首页
//   `?upgrade=1`：游客从「升级为正式账号」进来 → 窗口右侧是 GuestUpgradePanel（绑定同 id）；
//     **绑定成功 → 直接进大厅**（主人：别让刚升级的人自己去找）。
//   `?next=`：从 RequireAuth / 游客提示卡带回来的原地址，**正式账号**登录成功后落回去；
//     游客不认它（landingAfterSignIn 的 ★）。
// ★ 落点判据只有 data/bootEntry.landingAfterSignIn 一处（游客 / 正式 / 升级收尾都问它）。
//
// ★ 加载页与登录窗口**都是横屏**：钩子在 hooks/useOrientationLock（/start 在 LANDSCAPE_ROUTES 里），
//   这里不自己碰方向 API（铁律：方向只有一个主人）。
// ★ 不闪首页：main.tsx 在 render **之前**就把空 hash 改成 /start；已登录的人这一页只出现
//   加载页那 1.5s，然后直接横屏大厅 —— 全程没有竖屏 FeedPage。
// ★ 第三方登录回程：App 根上的 OauthDeepLinkBridge 认 /start（data/oauthState.loginNextOf），
//   成功后 navigate("/start")，由下面的 effect 把人送进大厅（页面不重挂也没关系）。
// ★ 协议：游客进入前必须勾选（与正式登录同一份 data/agreements）；勾了的那一下归给刚建好的 id。
// ★ 失败要说话：游客创建失败把原因摆在按钮下面（不静默退成本机游客 —— 用户会以为联机可用）。
import { useEffect, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useNavigate, useSearchParams } from "react-router";
import ConfirmDialog from "../components/ConfirmDialog";
import BootScreen from "../components/BootScreen";
import AuthPanel from "../components/auth/AuthPanel";
import GuestUpgradePanel from "../components/auth/GuestUpgradePanel";
import { GAME_BOOT_HOME, landingAfterSignIn, upgradeBackHome } from "../data/bootEntry";
import { useAuthState } from "../hooks/useAccount";
import { startGuest, authState, isGuest, isRemoteMode } from "../data/account";
import { fetchCapabilities, type AuthCapabilities } from "../api/auth";
import { recordTermsAccepted, termsPendingAccepted } from "../data/agreements";
import { setGuestEntryAvailable } from "../data/guestGate";
import { applyGuestCaps, refreshGuestCaps } from "../data/guestCaps";
import { showToast } from "../data/toast";

/** 加载页最短展示：再快的热启动也让人看清"这是游戏启动"（且给启动动画一个可截图的窗口） */
const MIN_LOAD_MS = 1500;
/** 会话水合的等待上限：等不到结论就不再转圈，按未登录处理（authState 的 pending 有界，见 data/account） */
const PENDING_MAX_MS = 4500;

export default function StartPage() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const upgrade = params.get("upgrade") === "1";
  /** 带回来的原地址（可能为空；正式账号登录后落回去、游客不认它 —— 见 landingAfterSignIn） */
  const nextParam = params.get("next");
  /** 表单层缺省的「去哪」：正式账号 = 大厅，升级窗口 = 回首页（取消 / 绑定接口不可用时） */
  const next = upgrade ? upgradeBackHome(nextParam) : nextParam || GAME_BOOT_HOME;
  /** 升级成功之后的落点：主人点名「绑定完直接进大厅」，不是回首页 */
  const upgradedHome = GAME_BOOT_HOME;
  const auth = useAuthState();
  const remote = isRemoteMode();

  /** loading = 游戏加载页；auth = 登录/注册窗口 */
  const [phase, setPhase] = useState<"loading" | "auth">("loading");
  const [elapsed, setElapsed] = useState(0);
  const [hold, setHold] = useState<number | null>(null);
  const [caps, setCaps] = useState<AuthCapabilities | null>(null);
  const [capsDone, setCapsDone] = useState(!remote);

  // ── 协议与游客 ──────────────────────────────────────────────
  const [agreed, setAgreed] = useState(() => termsPendingAccepted());
  const [pendingGuest, setPendingGuest] = useState(false);
  const [guestBusy, setGuestBusy] = useState(false);
  const [guestErr, setGuestErr] = useState("");

  // 这台服务端有没有游客能力位（离线时缺省可用：走本机游客）
  useEffect(() => {
    if (!remote) {
      setCapsDone(true);
      setGuestEntryAvailable(true);
      return;
    }
    let alive = true;
    void fetchCapabilities().then((c) => {
      if (!alive) return;
      setCaps(c);
      setCapsDone(true);
      setGuestEntryAvailable(c?.guestEnabled === true);
      // 游客能力位（2026-11-29 收紧）：这一发本来就要问，顺手把 guestPlay / guestAi /
      // guestTickets / guestWallet 落进规则层（data/guest.guestAllows 一处判），
      // 省掉 App 根 GuestCapsProbe 再多发一次（它自己有单飞 + 节流，这里落地之后就不会再问）
      applyGuestCaps(c);
    });
    return () => {
      alive = false;
    };
  }, [remote]);

  // 加载页计时（只在 loading 阶段跑；进窗口后停掉，不空转 rAF）
  useEffect(() => {
    if (phase !== "loading") return;
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      setElapsed(now - start);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  const timeReady = elapsed >= MIN_LOAD_MS;
  const pendingTimeout = elapsed >= PENDING_MAX_MS;
  const sessionReady = auth !== "pending" || pendingTimeout;

  // 加载页 → 窗口 / 落点：时间到了、会话也有结论了（或等超时）才走
  useEffect(() => {
    if (phase !== "loading" || hold !== null) return;
    if (!timeReady || !sessionReady) return;
    const id = setTimeout(() => {
      if (upgrade) {
        setPhase("auth");
        return;
      }
      if (auth === "in") {
        // ★ 正式账号进大厅、游客进竖屏首页：判据只有 landingAfterSignIn（bootEntry）
        navigate(landingAfterSignIn(isGuest(), nextParam), { replace: true });
        return;
      }
      setPhase("auth");
    }, 200);
    return () => clearTimeout(id);
  }, [phase, hold, timeReady, sessionReady, auth, upgrade, nextParam, navigate]);

  // 会话在登录窗口里变成"已登录"（第三方回程 / 别处登录）：按身份落到大厅或竖屏首页
  useEffect(() => {
    if (phase !== "auth" || upgrade) return;
    if (auth === "in") navigate(landingAfterSignIn(isGuest(), nextParam), { replace: true });
  }, [phase, auth, upgrade, nextParam, navigate]);

  // ── 进度（0..1）：hold 冻结（验收截图用）；到点了先给 1，再换屏 ──
  const shownProgress =
    hold ??
    (phase === "auth"
      ? 1
      : sessionReady && timeReady
        ? 1
        : Math.min(0.96, 0.04 + (elapsed / MIN_LOAD_MS) * 0.82));

  const guestKnown = !remote || capsDone;
  const guestAvailable = !remote || caps?.guestEnabled === true;

  const runGuest = () => {
    if (guestBusy) return;
    setGuestBusy(true);
    setGuestErr("");
    void startGuest().then((out) => {
      if (!out.ok) {
        setGuestErr(out.why);
        setGuestBusy(false);
        return;
      }
      if (out.created) {
        // created = 服务端这一次新建了匿名账号且本机以前来过 → 旧游客过期了。如实说一句。
        showToast(t`上一个游客身份已过期，已经为你建了一个新的游客账号；旧数据找不回了`, 7000);
      }
      // ★ 2026-11-29（收紧游客权限）：能力位以服务端为准 —— 建号这一刻再问一次（force），
      //   用的不是"打开启动窗口那一刻"那份（中间可能刚改过开关）。问不到 = 本机规则（不能玩）。
      void refreshGuestCaps(true);
      // ★ 游客一律落竖屏视频首页（主人拍板）：不认 next（见 bootEntry.landingAfterSignIn）
      navigate(landingAfterSignIn(true, nextParam), { replace: true });
    });
  };

  const onGuestClick = () => {
    if (guestBusy) return;
    // 协议勾选门：与正式登录同一个「同意并继续」卡（用户不用去别处再勾一次）
    if (!agreed || !termsPendingAccepted()) {
      setPendingGuest(true);
      return;
    }
    runGuest();
  };

  // DEV / 验收钩子（与 __lobbyUi / __studio 同一把开关；debug 包靠 localStorage gsAcceptDebug=1 打开）
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const progressRef = useRef(shownProgress);
  progressRef.current = shownProgress;
  useEffect(() => {
    const accept =
      import.meta.env.DEV ||
      (typeof localStorage !== "undefined" && localStorage.getItem("gsAcceptDebug") === "1");
    if (!accept) return;
    const w = window as unknown as Record<string, unknown>;
    w.__startUi = {
      /** 冻结加载页进度（截图用；参数就是进度，0~1） */
      hold(p = 0.62) {
        setHold(p);
      },
      /** 放开冻结，接着走 */
      release() {
        setHold(null);
      },
      /** 直接把登录窗口摆出来（不必等最短加载） */
      authWindow() {
        setHold(null);
        setPhase("auth");
      },
      state() {
        return { phase: phaseRef.current, progress: progressRef.current, auth: authState(), guest: isGuest() };
      },
    };
    return () => {
      delete w.__startUi;
    };
  }, []);

  if (phase === "loading") {
    return (
      <BootScreen
        progress={shownProgress}
        error={guestErr || null}
        detail={
          auth === "pending" ? (
            <Trans>正在确认登录状态…</Trans>
          ) : (
            <Trans>正在点亮工坊…</Trans>
          )
        }
      />
    );
  }

  // ── 登录 / 注册窗口 ─────────────────────────────────────────
  return (
    <div
      data-start-screen
      data-start-phase={upgrade ? "upgrade" : "auth"}
      className="fixed inset-0 z-0 flex items-center justify-center overflow-hidden bg-[#070a12] px-3 py-2 text-[#ece4d2]"
    >
      <div aria-hidden className="pointer-events-none absolute inset-0" data-boot-bg />
      <div aria-hidden className="boot-glow pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" />

      <div
        data-login-window
        className="relative flex max-h-[96vh] w-[min(96vw,900px)] overflow-hidden rounded-2xl border border-[#d8b26a]/30 bg-[#0b0f18]/95 shadow-[0_24px_80px_rgba(0,0,0,0.6)] backdrop-blur"
      >
        {/* 左：品牌 + 游客入口（横屏才摆；窄屏时整块收起，右侧照样能登录） */}
        <div className="hidden w-[302px] flex-none flex-col justify-between border-r border-white/10 p-4 min-[560px]:flex">
          <div>
            <div className="boot-eyebrow">IDEAHUB WORKSHOP</div>
            <h1 className="boot-serif mt-1 text-[26px] font-semibold leading-none tracking-[0.12em] text-[#f8efdd]">
              <Trans>启梦</Trans>
            </h1>
            <p className="mt-1.5 text-[10px] tracking-[0.16em] text-[#cdbf9f]/75">
              <Trans>有想法，就是梦想启程的第一步</Trans>
            </p>
          </div>

          {upgrade ? (
            <div className="mt-4">
              <div className="text-sm font-semibold text-[#f8efdd]">
                <Trans>升级为正式账号</Trans>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#cdbf9f]/80">
                <Trans>
                  绑定邮箱或手机号，就能游玩、生成内容、领游戏券与 token 额度、发布作品、关注评论、换设备同步。
                  绑定的还是这个游客账号，进度不用搬。
                </Trans>
              </p>
              <button
                onClick={() => navigate(next, { replace: true })}
                className="mt-3 w-full rounded-xl border border-white/15 py-2.5 text-xs text-slate-300 active:opacity-60"
              >
                <Trans>先继续用游客</Trans>
              </button>
            </div>
          ) : (
            <div className="mt-4">
              {guestKnown && guestAvailable ? (
                <>
                  <button
                    data-guest-button
                    onClick={onGuestClick}
                    disabled={guestBusy}
                    className="w-full rounded-xl bg-[#d8b26a] px-3 py-3 text-left text-[#1a1206] shadow-[0_6px_20px_rgba(216,178,106,0.25)] transition active:scale-[.99] disabled:opacity-60"
                  >
                    <span className="block text-sm font-bold">
                      {guestBusy ? t`正在创建游客身份…` : t`以游客身份开始`}
                    </span>
                    <span className="mt-0.5 block text-[10px] font-medium opacity-75">
                      {t`不用注册，先看视频`}
                    </span>
                  </button>
                  {guestErr && (
                    <p className="mt-2 text-[11px] leading-relaxed text-danger-300">{guestErr}</p>
                  )}
                  <p className="mt-2 text-[10px] leading-relaxed text-[#cdbf9f]/65">
                    <Trans>游客只能浏览视频、把草稿存本机；开局、商店、券与 AI、发布都要正式账号，随时可以绑定。</Trans>
                  </p>
                </>
              ) : !guestKnown ? (
                <p className="text-[11px] text-[#cdbf9f]/70">
                  <Trans>正在确认这台服务器能不能创建游客…</Trans>
                </p>
              ) : (
                <p className="text-[11px] leading-relaxed text-[#cdbf9f]/75">
                  <Trans>
                    这台服务器还没开通游客登录。先用正式账号登录吧 —— 登录后同样直接进大厅。
                  </Trans>
                </p>
              )}
              {guestErr && guestKnown && !guestAvailable && (
                <p className="mt-2 text-[11px] leading-relaxed text-danger-300">{guestErr}</p>
              )}
            </div>
          )}
          <div className="text-[9px] tracking-[0.18em] text-[#cdbf9f]/35">IDEAHUB · 2026</div>
        </div>

        {/* 右：登录表单 / 绑定表单 */}
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-2">
            <div className="text-xs font-semibold tracking-wide text-[#f8efdd]">
              {upgrade ? <Trans>绑定正式账号</Trans> : <Trans>登录 / 注册</Trans>}
            </div>
            {upgrade && (
              <button
                onClick={() => navigate(next, { replace: true })}
                className="text-[11px] text-slate-400 active:opacity-60"
              >
                <Trans>稍后再说</Trans>
              </button>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            {upgrade ? (
              // ★ 绑定成功落大厅（upgradedHome），「先继续用游客 / 稍后再说」回 next（游客进不去大厅）
              <GuestUpgradePanel
                next={next}
                done={upgradedHome}
                onDone={(to) => navigate(to || next, { replace: true })}
              />
            ) : (
              <AuthPanel next={next} onDone={() => navigate(next, { replace: true })} compact />
            )}
            {/* 窄屏（左列收起）时的游客入口：横屏手机不会走到这里，但竖屏开发窗口要能看到 */}
            {!upgrade && guestKnown && guestAvailable && (
              <div className="mt-3 min-[560px]:hidden">
                <button
                  data-guest-button
                  onClick={onGuestClick}
                  disabled={guestBusy}
                  className="w-full rounded-xl bg-[#d8b26a] py-2.5 text-sm font-bold text-[#1a1206] disabled:opacity-60"
                >
                  {guestBusy ? t`正在创建游客身份…` : t`以游客身份开始`}
                </button>
                {guestErr && <p className="mt-1.5 text-[11px] text-danger-300">{guestErr}</p>}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 没勾协议就点了「以游客身份开始」：同一张「同意并继续」卡，点了直接放行 */}
      {pendingGuest && (
        <ConfirmDialog
          title={t`服务协议与隐私政策`}
          confirmLabel={t`同意并开始`}
          onConfirm={() => {
            setAgreed(true);
            recordTermsAccepted();
            setPendingGuest(false);
            runGuest();
          }}
          onClose={() => setPendingGuest(false)}
        >
          <Trans>
            以游客身份开始前，请先阅读并同意《用户协议》与《隐私政策》。
            <br />
            游客身份只在这台设备上，之后可以随时绑定成正式账号。
          </Trans>
        </ConfirmDialog>
      )}
    </div>
  );
}
