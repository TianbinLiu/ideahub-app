// 账号接口：对接 ideahub-server 既有的 /api/auth 与 /api/me（不新建端点）。
//
// ★ 字段与契约的出入（已对着 server 源码核过，以 server 为准）：
//   1. 登录 body 是 { emailOrUsername, password }，不是契约草稿里写的 { account, password }。
//      本文件的 login(account, password) 对外仍叫 account，内部映射成 emailOrUsername。
//   2. 取当前用户是 GET /api/auth/me，不是 GET /api/me——后者只有 /likes、/bookmarks、
//      /profile 等子路由，根路径没有 handler（会命中 notFound）。
//   3. 注册要 username + email + password（password ≥ 6），没有"手机号即账号"的口子；
//      2026-11-30 起注册第二层 `code` 可有可无、由 capabilities.registerRequiresOtp 决定
//      （见 register() 的 ★）。手机号登录是另一套 /api/auth/phone/login/*。
//   ——以上若 server 端后续加了别名字段，改这一处即可，data/account.ts 不用动。
import { t } from "@lingui/core/macro";
import { registerRequiresOtpFromPayload } from "../data/registerFlow";
import { API_BASE, apiGet, apiPost, apiPut, getToken, setToken, withAppVersion } from "./client";

/** server 的 serializeAuthUser 输出；displayName/bio 只有 /api/me/profile 那条返回带 */
export interface ApiUser {
  _id: string;
  username: string;
  /** 公开数字 UID（9 位随机）。老服务端不返回——缺省别编 */
  uid?: number | null;
  email?: string;
  /** IP 属地（2026-10-30，服务端 ipRegion 能力位）：country 两位国家码、region 境内省名；老服务端不带、没算过是 null */
  ipRegion?: { country: string; region: string } | null;
  /**
   * 服务端角色（"user" / "admin" / …）。
   *
   * ★★ 这是**服务端的权威值**，App 侧只读不写：server 的 requireAuth 每次请求都
   *   从库里重读 role（不信 JWT 里的快照），所以后台把某个人升成 admin 之后
   *   **立刻生效**，用户不需要重新登录 —— 前端也就不必为它做任何"刷新登录态"的动作。
   * ★★ 四条登录路（密码 / 邮箱验证码 / 手机验证码 / 第三方）与 GET /api/auth/me
   *   都由 serializeAuthUser 带它；但 **GET /api/me/profile 那条不保证带**
   *   （两套序列化函数，见本文件顶部第 2 条）。合并两份用户资料时别让缺失的
   *   role 把真值抹掉 —— data/account.ts 的 hydrateProfile 里有一条专门的防线。
   */
  role?: string;
  avatarUrl?: string;
  hasPassword?: boolean;
  displayName?: string;
  bio?: string;
  /**
   * 同意到哪一版用户协议（server 的合规留痕，空串/缺省 = 没同意过——老服务端
   * 不返回这个字段，判否定别判相等）。写入口是 acceptTermsRemote；
   * App 侧登录/冷启动拿它对账（data/agreements.reconcileTermsWithServer）。
   */
  termsAcceptedVersion?: string;
  /**
   * 游客账号（2026-11-29 阶段 2；服务端 User.guest）。缺省 / false = 正式账号。
   * ★ 这是**服务端的权威值**，App 不自己造：在线游客由 POST /api/auth/guest 回；
   *   本机游客（离线兜底）由 data/account.startGuest 填同一个字段（见那里的 ★）。
   * ★ 老服务端不返回它 → 缺省按正式账号（不能把"不知道"当成游客，否则所有人发不了作品）。
   */
  guest?: boolean;
  /** 游客账号过期时间（ISO；服务端给了才有）。只用于"数据快过期了"的提示，不参与门禁 */
  guestExpiresAt?: string | null;
}

export interface AuthResult {
  token: string;
  user: ApiUser;
}

function readAuth(res: { token?: string; user?: ApiUser }): AuthResult {
  if (!res.token || !res.user) throw new Error(t`服务端未返回 token/user`);
  return { token: res.token, user: res.user };
}

/**
 * POST /api/auth/login
 * @param account 用户名或邮箱（server 侧字段名 emailOrUsername）
 * 成功后自动写入 localStorage token。
 */
