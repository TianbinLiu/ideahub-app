// 游客身份的本机半边（2026-11-29，App 转向 阶段 2；设计正本 docs/app-pivot-plan.md §D）。
//
// 这里只放两件**纯逻辑**：
//   ① 本机游客 key（`guestKey`）的生成 / 校验 / 存取 —— 服务端按 sha256(guestKey+pepper) 认人，
//      同一台设备再次进来换 token 时要用同一把 key 才能回到同一个匿名账号（换机 / 清数据 = 新游客）；
//   ② 游客能力矩阵 —— 「游客能做什么」的**唯一判据**。UI 与业务层都问 guestAllows()，
//      别在页面里各写一遍 `user.guest && type === "publish"` 之类的条件（那必然分叉）。
//
// ★ 为什么 key 只在本机、不上传明文：它是游客账号的**唯一凭据**。服务端只存 hash；
//   谁拿到明文 key 谁就能在别的设备上换成这个游客账号。所以它不进 URL、不进日志、不进上报。
// ★ 为什么零运行时依赖（只碰 localStorage / crypto 这两个 Web API）：scripts/check-guest.mjs
//   用 Node 直接 import 本文件跑正反例（Node 只剥类型）。这里 import 任何业务模块都会把
//   整棵 App 模块图拖进构建门禁，而且账号模块顶层有翻译调用 —— 开机语言还没激活就炸。
// ★ 为什么不把「游客」做成一个账号字段的本地布尔：服务端返回的 `user.guest` 才是权威
//   （在线游客由服务端判）；本机游客（离线兜底）由 data/account 的 startGuest() 填同一个字段，
//   全 app 只认 `User.guest`。本模块只管 key 与能力矩阵，不判"我是谁"。

/** guestKey 的 localStorage 键（值是 base64url；32 字节随机 → 43 个字符） */
export const GUEST_KEY_STORAGE = "ideahub-app.guest.key.v1";

/**
 * 「这台设备以前进过游客」的标记（阶段 2）。
 * ★ 服务端在旧游客过期后会**静默建一个新匿名账号**（回包 created:true）；只有本机记得
 *   "以前来过"时才分得清「第一次进」与「旧数据过期了」—— 后者必须如实说一句，
 *   否则用户读到的是"我的卡片/对局记录怎么没了"。
 */
export const GUEST_SEEN_KEY = "ideahub-app.guest.seen.v1";

