/**
 * 创意对对碰：**对局玩法**的规则与编排（阶段 3B，2026-11-29）。
 *
 * ★★ 为什么单开一份（而不是把 duel 分支塞进 rules.ts 的 2000 行里）：
 *   · 经典对局的规则 / 计分 / 经济 / 事件那几道门禁**一个字节都不许动**（主人 2026-11-29 的边界）；
 *     这份文件只**调用** rules 的改法（摆卡 / 装备 / 交片 / 点赞 / 投票 / 榜单），不复制它们的判据 ——
 *     反过来，rules 里一行 `if (duel)` 都没加。
 *   · 对对碰自己的规矩只有四条，全在这一份里：① 6 段 × 每段从自己的卡组抽 5 张；
 *     ② 同一张卡整局唯一（3A 的 drawDuelDraft 已经把 6 段 × 5 张一次抽好）；
 *     ③ 换下的 / 段末清台的卡进**废纸篓**（不回手牌、不回牌库）；④ 无金币 / 无利息 / 无商店 /
 *     无事件回合 / 无风格选择，6 段累计段分排名。
 *   · 它必须能被 Node 直接 import 整局跑完（`scripts/check-game-duel.mjs` 的第三段：
 *     抽牌 → 摆卡 → 换卡进废纸篓 → 交片 → 投票 → 结算，连跑 6 段断言累计 = 逐段和），
 *     所以零 React / 零 store / 零 @lingui；文案一律由界面层说（labels）。
 *
 * ★ 手牌 = `GamePlayer.bag`（设计稿 §E3 的约定）：bag 里就是这一段手上还没摆出去的卡。
 *   段末清台时 bag + 桌面 + 装备**一起**倒进废纸篓 —— 少倒一处，下一段桌面上还站着上一段的人。
 * ★ 段号 = `state.round`（1~6）：对对碰没有事件回合，回合号就是段号，与经典的
 *   `rules.segmentNoOf`（第 3 回合才是第 1 段）**不是同一个口径** —— 所以这里另给
 *   `duelSegmentOf`：mode === duel 时它回 round，经典时转发 rules.segmentNoOf。
 */
import { DEFAULT_FALLBACKS, DUEL_FALLBACK_IDS, DUEL_SEGMENT_SIZE, DUEL_SEGMENTS, drawDuelDraft } from "./draft.ts";
import type { DuelFallbackCards, DraftedSegment } from "./draft.ts";
import {
  CARD_LIBRARY,
  START_HP,
  START_MODEL_LEVEL,
  defaultBuffs,
  emptyTable,
  equippedCountOf,
  equippedItemsOf,
  equipItem,
  itemLimitOf,
  placeOnTable,
  returnToBag,
  segmentNoOf,
  submitRoundEntry,
  tallyRound,
  unequipAll,
  votesPendingOf,
  type RuleFailure,
  type StateResult,
} from "../rules.ts";
import { phaseScoreOf } from "../scoring.ts";
import type { CardType, DuelSeatState, GameCard, GameMode, GamePhase, GamePlayer, GameState, Rng, TableSlot } from "../types";

/** 对对碰的玩法标记（GameState.mode 的第二个值）。 */
export const DUEL_MODE: GameMode = "duel";

/** 这个座位预选卡组时给的两样东西（账号卡组 + 卡片库里的形状）。 */
export interface DuelSeatSetup {
  playerId: string;
  deck: { id: string; name: string; cardIds: readonly string[] };
  /** 账号卡库（本机 = myCards()；AI 用 CARD_LIBRARY 造的合成卡组） */
  cards: readonly DuelCardMeta[];
}

/** 一张卡在对局里要的三样形状。type 两种写法都收：账号库用 character/scene/prop，经典目录用 role/scene/item。 */
export interface DuelCardMeta {
  id: string;
  type: string;
  name?: string;
  quality?: number;
}

/** 对局卡的 id：保底卡 / AI 合成卡靠 `#n` 区分实例（`gameCardArt` 与 labels 都按 `#` 前那一段认） */
export function duelCardBaseId(id: string): string {
  const at = id.indexOf("#");
  return at < 0 ? id : id.slice(0, at);
}

/**
 * 账号卡种 → 对局卡种。两种写法都认（账号库是 character/scene/prop；经典目录是 role/scene/item），
 * 背景卡 / 风格卡 / 认不出的回 null（不参与对对碰，与 3A 的 `duelKindOf` 同一条规矩）。
 */
