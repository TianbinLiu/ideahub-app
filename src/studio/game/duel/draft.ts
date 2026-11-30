// 创意对对碰：卡组模型 / 卡组合法性 / 抽牌（阶段 3A，2026-11-29）。
//
// ★★ 为什么单开一份纯函数（而不是写进 lobbyStore / 预选页）：
//   · 卡组的规矩（几张、人物至少几个、场景至少几个、哪些卡种不参与）与「界面上画几个格子」
//     是两件事；写在 store 里就没法在 Node 里直接跑正反例，而这一层的错全是**零报错**的：
//     40 张以下的卡组照样能匹配、第 1 段少一张道具也照样"开局"、同一张卡在一局里出现两次
//     也不会报错 —— 玩家要等打到第 3 段才发现牌库里有重复。
//   · 抽牌还要**可复现**：同一份卡组 + 同一个随机源必须抽出同一手牌（断线重连 / 回放 / 检查脚本
//     都靠它）。所以随机源由调用方注入（rules.createRng 同一套 mulberry32），这里不碰 Math.random。
// ★ 零运行时依赖（import type 一个都没有）：`scripts/check-game-duel.mjs` 用 Node 直接 import
//   本文件跑正反例，规则只有一份实现，脚本里不重写。
// ★ 道具为什么有第三张保底卡：主人给的两张保底卡是**场景（空白地图）+ 人物（路人甲）**，
//   而「道具不限」意味着卡组可以有 0 张道具 —— 那第 1 段要求的 2 张道具就补不满，首段"均匀"
//   直接破。两张保底卡之外多备一张**道具保底卡**，只在这个空位上用（见 DEFAULT_FALLBACKS 的 ★）。

/** 对对碰认的三种卡（与账号库的 Card.type 的 character / scene / prop 一一对应）。
 *  ★ 背景卡 / 风格卡**不参与**（它们不摆上桌，也不该进牌库）：duelKindOf 对它们回 null。 */
export type DuelCardKind = "character" | "scene" | "prop";

/** 一局几段（与 scoring.MATCH_PHASES / 主人定的"6 段"同一个数）。 */
export const DUEL_SEGMENTS = 6;
/** 每段抽几张（主人定的"每段 5 张"）。 */
export const DUEL_SEGMENT_SIZE = 5;
/** 卡组张数上下限（主人定的 40~50）。 */
export const DUEL_DECK_MIN_CARDS = 40;
export const DUEL_DECK_MAX_CARDS = 50;
/** 卡组里人物卡的下限（主人定的 ≥3）。 */
export const DUEL_MIN_CHARACTERS = 3;
/** 卡组里场景卡的下限（主人定的 ≥1）。 */
export const DUEL_MIN_SCENES = 1;

/**
 * 第 1 段的**固定形状**：1 场景 + 2 人物 + 2 道具（主人点名"首段必须均匀"）。
 * ★ 顺序就是界面上那一排的顺序（抽牌预览按它画），改顺序等于改玩法，先问主人。
 */
export const DUEL_FIRST_SEGMENT_SHAPE: readonly DuelCardKind[] = ["scene", "character", "character", "prop", "prop"];

/**
 * 卡组模型（预选页 / 下一轮对局接口都认这一份）。
 * ★ `total` 是**快照出来的张数**，不是判据：判据一律看 cardIds（有些卡组对象来自服务端，
 *   可能没带 total）。`duelDeckOf` 是唯一构造处，别在页面里手拼。
 */
export interface DuelDeck {
  id: string;
  name: string;
  cardIds: string[];
  total: number;
}

/** 账号库里的卡（这里只要 id + 卡种；不 import types.Card，保持零依赖） */
export interface DuelCardMeta {
  id: string;
  type: string;
}

/** 把账号卡种翻成对对碰卡种；背景 / 风格 / 认不出的回 null（不参与）。 */
export function duelKindOf(type: unknown): DuelCardKind | null {
  if (type === "character" || type === "scene" || type === "prop") return type;
  return null;
}

