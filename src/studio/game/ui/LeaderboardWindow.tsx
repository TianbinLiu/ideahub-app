// 实时排行榜小窗（2026-11-28 主人规格）——全民投票 / 点赞结束、这一期结算完就弹。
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
import { Trans } from "@lingui/react/macro";
import { MATCH_PHASES } from "../scoring";
import { segmentNoOf } from "../rules";
import { useGame } from "../store";
import { leaderboardViewOf } from "../view";

export default function LeaderboardWindow() {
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
  const lastTotal = new Map((last?.entries ?? []).map((entry) => [entry.playerId, entry.total]));
  const myRowId = online ? online.myUserId : meId;
  // ★ 2026-11-28（事件回合）：账本里记的是**回合号**（单机 3~8；联机是服务端回合号），
  //   这里念的是**段号**（1~6）——段号只从 rules.segmentNoOf 取；事件回合没有段号，退回总段数。
  const segmentNo = segmentNoOf(last?.round ?? state.round) || MATCH_PHASES;

  return (
    <div data-leaderboard className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center bg-black/55 p-2">
      <div className="ingame-rise w-full max-w-[34rem] rounded border border-[#d8b26a]/45 bg-[#0d0b08]/95 p-2 text-[#f2e7d2] shadow-[0_10px_40px_rgb(0_0_0/0.7)]">
        {/* 抬头：衬线标题 + 第几期 + 累计口径 */}
        <div className="flex items-baseline gap-2 pb-1" style={{ borderBottom: "1px solid rgb(216 178 106 / 0.32)" }}>
          <span className="lobby-serif text-[13px] font-bold tracking-[0.14em] text-[#f0e2c6]">
            <Trans>实时排行榜</Trans>
          </span>
          <span className="game-num text-[9px] text-[#d8b26a]">
            <Trans>
              第 {segmentNo} / {MATCH_PHASES} 段
            </Trans>
          </span>
          <span className="ml-auto text-[7px] tracking-[0.22em] text-[#a08a66]">
            <Trans>累计段分 = 已结算各期相加</Trans>
          </span>
        </div>

        {/* 排行：名次 / 谁 / 累计 / 本段 / 赞与票 / 卡数明细 */}
        <div className="mt-1 flex flex-col gap-[3px]">
          {rows.map((row) => {
            const mine = row.playerId === myRowId;
            return (
              <div
                key={row.playerId}
                data-leaderboard-row={row.playerId}
                className={`flex items-center gap-2 rounded px-1.5 py-[3px] ${mine ? "bg-[#d8b26a]/15" : "bg-white/[0.03]"}`}
              >
                <span className="game-num w-5 flex-none text-[10px] text-[#d8b26a]">#{row.rank}</span>
                <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-[#f7ecd8]">
                  {nameOf(row.playerId)}
                  {mine && (
                    <span className="ml-1 rounded bg-[#d8b26a] px-1 text-[7px] font-bold text-ink">
                      <Trans>我</Trans>
                    </span>
                  )}
                </span>
                <span className="game-num flex-none text-right text-[8px] text-[#a08a66]">
                  <Trans>
                    {row.roles} 人物 · {row.items} 道具
                  </Trans>
                </span>
                <span className="game-num w-14 flex-none text-right text-[9px] text-[#cbbfa8]">
                  ♥ {row.likes} ◆ {row.votes}
                </span>
                <span className="game-num w-12 flex-none text-right text-[9px] text-[#cbbfa8]" data-leaderboard-delta>
                  {lastTotal.get(row.playerId) !== undefined ? `+${lastTotal.get(row.playerId)}` : "—"}
                </span>
                <span className="game-num w-14 flex-none text-right text-[12px] font-semibold text-[#f7e3ae]" data-leaderboard-total>
                  {row.total}
                </span>
              </div>
            );
          })}
        </div>

        <div className="mt-1 flex items-center gap-2 pt-1" style={{ borderTop: "1px solid rgb(216 178 106 / 0.22)" }}>
          <span className="text-[7.5px] leading-snug text-[#a08a66]">
            <Trans>同分同名次；顺序按票、赞、座位定死（同一局永远同一张榜）。</Trans>
          </span>
          <button type="button" data-leaderboard-close className="game-primary ml-auto flex-none" onClick={() => useGame.getState().dismissLeaderboard()}>
            {nextRoundOnClose ? <Trans>关闭 · 回桌面（发利息）</Trans> : <Trans>关闭</Trans>}
          </button>
        </div>
      </div>
    </div>
  );
}