export function duelTypeOf(type: unknown): CardType | null {
  if (type === "role" || type === "character") return "role";
  if (type === "scene") return "scene";
  if (type === "item" || type === "prop") return "item";
  return null;
}

/** 品质夹进 1~5：账号库的卡没有品质（对局里品质只影响 AI 挑卡，不参与计分），缺省给 3。 */
function qualityOf(value: unknown): GameCard["quality"] {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : 3;
  return Math.min(5, Math.max(1, n)) as GameCard["quality"];
}

/** 一张账号卡 / 目录卡 → 对局卡；不参与对局的那几种卡回 null。 */
export function duelCardOf(meta: DuelCardMeta): GameCard | null {
  const type = duelTypeOf(meta.type);
  if (!type) return null;
  return { id: meta.id, type, quality: qualityOf(meta.quality), name: typeof meta.name === "string" ? meta.name : meta.id };
}

/** mode 的唯一读法：老状态 / 联机快照里没有这一位时按经典（阶段 3B 的兼容口径）。 */
export function modeOf(state: Pick<GameState, "mode"> | null | undefined): GameMode {
  return state?.mode === "duel" ? "duel" : "classic";
}

/** 这一局是不是对对碰（界面读它，别各写一遍 `state.mode === "duel"`）。 */
export function isDuel(state: Pick<GameState, "mode"> | null | undefined): boolean {
  return modeOf(state) === "duel";
}

/**
 * 「第几段」的唯一读法：
 *   · 对对碰：回合号就是段号（1~6，没有事件回合）；
 *   · 经典：走 rules.segmentNoOf（第 3~8 回合 = 第 1~6 段，事件回合回 0）。
 * ★ 排行榜 / 投票页 / HUD 的「第 X / 6 段」都读它 —— 拿 classic 的 segmentNoOf 去念 duel 的
 *   round 1，屏幕上会印出「第 0 / 6 段」。
 */
export function duelSegmentOf(state: Pick<GameState, "mode" | "round"> | null | undefined): number {
  if (!state) return 0;
  if (isDuel(state)) {
    const round = Number.isFinite(state.round) ? Math.floor(state.round) : 1;
    return Math.min(DUEL_SEGMENTS, Math.max(1, round));
  }
  return segmentNoOf(state.round);
}

// ────────────────────────────── 建局 ──────────────────────────────

function findPlayer(state: GameState, playerId: string): { player: GamePlayer; index: number } | null {
  const index = state.players.findIndex((player) => player.id === playerId);
  return index < 0 ? null : { player: state.players[index], index };
}

function replacePlayer(state: GameState, player: GamePlayer): GameState {
  return { ...state, players: state.players.map((candidate) => (candidate.id === player.id ? player : candidate)) };
}

function reject(reason: RuleFailure["reason"], extra: Partial<RuleFailure> = {}): RuleFailure {
  return { ok: false, reason, ...extra };
}

/**
 * 造一局对对碰：**不经过 `rules.beginRound`**（那一步会发金币 / 开商店 / 抽事件 / 抽风格）。
 * 开局就是 `round = 1`、`phase = "create"`；每人 100 血留着（形状要它），但**没有一处会扣**。
 *
 * @param setups 每个座位一套（本机 + AI）；至少 2 人（与经典 MIN_PLAYERS 同一条）
 * @param rng    抽牌用的随机源（同一 seed 同一份抽牌 —— 断线重连 / 回放 / 检查脚本靠它）
 */
