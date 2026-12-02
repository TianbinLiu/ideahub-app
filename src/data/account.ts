// 账号与用户资产仓（用户 / 卡片 / 卡组）。双模式，与 data/videos.ts 同一套路：
//
//   远端模式（配了 VITE_API_BASE）：readyAccount() 用 localStorage 里的 JWT 换回当前用户，
//     再拉 /api/branch/cards 与 /api/branch/decks 填内存；写操作先改内存再后台打 API。
//   离线模式（没配）：原来的本地账号 + IndexedDB 实现，完整保留。
//
// 页面读的全是同步函数（myCards() / currentUser() / isFollowing()…），签名一个没动；
// 变更仍通过 subscribeAccount + 版本号广播，远端回包回填时也走同一条广播。
import { i18n } from "@lingui/core";
import { msg, t } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";
import { V3_CARD_WIPE_MS, Card, SHARE_NOTE_MAX, uid, viewTag, type CardView } from "../types";
// data → mock 是既有方向（data/videos.ts 也从 mock/frames 取种子帧），不成环
import { MARKET_DECKS, marketCardsByName } from "../mock/ai";
import { claimPendingTerms, reconcileTermsWithServer } from "./agreements";
// 游客身份的本机半边（guestKey 与"以前来过"标记）；能力矩阵在 data/guest，限制入口在 data/guestGate
import { ensureGuestKey, guestSeenBefore, markGuestSeen } from "./guest";
import { showToast } from "./toast";
import { claimLegacyVoices, removeVoice } from "./cardVoice";
import { adoptRemoteAssets, assetOf, claimLegacyAssets, hasAsset, removeAsset, saveAsset, setAssetSyncIssue, type CardAsset } from "./cardAsset";
import { PLANS, PLATFORM_CUT, VIDEO_TIERS, apiCase, blockoutBlockOf, blockoutPriceIssue, fmtTokens, joinTierNames, modelLabel, planOf, providerOf, r2vBlockOf, r2vPriceIssue, tierModelId, tierModelLabel, tierOf, tierRetireDay, tierRetired, type R2vScope, type VideoTier } from "./economy";
import { cardInputOf, modelsOfTiers, type VideoModelOf } from "./cardFit";
import { serverFreeVideo, serverSupports, subscribeServerCaps } from "./serverCaps";
// 工坊游戏券（G4 收尾）：canAfford 认券 —— 券由服务端扣、不进 token 钱包，所以"余额不够"这一条对带券的那一发不该拦。
// ★ 方向：account → gameTickets 单向（gameTickets 反过来 import account 会成环，那边文件头也钉着）
import { canPayWithTicket } from "./gameTickets";
import { minimaxV2Offered, minimaxV2Unsettled, refreshVideoZone, subscribeVideoZone, videoZone, zoneDenies, zoneIsRegional, type VideoProvider } from "./videoZone";
import { stepAsideOf, tierGoOf } from "./videoZoneRules";
import { providerPref } from "./videoProvider";
import { FREE_DEFAULT_CHAIN, PAID_DEFAULT_CHAIN, SEEDANCE_2_5, firstLiveTierId, providerOfModel, upstreamResOf } from "./videoTierTable";
import { idbGet, idbRead, idbSet } from "./db";
// 转存（dataURL → 永久 URL）的唯一入口，与发布/换封面/详情页加图共用（铁律六）
import { toPermanentUrl } from "./publishAssets";
// ★ 刻意不再 import setToken：token 的生命周期只有两个主人 ——
//   api/client.ts（服务端回 401 时清）与 api/auth.ts（用户显式登出）。
//   业务层一插手就会出现"网络抖一下把人登出"这种破坏性降级（见 adoptFromToken）。
import { API_ON, ApiError, emitApiError, getToken, resetServerProbe, serverAlive, setToken, AUTH_EXPIRED_EVENT } from "../api/client";
import * as authApi from "../api/auth";
import * as branch from "../api/branch";
import * as walletApi from "../api/wallet";
import { PlayBilling, playBillingAvailable, type PlayPurchase } from "../utils/playBilling";
import { nativeErrorCode } from "../utils/nativeLoginError";

export interface User {
  id: string;
  /** 登录标识（手机号或昵称，本地账号下唯一） */
  account: string;
  /** 公开数字 UID（服务端发的 9 位随机数）。离线账号没有 */
  uid?: number;
  name: string;
  /** emoji 或 dataURL */
  avatar: string;
  bio: string;
  /** IP 属地（2026-10-30）：服务端 /api/auth/me 给的粒度（国家码 + 境内省名）；离线账号 / 老服务端没有，个人页那一行就不画 */
  ipRegion?: { country: string; region: string };
  /** 关注的用户 id/作者名（本地账号阶段用作者名，接 server 后换 id） */
  following: string[];
  /** 收藏的视频 id（老账号可能缺字段，读写处 ??= 兜底） */
  collects?: string[];
  /**
   * token 钱包：plan=套餐额度（付费套餐每月发放；免费版每天补，优先扣），addon=直充/创作收益/新人额度（不过期）。
   * day = 免费额度上一次补到哪一天（UTC 自然日 YYYY-MM-DD，离线账本才用；服务端那份在 tokenWallet.day）。
   */
  wallet?: { plan: number; addon: number; day?: string };
  /** 离线账本：付过钱没有（充值 / 买付费套餐过一次就是 true，再也不回 false）—— 服务端 tokenWallet.paidEver 的离线镜像 */
  paidEver?: boolean;
  /** 当前订阅套餐 id（data/economy PLANS）；缺省=free */
  planId?: string;
  /** 已解锁的付费内容，键 `${videoId}:${partIndex}` */
  purchases?: string[];
  /**
   * 服务端角色（"user" / "admin" / …）。**只由服务端写**，本地永远不自己造。
   *
   * ★ 缺省（老服务端不返回 / 离线模式压根没有服务端）一律当普通用户 —— 见 isAdmin()。
   * ★ 它不是安全边界，只是**界面开关**：真正的门在服务端（requireRole("admin")，
   *   而且 requireAuth 每次请求都从库里重读 role，不信 JWT 里的快照）。改这一行
   *   只能让自己多看见一个点了必然 403 的入口。
   */
  role?: string;
  /**
   * 游客账号（2026-11-29 阶段 2）。缺省 = 正式账号。
   * ★ 在线游客由服务端 User.guest 带下来；本机游客由 startGuest() 在离线兜底那一支填上。
   * ★ 「游客能做什么」不在这里判，统一问 data/guest.guestAllows（铁律六）。
   */
  guest?: boolean;
  createdAt: number;
}

export interface Deck {
  id: string;
  ownerId: string;
  name: string;
  /** 卡组详情页展示的简介（卡组编辑处填写） */
  intro?: string;
  cardIds: string[];
  /** 封面卡 id（卡组编辑页指定）；未设时取组内第一张，见 deckCoverOf */
  coverCardId?: string;
  createdAt: number;
  /** 是否已分享到创意工坊（仅远端模式有意义） */
  published?: boolean;
  /** 被别人装了多少次 */
  installs?: number;
  /** 装来的卡组记住来源，避免重复装 */
  sourceDeck?: string;
}

interface AccountDB {
  users: User[];
  /** 当前登录用户 id；null=未登录 */
  currentId: string | null;
  /** 用户拥有的卡片（工坊炼卡/市场入组产生） */
  cards: Array<Card & { ownerId: string; createdAt: number }>;
  decks: Deck[];
}

const KEY = "ideahub-app.account.v1";
const EMPTY: AccountDB = { users: [], currentId: null, cards: [], decks: [] };

let db: AccountDB | null = null;
const listeners = new Set<() => void>();
// 版本号供 useSyncExternalStore 做快照：账号对象是原地修改（引用不变），
// 直接拿对象当快照 React 察觉不到变化，必须用单调递增的版本号
let version = 0;

function emit() {
  version++;
  for (const fn of listeners) fn();
}

export function accountVersion(): number {
  return version;
}

