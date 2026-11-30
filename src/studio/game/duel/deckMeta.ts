/**
 * 创意对对碰：卡组的**身份指纹**与服务端请求体（2026-11-29，联机接线）。
 *
 * ★★ 服务端没有卡目录：卡组是客户端报上来的元数据（`ideahub-server`
 *   `src/config/gameDuel.js` 的 `parseDeck` / `deckHashOf`）。这一份是 App 侧**唯一**的
 *   「客户端那一套卡组 → 服务端请求体」翻译，`lobbyStore.startDuelSearch` 与
 *   `scripts/check-game-duel.mjs` 读同一份 —— 两端各拼一遍请求体，改动一处就漂，而漂了不报错，
 *   只会在匹配那一刻吃一个 `BAD_DECK`（玩家看到的是「卡组不能用」，卡组本身却没问题）。
 *
 * ★ `hash` 算法与服务端**逐字节一致**（FNV-1a 32 位，去重排序后 `\n` 连接，8 位小写 hex）：
 *   - 排序 ⇒ 同一套卡换个顺序 = 同一个 hash（卡组内容与顺序无关）；
 *   - 去重 ⇒ 重复卡不参与（服务端先按重复判完才看 hash，重复本身另有 `duplicate-card` 码）；
 *   - 输出 8 位小写 ⇒ 服务端 `deckHashOf` 的 `.toString(16).padStart(8, "0")` 同一形态。
 *   固定用例（与 docs/duel-mode.md「联机接线」同一张表）：
 *   `["c1","c2","c3"] → 4abcb948`、`["b","a","a","c"] → d5eb74f7`、`[] → 811c9dc5`。
 *   服务端 `tests/gameDuel.spec.js` 与 App `check-game-duel` 都钉着这几条 —— 改算法会同时红。
 *
 * ★ 为什么这一份是**零依赖**的：Node 直接 import 它跑正反例（`scripts/check-game-duel.mjs`），
 *   连 `types.ts` / lingui 都不认识。任何运行时 import 都会让那道门禁起不来。
 * ★ 请求体里带 `cardIds` + `cards`（每张卡的卡种）：服务端只有拿到卡种表才判得了
 *   「人物 ≥3 / 场景 ≥1 / 背景卡不参与」这几条；只报张数时它**跳过**那几条（不装样子）。
 *   带上卡种表 = 让服务端把八条全判一遍，客户端与服务端对卡组的结论才是同一份。
 */

/** 参与对局的三种卡种（与服务端 `config/gameDuel.KINDS` / App `draft.duelKindOf` 同名）。 */
export type DuelDeckKind = "character" | "scene" | "prop";

/** 服务端认的一张卡（`cards[].type` 也收背景 / 风格，服务端会按 `unsupported-kind` 拒）。 */
export interface DuelDeckRequestCard {
  id: string;
  type: string;
}

/**
 * 服务端 `deck` 字段的请求体（`POST /api/game/queue` / `rooms` / `join` / `ready` 共用）。
 * ★ 字段名与顺序都照服务端契约（`docs/api-contract.md`「工坊对局：创意对对碰」）：
 *   `{ id, name, cardCount, hash, cardIds, cards, counts }`。
 *   `counts` 是客户端算的，服务端会**自己再算一遍**（客户端说 42 张、清单里只有 30 张有效的按 30 判），
 *   带着它只是为了让服务端在"只报元数据"的实现那里也判得了人物 / 场景两条。
 */
export interface DuelDeckRequest {
  id: string;
  name: string;
  cardCount: number;
  hash: string;
  cardIds: string[];
  cards: DuelDeckRequestCard[];
  counts: { character: number; scene: number; prop: number };
}

/** 卡种规范化：只认那三个，其余（背景 / 风格 / 认不出）回 null（与服务端 `kindOf` 同一条）。 */
export function duelRequestKindOf(type: unknown): DuelDeckKind | null {
  return type === "character" || type === "scene" || type === "prop" ? type : null;
}

/**
 * FNV-1a 32 位（与 `server/src/config/gameDuel.deckHashOf` 的循环逐字节一致）。
 * ★ 用 `Math.imul` 做 32 位乘法（`h * 16777619` 在 JS 里会丢精度）；
 *   最后 `>>> 0` 保证是无符号 32 位，与服务端同一份输出。
 */
