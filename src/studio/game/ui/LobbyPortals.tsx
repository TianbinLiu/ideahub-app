// 大厅 → 三个竖屏页面的入口（2026-11-29，App 转向 阶段 1）。
//
// ── 摆在哪：**底部正中一条**，三颗方钮（44×44 插图 + 下面一行字）────────────────
// 大厅（B 卡片桌游）的左右两列是承重的：左列 = 三张厚卡 + 黄铜主键（真机 800×363 横屏下
// 顶到标题下方只有 ~10px 净空，再往上加一颗就会压在「对局大厅」标题上）；右列 = 票根，
// 联网时下面还有「公开房」，中文 172 / 英文 190 px 高，底往上顶，上面同样没有一条能放
// 三颗钮的地（真机模拟实测：顶部右侧那一排会与票根重叠 30px 以上，见 docs/app-pivot-phase1.md）。
// 于是只剩**窗与月亮下方、左右列之间**那条带（真机 788×351 舞台、内容区 788×258：
// 左列右沿 270、票根左沿 540，中间 270 宽；窗洞/月亮的玻璃底沿约在 y=281）。
//   · 一排 44×54 = 148 宽 ⇒ 居中落在 270 宽的空档里，两边各留 60px；
//   · 底沿贴内容区底（真机 y=300~354），离月亮玻璃底沿 ≥19px —— **不挡窗、不挡月亮**；
//   · 离左下黄铜主键（x 18~290）80px、离票根（x 540~）34px —— **不压主键**。
// ★ 为了让这条带让开「明 月 窗」铜牌，MatchLobbyB 把铜牌从月亮下沿 +16 提到 -8
//   （24px）：铜牌仍在窗洞下沿那一圈里，入口落在它下面（真机 285~295 vs 入口 300~354）。
//
// ── 热区 ────────────────────────────────────────────────────────────────
// 每颗：插图 44×44 + 下面一行 8px 字 ⇒ 按钮盒 44×54（≥44×44）。
// 位置由 CSS 的 bottom / left:50% 定（不写死像素坐标）；`--safe-float-top` 归 header 管，
// 这一条整块落在 header 之下的内容区里，天然避开状态栏（真机 inset 41px 也验过）。
//
// ── 图标：全部复用现有资产，没有新出图 ─────────────────────────────────
//   · 视频流    /perch/home.webp    —— 底栏「首页」那位 Q 版看板娘（挥手 8 帧精灵图）
//   · 创意工坊  /perch/studio.webp  —— 底栏「创意工坊」的 8 帧精灵图
//   · 我的      /perch/mine.webp    —— 底栏「我的」的 8 帧精灵图
//   三张都是 public/perch 里同一套 160×160 ×8 帧的横向精灵图（components/CharacterPerch
//   那份资产），这里只换播放方式：CharacterPerch 是"点一下演一次"，入口要的是**常驻的小动作**，
//   于是用 CSS 无限循环（动 1.15 s、歇 2.45 s，三颗错开相位）；
//   `prefers-reduced-motion` 下 animation 整条停掉，定在第 0 帧（见 index.css）。
// ★ 「视频流」这一颗按入口要求多画一层**手机机身**（纯 CSS，竖屏比例 18×33）：看板娘在手机
//   **后面**，头肩从机身上沿露出来，机身挡住她的下半身；屏幕里那点冷光 + ▶ 让她读成
//   "在放视频的手机"，而不是一台空手机。手机是纯 DOM，不额外占一张图、也不改精灵图。
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useNavigate } from "react-router";
import { useAuthState } from "../../../hooks/useAccount";
import { isRemoteMode } from "../../../data/account";
import { blockedForGuest } from "../../../data/guestGate";
import { showToast } from "../../../data/toast";
import { useEnterVerticalPage, type LobbyVerticalPath } from "./lobbyEntryReturn";

interface EntrySpec {
  key: "feed" | "workshop" | "me";
  to: LobbyVerticalPath;
  /** public/perch 下的 8 帧精灵图（160px 一格） */
  sprite: string;
  label: MessageDescriptor;
  /** 只有「视频流」要把看板娘放到手机机身后面 */
  phone: boolean;
}

