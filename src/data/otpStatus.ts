// 「邮件可能没收到」的客户端规则（2026-12-02，服务端 ideahub-server#170「Resend 退信回连」）。
//
// ★★ 服务端契约（PR #170，**尚未部署** —— 所以这里每一格都必须能静默降级）：
//   · POST /api/auth/email/register/start（以及 reset/start、游客升级的邮箱 start）回包
//     新增 `requestId`（= 那条 OtpToken 的 id）；
//   · GET /api/auth/email/otp/status?requestId=… → { ok: true, deliveryFailed: boolean }。
//     **按 requestId 查，不按邮箱查**：按邮箱查等于给了一个「这个邮箱最近发过码没有」的探测器。
//   · 老服务端没有 requestId / 没有这个端点（404）→ 整段跳过，不弹错、不影响注册。
//
// ★★ 为什么要抽成零依赖模块（与 data/registerFlow 同一条纪律）：截图只能证明「提示长什么样」，
//   截不到的是——老服务端上是不是还在傻傻地轮询、404 之后是不是每 15 秒又打一发、
//   同一个 requestId 是不是被三次轮询各弹一次、冷却里是不是还能点重发。
//   这些判据只放一处，构建里 scripts/check-otp-status.mjs 直接 import 它跑正反例。

/** 发出后等多久查第一次。15s：投递/退信不是瞬时的，太早查到的 false 说明不了什么 */
export const OTP_STATUS_FIRST_DELAY_MS = 15_000;

/** 之后每次间隔。总共 3 次 = 发出后 15 / 30 / 45 秒，45 秒内没退信就当没事 */
export const OTP_STATUS_INTERVAL_MS = 15_000;

/** 最多查几次。多查没有收益（服务端按 requestId 只回一个布尔），只是白白打请求 */
export const OTP_STATUS_MAX_CHECKS = 3;

/** 一次查询的三种结局：要提示 / 继续按计划查 / 别再查了 */
export type OtpStatusOutcome = "hint" | "quiet" | "stop";

/**
 * 第 `check` 次（0 基）查询之前等多久；越界 = 这一轮不查了。
 * 15s / 30s / 45s —— 都是**从发出那一刻算起**的绝对时刻，之后 null。
 * ★ 为什么是绝对时刻而不是「查完再等 30s」：后者第二发会落到 45s、第三发 90s，
 *   与「45s 内查三次」的约定就不一样了（2026-12-02 模拟器上量到过：50s 时只查了 2 次）。
 */
export function otpStatusDelayMs(check: number): number | null {
  if (!Number.isInteger(check) || check < 0 || check >= OTP_STATUS_MAX_CHECKS) return null;
  return OTP_STATUS_FIRST_DELAY_MS + check * OTP_STATUS_INTERVAL_MS;
}

/**
 * 这一次查询**还该等多久**：目标时刻减去已经过去的时间（不早于 0）。
 * 调用方在每次查询前用 `Date.now() - 发出那一刻` 现算，上一发慢一点也不会把后面两发往后拖。
 */
export function otpStatusWaitMs(check: number, elapsedMs: number): number | null {
  const at = otpStatusDelayMs(check);
  if (at === null) return null;
  return Math.max(0, at - Math.max(0, elapsedMs));
}

/**
 * start 回包里有没有可用的 requestId。
 * ★ 老服务端没有这一位 → 整段退信提示不启动；空串 / 非字符串一律当没有。
 */
export function hasOtpRequestId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * 把一次查询（或一次失败）压成三档：
 *   · 200 + `deliveryFailed === true` → hint（只有这一格显示提示）；
 *   · 404 → stop（这台服务端没有这个端点，别每 15 秒再撞一次）；
 *   · 其余（200 false / 别的非 2xx / 网络失败 status 0）→ quiet（这一拍静默，按计划下一拍再查）。
 * ★ `deliveryFailed` 只认严格 true：`"true"`、1 都不算 —— 形状变了宁可不说，不能误报「邮件没收到」。
 */
export function otpStatusOutcomeOf(status: number, body: unknown): OtpStatusOutcome {
  if (status === 404) return "stop";
  const b = (body ?? {}) as { deliveryFailed?: unknown };
  return status === 200 && b.deliveryFailed === true ? "hint" : "quiet";
}

/**
 * 同一 requestId 只提示一次。
 * 调用方把已经弹过的 id 记进 Set；三次轮询里后两次命中 true 也不会再弹一遍。
 */
export function shouldPromptOnce(prompted: ReadonlySet<string>, requestId: string): boolean {
  return !prompted.has(requestId);
}

/**
 * 提示行上的「点这里重发」能不能点：冷却中灰着。
 * ★ 与 OtpCodeField 原来那颗发送键共用同一个 cooldown（服务端 OTP_RESEND_COOLDOWN_SECONDS），
 *   这里只是把「冷却 > 0 就拦」写成一份可跑的判断，不让提示行与发送键各判一遍。
 */
export function resendAllowed(cooldown: number): boolean {
  return !(cooldown > 0);
}
