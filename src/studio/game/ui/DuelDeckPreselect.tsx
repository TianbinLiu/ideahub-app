// 创意对对碰 · 卡组预选页（2026-11-29，阶段 3A）。
//
// 参照《游戏王：大师决斗》的预选卡组页：**左列 = 我的卡组列表（+ 新建卡组）**，**右列 = 这一套的
// 卡组内容（人物 / 场景 / 道具分组 + 张数统计 + 违规原因）+ 抽牌预览 + 选卡**，右下角主键
// 「使用这套卡组」→ 匹配准备页。
//
// ★ 规矩只有一份：张数 / 卡种下限 / 重复 / 失效卡 / 不参与的卡全问 `duel/draft.validateDuelDeck`
//   （零依赖、构建里 check-game-duel 跑正反例）。这一页只负责把原因码翻成人话（duel/duelReasons）
//   并决定主键灰不灰 —— 不在这里重写 40 / 50 / 3 / 1 这些数。
// ★ 卡组是账号库（`data/account.myDecks`）的**同一份**：选卡 = `updateDeck` 写回（本地立刻生效、
//   远端排队同步），新建 = `createDeck`。不另造一份"对对碰卡组"数据。
// ★ 抽牌预览：种子 = `draftSeedOf(deck.id)`，所以同一套卡组每次看都是同一份顺序（人不会怀疑自己看错了）。
//   它是**预览**，不是这一局真正的发牌（真发牌下一轮接，种子会带上房号 + 座位）。
// ★ 游客：只读（能切卡组 / 看预览 / 进匹配准备页；新建与选卡不可用）。判据在入口那一排按钮上，
//   不动 data/guestGate（那是"游玩"的闸，这一页不游玩）。
// ★ 热区：卡组行 / 页签 / 选卡格 / 主键全部 ≥44×44（选卡缩略图那一格 44×44 是热区，卡面是 34px）。
import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import TarotCard, { TYPE_GLYPH } from "../../../components/TarotCard";
import { createDeck, myCards, myDecks, updateDeck } from "../../../data/account";
import { useAccountVersion } from "../../../hooks/useAccount";
import { CARD_TYPE_SHORT } from "../../../types";
import { createRng } from "../rules";
import { useLobby } from "../lobbyStore";
import {
  drawDuelDraft,
  draftKindCounts,
  draftSeedOf,
  DUEL_DECK_MAX_CARDS,
  DUEL_DECK_MIN_CARDS,
  DUEL_FALLBACK_KINDS,
  duelDeckOf,
  duelKindOf,
  validateDuelDeck,
  type DuelCardKind,
  type DuelDeck,
} from "../duel/draft";
import { duelDeckIssueShort, duelDeckIssueText, duelFallbackName, duelKindHint } from "../duel/duelReasons";

/** 右列三个页签（卡组内容 / 抽牌预览 / 选卡）。 */
type Tab = "content" | "preview" | "pick";
const TABS: readonly Tab[] = ["content", "preview", "pick"];
/** 分组顺序 = 玩法里的顺序：先人能站上桌，再定地点，最后才是装备。 */
const KINDS: readonly DuelCardKind[] = ["character", "scene", "prop"];

interface DeckRow {
  deck: DuelDeck;
  check: ReturnType<typeof validateDuelDeck>;
}

