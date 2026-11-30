/**
 * 对对碰：**一段的桌面快照**（2026-11-29，刷新 / 重连恢复桌面用）。
 *
 * ★★ 为什么需要它：联机局的牌桌是本机事实（卡组 / 抽牌 / 桌面 / 废纸篓都不在服务端），
 *   刷新 / App 被杀之后本机只剩「房间码 + 服务端账号」这条恢复记录；重连走的是
 *   `createDuelGame(同 seed) → beginOnlineDuelRound(服务端当前段)` —— 那条路只能把**段与手牌**
 *   重新摆出来（每段抽 5 张是确定的），**桌面上摆好的卡会整片消失**（`advanceDuelSegment` 每段清台）。
 *   所以段内每一拍都要把「桌面 4 角色位 + 场景位 + 道具挂载」连同**手牌 / 废纸篓**一起存档：
 *   只存桌面的话，手牌与废纸篓会与刷新前对不上（这一段里换下 / 拆掉的卡回不到正确的位置）。
 *
 * ★ 只存**卡片实例 id**，不存卡面：卡面（卡种 / 名字 / 品质）在恢复时由重连那一局的
 *   `seat.catalog` 或本段重发的手牌里认回来 —— 存卡面反而会与卡库漂（改过名的卡恢复出旧名字）。
 *   实例 id 对保底卡尤其重要（`空白地图#3` 这种 `#n` 是座位级的发牌序号，同一 seed 逐段重放才认得出）。
 *
 * ★ 恢复是**严格**的：快照里的任何一张卡在重连后的这一局里找不到（卡库变了 / 服务端段号跳了 /
 *   快照是上一段的），整份不还原，保留重发的那一手牌 —— 半份桌面比没有桌面更像"卡丢了"。
 *   调用方（store.startDuelGame）只把成功的那种结果写回去，失败留一句 warn（不拦开局）。
 *
 * ★ 与规则层的关系：摆卡 / 装备仍走 `rules.placeOnTable` / `rules.equipItem`（不另造一份摆法），
 *   这一层只做「快照 ↔ 状态」的翻译与"三者一致"的校验。
 */
import { equipItem, placeOnTable } from "../rules.ts";
import { isDuel } from "./duelGame.ts";
import type { GameCard, GameState, TableSlot } from "../types.ts";

/**
 * 一名玩家**当前这一段**的牌桌快照（写进 localStorage 的就是这一份）。
 * ★ `hand` / `trash` 与桌面一起存：三者是同一段里的三个面，少存一个就会恢复出"桌面对了、手牌多了"。
 */
export interface DuelSeatSnapshot {
  /** 段号（1~6）：恢复时只认与服务端当前段相同的那一份，别的段一律作废 */
  round: number;
  /** 4 个角色位（从左到右；null = 空位），值是卡片实例 id */
  roles: (string | null)[];
  /** 场景位 */
  scene: string | null;
  /** 挂在角色身上的道具（顺序 = 装备顺序，不影响规则，只用于逐位比对） */
  items: { roleCardId: string; itemCardId: string }[];
  /** 手牌（= `player.bag`，顺序即界面上的顺序） */
  hand: string[];
  /** 废纸篓（整局累计，顺序即掉落顺序） */
  trash: string[];
}

export type DuelRestoreFailure = "wrong-mode" | "unknown-player" | "round-mismatch" | "card-missing" | "inconsistent";
export type DuelRestore = { ok: true; state: GameState } | { ok: false; reason: DuelRestoreFailure };

/** 打一份快照；不是联机对对碰 / 认不出玩家 = null（调用方据此不写盘）。 */
export function duelSeatSnapshotOf(state: GameState, playerId: string): DuelSeatSnapshot | null {
  if (!isDuel(state) || !state.duel) return null;
  const seat = state.duel.seats[playerId];
  const player = state.players.find((candidate) => candidate.id === playerId);
  if (!seat || !player) return null;
  return {
    round: state.round,
    roles: player.table.roles.map((card) => card?.id ?? null),
    scene: player.table.scene?.id ?? null,
    items: player.equipment.map((entry) => ({ roleCardId: entry.roleCardId, itemCardId: entry.item.id })),
    hand: player.bag.map((card) => card.id),
    trash: seat.discarded.map((card) => card.id),
  };
}

/** 快照里的全部卡片 id（恢复前先按它核对"这一局里有没有这些卡"）。 */
function idsOf(snapshot: DuelSeatSnapshot): string[] {
  return [
    ...snapshot.roles.filter((id): id is string => typeof id === "string"),
    ...(snapshot.scene ? [snapshot.scene] : []),
    ...snapshot.items.map((entry) => entry.itemCardId),
    ...snapshot.hand,
    ...snapshot.trash,
  ];
}

