// 验证码输入行：6 位码 + 「发送 / 重发」按钮（含冷却读秒）+ 「邮件可能没收到」提示。
//
// ★ 为什么抽出来（2026-11-30）：注册两步式的第二步与游客升级面板是**同一件事** ——
//   一颗码框、一颗会读秒的发送键、同样的 `OTP_RESEND_COOLDOWN_SECONDS` 冷却（60s）。
//   抄两份的下场是冷却只在一处修、另一处还在 30s，用户点了只拿到 429 看起来像坏了。
// ★ 冷却值由宿主给（游客绑定会读服务端回包的 cooldown；注册用常量），这里只负责显示与禁用。
// ★★ 2026-12-02 退信提示也放在这里，理由同上：注册与游客升级共用同一行验证码，
//   提示不能只在注册页出现。判据（什么时候轮询 / 什么回包才提示 / 同一 requestId 只提示一次）
//   全在零依赖的 data/otpStatus，这里只做「定时查 → 命中就多画一行 → 点重发复用宿主那颗 onSend」。
//   ★ 服务端 #170 未部署时 requestId 不存在 → 这段整个不启动；404 也静默停下。
import { useEffect, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { emailOtpStatus } from "../../api/auth";
import { ApiError } from "../../api/client";
import {
  hasOtpRequestId,
  otpStatusOutcomeOf,
  otpStatusWaitMs,
  resendAllowed,
  shouldPromptOnce,
  type OtpStatusOutcome,
} from "../../data/otpStatus";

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
  /**
   * 发码回包里的 requestId（服务端 #170；老服务端没有这一位）。
   * ★ 仅内存：拿到就交给这里轮询退信状态，不落盘、不写日志 —— 它只是这一次发码的查询凭据。
   */
  requestId?: string | null;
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
  requestId = null,
}: OtpCodeFieldProps) {
  const { t } = useLingui();
  /** 「邮件可能没收到」那一行：命中一次就画出来，之后一直留着（见下面 effect 的 ★） */
  const [hintUp, setHintUp] = useState(false);
  /** 已经提示过的 requestId：同一张 id 的三次轮询里只弹一次 */
  const prompted = useRef<Set<string>>(new Set());

  useEffect(() => {
    // 老服务端 / 还没发过码 → 整段不启动（连一次 fetch 都不发）
    if (!hasOtpRequestId(requestId)) {
      setHintUp(false);
      return;
    }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // ★ 这一轮轮询的起点：三次查询按「发出后 15 / 30 / 45s」的绝对时刻排，
    //   不是「上一次查完再等 30s」—— 后者会把第三发推到 90s（2026-12-02 模拟器实测）。
    const startedAt = Date.now();

    const check = async (attempt: number) => {
      const wait = otpStatusWaitMs(attempt, Date.now() - startedAt);
      if (wait === null) return; // 3 次查完（15 / 30 / 45s）就不再查
      timer = setTimeout(() => {
        void (async () => {
          if (!alive) return;
          let outcome: OtpStatusOutcome = "quiet";
          try {
            outcome = otpStatusOutcomeOf(200, await emailOtpStatus(requestId));
          } catch (e) {
            // ★ 静默降级：404 = 老服务端没有这个端点 → 停；网络失败 / 别的非 2xx → 下一拍再试。
            //   这里一个字符都不许上屏 —— 退信提示不能反过来把注册搅黄。
            outcome = otpStatusOutcomeOf(e instanceof ApiError ? e.status : 0, null);
          }
          if (!alive) return;
          if (outcome === "hint") {
            if (shouldPromptOnce(prompted.current, requestId)) {
              prompted.current.add(requestId);
              setHintUp(true);
            }
            return; // 已提示，不必再查同一张 id
          }
          if (outcome === "stop") return;
          void check(attempt + 1);
        })();
      }, wait);
    };

    void check(0);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [requestId]);

  // ★ 提示行一出现就留到这一行验证码卸载为止（不因重发换 requestId 而消失）：
  //   重发之后冷却还有 60s，提示行要能「灰着 + 读剩余秒数」告诉用户那一下到底发出去没有；
  //   收不到新提示时它会一直留在这——文案本身就是「没收到？点这里重发」，不是一次性 toast。
  const canResend = resendAllowed(cooldown);
  const resendLive = canResend && !sending && !disabled;

  return (
    <div className="flex flex-col gap-1">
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

      {/* 「邮件可能没收到」：验证码框正下方一行。冷却未到 = 灰着并读剩余秒数；
          与发送键共用同一个 cooldown，所以不会出现「提示能点、发送键还在冷却」的两把尺。 */}
      {hintUp && (
        <button
          type="button"
          onClick={() => {
            if (resendLive) onSend();
          }}
          disabled={!resendLive}
          className={`self-start text-left text-xs leading-relaxed underline underline-offset-2 ${
            resendLive ? "text-brand active:opacity-60" : "text-slate-500"
          }`}
        >
          <Trans>邮件可能没收到，点这里重发</Trans>
          {!canResend && (
            <span className="ml-1 text-slate-500">
              <Trans>（{cooldown}s 后可重发）</Trans>
            </span>
          )}
        </button>
      )}
    </div>
  );
}
