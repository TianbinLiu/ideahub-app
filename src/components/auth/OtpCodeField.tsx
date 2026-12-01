// 验证码输入行：6 位码 + 「发送 / 重发」按钮（含冷却读秒）。
//
// ★ 为什么抽出来（2026-11-30）：注册两步式的第二步与游客升级面板是**同一件事** ——
//   一颗码框、一颗会读秒的发送键、同样的 `OTP_RESEND_COOLDOWN_SECONDS` 冷却（60s）。
//   抄两份的下场是冷却只在一处修、另一处还在 30s，用户点了只拿到 429 看起来像坏了。
// ★ 冷却值由宿主给（游客绑定会读服务端回包的 cooldown；注册用常量），这里只负责显示与禁用。
import { useLingui } from "@lingui/react/macro";

/** 登录 / 注册 / 绑定共用的输入框外观（与 AuthPanel 原来的 INPUT 逐字一致） */
export const AUTH_INPUT =
  "w-full rounded-xl border border-slate-700 bg-panel px-3.5 py-2.5 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:border-brand";

/** 重发冷却。与服务端 OTP_RESEND_COOLDOWN_SECONDS 默认值对齐 —— 比它短的话用户点了只会拿到 429 */
export const OTP_RESEND_SEC = 60;

export interface OtpCodeFieldProps {
  value: string;
  onChange: (v: string) => void;
  /** 点了发送 / 重发（宿主自己调发码接口；这里不碰网络） */
  onSend: () => void;
  /** 正在发码（只管这颗键的字；整页 busy 由宿主另给 disabled） */
  sending: boolean;
  /** 剩余冷却秒数；0 = 可点 */
  cooldown: number;
  /** 已经发过至少一次 → 冷却结束后那颗键写「重发」而不是「发送验证码」 */
  sent?: boolean;
  /** 整页忙（提交中等）时一并灰掉 */
  disabled?: boolean;
  /** 回车（宿主要提交时用） */
  onEnter?: () => void;
}

export default function OtpCodeField({
  value,
  onChange,
  onSend,
  sending,
  cooldown,
  sent = false,
  disabled = false,
  onEnter,
}: OtpCodeFieldProps) {
  const { t } = useLingui();
  return (
    <div className="flex gap-2">
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onEnter?.();
        }}
        placeholder={t`6 位验证码`}
        inputMode="numeric"
        autoComplete="one-time-code"
        className={`${AUTH_INPUT} flex-1`}
      />
      <button
        type="button"
        onClick={onSend}
        disabled={disabled || sending || cooldown > 0}
        className="flex-none rounded-xl bg-panel px-3.5 text-xs text-slate-200 ring-1 ring-slate-700 active:opacity-60 disabled:opacity-40"
      >
        {sending ? t`发送中…` : cooldown > 0 ? `${cooldown}s` : sent ? t`重发` : t`发送验证码`}
      </button>
    </div>
  );
}
