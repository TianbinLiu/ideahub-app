// 游客受限入口的统一提示（2026-11-29，App 转向 阶段 2；同日主人收紧权限）。
//
// ★★ 为什么要有这一处：游客**只能浏览视频 + 存本机**（2026-11-29 主人原话：
//   「游客不可游玩、不给券和 AI 额度，游客只能点击手机入口去浏览视频。」）。
//   被挡的入口散在全 app 十几个地方（大厅开局、对局商店、券与 token 那两个读数、创意工坊、
//   发布页、首页右栏关注、评论抽屉、个人页钱包、做同款…），如果在每个入口各写一句 toast，
//   说法会分叉，而且"游客点了一下什么都发生了"与"页面坏了"分不开。
//   这里做**一个模块级的小 store**：受限入口调 `blockedForGuest()`，App 根上的
//   components/auth/GuestGateHost 订阅它、画同一张卡（说明 + 「升级为正式账号」）。
//
// ★ 判据只问 data/guest.guestAllows 与 data/account.isGuest()（铁律六）：
//   这里不判"是不是游客"以外的东西，也不自己存一份游客标志。
//   ★ 在线游客的能力位由服务端下发（data/guestCaps），本文件照样只问 guestAllows。
// ★ 为什么不用 toast：这张卡要能放两颗键（去升级 / 先去玩），而且必须**挡住**那一次动作 ——
//   toast 会在两秒后消失，用户回头再点还是同样的结果。
import { isGuest } from "./account";
import { guestAllows, type GuestFeature, type GuestSocialKind } from "./guest";

export interface GuestGateState {
  feature: GuestFeature;
  /** 社交那一格的具体动作（关注 / 评论 / 私信）；其它格为 undefined */
  social?: GuestSocialKind;
}

let state: GuestGateState | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) fn();
}

export function guestGateState(): GuestGateState | null {
  return state;
}

export function subscribeGuestGate(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** 打开提示卡（同一时刻只摆一张；后来的覆盖前一张的 feature 文案） */
export function askGuestUpgrade(feature: GuestFeature, social?: GuestSocialKind): void {
  state = { feature, ...(social ? { social } : {}) };
  emit();
}

export function closeGuestGate(): void {
  if (!state) return;
  state = null;
  emit();
}

/**
 * 受限入口的守卫。**调用方照这个形状用**：
 *
 *   onClick={() => {
 *     if (blockedForGuest("publish")) return;   // 游客：弹统一提示卡，什么都不做
 *     …真正的动作…
 *   }}
 *
 * 返回 true 表示"已经拦下并提示过了"（调用方立刻 return）。
 * ★ 正式账号 / 离线本机账号（非游客）一律返回 false —— 这只挡游客，不改变现有登录墙。
 */
export function blockedForGuest(feature: GuestFeature, social?: GuestSocialKind): boolean {
  if (!isGuest()) return false;
  if (guestAllows(feature)) return false;
  askGuestUpgrade(feature, social);
  return true;
}

/**
 * **请求层的死闸**：游客此刻能不能生成内容（任何 /api/ark 请求之前问它）。
 *
 * ★★ 与 blockedForGuest("ai") 的分工（前后端双闸里的前端那一半）：
 *   · blockedForGuest 是**界面入口**的守卫：弹那张统一提示卡并返回 true（调用方 return）；
 *   · 这里是**发请求之前**的最后一道：ai/arkClient 与 ai/minimaxVideo 在花钱那一发之前调它，
 *     保证"界面上漏了一个入口、或者某条流程绕过了按钮"也绝不会真的发出生成请求。
 *   服务端还有第三道（写操作 / 生成对游客 403 GUEST_FORBIDDEN，另一仓）。
 * ★ 判据仍然只有一处：guestAllows("ai")（在线游客看服务端的 guestAi，离线按本机规则 false）。
 */
export function guestBlocksAi(): boolean {
  return isGuest() && !guestAllows("ai");
}

/** 服务端没开游客能力位时，启动页不摆「游客」这颗键；这个标志由启动页写、别处只读 */
let guestEntryAvailable = true;

export function setGuestEntryAvailable(on: boolean): void {
  if (guestEntryAvailable === on) return;
  guestEntryAvailable = on;
  emit();
}

/** 这台服务端今天能不能创建游客（离线本机游客也算可用；在线且没开能力位 = 不可用） */
export function guestEntryEnabled(): boolean {
  return guestEntryAvailable;
}
