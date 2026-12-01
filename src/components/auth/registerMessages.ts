// 注册失败的「人话」映射 —— 注册表单与游客升级面板共用（2026-11-30）。
//
// ★ 为什么单独一份：服务端把好几种完全不同的原因塞进同一批状态码 / 同一批码
//   （400 VALIDATION_ERROR 里既有"验证码错了"也有"过期 / 输太多次"，409 DUPLICATE 与
//   start 的 400 "username or email already in use" 都是"已注册"），界面若各写一份
//   `if (e.code === ...)`，纠正一处必然漏另一处。种类判定在零依赖的 data/registerFlow
//   （构建里跑正反例），这里只负责把它翻成中文并拼上 retryAfter。
import { t } from "@lingui/core/macro";
import { ApiError } from "../../api/client";
import { registerFailureKind, retryAfterMinutesOf, retryAfterSecondsOf, type RegisterFailure } from "../../data/registerFlow";

/** 把 ApiError / 普通 Error / 任意抛出物收成本模块要的几格（不打印回包，凭据不会进日志） */
function failureOf(e: unknown): RegisterFailure {
  if (e instanceof ApiError) return { code: e.code, message: e.message, details: e.details, status: e.status };
  if (e instanceof Error) return { message: e.message };
  return { message: String(e) };
}

/**
 * 注册链路上的一句话错误提示。认不出的原因**原样显示服务端那句** —— 猜错原因比不解释更糟。
 * 注意：这里的 msgid 与 `data/registerFlow` 的种类一一对应，加一种就在两处一起加。
 */
export function registerErrorText(e: unknown): string {
  const f = failureOf(e);
  switch (registerFailureKind(f)) {
    case "duplicate":
      // 409 DUPLICATE 与 start 的 400 都落这里：两条路的下一步都是「去登录」
      return t`这个邮箱 / 用户名已注册，直接登录`;
    case "register_rate_limited": {
      // ★ 服务端 details.retryAfter 是秒（429 REGISTER_RATE_LIMITED 同时给 Retry-After 头）。
      //   这里说分钟：向上取整，读不到就退回一句不编数的。
      const mins = retryAfterMinutesOf(f);
      return mins ? t`尝试太频繁，请 ${mins} 分钟后再试` : t`尝试太频繁，请稍后再试（也可以换个网络）`;
    }
    case "otp_required":
      return t`这台服务器要求邮箱验证码，请先获取验证码再注册`;
    case "otp_invalid":
      return t`验证码不对，请检查后重试`;
    case "otp_expired":
      return t`验证码已过期，重新获取一个`;
    case "otp_invalid_or_expired":
      return t`验证码不正确或已过期，重新获取一个`;
    case "otp_used":
      return t`这个验证码已经用过了，重新获取一个`;
    case "otp_locked":
      return t`验证码输错太多次，重新获取一个`;
    case "otp_cooldown": {
      const sec = retryAfterSecondsOf(f);
      return sec ? t`验证码刚发过，${sec} 秒后可重发` : t`验证码刚发过，稍等一下再重发`;
    }
    default:
      return f.message?.trim() || t`注册没成功，稍后再试`;
  }
}
