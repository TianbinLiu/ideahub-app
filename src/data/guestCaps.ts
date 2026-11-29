// 游客能力位：**去问服务端、记一场会话**（2026-11-29，主人收紧游客权限）。
//
// ★★ 为什么单独一份、而不是塞进 data/guest.ts：
//   ① data/guest 必须**零运行时依赖**（构建里 scripts/check-guest.mjs 用 Node 直接 import 它跑
//      正反例；那里一 import 网络层，整棵 App 模块图都会被拖进构建门禁）；
//   ② 「服务端怎么说」与「本地规则是什么」是两件事：前者是网络 + 时机，后者是纯规则。
//      规则在 data/guest（guestAllows 一处），这里只负责**把服务端那四位搬到规则那一侧**。
// ★ 只活一场会话，**不落盘**：
//   · 跨会话拿旧结论 = 把一台刚收紧的服务器当成还开着（或反过来），而这一位决定"能不能玩 / 能不能花钱"；
//   · 换账号（token 变了）当场作废：不拿上一个人的服务器结论决定这个人能玩什么；
//   · 问不到（离线 / 老服务端 / 超时）就保持 null —— data/guest 按本机规则（四项全 false）兜底。
// ★ 谁触发：App 根的 GuestCapsProbe（已登录且是游客）与启动页登录成功那一刻。两处都调
//   refreshGuestCaps()，共用一发（单飞 + 节流），代价是一次 GET /api/auth/capabilities。
import { fetchCapabilities, type AuthCapabilities } from "../api/auth";
import { getToken } from "../api/client";
import { isRemoteMode } from "./account";
import { setGuestServerCaps, type GuestServerCaps } from "./guest";

/** 两次自动重问之间至少隔多久（App 根会在登录态变化时调它，页面重渲不该每次都发一发） */
const RETRY_MS = 60_000;

let inflight: Promise<void> | null = null;
let lastTry = 0;
/** 上一次把结论落地时的登录态（换人就作废，见文件头） */
let knownFor: string | null = null;
/** 结论每变一次 +1：界面（大厅的券 / 额度格、upgrade 提示）订阅它重渲 */
let version = 0;
const listeners = new Set<() => void>();

export function subscribeGuestCaps(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** 现在的版本号（useSyncExternalStore 的快照；与服务端那四位变化一一对应） */
export function guestCapsVersion(): number {
  return version;
}

function emit(): void {
  version++;
  for (const fn of listeners) fn();
}

/**
 * 能力位（整份 `GET /api/auth/capabilities` 的回包）→ 游客那四位的映射。**唯一一处**。
 * ★ 缺一位就不写这一位（= 不知道），别补 false：服务端以后放开某一位时 App 这一半不用改。
 */
export function guestCapsOf(caps: AuthCapabilities | null): GuestServerCaps | null {
  if (!caps) return null;
  const out: GuestServerCaps = {};
  if (caps.guestPlay !== undefined) out.play = caps.guestPlay;
  if (caps.guestAi !== undefined) out.ai = caps.guestAi;
  if (caps.guestTickets !== undefined) out.tickets = caps.guestTickets;
  if (caps.guestWallet !== undefined) out.wallet = caps.guestWallet;
  // 四位一个都没下发 = 老服务端：回 null（本机规则），不要回一个空对象装作"问到了"
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * 把一份已经拿到手的能力位落进规则层（启动页已经为游客入口问过一次，别再发第二发）。
 * ★ token 变了就重新记 "这是谁的结论"。
 */
export function applyGuestCaps(caps: AuthCapabilities | null): void {
  setGuestServerCaps(guestCapsOf(caps));
  knownFor = getToken();
  emit();
}

/** 作废（退出登录 / 换账号 / 离线）：回到本机规则 */
export function resetGuestCaps(): void {
  if (knownFor === null) return;
  knownFor = null;
  setGuestServerCaps(null);
  emit();
}

/**
 * 问一次服务端，把游客四位落地。
 * @param force true = 跳过节流（刚登录 / 刚升级完，界面下一次判断就该用新结论）
 * ★ 离线模式（没配服务器）一次都不发；没登录不发（这个端点虽然 auth:false，但结论只对游客有意义，
 *   而且启动页在没登录时本来就会问一次拿游客入口的能力位）。
 * ★ 失败静默：问不到 = 不知道 = 本机规则（data/guest 已经是最严的那一档，不用再报一次错）。
 */
export function refreshGuestCaps(force = false): Promise<void> {
  if (!isRemoteMode()) return Promise.resolve();
  if (inflight) return inflight;
  if (!force && Date.now() - lastTry < RETRY_MS) return Promise.resolve();
  lastTry = Date.now();
  const token0 = getToken();
  inflight = (async () => {
    try {
      const caps = await fetchCapabilities();
      // 期间换了账号（退出 / 升级成正式）：这一发是上一个人的结论，丢掉
      if (getToken() !== token0) return;
      applyGuestCaps(caps);
    } catch {
      /* 断网 / 超时：保持手上那一份（本机规则或这一场会话上一次问到的） */
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}
