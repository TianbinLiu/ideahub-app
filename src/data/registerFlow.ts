// 注册流的分支判据（2026-11-30，服务端「注册加固」第二层）。
//
// ★★ 为什么要有这个零依赖模块：`registerRequiresOtp` 是服务端 `GET /api/auth/capabilities`
//   下发的第二位开关（`POST /api/auth/register` 必须带邮箱验证码）。App 这边
//   「能力位为真 = 两步式、为假 = 一张表单直连」的判据必须只有一处 ——
//   界面照着它画字段、提交照着它决定带不带 code、构建门禁（scripts/check-register-flow.mjs）
//   拿它跑正反例。散在组件里的话，截图能对、代码路径却可能对不上
//   （旧表单画了 code 却不发，或两步式漏了 code），而这正是"门禁只测文案"抓不到的错。
// ★ 零依赖：Node 直接 import 跑断言，不碰 React / lingui / import.meta.env。
//
// 服务端契约（ideahub-server docs/api-contract.md「注册加固（2026-11-30）」）：
//   · capabilities.registerRequiresOtp 默认 false；
//   · false：POST /api/auth/register { username, email, password } 直接建号（第一层限流仍生效）；
//   · true ：先 POST /api/auth/email/register/start { email, username, password } 发码，
//            再 POST /api/auth/register { username, email, password, code }；
//   · 缺码 → 403 OTP_REQUIRED；码错 / 过期 / 重放 → 400 VALIDATION_ERROR（英文人话）；
//   · 同 IP 超限 → 429 REGISTER_RATE_LIMITED + details.retryAfter（秒）；重复 → 409 DUPLICATE。
// ★ 服务端的 start 端点要求同时带 username + password（它要在发码前就拒掉重名 / 太短密码），
//   所以两步式的第一步是「邮箱 + 用户名 + 密码 → 发验证码」，第二步才是「6 位码 → 注册」。
//   不能把用户名 / 密码挪到发码之后 —— 那是另一个端点契约，App 单方面挪会让发码这一发 400。

/** 服务端能力位回包的最小形状（只关心这一位；别的字段与这里无关） */
export interface RegisterCapsLike {
  registerRequiresOtp?: unknown;
}

/**
 * 能力位的唯一读法：**只有服务端明确给 true 才走 OTP**。
 * 缺省 / false / "true" / 1 / 老服务端 / 离线（拿不到回包）一律按 false —— 保持今天的直接注册，
 * 不许把"不知道"当成"要验证码"（老服务端根本没有这一位，猜成 true 会把所有人挡在发码页）。
 */
export function registerRequiresOtpFromPayload(payload: RegisterCapsLike | null | undefined): boolean {
  return payload?.registerRequiresOtp === true;
}

/** 同一个读法给组件层用（caps 为 null = 还没探到 / 离线） */
export function registerRequiresOtpOf(caps: RegisterCapsLike | null | undefined): boolean {
  return registerRequiresOtpFromPayload(caps);
}

export type RegisterStage = "direct" | "account" | "code";

/**
 * 注册页签该画哪几个字段、哪一步。**唯一判据**（AuthPanel 照着渲染与提交）。
 *
 * | 能力位 | 已发码 | stage   | 界面 |
 * | false  | —      | direct  | 旧表单：email + username + password（+ 昵称），直接注册，没有验证码行 |
 * | true   | false  | account | 第一步：同样几栏 + 「发送验证码」 |
 * | true   | true   | code    | 第二步：只剩 6 位码与重发（邮箱与账号信息已在上一步填过） |
 *
 * ★ 为什么 `nickname` 不参与 stage：它是可选的展示名，注册成功后补一次 PROFILE 接口；
 *   两步式的第二步不再重复展示（改它没有意义，账号已经要建了）。
 */