export function createDuelGame(
  setups: readonly DuelSeatSetup[],
  rng: Rng,
  fallbacks?: Partial<DuelFallbackCards>,
): GameState {
  if (setups.length < 2) throw new Error("createDuelGame: need at least 2 players");
  if (setups.length > 8) throw new Error("createDuelGame: at most 8 players");
  if (new Set(setups.map((setup) => setup.playerId)).size !== setups.length) {
    throw new Error("createDuelGame: duplicate player ids");
  }
  const fb: DuelFallbackCards = { ...DEFAULT_FALLBACKS, ...(fallbacks ?? {}) };

  const seats: Record<string, DuelSeatState> = {};
  const players: GamePlayer[] = setups.map((setup) => {
    const draft = drawDuelDraft({ deck: setup.deck, cards: setup.cards, rng, fallbacks: fb });
    // 牌库快照：只留参与对局、去重后的真卡（与 draft 的 deckTotal 同一批）—— 序不影响抽牌
    const catalog: Record<string, GameCard> = {};
    const cardIds: string[] = [];
    const seen = new Set<string>();
    for (const meta of setup.cards) {
      const card = duelCardOf(meta);
      if (!card || seen.has(card.id)) continue;
      seen.add(card.id);
      catalog[card.id] = card;
    }
    for (const id of setup.deck.cardIds) {
      if (typeof id !== "string" || cardIds.includes(id)) continue;
      if (catalog[id]) cardIds.push(id);
    }
    seats[setup.playerId] = {
      deckId: setup.deck.id,
      deckName: setup.deck.name,
      cardIds,
      draft: draft.segments,
      dealt: 0,
      discarded: [],
      fallbacks: draft.fallbackCount,
      serial: 0,
      catalog,
    };
    return {
      id: setup.playerId,
      hp: START_HP,
      // 没有金币：整局不买东西（商店那几颗键在对对碰里整颗不出现）
      gold: 0,
      winStreak: 0,
      loseStreak: 0,
      bag: [],
      equipment: [],
      table: emptyTable(),
      itemLimitBonus: 0,
      // 没有风格选择：整局 styleCardId 恒 null（出片走默认风格）
      styleCardId: null,
      styleChoices: [],
      modelLevel: START_MODEL_LEVEL,
      eliminated: false,
      buffs: defaultBuffs(),
    };
  });

  return {
    mode: DUEL_MODE,
    duel: { seats },
    round: 1,
    phase: "create",
    players,
    modelLevel: START_MODEL_LEVEL,
    shops: {},
    entries: [],
    abstained: [],
    lastRanking: [],
    drawnEventIds: [],
    currentEventId: null,
    eventPicks: {},
    cardSerial: 0,
    phaseScores: [],
  };
}

/**
 * AI 的合成卡组：经典卡片目录（20 张）× 2 份，id 加 `#2` 区分副本。
 * ★ 为什么不让 AI 用本机的账号卡组：那是玩家的牌库（同一张卡整局唯一，抽给 AI 就等于玩家少一张）；
 *   而 AI 只是陪玩，牌库是不是"真卡"不影响计分（计分只数本段摆在桌上的角色 / 道具）。
 */
export function aiDuelSetup(playerId: string, copies = 2): DuelSeatSetup {
  const cards: DuelCardMeta[] = [];
  const cardIds: string[] = [];
  for (let copy = 0; copy < Math.max(1, copies); copy += 1) {
    for (const card of CARD_LIBRARY) {
      const id = copy === 0 ? card.id : `${card.id}#${copy + 1}`;
      cards.push({ id, type: card.type, name: card.name, quality: card.quality });
      cardIds.push(id);
    }
  }
  return { playerId, deck: { id: `duel-ai-${playerId}`, name: "AI", cardIds }, cards };
}

// ────────────────────────────── 发手牌 ──────────────────────────────

/** 保底卡实例（不在账号库里）：面板 / 拖拽按 id 认，名字由 labels 按 id 前那一段给中文。 */
function fallbackCard(kind: "scene" | "character" | "prop", id: string): GameCard {
  const type: CardType = kind === "character" ? "role" : kind === "prop" ? "item" : "scene";
  return { id, type, quality: 1, name: id };
}

function dealtCardOf(seat: DuelSeatState, drafted: DraftedSegment["cards"][number]): GameCard {
  if (!drafted.fallback) {
    const known = seat.catalog[drafted.id];
    if (known) return { ...known };
    // 坏数据（卡在抽牌那一刻还在、发牌时没了）：按抽牌给的卡种造一张，别把这一格吞掉
    return { id: drafted.id, type: drafted.kind === "character" ? "role" : drafted.kind === "prop" ? "item" : "scene", quality: 3, name: drafted.id };
  }
  seat.serial += 1;
  // 保底卡同 id 可以出现多次：实例 id 用 `#n`（labels / art 都看 `#` 前那一段）
  return fallbackCard(drafted.kind, `${DUEL_FALLBACK_IDS[drafted.kind]}#${seat.serial}`);
}