/** 从账号卡组（data/account.Deck）造对对碰卡组：唯一构造处。 */
export function duelDeckOf(source: { id: string; name: string; cardIds: readonly string[] }): DuelDeck {
  const cardIds = Array.isArray(source.cardIds) ? source.cardIds.filter((id): id is string => typeof id === "string") : [];
  return { id: source.id, name: source.name, cardIds: cardIds.slice(), total: cardIds.length };
}

// ────────────────────────────── 保底卡 ──────────────────────────────

/**
 * 两张主人点名的保底卡 + 一张道具兜底卡（见文件头的 ★）。
 * ★ id 是**模型内的虚拟卡**（不在账号库里）：预选页 / 抽牌预览 / 下一轮对局按 id 认它，
 *   名字在界面层用 Lingui 给（「空白地图」「路人甲」「备用道具」），这里不写界面文案。
 */
export const DUEL_FALLBACK_IDS = {
  scene: "duel.fallback.scene",
  character: "duel.fallback.character",
  prop: "duel.fallback.prop",
} as const satisfies Record<DuelCardKind, string>;

/** 保底卡各自是什么卡种（抽牌预览排版与下一轮 GameCard 适配都读它）。 */
export const DUEL_FALLBACK_KINDS: Record<string, DuelCardKind> = {
  [DUEL_FALLBACK_IDS.scene]: "scene",
  [DUEL_FALLBACK_IDS.character]: "character",
  [DUEL_FALLBACK_IDS.prop]: "prop",
};

export type DuelFallbackCards = Record<DuelCardKind, string>;

/** 调用方不传时的默认保底卡（三张；两张是主人点名的，第三张见文件头）。 */
export const DEFAULT_FALLBACKS: DuelFallbackCards = { ...DUEL_FALLBACK_IDS };

/**
 * 这张卡 id 是不是三张保底卡之一（`空白地图#3` 这种**实例 id** 也认：`#` 前那一段才是保底卡）。
 * ★ 2026-11-30 跨设备恢复：服务端不存卡目录，"快照里的卡是不是我这副牌的"只能 App 判；
 *   保底卡**不在卡组里**但合法（每段牌池不够时由它补位），判据不能只查卡组。
 * ★ 与 `duelCardBaseId`（duelGame.ts，给 art / labels 认实例）同一条 `#` 规则，但这里只回答"是不是保底卡"。
 */
export function isDuelFallbackCard(id: string): boolean {
  if (typeof id !== "string" || !id) return false;
  const at = id.indexOf("#");
  const base = at < 0 ? id : id.slice(0, at);
  return base === DUEL_FALLBACK_IDS.scene || base === DUEL_FALLBACK_IDS.character || base === DUEL_FALLBACK_IDS.prop;
}

// ────────────────────────────── 卡组合法性 ──────────────────────────────

/**
 * 不通过的原因码（**可读**：页面上把它们翻成一句话，判据只看 code 不看句子）。
 * ★ 这些码是「下一轮匹配前拦人」的唯一依据（服务端回 BAD_DECK 时也按这几类说人话），
 *   别在页面里另写 if（`count < 40 → 一句话`）—— 那句话会和这里各说各的。
 */
export type DuelDeckIssueCode =
  | "empty-deck"
  | "count-too-few"
  | "count-too-many"
  | "duplicate-card"
  | "unknown-card"
  | "unsupported-kind"
  | "characters-too-few"
  | "scenes-too-few";

export interface DuelDeckIssue {
  code: DuelDeckIssueCode;
  /** 规矩要求多少（count-too-few 的 40 / count-too-many 的 50 / 人物 3 / 场景 1） */
  need?: number;
  /** 实际多少（张数 / 某类卡数 / 重复卡数 …） */
  actual?: number;
  /** 涉及哪几张卡（认不出的 id / 不参与的卡 / 重复的 id）；页面最多列前几张 */
  cardIds?: string[];
}