export default function DuelDeckPreselect({ guest }: { guest: boolean }) {
  const { t } = useLingui();
  // 卡组 / 卡片是账号库的同一份：远端同步回来、选完卡写回都要重画
  useAccountVersion();
  const selectedId = useLobby((s) => s.duelDeckId);
  const pickDuelDeck = useLobby((s) => s.pickDuelDeck);
  const openDuelMatch = useLobby((s) => s.openDuelMatch);
  const [tab, setTab] = useState<Tab>("content");
  /** 切页签 / 选卡之后的提示（"最多 50 张"这类） */
  const [hint, setHint] = useState<string | null>(null);

  const cards = myCards();
  const metas = cards.map((c) => ({ id: c.id, type: c.type }));
  const kindById = new Map<string, DuelCardKind | null>();
  for (const m of metas) kindById.set(m.id, duelKindOf(m.type));
  const cardById = new Map(cards.map((c) => [c.id, c]));

  const rows: DeckRow[] = myDecks().map((d) => {
    const deck = duelDeckOf(d);
    return { deck, check: validateDuelDeck(deck, metas) };
  });
  /**
   * 选中哪一套：store 里那一套（还活着的话）→ 否则第一套合法的 → 否则第一套（让人看到原因）。
   * ★ 不往 store 里回写"兜底选中的那一套"：这一页每次重画都能自己算出同一个答案，
   *   回写反而会在"卡组被删 / 换账号"的那一拍把旧 id 钉回去。
   */
  const active = rows.find((r) => r.deck.id === selectedId) ?? rows.find((r) => r.check.ok) ?? rows[0] ?? null;

  const pickDeck = (row: DeckRow) => {
    pickDuelDeck(row.deck.id);
    setHint(null);
  };

  /** 新建一套空卡组：建完直接进"选卡"页签（否则空卡组没有任何可操作的地方）。 */
  const newDeck = () => {
    if (guest) return;
    const created = createDeck(t`新卡组 ${myDecks().length + 1}`, []);
    if (!created) return;
    pickDuelDeck(created.id);
    setTab("pick");
    setHint(null);
  };

  /**
   * 选卡页签里点一张卡：在卡组里就拿出来，不在就放进去（同一张卡只放一次；
   * 卡组满 50 张之后不再加 —— 40~50 之外本来就判不合法，先在这里拦住比让人物卡堆到 60 张好）。
   */
  const toggleCard = (row: DeckRow, cardId: string) => {
    if (guest) return;
    const ids = row.deck.cardIds.slice();
    const at = ids.indexOf(cardId);
    if (at >= 0) {
      ids.splice(at, 1);
      setHint(null);
    } else {
      if (ids.length >= DUEL_DECK_MAX_CARDS) {
        setHint(t`最多 ${DUEL_DECK_MAX_CARDS} 张：先拿掉一张再加`);
        return;
      }
      ids.push(cardId);
      setHint(null);
    }
    updateDeck(row.deck.id, { cardIds: ids });
  };

  /** 把"不在卡片库里 / 背景风格卡"的坏卡一次清掉（页面上给一颗键，别让人一张一张找）。 */
  const cleanDeck = (row: DeckRow) => {
    if (guest) return;
    const keep = row.deck.cardIds.filter((id) => {
      const kind = kindById.get(id);
      return kind === "character" || kind === "scene" || kind === "prop";
    });
    updateDeck(row.deck.id, { cardIds: keep });
    setHint(null);
  };

  const primaryDeck = active;
  const canUse = !!primaryDeck && primaryDeck.check.ok;

  /** 进匹配准备页：卡组合法才放行（不合法时主键灰着、右边红字已经说清为什么）。 */
  const useDeck = () => {
    if (!primaryDeck || !primaryDeck.check.ok) return;
    pickDuelDeck(primaryDeck.deck.id);
    openDuelMatch();
  };

  /** 预览只在这一页要画的时候算（42 张的 shuffle 很便宜，但没必要每帧跟着选卡抖） */
  const preview = tab === "preview" && active
    ? drawDuelDraft({
        deck: active.deck,
        cards: metas,
        rng: createRng(draftSeedOf(active.deck.id)),
      })
    : null;

  const countsOf = (row: DeckRow) => row.check.counts;

  return (
    <div className="absolute inset-0 px-3" data-lobby-screen="duel-deck">
      <div className="flex h-full gap-2 pb-3">
        {/* ── 左列：我的卡组 ─────────────────────────────────────────────── */}
        <section className="flex w-[min(15.5rem,30vw)] min-h-0 flex-col" aria-label={t`我的卡组`}>
          <div className="flex items-baseline justify-between">
            <span className="lobby-eyebrow">
              <Trans>我的卡组</Trans>
            </span>
            <span className="lobby-note">
              <Trans>{rows.length} 套</Trans>
            </span>
          </div>
          <div data-lobby-deck-list className="mt-1 min-h-0 flex-1 overflow-y-auto pr-0.5">
            <div className="flex flex-col gap-1">
              {rows.map((row) => {
                const on = active?.deck.id === row.deck.id;
                const c = countsOf(row);
                return (
                  <button
                    key={row.deck.id}
                    type="button"
                    data-lobby-deck-row={row.deck.id}
                    data-invalid={row.check.ok ? undefined : "1"}
                    onClick={() => pickDeck(row)}
                    aria-pressed={on}
                    className={`lobby-deck-row ${on ? "is-active" : ""} ${row.check.ok ? "" : "is-bad"}`}
                  >
                    <span className="min-w-0 flex-1 text-left">
                      <b className="block truncate">{row.deck.name}</b>
                      <em className="block truncate tabular-nums">
                        <Trans>
                          {c.total} 张 · 人物 {c.character} / 场景 {c.scene} / 道具 {c.prop}
                        </Trans>
                      </em>
                    </span>
                    {row.check.ok ? (
                      <span className="lobby-deck-badge is-ok" aria-label={t`合法`}>
                        ✓
                      </span>
                    ) : (
                      <span className="lobby-deck-badge is-bad">{duelDeckIssueShort(row.check.issues[0])}</span>
                    )}
                  </button>
                );
              })}
            </div>
            {rows.length === 0 && (
              <p className="lobby-note mt-2 leading-relaxed">
                <Trans>还没有卡组：先新建一套，再从卡片库里挑卡。</Trans>
              </p>
            )}
          </div>
          <button
            type="button"
            data-lobby-new-deck
            onClick={newDeck}
            disabled={guest}
            title={guest ? t`游客只能看：组卡要正式账号` : undefined}
            className={`lobby-ghost-btn mt-1 flex h-11 w-full items-center justify-center gap-1.5 ${guest ? "opacity-50" : ""}`}
          >
            <span aria-hidden>＋</span>
            <Trans>新建卡组</Trans>
          </button>
          {guest && (
            <p className="lobby-note mt-1 leading-snug">
              <Trans>游客只能看：组卡、匹配要正式账号。</Trans>
            </p>
          )}
        </section>

        {/* ── 右列：这一套的内容 / 预览 / 选卡 + 主键 ─────────────────────── */}
        <section className="lobby-deck-panel flex min-h-0 min-w-0 flex-1 flex-col" aria-label={t`卡组内容`}>
          {active ? (
            <>
              {/* 抬头：卡组名 + 统计 + 合法/不合法 */}
              <div className="flex items-baseline gap-2 px-2.5 pt-1.5">
                <b className="lobby-serif min-w-0 flex-1 truncate text-[13px] tracking-wide text-[#f4e8ce]">{active.deck.name}</b>
                <span className="lobby-note flex-none tabular-nums">
                  <Trans>合计 {active.check.counts.total} 张</Trans>
                </span>
                <span className={`lobby-deck-verdict ${active.check.ok ? "is-ok" : "is-bad"}`}>
                  {active.check.ok ? <Trans>合法 ✓</Trans> : <Trans>不合规</Trans>}
                </span>
              </div>
              <p className="px-2.5 text-[10px] leading-snug text-[#a8956f] tabular-nums">
                <Trans>
                  人物 {active.check.counts.character} · 场景 {active.check.counts.scene} · 道具 {active.check.counts.prop} · 卡组要{" "}
                  {DUEL_DECK_MIN_CARDS}~{DUEL_DECK_MAX_CARDS} 张
                </Trans>
              </p>

              {/* 页签（三个；游客只给前两个） */}
              <div className="mt-1 flex gap-1 px-2.5" role="tablist">
                {TABS.filter((k) => k !== "pick" || !guest).map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={tab === k}
                    data-lobby-deck-tab={k}
                    onClick={() => {
                      setTab(k);
                      setHint(null);
                    }}
                    className={`lobby-deck-tab ${tab === k ? "is-on" : ""}`}
                  >
                    {k === "content" ? <Trans>卡组内容</Trans> : k === "preview" ? <Trans>抽牌预览</Trans> : <Trans>选卡</Trans>}
                  </button>
                ))}
              </div>

              {/* 违规原因：红字（第一条 + 其余条数）；主键也靠它灰着 */}
              {!active.check.ok && (
                <div data-lobby-deck-issues className="mx-2.5 mt-1 rounded-md border border-[#8e3a2e]/70 bg-[#3a1410]/70 px-2 py-1">
                  {active.check.issues.slice(0, 2).map((issue) => (
                    <p key={issue.code} className="lobby-deck-issue">
                      {duelDeckIssueText(issue)}
                    </p>
                  ))}
                  {active.check.issues.length > 2 && (
                    <p className="lobby-deck-issue">
                      <Trans>另有 {active.check.issues.length - 2} 条原因</Trans>
                    </p>
                  )}
                  {(active.check.issues.some((i) => i.code === "unknown-card" || i.code === "unsupported-kind")) && !guest && (
                    <button type="button" onClick={() => cleanDeck(active)} className="lobby-deck-fix h-11 px-2">
                      <Trans>清掉不能用的卡</Trans>
                    </button>
                  )}
                </div>
              )}

              {/* 正文（可滚） */}
              <div data-lobby-deck-body className="mt-1 min-h-0 flex-1 overflow-y-auto px-2.5">
                {tab === "content" && <DeckContent row={active} kindById={kindById} cardById={cardById} />}
                {tab === "preview" && preview && <DraftPreview draft={preview} cardName={(id, kind) => cardById.get(id)?.name ?? duelFallbackName(DUEL_FALLBACK_KINDS[id] ?? kind)} />}
                {tab === "pick" && (
                  <CardPicker row={active} cards={cards} guest={guest} hint={hint} onToggle={(id) => toggleCard(active, id)} />
                )}
              </div>

              {/* 底栏：摘要 + 主键 */}
              <div className="mt-auto flex items-center gap-2 border-t border-[#d8b26a]/20 px-2.5 py-1.5">
                <p className="lobby-note min-w-0 flex-1 leading-snug">
                  {canUse ? (
                    <Trans>
                      当前：{active.deck.name} · {active.check.counts.total} 张 · 人物 {active.check.counts.character} / 场景{" "}
                      {active.check.counts.scene} / 道具 {active.check.counts.prop}
                    </Trans>
                  ) : (
                    <span className="text-[#d98a74]" data-lobby-deck-blocked>
                      <Trans>这套卡组还不能用：先按上面的原因改好</Trans>
                    </span>
                  )}
                </p>
                <button
                  type="button"
                  data-lobby-deck-use
                  onClick={useDeck}
                  disabled={!canUse}
                  className="lobby-brass-cta flex h-12 flex-none items-center gap-2 px-3.5 disabled:opacity-40"
                >
                  <span>
                    <Trans>使用这套卡组</Trans>
                  </span>
                  <span aria-hidden className="lobby-brass-go">
                    →
                  </span>
                </button>
              </div>
            </>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-4 text-center">
              <b className="lobby-serif text-[14px] text-[#f2e5ca]">
                <Trans>先有一套卡组</Trans>
              </b>
              <p className="lobby-note max-w-[18rem] leading-relaxed">
                <Trans>对对碰要 40~50 张自己的卡（人物 ≥3、场景 ≥1）。点左边的「＋ 新建卡组」开始挑卡。</Trans>
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/** 卡组内容：按人物 / 场景 / 道具分组，每组一行卡面（重复的卡也照原样摆出来，原因里会点名）。 */
function DeckContent({
  row,
  kindById,
  cardById,
}: {
  row: DeckRow;
  kindById: Map<string, DuelCardKind | null>;
  cardById: Map<string, { id: string; name: string; cover?: string | null; type: string }>;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-1.5">
      {KINDS.map((kind) => {
        const ids = row.deck.cardIds.filter((id) => kindById.get(id) === kind);
        return (
          <div key={kind} data-lobby-deck-group={kind}>
            <div className="flex items-baseline gap-1.5">
              <b className="text-[10px] font-semibold tracking-wide text-[#e9d8b4]">{CARD_TYPE_SHORT[kind]}</b>
              <span className="text-[8px] text-[#9c8967]">{duelKindHint(kind)}</span>
              <span className="ml-auto text-[9px] tabular-nums text-[#c1a678]">{ids.length}</span>
            </div>
            {ids.length === 0 ? (
              <p className="mt-0.5 text-[8px] leading-snug text-[#8e7c5d]">
                <Trans>（空）</Trans>
              </p>
            ) : (
              <div className="mt-0.5 flex flex-wrap gap-1">
                {ids.map((id, i) => {
                  const card = cardById.get(id);
                  if (!card) {
                    return (
                      <span key={`${id}_${i}`} className="lobby-deck-tile is-broken" title={id}>
                        <span aria-hidden>✕</span>
                      </span>
                    );
                  }
                  return (
                    <div key={`${id}_${i}`} className="lobby-deck-tile" title={card.name} aria-label={t`${card.name}（${CARD_TYPE_SHORT[kind]}）`} role="img">
                      <TarotCard cover={card.cover || null} title={card.name} type={kind} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** 抽牌预览：6 段 × 5 格；保底卡标「保底」。 */
function DraftPreview({
  draft,
  cardName,
}: {
  draft: ReturnType<typeof drawDuelDraft>;
  cardName: (id: string, kind: DuelCardKind) => string;
}) {
  return (
    <div className="flex flex-col gap-1" data-lobby-draft-preview>
      <p className="lobby-note leading-snug">
        <Trans>第 1 段固定 1 场景 + 2 人物 + 2 道具；第 2~6 段从剩下的卡里抽。标「保底」的是牌不够时的空白地图 / 路人甲。</Trans>
      </p>
      <p className="lobby-note leading-snug">
        <Trans>段名右边三个数 = 场景 / 人物 / 道具 的张数；每段都是 5 张。</Trans>
      </p>
      <div className="grid grid-cols-6 gap-1">
        {draft.segments.map((seg) => {
          const counts = draftKindCounts(seg);
          return (
            <div key={seg.segment} className="lobby-draft-seg" data-lobby-draft-seg={seg.segment}>
              <b className="lobby-draft-seg-h">
                <Trans>第 {seg.segment} 段</Trans>
                <span className="tabular-nums">
                  {counts.scene}/{counts.character}/{counts.prop}
                </span>
              </b>
              <div className="mt-0.5 flex flex-col gap-px">
                {seg.cards.map((card, i) => (
                  <span
                    key={`${card.id}_${i}`}
                    className={`lobby-draft-cell ${card.fallback ? "is-fallback" : ""}`}
                    title={cardName(card.id, card.kind)}
                  >
                    <i aria-hidden>{TYPE_GLYPH[card.kind]}</i>
                    <em>{card.fallback ? <Trans>保底</Trans> : cardName(card.id, card.kind)}</em>
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 选卡（内嵌快速组卡）：卡片库里的人物 / 场景 / 道具，点一下加进卡组、再点拿出来。 */
function CardPicker({
  row,
  cards,
  guest,
  hint,
  onToggle,
}: {
  row: DeckRow;
  cards: ReturnType<typeof myCards>;
  guest: boolean;
  hint: string | null;
  onToggle: (id: string) => void;
}) {
  const owned = new Set(row.deck.cardIds);
  const full = row.deck.cardIds.length >= DUEL_DECK_MAX_CARDS;
  return (
    <div className="flex flex-col gap-1" data-lobby-card-picker>
      <p className="lobby-note leading-snug">
        {hint ? (
          <span className="text-[#d98a74]">{hint}</span>
        ) : (
          <Trans>点一张卡加进这套卡组，再点一下拿出来。背景卡 / 风格卡不参与对对碰，这里不摆。</Trans>
        )}
      </p>
      {KINDS.map((kind) => {
        const list = cards.filter((c) => duelKindOf(c.type) === kind);
        if (list.length === 0) return null;
        return (
          <div key={kind}>
            <div className="flex items-baseline gap-1.5">
              <b className="text-[10px] font-semibold text-[#e9d8b4]">{CARD_TYPE_SHORT[kind]}</b>
              <span className="text-[8px] text-[#9c8967]">{list.length}</span>
            </div>
            <div className="mt-0.5 flex flex-wrap gap-1">
              {list.map((card) => {
                const on = owned.has(card.id);
                const blocked = guest || (!on && full);
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => onToggle(card.id)}
                    disabled={blocked}
                    aria-pressed={on}
                    title={card.name}
                    className={`lobby-pick-tile ${on ? "is-on" : ""} ${blocked ? "is-off" : ""}`}
                  >
                    {card.cover ? (
                      <img src={card.cover} alt="" />
                    ) : (
                      <span aria-hidden className="lobby-pick-empty">
                        {CARD_TYPE_SHORT[card.type][0]}
                      </span>
                    )}
                    {on && (
                      <span aria-hidden className="lobby-pick-check">
                        ✓
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
