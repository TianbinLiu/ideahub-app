// 游客 → 正式账号：绑定面板（2026-11-29，App 转向 阶段 2）。
//
// 契约（服务端 agent-89 2026-11-29 定稿，详见 api/auth.ts 那一段 ★★）：
//   ① POST /api/auth/guest/upgrade/start { mode, email?|phone? } → 发 OTP（409 ACCOUNT_TAKEN = 已被别的账号占用）
//   ② POST /api/auth/guest/upgrade/verify { mode, email?|phone?, code, username, password, displayName? }
//      → 同一个 _id 变成正式账号 + 新 token（tokenVersion++ 后旧游客 token 立即 401）
// ★ 没有 challengeId：OTP 沿用 /email/register/* 那套（按 target+purpose 查最新一条），验码时把目标再传一次。
// ★★ 口径（主人拍板）：绑定成功 = 沿用同一账号 id。所以成功之后**什么都不用搬** ——
//   本机卡片 / 草稿 / 剪辑稿都按 userId 存，id 不变就在。收尾走 data/account.guestUpgradeVerify。
// ★ 服务端升级能力位（capabilities.guestUpgrade）为空 = 绑定接口还没上线：
//   这里**不摆一个点了必 404 的表单**，改走现有注册流程并如实说"这是一个新账号"。
import { useEffect, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useNavigate } from "react-router";
import { fetchCapabilities, type AuthCapabilities } from "../../api/auth";
import { ApiError } from "../../api/client";
import { guestUpgradeStart, guestUpgradeVerify, isGuest, isRemoteMode } from "../../data/account";

const INPUT =
  "w-full rounded-xl border border-slate-700 bg-panel px-3.5 py-2.5 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:border-brand";

/** 重发冷却与服务端 OTP_RESEND_COOLDOWN_SECONDS 默认值对齐（与 AuthPanel 同一个数） */
const RESEND_SEC = 60;

export interface GuestUpgradePanelProps {
  /** 放弃 / 绑定接口不可用 / 不是游客时去哪（启动页给：当前页或竖屏首页，不会是游客进不去的大厅） */
  next: string;
  /** 绑定**成功**之后去哪（缺省 = next）。★ 2026-11-29 主人点名：升级完直接进大厅，别让用户自己找 */
  done?: string;
  /** 绑定成功 / 放弃 / 去注册的收尾（启动页用它导航） */
  onDone: (to?: string) => void;
}