/** 卡组按卡种的张数（**去重后**的真相；页面上的「人物 4 · 场景 3 · 道具 35」就是它） */
export interface DuelDeckCounts {
  character: number;
  scene: number;
  prop: number;
  /** 去重后的总张数（判 40~50 用的就是这个） */
  total: number;
}

export interface DuelDeckCheck {
  ok: boolean;
  counts: DuelDeckCounts;
  /** 空的 = 合法；否则按"先说最要紧的"排（页面的红字取第一条，全部列出来给人看） */
  issues: DuelDeckIssue[];
}

/** 卡种统计（去重：同一张卡出现两次只算一次，重复由 duplicate-card 单独报）。 */
export function duelDeckCounts(cardIds: readonly string[], cards: readonly DuelCardMeta[]): DuelDeckCounts {
  const kindById = new Map<string, DuelCardKind | null>();
  for (const card of cards) kindById.set(card.id, duelKindOf(card.type));
  const seen = new Set<string>();
  const counts: DuelDeckCounts = { character: 0, scene: 0, prop: 0, total: 0 };
  for (const id of cardIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const kind = kindById.get(id) ?? null;
    if (!kind) continue;
    counts[kind] += 1;
    counts.total += 1;
  }
  return counts;
}

/**
 * 卡组合法性 —— **唯一判据**（预选页的红字、主键灰不灰、下一轮匹配前的闸都读它）。
 *
 * 规矩（主人 2026-11-29 拍板）：
 *   · 40~50 张；人物 ≥3；场景 ≥1；道具不限（**可以为 0** —— 首段的 2 张道具由保底卡补）；
 *   · 只看得到自己的卡：id 不在 `cards` 里（被删了 / 别人的卡）→ unknown-card；
 *   · 背景卡 / 风格卡不参与 → unsupported-kind（灰掉并说清楚，不静默丢）；
 *   · 同一张卡只出现一次 → duplicate-card。
 * ★ 计数一律按**去重后**的卡算：40 张里有一张重复 = 实际只有 39 张，不能算合法。
 * ★ 顺序即优先级：空卡组只报一条；其余按「认不出 → 不参与 → 重复 → 张数 → 人物 → 场景」。
 */
export function validateDuelDeck(
  deck: { cardIds: readonly string[] },
  cards: readonly DuelCardMeta[],
): DuelDeckCheck {
  const cardIds = Array.isArray(deck.cardIds) ? deck.cardIds : [];
  const counts = duelDeckCounts(cardIds, cards);
  const issues: DuelDeckIssue[] = [];
  if (counts.total === 0 && cardIds.length === 0) {
    return { ok: false, counts, issues: [{ code: "empty-deck" }] };
  }

  const kindById = new Map<string, DuelCardKind | null>();
  for (const card of cards) kindById.set(card.id, duelKindOf(card.type));

  // 认不出 / 不参与：两者都是"这张卡进不了牌库"，但话不一样（被删 vs 本身不参加）
  const unknown: string[] = [];
  const unsupported: string[] = [];
  const duplicates: string[] = [];
  const seen = new Set<string>();
  for (const id of cardIds) {
    if (seen.has(id)) {
      if (!duplicates.includes(id)) duplicates.push(id);
      continue;
    }
    seen.add(id);
    const kind = kindById.get(id);
    if (kind === undefined) unknown.push(id);
    else if (kind === null) unsupported.push(id);
  }
  if (unknown.length) issues.push({ code: "unknown-card", actual: unknown.length, cardIds: unknown });
  if (unsupported.length) issues.push({ code: "unsupported-kind", actual: unsupported.length, cardIds: unsupported });
  if (duplicates.length) issues.push({ code: "duplicate-card", actual: duplicates.length, cardIds: duplicates });

  if (counts.total < DUEL_DECK_MIN_CARDS) {
    issues.push({ code: "count-too-few", need: DUEL_DECK_MIN_CARDS, actual: counts.total });
  } else if (counts.total > DUEL_DECK_MAX_CARDS) {
    issues.push({ code: "count-too-many", need: DUEL_DECK_MAX_CARDS, actual: counts.total });
  }
  if (counts.total > 0 && counts.character < DUEL_MIN_CHARACTERS) {
    issues.push({ code: "characters-too-few", need: DUEL_MIN_CHARACTERS, actual: counts.character });
  }
  if (counts.total > 0 && counts.scene < DUEL_MIN_SCENES) {
    issues.push({ code: "scenes-too-few", need: DUEL_MIN_SCENES, actual: counts.scene });
  }
  return { ok: issues.length === 0, counts, issues };
}

