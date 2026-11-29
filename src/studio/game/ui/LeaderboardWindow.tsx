// 实时排行榜小窗（2026-11-28 主人规格；2026-11-29 `feat/ui-topbar-leaderboard` 按 HUD 语言重做）。
//
// ★ 主人点名的四件事：① 全员表态之后才弹（结算那一拍）；② 显示**当前累计分**排行；
//   ③ 可关闭；④ 关闭之后回桌面进下一阶段（单机 = 发利息 + 开下一期）。
// ★ 一分数都不在这里算：`view.leaderboardViewOf` 读账本（单机是 rules 记的、联机是服务端下发的
//   `settlement.phaseScores` 全量替换进来的同一格），累计 / 名次 / 同分规则全在零依赖的
//   scoring.matchLeaderboardOf。
// ★★ 联机也弹（2026-11-28 接服务端 PR #164）：闸门是**一本账**，不是 `online` 标志 ——
//   `state.phaseScores` 有账本就弹（判据在 phaseLedger.leaderboardPhasesOf，view 里过一道）。
//   老服务端没有 `phaseScores` → 没有账本 → 这一层什么都不渲染，下面原样是旧的联机结算屏。
//   组件里**不许**再写 `if (online) return null`：那就是第二把尺，线上只表现为"联机永远不弹"。
// ★ 小窗立起来 / 收起只看 store.leaderboardOpen 一个布尔（结算置真、nextRound / dismiss 置假）。
//
// ★★ 2026-11-29 重做（主人第 2 条修正："排行榜窗口 UI 改成与当前对局 UI 同风格"）：
//   上一版是旧样式（圆角面板 + 不透明底 + 整行色块）。现在按对局 HUD 的语言重画 ——
//   · A 骨架（ui/GameHud 与 index.css 对局那一段）：**不铺面板底**、结构只靠 1px 铜线、
//     留白与字号分层（标题 15px 衬线 / 名字 12px / 数字 11~13px 窄字 / 标签 8px 字距）；
//   · B 的压印铜牌（index.css `.game-seal` / `.game-plate`）：名次印 + 累计分牌；
//   · C 的缝线分隔（`.game-seam`）：行与行之间一道"中间实、两端虚"的缝，不用色块；
//   · 自己的那一行**高亮但不加色块**：左边一道 2px 亮铜线（`.game-mine-thread`）+ 名字提亮 + 一枚「我」；
//   · 标题用已嵌入的衬线字体（`.lobby-serif` = Lobby Serif SC），段号（第 N/6 段）作副标题；
//   · 关闭键 44×44（手指命中区下限），文案在页脚（"关闭 = 回桌面（发利息）"）。
//   整块底下只有遮罩（bg-black/60）：再套一块深色圆角板就是"两个面板叠着"，那正是旧样式。
import { Trans, useLingui } from "@lingui/react/macro";
import { duelSegmentOf, isDuel } from "../duel/duelGame";
import { MATCH_PHASES } from "../scoring";
import { segmentNoOf } from "../rules";
import { useGame } from "../store";
import { leaderboardViewOf } from "../view";

/** 头像占位：名字的第一个字压在铜圈里（本局没有逐人立绘，Q 版官方头像只用于「我的」页）。 */
function SeatMark({ name }: { name: string }) {
  const initial = name.trim().slice(0, 1) || "?";
  return (
    <span
      aria-hidden
      className="lobby-serif flex h-5 w-5 flex-none items-center justify-center rounded-full border border-[#d8b26a]/45 bg-[#221a10] text-[10px] leading-none text-[#f0e2c6]"
      style={{ boxShadow: "inset 0 1px 0 rgb(255 226 170 / 0.16), inset 0 -1px 0 rgb(0 0 0 / 0.5)" }}
    >
      {initial}
    </span>
  );
}

