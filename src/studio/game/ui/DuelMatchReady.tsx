// 创意对对碰 · 匹配准备页（2026-11-29，阶段 3A 做门面；阶段 3B 接上对局）。
//
// 预选页按下「使用这套卡组」之后到这里：显示**当前卡组（可换）**、**模式 4 / 8 人**、**券数**，
// 主键「开始匹配」。
//
// ★★ 阶段 3B（2026-11-29）：主键**真的开局**了 —— 但开的是**本机 AI 对局**（4 / 8 人，AI 补位）：
//   `ui/startFromLobby.startDuelFromLobby` → `game/store.startDuelGame` → 6 段、每段抽 5 张手牌。
//   **服务端队列与 `rules:"duel"` 的联机对局下一轮接**（清单见 docs/duel-mode.md §9.6），
//   所以这一轮不调用 `lobbyStore.startDuelSearch`（那条路只记快照，留给下一轮的队列）。
//   按钮下面那句如实写"这一轮在机上直接与 AI 对手开局"，不假装在排队、也不拿经典对局的
//   match4/match8 队列顶替（那会真的配到人、开成一局经典对局）。
// ★ 券与经典对局是**同一套**（主人点名）：这里读的也是 `hooks/useGameTickets`，不另开一个"对对碰券"。
//   这台服务器没有券能力位时如实说「没读到券，按 token 出片」，不编一个数字出来。
// ★ 游客（主人 2026-11-29 收紧）：主键不 disabled —— 点下去由 `blockedForGuest("play")` 弹升级卡，
//   与经典大厅那颗铜主键同一条（disabled 的键点不出任何解释，看起来像坏了）。
// ★ 热区：4/8 两颗、换卡组、主键、取消全部 ≥44×44；横屏 864×360 下左右两列各占一边，中间留给 3D 窗。
import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { myCards, myDecks } from "../../../data/account";
import { useAccountVersion } from "../../../hooks/useAccount";
import { useGameTickets } from "../../../hooks/useGameTickets";
import { blockedForGuest } from "../../../data/guestGate";
import { resetDayOf } from "../../../data/gameTicketRules";
import type { MatchSize } from "../lobby";
import { useLobby } from "../lobbyStore";
import { duelDeckOf, validateDuelDeck } from "../duel/draft";
import { duelDeckIssueText } from "../duel/duelReasons";
import { startDuelFromLobby } from "./startFromLobby";

/** 4 / 8 两颗模式键（与经典对局同一个默认 = 4 人）。 */
const SIZES: readonly MatchSize[] = [4, 8];