/**
 * 快照 → 状态（**唯一的恢复实现**）。
 *
 * 前提：`state` 已经是「重连后、服务端当前段」的那一局（`createDuelGame` + `beginOnlineDuelRound`），
 * 玩家手上拿着这一段重发的 5 张牌、桌面是空的。做法：
 *   ① 按快照把角色 / 场景摆回**原来的卡位**（显式 slot，不靠"第一个空位"—— 三位角色位空两格时
 *      自动落位会把第 3 位的卡摆到第 1 位）；
 *   ② 按快照把道具挂回角色；
 *   ③ 手牌按快照重排，并丢掉"快照里不在手牌"的多余牌（那几张是这一段里换下 / 拆下来丢进废纸篓的）；
 *   ④ 废纸篓整份换成快照那一份（顺序也就是刷新前屏幕上的顺序）。
 *
 * ★ 为什么多余牌不补进废纸篓：快照里的废纸篓**已经**包含它们（快照是同一拍打的），
 *   再补一次就是重复计数（废纸篓上会看到两张一样的卡）。
 */
export function restoreDuelSeat(state: GameState, playerId: string, snapshot: DuelSeatSnapshot): DuelRestore {
  if (!isDuel(state) || !state.duel) return { ok: false, reason: "wrong-mode" };
  const player = state.players.find((candidate) => candidate.id === playerId);
  const seat = state.duel.seats[playerId];
  if (!player || !seat) return { ok: false, reason: "unknown-player" };
  if (snapshot.round !== state.round) return { ok: false, reason: "round-mismatch" };

  // 重连那一局里已经能认出的卡：本段手牌 + 上一拍废纸篓（重放清台得到的那一份）
  const known = new Map<string, GameCard>();
  const remember = (card: GameCard | null | undefined) => {
    if (card) known.set(card.id, card);
  };
  player.bag.forEach(remember);
  player.table.roles.forEach(remember);
  remember(player.table.scene);
  player.equipment.forEach((entry) => remember(entry.item));
  seat.discarded.forEach(remember);
  for (const id of idsOf(snapshot)) {
    if (!known.has(id)) return { ok: false, reason: "card-missing" };
  }

  let next = state;
  const slotOf = (index: number): TableSlot => ({ kind: "role", index });
  for (let index = 0; index < snapshot.roles.length; index += 1) {
    const cardId = snapshot.roles[index];
    if (!cardId) continue;
    const placed = placeOnTable(next, playerId, cardId, slotOf(index));
    if (!placed.ok) return { ok: false, reason: "inconsistent" };
    next = placed.state;
  }
  if (snapshot.scene) {
    const placed = placeOnTable(next, playerId, snapshot.scene, { kind: "scene" });
    if (!placed.ok) return { ok: false, reason: "inconsistent" };
    next = placed.state;
  }
  for (const entry of snapshot.items) {
    const equipped = equipItem(next, playerId, entry.roleCardId, entry.itemCardId);
    if (!equipped.ok) return { ok: false, reason: "inconsistent" };
    next = equipped.state;
  }

  const after = next.players.find((candidate) => candidate.id === playerId);
  const seatNow = next.duel!.seats[playerId];
  if (!after || !seatNow) return { ok: false, reason: "unknown-player" };
  // 手牌：以快照的顺序与名单为准。多出来的 = 这一段里丢掉的（已在快照废纸篓里），不补、不回手牌。
  const hand: GameCard[] = [];
  for (const id of snapshot.hand) {
    const card = after.bag.find((candidate) => candidate.id === id);
    if (!card) return { ok: false, reason: "inconsistent" };
    hand.push(card);
  }
  const stray = after.bag.filter((card) => !snapshot.hand.includes(card.id));
  if (stray.some((card) => !snapshot.trash.includes(card.id))) return { ok: false, reason: "inconsistent" };
  const trash: GameCard[] = [];
  for (const id of snapshot.trash) {
    const card = known.get(id);
    if (!card) return { ok: false, reason: "card-missing" };
    trash.push(card);
  }
  if (trash.length !== snapshot.trash.length) return { ok: false, reason: "inconsistent" };

  return {
    ok: true,
    state: {
      ...next,
      players: next.players.map((candidate) =>
        candidate.id === playerId ? { ...candidate, bag: hand } : candidate,
      ),
      duel: {
        seats: { ...next.duel!.seats, [playerId]: { ...seatNow, discarded: trash } },
      },
    },
  };
}
