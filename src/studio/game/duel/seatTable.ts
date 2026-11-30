/**
 * 对对碰：段内桌面快照的**线上形状**与「重连时用哪一份桌面」的唯一判据
 * （2026-11-30，跨设备恢复；服务端契约 ideahub-server PR #168 / `docs/api-contract.md`
 * 「工坊对局：创意对对碰」的「段内桌面快照」一节）。
 *
 * ★★ 为什么要单开这一份（而不是都写进 tableSnapshot.ts）：
 *   服务端存的那一份只有**桌面四个字段**（`round / roles / scene / items`），没有手牌 / 废纸篓
 *   （那两样是本机事实，服务端不抽牌）。而 `tableSnapshot.DuelSeatSnapshot` 是"本机存档"那一份，
 *   多带 `hand` / `trash`。两边的**交集**就是这个文件里的 `DuelSeatTable` ——
 *   · `DuelSeatSnapshot extends DuelSeatTable`：本机存档 = 桌面 + 手牌 + 废纸篓，一份形状两处用；
 *   · api 层解析服务端回包时只认 `DuelSeatTable`，不把一个"服务端永远没有的 hand"读成空数组。
 *   ★ 字段名与服务端 `config/gameDuel.parseSeatTable` **逐字一致**：漂了不会报错，只会重连出空桌。
 *
 * ★ 零运行时依赖的旁支：只值引用 `rules.TABLE_ROLE_SLOTS`（零依赖模块）与 `draft.isDuelFallbackCard`
 *   （零依赖模块），所以 api 层与 Node 检查脚本都能直接 import 它（见 `scripts/check-game-duel-seat.mjs`）。
 *   `import type` 那两条在运行时被擦掉，不构成 tableSnapshot ↔ seatTable 的循环。
 */
import { TABLE_ROLE_SLOTS } from "../rules.ts";
import { isDuelFallbackCard } from "./draft.ts";
import type { GamePlayer } from "../types";
import type { DuelSeatSnapshot } from "./tableSnapshot.ts";

/** 一个卡 id 的**合理长度上限**（服务端 `CARD_ID_MAX` 是同一档；超了就是坏数据，不是"另一张卡"）。 */
const CARD_ID_MAX = 200;

/**
 * 服务端存 / 回的那一份「这一段桌面」（与 App `DuelSeatSnapshot` 的桌面部分逐字一致）。
 * ★ `roles` 恒 4 格、空位是 `null`（不是空串）：服务端 `TABLE_ROLES = 4`，长度不对整份不认。
 */
export interface DuelSeatTable {
  /** 段号（1~6）：与当前段不符的那一份在服务端就不会回给 App，这里读到不符也整份不用 */
  round: number;
  /** 4 个角色位（从左到右；null = 空位），值是卡片实例 id */
  roles: (string | null)[];
  /** 场景位 */
  scene: string | null;
  /** 挂在角色身上的道具（顺序 = 装备顺序，不影响规则，只用于逐位比对） */
  items: { roleCardId: string; itemCardId: string }[];
}

function asRecord(raw: unknown): Record<string, unknown> | null {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}

/** 一张卡 id：掐掉首尾空白后非空、长度合理；不是字符串 = null（空位）。 */
function cardIdOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const id = raw.trim();
  if (!id || Array.from(id).length > CARD_ID_MAX) return null;
  return id;
}

/**
 * 服务端回包 / 本机存档里的 `seatTable` → 认得的形状（**唯一的形状入口**）。
 *
 * ★ 口径与服务端 `parseSeatTable` 同一条（同一条规则两端各写一遍是会漂的，所以这里的判据对着它写）：
 *   `null` = 没有 / 清空；对象形状不对、`round` 不是正整数、`roles` 不是 4 格、`items` 不是数组 → null。
 *   空位三种写法（null / 缺 / 空串）都认成 null（服务端整份覆盖时也认）。
 * ★ 认不出回 null 而**不是抛**：重连时快照是**锦上添花**（铁律八：这一条坏了不该把开局拦住）。
 */
