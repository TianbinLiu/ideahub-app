// 对对碰的**胜者卡**（2026-12-01 双端验收，缺陷 3）：6 段打完 / 房间判结束后摆出来的那一块。
//
// ★ 为什么新开一块而不是复用 RoundResultPanel：那一块是经典局的结算屏（血量 / 扣血 / 淘汰 /
//   收尾面板），对对碰没有这三样；GameLayer 也从没把它挂到 duel 上（`!duelMode` 那道闸）。
//   这一块只回答一个问题："这一局谁赢了、多少分"，看完按底带那颗「🏁 返回大厅」走。
// ★★ 一个数都不在这里算：排行 / 名次 / 同分规则全走 `view.leaderboardViewOf` —— 与实时排行榜
//   （ui/LeaderboardWindow）**同一个取数入口、同一本账**（单机 = rules 记的 phaseScores，
//   联机 = 服务端下发的 phaseScores 全量替换进来的那一份）。并列时写「并列第 1」，
//   判据就是那本账里的竞赛名次（rank === 1 有几个人），不另判一次分数。
// ★ UI 语言沿用对局 A/B/C：不铺面板底，靠 1px 铜线（.game-seam）+ 衬线标题（.lobby-serif）+
//   压印铜牌（.game-plate）+ 名次印（.game-seal）分层；字色与排行榜同一套。
import { Trans } from "@lingui/react/macro";
import { isDuel } from "../duel/duelGame";
import { useGame } from "../store";
import { leaderboardViewOf } from "../view";

export default function DuelWinnerCard() {
  const state = useGame((s) => s.state);
  const online = useGame((s) => s.online);
  const settlement = useGame((s) => s.onlineSettlement);
  if (!state || !isDuel(state) || state.phase !== "over") return null;

  // 与排行榜同一份取数（含名次 / 累计段分）；没有账本 = 这一局没有可念的分数，整块不摆
  const board = leaderboardViewOf({ state, online: Boolean(online), settlement });
  if (!board) return null;
  const top = board.rows.filter((row) => row.rank === 1);
  if (top.length === 0) return null;
  const tied = top.length > 1;
  const names = top.map((row) => board.nameOf(row.playerId)).join("、");

  return (
    <div
      data-duel-winner-card
      data-duel-winner-tied={tied ? "1" : undefined}
      className="pointer-events-none absolute inset-x-0 top-[15%] z-20 flex justify-center px-2"
    >
      <div className="ingame-rise w-full max-w-[26rem] text-[#f2e7d2]">
        {/* 上沿铜线：整块不铺底，只靠这道线与下面那道把内容框成一张"卡" */}
        <div className="game-seam" />
        <div className="flex items-center gap-3 px-2 py-2">
          <span className="game-seal is-lit" aria-hidden>
            {tied ? "=" : "1"}
          </span>
          <div className="min-w-0 flex-1">
            <div className="lobby-serif truncate text-[14px] font-bold leading-none tracking-[0.18em] text-[#f0e2c6]">
              <Trans>🏁 本局结束</Trans>
            </div>
            <div className="mt-1.5 flex min-w-0 items-baseline gap-2">
              <span className="flex-none text-[8px] leading-none tracking-[0.16em] text-[#d8b26a]">
                {tied ? <Trans>并列第 1</Trans> : <Trans>第 1 名</Trans>}
              </span>
              <span
                data-duel-winner-name
                className="min-w-0 truncate text-[13px] font-semibold leading-none text-[#f7e3ae]"
              >
                {names}
              </span>
            </div>
          </div>
          <div className="flex flex-none flex-col items-end gap-1">
            <span
              data-duel-winner-score
              className="game-plate is-lit game-num text-[15px] font-semibold"
            >
              {top[0].total}
            </span>
            <span className="text-[8px] leading-none tracking-[0.16em] text-[#a08a66]">
              <Trans>累计段分</Trans>
            </span>
          </div>
        </div>
        <div className="game-seam" />
      </div>
    </div>
  );
}