export function subscribeAccount(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function readyAccount(): Promise<void> {
  // ★★ 先看**装载还在不在跑**，再看 db 有没有值 —— 顺序反过来就是一个静默的抢跑口子：
  //   `readyRemote()` 在 `await adoptFromToken()` **之前**就把 db 赋上了（那一步要先
  //   建好空库才能挂 auth:expired 监听）。于是在"库有了、人还没认领上"这段窗口里
  //   `if (db) return` 会让调用方**立刻拿到 resolve**，而它拿到的是一个
  //   `currentUser() === null` 的账号库 —— 和"这个人确实没登录"长得一模一样。
  //   readySocial() / videos.loadLiked() 都在注释里写着"必须先等账号库装完"，
  //   它们等到的其实是半截。（同一形状的坑见 authState 那段说明。）
  // StrictMode 下 effect 跑两遍，两次都可能在 db 还是 null 时进来 —— 复用同一个 Promise，
  // 远端模式下才不会连打两次 /api/auth/me + 卡片卡组。
  if (readyPromise) return readyPromise;
  if (db) return;
  // 开机顺手问一次出片地区（data/videoZone，不等它）：问到之前档位那一排照老样子全摆，问到之后这个地区不给的档才收起来 ——
  // 早问一拍，人走到创作入口时多半已经问到了，少看一次「摆出来又收回去」。直连 / 离线 / 老服务端上它什么都不发
  void videoZone();
  const p = (async () => {
    if (API_ON) {
      const ok = await readyRemote();
      if (ok) return;
      console.warn("[account] 服务器不可达，本次回退本地账号库");
      // ★ 关键：开机那一刻没网 ≠ 这一整次会话都该是离线的。
      //   探活结论整个会话只算一次，不重探的话网回来了也永远不会回到远端模式
      //   （真机实测：飞行模式冷启动 → 关飞行模式 → 等 120 秒仍是未登录）。
      armOnlineRetry();
    }
    await readyLocal();
  })()
    .catch((e) => {
      // ★★ 装载半截失败要把 db 撤掉（2026-09-10）：上面那句 `if (db) return` 会让开机闸的「重试」
      //   直接拿到 resolve —— 手里是一个半截的库，看起来就是"这个人没登录 / 铸的卡全没了"。
      //   撤成 null，重试才会真的再装一遍。
      db = null;
      throw e;
    })
    .finally(() => {
      readyPromise = null;
    });
  readyPromise = p;
  await p;
}

let readyPromise: Promise<void> | null = null;

async function readyLocal(): Promise<void> {
  // ★★ 读失败要抛（idbRead），不能 `?? EMPTY`（2026-09-10）：离线模式下账号与卡片只活在这一个键里，
  //   读不出来却当成空库 = 用户被登出、铸的卡全没了，而下一次 persist() 会拿这份空库把磁盘上那份盖掉。
  db = (await idbRead<AccountDB>(KEY)) ?? { ...EMPTY };
  // 结构兼容（旧版本可能缺字段）
  db.users ??= [];
  db.cards ??= [];
  db.decks ??= [];
  wipeLegacyAssetsLocal();
  claimLegacyCardSideStores();
  emit();
}

/**
 * 离线模式：升级前只按卡 id 存的肖像授权 / 声音样本，归给现在登录的这个人（只限他原创的卡）。
 * 远端模式那条在 syncCardAssets 里（那边知道哪张是装来的副本）。见 data/cardAsset 文件头 ★★。
 */
function claimLegacyCardSideStores(): void {
  const u = currentUser();
  // ★ 判 API_ON 不判 remoteOn()：配了服务器却没连上时登进来的是现编 id 的本机账号，不许它认领（见 deviceOwner.mayClaimLegacy 的 ★★）
  if (!u || !db || API_ON) return;
  const originals = db.cards.filter((c) => c.ownerId === u.id && !c.fromOthers).map((c) => c.id);
  void claimLegacyAssets(originals);
  void claimLegacyVoices(originals);
}

/**
 * 卡片系统 V2 的一次性清库（2026-08-24，用户拍板"全部清空"并知晓不可逆）：
 * 旧卡（种子演示卡 + V2 之前铸的）整批下场，圈选提取的新卡从零开始，
 * 种子铺设（seedStarterAssets）同日删除 —— 新账号开局就是空库。
 *
 * ★ 判据是**时间截线**而不是"删光再打标记"：迁移标记是每台设备一份的，
 *   多设备账号会在 A 机清完、造了新卡之后，被迟升级的 B 机再清一遍 ——
 *   截线让重跑天然无害（新卡 createdAt 恒在截线之后）。
 * ★ 种子卡另按 id 兜底（mkt_* / deck_seed_*）：老版本 App 在截线之后仍会铺种子，
 *   那批的 createdAt 晚于截线，光看时间会漏。
 */
const V2_CARD_WIPE_MS = Date.parse("2026-08-24T00:00:00+08:00");
// ★ V3（2026-09-06）：截线之前的非人物卡也算老卡（types.V3_CARD_WIPE_MS 的 ★）。按时间判而不是按卡种判：
//   截线之后组稿派生 / 提取的 V3 场景 / 道具 / 风格卡会经 addCards 入库，按卡种判会在下次冷启动把它们一起清掉
const isLegacyCard = (c: Card & { createdAt: number }) =>
  c.createdAt < V2_CARD_WIPE_MS || /^mkt_/.test(c.id) || (c.type !== "character" && c.createdAt < V3_CARD_WIPE_MS);
const isLegacyDeck = (d: Deck) => d.createdAt < V2_CARD_WIPE_MS || /^deck_seed_/.test(d.id);

/** 本地库的清法：直接过滤（离线模式的卡只活在 IndexedDB，这一刀就是全部） */
function wipeLegacyAssetsLocal(): void {
  if (!db) return;
  const nc = db.cards.filter((c) => !isLegacyCard(c));
  const nd = db.decks.filter((d) => !isLegacyDeck(d));
  if (nc.length !== db.cards.length || nd.length !== db.decks.length) {
    db.cards = nc;
    db.decks = nd;
    persist();
  }
}

/**
 * 远端账号的清法：走 removeCard/deleteDeck（它们会同步打服务端删除接口 ——
 * 只删本地的话，下次冷启动 loadRemoteAssets 又把服务端那份整份拉回来）。
 * 挂在 loadRemoteAssets 结尾（它是远端资产落地的唯一口，三条登录/恢复路都过它）。
 * ★ localStorage 按账号记"清过了"，只为省下每次启动的一串删除 API；
 *   标记丢了重跑也无害 —— 截线保证 V2 新卡一张不动。
 * ★★ **有一条没删成就不许落标记**：两条删除现在会在服务端拒绝时保住本地那份
 *   （见 removeCard 的 ★★）。这时候若照样落标记，这批老卡就永远不再被清 ——
 *   它们会一直躺在库里，而下次登录 loadRemoteAssets 又把服务端那份拉回来。
 *   宁可下次启动再试一遍（删除接口幂等，重跑不花钱）。
 */
async function wipeLegacyAssetsRemote(): Promise<void> {
  const u = currentUser();
  if (!u || !db) return;
  // ★ 标记键随清库版本走：V3 那批老卡在 V2 标记落下之后才成为"老卡"，不换键这台设备永远不会再清它们
  const flag = `ideahub-app.cardWipeV3.${u.id}`;
  if (localStorage.getItem(flag)) return;
  const cards = db.cards.filter((c) => c.ownerId === u.id && isLegacyCard(c));
  const decks = db.decks.filter((d) => d.ownerId === u.id && isLegacyDeck(d));
  let allGone = true;
  // 先删组再删卡：removeCard 会顺手把卡从组里摘掉，反过来做是白做一遍
  // ★ 串行不并发：这是启动路径上的后台清理，抢不过用户正在做的事更重要
  for (const d of decks) if ((await deleteDeck(d.id)) !== null) allGone = false;
  for (const c of cards) if ((await removeCard(c.id)) !== null) allGone = false;
  if (allGone) localStorage.setItem(flag, "1");
}

/**
 * 本次会话是否真的跑在远端上。
 * 与 data/videos.ts 的同名开关是一回事：配了 API_BASE 但服务器没起时，
 * 写操作必须退回 IndexedDB，否则既不落盘也发不出去——这次会话新炼的卡会凭空消失。
 */
let remoteLive = false;

function remoteOn(): boolean {
  return API_ON && remoteLive;
}

/**
 * 落库 + 广播。
 * ★ 真·远端模式不写 IndexedDB：登录态由 JWT 承载，资产由服务端承载，
 *   把远端副本写进本地账号库只会让下次离线启动读到一份幽灵账号。
 */
function persist() {
  if (db && !remoteOn()) void idbSet(KEY, db);
  emit();
}

export function currentUser(): User | null {
  if (!db?.currentId) return null;
  return db.users.find((u) => u.id === db!.currentId) ?? null;
}

// ★ 这里原来还有个 `isLoggedIn()`（= `!!currentUser()`）。2026-08-20 删掉：
//   它已经零调用方，而它回答的那个问题**本身就是错的** —— "手里有没有人"不等于
//   "登没登录"，冷启动水合期两者的答案相反。留着只会让下一个人顺手用它再写一遍
//   同一个 bug。要判登录一律用下面的 authState()。

/**
 * 登录态的三态。**全 app 唯一的一处判断**（铁律六）。
 *
 *   "in"      确定登录着
 *   "out"     确定没登录 —— 可以放心把人送去登录页
 *   "pending" **还不知道**：会话正在水合（冷启动认领 token）或正在联网自愈
 *
 * ★★ 为什么必须有第三态（2026-08-20 真机报的 bug）：冷启动后立刻点底栏 ➕，
 *   弹出的是登录页；退出去点「我的」，头像昵称钱包全都在，再点 ➕ 就正常了。
 *   因为那一刻 `currentUser()` 确实是 null —— 但那是"还没认领上"，不是"没登录"。
 *   `!user` 把这两件事写成了同一个条件，于是**登录着的用户被当成游客弹去登录页**，
 *   用户读到的意思是「我被登出了」。这正是 CLAUDE.md 那条铁律的形状：
 *   把「未知」和「否」判成一样，两者就再也分不开了。
 *
 * ★★ pending 必须**有边界**，不能一直转圈（铁律八：别静默挂着）。它只在两种
 *   有人正在推进的状态下成立：装载中（`!db`）、自愈中（`sessionResolving`）。
 *   自愈试到头会 stop()，那时候如实退回 "out" —— 我们确实尽力了，让用户能自己动手。
 * ★ 再叠一道 `getToken()`：手里连 token 都没有就没什么可等的，哪怕自愈标志因为
 *   哪条路径漏关而挂着，也不会把一个真游客钉死在加载态上。
 */
export type AuthState = "in" | "out" | "pending";

export function authState(): AuthState {
  if (currentUser()) return "in";
  if (!db) return "pending"; // 账号库还没装完 —— 这时候谁也不知道
  if (sessionResolving && API_ON && getToken()) return "pending";
  return "out";
}

/**
 * 「远端会话还没有结论」。authState 的 pending 就靠它，别的地方不要各判一次。
 *
 * ★ 每次变化都要 emit()：订阅方（useAuthState）拿版本号当快照，
 *   不广播的话页面会停在 pending 上一直转圈 —— 又是一个静默卡死。
 */
let sessionResolving = false;

function setResolving(v: boolean): void {
  if (sessionResolving === v) return;
  sessionResolving = v;
  emit();
}

/** 服务端 User.role 里代表管理员的那个值（server 的 enum 逐字对应） */
const ADMIN_ROLE = "admin";

/**
 * 当前登录的人是不是管理员。**全 app 唯一的一处判断**（铁律六）。
 *
 * ★★ role **缺省时一律是普通用户**，既不报错也不当管理员（铁律七）：
 *   老服务端的 serializeAuthUser 不返回 role、离线模式压根没有服务端、
 *   /api/me/profile 那条也不保证带它。把"不知道"当成"是管理员"会给每个人
 *   开一个点了必然 403 的后台入口；当成"出错"则会让整页崩掉。
 * ★★ 这**不是**安全边界。它只决定"看不看得见入口"，真正的拦截在服务端
 *   （requireRole("admin")，且 requireAuth 每次请求都从库里重读 role）。
 *   所以页面上按它显示/隐藏就够了，不必再叠一层本地校验。
 */
export function isAdmin(): boolean {
  return currentUser()?.role === ADMIN_ROLE;
}

/**
 * 当前登录的人是不是游客（阶段 2）。**全 app 唯一的一处判断**。
 *
 * ★ 判据是 `User.guest === true`，不是"有没有 email / 手机号"：老服务端的普通用户
 *   可能什么都不带，用字段反推会把正式账号判成游客（发布、充值全被自己这边挡住）。
 * ★ 离线本机账号（没配服务器 / 服务器不可达时 signIn 出来的那个）**不是**游客 ——
 *   它今天就能发布到本机库、能改设置；阶段 2 只给「从游客入口进来的这个身份」加限制。
 *   （离线时点「以游客身份开始」也走 startGuest()，那条会显式打上 guest:true。）
 */
export function isGuest(): boolean {
  return currentUser()?.guest === true;
}

/**
 * 「这个人用 AI 不扣费」—— 免扣费规则的**唯一实现**。
 *
 * ★★ 为什么必须有这一条：客户端的 `canAfford` 拿的是**钱包镜像**，它会在请求
 *   发出去**之前**就把按钮灰掉。而管理员在服务端是被放行的（wallet.debit 对
 *   admin 不扣），于是"服务端允许、前端告诉他余额不足"就成了一种**反向的假特权**：
 *   权限更大的人反而先被自己这边挡住，而且看到的还是一句错误的解释。
 * ★ 免扣费**必须在界面上说出来**（TokenCost 那条提示）：不说的话管理员不知道
 *   自己花的是特权额度，会把"这一步免费"当成产品事实（铁律八）。
 */
export function billingExempt(): boolean {
  return isAdmin();
}

/**
 * 账号**名** → 账号 id。给 data/social.ts 的历史数据迁移用（它以前按名字记点赞）。
 * ★ 只查本机装载着的用户：离线模式下那就是全部账号；远端模式下只有当前登录这一个
 *   （其余人的名字本来也不该出现在这台设备的互动记录里）。查不到返回 null，
 *   调用方保留原值 —— 迁移宁可留一条匹配不上的旧记录，也不能把用户的赞抹掉。
 */
export function userIdOfName(name: string): string | null {
  const n = String(name || "").trim();
  if (!n || !db) return null;
  return db.users.find((u) => u.name === n || u.account === n)?.id ?? null;
}

const AVATARS = ["🦊", "🐺", "🐱", "🦉", "🐙", "🦋", "🌙", "⭐", "🔮", "🎴"];

/**
 * 登录或注册（本地账号：account 不存在即注册）。密码在本地阶段不校验，留参数位给 server。
 *
 * ★ 远端模式下 LoginPage 走的是异步的 signInWithPassword / registerAccount（密码注册那条 2026-10-15 删了：全仓零调用方），
 *   不会调到这里。这里只保留一条兜底：已有有效 token 就直接返回当前用户，
 *   否则 throw——绝不伪造登录态（伪造的后果是进得去工坊、每次写都 401 被踢，更难查）。
 *   服务器不可达时 remoteOn() 为 false，会落到下面的本地分支，离线照常能用。
 */
export function signIn(account: string, name?: string): User {
  if (!db) throw new Error(t`账号库未装载`);
  const acc = account.trim();
  if (!acc) throw new Error(t`请输入账号`);
  if (remoteOn()) {
    const cur = currentUser();
    if (cur) return cur;
    throw new Error(t`已连接服务器：请用密码登录`);
  }
  let user = db.users.find((u) => u.account === acc);
  if (!user) {
    user = {
      id: uid("u"),
      account: acc,
      name: (name?.trim() || acc).slice(0, 16),
      avatar: AVATARS[db.users.length % AVATARS.length],
      bio: "",
      following: [],
      createdAt: Date.now(),
    };
    db.users.push(user);
  }
  db.currentId = user.id;
  persist();
  // 登录页上勾过的那一下同意归给这个人（远端那条在 adoptUser 的对账里，见 agreements 那段 ★★）
  claimPendingTerms(user.id);
  claimLegacyCardSideStores();
  return user;
}

export function signOut(): void {
  if (!db) return;
  db.currentId = null;
  // ★ 用户自己按的登出是个**确定**的结论。离线模式下 signOut 不清 token
  //   （那边登录态不由 token 承载），标志留着的话 authState() 会判成 pending，
  //   于是他按完"退出登录"看到的是一个转圈的加载态，而不是登录页。
  sessionResolving = false;
  if (remoteOn()) {
    // JWT 是无状态的，清掉本地 token 就是登出；要踢掉全部设备用 authApi.logoutAllSessions()
    authApi.logout();
    db.users = [];
    db.cards = [];
    db.decks = [];
    deckAlias.clear();
  }
  persist();
}

/**
 * 注销账号（仅远端模式；服务端 POST /api/me/deactivate，软删除 + 全部旧 token 立即失效）。
 * 成功后本地按登出收尾（同一份 signOut，铁律六）——服务端那边 token 反正已经全废了。
 * 失败往上抛（400 用户名不匹配 / 网络错误），页面把 message 原样显示（铁律八）。
 */
export async function deactivateAccount(confirmUsername: string): Promise<void> {
  await authApi.deactivateRemote(confirmUsername);
  signOut();
}

/**
 * 改昵称 / 简介 / emoji 头像。**回执是整句人话**（null = 真存住了）。
 *
 * ★★ 2026-08-31 由 `void … .catch(emitApiError)` 改成 await + 回执。原来那个写法在
 *   远端模式下是**纯粹的骗人**：`persist()` 在 `remoteOn()` 时一个字节都不写盘
 *   （见它自己的 ★，那是有意的），所以那一发 PUT **就是唯一的真相**；而失败侧唯一的
 *   动作是 `emitApiError` —— 全 app 没有任何地方监听 `api:error`。于是网络抖一下：
 *   屏幕上「已保存 ✓」，`renameMyVideos` 还把新名字铺满作品列表，冷启动
 *   `adoptUser` 整库重建后原样退回旧值，用户读到的是「App 把我的改动吞了」。
 * ★ 失败要**把内存那份改回去**：留着新值的话，这一会话里到处显示新名字、
 *   重启又变回旧的 —— "改了又变回来"比"这次没改成"难查得多（同 videos.updateVideoMeta）。
 * ★ 同一页十几行之下的 `setAvatarImage` 早就是这个形态（await + 抛给 avatarErr）。
 */
export async function updateProfile(
  patch: Partial<Pick<User, "name" | "avatar" | "bio">>,
): Promise<string | null> {
  const u = currentUser();
  if (!u || !db) return t`还没登录，改不了。`;
  const before: Partial<User> = { name: u.name, avatar: u.avatar, bio: u.bio };
  Object.assign(u, patch);
  persist();
  if (remoteOn()) {
    try {
      // 本 app 的头像是 emoji（或 dataURL），服务端字段叫 avatarUrl，直接塞进去
      await authApi.updateProfile({ displayName: patch.name, bio: patch.bio, avatarUrl: patch.avatar });
    } catch (e) {
      Object.assign(u, before);
      persist();
      emitApiError("updateProfile", e);
      const why = e instanceof Error ? e.message.slice(0, 40) : t`原因不明`;
      return t`没能同步到服务器（${why}）——改动已撤回，联网后再试一次。`;
    }
  }
  return null;
}

/**
 * 设置头像为一张本地图片。
 * 图片已在调用方压成 256px 见方的几十 KB（utils/image.ts）。
 *  - 离线模式：dataURL 直接进 IndexedDB，够小，不会撑爆配额；
 *  - 远端模式：走 /api/me/avatar 转存 Cloudinary，拿永久 URL —— 不把 base64 塞进 User 文档，
 *    否则每次拉列表都要把它带一遍。
 * 上传失败时保留本地 dataURL 并把错误抛给页面，用户至少这台设备上看得到自己的头像。
 */
export async function setAvatarImage(img: { dataUrl: string; blob: Blob }): Promise<void> {
  const u = currentUser();
  if (!u || !db) throw new Error(t`请先登录`);
  u.avatar = img.dataUrl; // 先乐观显示
  persist();
  if (!remoteOn()) return;
  const url = await authApi.uploadAvatar(img.blob);
  if (url) {
    u.avatar = url;
    persist();
  }
}

export function toggleFollow(author: string): boolean {
  const u = currentUser();
  if (!u || !db) return false;
  const on = !u.following.includes(author);
  // 同步外壳（首页右栏）：本机那份在 setFollow 的第一个 await 之前就翻过来了；失败的话仍只走 emitApiError（首页右栏没有键旁的位置）
  void setFollow(author, on).then((why) => {
    if (why) emitApiError("toggleFollow", new Error(why));
  });
  return on;
}

/**
 * 关注 / 取消关注 —— 乐观改本机，远端**等结果**；失败回滚并回一句话（null = 成了）。toggleFollow 是它的同步外壳。
 * ★ 2026-10-26 视频详情页 P0-4（审核第 ⑪ 条）：详情页作者条那颗「+ 关注」失败要把原因摆在键旁（照 setAvatarImage 的写法），
 *   原来只有 toggleFollow：失败静默回滚 + emitApiError（全 app 没人监听）—— 人看着「已关注」跳回「+ 关注」，不知道为什么。
 */
export async function setFollow(author: string, on: boolean): Promise<string | null> {
  const u = currentUser();
  if (!u || !db) return t`还没登录`;
  const was = u.following.includes(author);
  if (was !== on) {
    if (on) u.following.push(author);
    else u.following.splice(u.following.indexOf(author), 1);
    persist();
  }
  if (!remoteOn()) return null;
  // 本地模型按「作者名」关注，服务端按 userId。名字→id 由 api/branch 的登记表反查
  // （videos 列表映射时登记的）。查不到就只在本地生效，等下次拿到 id 再同步。
  const uid2 = branch.authorIdOf(author);
  if (!uid2) {
    console.warn(`[account] 未知作者 id：${author}，关注只在本地生效`);
    return null;
  }
  if (was === on) return null;
  try {
    const following = await branch.toggleFollowUser(uid2);
    // 服务端是 toggle，可能与本地乐观值不一致（比如之前就关注过），以服务端为准
    if (following !== null && following !== u.following.includes(author)) {
      if (following) u.following.push(author);
      else u.following.splice(u.following.indexOf(author), 1);
      persist();
    }
    return null;
  } catch (e) {
    // 回滚（只在本机那份还停在这一次乐观值上时回：在途期间人又点了一下，就别把他新点的那一下抹掉）
    if (u.following.includes(author) === on) {
      if (on) u.following.splice(u.following.indexOf(author), 1);
      else u.following.push(author);
      persist();
    }
    return e instanceof Error && e.message ? e.message : t`网络不通`;
  }
}

export function isFollowing(author: string): boolean {
  return currentUser()?.following.includes(author) ?? false;
}

// ── 视频收藏 ──────────────────────────────────────────
// 此前首页的"收藏"是组件本地 useState——点亮之后划走再回来就灭了，
// 也谈不上"取消收藏"。收藏是账号资产，落账号库并广播。
/**
 * 收藏态的本机盘 —— **离线兜底与冷启动首帧**，权威在服务端（2026-08-31 起）。
 *
 * ★★ 2026-08-31 补。在这之前收藏在**正式包里根本存不住**：`toggleCollect` 只改内存
 *   `u.collects` 然后 `persist()`，而 `persist()` 在 `remoteOn()` 时一个字节都不写盘
 *   （那是有意的，见它自己的 ★）；同时服务端**没有 branch 作品的收藏端点**
 *   （`rg collect|bookmark src/routes/` 只有 assets/ideas/meme/template），
 *   `loadRemoteAssets` 冷启动整表重建 db、也不会把 collects 带回来。
 *   ⇒ 用户收藏 10 条，书签点亮、个人页「收藏 10」都对；杀掉 App 再打开，全部归零。
 *   而 FeedPage 那句注释白纸黑字写着「划走再划回来、乃至刷新后都还在」。零报错。
 * ★ 为什么**不是**放开 `persist()` 的 remote 闸：那会把整个账号库写进本地，
 *   下次离线启动读到一份幽灵账号（那条闸存在的全部理由）。只把收藏这一项单独存。
 * ★ 连 owner 一起存（照 videos.LikedStore）：换账号后这份不该被算到新账号头上。
 * ★ 2026-08-31 服务端补上了 `POST/DELETE /branch/videos/:id/collect` 与
 *   `GET /branch/me/collects`，收藏从此**跟着账号走**。本机这一份留着不删，它管两件事：
 *   ① 离线模式下的唯一存放地；② 远端模式冷启动时先画出来，别让书签闪一下空心。
 * ⚠ 上面那段事故记录**别删**：它是"远端模式下往 persist() 里存东西 = 什么都没存"
 *   这条坑的现场，而那条坑对别的字段仍然成立。
 */
/** 老键：整台设备**一格**（带 owner）。只读来迁移 —— 见 collectsKey 的 ★★ */
const COLLECTS_KEY_V1 = "ideahub-app.collects.v1";
/**
 * 每个账号一个键（2026-09-18）。
 * ★★ 原来整台设备一格：owner 对不上时读侧当没有（隐私没问题），可写侧**整格覆盖** —— B 收藏一条，A 那份就没了；
 *   A 还没传上服务器的那几条（冷启动 syncCollects 才上行的本机独有收藏）就此丢掉。按账号分键，谁都不盖谁。
 *   与 `ideahub-app.cardWipeV3.<id>` 同一种按人分键的写法。
 */
const collectsKey = (owner: string) => `ideahub-app.collects.v2.${owner}`;
interface CollectsStore {
  owner: string;
  ids: string[];
}

async function loadCollects(): Promise<void> {
  if (!remoteOn()) return; // 离线模式整个账号库都落盘了，collects 在里面
  const u = currentUser();
  if (!u) return;
  let saved = await idbGet<CollectsStore>(collectsKey(u.id));
  // 老键里正好是这个人的那一格：接过来（下一次 saveCollects 写进他自己的键）。别人的那一格原样留着给他本人
  if (!saved) {
    const legacy = await idbGet<CollectsStore>(COLLECTS_KEY_V1);
    if (legacy && legacy.owner === u.id) saved = legacy;
  }
  if (!saved || !Array.isArray(saved.ids) || saved.owner !== u.id) return;
  u.collects = [...saved.ids];
}

function saveCollects(): void {
  if (!remoteOn()) return;
  const u = currentUser();
  if (!u) return;
  void idbSet(collectsKey(u.id), { owner: u.id, ids: [...(u.collects ?? [])] });
}

/**
 * 与服务端对一次收藏：本机那份并上去，再以服务端为准。**只在冷启动那一跳调**。
 *
 * ★ 失败不抛、不清空：收藏是轻量数据，取不到时留着本机那份比清空强得多
 *   （清空的表现正是这次要修的"收藏全没了"）。
 */
async function syncCollects(u: User): Promise<void> {
  if (!remoteOn()) return;
  let remoteIds: string[];
  try {
    remoteIds = (await branch.listMyCollects()).ids;
  } catch (e) {
    emitApiError("listMyCollects", e);
    return; // 拿不到就保持本机那份（宁可多显示，不可少显示）
  }
  const localOnly = (u.collects ?? []).filter((id) => !remoteIds.includes(id) && !id.startsWith("v_"));
  // 本机独有的那几条上行（v_* 是本地临时 id，服务端不认识，跳过）
  for (const id of localOnly) {
    try {
      await branch.setCollected(id, true);
      remoteIds.unshift(id);
    } catch {
      // 单条失败不影响其它条：这条留在本机那份里，下次冷启动再试
    }
  }
  u.collects = remoteIds;
  persist();
  saveCollects();
}

export function toggleCollect(videoId: string): boolean {
  const u = currentUser();
  if (!u || !db) return false;
  const on = !(u.collects ?? []).includes(videoId);
  // 同步外壳（首页右栏）：失败仍只走 emitApiError（首页右栏没有键旁的位置）
  void setCollect(videoId, on).then((why) => {
    if (why) emitApiError("toggleCollect", new Error(why));
  });
  return on;
}

/**
 * 收藏 / 取消收藏 —— 乐观改本机，远端**等结果**；失败回滚并回一句话（null = 成了）。toggleCollect 是它的同步外壳。
 * ★ 详情页动作条那一格要把失败摆在键旁（审核第 ⑪ 条，同 setFollow）。
 * ⚠ 收藏是**显式的两个方向**（POST/DELETE），不是服务端 toggle —— 服务端 toggle 在弱网重发时会把状态翻回去，而这里的重发是幂等的。
 */
export async function setCollect(videoId: string, on: boolean): Promise<string | null> {
  const u = currentUser();
  if (!u || !db) return t`还没登录`;
  u.collects ??= [];
  const i = u.collects.indexOf(videoId);
  if (on && i < 0) u.collects.push(videoId);
  else if (!on && i >= 0) u.collects.splice(i, 1);
  persist();
  saveCollects(); // 本机那一份仍然写：离线兜底 + 远端失败时界面已经翻过来的那一拍
  if (!remoteOn()) return null;
  try {
    await branch.setCollected(videoId, on);
    saveCollects();
    return null;
  } catch (e) {
    // 回滚（只在还停在这一次的乐观值上时：在途期间又点了一下，就别抹掉新那一下）
    const j = u.collects?.indexOf(videoId) ?? -1;
    if (on && j >= 0) u.collects!.splice(j, 1);
    else if (!on && j < 0) u.collects!.push(videoId);
    persist();
    saveCollects();
    return e instanceof Error && e.message ? e.message : t`网络不通`;
  }
}

export function isCollected(videoId: string): boolean {
  return currentUser()?.collects?.includes(videoId) ?? false;
}

// ── token 钱包 ────────────────────────────────────────
//
// ★★ 远端模式下，这里的钱包是**镜像，不是账本**。
//   权威值在服务端（server 仓 services/tokenWallet.service.js），扣费发生在
//   /api/ark 转发之前的条件原子扣减里。以前不是这样——钱包记在这台机器的
//   IndexedDB 里，改一行前端就能把余额写成无限，而每次方舟调用都是真金白银
//   （一段视频约 1.9 元、一张图约 0.6 元）。2026-08 搬走了。
//
//   镜像的职责只有两条：**显示余额**、**按下按钮之前提前拦一道**（省一次必然失败的
//   往返，也让报价旁边的"余额不足"能立刻亮起来）。它被绕过不会造成任何损失——
//   服务端不认它。
//
// ★★ 镜像**只由服务端的权威值写入**（syncRemoteWallet：/api/ark 的响应头 +
//   GET /api/me/wallet），自己一分钱都不记。第一版让 spendTokens 乐观地减镜像，
//   真机上当场双扣：调用点都是「成功才扣」，在 await 之后才调，而那时响应头早就把
//   扣过费的权威值写进来了。详见 spendTokens 的注释。
//
// ★ 为什么保留同步签名：walletOf/canAfford/spendTokens 有 25 处调用点，
//   全是同步的（组件渲染期、store 的判断分支里）。改成 async 是一次波及九个文件的
//   重构，而收益为零——权威判断本来就不在这里。所以：
//     · walletOf()     读镜像
//     · canAfford()    读镜像（乐观）
//     · spendTokens()  远端模式下【乐观扣减镜像】，真值随下一个响应头覆盖回来
//   真值的来源是每个 /api/ark 响应上的 X-Wallet-Plan / X-Wallet-Addon
//   （见 ai/arkClient.ts 的 syncWalletFromHeaders），所以最多短暂偏差，且自愈。
//
// 离线模式（没配 API_BASE）下，下面这套仍然是**唯一**的账本——那种包本来就不出网，
// 也就不存在"骗谁的钱"。

/** 远端模式的钱包镜像。null = 还没取到（未登录/请求未回来）。paid / free 只由 GET /api/me/wallet 写（响应头不带） */
let remoteWallet: {
  plan: number;
  addon: number;
  planId: string;
  debt: number;
  frozen: boolean;
  paid?: boolean;
  free?: walletApi.FreeQuota;
} | null = null;

/**
 * 镜像里的 planId 是不是**服务端说过的**。
 *
 * ★ 为什么需要这一位：/api/ark 的响应头只带 plan/addon 两个数字，**不带套餐**，
 *   于是下面那行只能把 planId 填成 "free"。余额是数字、填错会被下一个响应头改回来；
 *   套餐不是——填错就变成"我们单方面认定这人是免费版"。在只用它显示余额的年代这没关系，
 *   自从 tierBlockReason 拿它当**门禁判据**，猜错的代价就是**付费用户被挡在自己买过的
 *   档位外面**（提示还写着"免费版整月额度"），而且 refreshRemoteWallet 那一发失败时
 *   （它把错误吞进 emitApiError，全 app 没人监听）不会自愈，只能去「我的」页或重登。
 *   所以"没确认过"必须与"确认是 free"分开，前者一律放行、交给服务端判。
 */
let planIdConfirmed = false;

/** 用服务端的权威值覆盖镜像。由 /api/ark 的响应头与 GET /api/me/wallet 调用 */
export function syncRemoteWallet(
  next: { plan: number; addon: number; planId?: string; debt?: number; frozen?: boolean; paid?: boolean; free?: walletApi.FreeQuota } | null,
): void {
  if (!next) return;
  if (next.planId) planIdConfirmed = true;
  // ★ debt 缺省时**保留镜像里的旧值**而不是清零：/api/ark 的响应头在不欠钱时根本不发
  //   X-Wallet-Debt（少发一个头），清零会让「刚被冻结」这件事在下一次生成请求后自己消失。
  //   真正解冻由服务端在 GET /api/me/wallet（带 debt: 0）或带头的那一次说了算。
  const debt = next.debt ?? remoteWallet?.debt ?? 0;
  remoteWallet = {
    plan: next.plan,
    addon: next.addon,
    planId: next.planId ?? remoteWallet?.planId ?? "free",
    debt,
    frozen: next.frozen ?? debt > 0,
    // ★ 响应头不带这两格：缺省时**保留旧值**（同 debt 那条）—— 清掉的话每出一次片，付过钱的人就被打回「不知道付没付过」
    paid: next.paid ?? remoteWallet?.paid,
    free: next.free ?? remoteWallet?.free,
  };
  emit();
}

/** 从服务端拉一次余额（登录后、进「我的」页时）。失败只广播，不阻断页面 */
export async function refreshRemoteWallet(): Promise<void> {
  if (!remoteOn() || !getToken()) return;
  try {
    const r = await walletApi.fetchWallet();
    // paid / free 认回包顶层（契约：`{ wallet: {…, paidEver}, plans, paid, free }`；顶层 paid = 服务端 isPaidUser 的结论），
    // wallet 里那一格只是兜底（见 WalletResp 的 ★）。wallet.paidEver 不拿来顶：它只是「付过任何一笔」那一半，套餐那一半在 planId 上
    syncRemoteWallet({ ...r.wallet, paid: r.paid ?? r.wallet.paid, free: r.free ?? r.wallet.free });
  } catch (e) {
    emitApiError("refreshWallet", e);
  }
}

/** UTC 自然日（YYYY-MM-DD）。★ 免费额度按 UTC 日补，与服务端（以及原来的每日上限）同一条日界线 */
function utcDay(ms: number = Date.now()): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * 离线账本的钱包（远端模式下这里不管钱，见上面那段 ★★）。照服务端的免费额度规则走（2026-10-07 主人拍板）：
 *   · **新开**的钱包：新人额度进 add-on（170k，永不过期）+ 第一天的 2k 进套餐额度；
 *   · 免费版每过一个 UTC 日往套餐额度里补 2k，补到 14k（最多攒 7 天）为止；本来就比 14k 多的不扣回来；
 *   · 已经有钱包的老账号**不补**新人额度（服务端也一样），只从今天起开始按天补；
 *   · 付费套餐不按天补（买的时候一次加一个月的量，见 buyPlan）。
 * ★ 在 render 里也会被调（walletOf）：补额度只改内存、不落盘也不广播 —— 它只看「上次补到哪天」与「今天」，
 *   没落盘的话下次照样补到同一个数（幂等），下一次真写钱包（spendTokens 等）时一起落盘。
 */
function ensureWallet(u: User): NonNullable<User["wallet"]> {
  const free = planOf("free");
  if (!u.wallet) {
    u.wallet = { plan: free.dailyTokens ?? 0, addon: free.welcomeTokens ?? 0, day: utcDay() };
    u.planId ??= "free";
  }
  const w = u.wallet;
  const today = utcDay();
  if (!w.day) w.day = today;
  else if (w.day < today) {
    const plan = planOf(u.planId);
    if (plan.price <= 0 && (plan.dailyTokens ?? 0) > 0) {
      const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${w.day}T00:00:00Z`)) / 86_400_000);
      const cap = plan.dailyCapTokens ?? Number.POSITIVE_INFINITY;
      w.plan = Math.max(w.plan, Math.min(cap, w.plan + days * (plan.dailyTokens ?? 0)));
    }
    w.day = today;
  }
  return w;
}

/** 当前用户钱包快照（未登录返回 null）。远端模式读镜像，离线模式读本地账本 */
export function walletOf(): { plan: number; addon: number; planId: string; debt?: number; frozen?: boolean; paid?: boolean } | null {
  if (remoteOn()) return currentUser() ? remoteWallet : null;
  const u = currentUser();
  if (!u || !db) return null;
  const w = ensureWallet(u);
  return { plan: w.plan, addon: w.addon, planId: u.planId ?? "free", paid: u.paidEver === true };
}

/**
 * 免费额度的三个数（新人一次 / 每天补多少 / 补到多少为止）。远端模式优先读服务端下发的（GET /api/me/wallet 的 free），
 * 没有（老服务端 / 离线）就读 economy.PLANS 免费版那一行 —— 两仓逐条相等。「我的」页照它说「每天补多少」。
 */
export function freeQuota(): walletApi.FreeQuota {
  const remote = remoteOn() ? remoteWallet?.free : undefined;
  if (remote) return remote;
  const free = planOf("free");
  return { welcomeTokens: free.welcomeTokens ?? 0, dailyTokens: free.dailyTokens ?? 0, dailyCapTokens: free.dailyCapTokens ?? 0 };
}

/**
 * 这个人**付过钱没有**（true = 套餐价 > 0 或付过任何一笔；false = 免费用户；null = 还不知道）—— 免费档限制的判据，**唯一实现**。
 * ★ 与服务端 isPaidUser 同一个口径（主人 10-07：付费用户 = 有付费套餐，或者买过任何东西）。套餐 id 认不出时当免费版
 *   （economy.planOf，与服务端 planOf 的兜底一致：反过来当付费的话，界面放行、服务端 403，而推演 / 画帧的钱那时已经花了）。
 * ★ 管理员当付费（服务端对他跳过套餐门禁与扣费，见 tierBlockReason 那段 ★★）。
 * ★ 远端模式下套餐没被服务端确认过（planIdConfirmed）就是「还不知道」：响应头只带余额，镜像里的 "free" 可能是我们自己填的。
 */
export function payingNow(): boolean | null {
  if (billingExempt()) return true;
  const w = walletOf();
  if (!w) {
    nudgeWallet();
    return null;
  }
  if (remoteOn() && !planIdConfirmed) {
    nudgeWallet();
    return null;
  }
  return planOf(w.planId).price > 0 || w.paid === true;
}

/** 上一次因为「还不知道付没付过钱」去补拉钱包的时刻（节流用） */
let walletNudgedAt = 0;

/**
 * 「还不知道付没付过钱」时补拉一次钱包（节流 30 秒）。
 * ★ 为什么要有：登录 / 冷启动那一发 refreshRemoteWallet 失败（错误被吞进 emitApiError，全 app 没人听）之后，整场会话都停在「不知道」——
 *   免费档限制之后这一位决定新段的默认档（不知道 = 落在免费档上），付费用户会一直被摆在免费档上、自己换。
 *   这里在被问到的那一刻顺手再拉一次（render 里也会被问到，所以节流；同 serverCaps.serverSupports 第一次被问到时发起探测）。
 */
function nudgeWallet(): void {
  if (!remoteOn() || !getToken() || !currentUser()) return;
  const now = Date.now();
  if (now - walletNudgedAt < 30_000) return;
  walletNudgedAt = now;
  void refreshRemoteWallet();
}

/**
 * 余额是否够付 n token。
 * @param opts.ticket 这一发明说**用游戏券**（对局出片，G4 收尾）：镜像里确实有券时直接放行 —— 券走服务端扣、不进 token 钱包，
 *   拿 token 余额去拦它就是"明明有券却说不够"（与管理员那条反向假特权同一个形状）。
 *   ★ 必须由调用方**明说**：无条件「有券就放行」会让任何非对局的付费调用跳过余额预检、飞到服务端吃 402。
 *   ★ 冻结（退款欠额）照旧拦：服务端 preAuthorizeTicket 也拿它挡券（券不花钱，但券换来的是我们付给上游的钱）。
 * ★ 远端模式下这是**乐观判断**：镜像还没取到（null）时一律放行，让请求打出去，
 *   由服务端回 402 说了算。宁可多一次往返，也不能因为镜像慢了半拍就把功能锁死
 *   ——那会表现成"明明有余额却说不够"，而且刷新也好不了。
 * ★★ 管理员直接放行（billingExempt）：服务端不向他扣费，前端再拿镜像余额去拦
 *   就是**反向假特权**——权限最大的人被自己这边挡在门外，看到的还是一句
 *   与事实相反的"余额不足"。免扣费这件事由 TokenCost 在报价那一行如实写出来。
 */
/**
 * 钱包是不是被退款欠额冻住了 —— **唯一实现**（方案 §15.4 R-7）。
 *
 * ★★ 为什么不能沿用 canAfford 那套「镜像没到位就放行」：冻结不是「钱不够」，
 *   而是「充多少都先抵债」。放行的后果是用户看到正常报价、点下去吃 403，
 *   而那条 403 在各个调用点的处置又各不相同。所以冻结**由服务端明说**
 *   （wallet.frozen / X-Wallet-Debt 头），镜像里没有就当没冻。
 * ★ 管理员不受影响：服务端对他根本不扣费，也就不会有欠额。
 */
export function walletFrozen(): { debt: number } | null {
  if (billingExempt()) return null;
  const w = walletOf();
  if (!w || !w.frozen) return null;
  return { debt: w.debt ?? 0 };
}

/**
 * 「钱包被欠额冻住了」那一整句 —— **唯一实现**：服务端 403 `WALLET_FROZEN` 的本端译句
 * （ai/arkClient.billingDenialError，/api/ark 与 /api/minimax 两条代理共用）与出片前预检（frozenNote）说同一句。
 * ★ debt 缺省 / 0（老服务端没带数）时另一句整话，不拼「一笔」那个片段（多语言要整句）。
 */
export function frozenLine(debt: number): string {
  if (!(debt > 0)) return t`账户有一笔 token 欠额（退款收回的），充值抵扣后即可继续生成`;
  const owed = fmtTokens(debt);
  return t`账户有 ${owed} token 欠额（一笔退款收回的），充值抵扣后即可继续生成`;
}

/**
 * 预检（canAfford）没过、而且是因为**冻结** —— 回那一整句；不是冻结回 null，调用方照旧说它自己那句「余额不足」。
 * ★★ 2026-09-30 补：canAfford 自 2026-09-25 起也认冻结，可二十来处调用点的报错全写着「余额 X 不够——去充值」。
 *   冻结的人往往**满额度**（跨月刷新刻意不碰 debt），于是屏幕上是「本段约需 85k，余额 300k 不足」——
 *   自相矛盾，用户无从下手。调用点一律写成 `frozenNote() ?? t`…余额不足…``。
 */
export function frozenNote(): string | null {
  const f = walletFrozen();
  return f ? frozenLine(f.debt) : null;
}

export function canAfford(n: number, opts?: { ticket?: boolean }): boolean {
  if (billingExempt()) return true;
  // ★★ 冻结也要在这里拦（2026-09-25 评审）：`walletFrozen()` 原来只接进 TokenCost 与
  //   balanceNote 两处**文案**，而全 app 有 19+ 处预检走的是 canAfford ——
  //   于是欠额用户的按钮照样点得动，点下去吃 403。更要命的是跨月刷新**刻意不碰 debt**
  //   （防退款套利），所以他会**整整一个月**处在「满额度 + 冻结」，预检恒放行。
  //   工坊铸卡师那条链路的 403 还会落进「（指尖停在桌沿）走神了」这种兜底台词，
  //   用户完全不知道发生了什么。
  if (walletFrozen()) return false;
  // 对局出片带券：券由服务端扣、不进 token 钱包 —— 余额门禁对这一发不该拦（见上面的 @param opts.ticket）
  if (opts?.ticket && canPayWithTicket()) return true;
  if (remoteOn()) {
    if (!currentUser()) return false;
    if (!remoteWallet) return true; // 还不知道，交给服务端判
    return remoteWallet.plan + remoteWallet.addon >= n;
  }
  const w = walletOf();
  return !!w && w.plan + w.addon >= n;
}

/**
 * 「我的额度状况」那半句——**唯一实现**（`余额 5.2k` / `管理员免扣费` / 什么都不说）。
 *
 * ★★ 为什么非抽不可（2026-08-21 真机上撞见）：管理员的镜像余额就是个普通数字（5.2k），
 *   而报价动辄 80.4k —— 于是「余额 5.2k」长期挂在十万级的报价旁边，可服务端对 admin
 *   根本不扣（billingExempt 让 canAfford 直接放行）。**按钮点得动、旁边写着不够**，
 *   两句话里必有一句是假的，用户没有办法判断是哪句。TokenCost 早就为这条单开了一档，
 *   但另外三处（流水线底栏、抽卡、扒模板）各自手写 `余额 ${plan + addon}`，
 *   于是同一条规则四处各说各的（铁律六）。
 * ★ 不判 AI_REAL：那个常量在 `ai/arkClient` 顶层，而 arkClient 已经 import 本模块 ——
 *   反向再引就成环，循环加载下这里会读到 undefined（比不判更糟：演示模式静默报真余额）。
 *   演示模式的那句话由调用点自己说，各处措辞本来就不同。
 */
export function balanceNote(): string {
  if (billingExempt()) return t`管理员免扣费`;
  const frozen = walletFrozen();
  if (frozen) {
    const owed = fmtTokens(frozen.debt);
    return t`欠额 ${owed}，已冻结`;
  }
  const w = walletOf();
  if (!w) return "";
  const amount = fmtTokens(w.plan + w.addon);
  return t`余额 ${amount}`;
}

// 能力位探测到了 / 变了：订阅了账号的界面一起重画（「草稿」档在老服务端上要藏起来，探测是异步的）
subscribeServerCaps(() => emit());
// 出片地区问到了 / 变了（data/videoZone）：同上 —— 这个地区不给的档要藏起来，问是异步的、会话中途还会变
subscribeVideoZone(() => emit());

/**
 * 这台服务端认不认这一档（还没探到时各协议口径不同，见 tierOffIssue 的 ★）：
 *   · 方舟：480p 的「草稿」档要 res480 能力位（还没探到 = 认）；
 *   · MiniMax H3（V2）：健康端点的 minimaxV2 为真、**且**地区问到了、给 MiniMax（videoZone.minimaxV2Offered；任何一样不知道 = 不认 ——
 *     V2 那条路在老服务端上根本不存在，摆出来就是一颗点下去必回 501 的键，而出片前补画的帧已经各自结算过了）。老服务端没有这一位 = 三档一档都不摆；
 *   · 真人档（V1）：没有能力位，照旧。
 * ★ 按协议分支走 apiCase（加一种协议时 tsc 逼着在这里表态）。
 */
function tierServerOff(tier: VideoTier): boolean {
  return apiCase(tier.api, {
    ark: tier.resolution !== "720p" && serverSupports("res480") === false,
    "minimax-v1": false,
    "minimax-v2": !minimaxV2Offered(),
  });
}

/**
 * 这一档**眼下根本用不了**的原因（与套餐无关）：模型已经停用（retireAt）、你所在的地区不给这一档的供应商（出片地区，tierRegionIssue），
 * 或者这台服务端还不支持它（480p 的「草稿」档要服务端 res480 能力位；MiniMax H3 三档要 minimaxV2 能力位 + 问到了地区）。
 * null = 用得了。★ 这三种档界面上**不摆**（offeredTiers），这句话是给「这一段早就挂着这一档」的情形说的（老草稿、做同款抄来的、停用那一刻正摆着的）。
 * ★ 服务端还没探到（serverSupports 回 null）时放行：提交那一刻服务端会同步 400、一分钱不花，比慢半拍把免费用户唯一的档藏起来好。地区同理（videoZone 的 ★★）。
 *   **MiniMax H3 三档反过来**：不知道 = 用不了（理由见 tierServerOff），话也分两种（服务端确定没开 / 还在问）。
 * ★ 地区排在停用之后、服务端支持之前：停用了的档说「停用」最准；地区比「服务端要更新」更根本（更新了这个地区也照样用不了）。
 * `need` 只影响地区那一支的出路（见 tierRegionIssue）。
 */
function tierOffIssue(tier: VideoTier, need?: TierNeed): string | null {
  const label = tier.label;
  if (tierRetired(tier)) {
    const day = tierRetireDay(tier);
    return t`「${label}」档的模型已于 ${day}停用——换一档再出片`;
  }
  const region = tierRegionIssue(tier, need);
  if (region) return region;
  if (tierServerOff(tier)) return serverOffLine(tier);
  return null;
}

/**
 * tierServerOff 为真时那一句。MiniMax H3 那三行与同一颗芯片的 Seedance 那一行同名（「草稿」），只说「「草稿」档不支持」会被读成 Seedance 那一档也不行 ——
 * 所以点名这一家（MiniMax 是供应商名；这三行只在地区问到了、给 MiniMax 时才摆过，挂在段上的人本来就是在用它）。
 */
function serverOffLine(tier: VideoTier): string {
  const label = tier.label;
  const via = PROVIDER_NAME[providerOf(tier.id)];
  return apiCase(tier.api, {
    ark: t`这台服务器还不支持「${label}」档（服务端需要更新）——先换一档出片`,
    "minimax-v1": t`这台服务器还不支持「${label}」档（服务端需要更新）——先换一档出片`,
    "minimax-v2":
      serverSupports("minimaxV2") === false
        ? t`这台服务器还不支持用 ${via} 出「${label}」档（服务端需要更新）——先换一档出片`
        : t`还在确认这台服务器与你所在的地区能不能用 ${via} 出「${label}」档——稍等再试，或先换一档出片`,
  });
}

// ── 出片地区（2026-10-26 出片地区 P1；判据在 data/videoZone，这里只把它说成人话、接进 tierOffIssue）──
//
// ★★ 判「这一档在这个地区给不给」只有 videoZone.zoneDenies(这一档的供应商) 一处：App 不自己按国家另判一遍（服务端 observe 时 providers 照样带着方舟，
//   App 照样摆；切 on 之后才藏 —— 见 data/videoZone 文件头）。地区不知道（老服务端 / 还没问到）时一档都不拦、话一句都不说。
// ★ 这几句话只写这个地区**给得出的**供应商名（MiniMax），不写被拦的那一家（2026-10-26 主人第 2 件：海外的机器上不出现 Seedance 字样）；
//   档位名照写（「高清」「电影级」是我们自己的档名，不是供应商）。
// ★ 档名一律现算（regionTiers），不写死「真人」：P2b 起海外会有自己的几档。

/** 供应商 → 给人看的名字（品牌名，不翻译）。只用来说「这个地区出片只提供哪几家」 */
const PROVIDER_NAME: Record<VideoProvider, string> = { ark: "Seedance", minimax: "MiniMax" };

/**
 * 同一颗芯片的两家（Seedance / MiniMax H3）**同名**（档名按芯片取）—— 两档并提时（「原来是「电影级」，改用「电影级」」）用它分清 `tier` 是哪一家：
 * 回这一档的供应商名；回 null = 不用分（不是同一颗芯片的两行），或者分不了（地区还不知道：不写供应商名，tierShownModel 那条 ★★）。
 * 换档说明（flowStore.tierSwapNote）、换档代价（TierRow.tierSwitchLoss）、地区那一句（tierRegionIssue）用。
 * ★ 同名只在至少一边是 MiniMax H3 时才会碰上，而 H3 三档只在地区问到了才摆，所以地区不知道的那一支几乎走不到；走到了就只写档名（宁可读着别扭，也不在美国的机器上先写 Seedance）。
 * ⚠ 调用方别拿它给**被地区拦下的那一家**点名（这几句话只写这个地区给得出的供应商，见上面那段 ★）。
 */
export function sameChipProvider(tier: VideoTier, other: VideoTier): string | null {
  if (tier.id === other.id || tier.family !== other.family || !videoZone()) return null;
  return PROVIDER_NAME[providerOf(tier.id)];
}

/**
 * 一排芯片里这一档写什么字：同一排里还摆着它的另一家（同名，比如两颗「高清」）时带上是哪一家（「高清 · MiniMax」）。
 * 2026-10-29 发版前复核：偏好与这一段挂着的那一家不同时，一排里会出现两颗同名芯片，只靠高亮分不出哪颗是哪家。
 */
export function chipLabelIn(tier: VideoTier, shown: readonly VideoTier[]): string {
  for (const x of shown) {
    const via = sameChipProvider(tier, x);
    if (via) return `${tier.label} · ${via}`;
  }
  return tier.label;
}

/**
 * 调用方这一件事要哪种能力的档（白模模板 blockoutOk、重拍 refVid、延长 extendOk、样片 draftOk…）—— 只用来挑「换成哪一档」那条出路：
 * 被地区挡住时只往**做得了这件事**的档上指（2026-10-26 P1 审核）。不传 = 普通出片 / 推演。定稿这类换不了档的事传 `() => false`（没有可换的）。
 */
export type TierNeed = (t: VideoTier) => boolean;

/**
 * 这个地区此刻**给得出**的档（没停用、这台服务端认、地区给这一家）。
 * ★ 不走 offeredTiers / tierNamesFor：它们经 tierOffIssue 绕回 tierRegionIssue —— 被拦的那一档要算「能换到哪几档」时会无限递归。
 *   给得出的档上再问 tierBlockReason 是安全的（tierRegionIssue 对它们第一行就回 null）。
 */
function regionTiers(): VideoTier[] {
  return VIDEO_TIERS.filter((x) => !tierRetired(x) && !tierServerOff(x) && !zoneDenies(providerOf(x.id)));
}

/**
 * 「你所在的地区（美国）」这一截 —— 当**句首主语**用的名词短语（英文首字母大写）。国家判不出（Tor / 只从一次 403 里得知地区）时只说「你所在的地区」。
 * ★ 国名按界面语言现取（Intl.DisplayNames，取不到就写国家码）；台湾在中文界面写「中国台湾」（Intl 的中文名是「台湾」，与国内的通行写法不一致）。
 */
function zonePlace(): string {
  const code = videoZone()?.country ?? "";
  if (!code) return t({ message: "你所在的地区", comment: "当句首主语用的名词短语（英文首字母大写：Your region）；后面直接接谓语" });
  let name = code;
  try {
    if (i18n.locale === "en") name = new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
    // i18n-ignore-next-line: 中文界面里这一个地名的写法（与国内通行写法一致），只在中文界面用，英文界面走上一行的 Intl
    else if (code === "TW") name = "中国台湾";
    else name = new Intl.DisplayNames(["zh-CN"], { type: "region" }).of(code) ?? code;
  } catch {
    /* 老 WebView 没有 Intl.DisplayNames：写国家码 */
  }
  return t({ message: `你所在的地区（${name}）`, comment: "当句首主语用的名词短语（英文首字母大写：Your region (United States)）；name 是国家或地区名" });
}

/** 这几档背后是哪几家（去重、按档位表的顺序），按界面语言的列举方式连起来 */
function providerNames(tiers: VideoTier[]): string {
  return [...new Set(tiers.map((x) => PROVIDER_NAME[providerOf(x.id)]))].join(nameSep());
}

/**
 * 「这里出片只提供哪几家」那半句（句首，后面能直接接「，…」）—— tierRegionIssue 与 regionTiersLine 共用。`ok` = regionTiers()，非空。
 * ★★ 措辞分两种（videoZone.zoneIsRegional，2026-10-26 P1 审核）：门禁开着（gate "on"）说地区；门禁没开（off / observe）时 providers 只是
 *   「这台服务器接上了哪几家」（没配 key 的那家永远不报），缺的那一家是这台服务器没接上 —— 原来一律说成「你所在的地区只提供 …」，
 *   没配 MiniMax 的服务器会对中国用户说「你所在的地区（中国）出片只提供 Seedance」，本机验证路（内存服务端多半连方舟 key 都没有）上还会说成地区。
 *   措辞只挑话，**藏不藏照旧只看 providers**（data/videoZone 文件头的 ★★）。
 */
function zoneLead(ok: VideoTier[]): string {
  const via = providerNames(ok);
  if (!zoneIsRegional()) {
    return t({ message: `这台服务器出片只接了 ${via}`, comment: "句首的半句，后面可能接「，「草稿」档用不了」；via 是供应商名（Seedance / MiniMax）" });
  }
  const place = zonePlace();
  return t({ message: `${place}出片只提供 ${via}`, comment: "句首的半句，后面可能接「，「草稿」档用不了」；place 是「你所在的地区（美国）」；via 是供应商名" });
}

/** 一档都给不出时那半句（同 zoneLead 的两种措辞） */
function zoneNoneLead(): string {
  if (!zoneIsRegional()) return t`这台服务器目前没有接上出片模型`;
  const place = zonePlace();
  return t`${place}目前没有可用的出片模型`;
}

/**
 * 这一档在你所在的地区**确定**用不了的那一整句（null = 用得了，或者地区还不知道）—— tierOffIssue 的地区那一支，也给 tierSwapNote / 剪辑页判「是不是地区原因」。
 * ★★ 出路（「换成哪一档」）只指**做得了这件事**的档（2026-10-26 P1 审核）：原来按「这个地区摆得出来的任何一档」算 —— 白模模板（钉死档位）、
 *   样片定稿（只认出样片那一档）、重拍 / 延长（要 refVid / extendOk）上都会指一条走不通的路，还会指去「真人」档、劝免费用户为它付钱。
 *   · `need`：调用方这件事要的能力（见 TierNeed）。不传 = 普通出片 / 推演。
 *   · 两种都**不往只认一张起拍画面的档（startOnly，真人档）上指**：它做不了推演、只收真人卡的照片（与 usableTierId 的近邻规则同一条）。
 *   · 有出路：先给这个人用得了的，一档都用不了时说那几档是会员档；没有出路只说事实，不编一条路。
 * ★ 措辞（地区 / 这台服务器）见 zoneLead。
 */
export function tierRegionIssue(tier: VideoTier, need?: TierNeed): string | null {
  if (!zoneDenies(providerOf(tier.id))) return null;
  const label = tier.label;
  const ok = regionTiers();
  if (!ok.length) {
    const none = zoneNoneLead();
    return t`${none}，「${label}」档用不了`;
  }
  const lead = zoneLead(ok);
  const go = ok.filter((x) => !x.startOnly && (!need || need(x)));
  if (!go.length) return t`${lead}，「${label}」档用不了`;
  // ★ 同一颗芯片在这里另有一家做得了（2026-10-26 P2b 审核）：两家同名（档名按芯片取），原来这一句说
  //   「你所在的地区（美国）出片只提供 MiniMax，「电影级」档用不了——换成「草稿」「高清」「电影级」档」，自相矛盾。
  //   先指同一颗芯片的那一行、点名它是哪一家（只写这个地区给得出的那一家；被拦的这一家不点名）；它是会员档时再列别的用得了的档。
  //   走到这里地区一定问到了（zoneDenies 为真），所以写得出供应商。
  const same = go.find((x) => x.family === tier.family);
  if (same) {
    const via = PROVIDER_NAME[providerOf(same.id)];
    if (!tierBlockReason(same)) return t`${lead}，「${label}」档要换成 ${via} 的「${label}」才能出片`;
    const others = go.filter((x) => x.family !== tier.family && !tierBlockReason(x)).map((x) => x.label);
    if (others.length) {
      const names = joinTierNames(others);
      return t`${lead}，「${label}」档要换成 ${via} 的「${label}」才能出片（会员档：开通会员套餐或充值过任意一笔后可用）；现在就能用的是「${names}」档`;
    }
    return t`${lead}，「${label}」档要换成 ${via} 的「${label}」才能出片（会员档：开通会员套餐或充值过任意一笔后可用）`;
  }
  const usable = go.filter((x) => !tierBlockReason(x)).map((x) => x.label);
  if (usable.length) {
    const names = joinTierNames(usable);
    return t`${lead}，「${label}」档用不了——换成「${names}」档`;
  }
  const member = joinTierNames(go.map((x) => x.label));
  return t`${lead}，「${label}」档用不了——能换的「${member}」是会员档（开通会员套餐或充值过任意一笔后可用）`;
}

/**
 * 花钱的门禁（store 的 action，不是 render）拿 tierBlockReason 拒之前问它：拒的原因是出片地区时现问一次地区（2026-10-26 P1 审核）。
 * ★ 管的是**反方向**：旧结论说「被拦」、其实已经能用了 —— 人在前台下拉通知栏关了 VPN（visibilitychange 不会发），
 *   不现问的话最多 10 分钟里每一次点都被拒，档位那一排也一直藏着。正方向（旧结论说能用、其实被拦）由 refreshVideoZone 的调用方管。
 * 回 true = 结论变了，调用方**从头**再判一遍门禁（busy、余额那几道也要重判：等的这几秒世界会变）；false = 没变（或原因不是地区），照原来那句拒。
 * 离上一次问不到 5 秒就不再问（refreshVideoZone），所以连点几下不会连发。
 */
export async function tierRegionRecheck(tier: VideoTier): Promise<boolean> {
  if (!zoneDenies(providerOf(tier.id))) return false;
  return refreshVideoZone();
}

/**
 * 「先付图钱 / 对话钱、视频最后才出」的那几样动作，花第一笔钱之前问它（出片地区 ⑤，2026-10-26 终审）：现问一次地区（refreshVideoZone，整体最多等 6 秒），
 * 再按问到的那份判这一档在地区上给不给。回 null = 可以花；否则整句原因（tierRegionIssue），调用方一分钱不花、原样退回状态。
 * ★★ 为什么（终审抓到）：原来只有 genNode / deriveProposals / 工坊 generateNode / 剪辑页重拍现问；改帧、重画、合成预览、导演台融图、
 *   三个跟着做向导（九宫格出一组画面 / 单格重画、对话正反打画三个机位、特效同款画关键帧）只读旧结论 —— 人在选法屏选了档、进了向导，
 *   之后地区变了（前台下拉通知栏关 VPN 不发 visibilitychange），图钱照样付掉，落段 / 出片时才被地区拦下。门禁开着的海外唯一给得出的
 *   「真人」档上九宫格 / 对话正反打本来就不摆，付过钱的格子没有任何落段的路。
 * ★ 两个方向一次管住：旧结论说能用、其实已经被拦 → 这里拒；旧结论说被拦、其实已经能用 → 这里放行（问到的就是新结论）。
 * ★ 只管地区那一支：套餐 / 停用 / 服务端支持仍由调用方原来那道同步闸（tierBlockReason）管。`need` 同 tierRegionIssue（只挑「换成哪一档」的出路）。
 * ★ genNode / deriveProposals / 工坊 generateNode 自己内联了同样两行（它们还要按 need 挑出路、拒了退回更多状态），别改成两套判据。
 */
export async function tierRegionGate(tier: VideoTier, need?: TierNeed): Promise<string | null> {
  await refreshVideoZone();
  return tierRegionIssue(tier, need);
}

/**
 * 档位那一排下面那一行说明（null = 不说：地区不知道，或者这个地区没有哪一档被拦）。TierRow、选法屏（ModePicker）、工坊铸段窗三处都只印这一句。
 * 与 tierRegionIssue 分工：这句说「这里给什么」（被拦的档已经不摆了，不点名）；那句说「挂着的这一档为什么用不了、换哪一档」。
 */
export function regionTiersLine(): string | null {
  if (!videoZone()) return null;
  const hidden = VIDEO_TIERS.some((x) => !tierRetired(x) && !tierServerOff(x) && zoneDenies(providerOf(x.id)));
  if (!hidden) return null;
  const ok = regionTiers();
  return ok.length ? zoneLead(ok) : zoneNoneLead();
}

/**
 * 服务端 403 REGION_UNAVAILABLE 的本端那一句（arkClient.billingDenialError 用；那一层不知道是哪一档，所以不点档名）。
 * 调用前回包里的地区已经记进 data/videoZone（noteRegionDenied），这里按记下的那份说「这个地区能用哪几档」。
 * ★ 只说地区，不说钱 —— 钱的那一句只在 ai/failCharge（照回包的 billed；没扣的那一句是它的 regionNoCharge —— 2026-10-26 终审从 message 里挪出去，
 *   调用方截原因时截不掉它）。服务端契约：出片与真人档这两条路被拦恒为没扣。
 * ★ 「能用」不说成「换成」：被拦的可能是重拍 / 延长 / 样片定稿，这个地区能用的档未必做得了那几样（服务端那句「没有可换的」就是这个意思）。
 * ★ 记下的那份不是门禁开着时的结论（zoneIsRegional 为假）就不列供应商、不列档名（2026-10-26 P1 审核）：403 回包里读不出地区
 *   （形状不对、zone 不在三种之内）时 noteRegionDenied 什么都没记 —— 地区不知道时 regionTiers 把每一档都当成给得出，
 *   沿用的若是 observe 时的旧结论也一样，句子会把刚被拒的那一家、那一档列成「这里能用」。
 */
export function regionDeniedLine(): string {
  if (!zoneIsRegional()) return t`你所在的地区用不了这一档的出片模型。`;
  const place = zonePlace();
  const ok = regionTiers();
  if (!ok.length) return t`${place}目前没有可用的出片模型。`;
  const via = providerNames(ok);
  const usable = ok.filter((x) => !tierBlockReason(x)).map((x) => x.label);
  if (usable.length) {
    const names = joinTierNames(usable);
    return t`${place}用不了这一档的出片模型，这里出片只提供 ${via}（「${names}」档）。`;
  }
  const member = joinTierNames(ok.map((x) => x.label));
  return t`${place}用不了这一档的出片模型，这里出片只提供 ${via}（「${member}」档，会员档：开通会员套餐或充值过任意一笔后可用）。`;
}

/** 这一档现在摆不摆出来（没停用、这台服务端支持、地区给）。档位那一排、选法屏、货架的「出片模型」筛选都只摆这些 */
export function tierOffered(tier: VideoTier): boolean {
  return tierOffIssue(tier) === null;
}

/**
 * 这一档**摆得出来、只是套餐挡着** —— 宿主在 tierBlockReason / templatePlanIssue / draftFinalIssue 那句话后面画不画「去升级」只问它（2026-10-26 P1 审核）。
 * ★★ 付钱治不了地区、停用、服务端不支持（服务端把地区门禁排在套餐门禁之前，理由正是这个）：在那几种原因旁边摆「去升级」，就是把人骗去付钱。
 *   原来几处宿主无条件画（模板详情页、画布选白模模板的抽屉）、或只看服务端能力位（样片定稿那一栏），地区一来就挨着「你所在的地区用不了」摆一颗「去升级」。
 */
export function tierPlanBlocked(tier: VideoTier): boolean {
  return tierOffered(tier) && !!tierBlockReason(tier);
}

/** 现在摆得出来的那几档（顺序同档位表）。★ 判据只在 tierOffIssue：界面别自己拿 retireAt 或能力位去筛 */
export function offeredTiers(): VideoTier[] {
  return VIDEO_TIERS.filter(tierOffered);
}

// ── 同一颗芯片两家都给得出时，摆哪一家（出片地区 P2b 的选择器，2026-10-26）────────────

/**
 * 同一颗芯片（family）上**另一家**摆得出来的那一行（没有 = null）。境内的草稿 / 高清 / 电影级各有 Seedance 与 MiniMax H3 两行；
 * 海外只给 MiniMax、或 V2 没开时，另一家摆不出来 = null。档位表里同一家一个 family 只有一行（构建检查钉着），所以「另一家」最多一行。
 */
export function tierTwin(tier: VideoTier): VideoTier | null {
  const me = providerOf(tier.id);
  return VIDEO_TIERS.find((x) => x.family === tier.family && providerOf(x.id) !== me && tierOffered(x)) ?? null;
}

/**
 * 这一档在档位那一排 / 选法屏 / 铸段窗 / 货架筛选上**摆不摆**（tierOffered 之上再收一道：两家都给得出时只摆这个人选的那一家，data/videoProvider）。
 * ★ 只管「摆不摆」，不管「能不能用」：节点上已经挂着的另一家照样能出片（宿主照旧把「正选着的那一档」例外摆出来）；门禁一律问 tierBlockReason。
 * ★ 两家里有一家只是**套餐**挡着时照样按偏好摆（套餐是能付钱治的，换一家不是出路；话由 tierBlockReason 说）。
 */
export function tierListed(tier: VideoTier): boolean {
  if (!tierOffered(tier)) return false;
  return !tierTwin(tier) || providerOf(tier.id) === providerPref();
}

/** 现在有没有「两家可选」的芯片 —— 选择器（components/flow/ProviderSwitch）摆不摆只问它 */
export function providerChoosable(): boolean {
  return VIDEO_TIERS.some((x) => tierOffered(x) && !!tierTwin(x));
}

/**
 * 选择器上亮哪一家：这一档在另一家有对标时 = 它自己是哪一家；没有对标（极速 / 标准 / 真人这类只有一家的芯片）= 这个人存下的偏好。
 * ★ 不按 providerOf 直接亮：「真人」是 MiniMax（V1）的，挂在真人档上的段会把选择器亮成 MiniMax —— 而他从没选过 MiniMax。
 */
export function providerShown(tier: VideoTier): VideoProvider {
  return tierTwin(tier) ? providerOf(tier.id) : providerPref();
}

/** 这一档按这个人选的那一家换成同一颗芯片的那一行（另一家摆不出来 / 已经是那一家 = 原样）—— 默认档与选择器换家时共用 */
export function tierOfPreferred(tier: VideoTier, provider = providerPref()): VideoTier {
  if (providerOf(tier.id) === provider) return tier;
  const twin = tierTwin(tier);
  return twin && providerOf(twin.id) === provider ? twin : tier;
}

/**
 * 「同一颗芯片的另一家，只要这台机器摆得出来就用它」—— 基准行 id → 真正发出去的那一档 id。
 * ★ 这条两行式（`tierOfPreferred` + `tierOffered` 判可用）此前在**快速模式**（QuickModePage.previewTierId / finalTierId）
 *   与**对局**（studio/game/genTier）各写了一份：两处要的是同一件事（2026-11-19 真机：写实人像首帧 Seedance 侧整发拒、
 *   H3-Lite 收），各写一份的后果是"哪天偏好规则变了，一处的写实卡能出片、另一处又被拒"，零报错。收在这里一份。
 * ★ 给不出（没接 MiniMax 的服务端 / 这个地区不给 / V2 没开）就原样回基准行 —— 界面负责说清那一刻的代价。
 * @param provider 想要哪一家（缺省 minimax：那三行是不要求认证素材、又能挂写实卡的那一份）
 */
export function preferredTierIdOf(baseId: string, provider: VideoProvider = "minimax"): string {
  const base = tierOf(baseId);
  const twin = tierOfPreferred(base, provider);
  return tierOffered(twin) ? twin.id : base.id;
}

// ── 「哪个出片模型」怎么写（2026-10-26 出片地区 · 主人第 2 件：卡片信息写具体模型名，并按地区只列给得出的）──
//
// ★★ 卡片页「按模型适配」、卡组页的适配摘要、模板货架（卡面角标 / 「出片模型」筛选 / 筛空了那句）、模板详情「出片模型」那一行、
//   画布 / 工坊的选模板抽屉，以及创作界面（选法屏、本段设置、工坊铸段窗、白模化报价、档位按钮的 title）、卡片页的声音说明 / 形象参考取舍 /
//   「火山引擎适用」，说「哪个模型」只读这一组（一处出口；卡怎么进模型的判据在 data/cardFit，只读档位表能力位）。
//   构建里 check-tier-semantics 的 [model-name] 规则钉着：economy.tierModelLabel / modelLabel / tierModelId 只在白名单里的函数调用（2026-10-26 审核）。
//   ⚠ P2b 接 MiniMax H3 时如果让同一档在不同地区落到不同的模型，只改这一组（tierShownModel 按地区解析出真发的那个），界面不用再动。
//   · 地区问到了（data/videoZone 非 null）：写具体模型名（Seedance 2.0 mini / MiniMax Hailuo 2.3 Fast…），按家分组，
//     只写这个地区给得出的 —— 列哪几档仍只问 offeredTiers（tierOffIssue 已按地区筛过），这里**不另读地区判给不给**
//     （2026-10-26 设计审核：两份「这个人能用什么」会分叉，地区不知道时两边口径还相反）；
//   · 地区不知道（老服务端没有 videoZone 能力位 / dev 直连 / 离线演示包 / 这一场还没问到）：**只写档位名，不写供应商与模型名**
//     （主人 10-26：美国的机器第一次打开不该先看到 Seedance 字样；批评意见：服务端没报地区时只写档位名）。
//     列哪几档照今天的样子（offeredTiers 在地区不知道时不按地区拦）。问到之后 videoZone 广播 → account emit → 订阅了账号的页面重画。
// ★ 这只是**展示口径**：真正挡住某个地区用某一家的是服务端出片门禁（403 REGION_UNAVAILABLE），见 data/videoZone 文件头。

/** 摆给这个人的出片模型（offeredTiers 按模型并起来）+ 能不能写名字 */
export interface OfferedVideoModels {
  /** 地区问到了：可以写模型名 / 供应商名。false = 只写档位名（见上） */
  named: boolean;
  /** 顺序同档位表；一个模型挂着它的那几档（「草稿」「高清」都是 Seedance 2.0 mini） */
  models: VideoModelOf<VideoTier, VideoProvider>[];
}

export function offeredVideoModels(): OfferedVideoModels {
  return { named: videoZone() !== null, models: modelsOfTiers(offeredTiers(), (x) => providerOf(x.id)) };
}

/**
 * 一档在「说哪个模型」的地方写成什么：地区问到了、这一档又摆得出来 → 模型名（economy.tierModelLabel，带分辨率：「草稿」「高清」同一个模型）；
 * 否则 null —— 调用方只写档位名（地区不知道时不写供应商；这个地区给不出的那一家更不写）。
 */
export function tierShownModel(tier: VideoTier): string | null {
  const { named, models } = offeredVideoModels();
  return named && models.some((m) => m.tiers.some((x) => x.id === tier.id)) ? tierModelLabel(tier) : null;
}

/**
 * 配方 / 作品里**记下来的**那个出片模型 id 在界面上写成什么（2026-10-26 出片地区终审：制作过程页「当时的模型：…」）：
 * 地区问到了、这个地区又给这一家 → 模型名（economy.modelLabel）；否则 null —— 调用方写一句不点名的（「当时用的是另一个出片模型」），完整 id 也不放 title。
 * ★ 原来 RecipeView 直接调 modelLabel（[model-name] 白名单里写着「历史事实」），地区不知道的美国机器、门禁开着的海外照样印出 Seedance。
 *   历史事实也是供应商名：与 tierShownModel 同一个口径（地区不知道不写、这个地区给不出的那一家不写）。哪一家只问 videoTierTable.providerOfModel。
 */
export function recordedModelName(modelId: string): string | null {
  if (!videoZone() || zoneDenies(providerOfModel(modelId))) return null;
  return modelLabel(modelId);
}

/** 一家在分组标题上写成什么（品牌名不翻译，括号里的公司 / 产品名照常翻） */
const PROVIDER_GROUP: Record<VideoProvider, MessageDescriptor> = {
  ark: msg({ message: "Seedance（字节跳动）", comment: "卡片页「按模型适配」里一组的标题：Seedance 是模型品牌名（不翻译），括号里是公司名" }),
  minimax: msg({ message: "MiniMax（海螺）", comment: "卡片页「按模型适配」里一组的标题：MiniMax 是品牌名（不翻译），括号里是它的视频产品名 Hailuo" }),
};

export function providerGroupName(p: VideoProvider): string {
  return i18n._(PROVIDER_GROUP[p]);
}

/** 几档的名字（「草稿」「高清」）当一个名词用：「「草稿」「高清」档」 */
function tiersAsNoun(tiers: VideoTier[]): string {
  const names = joinTierNames(tiers.map((x) => x.label));
  return t({ message: `「${names}」档`, comment: "几个档位名当一个名词用（后面接冒号或「用」）；names 已经用「」「接好，英文是 “Lite”, “HD”" });
}

/** 一个模型带着它的档名：「Seedance 2.0 mini（草稿 / 高清）」；要停用的标上哪天（「（极速，11月24日停用）」） */
function modelWithTiers(m: VideoModelOf<VideoTier, VideoProvider>): string {
  const model = modelLabel(m.model);
  const tiers = m.tiers.map((x) => x.label).join(" / ");
  const day = m.tiers.every((x) => !!x.retireAt) ? tierRetireDay(m.tiers[0]) : "";
  return day
    ? t({ message: `${model}（${tiers}，${day}停用）`, comment: "模型名后面括号里是挂在它上面的档位名，再加停用日期（11月24日 / November 24）" })
    : t({ message: `${model}（${tiers}）`, comment: "模型名后面括号里是挂在它上面的档位名（草稿 / 高清）" });
}

/**
 * 几个模型在一行开头写成什么（卡片页 / 卡组页「按模型适配」的行首，后面接「：原因」）：
 * 有名字 → 「Seedance 2.0 mini（草稿 / 高清）、Seedance 2.5（电影级）」；没名字 → 「「草稿」「高清」「电影级」档」。
 */
export function videoModelsLead(models: VideoModelOf<VideoTier, VideoProvider>[], named: boolean): string {
  if (!named) return tiersAsNoun(models.flatMap((m) => m.tiers));
  return models.map(modelWithTiers).join(nameSep());
}

/**
 * 几个模型在句子里写成什么（勾选框的名字、脚注）：有名字 → 「Seedance 1.0 pro、MiniMax Hailuo 2.3 Fast」；没名字 → 「「标准」「真人」档」。
 * 空数组回空串（调用方换一句不点名的话）。
 */
export function videoModelsNames(models: VideoModelOf<VideoTier, VideoProvider>[], named: boolean): string {
  if (!models.length) return "";
  if (!named) return tiersAsNoun(models.flatMap((m) => m.tiers));
  return models.map((m) => modelLabel(m.model)).join(nameSep());
}

/**
 * 档位按钮 / 「本段模型」那一行 title 里的完整模型 id（要查证的人看的那一份）：与 tierShownModel 同一个口径 ——
 * 地区不知道、或这一档在这个地区给不出时回 undefined（不写；title 在桌面浏览器悬停时看得见，「doubao-seedance-…」一样是供应商名）。
 */
export function tierShownModelId(tier: VideoTier): string | undefined {
  return tierShownModel(tier) ? tierModelId(tier) : undefined;
}

/** 摆给这个人的、有某种能力的那几档按模型并起来（名字照 videoModelsNames 写）。空串 = 一个都没有（调用方换一句不点名的话） */
function offeredModelsNamesWhere(pred: (t: VideoTier) => boolean): string {
  const named = videoZone() !== null;
  return videoModelsNames(modelsOfTiers(offeredTiers().filter(pred), (x) => providerOf(x.id)), named);
}

/**
 * 出片会参考卡上声音样本的那几个模型（VideoTier.refAudio）在句子里写成什么 —— 卡片页声音区、录音、自己传图做卡片、从视频圈选取声音四处共用。
 * ★ 2026-10-26（出片地区 · 主人第 2 件审核）：原来是 economy.voiceTierNames（目录口径的档名）—— 同一页上「按模型适配」那一格已经按地区只列给得出的，
 *   声音区还说「出片走「草稿」「高清」「电影级」档会参考音色」，海外门禁开着时那几档一档都摆不出来，同一页上下自相矛盾。
 * 空串 = 现在能用的模型都不参考声音样本（调用方说那一句；取声音、录音的入口照常留着：样本属于这张卡，换地区 / 换模型以后还能用）。
 */
export function voiceModelsNames(): string {
  return offeredModelsNamesWhere((x) => x.refAudio);
}

/**
 * 卡的形象图直接当参考图进模型的那几个模型（cardFit.cardInputOf === "refs"，与「按模型适配」那一格同一个判据）在句子里写成什么 ——
 * 卡片页「形象参考」的取舍规则（CardDetailPage.pipelineNoteFor）用。原来是 economy.refImgTierList（目录口径的档名），同上一条的理由。空串 = 一个都没有。
 */
export function refImgModelsNames(): string {
  return offeredModelsNamesWhere((x) => cardInputOf(x) === "refs");
}

/**
 * 「火山引擎适用」那个勾选框（components/VolcCompatToggle，三个宿主共用）此刻怎么摆 —— **唯一判据**（2026-10-26 出片地区 · 主人第 2 件审核）：
 *   · "on"   = 照常摆（有摆得出来的模型收火山引擎认证素材，VideoTier.assetRef）；
 *   · "keep" = 这张卡已经认证过、但现在能用的模型一个都不收认证素材（海外门禁开着时）：勾选框照样摆、旁边说一句 —— **撤回肖像授权不能被地区挡住**；
 *   · "off"  = 没认证过、又一个收认证素材的模型都没有：不摆（勾上会当场打开火山引擎 cn-beijing 的活体认证，海外的人走进去也用不上）。
 * 列哪几档只问 offeredTiers（地区不知道时照今天的样子全摆 —— 与卡片页「按模型适配」那一格同一个口径：那一格在说「要先勾「火山引擎适用」」时，勾选框就得在）。
 */
export function volcEntryState(boundId: string | null): "on" | "keep" | "off" {
  if (offeredTiers().some((x) => x.assetRef)) return "on";
  return boundId ? "keep" : "off";
}

/**
 * 这一档**免费用户**能不能用（不看停用 / 服务端支不支持，那是 tierOffIssue 的事）—— 免费档清单的唯一读法。
 * ★ 判据跟着服务端走（2026-10-07 评审抓到）：健康端点报了 freeVideo 就照它；运维关掉 FREE_VIDEO_GATE 时（freeVideoGate: false）
 *   服务端退回改版前的口径 —— 只挡电影级（Seedance 2.5），新 App 跟着放开（原来只看本机 freeOk，开关对新 App 不起作用）；
 *   没报（老服务端 / 直连 / 还没探到）按档位表的 freeOk。按（模型, 分辨率）认，不按模型：「草稿」与「高清」是同一个模型。
 * ★ 分辨率按**发给上游的写法**比（videoTierTable.upstreamResOf，2026-10-26 出片地区 P2b）：服务端那一行 MiniMax H3-Lite 写的是大写 480P ——
 *   拿档位行里那一格小写的 resolution 比永远对不上，免费用户看见的是灰键、服务端其实放行（2026-10-26 审核点名）。
 * ★ 关闸（legacy）时服务端只挡 Seedance 2.5，MiniMax H3 三档对免费版都开（服务端 videoPlanDenial 关闸那一支）—— 这里同一个口径。
 * ⚠ 这一位只回答「这一档开不开」：免费版在 H3 上只能纯文字出片，带不带图另问 tierTextOnly。
 */
export function tierFreeOk(tier: VideoTier): boolean {
  const fv = serverFreeVideo();
  if (fv === "legacy") return tier.model !== SEEDANCE_2_5;
  if (fv) {
    const res = upstreamResOf(tier);
    return fv.some((x) => x.model === tier.model && x.resolution === res);
  }
  return tier.freeOk;
}

/**
 * 这个人在这一档上**只能纯文字出片**（不补画帧、不带首帧 / 尾帧 / 参考图）—— **唯一判据**（2026-10-26 出片地区 P2b；服务端 tokens.MINIMAX_V2_FREE_TEXT_ONLY）。
 * 今天 = MiniMax H3（V2）的档 + 健康端点没说放开（minimaxV2FreeTextOnly 不是 false）+ 确定没付过钱。
 * ★ 为什么（服务端那条 ★）：服务端分不出图里是不是真人，H3 收不收真人照片还没验过 —— 不拦的话免费档里那一档 H3-Lite 就成了不花钱的真人出片。
 *   付过钱的人（与管理员）带图照常。服务端带图的那一发回 403 PLAN_REQUIRED + freeTextOnly（扣费之前；但出片前补画的设定帧已经各自结算过了）——
 *   所以 App 要在**补画之前**就照它只发纯文字：报价（补画几张、参考清单）与出片（segmentGen / composeSegments）都只问这一处（P2b 出片那一步接上）。
 * ★ 付没付过钱还不知道（payingNow 回 null）时**不算**只能纯文字，与 tierBlockReason 同一个乐观口径：不能因为镜像慢半拍就悄悄把付费用户的帧与参考图摘掉。
 *   真是免费用户的话服务端会在视频那一发之前拒（不扣视频的钱）。
 * ★ 不跟着免费档总开关（freeVideo "legacy"）走：服务端那一条也不跟（关闸时 H3 三档对免费版都开，带图照样要付过钱）。
 */
export function tierTextOnly(tier: VideoTier): boolean {
  return apiCase(tier.api, {
    ark: false,
    "minimax-v1": false,
    "minimax-v2": serverSupports("minimaxV2FreeTextOnly") !== false && payingNow() === false,
  });
}

/** 「会员档」那一整句：一档或几档并成一句（档位那一排、选法屏、工坊铸段窗都只说这一句，别一档一句糊四遍） */
function memberLine(labels: string[]): string {
  const names = joinTierNames(labels);
  return t`「${names}」是会员档——开通会员套餐（或充值过任意一笔）就能用`;
}

/**
 * 「这一档现在能不能用」——**唯一实现**。返回 null = 能用，否则是一句给用户看的原因。
 *
 * ★★ 2026-10-07 从黑名单（paidOnly 只挡电影级）改成**白名单**（主人拍板）：没付过钱的用户只能用 freeOk 的档（「极速」「草稿」），
 *   别的档（标准 / 高清 / 电影级含样片 / 真人）付过钱才能用。「付过钱」的判据在 payingNow（套餐价 > 0 或付过任何一笔）。
 *   另外两种「用不了」与套餐无关、谁都拦（管理员也拦：服务端对停用的模型一律拒）：模型停用、这台服务端不支持（tierOffIssue）。
 * ★ 为什么放在 account 而不是 economy：判据是**当前用户的套餐**，而 economy 是纯目录
 *   （account 已经 import 它，反过来会成环）。UI 与 store 都调这一处：
 *   档位按钮禁用要它、genNode / 推演 / 重画 / 落段 / 剪辑页重拍出片前也要它，各写一遍必然分叉（铁律六）。
 * ★ 这只是**提示**，不是安全边界。真正的拦截在服务端（videoPlanDenial，403 PLAN_REQUIRED）。
 * ★ 付没付过钱还不知道（远端模式镜像没回来 / 未登录）时**放行**，与 canAfford 同一套乐观口径：
 *   宁可让请求打出去由服务端说了算，也不能因为镜像慢半拍就把付费用户的档位锁死
 *   ——那会表现成"我明明买了套餐却点不动"，而且刷新也好不了。新段的默认档在不知道时落在免费档上（defaultTierId），两头都不吃亏。
 * ★★ 管理员放行（服务端的 billedForward 对 admin 同时跳过套餐门禁与扣费；这边灰着就是给他看一句与事实相反的话）—— 在 payingNow 里。
 * ★ `need`（这件事要哪种能力的档）只影响地区那一支「换成哪一档」的出路（tierRegionIssue）；判能不能用一个字不变。
 *   要特定能力的调用方（白模模板、样片、定稿、重拍、延长）传它，别让一句「换成「X」档」把人指去一档做不了这件事的档。
 */
export function tierBlockReason(tier: VideoTier, need?: TierNeed): string | null {
  const off = tierOffIssue(tier, need);
  if (off) return off;
  if (tierFreeOk(tier)) return null;
  // true（付过钱 / 管理员）或 null（还不知道）都放行
  if (payingNow() !== false) return null;
  return memberLine([tier.label]);
}

/**
 * 这一排里**因为套餐**点不动（或做不全）的那几档并成一句（null = 没有）。档位那一排（TierRow）、选法屏（ModePicker）、工坊铸段窗都只印这一句 + 「去升级」，
 * 不再一档一句（四档同一个原因糊四遍，同 economy.r2vBlockLines 治过的那件事）。停用 / 服务端不支持的档本来就不摆，不在这句里。
 * ★ 免费档里只能纯文字出片的那几档（tierTextOnly：MiniMax H3-Lite）也在这一句里说清（2026-10-26 出片地区 P2b）：它们点得动、价钱照常，
 *   只是不补画帧、不带参考图 —— 付钱治得了，所以与会员档同一句、同一颗「去升级」。
 */
export function memberTiersLine(): string | null {
  if (payingNow() !== false) return null;
  const offered = offeredTiers();
  const labels = offered.filter((x) => !tierFreeOk(x)).map((x) => x.label);
  const textOnly = offered.filter((x) => tierFreeOk(x) && tierTextOnly(x));
  const member = labels.length ? memberLine(labels) : null;
  const text = textOnly.length ? textOnlyLine(textOnly) : null;
  if (member && text) return t({ message: `${member}；${text}`, comment: "两个整句接成一句：前一句说哪几档是会员档，后一句说免费版在哪几档上只能用文字出片" });
  return member ?? text;
}

/**
 * 「免费版在这几档上只能用文字出片」那一句（tierTextOnly 为真的档；今天只有 MiniMax H3-Lite）。点名供应商：同一颗芯片的 Seedance 那一行（境内两家都摆）带图照常，
 * 只说「「草稿」档」会被读成两家都不行。这几档只在地区问到了、给 MiniMax 时才摆，所以这里写得出 MiniMax（不违「地区不知道不写供应商」）。
 */
function textOnlyLine(tiers: VideoTier[]): string {
  const names = joinTierNames(tiers.map((x) => x.label));
  const via = providerNames(tiers);
  return t`「${names}」档用 ${via} 出片时，免费版只能用文字（不补画首帧尾帧、不带参考图）——带图出片要开通会员套餐（或充值过任意一笔）`;
}

/**
 * 这一档的供应商**能不能写出名字** —— 地区问到了、这个地区又给这一家时回那一家，否则 null（调用方说「这一档」，不点名）。
 * 与 tierShownModel / recordedModelName 同一个口径（地区不知道不写供应商、这个地区给不出的那一家不写）；只是这里要的是「哪家」，不是模型名。
 * ★ 为什么要有它（2026-10-26 P2b 审核）：老草稿或做同款抄来的 H3 段，冷启动、地区还没问到时一打开参考清单 / 出片，
 *   原来就印出「免费版用 MiniMax 出片时…」「先用 MiniMax 的临时链接」—— 美国的机器第一次打开就看到供应商名，零报错。
 *   textOnlyVia 与 studio/genLog 的「转存没成」都问它。
 */
export function tierShownProvider(tierId: string): VideoProvider | null {
  const p = providerOf(tierId);
  return videoZone() && !zoneDenies(p) ? p : null;
}

/**
 * 只能纯文字出片的那几档背后、**写得出名字**的是哪几家（今天只有 MiniMax）—— 下面三句共用。
 * null = 不写供应商名（地区还不知道，或这个地区一家都给不出；见 tierShownProvider），三句各换成说「这一档」的那一种。
 */
function textOnlyVia(): string | null {
  const tiers = VIDEO_TIERS.filter((x) => tierTextOnly(x) && tierShownProvider(x.id));
  return tiers.length ? providerNames(tiers) : null;
}

/**
 * 只能纯文字出片的档上（tierTextOnly），**要带图**的那几种做法为什么不摆 / 点不动 —— 选法屏（ModePicker）、画布「直出」页签、工坊铸段窗共用一句
 * （判据在 guidedModes.modeBlock 的 textOnly；2026-10-26 出片地区 P2b 审核）。宿主在后面接「去升级」（付钱治得了）。
 * @param titles 做法的名字（已翻译；按 joinTierNames 的分隔符接成一串）
 */
export function textOnlyModesLine(titles: string[]): string {
  const names = joinTierNames(titles);
  const via = textOnlyVia();
  if (!via) return t`「${names}」要带图出片——免费版在这一档上只能用文字出片（开通会员套餐或充值过任意一笔后可以带图）`;
  return t`「${names}」要带图出片——免费版用 ${via} 出片时只能用文字（开通会员套餐或充值过任意一笔后可以带图）`;
}

/**
 * 「自定义」的两格帧位在只能纯文字出片的档上那一句（CustomFrameSlots 的 textOnlyNote；宿主按 tierTextOnly 给）：帧带不上 ——
 * 视频那一发带了首帧 / 尾帧，服务端在扣视频费之前回 403 PLAN_REQUIRED + freeTextOnly（2026-10-26 P2b 审核）。
 */
export function textOnlyFramesLine(): string {
  const via = textOnlyVia();
  if (!via) return t`免费版在这一档上只能用文字出片：首帧 / 尾帧带不上（开通会员套餐或充值过任意一笔后可以带图）`;
  return t`免费版用 ${via} 出片时只能用文字：首帧 / 尾帧带不上（开通会员套餐或充值过任意一笔后可以带图）`;
}

/**
 * 只能纯文字出片的档上，这一段**一张图都不发给视频模型**那一句（2026-10-26 出片地区 P2b 出片那一步）：参考清单（RefStrip 的 why "textOnly"）
 * 在出片之前说、出片进度（segmentGen：摘掉了什么）在出片那一刻说 —— 同一件事两处同一句。判据只在 tierTextOnly（segmentGen.refSlotsOf 照它摘）。
 */
export function textOnlyRefsLine(): string {
  const via = textOnlyVia();
  if (!via)
    return t`免费版在这一档上只能用文字出片：首帧 / 尾帧（含承接上一段的结尾）、卡片形象图与临时参考图都不发给视频模型，卡片只按文字参与（开通会员套餐或充值过任意一笔后可以带图）`;
  return t`免费版用 ${via} 出片时只能用文字：首帧 / 尾帧（含承接上一段的结尾）、卡片形象图与临时参考图都不发给视频模型，卡片只按文字参与（开通会员套餐或充值过任意一笔后可以带图）`;
}

/**
 * 有某种能力的档、**按这个人用不用得了**分两串名字（都只算摆得出来的档）：usable = 现在就能换过去的，member = 开通会员才能用的。
 * 空串 = 没有。★ 句子里「换到哪一档就有」一律从这里取（economy.tierNamesWhere 是不看套餐的目录版）：写死「高清或电影级」的话，
 *   免费用户被指去两个点不动的档，而他唯一能用的「草稿」一个字都没提（2026-10-07 加免费档限制时清点过二十来处）。
 * ★★ **null = 摆得出来的档里一档都没有这种能力**（2026-10-26 终审，规则在 videoZoneRules.tierGoOf）：门禁开着的海外只剩「真人」档时就是这样。
 *   这一种说 noTierLine（地区 / 这台服务器），不写「换到「」」、不写「会员档」、不给「去升级」—— 原来回两串空名字，句子里印出一对空引号。
 */
export function tierNamesFor(pred: (t: VideoTier) => boolean): { usable: string; member: string } | null {
  const go = tierGoOf(offeredTiers(), pred, (x) => !!tierBlockReason(x));
  if (!go) return null;
  return { usable: joinTierNames(go.usable.map((x) => x.label)), member: joinTierNames(go.member.map((x) => x.label)) };
}

/**
 * tierNamesFor / tierGo 回 null 时那件事要的能力 —— 只用来挑 noTierLine 的说法。
 * extend = 能往后延长（extendOk）、refVid = 能带参考视频出片、refImg = 收参考图、refAudio = 带声音样本、audio = 出片出声、assetRef = 收认证素材（火山引擎适用）、
 * blockout = 能跑白模模板（blockoutOk）。
 */
export type TierAbility = "extend" | "refVid" | "refImg" | "refAudio" | "audio" | "assetRef" | "blockout";

/** noTierLine 里「…的出片模型」中间那一截（模块顶层只放描述符，渲染时再翻 —— 开机先激活语言再 import App） */
const TIER_ABILITY_TEXT: Record<TierAbility, MessageDescriptor> = {
  extend: msg({ message: "能往后延长", comment: "定语，接在「目前没有…的出片模型」中间；英文写成接在 video model that 后面的动词短语：can extend a clip" }),
  refVid: msg({ message: "能带参考视频", comment: "定语，接在「目前没有…的出片模型」中间；英文写成接在 video model that 后面的动词短语：can take a reference video" }),
  refImg: msg({ message: "收参考图", comment: "定语，接在「目前没有…的出片模型」中间；英文写成接在 video model that 后面的动词短语：takes reference images" }),
  refAudio: msg({ message: "能带声音样本", comment: "定语，接在「目前没有…的出片模型」中间；英文写成接在 video model that 后面的动词短语：can take voice samples" }),
  audio: msg({ message: "能出声", comment: "定语，接在「目前没有…的出片模型」中间；英文写成接在 video model that 后面的动词短语：generates sound" }),
  assetRef: msg({ message: "收认证素材", comment: "定语，接在「目前没有…的出片模型」中间（认证素材 = 卡上勾了「火山引擎适用」）；英文：accepts verified portrait assets" }),
  blockout: msg({ message: "能跑白模模板", comment: "定语，接在「目前没有…的出片模型」中间；英文写成接在 video model that 后面的动词短语：can run blockout templates" }),
};

/**
 * 「换到哪一档就有」没有可换的那一种（tierNamesFor / tierGo 回 null）的那一句 —— 一个分句、不带句号，调用方接在「——」「：」后面。
 * ★ 措辞照 zoneLead 的两种（videoZone.zoneIsRegional）：门禁开着说「你所在的地区（美国）目前没有…的出片模型」；没开（off / observe）或地区不知道时
 *   缺的那几档是这台服务器没接上 / 停用了，说「这台服务器目前没有…」。不写供应商名、不写档名、不说「会员档」（付钱治不了）。
 */
export function noTierLine(what: TierAbility): string {
  const ability = i18n._(TIER_ABILITY_TEXT[what]);
  if (!zoneIsRegional()) {
    return t({ message: `这台服务器目前没有${ability}的出片模型`, comment: "一个分句、不带句号，接在「——」后面；ability 是「能往后延长」这类定语（英文是 can extend a clip 这类动词短语）" });
  }
  const place = zonePlace();
  return t({
    message: `${place}目前没有${ability}的出片模型`,
    comment: "一个分句、不带句号，接在「——」后面；place 是「你所在的地区（美国）」（英文首字母大写）；ability 是「能往后延长」这类定语（英文是 can extend a clip 这类动词短语）",
  });
}

/**
 * 「样片」模式（电影级：先出 480p 样片看效果，满意再按同一份样片升成 1080p 成片）**摆不摆出来** —— 档位有这一项（VideoTierSpec.draftOk）、
 * 这一档摆得出来、这台服务端会（能力位 draftMode；还不知道时照摆，提交那一刻服务端会同步说清楚）。套餐挡住的照样摆、灰着说为什么（draftModeIssue）。
 * ★ 界面那颗开关与出片那一半在 A2（components/flow/DraftModeBox），判据只问这两个函数。
 */
export function draftModeOffered(tier: VideoTier): boolean {
  return tier.draftOk && tierOffered(tier) && serverSupports("draftMode") !== false;
}

/**
 * 这一段现在能不能走样片（null = 能）：摆不出来的说为什么，摆得出来的再过套餐那一道（会员档，与 tierBlockReason 同一句）。
 * `need` 缺省 = 有样片模式的档（地区挡住时只往那几档上指）；定稿换不了档，draftFinalIssue 传 `() => false`。
 */
export function draftModeIssue(tier: VideoTier, need: TierNeed = (x) => x.draftOk): string | null {
  if (!tier.draftOk) {
    const label = tier.label;
    const names = joinTierNames(offeredTiers().filter((x) => x.draftOk).map((x) => x.label));
    return names ? t`「${label}」档没有样片模式（只有「${names}」有）` : t`「${label}」档没有样片模式`;
  }
  if (serverSupports("draftMode") === false) return t`这台服务器还不支持样片模式（服务端需要更新）`;
  return tierBlockReason(tier, need);
}

/**
 * draftModeIssue 那句话后面能不能给「去升级」：挡住他的是套餐（tierPlanBlocked），不是这一档没有样片、服务端还不会、地区不给 ——
 * 那几种付钱都治不了（与 draftModeIssue 同一个顺序判）。DraftModeBox 的开关与定稿两栏都问它（定稿问的是出样片那一档）。
 */
export function draftModeUpgradeable(tier: VideoTier): boolean {
  return tier.draftOk && serverSupports("draftMode") !== false && tierPlanBlocked(tier);
}

/**
 * 服务端 403 PLAN_REQUIRED 的本端整句（英文界面用；中文界面照旧原样说服务端那句，见 arkClient.billingDenialError）。
 * 免费档的名字按能力现算（freeOk 且摆得出来的），不写死 —— 11-24 极速停用后自己少一档。
 */
export function planRequiredLine(): string {
  const free = joinTierNames(offeredTiers().filter(tierFreeOk).map((x) => x.label));
  return free
    ? t`这一档是会员档——开通会员套餐（或充值过任意一笔）后可用；免费版能用「${free}」档出片`
    : t`这一档是会员档——开通会员套餐（或充值过任意一笔）后可用`;
}

/**
 * 「去换哪几档」那一串：先给这个人**用得了的**；一档都用不了时给那几档会员档的名字，并标出来（member = true，调用方换一句「是会员档」的说法）。
 * 句子都是整句、两种说法各一条（多语言）：别把「（会员档）」当半句拼上去。
 * ★★ null = 摆得出来的档里一档都没有这种能力（见 tierNamesFor 的 ★★）：说 noTierLine，不说「会员档」、不给「去升级」。
 */
export function tierGo(pred: (t: VideoTier) => boolean): { names: string; member: boolean } | null {
  const n = tierNamesFor(pred);
  if (!n) return null;
  return n.usable ? { names: n.usable, member: false } : { names: n.member, member: true };
}

/**
 * 这一档带不了参考视频（scope "refVideo"：片段重拍、自定义的示例视频）/ 跑不了白模模板（"blockout"）的**整句**（null = 能）——
 * 片段重拍（FixSegmentBox）、白模段的档位那一排（TierRow 的 title）、出片闸（segmentGen.blockoutIssue）都只问它。
 * 判据只在 economy（r2vBlockOf / blockoutBlockOf：闸门 + 价签），这里只管**说**，并把「去哪一档」按这个人、这个地区说准（2026-10-26 P2b 审核）：
 * ★★ 同一颗芯片的两家同名：economy 那一句原来对 MiniMax 的「高清」说「「高清」做不了…这类出片只有「高清」「电影级」做得到」，
 *   对 MiniMax 的「电影级」说「「电影级」跑不了白模模板——只有「电影级」跑得了」；economy 不认地区，海外还会把人指向根本摆不出来的 Seedance。
 *   所以：同一颗芯片的另一家做得到时，按地区点名两边是哪一家（只写摆得出来的那几家；地区不知道就不写供应商）；做得到的那几档只从
 *   **摆得出来的**里数（tierGoOf：先给用得了的，全是会员档就说会员档，一档都没有就说 noTierLine —— 海外的 H3 就是这一种）。
 * ★ 报不出价（unpriced）与全表都没开（「暂未开放」）照旧是 economy 那一句（与地区无关）。别的情形也照 economy（被挡的档没有同芯片的另一家做得到时，
 *   economy 那句不自相矛盾）—— 只有「同一颗芯片的另一家做得到」这一种换说法，FixSegmentBox 据 r2vSameChipOpen 决定还要不要在后面补「会员档 / 没有」那半句。
 */
export function r2vTierIssue(tier: VideoTier, scope: R2vScope): string | null {
  const base = scope === "refVideo" ? r2vPriceIssue(tier.id) : blockoutPriceIssue(tier.id);
  if (!base || !r2vSameChipOpen(tier, scope)) return base;
  const can = r2vCan(scope);
  const label = tier.label;
  const named = !!videoZone();
  // 被挡的这一档是哪一家：地区问到了、又不是被地区拦下的那一家才写（这几句话不给被拦的那一家点名）
  const via = named && !zoneDenies(providerOf(tier.id)) ? PROVIDER_NAME[providerOf(tier.id)] : null;
  const head =
    scope === "refVideo"
      ? via
        ? t`${via} 出的「${label}」做不了按参考视频出片（片段重拍、自定义的示例视频都属于这一类）`
        : t`「${label}」档眼下用的这个出片模型做不了按参考视频出片（片段重拍、自定义的示例视频都属于这一类）`
      : via
        ? t`${via} 出的「${label}」跑不了白模模板（模板对出片模型是硬要求）`
        : t`「${label}」档眼下用的这个出片模型跑不了白模模板（模板对出片模型是硬要求）`;
  const go = tierGoOf(offeredTiers(), can, (x) => !!tierBlockReason(x));
  if (!go) {
    const none = noTierLine(scope === "refVideo" ? "refVid" : "blockout");
    return t({ message: `${head}——${none}`, comment: "前一截是「某档做不了某件事」的整句（不带句号），后一截是「你所在的地区目前没有…的出片模型」" });
  }
  const rows = go.usable.length ? go.usable : go.member;
  const names = joinTierNames(rows.map((x) => x.label));
  // 做得到的那几档的供应商（与被挡的档同一颗芯片 = 同名，才要点名；地区不知道不写）
  const destVia = named && rows.some((x) => x.family === tier.family) ? providerNames(rows) : null;
  if (go.usable.length) {
    return destVia ? t`${head}——换到 ${destVia} 的「${names}」档就有` : t`${head}——换到「${names}」档就有`;
  }
  return destVia
    ? t`${head}——${destVia} 的「${names}」档做得到（会员档：开通会员套餐或充值过任意一笔后可用）`
    : t`${head}——「${names}」档做得到（会员档：开通会员套餐或充值过任意一笔后可用）`;
}

/** 这件事（带参考视频 / 跑白模模板）这一档做不做得到 —— 判据只在 economy（闸门 + 价签） */
function r2vCan(scope: R2vScope): (x: VideoTier) => boolean {
  return (x) => !(scope === "refVideo" ? r2vBlockOf(x.id) : blockoutBlockOf(x.id));
}

/**
 * 这一档做不到、**同一颗芯片的另一家**（目录里）做得到 —— r2vTierIssue 换说法的那一种（FixSegmentBox 据此不再自己补「会员档 / 没有」那半句：r2vTierIssue 已经说了）。
 */
export function r2vSameChipOpen(tier: VideoTier, scope: R2vScope): boolean {
  const can = r2vCan(scope);
  return !can(tier) && VIDEO_TIERS.some((x) => x.family === tier.family && x.id !== tier.id && can(x));
}

/**
 * 「这些素材卡挂在这一档上，真人照片过不过得去」—— **唯一实现**（铁律六），
 * null = 没问题，否则是一句给用户看的整句原因。形状照 r2vPriceIssue / imageTierPriceIssue：
 * 界面（SegSettings 把原因印在页面上）与生成闸（flowStore 的 genNode / deriveProposals）
 * 都只问这一句，不许各自去翻 `realPerson` 或档位表 —— 各翻一遍就是"界面说能出、
 * 生成闸拒了"这种两面打架。
 *
 * ★★ 2026-10-07 从 economy 搬到这里（评审抓到）：出路那半句要点名「换到哪一档」，而免费档限制之后「真人」「高清」「电影级」都是会员档 ——
 *   economy 是纯目录、不认识套餐，原来那句话把免费用户指去一个点不动的「真人」档（灰着、写着会员档），又按目录列出
 *   「草稿」「高清」「电影级」三档。档名现在从 tierGo / tierBlockReason 取：先给这个人用得了的，用不了的标明是会员档、怎么开。
 *   account 已经 import economy，反过来会成环，所以只能放这一侧（同 tierBlockReason 的 ★）。
 * ★ 为什么在**素材 × 档位**上判，不是只看档位：非真人素材在任何档都照常走；真人素材
 *   只有 realFace 档能收（今天一档都没有，见 VideoTier.realFace 的实测依据）——
 *   两个输入缺一个都答不了"这一段现在能不能生成"。
 * ★ realPerson 判**肯定**（`=== true`）：缺省 = 老卡 = 非真人，照常放行
 *   （types.Card.realPerson 那条 ★ 的读侧约定，别改成对 false 的等值判）。
 * ★ r2v/白模路不用单独设闸：它与经典路都从 genNode 那道门走，天然被盖住。
 * ★ 原因句不点名 MiniMax/Runway：对用户那是没上线的内部选型，说了也做不了任何事；
 *   接入哪家写在 VideoTier.realFace 的注释里，给接入的人看。
 * ★ `blockout` 只改**出路那半句**（2026-08-24 真机走查抓到）：白模节点上「真人」档
 *   整个按不动（没有 r2v 能力，r2vPriceIssue 拦着），默认那句「换成真人档就能出」
 *   在那儿是一条死路 —— 两行提示并排自相矛盾，用户照着点只会发现按钮不生效。
 *   真人卡 × 白模模板是**双向都无解**的组合，出路只有取卡或去模板，就照实说。
 * ★★ `framed` = 这一发会带画面帧（flowStore.nodeFramed / 推演与工坊恒真）。2026-09-30 付费实测：
 *   可信素材只救得了**卡片那一张**，同一发里只要还有别的写实人脸图 —— 推演或补画出来的设定帧、
 *   上一段接过来的承接画面、用户自己传的首帧 —— 方舟照样整发拒（400
 *   `InputImageSensitiveContentDetected.PrivacyInformation`，点名的是那张正脸的帧，不是 asset），
 *   哪怕帧是 Seedream 画的、哪怕同一个人的 asset 就在同一发里。所以收 asset:// 的档只在**不带帧**
 *   时放行；白模段不算带帧（它发的是模板视频，由 blockout 那几句管）。
 */
export function realFaceIssue(
  materials: Card[] | undefined,
  tierId: string | undefined,
  opts?: { blockout?: boolean; framed?: boolean },
): string | null {
  const real = (materials ?? []).filter((c) => c.realPerson === true);
  if (real.length === 0) return null;
  const tier = tierOf(tierId);
  // 这一档本身就收真人照片（MiniMax 真人档）——不用绕方舟那套
  if (tier.realFace === true) return null;

  // ★★ 方舟合规通道：真人卡**做过肖像授权、拿到了可信素材 ID** 时，出片走的是
  //   `asset://<id>` 而不是那张照片，方舟的人脸审核因此不适用（官方三条路之一，
  //   docs/backlog.md §1）。所以这里放行的前提是**两件事同时成立**：
  //     ① 每一张真人卡都有可信素材（缺一张就等于那个人要靠照片进模型 → 必被拒）；
  //     ② 这一档的模型收 asset://（Seedance 2.0/2.5 收，1.0 不收，见 VideoTier.assetRef）。
  //   ⚠ 判据只有这一处：别在界面或 segmentGen 里另翻一遍 hasAsset。
  const noAsset = real.filter((c) => !hasAsset(c.id));
  const framed = !!opts?.framed && !opts?.blockout;
  if (tier.assetRef === true && noAsset.length === 0 && !framed) return null;

  // ★ 三种出路各是一整句（2026-09-11 多语言）：原来是「开头半句 + ；而… / ——换成…」两段拼，英文没法照着拼。
  //   卡名按界面语言的列举方式连（quotedNames）；句中点名的档位名从档位表现读（tierOf().label），不写死中文档名。
  //   「本人授权过」原来两边带着 ** —— 没有任何地方渲染 markdown，用户看到的就是两对星号，这次一并去掉。
  const label = tier.label;
  // 「真人」档：它是会员档（freeOk 为假）。免费用户读到「换真人档」要同时知道怎么开 —— 不说的话这是一条点不动的路
  const realTier = tierOf("real");
  const realLabel = realTier.label;
  const realMember = !!tierBlockReason(realTier);
  /** 「换『真人』档」那一截（含去哪儿用、要不要先开会员）。两种说法各是一整截，别把「会员档」当半句拼 */
  const realPath = realMember
    ? t`「${realLabel}」档（会员档：开通会员套餐或充值过任意一笔后可用，在「工作流」或「简约模式」里直出）`
    : t`「${realLabel}」档（在「工作流」或「简约模式」里直出）`;
  const names = quotedNames(real.map((c) => c.name));
  // 这一档收 asset://，只是有卡还没做授权 —— 出路是"去做授权"，与"换档位"完全不同，
  // 说错的话用户会去换一个同样出不了的档（铁律五：指路必须指对）
  if (tier.assetRef === true) {
    // 带帧的路：勾没勾「火山引擎适用」都过不去，先说这一条（别让人去详情页勾完了还是被拒）
    if (framed) {
      return t`${names}是真人卡：「${label}」档只在「简约模式」不带首帧时可用（推演帧、承接画面、上传的首帧里有真人脸，会被整发拒）——去「简约模式」直出，或换${realPath}`;
    }
    const lack = quotedNames(noAsset.map((c) => c.name));
    // ★ 2026-09-30 起授权的界面入口就是卡上那个「火山引擎适用」勾选框（components/VolcCompatToggle），
    //   原因句只指那一个地方（铁律五：指路必须指对 —— 此前这里指的"填素材 ID"那套界面已经没了）
    // ★ 不认证也有路：「真人」档收真人照片。但白模段上那一档做不了复刻（见下面 blockout 那句），那时不往那儿指
    return opts?.blockout
      ? t`${lack}没有勾选「火山引擎适用」——「${label}」档只收做过火山引擎认证的真人卡。去卡片详情页勾选「火山引擎适用」，或先把这张卡取下`
      : t`${lack}没有勾选「火山引擎适用」——「${label}」档只收做过火山引擎认证的真人卡。去卡片详情页勾选「火山引擎适用」，或换${realPath}`;
  }
  if (opts?.blockout) {
    return realMember
      ? t`${names}是声明过的真人素材，「${label}」档的供应商拒收真人照片（实测名人按版权拦、普通人按隐私拦，整发被拒）；而「${realLabel}」档做不了白模复刻——真人卡与白模模板不能同用：把真人卡取下换一张非真人卡，或不用模板、换「${realLabel}」档以卡上照片起拍直出（「${realLabel}」是会员档：开通会员套餐或充值过任意一笔后可用）`
      : t`${names}是声明过的真人素材，「${label}」档的供应商拒收真人照片（实测名人按版权拦、普通人按隐私拦，整发被拒）；而「${realLabel}」档做不了白模复刻——真人卡与白模模板不能同用：把真人卡取下换一张非真人卡，或不用模板、换「${realLabel}」档以卡上照片起拍直出`;
  }
  // 收授权素材的那几档（assetRef：Seedance 2.0 / 2.5 系列 —— 2026-10-07 起多了「草稿」）。按能力 + 这个人用不用得了现算（tierGo）：
  // 先给他用得了的（免费用户是「草稿」），一档都用不了才列会员档并标出来 —— 原来按目录列「草稿」「高清」「电影级」，免费用户被指去两个点不动的档
  const asset = tierGo((x) => x.assetRef);
  // ★ 摆得出来的档里一档都不收认证素材（门禁开着的海外只剩「真人」档，2026-10-26 终审）：「勾选「火山引擎适用」后换「」档（会员档）」是一条不存在的路，
  //   只说换「真人」档（它就是这时摆得出来的那一档）
  if (!asset) return t`${names}是真人卡，「${label}」档不收真人照片——换${realPath}`;
  const assetPath = asset.member ? t`「${asset.names}」档（会员档）` : t`「${asset.names}」档`;
  // ★ 「真人」档只在画布（工作流 / 简约模式）上能直出 —— 工坊整个建立在推演上，那一档在工坊是灰的（deriveIssue）。
  //   这句话画布、工坊方案台、工坊节点卡三处都会印，所以把去哪儿用它说在句子里，别指一条在工坊里走不通的路
  // 带帧的路上「勾了火山引擎适用就能换高清」不成立，得把"只在简约模式不带首帧"一起说出来
  if (framed) {
    return t`${names}是真人卡，「${label}」档不收真人照片——换${realPath}；${assetPath}只在「简约模式」不带首帧、且卡勾了「火山引擎适用」时可用`;
  }
  return t`${names}是真人卡，「${label}」档不收真人照片——换${realPath}；或给卡勾选「火山引擎适用」后换${assetPath}`;
}

/** 几张卡的名字各加一对引号、按界面语言的列举分隔符连起来（中文「凛」、「樱」，英文 “Rin”, “Sakura”） */
function quotedNames(names: string[]): string {
  return names.map((name) => t({ message: `「${name}」`, comment: "给一个名字（卡名）加引号：中文「」，英文用弯引号" })).join(nameSep());
}

/** 列举几个名字时的分隔符（中文「、」，英文「, 」）—— 本文件里卡名、供应商名两处共用一份 */
function nameSep(): string {
  return t({ message: "、", comment: "列举几个名字时的分隔符" });
}

/**
 * 新段的默认档 —— **唯一实现**（新段、工坊铸段窗、画布「＋ 加一段」、拆分镜技能铺的段都问它）。
 * 付过钱（或管理员）：「标准」，它停用之后「高清」；免费用户**或还不知道**：「极速」，它停用之后「草稿」（主人 10-07 拍板）。
 * ★ 不知道时落在免费档上：冷启动镜像慢半拍时，免费用户一出生就在一个点不动的会员档上，推演 / 画帧的钱会先花出去再被出片闸拦下；
 *   付费用户只是多点一下换档。★ 链上的档停用 / 这台服务端不支持就往后退（firstLiveTierId）。
 * ★ 出片地区（2026-10-26）：链上的档全是方舟的，你所在的地区确定不给方舟时（门禁切 on 之后的海外）链上一档都落不下 ——
 *   firstLiveTierId 会回链尾那一档，新段一出生就在一个这个地区用不了的档上（设计审核抓到）。这时落在**这个地区摆得出来的第一档**上
 *   （P1 只有「真人」，它是会员档、只认真人卡起拍，免费用户那里由 tierBlockReason 照实说）；一档都没有就留在链尾，由出片闸说「这个地区没有可用的出片模型」。
 *   只在**地区**挡住时这么退：链尾是因为停用 / 服务端不支持才落下的，照旧回链尾（那两种话各自更准）。地区不知道时 tierRegionIssue 恒为 null，这一支走不到。
 * ★ 2026-10-26（出片地区 P2b）：退的时候先找**同一颗芯片**（family）在这个地区摆得出来的那一行 —— 海外付过钱的人默认「高清」，
 *   落在 MiniMax H3 Highspeed 上（原来退到「摆得出来的第一档」，就成了 H3-Lite 的「草稿」）；同一颗芯片一行都摆不出来再落第一档。
 *   默认档链本身仍写 Seedance 那几行的 id（它们的 id 就是 family 名）：境内照旧默认 Seedance（主人 10-26）；「记住上次选的那一家」是界面那一步的事。
 *   「先同一颗芯片、再能力最接近」只有 videoZoneRules.stepAsideOf 一处，与 usableTierId 共用（2026-10-26 P2b 审核：原来两处各有一套规矩）。
 */
export function defaultTierId(): string {
  const id = chainTierId();
  // ★ 两家都给得出时落在这个人选的那一家（data/videoProvider；没选过 = Seedance，与默认档链本来的样子一样）。
  //   换过去的那一行用不了（免费用户选了 MiniMax、链上是「草稿」→ H3-Lite 是免费档，照样用得了；会员档另说）就留在原来那一家
  if (!zoneDenies(providerOf(id))) {
    const pref = tierOfPreferred(tierOf(id));
    return pref.id !== id && !tierBlockReason(pref) ? pref.id : id;
  }
  const offered = offeredTiers();
  // usable 恒真：默认档链本来就按付没付过钱挑过（免费链只有免费档），这里只是把被地区挡住的那一行挪到同一颗芯片 / 最接近的那一行上
  return stepAsideOf(tierOf(id), offered, () => true)?.id ?? offered[0]?.id ?? id;
}

/** 默认档链上第一个用得了的那一档（停用 / 服务端不支持 / 地区不给都往后退，全退完回链尾）—— defaultTierId 与 usableTierId 的兜底共用 */
function chainTierId(): string {
  const chain = payingNow() === true ? PAID_DEFAULT_CHAIN : FREE_DEFAULT_CHAIN;
  return firstLiveTierId(chain, Date.now(), (x) => tierOffIssue(tierOf(x)) === null);
}

/**
 * 「这一档这个人现在能不能用；不能就换成能用的默认档」—— 抄别人的东西（做同款、按配方做同款、经典模板、承接上一段的档位）时都过它。
 * ★ 换了档的调用方要**说出来**（「第 2 段原来是高清（会员档），换成了草稿」）：照原作的档位报价、悄悄按另一档出片，是两把尺。
 * ★ 认不出的 id / 缺省 → 默认档。还不知道付没付过钱时 tierBlockReason 放行，所以不会把付费用户的「高清」误降成「草稿」。
 */
export function usableTierId(id: string | undefined): string {
  if (id && tierOf(id).id === id && !tierBlockReason(tierOf(id))) return id;
  // ★ 换到**能力最接近**的那一档（2026-10-07 评审抓到）：原来一律落默认档 —— 免费用户照做一份「高清」配方落在「极速」上，
  //   参考图、声音、首尾帧一样都没了；而「草稿」与「高清」是同一个模型、只差分辨率，那些全都在。所以先找一档收不收参考图、
  //   出不出声都与原档一样、这个人现在用得了的（按档位表的顺序取第一个 —— 便宜的排在前面），找不到才退回默认档。
  //   不往只认一张起拍画面的档（startOnly，真人档）上换：它做不了推演、只收真人卡的照片，不该被「换过去」。
  //   （2026-10-26 前写的是 `!x.flatCost`「按发计价」—— 计价模型与出片方式是两件事，今天碰巧都落在真人档上）
  // ★ 出片地区：这个地区不给原档的供应商时同样换（原档 tierBlockReason 非空），近邻按上面那条找；调用方把「换了档」说出来（flowStore.tierCopyNote）。
  //   地区**不知道**时不拦（videoZone 的 ★★），所以冷启动问慢半拍不会把节点上的档改写掉（2026-10-26 设计审核）。
  // ★ 近邻之前先试**同一颗芯片**的另一家（2026-10-26 P2b 审核；规则只在 videoZoneRules.stepAsideOf，与 defaultTierId 共用）：
  //   海外付过钱的人抄来的「电影级」落到 MiniMax 的「电影级」，不是表里排第一的 H3-Lite「草稿」（480P）；V2 没开时抄来的 H3「高清」落回 Seedance「高清」。
  const want = id ? tierOf(id) : null;
  // ★ 还没问清的不改写（2026-10-26 P2b 审核）：MiniMax H3 三档在地区 / 健康端点的 minimaxV2 还没问到时不摆（摆出来点下去必回 501），
  //   但「不摆」与「把抄来的档改写掉」是两件事 —— 冷启动问慢半拍时做同款一份 H3 的作品，不该每一段都被持久改写成 Seedance
  //  （与地区不知道时不拦同一条，videoZone 的 ★★）。套餐那一道照样过：免费用户抄来的会员档仍按下面的近邻换。
  if (want && want.id === id && tierUnsettled(want) && (tierFreeOk(want) || payingNow() !== false)) return id;
  if (want && want.id === id) {
    const near = stepAsideOf(want, offeredTiers(), (x) => !tierBlockReason(x));
    if (near) return near.id;
  }
  const d = defaultTierId();
  // ★★ 抄来的档不往只认一张起拍画面的档（startOnly，真人档）上落（2026-10-26 P1 审核）：defaultTierId 在地区挡住整条默认档链时退到
  //   这个地区摆得出来的第一档 —— P1 的海外那就是「真人」，做同款 / 按配方做同款 / 经典模板 / 承接上一段档位会把每一段都改写成它
  //   （做不了推演、只收真人卡），与上面近邻那条规矩相反，tierCopyNote 还会逐段说「改用「真人」档」。
  //   这时**留着原档**（认得出的话），由 tierRegionIssue 说清为什么、怎么办（调用方的 tierCopyNote 照样说一句）；认不出的落到默认档链上那一档。
  //   缺省（id 为空 = 一段全新的段，没有可抄的档）仍落 defaultTierId，可以是「真人」—— 那是这个地区唯一出得了片的一档。
  if (!id || !tierOf(d).startOnly) return d;
  return want && want.id === id ? id : chainTierId();
}

/**
 * 这一档用不用得了**还没问清**（不是确定用不了）—— usableTierId 不拿「还不知道」改写抄来的档。
 * 方舟 / 真人档：地区不知道时 tierOffIssue 本来就不拦，恒为假；MiniMax H3：地区或健康端点的 minimaxV2 还没问到（videoZone.minimaxV2Unsettled）。
 */
function tierUnsettled(tier: VideoTier): boolean {
  return apiCase(tier.api, { ark: false, "minimax-v1": false, "minimax-v2": minimaxV2Unsettled() });
}

/**
 * 扣 token：先套餐后 add-on。不足时不扣、返回 null；成功返回扣减明细。
 *
 * ★★ 远端模式下这是**空操作**（只回一个形状，不动镜像）。真扣款在服务端，
 *   而**镜像永远只由服务端的权威值写入**（/api/ark 的响应头、GET /api/me/wallet）。
 *
 *   最初这里写成"乐观地把镜像先减下去，好让数字立刻动"，真机实测当场翻车：
 *   全 app 的调用点都遵循「成功才扣」的老约定，也就是在 await 之后才调 spendTokens，
 *   而那时响应头**早就把扣过费的权威值写进镜像了** —— 于是同一笔钱在镜像上减了两遍。
 *   实测：聊一句之后服务端 299,600、App 显示 299.2k，差的正好是那 400。
 *   （2026-08-10 真机 CDP 实测；服务端流水只有一条 ark_spend -400，扣费本身没问题。）
 *
 *   "让数字立刻动"这个诉求本来就已经由响应头满足了 —— 它带回来的还是**真数**，
 *   比乐观值更好。镜像自己记账不但没有收益，还必然和权威值打架。
 */
export function spendTokens(n: number): { plan: number; addon: number } | null {
  if (remoteOn()) {
    if (!currentUser() || n < 0) return null;
    return { plan: Math.min(remoteWallet?.plan ?? 0, n), addon: 0 };
  }
  const u = currentUser();
  if (!u || !db || n <= 0) return n === 0 ? { plan: 0, addon: 0 } : null;
  const w = ensureWallet(u);
  if (w.plan + w.addon < n) return null;
  const fromPlan = Math.min(w.plan, n);
  const fromAddon = n - fromPlan;
  w.plan -= fromPlan;
  w.addon -= fromAddon;
  persist();
  return { plan: fromPlan, addon: fromAddon };
}

// ── 充值 ─────────────────────────────────────────────────
// ★★ 远端模式下充值**不再是同步的**，这两个函数因此改成了 async。
//   服务端 2026-08 把发币口从「调 /api/me/wallet/recharge 就到账」改成了
//   「下单 → 渠道回调 → 结算发币」。原因：前者只要有个有效登录态就能给自己发 token。
//   于是"发出请求就返回、顺手把镜像刷成新值"这套写法现在是**骗人**的：
//   请求成功只意味着订单建好了，钱一分没付，余额一分没变。
//
//   ⚠ 而且**现在一个真实支付渠道都没接**。下的单没人会把它推进到 settled
//     （除非服务端开了演示用的 mock 渠道）。UI 必须如实说"还没到账"，
//     绝不能因为 HTTP 200 就显示充值成功——那是最典型的静默错（铁律八）。
//
//   离线模式不受影响：那边没有服务端也没有真钱，直接加数就是它的全部语义。

/**
 * 充值/购套餐的结局。远端模式下成功只到「订单建好了」（created），直到渠道回调结算。
 *
 * ★ 只回「是哪一种」，**不回句子**（多语言，2026-09-11）：整句话由钱包抽屉（ProfilePage 的 WalletSheet）按 kind 说。
 *   以前这里回一句中文 message，抽屉再把它拼进自己的句子（`${said}。付款完成后…`）—— 半句在这边、半句在那边，
 *   英文拼不成一句话；而 payable=false 与「已到账」那两句从来没显示过（抽屉说的是它自己的话）。
 *   购买界面按 D15 b 保留，中文文案逐字不变。
 */
export type RechargeResult =
  /** 没登录（直充 tokens<=0 也归这一种：原来说的就是「请先登录」）/ 不认识的套餐 id */
  | { kind: "login" | "unknown-plan" }
  /**
   * 配了服务端但这次没连上。op = 没下成的是哪一种（recharge 直充 / plan 订阅），抽屉按它挑「暂时无法充值 / 订阅」那一整句。
   * ★ op 由回话的这个函数自己带上，不让调用方另传一个参数去配：配错了照样编译得过，抽屉会静默说成另一句（D15 b 的钱包文案）
   */
  | { kind: "offline"; op: "recharge" | "plan" }
  /** 下单那一发失败。detail = 抛出来的 Error.message 原话（服务端钱包的中文原话照原样透传，D7 a）；抛的不是 Error 时没有 */
  | { kind: "order-failed"; detail?: string }
  /** 远端模式：订单建好了 —— 钱一分没付、余额一分没变。orderNo 给 UI 轮询；payable = 服务端有没有可用的支付渠道，false = 这单根本付不了 */
  | { kind: "created"; orderNo: string; payable: boolean }
  /** 额度已经到账（只可能是离线模式，或订单已结算） */
  | { kind: "credited" };

/** 直充：进 add-on */
export async function rechargeAddon(tokens: number): Promise<RechargeResult> {
  if (remoteOn()) {
    if (!currentUser() || tokens <= 0) return { kind: "login" };
    try {
      const r = await walletApi.createRechargeOrder(tokens);
      return { kind: "created", orderNo: r.order.orderNo, payable: r.payable };
    } catch (e) {
      emitApiError("rechargeAddon", e);
      return { kind: "order-failed", detail: e instanceof Error ? e.message : undefined };
    }
  }
  // ★ 「配了服务端、但这次启动没连上」**不等于**「这是个没有真钱的离线演示包」。
  //   这台机器的钱包权威值在服务端，这里直接加数只会得到一个联网后必然蒸发的假余额，
  //   而 UI 会照实显示绿色「已到账」——用户以为充上了，重启发现钱没了（铁律八）。
  //   只有真正没配 VITE_API_BASE 的离线包才允许走下面的本地加数。
  if (API_ON) return { kind: "offline", op: "recharge" };
  const u = currentUser();
  if (!u || !db || tokens <= 0) return { kind: "login" };
  ensureWallet(u).addon += tokens;
  // 付过一次钱 = 全部档位都能用（服务端 paidEver 的离线镜像，见 payingNow）
  u.paidEver = true;
  persist();
  return { kind: "credited" };
}

/** 订阅/续费套餐：额度叠加在剩余额度上（不没收没花完的），记住档位 */
export async function buyPlan(planId: string): Promise<RechargeResult> {
  const plan = PLANS.find((p) => p.id === planId);
  if (!plan) return { kind: "unknown-plan" };
  if (remoteOn()) {
    if (!currentUser()) return { kind: "login" };
    try {
      const r = await walletApi.createPlanOrder(planId);
      return { kind: "created", orderNo: r.order.orderNo, payable: r.payable };
    } catch (e) {
      emitApiError("buyPlan", e);
      return { kind: "order-failed", detail: e instanceof Error ? e.message : undefined };
    }
  }
  // ★ 「配了服务端、但这次启动没连上」**不等于**「这是个没有真钱的离线演示包」。
  //   这台机器的钱包权威值在服务端，这里直接加数只会得到一个联网后必然蒸发的假余额，
  //   而 UI 会照实显示绿色「已到账」——用户以为充上了，重启发现钱没了（铁律八）。
  //   只有真正没配 VITE_API_BASE 的离线包才允许走下面的本地加数。
  if (API_ON) return { kind: "offline", op: "plan" };
  const u = currentUser();
  if (!u || !db) return { kind: "login" };
  ensureWallet(u).plan += plan.monthlyTokens;
  u.planId = plan.id;
  if (plan.price > 0) u.paidEver = true;
  persist();
  return { kind: "credited" };
}

/** 订单结算后刷新镜像。UI 轮询到 settled 时调 */
export async function refreshWalletAfterOrder(): Promise<void> {
  await refreshRemoteWallet();
}

// ── Google Play 结算（play 渠道）────────────────────────────────
//
// ★★ 这条链路与上面那套下单（createRechargeOrder）**完全不同**：Play 那边先收钱，
//   我们拿着 purchaseToken 去服务端兑。所以没有"订单待支付"这种中间态，
//   也不需要轮询 —— 兑那一发回来就已经发币了。
//
// ★★ **兑不上不是"失败"，是"钱已经收了、币还没发"**。所以：
//   ① 兑失败只在能重试的那几档重试（502 / 断网），其余立刻如实报错；
//   ② 每次开钱包抽屉、以及每次启动都扫一遍 Play 那边还挂着的购买（sweepPlayPurchases）。
//   Play 的消耗型商品在服务端 consume 之前一直查得到，这就是我们的补偿依据。
//   ⚠ 少了 ②，"兑那一发正好断网"就等于用户白付一笔钱，而且端上一个字都不会说。

export type PlayBuyResult =
  /** 到账了（tokens = 这次一共发了多少；recovered = 顺带把之前卡住的那笔也兑了） */
  | { kind: "granted"; tokens: number; recovered?: boolean }
  /** Play 说还在等付款（现金、需要审批的支付方式）。钱没到，币也没发 —— 不是错误 */
  | { kind: "pending" }
  | { kind: "canceled" }
  /** 这台设备 / 这个包 / 这台服务器不支持 Play 支付 */
  | { kind: "unavailable"; detail?: string }
  | { kind: "login" }
  /** Play 那一半失败（没拉起收银台、商品不存在、Play 服务不可用…）。code 是 PLAY_<响应码> 一类 */
  | { kind: "play-failed"; detail?: string; code?: string }
  /** 钱收了但兑不上。★ retryable = 还值得再试（用户可以再点一次「取回」），否则要找客服 */
  | { kind: "redeem-failed"; detail?: string; code?: string; retryable: boolean };

/** 兑一笔，带重试。★ 只重试真的可能自己好起来的那几档 */
async function redeemOne(token: string): Promise<{ granted: number } | { error: PlayBuyResult }> {
  // 三次、间隔 1.5s / 4s：够穿过一次 502 或几秒的断网，又不会把用户按在等待里太久。
  // ★ 服务端幂等，所以重试不会多发币（walletApi.redeemPlayPurchase 的 ★）。
  const delays = [1500, 4000];
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await walletApi.redeemPlayPurchase(token);
      return { granted: r.granted };
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      const code = e instanceof ApiError ? e.code : "";
      const detail = e instanceof Error ? e.message : undefined;
      // ★ 按 **status/code** 分档，绝不按 message 里的中文关键词（那会在多语言之后静默失灵）
      const retryable = status === 0 || status === 502 || status === 503 || status === 504;
      if (!retryable || attempt >= delays.length) {
        return { error: { kind: "redeem-failed", detail, code, retryable } };
      }
      await new Promise((r) => setTimeout(r, delays[attempt]));
    }
  }
}

/**
 * 用 Google Play 买一包 token。
 *
 * @param sku 必须与服务端 `config/play.js` 以及 Play Console 里的商品 id 逐字相同
 *            （界面里的 sku 来自 `/api/pay/config` 的 play.products，别在前端另写一份）
 */
export async function buyWithPlay(sku: string): Promise<PlayBuyResult> {
  if (!remoteOn() || !currentUser()) return { kind: "login" };
  if (!(await playBillingAvailable())) return { kind: "unavailable" };

  // ① 先拿账号绑定用的混淆 id。拿不到就**不买** —— 见 utils/playBilling 的 ★
  let accountId: string;
  try {
    accountId = (await walletApi.fetchPlayAccount()).obfuscatedAccountId;
  } catch (e) {
    const status = e instanceof ApiError ? e.status : 0;
    emitApiError("buyWithPlay/account", e);
    if (status === 501) return { kind: "unavailable", detail: e instanceof Error ? e.message : undefined };
    return { kind: "play-failed", detail: e instanceof Error ? e.message : undefined };
  }
  if (!accountId) return { kind: "unavailable" };

  // ② 拉起 Play 收银台。结果可能几分钟后才回（用户在里面换卡/验指纹）
  let purchases: PlayPurchase[];
  let recovered = false;
  try {
    const r = await PlayBilling.purchase({ sku, obfuscatedAccountId: accountId });
    purchases = r.purchases || [];
    recovered = Boolean(r.recovered);
  } catch (e) {
    const code = nativeErrorCode(e);
    if (code === "USER_CANCELED") return { kind: "canceled" };
    if (code === "UNSUPPORTED") return { kind: "unavailable" };
    return { kind: "play-failed", detail: e instanceof Error ? e.message : undefined, code };
  }

  // ③ 交给服务端兑。★ PENDING 的**不能兑**（钱还没到，服务端会回 NOT_PURCHASED）
  const ready = purchases.filter((p) => p.state === "PURCHASED");
  if (!ready.length) {
    return purchases.some((p) => p.state === "PENDING") ? { kind: "pending" } : { kind: "play-failed" };
  }
  let tokens = 0;
  let firstError: PlayBuyResult | null = null;
  for (const p of ready) {
    const r = await redeemOne(p.purchaseToken);
    if ("granted" in r) tokens += r.granted;
    else if (!firstError) firstError = r.error;
  }
  await refreshRemoteWallet();
  // ★ 有一笔兑上了就算到账（多笔的情况只发生在"顺带把卡住的那笔也兑了"），
  //   但一笔都没成时要如实说失败 —— 不能拿个"已到账"糊过去。
  if (tokens > 0) return { kind: "granted", tokens, recovered: recovered || ready.length > 1 };
  return firstError ?? { kind: "redeem-failed", retryable: true };
}

/**
 * 扫一遍 Play 那边还挂着、服务端还没 consume 的购买，能兑的都兑掉。
 *
 * ★★ 这是"付了钱没拿到东西"的唯一出路：兑那一发断网 / 进程被杀之后，
 *   端上没有任何东西会自己重来。启动时扫一次、开钱包时再扫一次。
 * ★ 一句话都不说地静默失败是可以的（用户没在等这件事），但**成功要说**：
 *   调用方拿到 tokens>0 就该告诉用户"上一笔已经到账了"。
 */
export async function sweepPlayPurchases(): Promise<{ tokens: number; stuck: number }> {
  if (!remoteOn() || !currentUser()) return { tokens: 0, stuck: 0 };
  if (!(await playBillingAvailable())) return { tokens: 0, stuck: 0 };
  let list: PlayPurchase[];
  try {
    list = (await PlayBilling.pendingPurchases()).purchases || [];
  } catch {
    return { tokens: 0, stuck: 0 }; // Play 连不上：不是现在要解决的事
  }
  const ready = list.filter((p) => p.state === "PURCHASED");
  if (!ready.length) return { tokens: 0, stuck: 0 };
  let tokens = 0;
  let stuck = 0;
  for (const p of ready) {
    const r = await redeemOne(p.purchaseToken);
    if ("granted" in r) tokens += r.granted;
    else stuck += 1;
  }
  if (tokens > 0) await refreshRemoteWallet();
  return { tokens, stuck };
}

/** 给创作者进账（观看付费分成）：按作者名找本地账号，找不到则静默丢弃 */
function creditAuthorAddon(authorName: string, tokens: number): void {
  if (!db || tokens <= 0) return;
  const author = db.users.find((x) => x.name === authorName || x.account === authorName);
  if (!author) return;
  ensureWallet(author).addon += tokens;
  persist();
}

// ── 付费内容解锁 ──────────────────────────────────────
export function hasPurchased(videoId: string, partIndex: number): boolean {
  return currentUser()?.purchases?.includes(`${videoId}:${partIndex}`) ?? false;
}

/**
 * 解锁付费 P：扣观众 token（先套餐后 add-on）→ 记购买 → 创作者按 1-抽成 进账 add-on。
 * 返回 false = 余额不足（页面引导去充值）。
 */
export function purchasePart(videoId: string, partIndex: number, price: number, authorName: string): boolean {
  const u = currentUser();
  if (!u || !db) return false;
  const key = `${videoId}:${partIndex}`;
  u.purchases ??= [];
  if (u.purchases.includes(key)) return true;
  if (price > 0 && !spendTokens(price)) return false;
  u.purchases.push(key);
  if (price > 0) creditAuthorAddon(authorName, Math.floor(price * (1 - PLATFORM_CUT)));
  persist();
  return true;
}

// ── 卡片 ──────────────────────────────────────────────
export function myCards(): Card[] {
  const u = currentUser();
  if (!u || !db) return [];
  return db.cards.filter((c) => c.ownerId === u.id).sort((a, b) => b.createdAt - a.createdAt);
}

/** addCards 的结果。★ 不只回 added：转存失败必须能被调用方**说给用户听**（铁律八） */
export interface AddCardsResult {
  /** 真正新入库的那几张（按 id 去重后剩下的） */
  added: Card[];
  /**
   * 这批卡**本身**到没到服务端。
   *
   * ★★ 必须是一个显式字段，不能让调用方靠"哪个字段有值"去猜失败类型。两种失败对用户
   *   要做的事完全不同：
   *     · `synced === false` —— 卡**没到服务端**。远端模式下 persist() 不写 IndexedDB，
   *       所以它只活在内存：用户下一次冷启动，loadRemoteAssets 用服务端那份整体覆盖
   *       db.cards，整张卡（连同他自己拍的照片）无声消失。这时该给的是**重试**。
   *     · `synced === true` 但 lostViews 非空 —— 卡在服务端，只是某几张图没转存上。
   *       这时该给的是"去详情页补挂那几张"。
   *   把两者说成同一句"有图没传上"，第一种会让用户安心退出，然后丢掉整张卡。
   * ★ 离线模式（!remoteOn）恒为 true：那边 persist() 写的是 IndexedDB，卡是真落地了。
   */
  synced: boolean;
  /** 没能转存成永久地址的形象参考图，形如「凛」的面部特写。空数组 = 全部落地 */
  lostViews: string[];
  /** 第一条失败原因。说一句就够——把 N 条原因全列出来只会把对话框刷成日志 */
  reason?: string;
}

/**
 * 收卡入库。这里同时是**存卡那一层**，也就是 dataURL 形象参考图转存成永久地址的地方。
 *
 * ★★ 为什么转存必须发生在这里（2026-08-11 修的真 bug，用户为此付过钱）：
 *   铸卡管线 `ai/real.forgeSlots` 把新画的图以 **dataURL** 写进 `card.views`
 *   （它拿不到上传通道——离线包里根本没有——也不该由出图那一层决定谁去转存，
 *   那里留着 ⚠ 注释指到这里）。而远端模式下这份 dataURL 会被三件事叠着抹掉，
 *   全程零报错：
 *     ① `persist()` 在远端模式**不写 IndexedDB**（登录态与资产都以服务端为准）；
 *     ② `api/branch.addCards` 的 `httpViews()` 只发 http(s) 的那几张，dataURL 全被滤掉，
 *        服务端落库 `views: []`；
 *     ③ 下次冷启动 `loadRemoteAssets()` 拿服务端那份**整体覆盖** `db.cards`。
 *   于是用户刚花掉的钱（精绘档一张人物卡 120,000 token）画出来的那两张图，
 *   重启 App 之后无声消失。
 * ★★ 顺序是 **POST → 转存 → PATCH**，三步都不能换位（理由写在函数体里）。
 *   一句话：POST 要早（卡本身必须尽快落到服务端，否则那段上传窗口里进程一没整张卡就丢），
 *   而 views 只能靠 PATCH 补 —— `POST /cards` 是 `$setOnInsert`，再 POST 一次是无效操作。
 * ★ 离线模式**故意不转存**：那边 `persist()` 写的是 IndexedDB，dataURL 留在本地库里
 *   反而是能用的 —— 详情页 `<img src>` 直接显示，出片管线的 `prepRefImage` 本来就同时
 *   吃 dataURL 和 http（还会把 dataURL 缩到 1024 长边再上行）。而且离线包压根没有
 *   上传通道，"转存不成就丢图"只会把一个本来能用的功能弄坏。真正危险的组合只有一个：
 *   **远端模式 + dataURL**。
 * ★ 返回 Promise 但**永不 reject**：调用点里有四处是即发即忘的同步调用（收藏市场卡、
 *   从视频提卡、装别人的卡组…），reject 在那里会变成没人接手的 unhandledrejection，
 *   等于换了个形式的静默失败。失败一律走 lostViews/reason 如实回报。
 */
export async function addCards(cards: Card[]): Promise<AddCardsResult> {
  const u = currentUser();
  if (!u || !db) return { added: [], synced: false, lostViews: [] };
  // ★★ 没有 id 的卡**一张都不许往下走**（2026-08-31 补）。这不是防御性编程，是修一次
  //   真事故：作品卡组快照里那张卡的 id 叫 `cardId`，客户端却按 `c.id` 发
  //   （`cardId: undefined`）⇒ 服务端 `String(raw.cardId || raw.id || "")` 得空串、
  //   整批 `continue`、**201 回 added:0** ⇒ 这里不抛错 ⇒ `synced` 为真 ⇒ 按钮翻成
  //   「✓ 已在我的卡组」。而本地这几行 `db.cards.push` 在远端模式下 `persist()`
  //   一个字节都不写盘，下次冷启动 `loadRemoteAssets` 整表覆盖 —— **一张不剩**。
  //   归一已经收在 `videos.toVideoDeck` 一处；这里是最后一道，防的是下一个新入口。
  const nameless = cards.filter((c) => !c.id);
  const list = cards.filter((c) => !!c.id);
  const existing = new Set(db.cards.filter((c) => c.ownerId === u.id).map((c) => c.id));
  const added: Card[] = [];
  const rows: Card[] = [];
  for (const c of list) {
    if (existing.has(c.id)) continue;
    const row = { ...c, ownerId: u.id, createdAt: Date.now() };
    db.cards.push(row);
    added.push(c);
    rows.push(row);
  }
  // 先让卡出现在库里：上传一张 1MB 级的图在手机上要好几秒，这段时间里卡该已经在
  // 卡组/个人页里了，不能吊在屏幕上等网络
  persist();
  if (nameless.length) {
    const count = nameless.length;
    return {
      added,
      synced: false,
      lostViews: [],
      reason: t`有 ${count} 张卡没有有效的卡片编号，存不进你的卡片库（多半是这条作品是老版本发布的）`,
    };
  }
  // 离线模式 synced 记 true：那边 persist() 写的是 IndexedDB，卡是真落地了（见字段注释）
  if (added.length === 0 || !remoteOn()) return { added, synced: true, lostViews: [] };

  // ★★ 先 POST 把卡本身存住，再补图 —— **不是**先转存完再 POST。
  //   转存是串行上传（见 materializeViews 的 ★），一炉 6 卡 × 2 图 = 12 次往返，
  //   弱网下能拖到几分钟；而远端模式的 `persist()` 不写 IndexedDB，这段窗口里卡
  //   **只活在内存**。用户看着卡已经在卡组里了，于是切出去 —— 被系统回收之后回来，
  //   `loadRemoteAssets()` 拿服务端那份整体覆盖，整张卡（不是某张图）无声消失。
  //   先 POST 把这个窗口收回到一次往返。
  // ★ 服务端 `POST /cards` 是 `$setOnInsert`（已存在的字段一个不动），所以 views
  //   **补不进去**，只能走 PATCH（api/branch.updateCardViews 就是为这件事存在的）。
  //   顺序反过来写成"POST 空 views、再 POST 一次带图的"是无效操作。
  try {
    // ★★ **要比对条数**（2026-08-31 补）：服务端对认不出 cardId 的卡是 `continue` 跳过、
    //   然后照常 201 —— 不比对的话"一张都没收下"和"全都收下了"长得一模一样，
    //   而这里返回的 synced 正是上层用来说「✓ 已在我的卡组」的依据（铁律八）。
    const back = await branch.addCards(added); // 服务端按 cardId 幂等，重发不会长出重复卡
    // 幂等：已经在服务端的那些不会再出现在回包里，所以只在**一张都没回来**时才判失败
    if (Array.isArray(back) && back.length === 0 && added.length > 0) {
      const mine = await branch.listCards().catch(() => null);
      const has = mine ? new Set(mine.map((c) => c.cardId)) : null;
      const missing = has ? added.filter((c) => !has.has(c.id)) : added;
      if (missing.length) {
        const count = missing.length;
        return {
          added,
          synced: false,
          lostViews: [],
          reason: t`服务器一张都没收下（${count} 张）——这些卡只在这台设备上，重启后会没`,
        };
      }
    }
  } catch (e) {
    emitApiError("addCards", e);
    // 卡都没存上，转存那几张图没有意义（PATCH 会打在一张不存在的卡上）。
    // 图原样留着 dataURL，在这台设备上照样看得见、也照样能当出图参考。
    return { added, synced: false, lostViews: [], reason: t`这批卡没能同步到服务器` };
  }

  const { lostViews, reason } = await materializeViews(added, rows);
  persist(); // 把换好的永久地址写回内存库并广播

  // 把转存好的地址补上去。
  // ★★ PATCH 失败**必须并进 lostViews**，不能只 emitApiError 就算了 —— 全 app 没有
  //   任何地方监听 emitApiError（铁律八）。图已经转存成永久 URL、但没挂到卡上，
  //   服务端那张卡的 views 仍是 `[]`（POST 是 $setOnInsert，补不进去），
  //   下次冷启动 loadRemoteAssets 一覆盖，用户看着好好的三张参考图就没了 ——
  //   而调用方拿到的是一个"完全成功"的返回值，页面正打算跳走。
  // ★ 逐张 catch：一张卡补失败不该连累别的卡。
  const patchFailed: string[] = [];
  let patchReason: string | undefined;
  await Promise.all(
    added
      .filter((c) => c.views?.length)
      .map((c) =>
        branch.updateCardViews(c.id, c.views).catch((e) => {
          emitApiError("updateCardViews", e);
          const name = c.name;
          patchFailed.push(
            t({
              message: `「${name}」的形象参考图`,
              comment: "列表里的一项（名词短语，不加句号）：这张卡的形象参考图没能挂到服务器那份卡上。调用方用分隔符把几项连成一串，再放进自己的句子里",
            }),
          );
          patchReason ??= e instanceof Error ? e.message : String(e);
        }),
      ),
  );
  return {
    added,
    synced: true,
    lostViews: [...lostViews, ...patchFailed],
    reason: reason ?? patchReason,
  };
}

/**
 * 把这批新卡里的 dataURL 形象参考图转存成永久地址。**远端模式专用**（见 addCards 的 ★）。
 *
 * ★ 失败**只丢这一张图，不丢这张卡**，而且**原样保留那条 dataURL**：它在这台设备上
 *   照样显示得出来、也照样能当出图参考，当场抹掉只会让用户连"我付钱画的图长什么样"
 *   都看不到。要发给服务端的那一份由 `api/branch.httpViews` 自己滤 —— "views 只存 URL"
 *   这条不变量守的是**写出去**的那份。用户下次在详情页加图时，
 *   `data/cardViews.materializedViews` 会把没传上去的这几张一起补传（自愈入口）。
 * ★ 串行传，与 publishAssets.materializeDraft 同一条理由：手机上行窄，几个 MB 级请求
 *   并发只会互相拖慢，还更容易一起超时。
 * ★ 两份都要写回：`added[i]` 是调用方（工坊卡组、预览窗）手里那个对象，`rows[i]` 是
 *   库里那份拷贝 —— 只写一边，另一边就还挂着 dataURL，随后又会被当成"没转存过"。
 */
async function materializeViews(added: Card[], rows: Card[]): Promise<{ lostViews: string[]; reason?: string }> {
  const lostViews: string[] = [];
  let reason: string | undefined;
  // 同一份 dataURL 只传一次：views[0] 通常就是卡面本身（见 ai/real.forgeSlots）
  const done = new Map<string, string>();
  for (let i = 0; i < added.length; i++) {
    const card = added[i];
    const cur = card.views;
    if (!Array.isArray(cur) || cur.length === 0) continue;
    const next: CardView[] = [];
    for (const v of cur) {
      if (!v?.url) continue;
      if (!v.url.startsWith("data:")) {
        next.push(v);
        continue;
      }
      try {
        const url = done.get(v.url) ?? (await toPermanentUrl(v.url, `card-${card.id}-${v.kind}`));
        done.set(v.url, url);
        next.push({ ...v, url });
      } catch (e) {
        next.push(v); // 留着原图，理由见上面的 ★
        const name = card.name;
        const tag = viewTag(card.type, v);
        lostViews.push(
          t({
            message: `「${name}」的${tag}`,
            comment: "列表里的一项（名词短语，不加句号）：没能转存上去的那一张形象参考图，tag 是图位名（面部特写 / 全身立绘…，老卡可能是方案里存下的中文名）。调用方用分隔符把几项连成一串，再放进自己的句子里",
          }),
        );
        reason ??= e instanceof Error ? e.message : String(e);
      }
    }
    card.views = next;
    rows[i].views = next;
  }
  return { lostViews, reason };
}

/** 更新自己的卡（挂 3D 建模指针、补生成蓝图等）。远端同步依赖服务端 upsert，暂本地生效 */
export function updateCard(
  cardId: string,
  patch: Partial<Pick<Card, "modelUrl" | "genPrompt" | "summary" | "tags" | "views">>,
): void {
  const u = currentUser();
  if (!u || !db) return;
  const c = db.cards.find((x) => x.ownerId === u.id && x.id === cardId);
  if (!c) return;
  Object.assign(c, patch);
  persist();
}

/**
 * 改一张卡的形象参考图（本地 + 远端）。**唯一入口**。
 *
 * ★★ 为什么这条必须 async 且必须把远端失败抛出去：`loadRemoteAssets()` 每次登录
 *   都拿服务端那份**整体覆盖** `db.cards`。只写本地的话，用户加的参考图在下一次
 *   冷启动时无声消失 —— 比"加不上"糟得多。所以远端模式下"没同步成功"必须当场
 *   告诉用户（调用方 data/cardViews.ts 把它变成详情页上的红字）。
 * ★ 本地先落盘再打网络：图已经传成永久 URL 了，界面该立刻显示出来；同步失败时
 *   本地这份也别回滚（回滚等于把刚上传的图丢掉），只是如实说"只在这台设备上"。
 */
export async function setCardViews(cardId: string, views: Card["views"]): Promise<void> {
  updateCard(cardId, { views });
  if (!remoteOn()) return;
  await branch.updateCardViews(cardId, views);
}

/**
 * 删除类操作的回执：`null` = 真的删掉了；字符串 = **整句人话**的失败原因（铁律八）。
 * ★ 为什么不是 boolean：删失败的原因不止一种（没登录 / 这次没连上 / 服务端拒了），
 *   而这三种对用户来说是三件不同的事，上层只拿 false 只能瞎猜着写提示。
 */
export type DeleteResult = string | null;

/** 把异常压成一句能摆在确认卡上的短话（太长的原文会把弹层撑破） */
function whyOf(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e ?? "");
  const one = m.replace(/\s+/g, " ").trim();
  return one.length > 40 ? `${one.slice(0, 40)}…` : one || t`原因不明`;
}