export function fnv1a32(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * 卡组的身份指纹（服务端 `deckHashOf` 的 App 侧唯一实现）。
 * @param cardIds 卡组里的卡 id（重复的不算两次、顺序无关）
 * @returns 8 位小写 hex
 */
export function deckHashOf(cardIds: readonly string[]): string {
  const uniq = [...new Set((cardIds ?? []).filter((id) => typeof id === "string" && id))].sort();
  return fnv1a32(uniq.join("\n")).toString(16).padStart(8, "0");
}

/**
 * 卡组 + 账号卡库 → 服务端请求体。
 *
 * @param input.deck  卡组（`docs/duel-mode.md` §2 的 `DuelDeck`；这里只要 id / name / cardIds）
 * @param input.cards 账号卡库（只读 `id` / `type`；别的字段不上行）
 * @returns null = 这套卡组不成立（没有 id 或一张卡都没有）—— 调用方按"卡组还没选好"处理，
 *   **不要**发一个空 `deck` 上去（服务端会回 `BAD_DECK: empty-deck`，界面上只是多一句红字）。
 *
 * ★ `cardIds` 去重但**不改玩家顺序**（服务端只拿它判重复 / 认不出 / hash，顺序无所谓）；
 *   缺卡种的 id 也照发（服务端回 `unknown-card` 的 `cardIds` 会指出来，与本地校验同一句）。
 * ★ `cards` 带**账号卡库里认得出的每一张**（含背景 / 风格卡）：服务端靠 `cards` 找得到每一张卡
 *   才知道它是什么卡种；漏掉背景卡的话服务端只能报 `unknown-card`（"认不出这张"），
 *   而本地报的是 `unsupported-kind`（"背景卡不参与"）—— 同一个坏卡组两种说法，玩家会以为是两个问题。
 *   背景 / 风格卡**不计进** `counts` / `cardCount`（它们是"有效卡"以外的），但让服务端判得出
 *   `unsupported-kind` 这一条。正常卡组（只有三种卡）走这条与"只带三种"逐字节一样。
 */
export function duelDeckRequestOf(input: {
  deck: { id: string; name?: string; cardIds: readonly string[] };
  cards: readonly { id: string; type: string }[];
}): DuelDeckRequest | null {
  const id = typeof input.deck.id === "string" ? input.deck.id.trim() : "";
  if (!id) return null;
  const cardIds: string[] = [];
  const seen = new Set<string>();
  for (const raw of input.deck.cardIds ?? []) {
    if (typeof raw !== "string" || !raw || seen.has(raw)) continue;
    seen.add(raw);
    cardIds.push(raw);
  }
  if (cardIds.length === 0) return null;
  const typeById = new Map<string, string>();
  for (const card of input.cards ?? []) {
    if (typeof card?.id === "string" && card.id && typeof card.type === "string") typeById.set(card.id, card.type);
  }
  const cards: DuelDeckRequestCard[] = [];
  const counts = { character: 0, scene: 0, prop: 0 };
  for (const cardId of cardIds) {
    const type = typeById.get(cardId);
    if (type === undefined) continue;
    cards.push({ id: cardId, type });
    const kind = duelRequestKindOf(type);
    if (kind) counts[kind] += 1;
  }
  return {
    id,
    name: typeof input.deck.name === "string" ? input.deck.name : "",
    cardCount: counts.character + counts.scene + counts.prop,
    hash: deckHashOf(cardIds),
    cardIds,
    cards,
    counts,
  };
}

/**
 * 重连：服务端落库的卡组元数据（`{id,name,cardCount,hash}`，**没有 cardIds**）与本地卡组对一眼。
 * ★ 服务端刻意不存卡 id 清单（卡是玩家本机事实，快照会把这份元数据回给同屋的人）。
 *   所以重连时只能拿 `id` 先认、认不到再按 `hash` 找 —— 玩家在离线期间删了那套卡组、
 *   或改了卡组重建（id 一样、内容变了），`hash` 就对不上；这时**不能**拿新卡组假装是同一副牌
 *   （重连前后手牌会变，而这一局已经打了几段）。
 *
 * @returns `"missing"` = 本机没有这套卡组；`"changed"` = 有同名 / 同 id 但内容不是这一套；
 *   null = 可以用（`deck` 是找到的那套本地卡组）
 */
export function duelDeckForResume(input: {
  stored: { id: string; hash?: string | null } | null | undefined;
  decks: readonly { id: string; name?: string; cardIds: readonly string[] }[];
}): { deck: { id: string; name?: string; cardIds: readonly string[] } } | { issue: "missing" | "changed" } {
  const stored = input.stored;
  if (!stored || typeof stored.id !== "string" || !stored.id) return { issue: "missing" };
  const byId = input.decks.find((deck) => deck.id === stored.id);
  if (byId) {
    // 没有 hash（老服务端 / 只报张数的卡组）：认 id 即可 —— 没有更细的判据，装样子比不装更坏
    if (!stored.hash) return { deck: byId };
    if (deckHashOf(byId.cardIds) === String(stored.hash).toLowerCase()) return { deck: byId };
    // id 一样但内容变了：再按 hash 找一遍（玩家可能把卡组复制成新的一套）
    const sameContent = input.decks.find((deck) => deckHashOf(deck.cardIds) === String(stored.hash).toLowerCase());
    return sameContent ? { deck: sameContent } : { issue: "changed" };
  }
  if (stored.hash) {
    const sameContent = input.decks.find((deck) => deckHashOf(deck.cardIds) === String(stored.hash).toLowerCase());
    if (sameContent) return { deck: sameContent };
  }
  return { issue: "missing" };
}

/**
 * 断线重连 / 对局复现的随机种子：`roomCode + playerId` 的 FNV-1a。
 * ★ 为什么**不带 round**：3B 的 `createDuelGame` 一次抽好 6 段（Fisher–Yates 跑一遍），
 *   整局共用同一个 rng。重连时要"回到第 N 段"就必须先复现**同一份 6 段牌**，
 *   所以种子只能是"这一局 + 这个人"—— 带上 round 会抽出另一副牌。
 *   服务端契约说的 `roomCode + playerId + round` 是"按这三个字段找回状态"，
 *   round 决定跳到第几段，种子本身不随段变（见 docs/duel-mode.md「联机接线 · 重连」）。
 * ★ 空串 / 缺字段回 1（`createRng` 认任意数；1 与"没种子"区分得开，便于排查）。
 */
export function duelSeedOf(roomCode: string, playerId: string): number {
  const text = `${roomCode ?? ""}\u0000${playerId ?? ""}`;
  if (!text.trim() || text === "\u0000") return 1;
  const seed = fnv1a32(text);
  return seed === 0 ? 1 : seed;
}
