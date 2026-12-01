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
 * ★ 2026-11-30 跨设备恢复：**服务端也有桌面了**（PR #168，`seatTable`）。服务端只存桌面四字段，
 *   没有手牌 / 废纸篓，所以恢复有两份实现、分工明确：
 *   · `restoreDuelSeat`（本机存档，桌面 + 手牌 + 废纸篓三者一致）—— 同一台设备刷新 / 断网兜底；
 *   · `restoreDuelSeatTable`（服务端那一份，只摆桌面）—— 换设备 / 清 App 数据之后靠它把卡摆回来，
 *     手牌就用重连重发的那一手（服务端没存，多出来的那几张是这一段里丢弃过的，接受）。
 *   选哪一份不在这里判：`seatTable.duelResumeSeatOf`（服务端优先、localStorage 兜底、都没有空桌）。
 *
 * ★ 与规则层的关系：摆卡 / 装备仍走 `rules.placeOnTable` / `rules.equipItem`（不另造一份摆法），
 *   这一层只做「快照 ↔ 状态」的翻译与"三者一致"的校验。
 */
import { equipItem, placeOnTable } from "../rules.ts";
import { isDuel, stableDiscardOrder } from "./duelGame.ts";
import { duelSeatTableFromPlayer, type DuelSeatTable } from "./seatTable.ts";
import type { GameCard, GameState, TableSlot } from "../types.ts";

/**
 * 一名玩家**当前这一段**的牌桌快照（写进 localStorage 的就是这一份）。
 * ★ `hand` / `trash` 与桌面一起存：三者是同一段里的三个面，少存一个就会恢复出"桌面对了、手牌多了"。
 * ★ 桌面四字段来自 `seatTable.DuelSeatTable`（与服务端那一份**同一份形状**）：线上的那一格没有
 *   手牌 / 废纸篓（服务端不抽牌），两边共用一个接口，别各抄一份。
 */
export interface DuelSeatSnapshot extends DuelSeatTable {
  /** 手牌（= `player.bag`，顺序即界面上的顺序） */
  hand: string[];
  /** 废纸篓（整局累计；顺序 = 实例 id 升序，见 duelGame.stableDiscardOrder） */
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
    // 桌面那一半（roles / scene / items）只有一处翻译：与节流上报 / 交片内联共用
    ...duelSeatTableFromPlayer(player, state.round),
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
 *   ④ 废纸篓整份换成快照那一份（顺序 = 实例 id 升序，刷新前后逐项一致；见 stableDiscardOrder）。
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
  // ★ 老版本写下的存档可能是"掉落顺序"：恢复时顺手归一成稳定顺序（同一堆卡刷新前后逐项一致）
  const orderedTrash = stableDiscardOrder(trash);

  return {
    ok: true,
    state: {
      ...next,
      players: next.players.map((candidate) =>
        candidate.id === playerId ? { ...candidate, bag: hand } : candidate,
      ),
      duel: {
        seats: { ...next.duel!.seats, [playerId]: { ...seatNow, discarded: orderedTrash } },
      },
    },
  };
}

/**
 * **服务端那一份**桌面快照 → 状态（跨设备 / 清 App 数据之后重连，任务 A 场景；2026-11-30）。
 *
 * 前提与 `restoreDuelSeat` 相同：`state` 已经是「重连后、服务端当前段」的那一局，
 * 玩家手上拿着这一段重发的 5 张牌、桌面是空的。区别只有一个：
 * **服务端没有手牌 / 废纸篓**，所以这里只把桌面摆回去，手牌就是重发的那一手（摆上桌的卡从背包里少掉）。
 *
 * ★ 为什么不做"把桌面上没有的手牌剔掉"：服务端没存手牌，剔不了。那一段里换下 / 拆掉的卡会
 *   回到手牌里（多出来几张）—— 这是服务端只存桌面的**已知取舍**（契约原文：hand / trash 是本机事实），
 *   比"跨设备重连只有空桌"好得多；同一台设备刷新仍然走 `restoreDuelSeat`，三者依旧逐位一致。
 * ★ 卡必须都在**重连这一手牌**里才摆得上去（`placeOnTable` 只认背包里的卡）：
 *   认不全 = 整份不还原（半份桌面比空桌更像"卡丢了"，与 `restoreDuelSeat` 同一条）。
 *   段号不符 / 同一张卡在快照里出现两次（坏数据）同样整份不还原。
 */
export function restoreDuelSeatTable(state: GameState, playerId: string, table: DuelSeatTable): DuelRestore {
  if (!isDuel(state) || !state.duel) return { ok: false, reason: "wrong-mode" };
  const player = state.players.find((candidate) => candidate.id === playerId);
  const seat = state.duel.seats[playerId];
  if (!player || !seat) return { ok: false, reason: "unknown-player" };
  if (table.round !== state.round) return { ok: false, reason: "round-mismatch" };

  const ids = [
    ...table.roles.filter((id): id is string => typeof id === "string" && id.length > 0),
    ...(table.scene ? [table.scene] : []),
    ...table.items.map((entry) => entry.itemCardId),
  ];
  // 一次性摆上桌的这张卡：重连这一手牌里得有；同一张卡出现两次 = 坏数据（保底卡实例 id 也是唯一的）
  const inBag = new Set(player.bag.map((card) => card.id));
  if (ids.some((id) => !inBag.has(id))) return { ok: false, reason: "card-missing" };
  if (new Set(ids).size !== ids.length) return { ok: false, reason: "inconsistent" };

  let next = state;
  for (let index = 0; index < table.roles.length; index += 1) {
    const cardId = table.roles[index];
    if (!cardId) continue;
    const placed = placeOnTable(next, playerId, cardId, { kind: "role", index });
    if (!placed.ok) return { ok: false, reason: "inconsistent" };
    next = placed.state;
  }
  if (table.scene) {
    const placed = placeOnTable(next, playerId, table.scene, { kind: "scene" });
    if (!placed.ok) return { ok: false, reason: "inconsistent" };
    next = placed.state;
  }
  for (const entry of table.items) {
    const equipped = equipItem(next, playerId, entry.roleCardId, entry.itemCardId);
    if (!equipped.ok) return { ok: false, reason: "inconsistent" };
    next = equipped.state;
  }
  // 手牌 / 废纸篓原样留着（重发的那一手 + 清台后的空废纸篓）：这一层只负责桌面
  return { ok: true, state: next };
}