export function parseDuelSeatTable(raw: unknown): DuelSeatTable | null {
  if (raw === null || raw === undefined) return null;
  const r = asRecord(raw);
  if (!r) return null;
  const round = r.round;
  if (typeof round !== "number" || !Number.isInteger(round) || round < 1) return null;
  if (!Array.isArray(r.roles) || r.roles.length !== TABLE_ROLE_SLOTS) return null;
  const roles: (string | null)[] = [];
  for (const value of r.roles) {
    // 空位：null / 缺 / 空串 → null；字符串但空白 / 超长 → 整份不认（那是坏数据，不是空位）
    if (value === null || value === undefined || value === "") {
      roles.push(null);
      continue;
    }
    const id = cardIdOf(value);
    if (!id) return null;
    roles.push(id);
  }
  let scene: string | null = null;
  if (r.scene !== null && r.scene !== undefined && r.scene !== "") {
    scene = cardIdOf(r.scene);
    if (!scene) return null;
  }
  const itemsRaw = r.items === undefined || r.items === null ? [] : r.items;
  if (!Array.isArray(itemsRaw)) return null;
  const items: { roleCardId: string; itemCardId: string }[] = [];
  for (const entry of itemsRaw) {
    const e = asRecord(entry);
    if (!e) return null;
    const roleCardId = cardIdOf(e.roleCardId);
    const itemCardId = cardIdOf(e.itemCardId);
    if (!roleCardId || !itemCardId) return null;
    items.push({ roleCardId, itemCardId });
  }
  return { round, roles, scene, items };
}

/**
 * 一名玩家**此刻桌面**的线上形状（唯一构造处：本机存档 / 节流上报 / 交片内联三处共用）。
 * ★ 角色位按 `TABLE_ROLE_SLOTS` 补齐 / 截断：服务端只收恰好 4 格，桌面上多出来的格子这里不扔，
 *   但也不发 —— 规则层本来就不会让第 5 张角色卡上桌，这一句只是保证"发出去的永远是合法形状"。
 */
export function duelSeatTableFromPlayer(
  player: Pick<GamePlayer, "table" | "equipment">,
  round: number,
): DuelSeatTable {
  const roles: (string | null)[] = [];
  for (let index = 0; index < TABLE_ROLE_SLOTS; index += 1) roles.push(player.table.roles[index]?.id ?? null);
  return {
    round: Math.max(1, Math.floor(round)),
    roles,
    scene: player.table.scene?.id ?? null,
    items: player.equipment.map((entry) => ({ roleCardId: entry.roleCardId, itemCardId: entry.item.id })),
  };
}

/**
 * 本机存档（多带手牌 / 废纸篓）→ 线上形状：**只取桌面那四个字段**。
 * ★ 直接用对象展开会把 `hand` / `trash` 也发给服务端 —— 服务端会忽略，但那是把本机事实多送一趟，
 *   而且下次有人照这个形状读服务端回包时会以为服务端存了手牌。
 */
export function pickDuelSeatTable(snapshot: DuelSeatTable): DuelSeatTable {
  return {
    round: snapshot.round,
    roles: snapshot.roles.slice(),
    scene: snapshot.scene,
    items: snapshot.items.map((entry) => ({ roleCardId: entry.roleCardId, itemCardId: entry.itemCardId })),
  };
}

/**
 * 服务端回来的这张桌面，**卡是不是都在本人卡组（含保底卡）里**（任务第 4 条的一致性校验）。
 *
 * ★ 为什么服务端判不了、要 App 再判一次：服务端没有卡目录（它只存卡组指纹），
 *   "这张卡在不在你的卡组里"只有本机能认。与 `restoreDuelSeat` 的"重连那一局里认不认得出"是两道闸：
 *   · 这一道判**语义**（不是我这副牌的卡 → 整份脏数据，扔）；
 *   · 那一道判**可行性**（牌在卡组里、但不是这一段重发的那 5 张 → 摆不上去，扔）。
 * ★ 保底卡（`duel.fallback.*` 与 `#n` 实例 id）不在卡组里，但它们**合法**：判据只在 `draft.isDuelFallbackCard`。
 */