/**
 * 改一张卡的**名字 / 简介 / 关键词 / 出片句**（本地 + 远端）。**唯一入口**。
 *
 * ★ 出片句（`idLine`）2026-09-24 才加进来：出片时真正读的就是它（`types.idLineOf`），而简介
 *   一个字都不进提示词（2026-09-18 起）。服务端那条 PATCH 同日才收下这一位（ideahub-server#80）——
 *   在那之前客户端就算发了也是「发了、被 z.object strip、读回来是空的」。
 *
 * ★★ 为什么这条值得单开一个函数、且必须同步远端：此前根本改不了 —— 客户端的
 *   `updateCard` 只写本地（`persist()` 就完了），服务端那条 PATCH **只收 views**。
 *   于是"名字打错一个字"的唯一出路是**删了重铸**，而铸卡是花钱的（顶档一张连带
 *   3D 建模十几万 token）。只写本地也不行：`loadRemoteAssets` 每次登录整表覆盖，
 *   改完换台设备就打回原形（与 setCardViews 那条 ★★ 同一个理由）。
 * ★ 改的是**卡主自己这一份**。已经随作品/卡组发出去的是**快照**（逐字段复制的），
 *   不会跟着改 —— 这一点界面要如实说，别许诺"全网都改"。
 * @returns null = 成功；字符串 = 整句失败原因（铁律八）
 */