export async function login(account: string, password: string): Promise<AuthResult> {
  const res = await apiPost<{ token?: string; user?: ApiUser }>(
    "/api/auth/login",
    { emailOrUsername: account, password },
    { auth: false }
  );
  const out = readAuth(res);
  setToken(out.token);
  return out;
}

export interface RegisterInput {
  username: string;
  email: string;
  password: string;
}

/**
 * POST /api/auth/register —— **注册的唯一端点**（2026-11-30 起密码注册回到这里）。
 *
 * ★ 与 /api/auth/email/register/verify 的关系：两者验码、建号的语义一样；差别只在
 *   「不带 code 时能不能建号」——`/register` 可以（服务端第二层关着时），`/email/register/verify` 永远要码。
 *   服务端开第二层（`REGISTER_REQUIRE_OTP=on`）后 `/register` 缺码回 **403 OTP_REQUIRED**，
 *   码错 / 过期仍是 400 VALIDATION_ERROR（与 verify 同一套文案）。
 * ★ 带不带 code 由调用方按 `capabilities.registerRequiresOtp` 决定（判据在 data/registerFlow）；
 *   这里只做透传 —— 别在这一层再判一次，否则界面与请求会各有一套结论。
 */
export async function register(input: RegisterInput & { code?: string }): Promise<AuthResult> {
  const body = {
    username: input.username,
    email: input.email,
    password: input.password,
    ...(input.code ? { code: input.code } : {}),
  };
  const out = readAuth(await apiPost<{ token?: string; user?: ApiUser }>("/api/auth/register", body, { auth: false }));
  // ★ 必须 setToken：注册成功后的 finishRemoteSignIn 立刻用这个 token 拉 profile / 卡片 / 草稿，
  //   不落盘的话每一发都 401（api/client 的 401 处理会广播 AUTH_EXPIRED、把刚建好的登录态清掉）。
  //   这一步曾经漏过：界面照样进大厅（内存里有 user），但一刷新就退回未登录，昵称也补不上。
  setToken(out.token);
  return out;
}

/**
 * GET /api/me/profile（requireAuth）
 * /api/auth/me 只返回登录态需要的字段，昵称/简介/头像要从这条拿。
 * 拿不到就返回 null，调用方沿用 /api/auth/me 那份（昵称退回 username，不致命）。
 */
/**
 * POST /api/me/avatar（requireAuth，multipart 字段名 avatar）
 * 服务端转存 Cloudinary 后写回 user.avatarUrl，这里返回那个永久 URL。
 * 走裸 fetch 而不是 apiPost —— multipart 的 Content-Type 必须由浏览器带 boundary 生成，
 * 手动设成 application/json 会让 multer 解析不出文件。
 */
/**
 * 头像上传等多久。图在调用方已压成 256px 见方的几十 KB（utils/image.encodeSquare），CLAUDE.md 量过的真机 5G 上行
 * 30~40KB/s 也就一两秒；服务端那头同步等 Cloudinary 转存，几十 KB 是秒级 —— 与 uploads.uploadImage 给 5MB 图的 60s 同一个数，
 * 宽裕有余。2026-10-15 教材人格评审：原来这一发是裸 fetch、没有上限，半开连接时「保存中…」一直转
 */
const AVATAR_UPLOAD_MS = 60_000;

export async function uploadAvatar(blob: Blob, filename = "avatar.webp"): Promise<string | null> {
  const fd = new FormData();
  fd.append("avatar", blob, filename);
  const token = getToken();
  const url = `${API_BASE}/api/me/avatar`;
  const res = await fetch(url, {
    method: "POST",
    headers: withAppVersion(url, token ? { Authorization: `Bearer ${token}` } : {}),
    body: fd,
    signal: AbortSignal.timeout(AVATAR_UPLOAD_MS),
  }).catch((e) => {
    // 没收到回包（断网 / 到点）：整句人话 —— setAvatarImage 把它原样抛给页面画，DOMException 的英文不该上屏
    const timedOut = e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError");
    const secs = Math.round(AVATAR_UPLOAD_MS / 1000);
    throw new Error(timedOut ? t`头像上传超时（${secs} 秒内没传完），换个网络再试` : t`头像上传失败（网络不可用）`);
  });
  const data = (await res.json().catch(() => ({}))) as { avatarUrl?: string; message?: string; error?: string };
  if (!res.ok) throw new Error(data.message || data.error || t`头像上传失败（HTTP ${res.status}）`);
  return data.avatarUrl ?? null;
}