/**
 * 发这一段的 5 张手牌（所有座位一起；对**已经发过这一段的座位**是 no-op）。
 * ★ 只发当前段：`seat.dealt` 记到第几段了 —— 从投票页回到桌面 / 重进这一屏都不会再补一手，
 *   否则"整局同一张卡只出现一次"立刻被打破（同一段会多出 5 张）。
 */
export function dealDuelSegment(state: GameState): StateResult {
  const duel = state.duel;
  if (!isDuel(state) || !duel) return reject("wrong-phase");
  const round = Math.min(DUEL_SEGMENTS, Math.max(1, Math.floor(state.round)));
  let changed = false;
  const players = state.players.map((player) => {
    const seat = duel.seats[player.id];
    if (!seat || seat.dealt >= round) return player;
    const segment = seat.draft[round - 1];
    if (!segment) return player;
    const cards = segment.cards.map((drafted) => dealtCardOf(seat, drafted));
    changed = true;
    return { ...player, bag: [...player.bag, ...cards] };
  });
  if (!changed) return { ok: true, state };
  // dealt 与手牌在同一拍写回：两个座位表（players / seats）分开改，漏一处就是"这手牌发了两遍"
  const seats = { ...duel.seats };
  for (const player of state.players) {
    const seat = seats[player.id];
    if (seat && seat.dealt < round) seats[player.id] = { ...seat, dealt: round };
  }
  return { ok: true, state: { ...state, players, duel: { seats } } };
}

// ────────────────────────────── 废纸篓 ──────────────────────────────

/**
 * 废纸篓的**稳定顺序**（按卡片实例 id 升序）。
 *
 * ★★ 2026-12-01 双端验收（缺陷 2）：刷新 / 重连后废纸篓**集合相同、顺序会洗牌**。
 *   根因不在恢复函数：本机重连优先用服务端那份桌面（它没有废纸篓），废纸篓是
 *   `createDuelGame` + `beginOnlineDuelRound` **重放清台**重建的 —— 清台顺序
 *   `clearBoardToDiscard` 是"手牌 → 角色位 → 场景位 → 装备"，取决于牌当时在手里还是桌上；
 *   而刷新前那一份是玩家当时真正下架 / 清台的顺序。两条路给出同一堆卡的不同排列。
 * ★ 服务端不存手牌 / 废纸篓（契约：那两样是本机事实），重放也拿不回"进篓时间" ——
 *   所以顺序按**实例 id** 定死：同一堆卡在任何路径（现玩 / 重放 / 本机存档 / 服务端桌面）
 *   上都得到同一个顺序，刷新前后逐项一致。只换顺序、不增删（废纸篓只进不出）。
 * ★ 比较用 `<` / `>`（按代码元的确定序），**不用** localeCompare：后者随界面语言变，
 *   同一份存档换语言就会再洗一次牌。
 */