export async function updateCardMeta(
  cardId: string,
  patch: {
    name?: string;
    summary?: string;
    tags?: string[];
    idLine?: string;
    /** 按模型适配：文字版形象描述，空串 = 取消卡上「文字版形象描述」那一勾（2026-10-10 之前叫「标准/极速适用」；括号里写读它的那几个模型，随 account.offeredVideoModels 写，见 CardModelFit） */
    textDesc?: string;
    /** 按模型适配：真人档起拍画面，null = 取消「起拍画面」那一勾（2026-10-26 之前叫「真人档适用」） */
    startFrames?: Card["startFrames"] | null;
  },
): Promise<string | null> {
  const u = currentUser();
  if (!u || !db) return t`还没登录，改不了。`;
  const c = db.cards.find((x) => x.ownerId === u.id && x.id === cardId);
  if (!c) return t`这张卡不在你的库里。`;
  if (Object.keys(patch).length === 0) return null; // 什么都没改，不算失败

  // 本地先落：远端要一个往返，输入框不该吊在那儿等
  // ★★ 快照按**这次真给了的那几位**存（2026-09-24 加 idLine 时改的，原来写死三位）：
  //   漏一位的后果是下面 catch 回滚不到它 —— 远端失败了、本地却留着新值，界面显示改成功了，
  //   下次冷启动 loadRemoteAssets 整表覆盖又变回去。那种"改了又变回来"正是这段 catch 要防的。
  const before: Record<string, unknown> = {};
  for (const k of Object.keys(patch)) before[k] = (c as unknown as Record<string, unknown>)[k];
  // 起拍画面给 null = 取消：本地删掉这个键（读侧判有值），不留一个 null
  const { startFrames, ...rest } = patch;
  Object.assign(c, rest);
  if (startFrames === null) delete c.startFrames;
  else if (startFrames !== undefined) c.startFrames = startFrames;
  persist();

  if (!remoteOn()) return null;
  try {
    await branch.updateCardMeta(cardId, patch);
    return null;
  } catch (e) {
    // ★ 回滚本地：留着的话界面显示新名字、服务端还是旧的，下次冷启动又变回去 ——
    //   那种"改了又变回来"比"这次没改成"难查得多（同 videos.updateVideoMeta 的 ★）
    Object.assign(c, before);
    persist();
    emitApiError("updateCardMeta", e);
    const why = whyOf(e);
    return t`没能同步到服务器（${why}）——改动已撤回，联网后再试。`;
  }
}

