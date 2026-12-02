// 登录 / 注册表单 —— 全 app **唯一一份**（2026-11-29，App 转向 阶段 2 从 pages/LoginPage 抽出）。
//
// 两处宿主共用：
//   · pages/LoginPage（独立路由 `/login?next=…`：深链、RequireAuth 弹过来、第三方回程）；
//   · pages/StartPage 的登录/注册窗口（游戏启动页里那张卡）。
// ★ 为什么必须抽出来：阶段 2 的登录窗口要能**在启动页里用**，而原来这 500 行表单与
//   「返回键 / 品牌头 / 先随便逛逛」长在同一个页面组件里。复制一份 = 两种登录体验，
//   验证码冷却、OAuth 深链、协议门槛、错误回显很快就分叉（设计文档 §C2.4 风险 2）。
// ★ 行为逐项保留（对照 LoginPage 抽取前的清单）：
//   密码登录 / 邮箱验证码注册 / 邮箱重置密码 / 手机验证码（能力位为真才摆）/ Google·GitHub
//   （服务端 capabilities 决定）/ QQ·微信（只在 App 壳里）/ 协议勾选门 + 「同意并继续」卡 /
//   ?err= 回程错误（按 location.key 认新回程）/ 离线模式本机账号 / 验证码 60s 冷却。
// ★ 所有登录方式成功后统一走 onDone（给了）或 navigate(next)（缺省）——
//   启动页据此把人送进大厅，登录页据此回 next 那一页。
import { useEffect, useState } from "react";
import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import ConfirmDialog from "../ConfirmDialog";
import InfoDialog from "../InfoDialog";
import Icon from "../Icon";
import { AGREEMENTS, clearPendingTerms, recordTermsAccepted, termsPendingAccepted, type AgreementId } from "../../data/agreements";
import { ApiError } from "../../api/client";
import {
  consumeAuthNotice,
  isRemoteMode,
  registerAccount,
  signIn,
  signInWithOauthToken,
  signInWithPassword,
  signInWithPhoneOtp,
} from "../../data/account";
import {
  emailRegisterStart,
  emailResetStart,
  emailResetVerify,
  fetchCapabilities,
  phoneLoginStart,
  type AuthCapabilities,
} from "../../api/auth";
import { registerFormPlan, registerRequiresOtpOf, retryAfterSecondsOf } from "../../data/registerFlow";
import { startOauth } from "../../utils/oauth";
import { qqLoginSupported, signInWithQQ } from "../../utils/qqLogin";
import { wechatSupported, signInWithWeChat } from "../../utils/wechat";
import BrandIcon, { BRAND_CHIP, brandLabel, type BrandName } from "../BrandIcon";
import OtpCodeField, { AUTH_INPUT, OTP_RESEND_SEC } from "./OtpCodeField";
import { registerErrorText } from "./registerMessages";

type Method = "password" | "email" | "phone";

/** 点了个点不动的第三方按钮时说实话——两家不能用的原因完全不同，别混成一句 */
function deadReason(k: BrandName): string {
  if (k === "qq") return i18n._(msg`QQ 登录要在 App 里用（浏览器中没有 QQ 客户端可以拉起），先用邮箱或手机号登录`);
  return i18n._(msg`微信登录要在 App 里用（浏览器中没有微信客户端可以拉起），先用邮箱或手机号登录`);
}

export interface AuthPanelProps {
  /** 登录成后去哪（缺省 "/"）；给了 onDone 时由 onDone 决定 */
  next?: string;
  /** 登录成功的收尾（启动页用它导航到大厅；不给 = navigate(next)） */
  onDone?: () => void;
  /** 紧凑档：嵌在启动页的登录窗口里时用（间距更紧、不摆「先随便逛逛」与底部说明） */
  compact?: boolean;
  /** 摆不摆「先随便逛逛」那颗出口（登录页摆、启动页不摆：启动页的出口是游客按钮） */
  showBrowseLink?: boolean;
}