export function registerFormPlan(requiresOtp: boolean, codeSent: boolean): {
  stage: RegisterStage;
  email: boolean;
  username: boolean;
  password: boolean;
  nickname: boolean;
  code: boolean;
  sendCode: boolean;
} {
  if (!requiresOtp) {
    return { stage: "direct", email: true, username: true, password: true, nickname: true, code: false, sendCode: false };
  }
  if (!codeSent) {
    // 第一步必须把 username / password 一起收齐：服务端 /email/register/start 要它们
    // （先挡重名与短密码，再发信）——见文件头 ★。
    return { stage: "account", email: true, username: true, password: true, nickname: true, code: false, sendCode: true };
  }
  return { stage: "code", email: false, username: false, password: false, nickname: false, code: true, sendCode: true };
}

/** 失败回包里本模块要用的那几格（ApiError / 普通 Error / 测试对象都能喂） */
export interface RegisterFailure {
  code?: string;
  message?: string;
  details?: unknown;
  status?: number;
  /** 个别老回包把 retryAfter 放顶层（details 里优先）；保留一条兜底读法 */
  retryAfter?: unknown;
}

export type RegisterFailureKind =
  | "duplicate" // 409 DUPLICATE / start 的 400 "username or email already in use"
  | "register_rate_limited" // 429 REGISTER_RATE_LIMITED（第一层：同 IP 每小时 / 每天）
  | "otp_required" // 403 OTP_REQUIRED：能力位说 false、服务端其实开着（探到旧结论）
  | "otp_invalid" // 400 "Invalid code"
  | "otp_expired" // 400 "Code expired"
  | "otp_invalid_or_expired" // 400 "Invalid or expired code"（没有这个 target 的码）
  | "otp_used" // 400 "Code already used"
  | "otp_locked" // 400 "Too many attempts..."
  | "otp_cooldown" // 429 OTP_RESEND_COOLDOWN / 400 "Please wait before requesting another code"
  | "other";

/**
 * 把服务端回包翻成「界面上该说哪一句」的种类。
 * ★ OTP 那几种错误码全是 `VALIDATION_ERROR`，只能在 message 上认 —— 服务端 authOtp / otp.service
 *   的文案是逐字固定的（"Invalid code" / "Code expired" / "Too many attempts. Please request a new code."），
 *   这里按**子串**认、不认整句（服务端加句号 / 前缀不会把我们打回英文），顺序从具体到宽泛。
 */
export function registerFailureKind(f: RegisterFailure | null | undefined): RegisterFailureKind {
  const code = String(f?.code ?? "").trim();
  const msg = String(f?.message ?? "").trim().toLowerCase();
  if (code === "DUPLICATE") return "duplicate";
  if (code === "REGISTER_RATE_LIMITED") return "register_rate_limited";
  if (code === "OTP_REQUIRED") return "otp_required";
  if (code === "OTP_RESEND_COOLDOWN") return "otp_cooldown";
  if (msg.includes("too many attempts")) return "otp_locked";
  if (msg.includes("already used")) return "otp_used";
  if (msg.includes("expired") && msg.includes("invalid")) return "otp_invalid_or_expired";
  if (msg.includes("expired")) return "otp_expired";
  if (msg.includes("invalid") && msg.includes("code")) return "otp_invalid";
  if (msg.includes("wait before requesting")) return "otp_cooldown";
  if (msg.includes("already in use") || msg.includes("duplicate")) return "duplicate";
  return "other";
}

/** 从 details.retryAfter（秒）里读一个非负整数；读不出 / 非法 → null（界面自己兜底，不编数） */
export function retryAfterSecondsOf(f: RegisterFailure | null | undefined): number | null {
  const fromDetails = retryAfterRaw((f?.details as Record<string, unknown> | null | undefined)?.retryAfter);
  if (fromDetails !== null) return fromDetails;
  return retryAfterRaw(f?.retryAfter);
}

function retryAfterRaw(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.ceil(n);
}

/**
 * 界面上说的「请 N 分钟后再试」的 N。不足 1 分钟按 1 分钟（说「0 分钟」等于没说），
 * 向上取整（59 秒说 1 分钟，61 秒说 2 分钟 —— 说少了会让人在一分钟内反复点）。
 */
export function retryAfterMinutesOf(f: RegisterFailure | null | undefined): number | null {
  const sec = retryAfterSecondsOf(f);
  return sec === null ? null : Math.max(1, Math.ceil(sec / 60));
}