/**
 * 删一张卡（本地 + 远端）。**唯一入口**，回执见 `DeleteResult`。
 *
 * ★★ 为什么这条必须 async、且远端没删成就**不许动本地**：`loadRemoteAssets()` 每次
 *   登录都拿服务端那份**整体覆盖** `db.cards`（见那处的 `db.cards = cards.map(...)`）。
 *   原来这里是 `void branch.removeCard(...).catch(emitApiError)`，而全 app **没有任何
 *   地方监听 emitApiError** —— 删失败时屏幕上那张卡当场消失、用户以为删掉了，
 *   下次冷启动它**原样长回来**。「删了又长回来」比「这次没删成」难查得多，而且用户
 *   多半会以为是自己没点上，于是再删一次、再回来一次。
 * ★ 配了服务器却这次会话没连上（`API_ON` 真而 `remoteOn()` 假）：**当场拒**。
 *   这时候删本地是删了个寂寞 —— 服务端那份还在，下次登录照样覆盖回来。
 * ★ 顺带修一处顺序：声音样本原来在函数最前面清，而后面还有 `if (!u || !db) return`
 *   的早退 —— 没登录时会留下"卡还在、声音没了"。现在一律等真删成了再清。
 */
export async function removeCard(cardId: string): Promise<DeleteResult> {
  const u = currentUser();
  if (!u || !db) return t`还没登录，删不了。`;
  if (API_ON && !remoteOn()) {
    return t`这次没连上服务器。现在删只会删掉这台设备上的那份，下次登录它还会回来——等联网了再删。`;
  }
  if (remoteOn()) {
    try {
      await branch.removeCard(cardId);
    } catch (e) {
      emitApiError("removeCard", e);
      const why = whyOf(e);
      return t`服务器没能删掉这张卡（${why}）。本地这份先留着——删了它下次登录也会回来。`;
    }
  }
  // 声音样本是本机侧库（data/cardVoice），卡真没了它才成为永远读不到的孤儿；
  // 肖像授权绑定的本机镜像同理（服务端那份随卡文档一起删了）
  removeVoice(cardId);
  void removeAsset(cardId);
  db.cards = db.cards.filter((c) => !(c.ownerId === u.id && c.id === cardId));
  const touchedDecks = db.decks.filter((d) => d.cardIds.includes(cardId));
  for (const d of db.decks) d.cardIds = d.cardIds.filter((id) => id !== cardId);
  persist();
  if (remoteOn()) {
    // 契约没写删卡是否会顺带清理卡组里的引用，这里显式同步一次，幂等且便宜
    // （走同一条防抖队列，和用户正在改的名字合并成一次 PATCH）
    for (const d of touchedDecks) queueDeckPatch(d.id, { cardIds: d.cardIds });
  }
  return null;
}