export async function fetchProfile(): Promise<ApiUser | null> {
  try {
    const res = await apiGet<{ user?: ApiUser }>("/api/me/profile");
    return res.user ?? null;
  } catch {
    return null;
  }
}

/**
 * POST /api/me/accept-terms（requireAuth）——把"同意了哪一版协议"记到服务端（合规留痕）。
 * ★ 尽力而为：UI 的判据是本机记录（data/agreements），这条失败不该打断任何流程；
 *   老服务端没有这个端点（404）也一样。调用方一律 .catch(() => {}) 吞掉，
 *   补发靠登录/冷启动的对账（reconcileTermsWithServer）——那条自愈会一直补到成功。
 */
export async function acceptTermsRemote(version: string): Promise<void> {
  await apiPost("/api/me/accept-terms", { version });
}

/**
 * POST /api/me/deactivate（requireAuth）——注销账号（服务端软删除 + 全部旧 token 立即失效）。
 * ★ confirmUsername 原样透传：服务端与本人 username **严格全等**比对（不 trim、区分大小写），
 *   这里跟着不加工——在客户端"好心"trim 一下就是把服务端那道确认门槛拆了半边。
 * 失败会抛（400 用户名不匹配 / 网络错误），调用方把 message 原样给用户看。
 */
export async function deactivateRemote(confirmUsername: string): Promise<void> {
  await apiPost("/api/me/deactivate", { confirmUsername });
}

/**
 * GET /api/auth/me（requireAuth）
 * token 失效时 client 已经清掉 token 并派发 auth:expired，这里只把错误往上抛。
 */
export async function fetchMe(): Promise<ApiUser> {
  const res = await apiGet<{ user?: ApiUser }>("/api/auth/me");
  if (!res.user) throw new Error(t`服务端未返回 user`);
  return res.user;
}

export interface ProfilePatch {
  displayName?: string;
  bio?: string;
  /** 本 app 的头像是 emoji 或 dataURL，都塞这个字段 */
  avatarUrl?: string;
}

/** PUT /api/me/profile（requireAuth） */
export async function updateProfile(patch: ProfilePatch): Promise<ApiUser | null> {
  const res = await apiPut<{ user?: ApiUser }>("/api/me/profile", patch);
  return res.user ?? null;
}

// ── 登录能力（按 IP 判地区）────────────────────────────────────────────
// server 的 GET /api/auth/capabilities 用 detectRegion(req) 认出口 IP 的国家，
// 据此决定这台设备能看到哪几种登录方式：
//   · 中国大陆出口 → oauthEnabled=false（Google 在墙内点了也只是转圈）
//   · 短信通道没真配 → phoneEnabled=false（免得摆一个发不出码的死按钮）
// ★ 前端【不要】自己判地区：判据（国家库、强制开关 AUTH_FORCE_OAUTH*）都在服务端，
//   两边各判一次必然分叉，而且客户端判的那份还能被随便改。
export interface AuthCapabilities {
  region: string;
  country: string;
  emailPasswordEnabled: boolean;
  oauthEnabled: boolean;
  phoneEnabled: boolean;
  providers: string[];
  /**
   * 这台服务端开没开游客账号（`POST /api/auth/guest`，阶段 2）。
   * ★ 老服务端没有这一位 / 读不到 → false：启动页不摆「以游客身份开始」，
   *   不许摆一个点了必然 404 的键（离线时另走本机游客，见 data/account.startGuest）。
   */
  guestEnabled: boolean;
  /** 游客可以绑定成正式账号的方式（`guestUpgrade: ["email","phone"]`）。空 = 绑定接口还没上线 */
  guestUpgrade: Array<"email" | "phone">;
  /**
   * 注册第二层开关（服务端 `REGISTER_REQUIRE_OTP`，默认 false）：为 true 时
   * `POST /api/auth/register` 必须带邮箱验证码（缺码 403 OTP_REQUIRED）。
   * ★ 只有明确 `true` 才切两步式；老服务端没有这一位 / 离线 → false（保持直接注册）。
   *   读法只有 data/registerFlow.registerRequiresOtpFromPayload 一处（构建里实跑）。
   */
  registerRequiresOtp: boolean;
  // ── 游客能力位（2026-11-29 主人收紧游客权限；**线上已部署**，形状见下）──────
  // ★★ 线上回包（2026-11-29 实测 https://api.ideahubs.org/api/auth/capabilities）：
  //   { guestEnabled: true, guestUpgrade: ["email","phone"],
  //     guests: { browse: true, play: false, write: false,
  //               aiGenerate: false, aiCredits: 0, tickets: 0 } }
  //   ★ 键名以 `guests` 对象为准：`write` 一位管发布 + 社交写，`tickets` / `aiCredits` 是**数字**
  //     （张数 / 额度，0 = 没有）。语义解析只在 data/guest.parseGuestCaps 一处（零依赖、构建里实跑）。
  //   ★ 这里**原样保留** `guests` 对象（不在这里压成布尔）：形状与语义的知识只在那个解析器里。
  guests?: Record<string, unknown>;
  // ★ 兼容别名（线上没有；只给"曾经按这四个名字接过"的老包/老文档留一条路，别照着写新代码）
  guestPlay?: boolean;
  guestAi?: boolean;
  guestTickets?: boolean;
  guestWallet?: boolean;
}