export function duelSeatTableInDeck(table: DuelSeatTable, deckCardIds: readonly string[]): boolean {
  const deck = new Set(deckCardIds);
  const known = (id: string | null): boolean => !id || deck.has(id) || isDuelFallbackCard(id);
  return table.roles.every(known) && known(table.scene) && table.items.every((entry) => known(entry.roleCardId) && known(entry.itemCardId));
}

/**
 * 这张桌面是**空桌**吗（4 个角色位全空 + 没有场景 + 没有道具）。
 *
 * ★ 为什么要单独判它：空桌 = "这一段还没有摆过卡"（开局 / 翻段那一刻服务端收的就是这一份）。
 *   同一段里出现「服务端空桌 + 本机有卡」时，本机那一份**一定更近**：摆卡那几发 PUT 没上报成功
 *   （断网 / 被杀 / 400ms 去抖窗口里 App 被关），而服务端还停在段首的空桌。
 *   判据见 `duelResumeSeatOf` —— 没有这一条的话，"断网摆卡 → 重连"会被段首那份空桌覆盖成空桌。
 */
export function isDuelSeatTableEmpty(table: DuelSeatTable): boolean {
  return !table.roles.some((id) => typeof id === "string" && id.length > 0) && !table.scene && table.items.length === 0;
}

/**
 * 重连时桌面快照从哪儿来（**唯一判据**；任务第 2 条）：
 * `server` = 服务端 `seatTable`（跨设备 / 清数据也能恢复）＞ `local` = 本机存档（断网 / 老服务端 / 服务端没这一份）
 * ＞ `none` = 两边都没有（空桌）。
 *
 * ★ 服务端那一份要过三道闸才用：
 *   ① 段号 = 当前段（越段快照会把上一段的卡摆进这一段）；
 *   ② 卡都在本人卡组 / 保底卡里（`duelSeatTableInDeck`）；
 *   ③ **不是"服务端空桌 + 本机有卡"**：服务端的空桌只可能是段首那一份（开局时的一发空桌），
 *      而本机有卡说明摆过、只是那几发没上报成功 —— 本机更近，拿本机（见 `isDuelSeatTableEmpty`）。
 *   任何一道不过 → **整份不用**，落回本机存档。
 * ★ 本机存档不再过卡组闸：它是同一台设备、同一副牌写下的（写的时候就已经是桌上摆着的卡），
 *   它自己的严格校验在 `restoreDuelSeat`（那一层判"重连这一局认不认得出这些卡"）。
 */
export type DuelResumeSeat =
  | { source: "server"; table: DuelSeatTable }
  | { source: "local"; snapshot: DuelSeatSnapshot }
  | { source: "none" };

export function duelResumeSeatOf(input: {
  /** 服务端当前段（重连按它对齐） */
  round: number;
  /** 服务端快照里本人那一份（`null` = 没存过 / 段号不符 / 卡组认不出 / 老服务端没有这一位） */
  server: DuelSeatTable | null;
  /** 本机 localStorage 那一份（已按房间 + 账号 + 段号筛过） */
  local: DuelSeatSnapshot | null;
  /** 本人卡组（重连那一副，`duelDeckForResume` 认出来的同一副）的 cardIds */
  deckCardIds: readonly string[];
}): DuelResumeSeat {
  const round = Math.max(1, Math.floor(input.round));
  const local = input.local && input.local.round === round ? input.local : null;
  const server = input.server;
  const localHasCards = !!local && !isDuelSeatTableEmpty(local);
  if (server && server.round === round && duelSeatTableInDeck(server, input.deckCardIds)) {
    if (!(isDuelSeatTableEmpty(server) && localHasCards)) return { source: "server", table: server };
  }
  if (local) return { source: "local", snapshot: local };
  return { source: "none" };
}