/** 这台设备以前进过游客吗 */
export function guestSeenBefore(): boolean {
  try {
    return localStorage.getItem(GUEST_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

/** 游客身份建好之后记一笔（只用于上面那句过期提示，不参与任何鉴权） */
export function markGuestSeen(): void {
  try {
    localStorage.setItem(GUEST_SEEN_KEY, "1");
  } catch {
    /* 隐私模式：最多是下次过期时少一句解释 */
  }
}

/** 一次生成的随机字节数。32 字节 = 256 bit，穷举与碰撞都不在考虑范围内 */
export const GUEST_KEY_BYTES = 32;

/**
 * 合法的 guestKey 形状（base64url，16~128 字符）。
 * ★ 服务端那条也得是同一形状（契约 docs/api-contract.md「游客账号」）；两边都收宽一点没关系，
 *   但**读本机存的值时必须校验**：被手改成一个空串后若原样发上去，服务端会把它当"新游客"，
 *   用户就会莫名其妙丢一次游客身份（数据还在，但换了个账号）。
 */
export const GUEST_KEY_RE = /^[A-Za-z0-9_-]{16,128}$/;

const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/**
 * 字节 → base64url（无 `=` 填充）。纯函数，check 脚本直接喂字节跑。
 * ★ 不手端 `btoa`：它能处理的字节范围与 Unicode 无关，但 Node 里没有 btoa（check 脚本要跑），
 *   而这里只需要 64 个字符的查表 —— 十几行、无环境依赖。
 */
export function encodeBase64Url(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64URL[(n >> 18) & 63] + B64URL[(n >> 12) & 63] + B64URL[(n >> 6) & 63] + B64URL[n & 63];
  }
  const left = bytes.length - i;
  if (left === 1) {
    const n = bytes[i] << 16;
    out += B64URL[(n >> 18) & 63] + B64URL[(n >> 12) & 63];
  } else if (left === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += B64URL[(n >> 18) & 63] + B64URL[(n >> 12) & 63] + B64URL[(n >> 6) & 63];
  }
  return out;
}

/** 随机字节 → guestKey（**不在本模块落盘**，纯函数便于 check 脚本用固定字节验证） */
export function guestKeyFromBytes(bytes: Uint8Array): string {
  return encodeBase64Url(bytes);
}

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  if (!c?.getRandomValues) {
    // 没有 Web Crypto（极老的 WebView / 非安全上下文）：宁可报错也不拿 Math.random 凑 ——
    // 可预测的游客 key = 别人能认领这个游客账号
    throw new Error("crypto.getRandomValues unavailable");
  }
  c.getRandomValues(out);
  return out;
}

/** 读本机存的 guestKey；没有 / 形状不合法 → null（不静默当"新游客"用，由调用方决定是否生成） */
export function readGuestKey(): string | null {
  try {
    const v = localStorage.getItem(GUEST_KEY_STORAGE);
    return v && GUEST_KEY_RE.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** 本机有没有一把能认回游客账号的 key（离线游客也用它：将来联网时可以拿它去换在线游客） */
export function hasGuestKey(): boolean {
  return readGuestKey() !== null;
}

/**
 * 拿本机的 guestKey；没有就生成一把并落盘。
 * ★ 只在点「以游客身份开始」时调（或在线游客换 token 时）—— 别在开机/渲染里调，
 *   否则每个只是打开 App 的路人都会在 localStorage 里多一把永远不会用的 key。
 * ★ 落盘失败（隐私模式）也把这把 key 返回：这一次会话的在线游客还能用，重启就换新的（服务端侧 = 新游客）。
 */
export function ensureGuestKey(): string {
  const cur = readGuestKey();
  if (cur) return cur;
  const key = guestKeyFromBytes(randomBytes(GUEST_KEY_BYTES));
  try {
    localStorage.setItem(GUEST_KEY_STORAGE, key);
  } catch {
    /* 存不住：本次仍可用（见上） */
  }
  return key;
}

/** 清掉本机 key（= 下次进是另一个游客；服务端旧匿名账号不会自动删） */
export function clearGuestKey(): void {
  try {
    localStorage.removeItem(GUEST_KEY_STORAGE);
  } catch {
    /* 隐私模式：本来也没存住 */
  }
}

// ── 游客能力矩阵（★ 唯一判据）────────────────────────────────────────
/**
 * 游客能做的事只有两件（2026-11-29 主人收紧后的口径，**本轮改的就是这一条**）：
 *   · **浏览视频**（`browse`：视频流 / 分区 / 作品详情 / 评论只读 / 搜索）；
 *   · **存本机**（`localSave`：草稿、卡片、剪辑稿）。
 * 游玩（开局 / 匹配 / 房间 / 对局内商店）、生成内容、游戏券、token 额度与钱包、
 * 创意工坊、发布、社交写（关注 / 评论 / 私信 / 点赞 / 收藏 / 弹幕）、购买充值、跨设备 —— 全要正式账号。
 * ★ 主人原话：「游客不可游玩、不给券和 AI 额度，游客只能点击手机入口去浏览视频。」
 *   所以这里挡掉的每一项都必须在界面上给出**明确的升级入口**（components/auth/GuestGateHost），
 *   不许出现"点了必 401 / 必 403"的按钮；而视频流 / 分区 / 详情 / 评论只读 / 搜索必须照常能用。
 * ★★ **两个来源，一处判据（铁律六）**：
 *   ① 在线游客以服务端为准 —— `GET /api/auth/capabilities` 里的 **`guests` 对象**
 *      （2026-11-29 线上实测 `https://api.ideahubs.org`，服务端**已部署**）：
 *      `{ browse: true, play: false, write: false, aiGenerate: false, aiCredits: 0, tickets: 0 }`
 *        · `browse`     → 浏览视频（视频流 / 分区 / 详情 / 评论只读 / 搜索）
 *        · `play`       → 游玩（开局 / 匹配 / 房间 / 对局内商店）
 *        · `write`      → 发布 + 社交写（关注 / 评论 / 点赞 / 收藏 / 弹幕）
 *        · `aiGenerate` → 生成内容；`aiCredits` 是额度数（0 = 没有，与 aiGenerate 一起看）
 *        · `tickets`    → 游戏券**张数**（0 = 没有；数字，不是布尔）
 *      解析只有 `parseGuestCaps()` 一处（零依赖；构建里 `scripts/check-guest.mjs` 直接拿上面这份
 *      线上真实 payload 当 fixture 实跑）。**老字段名（顶层 `guestPlay / guestAi / guestTickets /
 *      guestWallet`）只当兼容别名读** —— 线上没有它们，别再照着写新代码。
 *   ② 离线游客 / 老服务端 / 还没问到 —— 按本机规则 `GUEST_ALLOWED`（只留 browse + localSave）。
 *   ★ **不知道 ≠ 允许**：猜"能玩"的代价是界面上摆着开局键、点下去吃 403；猜"不能玩"的代价
 *     只是多一次升级提示。与 data/serverCaps 那几位「不知道 = 放行」的乐观口径**相反**。
 *   ★ 服务端那份结论**只活在这一场会话里**（data/guestCaps 不落盘、换账号作废）：跨会话拿旧结论，
 *     等于把一台刚刚收紧的服务器当成还开着（或反过来），而这一条决定的是"能不能玩 / 能不能花钱"。
 * ★ 服务的门在服务端（GUEST_FORBIDDEN 403，另一仓）；这里只决定**看不看得见 / 点不点得动**。
 */
export type GuestFeature =
  | "browse" // 浏览视频（游客唯一允许的那件事）
  | "localSave" // 存本机
  | "play" // 游玩：开局 / 匹配 / 进房间 / 对局内商店
  | "ai" // 生成内容：出片 / 铸卡 / AI 对话（任何 /api/ark 请求都归它）
  | "tickets" // 游戏券（领 / 看 / 用）
  | "wallet" // token 额度 / 钱包 / 充值 / 商店
  | "workshop" // 创意工坊（造内容的桌面与市场）
  | "publish"
  | "social"
  | "purchase"
  | "crossDevice";

/** 游客被允许的能力（这个白名单之外的 GuestFeature 一律 false —— 新增能力时必须显式加到这儿） */
export const GUEST_ALLOWED: readonly GuestFeature[] = ["browse", "localSave"];

/**
 * 服务端 `guests` 对象里那几位（线上 payload 的键名）。
 * ★ 这是**服务端的键名**，不是本模块的 GuestFeature：`write` 一位同时管发布与社交写，
 *   `aiGenerate` + `aiCredits` 合成 `ai`，`tickets` 是张数。
 * ★ 新增一位时三处一起动：这里、`parseGuestCaps()`、api/auth.AuthCapabilities 的 `guests` 字段。
 */
export const SERVER_GUEST_FEATURES = ["browse", "play", "write", "ai", "tickets", "wallet"] as const;
export type ServerGuestFeature = (typeof SERVER_GUEST_FEATURES)[number];

/** 服务端下发的游客能力位（**缺一位 = 不知道**，按本机规则走，不是 false） */
export type GuestServerCaps = Partial<Record<ServerGuestFeature, boolean>>;

/**
 * 本模块的 GuestFeature → 服务端那一位。**唯一的翻译表**。
 * ★ 只列"服务端确实会下发"的：workshop / purchase / crossDevice / localSave 服务端没有对应位，
 *   恒按本机规则（那几项服务端本来也一律 403，没有可放的余地）。
 */
const SERVER_BIT_OF: Partial<Record<GuestFeature, ServerGuestFeature>> = {
  browse: "browse",
  play: "play",
  ai: "ai",
  tickets: "tickets",
  wallet: "wallet",
  publish: "write",
  social: "write",
};

/**
 * 把一位"可能是布尔 / 可能是数字 / 可能是字符串"的能力位读成布尔。
 * ★ 线上 `tickets` / `aiCredits` 是**数字**（张数 / 额度）：0 = false、>0 = true。
 * ★ 读不出来的形状一律 undefined（= 不知道），不猜。
 */
function bitOf(v: unknown): boolean | undefined {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v > 0 : undefined;
  if (v === "true") return true;
  if (v === "false") return false;
  return undefined;
}

/**
 * `GET /api/auth/capabilities` 的回包（或它里面的 `guests` 对象）→ 能力位。
 *
 * 线上形状（2026-11-29 实测，服务端已部署）：
 * ```json
 * { "guestEnabled": true, "guestUpgrade": ["email","phone"],
 *   "guests": { "browse": true, "play": false, "write": false,
 *               "aiGenerate": false, "aiCredits": 0, "tickets": 0 } }
 * ```
 * ★ `aiGenerate` 与 `aiCredits` 一起看：`aiGenerate=false` → 不能生成；
 *   `aiGenerate=true` 但 `aiCredits=0` → 也不能（说能、其实没额度，等于让用户点出一句 403）。
 * ★ 一位都没读到 → **null**（= 不知道，调用方按本机规则）；不返回空对象装作"问到了"。
 * ★ 兼容别名：顶层 `guestPlay / guestAi / guestTickets / guestWallet`（线上没有，只在缺位时补）。
 */
export function parseGuestCaps(raw: unknown): GuestServerCaps | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  // 传整份回包时读 guests；直接传 guests 对象时就用它自己
  const g = (o.guests && typeof o.guests === "object" ? o.guests : o) as Record<string, unknown>;
  const out: GuestServerCaps = {};

  const browse = bitOf(g.browse);
  if (browse !== undefined) out.browse = browse;
  const play = bitOf(g.play);
  if (play !== undefined) out.play = play;
  const write = bitOf(g.write);
  if (write !== undefined) out.write = write;

  const gen = bitOf(g.aiGenerate);
  const credits = bitOf(g.aiCredits);
  if (gen !== undefined || credits !== undefined) {
    // 两位都有时取"且"：能生成 + 还有额度 = 真能生成；只有一位时按那一位（不知道的那半不拦）
    out.ai = gen !== undefined && credits !== undefined ? gen && credits : (gen ?? credits);
  }
  // 「有没有额度」也是钱包/商店那一格的事（游客没有余额 = 没有钱包），同一份 aiCredits 读出来
  if (credits !== undefined) out.wallet = credits;

  const tickets = bitOf(g.tickets);
  if (tickets !== undefined) out.tickets = tickets;

  // 兼容别名（老字段名；线上没有）：只在这几位还缺的时候补
  for (const [key, names] of [
    ["browse", ["guestBrowse"]],
    ["play", ["guestPlay"]],
    ["ai", ["guestAi"]],
    ["tickets", ["guestTickets"]],
    ["wallet", ["guestWallet"]],
    ["write", ["guestWrite"]],
  ] as Array<[ServerGuestFeature, string[]]>) {
    if (out[key] !== undefined) continue;
    for (const n of names) {
      const b = bitOf(o[n]);
      if (b !== undefined) {
        out[key] = b;
        break;
      }
    }
  }

  return Object.keys(out).length > 0 ? out : null;
}

/**
 * 这一场会话读到的服务端能力位（null = 离线 / 老服务端 / 还没问到）。
 * ★ 只由 data/guestCaps 写；读只有 guestAllows 一处 —— 别在页面里直接读这份镜像。
 */
let serverCaps: GuestServerCaps | null = null;

/** 写服务端能力位（data/guestCaps 专用；null = 作废，回到本机规则） */
export function setGuestServerCaps(next: GuestServerCaps | null): void {
  serverCaps = next;
}

/** 此刻手上那一份服务端能力位（排查 / 界面说"按服务器口径"时用；判据仍走 guestAllows） */
export function guestServerCaps(): GuestServerCaps | null {
  return serverCaps;
}

/**
 * 游客能不能用某一项能力 —— **全 app 唯一的判断处**。
 * 顺序：服务端有位的那几项先问服务端（在线游客以服务端为准），
 * 没问到 / 不归服务端管的（localSave / workshop / purchase / crossDevice）按本机白名单 GUEST_ALLOWED。
 */
export function guestAllows(feature: GuestFeature): boolean {
  const bitName = SERVER_BIT_OF[feature];
  if (bitName) {
    const bit = serverCaps?.[bitName];
    // ★ `!== undefined` 而不是 `if (bit)`：服务端明确说 false 与"没这一位"是两件事，
    //   后者要继续往下走本机规则（今天两者结论相同，但一边是服务端的话、一边是本机兜底）
    if (bit !== undefined) return bit;
  }
  return GUEST_ALLOWED.includes(feature);
}

/** 需要正式账号的那几项（提示卡里按这个顺序列出来，别在组件里另抄一份） */
export const GUEST_FORMAL_ONLY: readonly GuestFeature[] = [
  "play",
  "ai",
  "tickets",
  "wallet",
  "workshop",
  "publish",
  "social",
  "purchase",
  "crossDevice",
];

/**
 * 社交写操作里**具体是哪种**（提示文案要说得准：关注 / 评论 / 私信 / 点赞 / 收藏 / 弹幕可做的事不一样）。
 * ★ 只决定提示卡上那一句话怎么措辞；挡不挡仍然只问 guestAllows("social")。
 * ★ 2026-11-29 收紧后新增 like / collect / danmaku 三种：点赞、收藏、发弹幕都是写操作，
 *   服务端同样 403，所以前端必须在按下之前拦住（原来是漏的）。
 */
export type GuestSocialKind = "follow" | "comment" | "message" | "like" | "collect" | "danmaku";