/** 能力位里"明确下发为布尔"的那几位：只认 true / false，别的形状一律当没这一位 */
function capBool(v: unknown): boolean | undefined {
  return v === true ? true : v === false ? false : undefined;
}

/** 取不到（离线/老服务端）时返回 null，调用方退回"只给邮箱密码"这个最小集 */
export async function fetchCapabilities(): Promise<AuthCapabilities | null> {
  try {
    const r = await apiGet<Partial<AuthCapabilities> & { ok?: boolean }>("/api/auth/capabilities", { auth: false });
    return {
      region: r.region ?? "",
      country: r.country ?? "",
      emailPasswordEnabled: r.emailPasswordEnabled !== false,
      oauthEnabled: !!r.oauthEnabled,
      phoneEnabled: !!r.phoneEnabled,
      providers: Array.isArray(r.providers) ? r.providers : [],
      // ★ 两种能力都**只认明确为真**：老服务端没有这两格，不能把它们当"支持"
      guestEnabled: r.guestEnabled === true,
      guestUpgrade: Array.isArray(r.guestUpgrade)
        ? (r.guestUpgrade.filter((m): m is "email" | "phone" => m === "email" || m === "phone"))
        : [],
      // ★ 注册第二层：只有服务端明确给 true 才切 OTP；缺位 / 老服务端 / 读不出 = false
      registerRequiresOtp: registerRequiresOtpFromPayload(r),
      // ★ 游客能力位：形状与语义的知识在 data/guest.parseGuestCaps（这里只原样搬 guests 对象）
      ...(r.guests && typeof r.guests === "object" ? { guests: r.guests as Record<string, unknown> } : {}),
      // ★ 兼容别名（线上没有这四位 → 全是 undefined，由本机规则兜底）
      ...(capBool(r.guestPlay) !== undefined ? { guestPlay: capBool(r.guestPlay) } : {}),
      ...(capBool(r.guestAi) !== undefined ? { guestAi: capBool(r.guestAi) } : {}),
      ...(capBool(r.guestTickets) !== undefined ? { guestTickets: capBool(r.guestTickets) } : {}),
      ...(capBool(r.guestWallet) !== undefined ? { guestWallet: capBool(r.guestWallet) } : {}),
    };
  } catch {
    return null;
  }
}

// ── 邮箱验证码注册 / 手机验证码登录 ──────────────────────────────────
// ★ 这几条端点返回的 user 用的是 `id` 而不是 `_id`（authOtp.controller 里手写的
//   对象字面量，与 auth.controller 的 serializeAuthUser 不是同一套）。归一放在这里，
//   别让 data/account.ts 去认两种形状。
type OtpUser = { id?: string; _id?: string; username?: string; email?: string; role?: string };