export default function GuestUpgradePanel({ next, done, onDone }: GuestUpgradePanelProps) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const remote = isRemoteMode();
  const guest = isGuest();
  const [caps, setCaps] = useState<AuthCapabilities | null>(null);
  const [capsLoading, setCapsLoading] = useState(remote);
  const [mode, setMode] = useState<"email" | "phone">("email");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [nick, setNick] = useState("");
  const [code, setCode] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");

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

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const target = mode === "email" ? email.trim() : phone.trim();
  const upgradeOffered = !!caps && (caps.guestUpgrade.includes("email") || caps.guestUpgrade.includes("phone"));

  function fail(e: unknown) {
    // ★ 两个冲突码给能照着做的话（服务端契约：409 ACCOUNT_TAKEN / USERNAME_TAKEN）。
    //   其余错误原样显示服务端那句 —— 猜错原因比不解释更糟。
    if (e instanceof ApiError && e.code === "ACCOUNT_TAKEN") {
      setErr(t`这个邮箱 / 手机号已经有一个正式账号了。可以先用那个账号登录（游客期间的卡片与草稿还在这台设备上），或者换一个。`);
      return;
    }
    if (e instanceof ApiError && e.code === "USERNAME_TAKEN") {
      setErr(t`这个用户名已经被占用了，换一个。`);
      return;
    }
    const text = e instanceof Error ? e.message : String(e);
    setErr(text);
  }

  async function sendCode() {
    if (busy || sending || cooldown > 0) return;
    setErr("");
    setNote("");
    if (mode === "email" && !email.trim()) return setErr(t`请先填邮箱`);
    if (mode === "phone" && !/^1[3-9]\d{9}$/.test(phone.trim())) return setErr(t`请输入有效的中国大陆手机号`);
    setSending(true);
    try {
      const out = await guestUpgradeStart({ mode, ...(mode === "email" ? { email: email.trim() } : { phone: phone.trim() }) });
      setCooldown(out.cooldown && out.cooldown > 0 ? out.cooldown : RESEND_SEC);
      setNote(t`验证码已发出，10 分钟内有效`);
    } catch (e) {
      fail(e);
    } finally {
      setSending(false);
    }
  }

  async function submit() {
    if (busy) return;
    setErr("");
    if (!target) return setErr(mode === "email" ? t`请先填邮箱` : t`请先填手机号`);
    if (!username.trim()) return setErr(t`请填一个用户名（登录用）`);
    if (password.length < 6) return setErr(t`密码至少 6 位`);
    if (!code.trim()) return setErr(t`请输入验证码`);
    setBusy(true);
    try {
      await guestUpgradeVerify({
        mode,
        ...(mode === "email" ? { email: target } : { phone: target }),
        code: code.trim(),
        username: username.trim(),
        password,
        ...(nick.trim() ? { displayName: nick.trim() } : {}),
      });
      // ★ 同一个 id：这里不用搬任何本机数据（见文件头 ★★）
      // ★ 成功落 done（大厅），不是"带回来的当前页"：升级完的下一步是去玩
      onDone(done ?? next);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  // ── 不能绑的三种情况：不摆一个点了必然失败的界面 ─────────────────────
  if (!remote) {
    return (
      <div className="flex flex-col items-center gap-3 py-4 text-center">
        <p className="text-sm leading-relaxed text-slate-300">
          <Trans>绑定要连服务器。现在这台设备没连上，游客可以照常浏览视频、照常存本机。</Trans>
        </p>
        <button onClick={() => onDone(next)} className="rounded-xl bg-brand px-4 py-2 text-sm font-bold text-ink">
          <Trans>先回首页</Trans>
        </button>
      </div>
    );
  }
  if (!guest) {
    return (
      <div className="flex flex-col items-center gap-3 py-4 text-center">
        <p className="text-sm leading-relaxed text-slate-300">
          <Trans>当前登录的不是游客账号，不需要绑定。要换成正式账号请直接登录或注册。</Trans>
        </p>
        <button
          onClick={() => navigate(`/login?next=${encodeURIComponent(next)}`)}
          className="rounded-xl bg-brand px-4 py-2 text-sm font-bold text-ink"
        >
          <Trans>去登录 / 注册</Trans>
        </button>
      </div>
    );
  }
  if (capsLoading) {
    return (
      <div className="py-8 text-center text-xs text-slate-400">
        <Trans>正在确认绑定方式…</Trans>
      </div>
    );
  }
  if (!upgradeOffered) {
    return (
      <div className="flex flex-col gap-3 py-2">
        <p className="text-sm leading-relaxed text-slate-300">
          <Trans>
            这台服务器还没开通游客绑定（绑定接口还在上线中）。现在注册会建一个新账号；
            游客期间的本机数据仍留在这台设备上，绑定接口上线后可以合并。
          </Trans>
        </p>
        <button
          onClick={() => navigate(`/login?next=${encodeURIComponent(next)}`)}
          className="rounded-xl bg-brand px-4 py-2 text-sm font-bold text-ink"
        >
          <Trans>用邮箱注册新账号</Trans>
        </button>
        <button onClick={() => onDone(next)} className="py-1 text-xs text-slate-400">
          <Trans>先继续用游客</Trans>
        </button>
      </div>
    );
  }

  const modes = (["email", "phone"] as const).filter((m) => caps?.guestUpgrade.includes(m));

  return (
    <div className="flex flex-col gap-2.5">
      {modes.length > 1 && (
        <div className="flex rounded-xl bg-panel p-1">
          {modes.map((m) => (
            <button
              key={m}
              onClick={() => {
                setMode(m);
                setErr("");
                setNote("");
                setCode("");
              }}
              aria-pressed={mode === m}
              className={`flex-1 rounded-lg py-2 text-sm transition ${mode === m ? "bg-brand font-semibold text-ink" : "text-slate-400"}`}
            >
              {m === "email" ? t`用邮箱绑定` : t`用手机号绑定`}
            </button>
          ))}
        </div>
      )}

      {mode === "email" ? (
        <input
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={t`邮箱`}
          type="email"
          autoComplete="email"
          className={INPUT}
        />
      ) : (
        <input
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder={t`手机号（中国大陆）`}
          type="tel"
          inputMode="numeric"
          autoComplete="tel"
          className={INPUT}
        />
      )}
      <input
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        placeholder={t`用户名（登录用，字母数字下划线）`}
        autoComplete="username"
        className={INPUT}
      />
      <input
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        placeholder={t`密码（至少 6 位）`}
        type="password"
        autoComplete="new-password"
        className={INPUT}
      />
      <input value={nick} onChange={(e) => setNick(e.target.value)} placeholder={t`昵称（可留空）`} className={INPUT} />
      <div className="flex gap-2">
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder={t`6 位验证码`}
          inputMode="numeric"
          autoComplete="one-time-code"
          className={`${INPUT} flex-1`}
        />
        <button
          onClick={() => void sendCode()}
          disabled={busy || sending || cooldown > 0}
          className="flex-none rounded-xl bg-panel px-3.5 text-xs text-slate-200 ring-1 ring-slate-700 active:opacity-60 disabled:opacity-40"
        >
          {sending ? t`发送中…` : cooldown > 0 ? `${cooldown}s` : t`发送验证码`}
        </button>
      </div>

      {err && <div className="text-xs leading-relaxed text-danger-300">{err}</div>}
      {note && !err && <div className="text-xs text-ok-300">{note}</div>}

      <button
        onClick={() => void submit()}
        disabled={busy}
        className="w-full rounded-xl bg-brand py-2.5 text-sm font-bold text-ink transition hover:brightness-110 active:opacity-60 disabled:opacity-40"
      >
        {busy ? t`处理中…` : t`绑定并进入`}
      </button>
      <p className="text-center text-[11px] leading-relaxed text-slate-500">
        <Trans>绑定的就是这个游客账号：卡片、卡组、对局记录都还在，不用搬家。</Trans>
      </p>
    </div>
  );
}