export default function AuthPanel({ next = "/", onDone, compact = false, showBrowseLink }: AuthPanelProps) {
  const remote = isRemoteMode();
  const navigate = useNavigate();
  const { t } = useLingui();
  const [params] = useSearchParams();
  const browse = showBrowseLink ?? !compact;

  const [caps, setCaps] = useState<AuthCapabilities | null>(null);
  const [capsLoading, setCapsLoading] = useState(remote);
  const [method, setMethod] = useState<Method>("password");
  // 第三方登录失败时 OauthDeepLinkBridge 会把原因塞在 ?err= 里送回本页——
  // 不接住的话，用户从浏览器回到 App 只会看到一个"莫名其妙又回到登录页"。
  // consumeAuthNotice 是另一条来路：登录态被服务端终止（目前只有封禁）时
  // adoptFromToken 存下的原因 —— 被封的用户"莫名其妙变成未登录"来到这一页，
  // 开屏就该看到为什么（铁律八）。读一次即清。
  const [err, setErr] = useState(() => params.get("err") || consumeAuthNotice());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  // ★ ?err= 要跟着地址走，不能只在挂载时读一次（2026-10-19 发版后验证在模拟器上复现）：人就站在登录页点 GitHub、
  //   在浏览器里失败或取消，深链回来时 OauthDeepLinkBridge 在**同一路由**上 replace 到 /login?err=… —— 登录页不会重新挂载、
  //   ErrorBoundary 按 pathname 复位也不动它，useState 的初始值早用掉了：屏幕上一个字都没有；连续失败两次，显示的还是上一次那句。
  //   按 location.key 认「来了一次新的回程」：每次 navigate（含 replace 到一模一样的地址）都会换一个 key，所以同一句话第二次回来也照样上屏。
  //   只在地址里**有** err 时才写 —— 没有的时候不动，别把挂载时 consumeAuthNotice 那条来路（读一次即清）冲掉。
  const loc = useLocation();
  useEffect(() => {
    const e = params.get("err");
    if (e) setErr(e);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只认「换了一次地址」：params 跟着 loc 一起变，放进来也不会多一次有意义的触发
  }, [loc.key]);

  // ── 用户协议勾选门（2026-08-28）────────────────────────────────
  // 文本只有 data/agreements 一份（铁律六）。
  // ★ 默认**不勾**（2026-09-18）：原来「这台设备上有人同意过」就默认勾上 —— 换一个人来登录，他没点过任何东西
  //   就「同意」了。现在只有这一次登录页上勾过、还没登录成的那一下还在时才默认勾上（见 agreements 那段 ★★）。
  const [agreed, setAgreed] = useState(() => termsPendingAccepted());
  /** 看哪份全文（登录页只放协议与隐私两份；AIGC 须知在发布页与设置页） */
  const [viewDoc, setViewDoc] = useState<AgreementId | null>(null);
  /**
   * 没勾就点了登录/第三方时暂存的那次动作：弹「同意并继续」，点了才放行。
   * ★ 比只弹一句红字好：用户的下一步永远是"同意然后登录"，让他点两次是白折腾。
   */
  const [pendingAuth, setPendingAuth] = useState<(() => void) | null>(null);

  /** 所有登录入口共用的一道门（密码/验证码/QQ/Google/GitHub 都从这儿过） */
  function requireAgree(run: () => void) {
    // ★ 勾选框上那一下还得**没过期**（agreements 的 PENDING_TTL_MS）：页面一直开着的话框还勾着，而勾它的可能是
    //   早就走开的上一个人（2026-09-18 复核抓到）—— 过期了就撤掉勾、当面再问一次
    if (agreed && termsPendingAccepted()) {
      // 从真正点登录这一拍重新算期限：跳去第三方授权再回来（冷启动认领也算）不会在登录成功之前过期
      recordTermsAccepted();
      run();
      return;
    }
    if (agreed) setAgreed(false);
    setPendingAuth(() => run);
  }

  // 表单
  const [account, setAccount] = useState(""); // 密码登录的 用户名/邮箱
  const [username, setUsername] = useState("");
  const [nick, setNick] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  /** 验证码已发出 → 表单进入"填码"阶段 */
  const [sent, setSent] = useState(false);
  /** 验证码正在发（只管那颗键的字；busy 管整页） */
  const [sending, setSending] = useState(false);
  /** 邮箱这一栏在做"注册"还是"忘了密码" */
  const [emailFlow, setEmailFlow] = useState<"register" | "reset">("register");
  const [cooldown, setCooldown] = useState(0);
  /**
   * 这一次发码的退信查询凭据（服务端 #170 的 requestId）。**只在内存里**：它是查「这一封邮件
   * 退信没有」的钥匙，不落盘、不进日志；老服务端没有这一位 → null，验证码行整段不轮询。
   */
  const [otpRequestId, setOtpRequestId] = useState<string | null>(null);
  /**
   * 能力位说 false、服务端实际要求验证码（403 OTP_REQUIRED）时置位：本次会话改走两步式。
   * ★ 这是「探到的旧结论 vs 服务端真开着」那一种不一致的兜底 —— 不能把错误吞掉只留一句红字，
   *   用户会以为这台服务器坏了；切到发码那一步他还能继续把号注册完。
   */
  const [otpRequired, setOtpRequired] = useState(false);

  // 注册页签画哪几个字段 / 哪一步：唯一判据在 data/registerFlow（构建里跑正反例）。
  // ★ 能力位为假 = 旧表单直连；为真 = 两步式；服务端当场回 OTP_REQUIRED 也切两步式。
  const regPlan = registerFormPlan(registerRequiresOtpOf(caps) || otpRequired, sent);

  useEffect(() => {
    if (!remote) return;
    let alive = true;
    void fetchCapabilities().then((c) => {
      if (!alive) return;
      setCaps(c);
      setCapsLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [remote]);

  // 冷却读秒
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  /** @param mapped true = 走注册那条错误映射（DUPLICATE / REGISTER_RATE_LIMITED / OTP…），
   *  手机号 / 密码 / 重置密码仍原样显示服务端那句（它们各自的提示已经被人读过，不在这轮改） */
  function fail(e: unknown, mapped = false) {
    setErr(mapped ? registerErrorText(e) : e instanceof Error ? e.message : String(e));
  }

  function done() {
    if (onDone) onDone();
    else navigate(next, { replace: true });
  }

  /** 切换登录方式时把上一轮的错误、提示与验证码阶段一起清掉 */
  function pick(m: Method) {
    setMethod(m);
    setErr("");
    setNote("");
    setSent(false);
    setCode("");
    setOtpRequired(false);
    // 换登录方式 = 换一件事：上一轮发码的 requestId 不能再拿去查新流程的退信
    setOtpRequestId(null);
  }

  async function sendCode() {
    if (busy || cooldown > 0) return;
    setErr("");
    setNote("");
    setBusy(true);
    try {
      if (method === "phone") {
        if (!/^1[3-9]\d{9}$/.test(phone.trim())) throw new Error(t`请输入有效的中国大陆手机号`);
        await phoneLoginStart(phone.trim());
      } else if (emailFlow === "register") {
        // 服务端 /email/register/start 要 email + username + password（它先在发码前挡重名 / 短密码），
        // 所以两步式的第一步必须把这三栏收齐 —— 见 data/registerFlow 文件头 ★。
        if (!email.trim()) throw new Error(t`请填邮箱`);
        if (!username.trim()) throw new Error(t`请填用户名`);
        if (password.length < 6) throw new Error(t`密码至少 6 位`);
        // ★ 回包里的 requestId 只交给验证码行轮询退信（老服务端没有 → 传 null，整段跳过）。
        const out = await emailRegisterStart({ username: username.trim(), email: email.trim(), password });
        setOtpRequestId(out.requestId ?? null);
      } else {
        if (!email.trim()) throw new Error(t`请填邮箱`);
        await emailResetStart(email.trim());
      }
      setSent(true);
      setCooldown(OTP_RESEND_SEC);
      setNote(
        emailFlow === "register"
          ? // 「发到哪个邮箱」由第二步那行常驻文字说（紧贴码框），这里只说有效期
            t`10 分钟内有效`
          : t`验证码已发出，10 分钟内有效`,
      );
    } catch (e) {
      // ① 发码太密：服务端 429 OTP_RESEND_COOLDOWN（或 400 那句 wait before requesting）带 retryAfter
      //    —— 把冷却对齐到服务端的秒数，否则用户照着我们的 60s 倒计时点还是会被拒
      const retry = retryAfterSecondsOf(
        e instanceof ApiError ? { code: e.code, message: e.message, details: e.details } : {},
      );
      if (retry !== null) setCooldown(retry);
      fail(e, emailFlow === "register");
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (busy) return;
    setErr("");
    setBusy(true);
    try {
      if (!remote) {
        signIn(account, nick);
      } else if (method === "password") {
        if (!account.trim() || !password) throw new Error(t`请输入账号和密码`);
        await signInWithPassword(account, password);
      } else if (method === "phone") {
        if (!code.trim()) throw new Error(t`请输入验证码`);
        await signInWithPhoneOtp(phone.trim(), code.trim());
      } else if (emailFlow === "register") {
        if (!email.trim()) throw new Error(t`请填邮箱`);
        if (!username.trim()) throw new Error(t`请填用户名`);
        if (password.length < 6) throw new Error(t`密码至少 6 位`);
        // ★ 带不带 code 只看 regPlan.stage：direct 不带（服务端第二层关着），code 必带。
        //   不在这里另判能力位 —— 界面画了几栏、请求就发几栏，同一份判据。
        if (regPlan.stage === "code" && !code.trim()) throw new Error(t`请输入验证码`);
        await registerAccount({
          username: username.trim(),
          email: email.trim(),
          password,
          ...(regPlan.stage === "code" ? { code: code.trim() } : {}),
          displayName: nick.trim() || undefined,
        });
      } else {
        if (password.length < 6) throw new Error(t`新密码至少 6 位`);
        await emailResetVerify(email.trim(), code.trim(), password);
        // 改密后服务端直接给登录态，但 account 库还没装人——退回密码登录那条路收尾
        await signInWithPassword(email.trim(), password);
      }
      done();
    } catch (e) {
      // ★ 能力位探到 false、服务端其实开着第二层：403 OTP_REQUIRED。切到两步式第一步并说清楚，
      //   别只留一句红字让人以为注册坏了（服务端 details.startEndpoint 也是这个意思）。
      if (method === "email" && emailFlow === "register" && e instanceof ApiError && e.code === "OTP_REQUIRED") {
        setOtpRequired(true);
        setSent(false);
        setCode("");
        setOtpRequestId(null);
        setErr(registerErrorText(e));
      } else {
        fail(e, method === "email" && emailFlow === "register");
      }
    } finally {
      setBusy(false);
    }
  }

  /** 勾 / 取消勾选协议（勾选框与那行文字都走它）：勾上 = 待认领的同意（登录成功那一拍归给这个人）；取消 = 作废 */
  function toggleAgree() {
    const v = !agreed;
    setAgreed(v);
    if (v) recordTermsAccepted();
    else clearPendingTerms();
  }

  /** 只负责把人送去系统浏览器；回程由 App 顶层的 OauthDeepLinkBridge 统一接
   *  （冷启动时本页可能早就不在了，见 utils/oauth 文件头） */
  async function thirdParty(provider: string) {
    setErr("");
    // ★ 跳系统浏览器的那几秒置 busy（2026-10-15 发版前复核抓到）：下面那排键按 busy 灰掉，而这条路原来从不置 busy —— 连点两下开两个
    //   自定义标签页，而 2.63 起本机只记最后一次的 state，先开的那页登完回来会被当成「不是本机发起」丢掉。Browser.open 在标签页拉起后就回来
    setBusy(true);
    try {
      await startOauth(provider, (msg) => setErr(msg));
    } finally {
      setBusy(false);
    }
  }

  /**
   * QQ 走的是**另一条链路**：原生 SDK 拉起 QQ 客户端，结果同步回到这次 await，
   * 不经过 OauthDeepLinkBridge（见 utils/qqLogin 文件头）。所以落地登录态与跳转
   * 都要在这里自己做一遍，不能指望顶层那个桥。
   */
  /** 微信版同款（回执经 wxapi/WXEntryActivity，对本页无感——await 一下拿 code） */
  async function wechatSignIn() {
    setErr("");
    setBusy(true);
    try {
      await signInWithOauthToken(await signInWithWeChat());
      done();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function qqSignIn() {
    setErr("");
    setBusy(true);
    try {
      await signInWithOauthToken(await signInWithQQ());
      done();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const onEnterKey = () => {
    // 两步式的第一步：回车 = 发码（这时还没有码可提交）
    if (method === "email" && emailFlow === "register" && regPlan.stage === "account") {
      void sendCode();
      return;
    }
    requireAgree(() => void submit());
  };
  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") onEnterKey();
  };

  /** 验证码行那颗键：自己说「发送中…」（原来发码时只有底下主键在忙，人不知道是哪件事在跑） */
  const sendFromButton = () => {
    setSending(true);
    void sendCode().finally(() => setSending(false));
  };

  // 服务端没报 phoneEnabled 就不给这一栏——摆一个发不出码的按钮比没有更糟
  const methods: Array<{ k: Method; label: string }> = [
    { k: "password", label: t`密码登录` },
    { k: "email", label: t`邮箱验证码` },
    ...(caps?.phoneEnabled ? ([{ k: "phone" as Method, label: t`手机号` }]) : []),
  ];
  const showGoogle = !!caps?.oauthEnabled && caps.providers.includes("google");
  const showGithub = !!caps?.oauthEnabled && caps.providers.includes("github");
  // ★ QQ **不看 caps**。它不是服务端那套 oauth provider（没有跳转、没有回调地址），
  //   而是原生 SDK 直接拉起 QQ 客户端，能不能用只取决于"跑在不跑在 App 壳里"。
  //   拿 providers 去判它的话，浏览器里也会亮，点了必然报 not implemented。
  const showQQ = qqLoginSupported();
  const showWeChat = wechatSupported();
  const regionName = caps?.region === "CN" ? t`中国大陆` : caps?.region || t`未知`;
  const gap = compact ? "space-y-2.5" : "space-y-3";

  return (
    <div className={`w-full ${compact ? "max-w-[430px]" : "max-w-sm"} ${gap}`}>
      {!remote ? (
        <>
          <input
            value={account}
            onChange={(e) => setAccount(e.target.value)}
            onKeyDown={onEnter}
            placeholder={t`手机号 / 用户名`}
            className={AUTH_INPUT}
          />
          <input
            value={nick}
            onChange={(e) => setNick(e.target.value)}
            onKeyDown={onEnter}
            placeholder={t`昵称（首次登录时使用，可留空）`}
            className={AUTH_INPUT}
          />
        </>
      ) : capsLoading ? (
        <div className="py-6 text-center text-xs text-slate-400">
          <Trans>正在确认可用的登录方式…</Trans>
        </div>
      ) : (
        <>
          <div className="mb-1 flex rounded-xl bg-panel p-1">
            {methods.map((m) => (
              <button
                key={m.k}
                onClick={() => pick(m.k)}
                className={`flex-1 rounded-lg py-2 text-sm transition ${
                  method === m.k ? "bg-brand font-semibold text-ink" : "text-slate-400"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {method === "password" && (
            <>
              <input
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                onKeyDown={onEnter}
                placeholder={t`用户名 / 邮箱`}
                autoComplete="username"
                className={AUTH_INPUT}
              />
              <input
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={onEnter}
                placeholder={t`密码`}
                type="password"
                autoComplete="current-password"
                className={AUTH_INPUT}
              />
              {/* 两条路都摆在密码框下面（2026-10-14 UX 课走查）：原来「注册」藏在「邮箱验证码」页签里的一枚小芯片后面，
                  第一次装 App 的人在登录页上找不到一个写着「注册」的字 */}
              <div className="flex items-center justify-between text-[11px]">
                <button
                  onClick={() => {
                    pick("email");
                    setEmailFlow("register");
                  }}
                  className="py-2.5 text-brand underline underline-offset-2 active:opacity-60"
                >
                  <Trans>没有账号？用邮箱注册</Trans>
                </button>
                <button
                  onClick={() => {
                    pick("email");
                    setEmailFlow("reset");
                  }}
                  className="py-2.5 text-slate-500 underline underline-offset-2 active:opacity-60"
                >
                  <Trans>忘记密码？</Trans>
                </button>
              </div>
            </>
          )}

          {method === "email" && (
            <>
              {/* 分段控件（紧凑档）：选中态与全 app 一致用 bg-brand —— 原来的 bg-slate-700 淡得看不出哪个选着 */}
              <div className="flex gap-1 self-start rounded-full bg-panel p-0.5 text-[11px]">
                {(["register", "reset"] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => {
                      setEmailFlow(f);
                      setSent(false);
                      setCode("");
                      setErr("");
                      setNote("");
                      // 换页签 = 换一件事：上一轮撞出来的 OTP_REQUIRED 不应该带到重置密码上
                      setOtpRequired(false);
                      setOtpRequestId(null);
                    }}
                    aria-pressed={emailFlow === f}
                    className={`rounded-full px-3 py-1 transition ${
                      emailFlow === f ? "bg-brand font-semibold text-ink" : "text-slate-400"
                    }`}
                  >
                    {f === "register" ? t`注册新账号` : t`重置密码`}
                  </button>
                ))}
              </div>
              {emailFlow === "reset" ? (
                <>
                  <input
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t`邮箱`}
                    type="email"
                    autoComplete="email"
                    className={AUTH_INPUT}
                  />
                  <input
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t`新密码（至少 6 位）`}
                    type="password"
                    autoComplete="new-password"
                    className={AUTH_INPUT}
                  />
                </>
              ) : (
                <>
                  {/* ★ 画哪几栏只问 regPlan（data/registerFlow）：direct = 旧表单直连；
                      account = 第一步（这几栏 + 底下「发送验证码」）；code = 第二步只剩码框。
                      别在这里再写一遍 `requiresOtp ?` —— 那等于第二份判据。 */}
                  {regPlan.email && (
                    <input
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t`邮箱`}
                      type="email"
                      autoComplete="email"
                      className={AUTH_INPUT}
                    />
                  )}
                  {regPlan.username && (
                    <input
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder={t`用户名（登录用，字母数字下划线）`}
                      autoComplete="username"
                      className={AUTH_INPUT}
                    />
                  )}
                  {regPlan.password && (
                    <input
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t`密码（至少 6 位）`}
                      type="password"
                      autoComplete="new-password"
                      className={AUTH_INPUT}
                    />
                  )}
                  {regPlan.nickname && (
                    <input
                      value={nick}
                      onChange={(e) => setNick(e.target.value)}
                      placeholder={t`昵称（可留空）`}
                      className={AUTH_INPUT}
                    />
                  )}
                </>
              )}
            </>
          )}

          {method === "phone" && (
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder={t`手机号（中国大陆）`}
              type="tel"
              inputMode="numeric"
              autoComplete="tel"
              className={AUTH_INPUT}
            />
          )}

          {/* 验证码那一行：注册两步式的第二步、重置密码、手机号登录共用同一个组件
              （OtpCodeField：码框 + 会读秒的发送键；冷却 60s 与服务端 OTP_RESEND_COOLDOWN_SECONDS 对齐） */}
          {method === "phone" && (
            <OtpCodeField
              value={code}
              onChange={setCode}
              onSend={sendFromButton}
              sending={sending}
              cooldown={cooldown}
              sent={sent}
              disabled={busy}
              onEnter={onEnterKey}
            />
          )}
          {method === "email" && emailFlow === "reset" && (
            <OtpCodeField
              value={code}
              onChange={setCode}
              onSend={sendFromButton}
              sending={sending}
              cooldown={cooldown}
              sent={sent}
              disabled={busy}
              onEnter={onEnterKey}
            />
          )}
          {method === "email" && emailFlow === "register" && regPlan.code && (
            <>
              {/* 「验证码已发到 xxx」是两步式第二步必须看见的那句话（发到哪了、干不干净再填） */}
              <p className="text-xs leading-relaxed text-slate-400">
                <Trans>验证码已发到</Trans> <span className="text-slate-200">{email.trim()}</span>
              </p>
              <OtpCodeField
                value={code}
                onChange={setCode}
                onSend={sendFromButton}
                sending={sending}
                cooldown={cooldown}
                sent={sent}
                disabled={busy}
                onEnter={onEnterKey}
                requestId={otpRequestId}
              />
            </>
          )}
        </>
      )}

      {err && <div className="text-xs leading-relaxed text-danger-300">{err}</div>}
      {note && !err && <div className="text-xs text-ok-300">{note}</div>}

      {/* 协议勾选行。链接是嵌在文字里的两颗小按钮——不能把整行做成一颗大按钮
          再往里嵌按钮（button 套 button 是非法嵌套，React 也会告警）。
          ★ 2026-10-14（CSCI 187 UX 课的惯例）：勾选框画成**方的** —— 圆的是「单选」的记号，方的才是「勾 / 不勾」；
            原来 16px 的圆点手指几乎点不中，现在框本身 18px、按钮命中区 36px，整行文字（链接除外）也能点着勾。 */}
      <div className="flex items-start gap-1.5 pt-2">
        <button
          onClick={toggleAgree}
          aria-label={agreed ? t`取消同意协议` : t`同意协议`}
          role="checkbox"
          aria-checked={agreed}
          className="-my-3 -ml-3 flex h-11 w-11 flex-none items-center justify-center active:opacity-60"
        >
          <span
            className={`flex h-[18px] w-[18px] items-center justify-center rounded border transition ${
              agreed ? "border-brand bg-brand text-ink" : "border-slate-500"
            }`}
          >
            {agreed && <Icon name="check" size={12} strokeWidth={3} />}
          </span>
        </button>
        <span
          className="cursor-pointer select-none text-[11px] leading-relaxed text-slate-500"
          onClick={(e) => {
            // 点到的是「《用户协议》」那两颗链接键时不勾：它们各自开文档
            if ((e.target as HTMLElement).closest("button")) return;
            toggleAgree();
          }}
        >
          <Trans>
            已阅读并同意
            <button onClick={() => setViewDoc("terms")} className="text-brand underline underline-offset-2">
              《用户协议》
            </button>
            与
            <button onClick={() => setViewDoc("privacy")} className="text-brand underline underline-offset-2">
              《隐私政策》
            </button>
          </Trans>
        </span>
      </div>

      <button
        onClick={() => {
          // 两步式的第一步：主键就是「发送验证码」，拿到码之后它才变成「验证并注册」
          if (method === "email" && emailFlow === "register" && regPlan.stage === "account") {
            void sendCode();
            return;
          }
          requireAgree(() => void submit());
        }}
        disabled={busy || capsLoading}
        className="w-full rounded-xl bg-brand py-2.5 text-sm font-bold text-ink transition hover:brightness-110 active:opacity-60 disabled:opacity-40"
      >
        {busy
          ? t`处理中…`
          : !remote
            ? t`登录 / 注册`
            : method === "password"
              ? t`登录`
              : method === "phone"
                ? t`登录 / 注册`
                : emailFlow === "register"
                  ? regPlan.stage === "account"
                    ? t`发送验证码`
                    : regPlan.stage === "direct"
                      ? t`注册`
                      : t`验证并注册`
                  : t`重置密码并登录`}
      </button>

      {/* 第三方。★ 微信仍是明确的占位（要企业主体 + 应用审核才拿得到 AppID），
          放一个"点了就登进去"的按钮是骗人，所以按下去只说实话。
          QQ 已接入，但只在 App 壳里能用——浏览器里同样给出真实原因（见 deadReason）。 */}
      {remote && !capsLoading && (
        <>
          <div className="flex items-center gap-3 pt-1 text-[11px] text-slate-400">
            <span className="h-px flex-1 bg-slate-800" />
            <Trans>其他方式</Trans>
            <span className="h-px flex-1 bg-slate-800" />
          </div>
          {/* ★ Google/GitHub 显示哪几个由服务端的 capabilities 决定，前端不自己判地区：
                国内出口 IP → oauthEnabled=false → 只剩微信/QQ（Google 在墙内点了只会转圈）
                海外出口 IP → 四个都在
              微信/QQ 不受 oauthEnabled 约束——它们在国内才是主力登录方式。
              QQ 更进一步：它连 providers 都不看，只问"跑在 App 壳里没有"（见 showQQ）。 */}
          <div className="flex justify-center gap-3.5">
            {(
              [
                ...(showGoogle ? ([{ k: "google", live: true }] as const) : []),
                ...(showGithub ? ([{ k: "github", live: true }] as const) : []),
                { k: "wechat", live: showWeChat },
                { k: "qq", live: showQQ },
              ] as Array<{ k: BrandName; live: boolean }>
            ).map((p) => {
              const chip = BRAND_CHIP[p.k];
              const name = brandLabel(p.k);
              return (
                <button
                  key={p.k}
                  onClick={() =>
                    p.live
                      ? requireAgree(() => void (p.k === "qq" ? qqSignIn() : p.k === "wechat" ? wechatSignIn() : thirdParty(p.k)))
                      : setErr(deadReason(p.k))
                  }
                  // busy 时一并灰掉：第三方登录在跳系统浏览器 / 拉起 QQ 那几秒里连点两下会起两次授权
                  disabled={busy}
                  style={{ background: chip.bg }}
                  className={`flex h-11 w-11 items-center justify-center rounded-full shadow-sm transition active:scale-95 disabled:opacity-40 ${
                    p.live ? "" : "opacity-45"
                  }`}
                  aria-label={p.live ? t`用${name}登录` : t`${name}登录（暂未接入）`}
                  title={p.live ? t`用${name}登录` : t`${name}登录（暂未接入）`}
                >
                  {/* ★ 按**视觉重量**给尺寸，不是按包围盒：Google 的 G 撑满画布所以给小一号；
                      QQ 那张官方 PNG 自带留白、又是 0.83:1 的竖长比例，给 23 时并排明显瘦一圈，
                      26 才和另外三个看起来一样大（真机 640×2800 上比过） */}
                  <BrandIcon name={p.k} size={p.k === "google" ? 21 : p.k === "qq" ? 26 : 23} />
                </button>
              );
            })}
          </div>
          {!caps?.oauthEnabled && (
            // 说清楚少的是哪两个，别让用户以为整栏都坏了（微信/QQ 明明还在）
            <p className="text-center text-[11px] leading-relaxed text-slate-400">
              <Trans>当前网络环境（{regionName}）下 Google / GitHub 不可用，已自动隐藏</Trans>
            </p>
          )}
        </>
      )}

      {browse && (
        <Link to="/" className="block py-2 text-center text-sm text-slate-400">
          <Trans>先随便逛逛</Trans>
        </Link>
      )}

      {!compact && (
        <p className="pt-1 text-center text-[11px] leading-relaxed text-slate-500">
          {remote ? (
            t`已连接服务器：账号与作品跨设备同步。`
          ) : (
            <Trans>
              当前为本地账号：数据存在这台设备上，换设备不同步。
              <br />
              接入服务器后将支持跨设备与账号互通。
            </Trans>
          )}
        </p>
      )}

      {/* 没勾协议就点了登录：弹「同意并继续」，点了直接放行暂存的那次登录。
          全文小窗渲染在它后面——同为 z-50 的 portal，后挂载的盖在上面，
          于是从这张卡里点《用户协议》能在其上层展开全文。 */}
      {pendingAuth && (
        <ConfirmDialog
          title={t`服务协议与隐私政策`}
          confirmLabel={t`同意并继续`}
          onConfirm={() => {
            setAgreed(true);
            recordTermsAccepted();
            const run = pendingAuth;
            setPendingAuth(null);
            run();
          }}
          onClose={() => setPendingAuth(null)}
        >
          <Trans>
            登录前请先阅读并同意
            <button onClick={() => setViewDoc("terms")} className="text-brand">
              《用户协议》
            </button>
            与
            <button onClick={() => setViewDoc("privacy")} className="text-brand">
              《隐私政策》
            </button>
            。
          </Trans>
        </ConfirmDialog>
      )}
      {viewDoc && (
        <InfoDialog title={AGREEMENTS[viewDoc].title} onClose={() => setViewDoc(null)}>
          {AGREEMENTS[viewDoc].body}
        </InfoDialog>
      )}
    </div>
  );
}
