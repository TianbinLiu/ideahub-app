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
 * 游客能做的事只有两件：**玩**（大厅 / 对局 / 浏览 / AI）与**存本机**（草稿、卡片、剪辑稿）。
 * 发作品、社交写操作（关注 / 评论 / 私信）、购买 / 充值、跨设备同步 —— 都要正式账号。
 * ★ 产品口径（2026-11-29 主人拍板）：游客不是"临时试用"，是"先玩起来"。
 *   所以这里挡掉的每一项都必须在界面上给出**明确的升级入口**（components/auth/GuestGateHost），
 *   不许出现"点了必 401 / 必 403"的按钮。
 * ★ 服务的门在服务端（requireFullAccount，另一仓并行开发）；这里只决定**看不看得见 / 点不点得动**。
 */
export type GuestFeature = "play" | "localSave" | "publish" | "social" | "purchase" | "crossDevice";

/** 游客被允许的能力（这个白名单之外的 GuestFeature 一律 false —— 新增能力时必须显式加到这儿） */
export const GUEST_ALLOWED: readonly GuestFeature[] = ["play", "localSave"];

/** 游客能不能用某一项能力。`formalOnly` 的那几项恒为 false */
export function guestAllows(feature: GuestFeature): boolean {
  return GUEST_ALLOWED.includes(feature);
}

/** 需要正式账号的那几项（提示卡里按这个顺序列出来，别在组件里另抄一份） */
export const GUEST_FORMAL_ONLY: readonly GuestFeature[] = ["publish", "social", "purchase", "crossDevice"];

/**
 * 社交写操作里**具体是哪种**（提示文案要说得准：关注 / 评论 / 私信可做的事不一样）。
 * ★ 只决定提示卡上多一行解释；挡不挡仍然只问 guestAllows("social")。
 */
export type GuestSocialKind = "follow" | "comment" | "message";
