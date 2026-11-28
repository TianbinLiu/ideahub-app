// 实时排行榜小窗（2026-11-28 主人规格）——全民投票 / 点赞结束、这一期结算完就弹。
//
// ★ 主人点名的四件事：① 全员表态之后才弹（结算那一拍）；② 显示**当前累计分**排行；
//   ③ 可关闭；④ 关闭之后回桌面进下一阶段（单机 = 发利息 + 开下一期）。
// ★ 一分数都不在这里算：`scoreboardOf` 读 rules 记的 `state.phaseScores` 账本，
//   累计 / 名次 / 同分规则全在零依赖的 scoring.matchLeaderboardOf。
// ★ 为什么只在单机弹：联机局的本机 GameState.entries 只有自己那一条，服务端 RemoteSettlement
//   也不带"桌上角色卡 / 道具卡"这两个计分输入 —— 拿它拼一份累计分就是**伪造服务端数据**。
//   缺口与 TODO 写在 docs/game-scoring.md（服务端下发 phaseScores / cards 之后这里再开）。
// ★ 小窗立起来 / 收起只看 store.leaderboardOpen 一个布尔（settle 置真，nextRound / dismiss 置假）。
import { Trans } from "@lingui/react/macro";
import { playerName } from "../labels";
import { MATCH_PHASES } from "../scoring";
import { useGame } from "../store";
import { lastPhaseScoreOf, scoreboardOf } from "../view";

export default function LeaderboardWindow() {
  const open = useGame((s) => s.leaderboardOpen);
  const online = useGame((s) => s.online);
  const state = useGame((s) => s.state);
  const meId = useGame((s) => s.meId);
  if (!open || online || !state) return null;

  const rows = scoreboardOf(state);
  const last = lastPhaseScoreOf(state);
  const lastTotal = new Map((last?.entries ?? []).map((entry) => [entry.playerId, entry.total]));
  const closing = state.phase === "round-end";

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
              第 {last?.round ?? state.round} / {MATCH_PHASES} 期
            </Trans>
          </span>
          <span className="ml-auto text-[7px] tracking-[0.22em] text-[#a08a66]">
            <Trans>累计段分 = 已结算各期相加</Trans>
          </span>
        </div>

        {/* 排行：名次 / 谁 / 累计 / 本段 / 赞与票 / 卡数明细 */}
        <div className="mt-1 flex flex-col gap-[3px]">
          {rows.map((row) => {
            const mine = row.playerId === meId;
            return (
              <div
                key={row.playerId}
                data-leaderboard-row={row.playerId}
                className={`flex items-center gap-2 rounded px-1.5 py-[3px] ${mine ? "bg-[#d8b26a]/15" : "bg-white/[0.03]"}`}
              >
                <span className="game-num w-5 flex-none text-[10px] text-[#d8b26a]">#{row.rank}</span>
                <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-[#f7ecd8]">
                  {playerName(row.playerId)}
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
            {closing ? <Trans>关闭 · 回桌面（发利息）</Trans> : <Trans>关闭</Trans>}
          </button>
        </div>
      </div>
    </div>
  );
}
