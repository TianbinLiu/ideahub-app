// 启动入口开关（2026-11-29，App 转向 阶段 2）：**打开 App 进游戏启动页，还是进原来的竖屏首页**。
//
// ★★ 「新启动」是缺省；关掉它的三条路（优先级由高到低，见 bootEntry()）：
//   ① 地址栏查参数 `?boot=legacy`（真机验回退 / dev 调试用；`adb shell am start -d ...?boot=legacy` 也走这条）；
//   ② 本机 `localStorage["ideahub-app.boot.entry.v1"] = "legacy"`（装机后不用重新打包就能回退，设置页/脚本可写）；
//   ③ 构建期 `VITE_BOOT_ENTRY=legacy`（出包时整批关掉）。
//   关掉之后 main.tsx 一个 hash 都不改写、`/start` 也不会被当成默认入口 —— 行为与今天完全一致
//   （`/start` 这条路由仍然在，深链直达它照常工作，和 `/login` 一样是"存在但不主动去"）。
//
// ★ 这是**零运行时依赖**模块：main.tsx 在动态 import App **之前**就要问它（与语言激活并排），
//   而且 scripts/check-guest.mjs 直接 import 它跑正反例（Node 只剥类型）。
//   所以这里不 import 任何业务模块、不碰 lingui、不读 DOM 以外的东西。
//
// ★ 为什么不把开关做成服务端能力位：启动入口决定的是"App 打开时是哪一屏"，
//   而能力位要等服务器连上才问得到 —— 那时人已经在首页了。这一层必须是本机/构建期的。

/** 两种启动入口：game = 游戏加载 → 登录窗口 → 大厅；legacy = 原样（竖屏首页） */
export type BootEntry = "game" | "legacy";

/** localStorage 键（值是 "game" / "legacy"；认不出的值当没写） */
export const BOOT_ENTRY_KEY = "ideahub-app.boot.entry.v1";

/** 地址栏参数名（`?boot=legacy`，位于 hash 之前；hash 里不认） */
export const BOOT_ENTRY_PARAM = "boot";

/** 缺省入口。★ 只改这一处：三条覆盖路径的缺省值都由它兜 */
export const DEFAULT_BOOT_ENTRY: BootEntry = "game";

function asEntry(v: unknown): BootEntry | null {
  const s = String(v ?? "").trim().toLowerCase();
  return s === "game" || s === "legacy" ? s : null;
}

/**
 * 构建期开关。★ 用可选链读 `import.meta.env`：Node 里它整个不存在（check 脚本直接 import 本文件），
 *   写成 `import.meta.env.VITE_BOOT_ENTRY` 会在 Node 里 TypeError。
 */
function envEntry(): BootEntry | null {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return asEntry(env?.VITE_BOOT_ENTRY);
}

/** 地址栏里的 `?boot=`（只在 search 里；`#` 后面的不算 —— hash 是路由，不该混进启动配置） */
function urlEntry(): BootEntry | null {
  if (typeof window === "undefined") return null;
  try {
    return asEntry(new URLSearchParams(window.location.search).get(BOOT_ENTRY_PARAM));
  } catch {
    return null;
  }
}

/** 本机覆盖（隐私模式 / 被禁用时读不到 = 没写） */
function storedEntry(): BootEntry | null {
  try {
    return asEntry(localStorage.getItem(BOOT_ENTRY_KEY));
  } catch {
    return null;
  }
}

/**
 * 这一次启动用哪个入口。**唯一判据**（main.tsx 与 App 都问它，别各读一遍 localStorage）。
 * 优先级：地址栏 > 本机存储 > 构建期 > 缺省（game）。
 */
export function bootEntry(): BootEntry {
  return urlEntry() ?? storedEntry() ?? envEntry() ?? DEFAULT_BOOT_ENTRY;
}

/** 新启动？（= 游戏加载页 + 登录窗口 + 直接进大厅） */
export function isGameBoot(): boolean {
  return bootEntry() === "game";
}

/**
 * 本机写入覆盖（null = 清掉覆盖，回到构建期缺省）。
 * ★ 给 dev / e2e / 真机回退演练用，**不放进设置页**：入口开关是发版级的退路，
 *   放在用户能点的地方会让"我点了一下 App 怎么变回旧版了"变成一个功能问题。
 */
