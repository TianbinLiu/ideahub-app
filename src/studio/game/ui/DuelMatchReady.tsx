// 创意对对碰 · 匹配准备页（2026-11-29，阶段 3A）。
//
// 预选页按下「使用这套卡组」之后到这里：显示**当前卡组（可换）**、**模式 4 / 8 人**、**券数**，
// 主键「开始匹配」。
//
// ★★ 这一轮主键只做 UI + 跳转：按下之后**不发任何匹配请求**（duel 队列与对局下一轮接），
//   所以那个"跳转"落在同屏的「已经记下这一局」面板上，并如实写「队列下一轮接入」——
//   绝不假装在排队、也不拿经典对局的 match4/match8 队列顶替（那会真的配到人、开成一局经典对局）。
//   下一轮接队列时唯一要改的是 `startDuelSearch` 之后那一段：拿 `duelSnapshot` 去调
//   `api/game/rooms.findMatch({ mode: "duel4" | "duel8", deck })`，其余布局不动。
// ★ 券与经典对局是**同一套**（主人点名）：这里读的也是 `hooks/useGameTickets`，不另开一个"对对碰券"。
//   这台服务器没有券能力位时如实说「没读到券，按 token 出片」，不编一个数字出来。
// ★ 游客（主人 2026-11-29 收紧）：主键不 disabled —— 点下去由 `blockedForGuest("play")` 弹升级卡，
//   与经典大厅那颗铜主键同一条（disabled 的键点不出任何解释，看起来像坏了）。
// ★ 热区：4/8 两颗、换卡组、主键、取消全部 ≥44×44；横屏 864×360 下左右两列各占一边，中间留给 3D 窗。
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

/** 4 / 8 两颗模式键（与经典对局同一个默认 = 4 人）。 */
const SIZES: readonly MatchSize[] = [4, 8];

export default function DuelMatchReady({ guest }: { guest: boolean }) {
  const { t } = useLingui();
  useAccountVersion();
  const deckId = useLobby((s) => s.duelDeckId);
  const size = useLobby((s) => s.duelSize);
  const snapshot = useLobby((s) => s.duelSnapshot);
  const pickDuelSize = useLobby((s) => s.pickDuelSize);
  const startDuelSearch = useLobby((s) => s.startDuelSearch);
  const cancelDuelSearch = useLobby((s) => s.cancelDuelSearch);
  const backToDuelDeck = useLobby((s) => s.backToDuelDeck);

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
    startDuelSearch({ deckId: deckRow.deck.id, deckName: deckRow.deck.name, cardIds: deckRow.deck.cardIds.slice() });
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

  // ── 已经按下「开始匹配」：同屏的"已记下这一局"面板（队列下一轮接，先如实说清）──
  if (snapshot) {
    return (
      <div className="absolute inset-0" data-lobby-screen="duel-search">
        <div aria-hidden className="lobby-c-scrim pointer-events-none absolute inset-0 opacity-90" />
        <div className="absolute inset-0 flex items-center justify-center px-4">
          <div className="lobby-duel-search-card" data-lobby-duel-snapshot>
            <span className="lobby-eyebrow">
              <Trans>QUEUE · 创意对对碰</Trans>
            </span>
            <b className="lobby-serif mt-1 block text-[17px] leading-none tracking-wide text-[#f8efdd]">
              <Trans>已记下这一局</Trans>
            </b>
            <p className="mt-1 text-[10px] leading-snug text-[#d9c69c]" data-lobby-duel-snapshot-line>
              <Trans>
                {snapshot.deckName} · {snapshot.cardIds.length} 张 · {snapshot.size} 人局
              </Trans>
            </p>
            <p className="mt-1 text-[9px] leading-relaxed text-[#d98a74]">
              <Trans>匹配队列与 6 段对局下一轮接入：这一下没有发出匹配请求，也不会开成一局经典对局。</Trans>
            </p>
            <p className="mt-1 text-[9px] leading-relaxed text-[#9c8967]">
              {guest ? (
                <Trans>游客不能开局：真正接上队列后，这一下仍然要正式账号。</Trans>
              ) : (
                <Trans>卡组与人数按你按下键的那一刻记下；匹配期间改卡组不影响这一局。</Trans>
              )}
            </p>
            <div className="mt-2 flex items-center gap-2">
              <button type="button" onClick={cancelDuelSearch} className="lobby-ghost-btn flex h-11 items-center px-3">
                <Trans>取消</Trans>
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
            <Trans>券与经典对局同一套；队列本轮只到这一步，下一轮接入。</Trans>
          )}
        </p>
      </div>
    </div>
  );
}