// ── 卡组 ──────────────────────────────────────────────
export function myDecks(): Deck[] {
  const u = currentUser();
  if (!u || !db) return [];
  return db.decks.filter((d) => d.ownerId === u.id).sort((a, b) => b.createdAt - a.createdAt);
}

export function createDeck(name: string, cardIds: string[] = []): Deck | null {
  const u = currentUser();
  if (!u || !db) return null;
  const localId = uid("deck");
  // ★ 默认名按建组那一刻的界面语言存（与卡组详情页 / 工坊页同一个 msgid）：它会发给服务端，广场上别人看到的也是这一份
  const deck: Deck = { id: localId, ownerId: u.id, name: name.trim() || t`未命名卡组`, cardIds, createdAt: Date.now() };
  db.decks.push(deck);
  persist();
  if (remoteOn()) {
    // 页面拿到的是同步返回的临时 id，POST 还在路上时用户就可能改名/加卡了。
    // 把这个 Promise 登记进 deckCreating，所有后续同步都先 await 它——否则那些请求
    // 会拿 deck_xxx 去打 server，撞 isValidId 400 后静默丢改动。
    const creating = branch
      .createDeck(deck.name, deck.cardIds)
      .then((remote) => {
        if (!remote) return null;
        deckAlias.set(localId, remote._id);
        deck.id = remote._id;
        deck.createdAt = toMs(remote.createdAt);
        persist();
        return remote._id;
      })
      .catch((e) => {
        emitApiError("createDeck", e);
        return null;
      })
      .finally(() => {
        deckCreating.delete(localId);
      });
    deckCreating.set(localId, creating);
  }
  return deck;
}

export function updateDeck(deckId: string, patch: Partial<Pick<Deck, "name" | "intro" | "cardIds" | "coverCardId">>): void {
  const d = findDeck(deckId);
  if (!d) return;
  Object.assign(d, patch);
  persist();
  if (remoteOn()) queueDeckPatch(d.id, patch);
}

/** 卡组封面：指定的封面卡缺省/被移出时回退组内第一张（保证永远有脸可认） */
export function deckCoverOf(d: Deck): Card | null {
  if (!db) return null;
  const owned = db.cards.filter((c) => c.ownerId === d.ownerId);
  const byId = new Map(owned.map((c) => [c.id, c]));
  const coverId = d.coverCardId && d.cardIds.includes(d.coverCardId) ? d.coverCardId : d.cardIds[0];
  return (coverId && byId.get(coverId)) || null;
}

/** 删卡组（**不删里面的卡**）。远端没删成就不动本地，理由同 `removeCard` 的 ★★ */
export async function deleteDeck(deckId: string): Promise<DeleteResult> {
  if (!db) return t`还没登录，删不了。`;
  const d = findDeck(deckId);
  if (!d) return null; // 已经不在了：用户要的结果已经成立，不算失败
  if (API_ON && !remoteOn()) {
    return t`这次没连上服务器。现在删只会删掉这台设备上的那份，下次登录它还会回来——等联网了再删。`;
  }
  if (remoteOn()) {
    const localId = d.id;
    cancelDeckPatch(localId); // 都要删了，别再把排队中的改名发出去
    try {
      const id = await resolveDeckId(localId);
      // ★ 解析不出远端 id = 这个组还没在服务端落过库（POST 失败/还在路上）。
      //   本地删掉就是干净的，不是失败。
      if (id) await branch.deleteDeck(id);
    } catch (e) {
      emitApiError("deleteDeck", e);
      const why = whyOf(e);
      return t`服务器没能删掉这个卡组（${why}）。本地这份先留着——删了它下次登录也会回来。`;
    }
  }
  db.decks = db.decks.filter((x) => x !== d);
  persist();
  return null;
}

// ── 卡组分享 ──────────────────────────────────────────

/**
 * 把卡组分享到创意工坊 / 取消分享。
 * 仅远端模式可用：分享的本质是让别人能看到，离线库没有「别人」。
 * 服务端在发布时会把卡片内容快照进卡组，所以之后就算发布者删了卡，
 * 已分享的这套也不会变成空壳。
 */