export default function LeaderboardWindow() {
  const { t } = useLingui();
  const open = useGame((s) => s.leaderboardOpen);
  const online = useGame((s) => s.online);
  const state = useGame((s) => s.state);
  const settlement = useGame((s) => s.onlineSettlement);
  /** 单机是座位 id（me），联机是服务端账号 id —— 高亮"我"那一行按当前模式取 */
  const meId = useGame((s) => s.meId);
  if (!state) return null;
  // 唯一闸门 + 唯一取数（有账本才返回；老服务端 / 还没结算 = null）
  const view = leaderboardViewOf({ state, online: Boolean(online), settlement });
  if (!open || !view) return null;

  const { rows, last, nextRoundOnClose, nameOf } = view;
  const myRowId = online ? online.myUserId : meId;
  // ★ 2026-11-28（事件回合）：账本里记的是**回合号**（单机 3~8；联机是服务端回合号），
  //   这里念的是**段号**（1~6）——段号只从 rules.segmentNoOf 取；事件回合没有段号，退回总段数。
  // ★ 2026-11-29（阶段 3B）：对对碰的回合号**就是**段号（没有事件回合），判据在 duelSegmentOf 一处。
  const duelMode = isDuel(state);
  const segmentNo = duelMode ? duelSegmentOf(state) : segmentNoOf(last?.round ?? state.round) || MATCH_PHASES;

  return (
    // ★ 遮罩 80%：这一块**自己不铺底**（A 骨架），可读性全靠遮罩把 3D / 结算面板压下去 ——
    //   60% 时背景那张事件卡的字会从行与行之间透出来，看着像两页叠在一起。
    <div data-leaderboard className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center bg-black/80 p-2">
      {/* ★ 整块不铺底：标题 / 行 / 页脚都直接落在遮罩上，只有三道线（抬头下沿 / 列头下沿 / 页脚）区隔 */}
      <div className="ingame-rise flex max-h-full w-full max-w-[36rem] flex-col text-[#f2e7d2]">
        {/* ── 抬头：衬线标题 + 段号副标题；右上角 44×44 关闭键 ── */}
        <div className="game-hairline flex items-start gap-3 px-1.5 pb-1.5">
          <div className="min-w-0 flex-1">
            <h2 className="lobby-serif truncate text-[15px] font-bold leading-none tracking-[0.18em] text-[#f0e2c6]">
              <Trans>实时排行榜</Trans>
            </h2>
            <div className="mt-1 flex min-w-0 items-baseline gap-2">
              <span className="game-num flex-none text-[10px] leading-none tracking-[0.16em] text-[#d8b26a]">
                <Trans>
                  第 {segmentNo} / {MATCH_PHASES} 段
                </Trans>
              </span>
              <span className="truncate text-[8px] leading-none tracking-[0.18em] text-[#a08a66]">
                <Trans>累计段分 = 已结算各期相加</Trans>
              </span>
            </div>
          </div>
          <button
            type="button"
            data-leaderboard-close
            aria-label={t`关闭`}
            onClick={() => useGame.getState().dismissLeaderboard()}
            className="game-chip h-11 w-11 flex-none text-[14px] leading-none"
          >
            ✕
          </button>
        </div>

        {/* ── 列头：与行同一套网格（名次 26 / 名字 1fr / 本段 52 / 累计 62） ── */}
        <div className="grid grid-cols-[26px_1fr_52px_62px] items-center gap-2 px-1.5 pt-1 pb-1 text-[8px] leading-none tracking-[0.22em] text-[#a08a66]">
          <span data-game-lb-head="rank">
            <Trans>名次</Trans>
          </span>
          <span data-game-lb-head="player">
            <Trans>玩家</Trans>
          </span>
          <span data-game-lb-head="delta" className="text-right">
            <Trans>本段</Trans>
          </span>
          <span data-game-lb-head="total" className="pr-2 text-right">
            <Trans>累计</Trans>
          </span>
        </div>
        <div className="game-seam" />

        {/* ── 排行：一行一个人，行间是 C 的缝线（窄屏 8 人时这一段自己滚） ── */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {rows.map((row, index) => {
            const mine = row.playerId === myRowId;
            const name = nameOf(row.playerId);
            return (
              <div key={row.playerId}>
                {index > 0 && <div className="game-seam" />}
                <div
                  data-leaderboard-row={row.playerId}
                  data-leaderboard-mine={mine ? "1" : undefined}
                  className="relative grid grid-cols-[26px_1fr_52px_62px] items-center gap-2 py-[5px] pl-2.5 pr-1.5"
                >
                  {/* 自己那一行：左边一道亮铜线（高亮但不加色块 —— 主人点名） */}
                  {mine && <span aria-hidden className="game-mine-thread" />}
                  <span
                    className={`game-seal ${mine || row.rank === 1 ? "is-lit" : ""}`}
                    aria-label={`#${row.rank}`}
                  >
                    {row.rank}
                  </span>
                  <span className="flex min-w-0 items-center gap-1.5">
                    <SeatMark name={name} />
                    <span
                      className={`min-w-0 truncate text-[12px] font-semibold leading-none ${
                        mine ? "text-[#f7e3ae]" : "text-[#f7ecd8]"
                      }`}
                    >
                      {name}
                    </span>
                    {mine && name.trim() !== t`我` && (
                      <span className="flex-none text-[8px] leading-none tracking-[0.14em] text-[#f7e3ae]">
                        <Trans>我</Trans>
                      </span>
                    )}
                  </span>
                  <span
                    data-leaderboard-delta
                    className="game-num text-right text-[11px] leading-none text-[#e8cf9a]"
                  >
                    {row.lastPhaseTotal > 0 ? `+${row.lastPhaseTotal}` : "—"}
                  </span>
                  <span
                    data-leaderboard-total
                    className={`game-plate mr-0.5 ${mine ? "is-lit" : ""}`}
                    data-leaderboard-score={row.playerId}
                  >
                    {row.total}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* ── 页脚：规则一句 + 关闭键是什么意思（键本身在抬头右上角，44×44） ── */}
        <div className="pt-1">
          <div className="game-seam" />
          <div className="flex items-center gap-2 px-1.5 pt-1">
            <span className="min-w-0 flex-1 text-[8px] leading-snug tracking-[0.06em] text-[#a08a66]">
              <Trans>同分同名次；顺序按票、赞、座位定死（同一局永远同一张榜）。</Trans>
            </span>
            <span className="flex-none text-[8px] leading-none tracking-[0.14em] text-[#d8b26a]">
              {duelMode ? (
                state.phase === "round-end" ? (
                  <Trans>关闭 · 下一段</Trans>
                ) : (
                  <Trans>关闭</Trans>
                )
              ) : nextRoundOnClose ? (
                <Trans>关闭 · 回桌面（发利息）</Trans>
              ) : (
                <Trans>关闭</Trans>
              )}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