// ────────────────────────────── 抽牌（纯函数） ──────────────────────────────

export interface DraftedCard {
  /** 卡 id（保底卡也是 id：DUEL_FALLBACK_IDS 里那三个） */
  id: string;
  kind: DuelCardKind;
  /** true = 牌库里这一类没有了，用保底卡补的这一张（界面上要标「保底」） */
  fallback: boolean;
}

export interface DraftedSegment {
  /** 第几段（1~6） */
  segment: number;
  cards: DraftedCard[];
}

export interface DuelDraft {
  segments: DraftedSegment[];
  /** 从卡组里真抽出来的张数（不含保底） */
  realCount: number;
  /** 保底卡补了几张 */
  fallbackCount: number;
  /** 6 段抽完还剩多少张没进过牌库（40~50 张的卡组必然 ≥10 张） */
  unusedCount: number;
  /** 去重后的卡组张数（与 validateDuelDeck 的 counts.total 同一份算法） */
  deckTotal: number;
}

/** 随机源（与 rules.createRng 同一个形状；注入是为了"同一 seed 同一份抽牌"） */
export type DuelRng = () => number;

/**
 * 把卡组 id / 房号这类稳定字符串哈希成 32 位种子（FNV-1a）。
 * ★ 抽牌预览要**每次都一样**（同一套卡组翻到预览页看到的顺序不该跳），所以种子里不能有时间 / 随机数；
 *   下一轮真正的对局用 roomCode + playerId 当种子（契约见 docs/duel-mode.md「下一轮接口」）。
 */
export function draftSeedOf(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0 || 1;
}

/** rng 回的值夹到 [0,1)：越界 / NaN 一律当 0（宁可顺序固定，也不要抽牌崩掉） */
function unit(rng: DuelRng): number {
  const v = rng();
  return Number.isFinite(v) ? Math.min(0.999999999, Math.max(0, v)) : 0;
}