export function setBootEntryOverride(v: BootEntry | null): void {
  try {
    if (v) localStorage.setItem(BOOT_ENTRY_KEY, v);
    else localStorage.removeItem(BOOT_ENTRY_KEY);
  } catch {
    /* 隐私模式：改不动，这次会话仍按构建期缺省走 */
  }
}

/**
 * **正式账号**登录后的落点。`/studio?lobby=1` 是 StudioPage 早就支持的 boot 标记
 * （CreatePage「开始做完整作品」同一条）：进来就开大厅、标记用完自动抹掉。
 * ★ 游客**不是**这里 —— 见下面 GUEST_HOME / landingAfterSignIn()。
 */
export const GAME_BOOT_HOME = "/studio?lobby=1";

/**
 * 游客的落点：竖屏视频首页（2026-11-29 主人拍板「游客登录后直接落竖屏首页（视频流），不进大厅」）。
 *
 * ★★ 为什么单列一条：游客唯一被允许的事就是浏览视频（data/guest.GUEST_ALLOWED = browse +
 *   localSave），大厅里每颗键都要先弹升级卡，而那一屏还要先等 3D 窗景与月亮（模拟器冷启动
 *   ~6 s，见 docs/app-pivot-phase2.md §7.3 / §12.8-5）。落点改成首页之后，加载页结束（~1.5 s）就
 *   直接能刷；冷启动整体 ~4.5 s（开机装载主导，§13.6 有本轮三次读数）。
 * ★ 升级成正式账号之后**不再回这里**：绑定成功直接进大厅（StartPage 的 upgrade 分支）。
 */
export const GUEST_HOME = "/";

/**
 * 这个地址是不是「大厅」。
 * ★ 判据只在这里一处：`/studio` 不带任何标记也是大厅（StudioPage 对非游客照样铺开大厅），
 *   所以路由闸不能只认 `?lobby=1`。端口 / 完整 URL 也接得住（只取 hash 那一截再看 path）。
 */
export function isLobbyPath(to: string): boolean {
  const raw = String(to ?? "");
  const hashAt = raw.indexOf("#");
  const hash = hashAt >= 0 ? raw.slice(hashAt + 1) : raw;
  const path = hash.split("?")[0].replace(/\/+$/, "") || "/";
  return path === "/studio";
}

/**
 * 登录 / 游客身份建好之后去哪。**唯一判据**（启动页三处落点都问它，别各写一遍）。
 *
 * - 游客：一律竖屏首页 `GUEST_HOME`。**不认 `?next=`** —— 游客从登录墙带回来的 next 多半是
 *   `/studio`（大厅）、`/publish`（游客整页说明）这类他进不去的页；按 next 落回去只会
 *   让人先看一眼"你不能用"再被弹走。
 * - 正式账号：显式 next 优先（第三方登录 / 深链回来要落回原页），否则大厅。
 * ★ 2026-11-29 改：原来所有账号的缺省落点都是大厅（GAME_BOOT_HOME）。现在游客这一支
 *   被主人点名改成首页；正式账号一个字节都没动。
 */
export function landingAfterSignIn(guest: boolean, next?: string | null): string {
  if (guest) return GUEST_HOME;
  const want = String(next ?? "").trim();
  return want || GAME_BOOT_HOME;
}

/**
 * 升级面板「先继续用游客 / 稍后再说」回哪：显式 next 优先，但它若指向大厅（游客进不去）
 * 就落到首页 —— 否则点「稍后再说」会撞上路由闸，再被弹回来一次。
 * ★ 升级**成功**的落点不在这里：主人要求绑定完直接进大厅（StartPage 的 upgrade 分支用 GAME_BOOT_HOME）。
 */
export function upgradeBackHome(next?: string | null): string {
  const want = String(next ?? "").trim();
  return want && !isLobbyPath(want) ? want : GUEST_HOME;
}

/** 启动页路由（空 hash 改写到它；登录 / 游客 / 升级窗口都住在这里） */
export const START_ROUTE = "/start";