function readOtpAuth(res: { token?: string; user?: OtpUser }): AuthResult {
  const u = res.user;
  const id = u?._id ?? u?.id;
  if (!res.token || !id) throw new Error(t`服务端未返回 token/user`);
  setToken(res.token);
  return { token: res.token, user: { _id: id, username: u?.username ?? "", email: u?.email, role: u?.role } };
}

/**
 * 发码回包的退信回连凭据（服务端 ideahub-server#170，2026-12-02；**尚未部署**）。
 * ★ 老服务端没有 requestId → 返回 `{}`，调用方据此整段跳过轮询（不弹错、不影响注册）。
 */
export interface EmailStartResult {
  requestId?: string;
}

/** 从任意回包里取出可用的 requestId；形状不对一律当没有（判据只在 data/otpStatus 一处） */
function readRequestId(res: { requestId?: unknown } | null | undefined): string | undefined {
  return typeof res?.requestId === "string" && res.requestId.trim() ? res.requestId : undefined;
}

/**
 * POST /api/auth/email/register/start —— 只发码，不建号。
 * 回包带 `requestId` 时由界面拿去轮询退信状态（GET /email/otp/status），老服务端忽略。
 */
export async function emailRegisterStart(input: RegisterInput): Promise<EmailStartResult> {
  const res = await apiPost<{ requestId?: unknown }>("/api/auth/email/register/start", input, { auth: false });
  const requestId = readRequestId(res);
  return requestId ? { requestId } : {};
}

/**
 * GET /api/auth/email/otp/status?requestId=… —— 这一封验证码邮件退信了没有。
 * ★ 只认 start 回包里那张 requestId，**不按邮箱查**（按邮箱查等于给了一个账号探测器）。
 * ★ 老服务端没有这个端点 → 404；调用方按 data/otpStatus.otpStatusOutcomeOf 静默停掉。
 * ★ 回包形状不在这里判：`deliveryFailed` 只认严格 true，判据也只有一处。
 */
export async function emailOtpStatus(requestId: string): Promise<{ deliveryFailed?: unknown }> {
  return apiGet<{ deliveryFailed?: unknown }>(`/api/auth/email/otp/status?requestId=${encodeURIComponent(requestId)}`, {
    auth: false,
  });
}

/** POST /api/auth/email/register/verify —— 验码通过才真正建号并登录 */
export async function emailRegisterVerify(input: RegisterInput & { code: string }): Promise<AuthResult> {
  return readOtpAuth(await apiPost<{ token?: string; user?: OtpUser }>("/api/auth/email/register/verify", input, { auth: false }));
}

/** POST /api/auth/email/reset/start */
export async function emailResetStart(email: string): Promise<void> {
  await apiPost("/api/auth/email/reset/start", { email }, { auth: false });
}

/** POST /api/auth/email/reset/verify —— 改完密码直接给登录态 */
export async function emailResetVerify(email: string, code: string, newPassword: string): Promise<AuthResult> {
  return readOtpAuth(
    await apiPost<{ token?: string; user?: OtpUser }>("/api/auth/email/reset/verify", { email, code, newPassword }, { auth: false }),
  );
}

/** POST /api/auth/phone/login/start —— 会真发短信、真扣费，server 侧限流 5/分钟 */
export async function phoneLoginStart(phone: string): Promise<void> {
  await apiPost("/api/auth/phone/login/start", { phone }, { auth: false });
}

/** POST /api/auth/phone/login/verify —— 该号没注册过则自动建号（登录即注册） */
export async function phoneLoginVerify(phone: string, code: string): Promise<AuthResult> {
  return readOtpAuth(
    await apiPost<{ token?: string; user?: OtpUser }>("/api/auth/phone/login/verify", { phone, code }, { auth: false }),
  );
}