export async function shareDeck(deckId: string, on: boolean): Promise<void> {
  const d = findDeck(deckId);
  if (!d) throw new Error(t`卡组不存在`);
  if (!remoteOn()) throw new Error(t`分享需要先连接服务器并登录`);
  if (on && d.cardIds.length === 0) throw new Error(t`空卡组不能分享`);

  const id = await resolveDeckId(d.id);
  if (!id) throw new Error(t`卡组还没同步到服务器，请稍后再试`);

  // ★ 把简介一起带上：广场那行显示的就是它。以前这里是 publishDeck(id)（不带简介），
  //   而 PATCH 那条路又从来没发过 description —— 两条路都不发，于是"写了简介、
  //   分享出去还是空的"。带 undefined 表示"这次不改"，服务端保留原值。
  const intro = d.intro?.trim();
  const remote = on ? await branch.publishDeck(id, intro || undefined) : await branch.unpublishDeck(id);
  d.published = remote?.published ?? on;
  d.installs = remote?.installs ?? d.installs;
  persist();
}

/**
 * 把一张卡分享到创意工坊 / 取消分享。仅远端模式可用（离线库没有「别人」）。
 *
 * ★ 服务端会**拒绝**挂着第三方版权模型的卡（400），并把 `idb:` 这类设备本地指针
 *   从别人拿到的那份里剥掉。调用方（CardDetailPage）在按钮旁边先把这件事说清楚，
 *   见 types.ts 的 publishableModelUrl。
 */
export async function shareCard(cardId: string, on: boolean, note?: string): Promise<void> {
  const u = currentUser();
  if (!u || !db) throw new Error(t`请先登录`);
  if (!remoteOn()) throw new Error(t`分享需要先连接服务器并登录`);
  const c = db.cards.find((x) => x.ownerId === u.id && x.id === cardId);
  if (!c) throw new Error(t`这张卡不在你的库里`);

  // ★ 推荐语随分享一起发（口径与 shareDeck 的 intro 逐字相同）：
  //   `undefined` = 这次不改，服务端保留原值；空串会把原来那句清掉，所以只在
  //   用户真的写了东西时才发。链路的另外三段（api.publishCard 的 description、
  //   服务端存并发回、toLocalCard 解析成 shareNote）2026-08 就通了，**只差这一发**
  //   —— 于是"卡片分享推荐语"这个功能在库里、在协议里都存在，界面上却写不进也看不到。
  const trimmed = note?.trim().slice(0, SHARE_NOTE_MAX);
  const remote = on ? await branch.publishCard(cardId, trimmed || undefined) : await branch.unpublishCard(cardId);
  c.published = remote?.published ?? on;
  if (on && trimmed) c.shareNote = trimmed;
  persist();
}

/**
 * 逛卡片广场：别人分享出来的卡。**这是"从市场添加"的唯一来源**。
 * ★ 离线返回空数组：广场在服务器上，离线库里没有「别人」。调用方据此画整句空态
 *   （原来这句注释写的是"离线走本地种子市场"，那条 2026-08-24 就随卡片系统 V2 下架了 ——
 *   注释比代码活得久，读的人会以为离线还有卡可装）。
 * ★★ 失败**不吞**，抛给调用方：以前这里 catch 掉、emitApiError、返回 []，
 *   而全 app 没有任何地方监听 emitApiError（铁律八）—— 工坊页看到空数组就
 *   整块不渲染，用户面对的是"社区分享的卡怎么没了"，没有任何线索也没得重试。
 */
/** 广场一次拉多少。★ 服务端两个广场端点都是 `Math.min(50, Number(limit)||20)`，
 *  这里取满：广场是那一格**唯一**的来源（本地种子市场 2026-08-24 就下架了），
 *  客户端沿用默认的 20 等于白白少一半，而且没有翻页可以补。 */
const PLAZA_LIMIT = 50;

export async function browseSharedCards(q = ""): Promise<branch.ApiSharedCard[]> {
  if (!remoteOn()) return [];
  return branch.listSharedCards(q, PLAZA_LIMIT);
}

/**
 * 广场上的一条 → 本地 Card。**唯一一处**（工坊页网格与 3D 桌面市场共用）。
 *
 * ★ `published: true` 是**这一跳才知道的事实**，不是猜：广场列出来的每一张按定义都是
 *   已分享的，而服务端的 shared payload 不发这个字段。带上它，`acquireCard` 才知道该走
 *   install 那条路（走错就是按快照落库：拿不到权威版本、也不计装机数）。
 * ★ 字段映射本身仍然只有 `toLocalCard` 一份（那份的 ★★ 记着"抄第二遍会漏 views"）。
 */
/**
 * 远端资产（卡片/卡组/关注）**问过服务端了没有**。
 *
 * ★★ 这一位是为了拆开"没有"和"还不知道"（CLAUDE.md 那条坑的同型，只是这次混的是
 *   资产不是身份）：`adoptUser` 认领成功那一刻 `authState()` 就是 `"in"` 了，而
 *   `loadRemoteAssets()` 是在它**之后**才 await 的 —— 中间这段窗口里 `db.cards` 是 `[]`。
 *   契约自己写着「一次性返回全部卡面会撑出几十 MB 的响应体」，所以这段窗口不短。
 *   期间任何 `/card/<我自己的卡>` 都会渲染成"这张卡不在你的收藏里" —— 对着**用户自己的卡**
 *   说的，过一秒又自己变回来。
 * ★ 失败也置真：那是"问过了、没问到"，不是"还在问"。界面据此可以说人话，
 *   而不是永远转圈（铁律八：pending 必须有边界）。
 */
let assetsHydrated = false;

export function cardsReady(): boolean {
  return !remoteOn() || assetsHydrated;
}

/**
 * 这一趟**没问到**卡片/卡组的原因（空串 = 问到了）。
 *
 * ★ 与 `cardsReady()` 是两个问题：那个答"装载完了吗"，这个答"装载的结果是不是真的"。
 *   空状态文案要靠它分「没问到」与「问过是空的」—— 把前者说成后者，用户读到的是
 *   「我付钱铸的卡全没了」（同 ProfilePage 的 worksKnown 那条）。
 */
export function cardsLoadIssue(): string {
  return cardsIssue;
}
let cardsIssue = "";

/** 按 id 回源的缓存：同一张卡别反复打接口（详情页会重渲染很多次） */
const sharedCardCache = new Map<string, Card | null>();

/**
 * 按 id 去广场上取一张卡（详情页深链的回源）。
 *
 * ★ `null` = 服务端说没有（未分享 / 已撤下 / 不存在）—— 调用方据此才敢说"这张卡不在广场上"。
 *   抛出 = 这次没问成（网络/服务端挂了），那是另一回事，不能说成"不存在"。
 * ★ 映射走 `sharedToCard`（带 `published: true`）而不是 `toLocalCard`：
 *   少了那一位，「添加到我的卡片」会走错分支——按快照落库而不是 install。
 */
export async function fetchSharedCard(cardId: string): Promise<Card | null> {
  if (!remoteOn()) return null;
  if (sharedCardCache.has(cardId)) return sharedCardCache.get(cardId) ?? null;
  try {
    const remote = await branch.getSharedCard(cardId);
    const card = remote ? sharedToCard(remote) : null;
    sharedCardCache.set(cardId, card);
    return card;
  } catch (e) {
    // 404 = 真的不在广场上，缓存下来（别每次重渲染都再打一次）
    if (e instanceof ApiError && e.status === 404) {
      sharedCardCache.set(cardId, null);
      return null;
    }
    throw e; // 其它错误交给调用方说"这次没取到"，不许说成"不存在"
  }
}

export function sharedToCard(c: branch.ApiSharedCard): Card {
  return { ...toLocalCard(c), published: true };
}

/**
 * 3D 桌面市场的取数。
 *
 * ★★ 这张桌子此前**恒空**：它读的是 `ai.searchMarket`，而那个 2026-08-24 起就硬写成了
 *   `async () => []`（离线种子市场随卡片系统 V2 下架）。分享出去的卡落在**服务端广场**，
 *   桌面根本不去取 —— 而铸卡师还在演「（抽出一叠卡摊在桌上）社区里最近热的」，
 *   StudioPage 的空态更写着「分享后这里就会有」。演出、文案、事实三样对不上。
 *   ⇒ 直接接到广场上（与工坊页那一格同一个来源、同一份映射）。
 * ★ 离线返回空数组：广场在服务器上，离线库里没有「别人」。调用方据此画空态。
 */
export async function plazaCards(q = ""): Promise<Card[]> {
  const list = await browseSharedCards(q).catch((e) => {
    emitApiError("plazaCards", e);
    return [] as branch.ApiSharedCard[];
  });
  return list.map(sharedToCard);
}

/** 把别人分享的一张卡装进我的库（服务端按 { owner, cardId } 幂等） */
export async function installSharedCard(cardId: string): Promise<Card | null> {
  const u = currentUser();
  if (!u || !db) throw new Error(t`请先登录`);
  if (!remoteOn()) throw new Error(t`需要先连接服务器并登录`);

  const remote = await branch.installCard(cardId);
  if (!remote) return null;
  const local = toLocalCard(remote);
  if (!db.cards.some((c) => c.ownerId === u.id && c.id === local.id)) {
    db.cards.push({ ...local, ownerId: u.id, createdAt: toMs(remote.createdAt) });
  }
  persist();
  return local;
}

/**
 * 「把这张卡装进我的库」—— **唯一实现**，判"该走哪条路"也只在这里。
 *
 * ★★ 为什么必须收口：装一张卡有**两条完全不同的路**，而它们的失败方式也不同：
 *   ① 广场卡（服务端有权威那份）走 `installSharedCard` —— 服务端按 {owner,cardId} 幂等，
 *      装到的是**权威版本**（参考图、剥过 idb: 指针的建模都跟着走），还会计装机数；
 *   ② 作品卡组/模板带来的**快照卡**没有 published，`installCard` 必然 404，
 *      只能按快照落库（`addCards`）。
 *   收口之前这两条各自长在工坊页的两颗按钮上；再给详情页加第三颗，装法就三方分叉了
 *   （铁律六）。查法：`rg "installSharedCard|addCards\(\[|saveCardsToAccount"` ——
 *   ⚠ **别漏掉最后那个别名**：studioStore 是 `import { addCards as saveCardsToAccount }`，
 *   桌面市场的「加入我的卡组」就这么绕过了本函数一路没被发现（2026-08-31 修）。
 *   下次再有人给 addCards 起别名，这条查法还会失效 —— 先 `rg "addCards as"` 一遍。
 * ★ 已经在库里 = 成功（幂等）：用户要的结果已经成立，报"已存在"是自找麻烦。
 * ★ 回执是整句人话，不是 boolean —— 失败原因有好几种，上层只拿 false 只能瞎猜（铁律八）。
 */
export type AcquireResult = { ok: true } | { ok: false; why: string };

export async function acquireCard(card: Card): Promise<AcquireResult> {
  // ★ 判"没登录"只认 authState()（CLAUDE.md 那条坑）：`!currentUser()` 在冷启动水合期
  //   对**登录着的**用户也是真，那会儿点添加会被告知"还没登录"。
  const st = authState();
  if (st === "pending") return { ok: false, why: t`正在确认登录状态，稍等一下再点。` };
  const u = currentUser();
  if (!u || !db) return { ok: false, why: t`还没登录，装不了。` };
  if (db.cards.some((c) => c.ownerId === u.id && c.id === card.id)) return { ok: true };

  // ① 广场那份：published 由广场那一跳显式标上（服务端的 shared payload 不发这个字段，
  //    但广场列出来的每一张按定义都是已分享的）
  if (card.published === true) {
    if (!remoteOn()) return { ok: false, why: t`这次没连上服务器，装不了广场上的卡——联网后再试。` };
    try {
      const got = await installSharedCard(card.id);
      return got ? { ok: true } : { ok: false, why: t`服务器没有返回这张卡（可能作者刚把它撤下了）。` };
    } catch (e) {
      return { ok: false, why: e instanceof Error ? e.message : t`装不上，原因不明。` };
    }
  }

  // ② 快照卡（作品卡组/模板带来的）：服务端不认这个 cardId，只能按快照落库
  // ★ 配了服务器却这次没连上：**先说清楚**再落。远端模式下 persist() 不写 IndexedDB，
  //   卡只活在内存，下次冷启动 loadRemoteAssets 拿服务端那份整表覆盖 —— 静默消失。
  //   这里不拦着不让装（本次会话里它确实能用），但那句话必须说出去。
  const r = await addCards([card]);
  if (r.added.length === 0) return { ok: false, why: t`没能存进你的卡片库：登录态可能已经失效。` };
  if (!r.synced) {
    const reason = r.reason || t`没能同步到服务器`;
    return { ok: false, why: t`${reason}——卡在这台设备上有，但换台设备或重启后可能就没了。` };
  }
  // ⚠ **这里刻意不报 `r.lostViews`**（2026-08-30 复核逐段核过的反向结论，别再"补"上）：
  //   lostViews 只在"POST 那一发发的是空 views、只能靠后续 PATCH 补"时才代表真丢了图，
  //   而那种卡是**本机现铸、views 还是 dataURL** 的（VideoCardAnnotator / CustomCardPage /
  //   studioStore 那三处报它是对的）。走到这一条的卡恰恰相反：快照卡的 views 一律是
  //   服务端 `shareableViews` 过滤出来的 http(s) 地址，`api/branch` 建卡那一发就带上去了，
  //   服务端 `$setOnInsert` 一并落库 ⇒ 后面那发 PATCH 是冗余补写，失败什么也带不走。
  //   在这里报出来是**多报**：告诉用户去补一张其实好好挂着的图。
  return { ok: true };
}

/**
 * 逛广场：别人分享出来的卡组。
 *
 * ★ 离线模式返回**主题种子卡组**而不是空数组：卡片那一侧本来就是本地种子
 *   （mock/ai 的 MARKET_DEFS，注释直说是"模拟社区最热卡片"），卡组这一侧却恒空，
 *   于是工坊的「卡组」来源在没有服务器时永远是一片空白，连功能都没法试。
 *   两侧用同一套种子才自洽。
 */
export async function browseSharedDecks(q = ""): Promise<branch.ApiSharedDeck[]> {
  if (!remoteOn()) return seedSharedDecks(q);
  // 失败抛给调用方，理由同 browseSharedCards：吞掉就是一块凭空消失的区域
  return branch.listSharedDecks(q, PLAZA_LIMIT);
}

function seedSharedDecks(q: string): branch.ApiSharedDeck[] {
  // 卡片系统 V2（2026-08-24）：离线种子市场随旧卡一并下架（理由见 ai/index.searchMarket）。
  // 函数留壳不删：browseSharedDecks 的离线分支仍指着它，形状不变、内容为空。
  void q;
  return [];
}

/**
 * 把别人分享的卡组装进我的库：卡片按快照 upsert 进我的卡库，再建一个我自己的卡组。
 * 服务端按 {owner, sourceDeck} 幂等，重复装不会长出第二套。
 */
export async function installSharedDeck(sharedId: string): Promise<Deck | null> {
  const u0 = currentUser();
  if (!remoteOn()) {
    // 离线：装的是上面那套主题种子卡组，卡片直接进本地卡库（按 sourceDeck 去重）
    if (!u0 || !db) throw new Error(t`请先登录`);
    const def = MARKET_DECKS.find((d) => d.id === sharedId);
    if (!def) throw new Error(t`卡组不存在`);
    const exist = db.decks.find((d) => d.ownerId === u0.id && d.sourceDeck === sharedId);
    if (exist) return exist;
    const cards = marketCardsByName(def.cards);
    const have = new Set(db.cards.filter((c) => c.ownerId === u0.id).map((c) => c.id));
    for (const c of cards) {
      if (!have.has(c.id)) db.cards.push({ ...c, ownerId: u0.id, createdAt: Date.now() });
    }
    const deck: Deck = {
      id: uid("deck"),
      ownerId: u0.id,
      name: def.name,
      intro: def.intro,
      cardIds: cards.map((c) => c.id),
      coverCardId: cards[0]?.id,
      createdAt: Date.now(),
      sourceDeck: sharedId,
    };
    db.decks.push(deck);
    persist();
    return deck;
  }
  const u = u0;
  if (!u || !db) throw new Error(t`请先登录`);

  const { deck, cards } = await branch.installDeck(sharedId);
  if (!deck) return null;

  // 卡片先落地（卡组要引用它们）
  const existing = new Set(db.cards.filter((c) => c.ownerId === u.id).map((c) => c.id));
  for (const c of cards) {
    if (existing.has(c.cardId)) continue;
    db.cards.push({ ...toLocalCard(c), ownerId: u.id, createdAt: toMs(c.createdAt) });
  }

  const local: Deck = {
    id: deck._id,
    ownerId: u.id,
    name: deck.name,
    intro: deck.description || undefined,
    cardIds: Array.isArray(deck.cardIds) ? deck.cardIds : [],
    coverCardId: deck.coverCardId || undefined,
    createdAt: toMs(deck.createdAt),
    sourceDeck: deck.sourceDeck,
  };
  if (!db.decks.some((d) => d.id === local.id)) db.decks.push(local);
  persist();
  return local;
}

// ── 远端模式实现 ──────────────────────────────────────
// 卡组的本地临时 id → 服务端 _id。createDeck 是同步返回的（WorkshopPage 立刻用返回的
// deck.id 去改名/加卡），所以建组请求回来之前必须有一份别名表兜着。
const deckAlias = new Map<string, string>();
/** 建组请求在途：localId → Promise<服务端 _id | null> */
const deckCreating = new Map<string, Promise<string | null>>();

function realDeckId(id: string): string {
  return deckAlias.get(id) ?? id;
}

/**
 * 这个卡组到底存进服务端了没有 —— 建组是"同步返回临时 id、POST 还在路上"，
 * 想知道结果只能等那个回包。
 *
 * ★ 给发布页用：它建完组就跳走，而 `createDeck` 的远端失败是 `emitApiError` 静默的
 *   （没有任何地方监听）⇒ 用户看着「本片卡组」已经在工坊里了，下次冷启动
 *   `loadRemoteAssets` 一覆盖就没了，而那些卡里可能有花了十几万 token 的派生角色。
 * ★ 离线模式恒真：那边 persist() 写的是 IndexedDB，组是真落地了（口径同 addCards）。
 */
export async function deckSynced(localId: string): Promise<boolean> {
  if (!remoteOn()) return true;
  return (await resolveDeckId(localId)) !== null;
}

/** 等建组回包后拿服务端 id；建组失败（或压根不是远端建的）返回 null，调用方跳过同步 */
async function resolveDeckId(localId: string): Promise<string | null> {
  const pending = deckCreating.get(localId);
  if (pending) await pending;
  const real = deckAlias.get(localId) ?? localId;
  return real.startsWith("deck_") ? null : real;
}

// 卡组改名是 onChange 直连的（每敲一个字符一次 updateDeck）。不合并的话，
// 一个五字的名字就是五次 PATCH，还会因为响应乱序把旧名字回写。
// 按 deck 合并 patch，静默 400ms 后发一次；同一个 deck 的请求串成一条链保证顺序。
const DECK_PATCH_DEBOUNCE_MS = 400;
type DeckPatch = Partial<Pick<Deck, "name" | "intro" | "cardIds" | "coverCardId">>;
const deckPatchQueue = new Map<string, { timer: ReturnType<typeof setTimeout>; patch: DeckPatch }>();
const deckPatchChain = new Map<string, Promise<void>>();

function queueDeckPatch(localId: string, patch: DeckPatch): void {
  const q = deckPatchQueue.get(localId);
  if (q) clearTimeout(q.timer);
  const merged: DeckPatch = { ...(q?.patch ?? {}), ...patch };
  const timer = setTimeout(() => {
    deckPatchQueue.delete(localId);
    const prev = deckPatchChain.get(localId) ?? Promise.resolve();
    deckPatchChain.set(
      localId,
      prev.then(() => flushDeckPatch(localId, merged)).catch(() => {})
    );
  }, DECK_PATCH_DEBOUNCE_MS);
  deckPatchQueue.set(localId, { timer, patch: merged });
}

function cancelDeckPatch(localId: string): void {
  const q = deckPatchQueue.get(localId);
  if (q) clearTimeout(q.timer);
  deckPatchQueue.delete(localId);
}

async function flushDeckPatch(localId: string, patch: DeckPatch): Promise<void> {
  const id = await resolveDeckId(localId);
  if (!id) return;
  const body: { name?: string; cardIds?: string[]; coverCardId?: string; description?: string } = {};
  // 用户清空输入框时本地是空串（编辑中不跳字），但 server 的 deckName 是 min(1)，
  // 直接发空串会 400。这里补上和建组一致的默认名。
  if (typeof patch.name === "string") body.name = patch.name.trim() || t`未命名卡组`;
  if (patch.cardIds) body.cardIds = patch.cardIds;
  if (patch.coverCardId) body.coverCardId = patch.coverCardId;
  // ★ 卡组简介本地叫 intro、服务端叫 description，是同一个东西。
  //   这里以前压根没发 —— 于是用户在卡组详情页写的简介永远到不了服务端，
  //   广场那行简介恒为空，而且一点错都不报（铁律八的典型形态）。
  //   允许发空串：那是用户真的把简介删了。
  if (typeof patch.intro === "string") body.description = patch.intro.trim().slice(0, SHARE_NOTE_MAX);
  if (Object.keys(body).length === 0) return;
  await branch.updateDeck(id, body).catch((e) => emitApiError("updateDeck", e));
}

function findDeck(id: string): Deck | null {
  const real = realDeckId(id);
  return db?.decks.find((d) => d.id === real || d.id === id) ?? null;
}

function toMs(v: string | number | undefined): number {
  if (typeof v === "number") return v;
  // ⚠ 这个 t 是局部时间戳，遮住了顶上 import 的 Lingui `t` 宏。这个函数里不出文案所以没改名；要在这里加文案先把它改名
  const t = v ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? Date.now() : t;
}

/**
 * 服务端卡片 → 本地 Card。**只有这一处映射**（拉列表 / 装卡组 / 装单卡 / 广场渲染四条路共用）：
 * 抄第二遍必然漏字段，而漏字段在这里的表现是"卡还在，但 3D 建模和生成蓝图没了"——
 * 不报错，只是内容凭空少了一块。
 *
 * ★★ 上面这句不是假设，是**已经发生过一次**（2026-08-30 修）：工坊页曾经另写了一份
 *   `toLocalShape`，理由是"只为渲染卡面、不落库"。它漏了 `views` —— 于是逛广场的人
 *   点进任何一张别人的卡，「🖼 形象参考」**整块不见**（详情页判的是 `card.views` 有没有，
 *   而那份映射从不写它）。服务端明明特意把 views 发到了广场那一跳，注释就写在
 *   `toSharedCardPayload` 里：「广场里就要能看到这张卡挂了几张参考图，否则装回来才发现
 *   是两张卡」。装回来之后图又全回来了 —— 用户能观察到的只是"装之前没有、装之后突然多出三张"。
 *   ⇒ 别再以"不落库"为由抄第二份：渲染同样要用全字段。
 */
export function toLocalCard(c: branch.ApiCard): Card {
  return {
    id: c.cardId,
    type: c.type,
    name: c.name,
    summary: c.summary,
    cover: c.cover,
    hot: c.hot,
    tags: c.tags,
    modelUrl: c.modelUrl || undefined,
    genPrompt: c.genPrompt || undefined,
    idLine: c.idLine || undefined,
    // 按模型适配的两份专用内容（缺省 = 没勾；一张都没有的起拍画面也当没勾）
    textDesc: c.textDesc || undefined,
    startFrames: c.startFrames && (c.startFrames.portrait || c.startFrames.landscape) ? c.startFrames : undefined,
    // 真人声明：false/缺省都归一成 undefined —— 读侧判否定，两者本就同义（非真人），
    // 落一个显式 false 只会让人误以为"声明过不是"是个存在的状态
    realPerson: c.realPerson || undefined,
    // ★ 原样收下，不替 undefined 补 []（新服务端对老卡回的就是 []，两者到了
    //   viewsOf() 里是**同一个意思**：没有挂过图 → 拿卡面当全身参考兜底）。
    //   曾经这里的注释声称"[] = 明确地没有参考图，与 undefined 是两回事" —— 那是
    //   **实现里并不存在**的区分（viewsOf 只判有没有内容）。注释与代码不符比没有注释
    //   更危险：下一个人照着它把 viewsOf 改成严判，全部远端卡片会一夜之间失去卡面兜底。
    //   产品上也该是现在这样：删掉附加参考图 ≠ 让这张卡失去自己的长相。
    views: Array.isArray(c.views) ? c.views : undefined,
    published: c.published,
    shareNote: c.description || undefined,
    // ★ 只留"是不是转发件"这一位，不留原主 id（客户端拿它没用，留着只会诱使人去显示它）。
    //   判**有值**：老数据没有 sourceOwner = 原创（判否定会把存量卡全判成转发件）。
    ...(c.sourceOwner ? { fromOthers: true } : {}),
  };
}

function toLocalUser(u: authApi.ApiUser): User {
  return {
    id: u._id,
    account: u.username || u.email || u._id,
    uid: typeof u.uid === "number" ? u.uid : undefined,
    // i18n-ignore-next-line: 身份兜底名：进 user.name，发布时当 author 存下来、isMyAuthor 按名字比较（与 videos.ME 同值，翻了就认不出自己的作品）
    name: u.displayName || u.username || "我",
    avatar: u.avatarUrl || AVATARS[0],
    bio: u.bio ?? "",
    // IP 属地（2026-10-30）：/me 给的粒度原样带；老服务端 / null 就没有这一格
    ...(u.ipRegion && u.ipRegion.country ? { ipRegion: { country: u.ipRegion.country, region: u.ipRegion.region || "" } } : {}),
    following: [],
    // ★ 这一行以前是漏的：服务端明明返回了 role，映射时被整个丢掉，于是 App 侧
    // ★ 缺省保持 undefined（不补 "user"）—— isAdmin()
    //   判的是"等于 admin"，补一个假值只会让"不知道"和"确实是普通用户"混成一谈。
    role: u.role,
    // 游客（阶段 2）：服务端说了才算。缺省 = 正式账号，老服务端的用户不会被误判成游客
    ...(u.guest === true ? { guest: true } : {}),
    createdAt: Date.now(),
  };
}

/**
 * 补一条 /api/me/profile 再落地。
 *
 * ★★ 这是在修一个真 bug（2026-08-11 用户报）：退出重登之后，首页右侧那个头像退回
 *   按名字哈希出来的**字母底**，非得重启 App 才恢复。
 *   原因在服务端的 `serializeAuthUser`：登录/注册/验证码/第三方四条路回的都是
 *   `{_id, username, email, role, avatarUrl, hasPassword}` —— **没有 displayName**。
 *   于是 `toLocalUser` 把 name 取成了 username，而作品列表里的 `author` 是服务端
 *   populate 出来的 displayName，两者对不上 → `isMyAuthor` 判否 → 首页那个
 *   `src={mine ? user?.avatar : undefined}` 传了 undefined → 退回字母底，
 *   顺带作者链接也指向 `/u/username` 那个不存在的人。
 *   重启之所以"好了"：冷启动走的是 adoptFromToken，那条路**补了 profile**。
 *
 * ★ 所以补 profile 不能只写在冷启动那一条路上 —— 四条登录路必须共用同一个收尾
 *   （铁律六：一件事只有一处实现）。
 * ★ profile 拿不到（断网/服务端老版本）就用登录回包那份，不阻断登录：
 *   昵称退回 username 是**可见的降级**，登不进去才是故障。
 */
async function hydrateProfile(remote: authApi.ApiUser): Promise<authApi.ApiUser> {
  const profile = await authApi.fetchProfile();
  if (!profile) return remote;
  const merged = { ...remote, ...profile };
  // ★★ role 以**带得出值的那一份**为准，不能被后展开的 profile 抹掉。
  //   /api/me/profile 与登录回包用的是**两套**序列化函数（api/auth.ts 顶部记着这件事），
  //   前者不保证带 role；一旦它回了个 role: null，展开合并就会把登录回包里的真值
  //   覆盖成空 —— 表现是"登录进来能看到管理入口，刷新一下就没了"，而且一点错都不报。
  if (!merged.role && remote.role) merged.role = remote.role;
  return merged;
}

/** 把服务端用户装进内存库并置为当前登录用户 */
function adoptUser(remote: authApi.ApiUser): User {
  // 协议同意对账：四条登录路 + 冷启动都汇到这里，是唯一该做这件事的地方
  // （服务端有当前版本→落本机；本机有而服务端旧→补传。见 agreements 里那段 ★）
  // ★ 带上是谁：同意按人记（见 agreements 那段 ★★）
  reconcileTermsWithServer(remote.termsAcceptedVersion, remote._id);
  const user = toLocalUser(remote);
  db = { users: [user], currentId: user.id, cards: [], decks: [] };
  // ★ 认领成功 = "还不知道"结束。所有产生登录用户的路（冷启动认领、四条登录路、
  //   自愈重试）都经过这里，所以标志在这一处关掉就够（铁律六）。
  sessionResolving = false;
  // 钱包镜像跟着登录态走：换了人就必须重取，否则新登录的账号会先看到上一个人的余额。
  // 不 await —— 余额是个数字，晚半秒显示出来没关系，但不能拖慢登录跳转。
  remoteWallet = null;
  planIdConfirmed = false; // 换了人，上一个人的套餐更不能拿来判门禁
  walletNudgedAt = Date.now(); // 这一拍已经在拉了，别让 payingNow 的补拉马上再发一发
  void refreshRemoteWallet();
  return user;
}