/** Fisher–Yates（就地打乱一份副本；同 seed 同顺序）。 */
export function shuffled<T>(items: readonly T[], rng: DuelRng): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(unit(rng) * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

/**
 * 抽 6 段牌 —— **纯函数**，不改入参、不依赖全局随机。
 *
 * 规则（主人 2026-11-29 拍板）：
 *   · 第 1 段：1 场景 + 2 人物 + 2 道具（DUEL_FIRST_SEGMENT_SHAPE）。不足用保底卡补，标 fallback；
 *   · 第 2~6 段：从**剩余卡池**抽 5 张（不分卡种）；同一张卡整局只出现一次；卡池耗尽用保底卡补；
 *   · 保底卡本身不占卡组，可以被同一段抽到两次（它不在账号库里，没有"同一张"可言）；
 *   · 卡组里出现重复 id 时**只认第一次**（validateDuelDeck 会报 duplicate-card，这里兜住
 *     "同一张卡只出现一次"这条不变量 —— 坏数据不许抽出两张一样的）。
 *
 * @param input.deck    卡组（只读 cardIds；别的字段一概不读）
 * @param input.cards   账号卡库（id → type）；不在里面的卡视为不可抽（与 validateDuelDeck 同一条）
 * @param input.rng     随机源（同一 seed 逐字段可复现）
 * @param input.fallbacks 三张保底卡（缺省 DEFAULT_FALLBACKS）
 */
export function drawDuelDraft(input: {
  deck: { cardIds: readonly string[] };
  cards: readonly DuelCardMeta[];
  rng: DuelRng;
  fallbacks?: Partial<DuelFallbackCards>;
}): DuelDraft {
  const fallbacks: DuelFallbackCards = { ...DEFAULT_FALLBACKS, ...(input.fallbacks ?? {}) };
  const kindById = new Map<string, DuelCardKind | null>();
  for (const card of input.cards) kindById.set(card.id, duelKindOf(card.type));

  // 去重 + 只留参与对局的三种卡；按卡种分池（各池内部先打乱，抽的时候从尾巴取）
  const seen = new Set<string>();
  const pools: Record<DuelCardKind, string[]> = { scene: [], character: [], prop: [] };
  const uniqueIds: string[] = [];
  for (const id of input.deck.cardIds) {
    if (typeof id !== "string" || seen.has(id)) continue;
    seen.add(id);
    const kind = kindById.get(id) ?? null;
    if (!kind) continue;
    uniqueIds.push(id);
    pools[kind].push(id);
  }
  for (const kind of ["scene", "character", "prop"] as const) pools[kind] = shuffled(pools[kind], input.rng);

  let realCount = 0;
  let fallbackCount = 0;
  const fill = (kind: DuelCardKind): DraftedCard => {
    const real = pools[kind].pop();
    if (real !== undefined) {
      realCount += 1;
      return { id: real, kind, fallback: false };
    }
    fallbackCount += 1;
    return { id: fallbacks[kind], kind, fallback: true };
  };
  /** 第 2~6 段缺牌时按固定顺序换保底卡（人物 → 场景 → 道具循环）：没有卡种要求，只要补满 5 张 */
  const fillerCycle: DuelCardKind[] = ["character", "scene", "prop"];
  let fillerAt = 0;

  const segments: DraftedSegment[] = [];
  // 第 1 段：形状固定（先抽它，剩下的才是第 2~6 段的池子 —— 顺序反了同一张卡会进两个池）
  segments.push({ segment: 1, cards: DUEL_FIRST_SEGMENT_SHAPE.map((kind) => fill(kind)) });
  // 第 2~6 段用的大池：**第 1 段抽完之后**剩下的真卡混在一起再打乱（不分卡种）
  const rest = shuffled([...pools.scene, ...pools.character, ...pools.prop], input.rng);
  const fillAny = (): DraftedCard => {
    const real = rest.pop();
    if (real !== undefined) {
      realCount += 1;
      const kind = kindById.get(real) ?? "character";
      return { id: real, kind, fallback: false };
    }
    const kind = fillerCycle[fillerAt % fillerCycle.length];
    fillerAt += 1;
    fallbackCount += 1;
    return { id: fallbacks[kind], kind, fallback: true };
  };
  // 第 2~6 段：剩余卡池里随机抽 5 张
  for (let segment = 2; segment <= DUEL_SEGMENTS; segment += 1) {
    const cards: DraftedCard[] = [];
    for (let i = 0; i < DUEL_SEGMENT_SIZE; i += 1) cards.push(fillAny());
    segments.push({ segment, cards });
  }

  return {
    segments,
    realCount,
    fallbackCount,
    unusedCount: uniqueIds.length - realCount,
    deckTotal: uniqueIds.length,
  };
}

/**
 * 抽牌预览里每一段的卡种分布（「第 1 段 1 场景 / 2 人物 / 2 道具」那句唯一实现）。
 * ★ 界面只负责摆字，别在组件里再 reduce 一遍（两处各算一次迟早一边把保底卡也算错）。
 */
export function draftKindCounts(segment: DraftedSegment): DuelDeckCounts {
  const counts: DuelDeckCounts = { character: 0, scene: 0, prop: 0, total: segment.cards.length };
  for (const card of segment.cards) counts[card.kind] += 1;
  return counts;
}