export default function DuelMatchReady({ guest }: { guest: boolean }) {
  const { t } = useLingui();
  useAccountVersion();
  const deckId = useLobby((s) => s.duelDeckId);
  const size = useLobby((s) => s.duelSize);
  const pickDuelSize = useLobby((s) => s.pickDuelSize);
  const backToDuelDeck = useLobby((s) => s.backToDuelDeck);
  /** 开局没起来：原因在 store 的 rejection（大厅不收），这里只标一句"没开起来" */
  const [failed, setFailed] = useState(false);

  const ticket = useGameTickets();
  const showTickets = ticket.mode === "ticket" || ticket.mode === "empty";
  const ticketLeft = ticket.tickets?.left ?? 0;
  const ticketLimit = ticket.tickets?.limit ?? 0;
  const ticketPerGen = ticket.tickets?.perGeneration ?? 1;
  const resetDay = resetDayOf(ticket.tickets?.nextResetAt ?? "");

  // 当前卡组：store 里那一个（预选页放行时已经确保它合法；这里再验一次，防"选完卡组又回去删了卡"）
  const cards = myCards();
  const metas = cards.map((c) => ({ id: c.id, type: c.type }));
  const deckRow = myDecks()
    .map((d) => {
      const deck = duelDeckOf(d);
      return { deck, check: validateDuelDeck(deck, metas) };
    })
    .find((row) => row.deck.id === deckId) ?? null;

  const start = () => {
    // ★ 游客：这一下就是"游玩"（开局前的最后一步），弹升级卡；不发任何东西
    if (blockedForGuest("play")) return;
    if (!deckRow || !deckRow.check.ok) return;
    // 阶段 3B：这一轮是**本机 AI 对局**（服务端 duel 队列下一轮接），开局直接进对局层
    if (!startDuelFromLobby({ deckId: deckRow.deck.id, deckName: deckRow.deck.name, cardIds: deckRow.deck.cardIds.slice(), size })) {
      setFailed(true);
    }
  };

  /** 券那一格（游客 / 有券 / 没读到三种说法）。 */
  const ticketLine = guest ? (
    <button
      type="button"
      onClick={() => blockedForGuest("tickets")}
      data-guest-locked="tickets"
      className="lobby-ticket-line h-11 w-full text-left"
      title={t`游戏券要正式账号：游客不发放游戏券（点一下看怎么升级）`}
    >
      <span aria-hidden>🔒</span>
      <Trans>券：要正式账号</Trans>
    </button>
  ) : showTickets ? (
    <p className="lobby-ticket-line" data-lobby-duel-tickets={ticketLeft} title={t`游戏券：每月 ${ticketLimit} 张，出片扣 ${ticketPerGen} 张、不扣 token（${resetDay} 号刷新）`}>
      <span aria-hidden>🎟</span>
      <Trans>
        券 {ticketLeft} / {ticketLimit} 张
      </Trans>
      <em>
        <Trans>与经典对局同一套</Trans>
      </em>
    </p>
  ) : (
    <p className="lobby-ticket-line" data-lobby-duel-tickets="unknown">
      <span aria-hidden>🎟</span>
      <Trans>没读到券 · 出片按 token 扣</Trans>
    </p>
  );

  // ── 开局没起来：留在这一屏说清楚（大厅没收掉，rejection 由 Lobby 摆出来）──
  if (failed) {
    return (
      <div className="absolute inset-0" data-lobby-screen="duel-start-failed">
        <div aria-hidden className="lobby-c-scrim pointer-events-none absolute inset-0 opacity-90" />
        <div className="absolute inset-0 flex items-center justify-center px-4">
          <div className="lobby-duel-search-card" data-lobby-duel-start-failed>
            <span className="lobby-eyebrow">
              <Trans>START · 创意对对碰</Trans>
            </span>
            <b className="lobby-serif mt-1 block text-[17px] leading-none tracking-wide text-[#f8efdd]">
              <Trans>这一局没开起来</Trans>
            </b>
            <p className="mt-1 text-[10px] leading-snug text-[#d9c69c]">
              <Trans>原因在下面那条红字里（卡组 / 卡片库 / 人数）。改好再按一次「开始匹配」。</Trans>
            </p>
            <div className="mt-2 flex items-center gap-2">
              <button type="button" onClick={() => setFailed(false)} className="lobby-ghost-btn flex h-11 items-center px-3">
                <Trans>再试一次</Trans>
              </button>
              <button type="button" onClick={backToDuelDeck} className="lobby-ghost-btn flex h-11 items-center px-3">
                <Trans>换一套卡组</Trans>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="absolute inset-0" data-lobby-screen="duel-match">
      {/* ── 左列：当前卡组（可换）────────────────────────────────────── */}
      <div className="absolute bottom-3 left-3 z-[2] flex w-[min(17.5rem,33vw)] flex-col">
        <span className="lobby-eyebrow">
          <Trans>我的卡组</Trans>
        </span>
        <div className="lobby-hand mt-0.5 leading-none">
          <Trans>就这一套？</Trans>
        </div>
        <div data-guide="duel-deck-current" className="lobby-card-b mt-1.5 flex min-h-[64px] items-center gap-2 px-2.5 py-2">
          <span aria-hidden className="lobby-seal">
            🎴
          </span>
          <span className="min-w-0 flex-1">
            <b className="block truncate">{deckRow?.deck.name ?? t`还没有选卡组`}</b>
            {deckRow ? (
              <em className="block truncate tabular-nums">
                <Trans>
                  {deckRow.check.counts.total} 张 · 人物 {deckRow.check.counts.character} / 场景 {deckRow.check.counts.scene} / 道具{" "}
                  {deckRow.check.counts.prop}
                </Trans>
              </em>
            ) : (
              <em className="block truncate">
                <Trans>回卡组预选页挑一套</Trans>
              </em>
            )}
          </span>
          {deckRow && (
            <span className={`lobby-deck-verdict flex-none ${deckRow.check.ok ? "is-ok" : "is-bad"}`}>
              {deckRow.check.ok ? <Trans>合法 ✓</Trans> : <Trans>不合规</Trans>}
            </span>
          )}
        </div>
        {deckRow && !deckRow.check.ok && (
          <p className="mt-1 text-[9px] leading-snug text-[#d98a74]" data-lobby-duel-deck-blocked>
            {duelDeckIssueText(deckRow.check.issues[0])}
          </p>
        )}
        <button type="button" onClick={backToDuelDeck} className="lobby-ghost-btn mt-1.5 flex h-11 items-center justify-center gap-1.5">
          <span aria-hidden>‹</span>
          <Trans>换一套卡组</Trans>
        </button>
        <p className="lobby-note mt-1.5 leading-snug">
          <Trans>一局 6 段，每段从这套卡里抽 5 张；第 1 段固定 1 场景 + 2 人物 + 2 道具。</Trans>
        </p>
      </div>

      {/* ── 右列：模式 / 券 / 主键（票根样式，与大厅 B 案同一套）────────────── */}
      <div className="absolute bottom-2 right-3 z-[2] flex w-[min(14.75rem,30vw)] flex-col gap-1">
        <div className="lobby-ticket" data-guide="duel-size">
          <div className="flex items-baseline justify-between">
            <span className="lobby-ticket-h">
              <Trans>匹配模式</Trans>
            </span>
            <span className="lobby-ticket-no">
              <Trans>MODE · 2 种</Trans>
            </span>
          </div>
          <div aria-hidden className="lobby-ticket-dash" />
          <div className="flex gap-1" role="group" aria-label={t`选人数`}>
            {SIZES.map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={size === n}
                data-lobby-duel-size={n}
                onClick={() => pickDuelSize(n)}
                className={`lobby-duel-size ${size === n ? "is-on" : ""}`}
              >
                <b>{n}</b>
                <em>
                  <Trans>人</Trans>
                </em>
              </button>
            ))}
          </div>
          {ticketLine}
        </div>

        <button
          type="button"
          data-guide="duel-start"
          data-lobby-duel-start
          data-guest-locked={guest ? "play" : undefined}
          onClick={start}
          disabled={!deckRow || !deckRow.check.ok}
          title={guest ? t`游客不能开局：这一下要正式账号（点它看怎么升级）` : undefined}
          className={`lobby-brass-cta flex h-12 w-full items-center justify-between px-3 disabled:opacity-40 ${guest ? "opacity-70" : ""}`}
        >
          <span className="truncate">
            {guest && (
              <span aria-hidden className="mr-1">
                🔒
              </span>
            )}
            <Trans>开始匹配</Trans>
          </span>
          <span aria-hidden className="lobby-brass-go">
            →
          </span>
        </button>
        <p className="lobby-note text-center leading-snug">
          {!deckRow || !deckRow.check.ok ? (
            <Trans>卡组还不能用：回预选页改好再来</Trans>
          ) : guest ? (
            <Trans>游客不能开局：这一下要正式账号（点它看怎么升级）。</Trans>
          ) : (
            <Trans>券与经典对局同一套。这一轮在机上直接与 AI 对手开局（服务端队列下一轮接入）。</Trans>
          )}
        </p>
      </div>
    </div>
  );
}
