// 大厅 → 三个竖屏页面的入口（2026-11-29，App 转向 阶段 1）。
//
// 摆在大厅（B 卡片桌游）内容区的**右上角**，header 那一排小键的正下方、票根的上面：
//   · 不挡 3D 的窗与月亮：窗洞在画面正中（约占高度 20%~80%），这一条贴右边缘、且在窗洞
//     竖带的右上外侧（横屏 788~902 CSS 宽下右沿 x ≈ 0.78W，窗洞右沿 ≈ 0.55W）；
//   · 不压黄铜主键（左下角那一颗）与右列票根（它从底往上，和这一条之间还隔着一大段）；
//   · 左列（三张厚卡 + 主键）本来就把高度吃满了，再往上加会顶到 header 标题，所以不放左列。
// ★ 为什么是"一排三个"而不是竖着排：横屏真机有效高只有 351 CSS（800×363 dp − p-1.5），
//   header 到票根顶之间只有约 100 px；三颗 44 高的竖排要 140+，一排 74 高才塞得下。
// ★ 热区：每颗 56×74（含下方文字），≥44×44；布局用 %/rem，不写死像素坐标。
// ★ 位置读的是内容区（MatchLobbyB 的 inset-0 同一块），而 header 自己已经吃掉了
//   `--safe-float-top` —— 所以这一条天然落在状态栏之下（真机 inset 41px 已验），
//   不要在这里再写一遍 env()（见 index.css 里 --safe-float-top 的说明）。
//
// 图标全部是**现有资产**，没有新出图：
//   · 视频流    /perch/home.webp    —— 底栏「首页」那位 Q 版看板娘（挥手 8 帧精灵图）
//   · 创意工坊  /perch/studio.webp  —— 底栏「创意工坊」的 8 帧精灵图
//   · 我的      /perch/mine.webp    —— 底栏「我的」的 8 帧精灵图
//   三张都是 public/perch 里同一套 160×160 ×8 帧的横向精灵图（components/CharacterPerch
//   那份资产），这里只换播放方式：CharacterPerch 是"点一下演一次"，入口要的是**常驻的小动作**，
//   于是用 CSS 无限循环（动 1.15 s、歇 2.45 s，一屏不至于三只同时蹦个不停）；
//   `prefers-reduced-motion` 下 animation 整条停掉，定在第 0 帧（见 index.css）。
// ★ 「视频流」这一颗按入口要求多画一层**手机机身**（纯 CSS，竖屏比例）：看板娘在手机**后面**，
//   头肩从机身上沿露出来，机身挡住她的下半身；屏幕里那点冷光 + ▶ 让她读成"在放视频的手机"，
//   而不是一台空手机。手机是纯 DOM，不额外占一张图、也不改精灵图。
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useNavigate } from "react-router";
import { useAuthState } from "../../../hooks/useAccount";
import { isRemoteMode } from "../../../data/account";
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

export default function LobbyEntries() {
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
    if (auth === "out") {
      showToast(t`先登录再进「${label}」`, 3200);
      navigate(`/login?next=${encodeURIComponent(entry.to)}`);
      return;
    }
    if (!isRemoteMode()) {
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
    <div className="lobby-ventry-row" data-guide="lobby-vertical">
      <span className="lobby-eyebrow lobby-ventry-cap">
        <Trans>去竖屏页面</Trans>
      </span>
      <div className="lobby-ventry-strip">
        {ENTRIES.map((entry) => {
          const label = t(entry.label);
          return (
            <button
              key={entry.key}
              type="button"
              data-lobby-entry={entry.key}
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