/**
 * 第三方登录的起跳地址。
 * ★ 这个地址【不能】在应用内 WebView 里打开：Google 对嵌入式 WebView 的 OAuth 请求
 *   直接返 disallowed_useragent（是策略，不是 bug）。必须交给系统浏览器，
 *   登完由服务端深链回 App —— 见 utils/oauth.ts。
 * @param state 本机生成的一次性 state（utils/oauth.startOauth；判定表 data/oauthState）：服务端把它放进自己签名的 state、
 *   成功 / 失败两种回跳都原样回带 `state=`，App 据此只认本机发起的那一条回程。老服务端忽略这个参数（回跳不回带）。
 *   契约 docs/api-contract.md「第三方登录深链的 state 绑定」
 */
export function oauthStartUrl(provider: string, redirect: string, state?: string): string {
  const u = new URL(`${API_BASE}/api/auth/oauth/${encodeURIComponent(provider)}`);
  u.searchParams.set("next", redirect);
  if (state) u.searchParams.set("state", state);
  return u.toString();
}

/**
 * QQ 登录：把原生 SDK 拿到的一次性授权码交给服务端，换回本站 token。
 *
 * ★ 为什么不像 Google/GitHub 那样走 oauthStartUrl：我们在 QQ 互联注册的是**移动应用**，
 *   后台没有"回调地址"这一栏，网页版 OAuth2.0 那条路根本走不通。详见
 *   android 的 QQLoginPlugin.java 类注释。
 * ★ 这里**只发 code，不发 openid**。服务端拿 AppKey 去 graph.qq.com 换 token 时，
 *   openid 是 QQ 直接告诉服务端的 —— 客户端没机会伪造。要是图省事让客户端把
 *   openid 一起传上去，那就是"报谁的 openid 就登谁的号"。
 */
export async function qqNativeLogin(code: string): Promise<{ token: string }> {
  const r = await apiPost<{ token?: string }>("/api/auth/oauth/qq/native", { code }, { auth: false });
  if (!r.token) throw new Error(t`服务端未返回登录凭证`);
  return { token: r.token };
}

/** 微信版同款：只发 code，身份由服务端拿 AppSecret 换（unionid 优先）。理由见 qqNativeLogin */
export async function wechatNativeLogin(code: string): Promise<{ token: string }> {
  const r = await apiPost<{ token?: string }>("/api/auth/oauth/wechat/native", { code }, { auth: false });
  if (!r.token) throw new Error(t`服务端未返回登录凭证`);
  return { token: r.token };
}

// ── 游客账号（2026-11-29 阶段 2）─────────────────────────────────────
// ★★ 契约由服务端那一仓定（agent-89，2026-11-29 已对齐）：
//   POST /api/auth/guest              body { guestKey, nickname? }（也收 deviceId 同义）
//                                     → { ok, created, token, user }；user.guest=true、user.guestExpiresAt=ISO
//                                     created=true = 这一次**新建**了匿名账号（第一次进，或旧游客过期后重建）
//   GET  /api/auth/capabilities       → guestEnabled / guestUpgrade:["email","phone"]
//                                     + guests:{ browse, play, write, aiGenerate, aiCredits, tickets }（2026-11-29 收紧，线上已部署）
//   ★ `guests` 是服务端的权威口径：在线游客按它判（语义在 data/guest.parseGuestCaps）；
//     整位缺失 = 不知道 → App 按本机规则兜底。服务端字段名若再变，只改 parseGuestCaps 一处。
//   POST /api/auth/guest/upgrade/start  body { mode, email?|phone? } → { ok, mode, cooldown }；409 ACCOUNT_TAKEN
//   POST /api/auth/guest/upgrade/verify body { mode, email?|phone?, code, username, password, displayName? }
//                                     → { ok, token, user }（**同一个 _id**、guest:false；tokenVersion++ 后旧 token 立即 401）
//   ★ 没有 challengeId：OTP 沿用 /email/register/* 那套（按 target+purpose 查最新一条），verify 时把目标再传一次。
//   ★ 关闭开关时 503 GUEST_ACCOUNTS_OFF；限流 429 RATE_LIMIT_EXCEEDED + Retry-After。
//   ★ 写操作闸在服务端：403 GUEST_FORBIDDEN（发布 / 社交 / 购买 / 跨设备），/api/game 与 AI 生成放行。

/**
 * 用本机 guestKey 换游客登录态（幂等：同一 key 反复调 = 同一个账号 + 新 token；90 天滑动续期）。
 * @returns created = 这一次服务端**新建**了匿名账号（第一次 / 旧游客过期后重建），启动页据此说一句
 */