/** 顺序 = 视觉顺序：视频流（这次转向的主角）→ 创意工坊 → 我的 */
const ENTRIES: readonly EntrySpec[] = [
  { key: "feed", to: "/", sprite: "/perch/home.webp", label: msg`视频流`, phone: true },
  { key: "workshop", to: "/workshop", sprite: "/perch/studio.webp", label: msg`创意工坊`, phone: false },
  { key: "me", to: "/me", sprite: "/perch/mine.webp", label: msg`我的`, phone: false },
];

export default function LobbyPortals() {
  const { t } = useLingui();
  const enter = useEnterVerticalPage();
  const navigate = useNavigate();
  // 三态：只有 "out" 才是"确定没登录"（冷启动水合中不弹登录页，见 hooks/useAccount）
  const auth = useAuthState();

  /**
   * 入口的 no-op 兜底（2026-11-29 主人补的要求：离线 / 未登录时不能白点）。
   *
   * ★ 正常情况下这三颗键永远有去处：大厅在 `/studio` 的登录墙后面，进来就是登录着的。
   *   但两种"点了像没反应"的状态仍然可能存在，入口这一下先把话说清楚：
   *   ① **会话在停留期间过期**（服务端 401 / 本机账号被清）→ 送登录页并把回跳地址带上；
   *      "我的"在未登录时虽然也画软提示，但用户要的是"点完知道发生了什么"，登录页比空页清楚。
   *   ② **离线**（本机账号模式 / 服务器不可达）→ 市场里"别人分享的卡"要服务端才有，
   *      "我的"看到的是本机数据：照旧能进（两页各有自己的离线空态），但先在入口上说明白，
   *      免得进去看到空列表以为坏了。这条 toast 挂在 App 根上，跳页之后仍然可见。
   * ★ 在线且登录着（绝大多数）→ 一句话都不多说，直接走。
   */
  const go = (entry: EntrySpec) => {
    const label = t(entry.label);
    // ★ 游客（2026-11-29 主人收紧权限：「游客只能点击手机入口去浏览视频」）：
    //   这一排里**只有手机入口（视频流）能点**。创意工坊是造内容 / 逛市场的地方，点了弹升级卡；
    //   「我的」仍然进得去 —— 那一页只读（自己的资料、草稿、关注列表都拦着写操作），
    //   而且游客的升级横幅就住在那里（判据只有 blockedForGuest 一处，不在这里另判身份）。
    if (entry.key === "workshop" && blockedForGuest("workshop")) return;
    if (auth === "out") {
      showToast(t`先登录再进「${label}」`, 3200);
      navigate(`/login?next=${encodeURIComponent(entry.to)}`);
      return;
    }
    // 离线提示只给「创意工坊 / 我的」：视频流离线也能看（本机种子 / 缓存），不该多一句话
    if (!isRemoteMode() && entry.key !== "feed") {
      showToast(
        entry.key === "workshop"
          ? t`离线：别人分享的卡暂时看不到，「我的仓库」照常能进`
          : t`离线：现在看到的是本机账号，作品与余额只在这台设备上`,
        3600,
      );
    }
    enter(entry.to);
  };

  return (
    <div className="lobby-ventry-row" data-lobby-portals role="group" aria-label={t`去竖屏页面`}>
      <div className="lobby-ventry-strip">
        {ENTRIES.map((entry) => {
          const label = t(entry.label);
          return (
            <button
              key={entry.key}
              type="button"
              data-lobby-entry={entry.key}
              data-portal={entry.key}
              onClick={() => go(entry)}
              title={label}
              aria-label={label}
              className={`lobby-ventry ${entry.phone ? "is-phone" : ""}`}
            >
              <span aria-hidden className="lobby-ventry-art">
                <span className="lobby-ventry-sprite" style={{ backgroundImage: `url(${entry.sprite})` }} />
                {entry.phone && (
                  <span className="lobby-ventry-phone">
                    <span className="lobby-ventry-play" />
                  </span>
                )}
              </span>
              <span className="lobby-ventry-label">{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