/** AUTH_EXPIRED 监听挂过没有。★ 开机闸「重试」会让 readyRemote 再跑一遍（装载半截失败时 db 被撤回 null），别挂两份 */
let authExpiredHooked = false;

async function readyRemote(): Promise<boolean> {
  // 先探活：服务器没起就整体回退本地库，别把空库当成"你还没登录"展示给用户
  if (!(await serverAlive())) return false;
  remoteLive = true;
  // ★ 手里有 token 就先进入"还不知道"：下面这一行把 db 赋上之后，`!db` 那道
  //   pending 判据就失效了，而人还要等 fetchMe 回来才认领得上（见 authState）。
  if (getToken()) setResolving(true);
  db = { ...EMPTY, users: [], cards: [], decks: [] };
  // token 失效（任何请求 401）时把内存里的登录态一起清掉，
  // 否则页面还以为登录着、每次操作都再撞一次 401。
  if (typeof window !== "undefined" && !authExpiredHooked) {
    authExpiredHooked = true;
    window.addEventListener(AUTH_EXPIRED_EVENT, () => {
      if (!db) return;
      db.currentId = null;
      db.users = [];
      db.cards = [];
      db.decks = [];
      deckAlias.clear();
      // 掉线也要把钱包镜像清掉：留着的话下一个人登进来会先看到上一个人的余额
      remoteWallet = null;
      // token 已被 client.ts 清掉，这是**确定**的未登录，不是"还不知道"——
      // 挂着 pending 的话，创作入口会永远停在"正在确认登录状态…"上（铁律八）
      sessionResolving = false;
      emit();
    });
  }
  if (!getToken()) {
    setResolving(false); // 确定没登录：可以放心把人送去登录页
    emit();
    return true; // 未登录：可以匿名浏览（列表/详情是 optionalAuth）
  }
  const ok = await adoptFromToken();
  if (!ok) {
    // 没认出用户但 token 还留着（见 adoptFromToken）：挂上自愈钩子，
    // 网络回来或 App 回到前台时再试一次，别逼用户重开 App。
    // ★ 这段窗口里 authState() 仍是 pending —— 人是登录着的，只是还没认领上。
    armOnlineRetry();
    return true;
  }
  await loadRemoteAssets();
  emit();
  return true;
}

/**
 * 用手里的 token 把当前用户装载进来。成功 true，失败 false。
 *
 * ★★ 失败时**绝不动 token**。这里原来写的是 `setToken(null) // token 过期/损坏`，
 *   而那一行对唯一该生效的场景是**冗余**的、对其余场景是**破坏性**的：
 *     · 真的过期（401）—— api/client.ts 的 request() 早就清过 token 并广播了
 *       AUTH_EXPIRED，根本轮不到这里；
 *     · 断网 / 超时 / 服务端 5xx —— 抛的是 status 0 的 NETWORK/TIMEOUT，
 *       却被当成"token 坏了"，**把用户的登录态销毁掉**。
 *   实测（2026-08-10 真机）：手机 WiFi 掉了一下，重开 App 就变成未登录，
 *   而 localStorage 里那个 token 其实一直有效——用户得重新输账号密码。
 *   一次网络抖动 = 强制登出，这是"静默且全局"的破坏（铁律八）。
 *
 * ★ 认不出用户时不要伪造登录态：宁可这一次会话显示未登录（token 还在，下次能恢复），
 *   也不能让页面以为登录着，然后每个写操作都撞一次 401。
 */
async function adoptFromToken(): Promise<boolean> {
  try {
    const me = await authApi.fetchMe();
    // /api/auth/me 不带 displayName/bio/头像，补一条 profile 再落地，
    // 否则重载后昵称会从「刘天彬」退回 username
    adoptUser(await hydrateProfile(me));
    return true;
  } catch (e) {
    // ★★ 被封禁（403 BANNED）是唯一一种**必须开口说话**的失败。
    //   其它失败（断网/超时/5xx）静默降级是对的 —— 下次自愈重试就好；
    //   但封禁不会自愈：不处理的话，被封的用户冷启动 App 只会看到"变成了未登录"，
    //   armOnlineRetry 还会拿着这个 token 每隔几十秒再撞一次 403，表现与断网无法区分，
    //   而服务端明明在回包里带了原因（jwt/auth 两道都带）——该给的解释存在，
    //   只是没有任何 UI 承接（铁律八）。这里把 token 清掉（它已经废了，留着只会
    //   反复撞 403）、把原因存下来，登录页开屏时如实显示（consumeAuthNotice）。
    if (e instanceof ApiError && e.code === "BANNED") {
      setToken(null);
      try {
        localStorage.setItem(AUTH_NOTICE_KEY, e.message);
      } catch {
        /* 隐私模式存不进就算了，登录时服务端还会再说一遍 */
      }
    }
    emitApiError("readyAccount", e);
    emit();
    return false;
  }
}

const AUTH_NOTICE_KEY = "auth:notice";

/**
 * 取出并清掉"登录态被服务端终止"的原因（目前只有封禁写它）。
 * ★ 读一次就清：这是一条一次性的解释，不是常驻横幅 —— 用户看过之后再一直挂着，
 *   会盖住登录页真正的当次错误。登录页开屏时调它当初始错误文案。
 */
export function consumeAuthNotice(): string {
  try {
    const v = localStorage.getItem(AUTH_NOTICE_KEY) ?? "";
    if (v) localStorage.removeItem(AUTH_NOTICE_KEY);
    return v;
  } catch {
    return "";
  }
}

/**
 * 联网自愈：手里有 token 却没进到"远端 + 已登录"这个状态时，隔一会儿自己再试。
 *
 * 两种失败形态都靠它兜：
 *   A 已在远端、但 fetchMe 失败 → 只需重新认领用户；
 *   B **压根没进远端**（启动瞬间没网，serverAlive 探活失败）→ 整个会话被钉在离线模式，
 *     必须重探 + 重新初始化。这一种最狠：videos/account 两个模块各自的 remoteLive
 *     都是 false，光认领用户没用，所以探通之后直接 reload —— 让两边一起干净重来。
 *     （在"离线回退 + 手里有 token"这个状态下没有什么在途状态值得保，reload 是安全的。）
 *
 * ★★ **不能只靠 `online` 事件**。真机实测（2026-08-10，安卓 WebView）：WiFi 关掉、
 *   所有请求都 Failed to fetch 的时候 `navigator.onLine` 仍然是 true，浏览器从头到尾
 *   不认为自己离线过，`online` 一次都不派发。所以主力是**定时退避重试**，
 *   事件只当顺风车（回到前台时提前试一次）。
 *
 * ★ 退避 + 有限次数：弱网下无限重试会堆出一串并发请求，每次失败还都要走完整超时。
 *   5s→15s→45s→120s→300s 覆盖"等电梯""过隧道"这类真实时长。
 */
const HEAL_DELAYS_MS = [5_000, 15_000, 45_000, 120_000, 300_000];
let healTimer: ReturnType<typeof setTimeout> | undefined;
let healStep = 0;
let selfHealArmed = false;

function armOnlineRetry(): void {
  if (selfHealArmed) return; // 已经在自愈了，状态维持"还不知道"
  if (typeof window === "undefined" || !API_ON || !getToken()) {
    // 没配服务端 / 本来就没登录过 / 没有 window 可挂监听：没什么可恢复的，
    // 那这就不是"还不知道"，而是**确定**的未登录（见 authState）
    setResolving(false);
    return;
  }
  selfHealArmed = true;
  setResolving(true);
  healStep = 0;

  const stop = () => {
    clearTimeout(healTimer);
    window.removeEventListener("online", kick);
    document.removeEventListener("visibilitychange", kick);
    selfHealArmed = false;
    // ★★ 两种收场都走这里：认领成功（这时 currentUser() 已经有了，authState 直接是 "in"），
    //   以及**试到头了**。后者必须如实退回 "out"：pending 是"有人正在推进"，
    //   五轮退避跑完就没人推进了，再挂着就是让用户对着一个永远转圈的按钮（铁律八）。
    setResolving(false);
  };

  const attempt = async () => {
    if (!getToken() || currentUser()) return stop(); // 用户登出了，或已经好了
    if (remoteOn()) {
      // 形态 A：只是没认领上
      if (await adoptFromToken()) {
        stop();
        await loadRemoteAssets();
        emit();
        return;
      }
    } else {
      // 形态 B：会话被钉在离线模式。重探，通了就整体重来
      resetServerProbe();
      if (await serverAlive()) {
        stop();
        window.location.reload();
        return;
      }
    }
    schedule();
  };

  function schedule() {
    clearTimeout(healTimer);
    if (healStep >= HEAL_DELAYS_MS.length) return stop(); // 试到头了，等下次启动
    healTimer = setTimeout(() => void attempt(), HEAL_DELAYS_MS[healStep++]);
  }

  function kick() {
    if (document.visibilityState === "hidden") return; // 后台试没意义
    clearTimeout(healTimer);
    void attempt();
  }

  window.addEventListener("online", kick);
  document.addEventListener("visibilitychange", kick);
  schedule();
}

/** 拉当前用户的卡片 / 卡组 / 关注列表（任一失败只影响自己那块） */
/** 绑定的回执：stored = 本机镜像落盘了；synced = 服务端收下了（null = 离线模式，没有这一步） */
export interface BindAssetResult {
  stored: boolean;
  synced: boolean | null;
  reason?: string;
}

/**
 * 给一张卡绑上肖像授权（方舟可信素材 id）—— **唯一写入口**（本机镜像 + 服务端）。
 * ★★ 先写本机再上行，两步各自回执，调用方要**分开说**（铁律五）：
 *   · 本机没落盘（stored=false）= 这一次会话能出片、重启就没（配额满 / 隐私模式）；
 *   · 服务端没收下（synced=false）= 只在这台设备上、换机就没 —— 但下次登录 syncCardAssets 会把
 *     本机独有的补传，所以这是"暂未同步"，不是丢。原因同时记进 cardAsset.setAssetSyncIssue，
 *     卡详情页读它把话说出来（绑上之后授权窄条就消失了，话只能说在那儿）。
 * ★ 离线模式（没配服务器 / 这次没连上）synced 回 null：不是失败，是没有这一步。
 */
export async function bindCardAsset(cardId: string, a: CardAsset): Promise<BindAssetResult> {
  const stored = await saveAsset(cardId, a);
  if (!remoteOn()) return { stored, synced: null };
  try {
    await branch.updateCardPortrait(cardId, { assetId: a.assetId, note: a.note });
    setAssetSyncIssue(cardId, null);
    return { stored, synced: true };
  } catch (e) {
    emitApiError("updateCardPortrait", e);
    const reason = whyOf(e);
    setAssetSyncIssue(cardId, reason);
    return { stored, synced: false, reason };
  }
}

/**
 * 解绑（服务端 + 本机镜像）。界面入口是卡片详情页取消勾选「火山引擎适用」（2026-09-30 起）；
 * 删卡时 removeCard 只清本机那份（服务端随卡文档走）。
 * ★★ 远端模式**先撤服务端、成了再删本机**（与 bindCardAsset 的顺序相反，是有意的）：绑定属于账号
 *   （BranchCard.portrait），本机只是镜像。先删本机的话，服务端那一步一失败，下次登录 syncCardAssets
 *   就把它从服务端装回来 —— 用户明明取消了勾选，过一阵它自己又勾上了，零报错。
 *   服务端没收下就**什么都不动**，回 synced=false（stored 为真 = 本机这一步没出错，因为根本没动），
 *   由界面说"没取消成功、再点一次"。
 * ★ 404 = 这张卡服务端还没有（建卡那一发没同步成）：服务端本来就没有这份绑定，没什么可撤的，照常删本机。
 */
export async function unbindCardAsset(cardId: string): Promise<BindAssetResult> {
  if (remoteOn()) {
    try {
      await branch.updateCardPortrait(cardId, null);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) {
        emitApiError("updateCardPortrait", e);
        return { stored: true, synced: false, reason: whyOf(e) };
      }
    }
  }
  const stored = await removeAsset(cardId);
  setAssetSyncIssue(cardId, null);
  return { stored, synced: remoteOn() ? true : null };
}

/**
 * 把服务端那份肖像授权绑定装回本机镜像，再把本机独有的补传上去（挂在 loadRemoteAssets 结尾）。
 * ★ 补传失败只记 setAssetSyncIssue 不弹：本机那份还在，下次登录再试；这不是丢数据。
 * ★ 串行不并发：登录路径上的后台清理，抢不过用户正在做的事。
 */
async function syncCardAssets(cards: branch.ApiCard[]): Promise<void> {
  const remote: Record<string, CardAsset> = {};
  for (const c of cards) {
    if (c.portrait?.assetId) {
      remote[c.cardId] = {
        assetId: c.portrait.assetId,
        scope: c.portrait.scope === "public" ? "public" : "private",
        ...(c.portrait.note ? { note: c.portrait.note } : {}),
      };
    }
  }
  // ★ 老绑定 / 老样本只认领给**原创**的卡（sourceOwner 有值 = 从广场装来的副本，那条多半是原作者的授权，见 cardAsset 文件头）
  const originals = cards.filter((c) => !c.sourceOwner).map((c) => c.cardId);
  void claimLegacyVoices(originals);
  const localOnly = await adoptRemoteAssets(remote, cards.map((c) => c.cardId), originals);
  for (const id of Object.keys(remote)) setAssetSyncIssue(id, null);
  for (const id of localOnly) {
    const a = assetOf(id);
    if (!a || !remoteOn()) continue;
    try {
      await branch.updateCardPortrait(id, { assetId: a.assetId, note: a.note });
      setAssetSyncIssue(id, null);
    } catch (e) {
      emitApiError("updateCardPortrait", e);
      setAssetSyncIssue(id, whyOf(e));
    }
  }
}

async function loadRemoteAssets(): Promise<void> {
  const u = currentUser();
  if (!u || !db) return;
  // ★★ 拉挂了**不许把本地那份整表覆盖成空**（2026-08-31 修）。原来两条 catch 都
  //   `return []`，于是一次弱网冷启动就等于：用户真花过 token 铸的卡在工坊里全没了、
  //   个人页「卡片」页签空了，而 `assetsHydrated` 照样置真、`cardsReady()` 也返回 true，
  //   错误只进 `emitApiError` —— 全 app 没有任何地方监听它。用户读到的是
  //   「我付钱铸的卡全没了」，重启一次又全回来。作品那一侧同一屏就分了
  //   「没问到 / 问过是空的」两句话（worksKnown），卡片这条路没有。
  //   ⇒ 失败回 `null`（≠ 空数组），下面据此**跳过覆盖**并把原因留下来。
  const [cards, decks, following] = await Promise.all([
    branch.listCards().catch((e) => {
      emitApiError("listCards", e);
      cardsIssue = e instanceof Error ? e.message.slice(0, 60) : t`没能取到你的卡片`;
      return null;
    }),
    branch.listDecks().catch((e) => {
      emitApiError("listDecks", e);
      cardsIssue = cardsIssue || (e instanceof Error ? e.message.slice(0, 60) : t`没能取到你的卡组`);
      return null;
    }),
    branch.listFollowing(u.id).catch(() => [] as branch.ApiAuthor[]),
  ]);
  if (cards) cardsIssue = "";
  if (cards) db.cards = cards.map((c) => ({ ...toLocalCard(c), ownerId: u.id, createdAt: toMs(c.createdAt) }));
  // ★★ 肖像授权绑定以服务端为准装回本机镜像（2026-09-05）：绑定属于账号，换机 / 重装 / 并排装
  //   debug 包再登录都得回来。本机独有的（老版本 / 离线时绑的）补传上去。
  //   不 await：补传是一串 PATCH，抢不过用户正在做的事；对齐本机那一步自己会 emit，界面跟着刷。
  if (cards) void syncCardAssets(cards);
  if (decks) db.decks = decks.map((d) => ({
    id: d._id,
    ownerId: u.id,
    name: d.name,
    // 服务端字段叫 description，本地叫 intro —— 同一段文字（卡组详情页写的简介）。
    // 这里以前没映射，于是换台设备登录简介就没了
    intro: d.description || undefined,
    cardIds: Array.isArray(d.cardIds) ? d.cardIds : [],
    coverCardId: d.coverCardId || undefined,
    createdAt: toMs(d.createdAt),
    published: d.published,
    installs: d.installs,
    sourceDeck: d.sourceDeck,
  }));
  // 本地按作者名关注，顺手把 名字→userId 登记进 api/branch，让 toggleFollow 能反查
  u.following = following.map((f) => branch.authorName(f));
  // ★★ 收藏：**服务端那份是权威**（2026-08-31 起有端点了）。顺序有讲究 ——
  //   先把本机那份装进来（它可能有这台设备上离线/旧版本攒下的），再与服务端**并集**上行，
  //   最后以服务端回来的那份为准。
  //   ⚠ 迁移是**只增不删**的一次性并集：这里分不清"服务端没有 = 我在别的设备取消了"
  //   还是"服务端没有 = 还没上行过"，而两者的失败方向天差地别（前者把取消撤销回来，
  //   后者把收藏丢掉）。只增不删在两种情形下都只会多留一条，不会弄丢任何东西。
  //   日常的 toggle 走的是显式 POST/DELETE，不受这条影响。
  await loadCollects();
  await syncCollects(u);
  // ★ 到这儿就算"问过服务端了"（哪怕某一块拉挂了 —— 那是"问过没问到"，不是"还在问"）。
  //   卡片详情页靠它区分"你没有这张卡"与"还没装载完"（见 cardsReady 的 ★★）。
  assetsHydrated = true;
  // 卡片系统 V2：远端旧卡一次性清场（见 wipeLegacyAssetsRemote 的 ★）
  // ★ 不 await：这是后台清理，让它去跑，别把登录路径卡在一串删除请求上
  void wipeLegacyAssetsRemote();
}

// ── 远端登录（新增导出；LoginPage 接上密码框后改调这两个即可）──

/**
 * 密码登录。远端模式专用——离线模式请继续用同步的 signIn()。
 * 成功后 token 已由 api/auth 写进 localStorage，这里负责把用户与资产装进内存并广播。
 */
export async function signInWithPassword(account: string, password: string): Promise<User> {
  if (!API_ON) return signIn(account); // 离线模式：退回同步的本地登录
  const { user } = await authApi.login(account.trim(), password);
  // ★ 走公共收尾（补 profile + 拉资产 + 广播），别在这里抄一遍：
  //   原来这条路自己 adoptUser 了，于是四条登录路里只有它漏了补 profile。
  return finishRemoteSignIn(user);
}

/**
 * 注册时填的昵称：注册端点不收 displayName（controller 只解构 username / email / password / role / code，
 * 契约 docs/api-contract.md 的 /register 与 /email/register/verify 同一条），所以昵称要在注册成功之后**补一次**
 * PUT /api/me/profile —— 注册只有 registerAccount 一条路（`code` 带不带由能力位决定；
 * 旧的 signUpWithPassword / registerWithEmailOtp 两份收尾实现已并进来，别再分叉）。
 *
 * ★★ 这一发 PUT 就是昵称的**唯一真相**（2026-10-15 教材人格评审）：远端模式 persist() 一个字节都不落盘（见它的 ★），
 *   内存里那份 `local.name` 活不过重启。原来写成 `void updateProfile().catch(emitApiError)` —— 全 app 没有任何地方监听
 *   api:error（本文件 updateProfile 头上那段 ★★ 说的同一件事），于是 PUT 撞上弱网时：整个会话显示新昵称、冷启动退回用户名，
 *   用户读到的是「App 吞了我的昵称」。
 * ★ 仍然**不阻塞注册跳转**：账号已经建好，LoginPage 的 done() 紧跟在 registerWithEmailOtp 之后，这一发 PUT 在后台 settle；
 *   失败时把 local.name 退回 finishRemoteSignIn 认下的服务端那份（不是空串）、emit()、再用轻提示指去「我的 → 编辑资料」——
 *   Toast 挂在 App 根，活得过换路由。中途用户已经自己去改过名的（local.name 不再是这个昵称）不碰。
 */
function settleSignUpNick(local: User, nick: string | undefined): void {
  const want = nick?.trim();
  if (!want || want === local.name) return;
  const serverName = local.name;
  local.name = want;
  emit();
  void authApi.updateProfile({ displayName: want }).then(
    () => undefined,
    (e: unknown) => {
      emitApiError("signUp/profile", e);
      if (local.name === want) {
        local.name = serverName;
        emit();
      }
      showToast(t`账号建好了，昵称没存上 —— 去「我的 → 编辑资料」再填一次`, 7000);
    },
  );
}

/**
 * 把一个已经拿到 token 的服务端用户落成登录态。
 * signInWithPassword / 验证码 / 第三方三条路的收尾是同一件事——补资料、装用户、拉资产、
 * 广播，抄三遍必然有一条会漏（`loadRemoteAssets` 漏了是"登录成功但卡库空的"，
 * `hydrateProfile` 漏了是"首页头像退回字母底"——两样都真发生过）。
 */
async function finishRemoteSignIn(remote: authApi.ApiUser): Promise<User> {
  const local = adoptUser(await hydrateProfile(remote));
  await loadRemoteAssets();
  emit();
  return local;
}

/**
 * 注册（**唯一一份提交逻辑**）：直接注册与邮箱验证码注册都走这里。
 *
 * @param input.code 带不带由 `capabilities.registerRequiresOtp` 决定（判据在 data/registerFlow）；
 *   这一层**不再判一次** —— 界面与请求必须读同一份结论，否则会出现"表单没收码、请求却要码"。
 *   ★ 服务端开着第二层而 App 探到旧结论没带码时，`/register` 回 403 OTP_REQUIRED；
 *     界面据此切到两步式，见 AuthPanel 的 catch。
 */
export async function registerAccount(
  input: authApi.RegisterInput & { code?: string; displayName?: string },
): Promise<User> {
  const { user } = await authApi.register(input);
  const local = await finishRemoteSignIn(user);
  // 昵称后台补发、失败要响（settleSignUpNick 头上的 ★★）；这里不 await —— 调用方的 done() 紧跟其后
  settleSignUpNick(local, input.displayName);
  return local;
}

/** 手机号验证码登录（登录即注册） */
export async function signInWithPhoneOtp(phone: string, code: string): Promise<User> {
  const { user } = await authApi.phoneLoginVerify(phone, code);
  return finishRemoteSignIn(user);
}

/** 第三方登录深链回来只有 token，用它换用户并落地 */
export async function signInWithOauthToken(token: string): Promise<User> {
  return finishRemoteSignIn(await authApi.adoptToken(token));
}

// ── 游客账号（2026-11-29 阶段 2；契约见 api/auth.ts 那一段 ★★）──────────

/**
 * 「以游客身份开始」的结果。失败**不静默降级**（设计文档 §D5）：把原因交回启动页，
 * 由它摆「重试 / 先登录」两条路 —— 自动退回正式登录窗口会让人以为账号出了问题。
 */
export type GuestStartResult =
  | { ok: true; user: User; online: boolean; created: boolean }
  | { ok: false; why: string };

/** 本机游客的账号名。固定值 = 同一台设备重复进游客时 signIn 找回同一个人（不生成一串离散用户） */
const GUEST_LOCAL_ACCOUNT = "guest";

/**
 * 以游客身份开始。**唯一入口**（启动页的「以游客身份开始」与升级卡片的"先去玩"都调它）。
 *
 * 两条路：
 *   ① 在线游客（服务器可达且能力位 guestEnabled）：POST /api/auth/guest（guestKey 幂等）
 *      → 服务端匿名 User，guest:true；90 天滑动续期，token 过期后同一 key 再换；
 *   ② 本机游客（没配服务器 / 服务器不可达 / 老服务端没有游客接口）：本地 signIn 建一个
 *      `account="guest"` 的账号并显式打上 guest:true —— 只能玩本机 AI 局、浏览与存本机，
 *      联机 / 发布 / 社交 / 充值全部不可用（与在线游客同一条能力矩阵）。
 * ★ 在线但服务端明确没开游客（guestEnabled=false）时**不偷偷退成本机游客**：
 *   那会让人以为"进了线上游客"，实际联机全不通。回一句实话，交回启动页。
 * ★ 服务端若已有用户（升级后的同一 guestKey 会回到那个正式账号），照它的 guest 值落地 ——
 *   别在这里覆盖成 true（见 api/auth.guestLogin 头上 agent-89 那条 ★）。
 */
export async function startGuest(): Promise<GuestStartResult> {
  if (!db) return { ok: false, why: t`账号库还没装载好，稍等一下` };
  const cur = currentUser();
  if (cur) {
    // 已经登录着：游客入口又点了一次（或启动页的"先去玩"）→ 原样返回当前身份
    return { ok: true, user: cur, online: remoteOn(), created: false };
  }
  const key = ensureGuestKey();
  if (remoteOn()) {
    const caps = await authApi.fetchCapabilities().catch(() => null);
    if (caps && !caps.guestEnabled) {
      return {
        ok: false,
        why: t`这台服务器还没开通游客登录。可以先用正式账号登录，或者稍后再试。`,
      };
    }
    try {
      const created0 = guestSeenBefore();
      const { created, user } = await authApi.guestLogin(key);
      const local = await finishRemoteSignIn(user);
      markGuestSeen();
      // ★ created && 以前来过 = 旧游客过期后服务端重建了新账号（旧数据找不回）。如实交给启动页说一句。
      return { ok: true, user: local, online: true, created: created && created0 };
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      return { ok: false, why: t`没能创建游客身份：${why}` };
    }
  }
  // 本机游客：离线库能存住（remoteOn() 为假时 persist 才真的写 IndexedDB）
  const local = signIn(GUEST_LOCAL_ACCOUNT, t`游客`);
  if (local.guest !== true) {
    local.guest = true;
    persist();
  }
  markGuestSeen();
  // ★ created=false：本机游客没有"服务端过期重建"这回事（signIn 永远认回同一个人）。
  //   这里回 true 会让启动页每次都弹「上一个游客身份已过期」—— 曾经就是这么写的，真机抓到。
  return { ok: true, user: local, online: false, created: false };
}

/**
 * 游客升级成正式账号：第一步（发验证码）。
 * ★ 只给游客调；正式账号调服务端会回 NOT_GUEST。门禁判断在调用处（GuestUpgradePanel），这里不重复判。
 * ★ 绑定接口的能力位（capabilities.guestUpgrade）为假 = 服务端这版还没有升级端点 ——
 *   调用处据此改走「注册新账号」并说清楚（见 StartPage 升级窗口）。
 */
export async function guestUpgradeStart(
  input: authApi.GuestUpgradeStartInput,
): Promise<{ cooldown?: number; requestId?: string }> {
  if (!remoteOn()) throw new Error(t`绑定需要联网，连上服务器后再试`);
  if (!isGuest()) throw new Error(t`当前登录的不是游客账号，不需要绑定`);
  return authApi.guestUpgradeStart(input);
}

/**
 * 游客升级成正式账号：第二步（验码 + 设用户名密码）。
 * ★★ 主人拍板的口径：**绑定成功 = 沿用同一账号 id**（服务端把当前 User 改成正式）。
 *   所以这里直接走 finishRemoteSignIn：本机卡片 / 草稿 / 剪辑稿都按 userId 存，id 不变就不用搬家。
 * ⚠ TODO(服务端绑定接口)：若服务端最终返回的是另一个 id（老账号合并 2b 路），要在这里迁移本机 ownerId。
 */
export async function guestUpgradeVerify(input: authApi.GuestUpgradeVerifyInput): Promise<User> {
  if (!remoteOn()) throw new Error(t`绑定需要联网，连上服务器后再试`);
  const { user } = await authApi.guestUpgradeVerify(input);
  return finishRemoteSignIn(user);
}

/**
 * 当前是否真的连着服务器。
 * ★ 返回的是 remoteOn() 而不是 API_ON：配了地址但服务没起时，登录页必须退回
 *   本地账号那套（账号+昵称），否则它会一直要求密码、而密码登录又必然打不通，
 *   用户被彻底挡在门外。readyAccount() 完成后 remoteLive 才确定，
 *   而 App 是等 ready 之后才渲染路由的，读到的一定是终值。
 */
export function isRemoteMode(): boolean {
  return remoteOn();
}

// DEV 调试/E2E 挂钩：与 studioStore 的 __studio 同款——自动化脚本要读写
// 与组件同一实例的账号模块（动态 import 拿到的是幽灵实例）
if (import.meta.env.DEV && typeof window !== "undefined") {
  (window as unknown as Record<string, unknown>).__account = {
    currentUser,
    authState,
    walletOf,
    myCards,
    myDecks,
    signIn,
    updateCard,
    spendTokens,
    rechargeAddon,
    buyPlan,
    purchasePart,
    hasPurchased,
    isAdmin,
    debug: () => ({
      hasDb: !!db,
      currentId: db?.currentId ?? null,
      users: db?.users.length ?? -1,
      remote: remoteOn(),
      role: currentUser()?.role ?? null,
      // 「还不知道」是这次修的那个 bug 的核心状态，调试时必须看得见
      auth: authState(),
      resolving: sessionResolving,
    }),
  };
}
