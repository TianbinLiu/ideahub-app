// DEV：隐藏页（无合成器）下 rAF 停摆，r3f 的尺寸测量与帧循环都依赖 rAF——
// 用 setTimeout 垫片驱动，供 E2E/离屏捕帧使用；页面一旦变为可见立即恢复原生 rAF（满帧率）
if (import.meta.env.DEV && document.visibilityState === "hidden") {
  const nativeRaf = window.requestAnimationFrame.bind(window);
  const nativeCaf = window.cancelAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb: FrameRequestCallback) =>
    window.setTimeout(() => cb(performance.now()), 33) as unknown as number;
  window.cancelAnimationFrame = (id: number) => clearTimeout(id);
  // 隐藏页 ResizeObserver 初次回调不派发：常驻低频踢 resize，让（重）挂载的 Canvas 总能完成测量
  const kick = window.setInterval(() => {
    const c = document.querySelector("canvas");
    if (c && c.width <= 400) window.dispatchEvent(new Event("resize"));
  }, 500);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      window.requestAnimationFrame = nativeRaf;
      window.cancelAnimationFrame = nativeCaf;
      window.clearInterval(kick);
    }
  });
}

import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter } from "react-router";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { pickLang } from "./i18n/locale";
import { activateLang } from "./i18n/activate";
import { adoptInstalledAppVersion } from "./api/appVersion";
// ★ 启动入口开关（阶段 2）：零依赖模块，静态 import 它不会把业务模块图提前求值
//   （上面那段 ★★ 管的是 App 与翻译；这个文件只读 localStorage / location.search / import.meta.env）
import { bootEntry, START_ROUTE } from "./data/bootEntry";
import "./index.css";

/**
 * 开机：先选语言、激活目录，**再动态加载 App**，最后 render（多语言方案 §3.3 / §5.1）。
 *
 * ★★ 不许静态 import App：ESM 静态 import 会提升，整个业务模块图会先于这里的 await 求值，
 *   任何一处模块顶层的翻译调用都会在激活之前执行 —— 正式包白屏、自己好不了。先激活、再动态加载，
 *   这一整类问题就不存在（守卫里「模块顶层只准 msg 描述符」只是第二道）。
 * ★ render 之前 #root 是空的，所以不会「先中文、后英文」闪一下。
 * ★ 失败路径：选中的语言目录加载不出 → 退回中文；中文也不行、或 App 这一块加载不出 → 纯 DOM 双语错误屏。
 *   **绝不**在没有目录的情况下照常渲染：生产构建里宏只剩 id，屏幕会满是一串串 hash。
 */
async function boot(): Promise<void> {
  // ★ 与激活语言**并排**问原生「装着的是哪一包」（请求头 X-App-Version 的值，见 api/appVersion 的 ★★）：
  //   开机第一发请求（探活、读作品库）在 App 加载之后才发，等到这里它就已经是装着的那一包了。最多等几百毫秒、绝不抛。
  //   api/appVersion 零依赖，静态 import 它不会把业务模块提前求值（上面那条 ★★ 管的就是这件事）
  const version = adoptInstalledAppVersion();
  let ok = false;
  try {
    await activateLang(pickLang());
    ok = true;
  } catch (e) {
    console.error("[i18n] 界面语言目录加载失败，退回中文:", e);
  }
  if (!ok) {
    try {
      await activateLang("zh");
    } catch (e) {
      console.error("[i18n] 中文目录也加载失败:", e);
      return bootError();
    }
  }
  await version;
  let App: React.ComponentType;
  try {
    ({ default: App } = await import("./App"));
  } catch (e) {
    console.error("[boot] App 加载失败:", e);
    return bootError();
  }
  /**
   * ★ 阶段 2（2026-11-29）：游戏启动时把**空 hash** 改写到 `/start` —— 打开 App 不再进竖屏首页。
   *   · 只动"hash 为空 / 只有 # / #/"这三种（没有具体页面）：深链 `/video/:id`、`/studio`、
   *     `/login?next=`、`/oauth/callback` 一个字节都不碰。
   *   · 用 replaceState 而不是 location.hash：不往历史里多压一层（安卓返回键不会退到一个空页）。
   *   · 启动入口开关关掉时（legacy）这里什么都不做 —— 行为与今天完全一致。
   *   · 必须在 render **之前**改：HashRouter 首帧就按这个地址挂载，改晚了会先渲染 FeedPage 再跳。
   */
  try {
    if (bootEntry() === "game") {
      const h = window.location.hash;
      if (h === "" || h === "#" || h === "#/") {
        window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#${START_ROUTE}`);
      }
    }
  } catch {
    /* 改不动地址（极端 WebView）：退回原首页，不影响其它启动步骤 */
  }
  /**
   * ★ 冷启动直接落在大厅（`/studio?lobby=1`，CreatePage 的「开始做完整作品」）：**在 render 之前**
   *   给场景层打一个 boot 标记 —— 第一帧就按"大厅"挂（只载窗景 splat），别让房间那份 24.8 MB
   *   在 StudioPage 的 openLobby effect 之前抢跑（chunk 有缓存时它比 effect 快，这是拆场景要消掉的等待）。
   *   动态 import（不静态引业务模块）：App 已经把它拉起来了，这里只是同一份模块的第二次引用。
   */
  try {
    const { markBootLobbyIntent } = await import("./studio/scene/sceneSplit");
    if (/[?&]lobby=1(?:&|$)/.test(window.location.hash)) markBootLobbyIntent();
  } catch {
    /* 标记失败不影响任何功能：大厅照开，只是第一帧可能先挂房间（退回拆分前的行为） */
  }
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <I18nProvider i18n={i18n}>
        <HashRouter>
          <App />
        </HashRouter>
      </I18nProvider>
    </React.StrictMode>,
  );
}

/**
 * 开机失败的整屏：纯 DOM，不依赖 React 与 i18n（这一刻两样都可能是坏的）。
 * ★ 文案固定双语、冻结：语言都还没选出来，只能两种一起说；给一颗能自救的「重新加载」。
 */
function bootError(): void {
  const root = document.getElementById("root");
  if (!root) return;
  root.replaceChildren();
  const box = document.createElement("div");
  box.style.cssText =
    "min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center;color:#cbd5e1;font-size:14px;line-height:1.6;";
  const p = document.createElement("p");
  // i18n-ignore-next-line: 开机失败的整屏不依赖 i18n（这一刻它可能是坏的），文案固定中英双语
  p.textContent = "界面没能加载出来，请重新加载 · The app failed to load. Please reload.";
  const btn = document.createElement("button");
  // i18n-ignore-next-line: 同上，开机失败的整屏固定中英双语
  btn.textContent = "重新加载 · Reload";
  btn.style.cssText = "border-radius:12px;background:#fbbf24;color:#05070f;font-weight:700;padding:10px 20px;border:0;";
  btn.onclick = () => location.reload();
  box.append(p, btn);
  root.append(box);
}

void boot();