export function stableDiscardOrder(cards: readonly GameCard[]): GameCard[] {
  return [...cards].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** 把这几张卡从手牌 / 桌面 / 装备上摘下来、记进废纸篓（**唯一的废纸篓写入口**）。 */
function discardCards(state: GameState, playerId: string, cards: readonly GameCard[]): GameState {
  const ids = new Set(cards.map((card) => card.id));
  if (ids.size === 0) return state;
  const found = findPlayer(state, playerId);
  const seat = state.duel?.seats[playerId];
  if (!found || !seat) return state;
  const player = found.player;
  const inHand = player.bag.filter((card) => ids.has(card.id));
  // 兜住三种来源（手牌 / 桌面卡位 / 装备），别让同一张卡留在两处：只记它**现在**在哪儿的那一份
  const onTable = [...player.table.roles, player.table.scene].filter((card): card is GameCard => !!card && ids.has(card.id));
  const equipped = player.equipment.filter((entry) => ids.has(entry.item.id)).map((entry) => entry.item);
  const staying = [...player.table.roles, player.table.scene].map((card) => (card && ids.has(card.id) ? null : card));
  const nextPlayer: GamePlayer = {
    ...player,
    bag: player.bag.filter((card) => !ids.has(card.id)),
    equipment: player.equipment.filter((entry) => !ids.has(entry.item.id)),
    table: { roles: staying.slice(0, player.table.roles.length), scene: staying[player.table.roles.length] ?? null },
  };
  return {
    ...replacePlayer(state, nextPlayer),
    duel: {
      seats: {
        ...state.duel!.seats,
        [playerId]: { ...seat, discarded: stableDiscardOrder([...seat.discarded, ...inHand, ...onTable, ...equipped]) },
      },
    },
  };
}

/** 把一个卡位上的卡摘下来（装备着的道具跟着一起下）—— 废纸篓的一次"下架"。 */
function takeSlotCard(state: GameState, playerId: string, slot: TableSlot): { state: GameState; card: GameCard | null; items: GameCard[] } {
  const player = state.players.find((candidate) => candidate.id === playerId);
  if (!player) return { state, card: null, items: [] };
  const card = slot.kind === "scene" ? player.table.scene : player.table.roles[slot.index] ?? null;
  if (!card) return { state, card: null, items: [] };
  const items = card.type === "role" ? equippedItemsOf(player, card.id) : [];
  let next = state;
  if (items.length > 0) {
    const stripped = unequipAll(next, playerId, card.id);
    if (!stripped.ok) return { state, card: null, items: [] };
    next = stripped.state;
  }
  const returned = returnToBag(next, playerId, slot);
  if (!returned.ok) return { state, card: null, items: [] };
  return { state: returned.state, card, items };
}

/**
 * 把一张卡从手牌摆到桌面卡位（**对对碰版**：被替换下来的卡进废纸篓，不回手牌）。
 * ★ 判据（卡种 / 位子 / 空位）仍走 rules.placeOnTable：这一层只多做一件事 ——
 *   摆完之后把"被换下来的那张（和它身上挂的道具）"从背包挪进废纸篓。
 */
export function duelPlaceCard(state: GameState, playerId: string, cardId: string, slot: TableSlot | null = null): StateResult {
  if (!isDuel(state)) return reject("wrong-phase");
  const found = findPlayer(state, playerId);
  if (!found) return reject("unknown-player");
  const player = found.player;
  const card = player.bag.find((candidate) => candidate.id === cardId);
  // 认不出的那张卡：让 rules 说它该说什么（card-not-in-bag / item-equipped / wrong-slot-type 都是它的话）
  if (!card) return placeOnTable(state, playerId, cardId, slot);
  if (card.type === "item") return placeOnTable(state, playerId, cardId, slot);

  const table = player.table;
  let target: TableSlot | null = slot;
  if (!target) {
    const freeRole = table.roles.findIndex((candidate) => candidate === null);
    target = card.type === "scene" ? (table.scene === null ? { kind: "scene" } : null) : freeRole < 0 ? null : { kind: "role", index: freeRole };
    if (!target) return placeOnTable(state, playerId, cardId, null);
  }
  const outgoing =
    target.kind === "scene" ? table.scene : (table.roles[target.index] ?? null);
  if (outgoing && outgoing.id === card.id) return { ok: true, state };

  // 换下一个带道具的角色：先把道具卸下来（rules 对"带装备的角色"整句拒），再摆、再一起丢进废纸篓
  let next = state;
  let outgoingItems: GameCard[] = [];
  if (outgoing && outgoing.type === "role" && equippedCountOf(player, outgoing.id) > 0) {
    outgoingItems = equippedItemsOf(player, outgoing.id);
    const stripped = unequipAll(next, playerId, outgoing.id);
    if (!stripped.ok) return stripped;
    next = stripped.state;
  }
  const placed = placeOnTable(next, playerId, cardId, target);
  if (!placed.ok) return placed;
  next = placed.state;
  if (outgoing && outgoing.id !== card.id) {
    next = discardCards(next, playerId, [outgoing, ...outgoingItems]);
  }
  return { ok: true, state: next };
}

/** 道具挂到桌上的角色身上（对对碰版：满 3 张照旧拒；卸下来的道具进废纸篓，不回手牌）。 */
export function duelEquipItem(state: GameState, playerId: string, roleCardId: string, itemCardId: string): StateResult {
  if (!isDuel(state)) return reject("wrong-phase");
  return equipItem(state, playerId, roleCardId, itemCardId);
}

/** 拆除：一次卸下一张角色身上的所有道具 —— 对对碰里它们进废纸篓（不回手牌）。 */
export function duelUnequipAll(state: GameState, playerId: string, roleCardId: string): StateResult {
  if (!isDuel(state)) return reject("wrong-phase");
  const player = state.players.find((candidate) => candidate.id === playerId);
  if (!player) return reject("unknown-player");
  const items = equippedItemsOf(player, roleCardId);
  const unequipped = unequipAll(state, playerId, roleCardId);
  if (!unequipped.ok) return unequipped;
  return { ok: true, state: discardCards(unequipped.state, playerId, items) };
}

/** 把桌面卡位上的一张卡下架 —— 对对碰里进废纸篓（规则：被替换下架的卡不回手牌 / 卡组）。 */
export function duelReturnCard(state: GameState, playerId: string, slot: TableSlot): StateResult {
  if (!isDuel(state)) return reject("wrong-phase");
  const taken = takeSlotCard(state, playerId, slot);
  if (!taken.card) return returnToBag(state, playerId, slot);
  return { ok: true, state: discardCards(taken.state, playerId, [taken.card, ...taken.items]) };
}

/** 段末清台：手牌 + 桌面 + 装备全部进废纸篓（**一处实现**；advanceDuelSegment 只调它）。 */
function clearBoardToDiscard(state: GameState): GameState {
  let next = state;
  for (const player of state.players) {
    const seat = state.duel?.seats[player.id];
    if (!seat) continue;
    const cards = [...player.bag, ...player.table.roles.filter((card): card is GameCard => !!card), ...(player.table.scene ? [player.table.scene] : []), ...player.equipment.map((entry) => entry.item)];
    if (cards.length === 0) continue;
    const found = findPlayer(next, player.id);
    if (!found) continue;
    const cleared: GamePlayer = { ...found.player, bag: [], table: emptyTable(), equipment: [] };
    next = replacePlayer(next, cleared);
    const seatNow = next.duel!.seats[player.id];
    next = { ...next, duel: { seats: { ...next.duel!.seats, [player.id]: { ...seatNow, discarded: stableDiscardOrder([...seatNow.discarded, ...cards]) } } } };
  }
  return next;
}

// ────────────────────────────── 段与结算 ──────────────────────────────

/**
 * 进入下一段：清台（进废纸篓）→ round + 1 → `phase = "create"`（**不发金币 / 不开商店 / 不抽事件**）。
 * ★ 需要 `phase === "round-end"`：投票还没结算就翻段等于把这一段的票吞掉。
 * ★ 只推进状态，不发手牌（调用方接着 `dealDuelSegment`）—— 两件事分开是为了检查脚本能单独断
 *   "清台之后手牌是 0、废纸篓涨了"，不被发牌盖掉。
 */
export function advanceDuelSegment(state: GameState): StateResult {
  if (!isDuel(state)) return reject("wrong-phase");
  if (state.phase !== "round-end") return reject("wrong-phase");
  if (state.round >= DUEL_SEGMENTS) return reject("round-limit", { count: state.round, cap: DUEL_SEGMENTS });
  const cleared = clearBoardToDiscard(state);
  return {
    ok: true,
    state: {
      ...cleared,
      round: state.round + 1,
      phase: "create",
      entries: [],
      abstained: [],
      currentEventId: null,
      eventPicks: {},
    },
  };
}

/**
 * 联机：服务端说到了第 N 段 → 本机也翻到第 N 段（**不经过 beginRound**，2026-11-29 联机接线）。
 *
 * ★ 与单机 `nextDuelSegment` 的分工：那个是"玩家关掉排行榜 → 下一段"的一次一步；
 *   这个是"服务端已经翻页、本机可能差好几段"（轮询慢 / 切后台 / 重连回来）。做法是同一条
 *   `advanceDuelSegment + dealDuelSegment` 的循环 —— 不另造一份段推进，也就不存在两份段规则。
 * ★ 本机停在哪一阶段都收尾：服务端翻页时本机可能还在 create / screening / voting
 *   （自己的阶段没跟上），一律当成"上一段已结算"（`phase = round-end`）再翻 —— 否则
 *   第 1 段还没交片的人会在第 3 段里补第 1 段的操作。
 * ★ 服务端只往前推，不回头：`serverRound <= state.round` 原样返回（与 phases.beginOnlineRound 同一条）。
 * ★ 越界：服务端不应该给 > 6，但真给了就停在 6（不抛、不造第 7 段）—— 界面上宁可少一段
 *   也不出现"第 7/6 段"这种读数。
 */
export function beginOnlineDuelRound(state: GameState, serverRound: number): StateResult {
  if (!isDuel(state)) return reject("wrong-phase");
  if (state.phase === "over") return { ok: true, state };
  if (!Number.isFinite(serverRound) || serverRound < 1) return reject("wrong-phase");
  const target = Math.min(DUEL_SEGMENTS, Math.floor(serverRound));
  if (target <= state.round) return { ok: true, state };
  let next = state;
  for (let guard = 0; next.round < target && guard < DUEL_SEGMENTS; guard += 1) {
    const atEnd: GameState = next.phase === "round-end" ? next : { ...next, phase: "round-end" };
    const advanced = advanceDuelSegment(atEnd);
    if (!advanced.ok) return advanced;
    const dealt = dealDuelSegment(advanced.state);
    if (!dealt.ok) return dealt;
    next = dealt.state;
  }
  return next.round === target ? { ok: true, state: next } : reject("round-limit", { count: next.round, cap: DUEL_SEGMENTS });
}

export interface DuelSettleResult {
  ok: true;
  state: GameState;
  tally: ReturnType<typeof tallyRound>;
}
export type DuelSettle = DuelSettleResult | RuleFailure;

/**
 * 一段的结算：两个榜由 rules.tallyRound 算、段分由 scoring.phaseScoreOf 算（**公式一份**），
 * 追加进 `phaseScores`；**不扣血、不淘汰**，第 6 段之后直接 `phase = "over"`。
 * ★ 投票闸与经典一致：全员表过态（投过或弃权）才准结算 —— 少一个人这一段的榜就不完整。
 */
export function settleDuelSegment(state: GameState): DuelSettle {
  if (!isDuel(state)) return reject("wrong-phase");
  if (state.phase !== "voting") return reject("wrong-phase");
  const pending = votesPendingOf(state);
  if (pending.length > 0) return reject("votes-pending", { count: pending.length, cap: state.players.length });
  const tally = tallyRound(state);
  const phaseScore = phaseScoreOf(
    state.round,
    state.entries
      .filter((entry) => entry.round === state.round)
      .map((entry) => ({ playerId: entry.playerId, cards: entry.cards, likes: entry.likedBy.length, votes: entry.votedBy.length })),
  );
  const over = state.round >= DUEL_SEGMENTS;
  return {
    ok: true,
    tally,
    state: {
      ...state,
      phase: (over ? "over" : "round-end") as GamePhase,
      // lastRanking 给下一段的展映顺序用（落后先放，与经典同一条）
      lastRanking: tally.ranking,
      phaseScores: [...(state.phaseScores ?? []), phaseScore],
    },
  };
}

// ────────────────────────────── AI 陪玩 ──────────────────────────────

export interface DuelAiPlan {
  place: { cardId: string; slot: TableSlot }[];
  equip: { roleCardId: string; itemCardId: string }[];
}

/**
 * AI 这一段的摆卡计划（只读手牌 + 空位，不改 state）：
 * 品质最高的角色卡摆进 4 个角色位、最好的场景卡摆场景位、道具挂到品质最高的角色身上。
 * ★ 不换已有卡（换 = 自己把上场的卡丢进废纸篓，AI 不该自己坑自己）；
 *   段首桌面是空的，所以"只填空位"与"摆满"在这一层是同一件事。
 */
export function aiDuelPlan(player: GamePlayer): DuelAiPlan {
  const byQuality = (a: GameCard, b: GameCard) => b.quality - a.quality || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const roles = player.bag.filter((card) => card.type === "role").sort(byQuality);
  const scenes = player.bag.filter((card) => card.type === "scene").sort(byQuality);
  const items = player.bag.filter((card) => card.type === "item").sort(byQuality);

  const place: DuelAiPlan["place"] = [];
  const freeRoles = player.table.roles.map((card, index) => (card === null ? index : -1)).filter((index) => index >= 0);
  for (let i = 0; i < Math.min(freeRoles.length, roles.length); i += 1) {
    place.push({ cardId: roles[i].id, slot: { kind: "role", index: freeRoles[i] } });
  }
  if (player.table.scene === null && scenes.length > 0) {
    place.push({ cardId: scenes[0].id, slot: { kind: "scene" } });
  }

  const equipped: { roleCardId: string; itemCardId: string }[] = [];
  const seated = [...place.filter((step) => step.slot.kind === "role").map((step) => step.cardId)];
  // 已有角色（理论上段首为空）+ 刚摆上去的
  for (const card of player.table.roles) if (card) seated.push(card.id);
  const room = new Map<string, number>();
  for (const roleId of seated) room.set(roleId, Math.max(0, itemLimitOf(player) - equippedCountOf(player, roleId)));
  let at = 0;
  for (const item of items) {
    if (seated.length === 0) break;
    const roleId = seated[at % seated.length];
    const left = room.get(roleId) ?? 0;
    if (left <= 0) {
      at += 1;
      if (at > seated.length * 2) break;
      continue;
    }
    equipped.push({ roleCardId: roleId, itemCardId: item.id });
    room.set(roleId, left - 1);
    at += 1;
  }
  return { place, equip: equipped };
}

function pickPrompt(prompts: readonly string[], rng: Rng): string {
  if (prompts.length === 0) return "AI";
  const value = rng();
  const unit = Number.isFinite(value) ? Math.min(0.999999999, Math.max(0, value)) : 0;
  return prompts[Math.floor(unit * prompts.length)] ?? prompts[0];
}

/**
 * AI 这一段：摆卡（走与玩家同一批改法）→ 交片（rules.submitRoundEntry，卡取自桌面）。
 * ★ 摆卡失败不整局失败（卡位满 / 没角色是正常局面）：原因留在 lastFailure 交给调用方，不静默吞。
 * ★ 交片失败才整句失败：少一条片子展映就开不起来（enterScreening 的闸）。
 */
export function aiDuelPlay(
  state: GameState,
  aiIds: readonly string[],
  prompts: readonly string[],
  rng: Rng,
): StateResult & { lastFailure?: RuleFailure } {
  let next = state;
  let lastFailure: RuleFailure | undefined;
  for (const id of aiIds) {
    const player = next.players.find((candidate) => candidate.id === id);
    if (!player) continue;
    for (const step of aiDuelPlan(player).place) {
      const placed = duelPlaceCard(next, id, step.cardId, step.slot);
      if (!placed.ok) {
        lastFailure = placed;
        continue;
      }
      next = placed.state;
    }
    for (const step of aiDuelPlan(next.players.find((candidate) => candidate.id === id) ?? player).equip) {
      const equipped = duelEquipItem(next, id, step.roleCardId, step.itemCardId);
      if (!equipped.ok) {
        lastFailure = equipped;
        continue;
      }
      next = equipped.state;
    }
    if (next.entries.some((entry) => entry.round === next.round && entry.playerId === id)) continue;
    const submitted = submitRoundEntry(next, id, { prompt: pickPrompt(prompts, rng) });
    if (!submitted.ok) return submitted;
    next = submitted.state;
  }
  return lastFailure ? { ok: true, state: next, lastFailure } : { ok: true, state: next };
}

// ────────────────────────────── 读数（界面只读这一份） ──────────────────────────────

export interface DuelInfo {
  /** 第几段（1~6，不越界） */
  segment: number;
  segments: number;
  /** 手牌还有几张（= bag） */
  hand: number;
  /** 废纸篓几张（整局累计） */
  trash: number;
  /** 废纸篓里都有谁（**顺序 = 实例 id 升序**，见 stableDiscardOrder；界面"废纸篓"列表读它） */
  discarded: GameCard[];
  /** 这套卡组的名字（HUD 抬头） */
  deckName: string;
  /** 整局补了几张保底卡 */
  fallbacks: number;
  /** 预选卡组的真卡张数 */
  deckSize: number;
}

/** 一名玩家的对对碰读数（HUD 的「段 1/6 · 手牌 N · 废纸篓 N」全在 view.hud.duel）。 */
export function duelInfoOf(state: GameState, playerId: string): DuelInfo | null {
  if (!isDuel(state) || !state.duel) return null;
  const seat = state.duel.seats[playerId];
  const player = state.players.find((candidate) => candidate.id === playerId);
  if (!seat || !player) return null;
  return {
    segment: duelSegmentOf(state),
    segments: DUEL_SEGMENTS,
    hand: player.bag.length,
    trash: seat.discarded.length,
    discarded: seat.discarded,
    deckName: seat.deckName,
    fallbacks: seat.fallbacks,
    deckSize: seat.cardIds.length,
  };
}

/** 手牌上限（每段 5 张）：界面拿它画格子（不直接 import draft，从这份读同一个数）。 */
export const DUEL_HAND_SIZE = DUEL_SEGMENT_SIZE;