export async function guestLogin(guestKey: string, nickname?: string): Promise<{ created: boolean; user: ApiUser } & AuthResult> {
  const res = await apiPost<{ created?: boolean; token?: string; user?: ApiUser }>(
    "/api/auth/guest",
    { guestKey, ...(nickname ? { nickname } : {}) },
    { auth: false },
  );
  const out = readAuth(res);
  setToken(out.token);
  return { created: res.created === true, ...out };
}

export interface GuestUpgradeStartInput {
  mode: "email" | "phone";
  email?: string;
  phone?: string;
}

/**
 * 发绑定验证码（游客 → 正式；服务端校验目标是否已被别的账号占用）。
 * ★ 邮箱模式与注册共用同一套 OtpToken，服务端#170 起回包也带 `requestId`
 *   （手机模式没有——短信没有 Resend 退信这回事），有就交给验证码行轮询。
 */
export async function guestUpgradeStart(
  input: GuestUpgradeStartInput,
): Promise<{ cooldown?: number; requestId?: string }> {
  const res = await apiPost<{ cooldown?: number; requestId?: unknown }>("/api/auth/guest/upgrade/start", input);
  const requestId = readRequestId(res);
  return {
    ...(typeof res.cooldown === "number" ? { cooldown: res.cooldown } : {}),
    ...(requestId ? { requestId } : {}),
  };
}

export interface GuestUpgradeVerifyInput extends GuestUpgradeStartInput {
  code: string;
  /** 游客期间是 guest_xxx 占位名，绑定时要重设（服务端不接受之后改名） */
  username: string;
  password: string;
  displayName?: string;
}

/**
 * 验码完成绑定。★ 主人拍板的口径：**绑定成功 = 沿用同一账号 id** ——
 * 服务端把当前 User 改成正式（guest:false）、tokenVersion++ 后发新 token；
 * App 侧按同一个 id 落地，本机数据（卡片 / 草稿 / 历史）不用搬家。
 * ⚠ TODO(服务端绑定接口)：若最终实现返回的是**另一个 id**（老账号合并那条 2b 路），
 *   这里要换成"迁移本机 ownerId + 资产上行"的收尾 —— 留在这里一处，别散到页面里。
 */
export async function guestUpgradeVerify(input: GuestUpgradeVerifyInput): Promise<AuthResult> {
  const res = await apiPost<{ token?: string; user?: ApiUser }>("/api/auth/guest/upgrade/verify", input);
  const out = readAuth(res);
  setToken(out.token);
  return out;
}

/**
 * 深链回来只有 token，用它换回用户并落地登录态。
 *
 * ★★ 换不回用户时**不要清 token**。这里原来写的是
 *   `setToken(null) // 换不回用户说明这个 token 不可用`——推理是错的：
 *   "换不回用户"有两种成因，只有一种意味着 token 不可用。
 *     · 服务端说它不行（401）—— api/client.ts 的 request() 已经清掉并广播了；
 *     · **我们没够着服务端**（断网/超时/5xx）—— token 完全有效，
 *       这时候扔掉它，等于让刚在浏览器里登完的用户把整个 OAuth 流程重走一遍。
 *   移动端最常见的恰恰是后者（深链切回 App 的那一瞬网络还没恢复）。
 *   留着它：下次启动会验证，data/account 的自愈钩子也会在联网后自动认领。
 *
 * ★ 与 data/account.ts 的 adoptFromToken 是**同一条规则**：token 只在服务端
 *   明确否定它时才丢。改一处就要改另一处（铁律六）。
 */
export async function adoptToken(token: string): Promise<ApiUser> {
  setToken(token);
  return await fetchMe();
}

/** 本地登出：server 端无状态 JWT，清掉 token 即可（要踢掉全部设备用 /api/auth/logout-all） */
export function logout(): void {
  setToken(null);
}

/** POST /api/auth/logout-all（requireAuth）：把该用户所有已发出的 token 作废 */
export async function logoutAllSessions(): Promise<void> {
  try {
    await apiPost("/api/auth/logout-all");
  } finally {
    setToken(null);
  }
}
