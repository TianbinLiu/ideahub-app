#!/usr/bin/env node
// 构建门禁：对对碰**段内刷新恢复桌面**（2026-11-29，主人点名的第二件）的正反例实跑。
//
// ★★ 为什么要它：这条链的错全是「零报错但屏幕上卡丢了」——
//   · 只存桌面不存手牌 / 废纸篓 ⇒ 刷新后桌面对了，手牌多一张、废纸篓少一张（这一段里换下 / 拆掉的卡）；
//   · 快照恢复不按卡位、走"第一个空位" ⇒ 三位角色位空两格时，第 3 位的卡摆到第 1 位；
//   · 段号不核对 ⇒ 上一段的桌面被摆进这一段的空桌；
//   · 保底卡实例 id（`空白地图#3`）不按同一 seed 重放 ⇒ 快照里的卡在重连那一局里认不出来。
//   这些只有把「摆好 → 打快照 → 同一 seed 重建 → 恢复 → 逐位比对」整条跑一遍才看得见。
//
// ★ 一条规则都不在这里重写：import 线上那份 tableSnapshot.ts / duelGame.ts / rules.ts 实跑。
// ★ "刷新"的模拟方式与线上 `startDuelGame(resumeRound)` 逐字同一条：`createDuelGame(同 seed)`
//   → `dealDuelSegment` → `beginOnlineDuelRound(服务端当前段)`；恢复走 `restoreDuelSeat`。
//
// 用法：node scripts/check-game-duel-resume.mjs
import path from "node:path";
import url from "node:url";

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const DG = await import(url.pathToFileURL(path.join(root, "src/studio/game/duel/duelGame.ts")).href);
const TS = await import(url.pathToFileURL(path.join(root, "src/studio/game/duel/tableSnapshot.ts")).href);
const R = await import(url.pathToFileURL(path.join(root, "src/studio/game/rules.ts")).href);

const problems = [];
let positives = 0;
let negatives = 0;
const show = (v) => JSON.stringify(v);
const eq = (label, got, want) => {
  positives += 1;
  if (show(got) !== show(want)) problems.push(`${label}\n      want ${show(want)}\n      got  ${show(got)}`);
};
const ok = (label, cond) => {
  positives += 1;
  if (!cond) problems.push(`${label}：期待成立，实际是假`);
};
const rejects = (label, result, code) => {
  negatives += 1;
  if (!result || result.ok) {
    problems.push(`${label}：本该被拒（${code}），却通过了`);
    return;
  }
  if (result.reason !== code) problems.push(`${label}：拒绝原因不对，want ${code}，got ${result.reason}`);
};

// ────────────────────────────── 造一副 40 张的合法卡组（3A 的口径） ──
// ★ 这个 seed 是挑过的：第 3 段手牌里恰好 1 角色 + 1 场景 + 3 道具
//   （别的 seed 可能抽到一段全是道具 —— 那条路径测不到桌面恢复）。
const SEED = 15;
const cards = [];
const cardIds = [];
const push = (id, type) => {
  cards.push({ id, type, name: id });
  cardIds.push(id);
};
for (let i = 0; i < 5; i += 1) push(`rs-char-${i}`, "character");
for (let i = 0; i < 3; i += 1) push(`rs-scene-${i}`, "scene");
for (let i = 0; i < 32; i += 1) push(`rs-prop-${i}`, "prop");
const seats = ["me", "ai-1", "ai-2", "ai-3"];
const setups = seats.map((id, index) =>
  index === 0
    ? { playerId: id, deck: { id: "deck-resume", name: "刷新四人组", cardIds }, cards }
    : DG.aiDuelSetup(id),
);

/** 线上 `startDuelGame` 的重连那一段（同 seed → 建局 → 发第 1 段 → 补到服务端当前段） */
function freshGame(round = 1) {
  let state = DG.createDuelGame(setups, R.createRng(SEED));
  const dealt = DG.dealDuelSegment(state);
  if (!dealt.ok) throw new Error(`dealDuelSegment: ${dealt.reason}`);
  state = dealt.state;
  if (round > 1) {
    const jumped = DG.beginOnlineDuelRound(state, round);
    if (!jumped.ok) throw new Error(`beginOnlineDuelRound(${round}): ${jumped.reason}`);
    state = jumped.state;
  }
  return state;
}

/** 逐位比对：4 角色位 / 场景位 / 道具挂载 / 手牌的**顺序** / 废纸篓的**顺序** */
function tableOf(state) {
  const me = state.players.find((player) => player.id === "me");
  const seat = state.duel.seats.me;
  return {
    roles: me.table.roles.map((card) => card?.id ?? null),
    scene: me.table.scene?.id ?? null,
    items: me.equipment.map((entry) => `${entry.roleCardId}<-${entry.item.id}`),
    hand: me.bag.map((card) => card.id),
    trash: seat.discarded.map((card) => card.id),
  };
}

const pick = (state, type) => state.players[0].bag.find((card) => card.type === type);

/** 摆 2 角色 + 1 场景 + 1 道具（道具挂第 1 位角色）—— 与玩家拖拽走同一批改法 */
function playTable(state) {
  const roles = state.players[0].bag.filter((card) => card.type === "role").slice(0, 2);
  for (const card of roles) {
    const placed = DG.duelPlaceCard(state, "me", card.id, null);
    ok(`摆角色 ${card.id}（自动落位）`, placed.ok);
    if (placed.ok) state = placed.state;
  }
  const scene = pick(state, "scene");
  if (scene) {
    const placed = DG.duelPlaceCard(state, "me", scene.id, { kind: "scene" });
    ok(`摆场景 ${scene.id}`, placed.ok);
    if (placed.ok) state = placed.state;
  }
  const item = pick(state, "item");
  const host = state.players[0].table.roles.find(Boolean);
  if (item && host) {
    const equipped = DG.duelEquipItem(state, "me", host.id, item.id);
    ok(`道具 ${item.id} 挂到 ${host.id}`, equipped.ok);
    if (equipped.ok) state = equipped.state;
  }
  return state;
}

// ────────────────────────────── 1. 第 1 段段内刷新：逐位恢复 ──
{
  let live = playTable(freshGame(1));
  // 再换一次卡：被换下的那张进废纸篓（这条最长，第三段那个场景才真正考到废纸篓的顺序）
  const extraRole = live.players[0].bag.find((card) => card.type === "role");
  if (extraRole) {
    const replaced = DG.duelPlaceCard(live, "me", extraRole.id, { kind: "role", index: 0 });
    ok("换掉第 1 位角色（被换下的进废纸篓）", replaced.ok);
    if (replaced.ok) live = replaced.state;
  }
  const before = tableOf(live);
  const snapshot = TS.duelSeatSnapshotOf(live, "me");
  ok("快照打出来了（段 1）", !!snapshot);
  eq("快照里 4 个角色位都在", snapshot.roles.length, 4);
  ok("快照里至少有 2 个角色 + 1 个场景 + 1 件道具", snapshot.roles.filter(Boolean).length >= 2 && !!snapshot.scene && snapshot.items.length >= 1);

  // 「刷新」：同一 seed 重建 + 服务端说还在第 1 段
  const restored = TS.restoreDuelSeat(freshGame(1), "me", snapshot);
  ok("段 1 快照恢复成功", restored.ok);
  if (restored.ok) {
    const after = tableOf(restored.state);
    eq("段 1 刷新前后：4 角色位逐位一致", after.roles, before.roles);
    eq("段 1 刷新前后：场景位一致", after.scene, before.scene);
    eq("段 1 刷新前后：道具挂载一致", after.items, before.items);
    eq("段 1 刷新前后：手牌（含顺序）一致", after.hand, before.hand);
    eq("段 1 刷新前后：废纸篓（含顺序）一致", after.trash, before.trash);
  }
}

// ────────────────────────────── 2. 第 3 段段内刷新：桌面 / 手牌 / 废纸篓三者一致 ──
{
  // 真实路径：第 1 段摆卡交片 → 翻段 → …… 这里只关心"第 3 段的桌面"，用同一份 beginOnlineDuelRound
  let live = freshGame(1);
  live = playTable(live);
  // 第 1 段里换掉一张（进废纸篓）—— 刷新后废纸篓的顺序要与这一拍完全一致
  const throwaway = live.players[0].bag.find((card) => card.type === "role");
  if (throwaway) {
    const replaced = DG.duelPlaceCard(live, "me", throwaway.id, { kind: "role", index: 1 });
    if (replaced.ok) live = replaced.state;
  }
  const jumped = DG.beginOnlineDuelRound(live, 3);
  ok("服务端推到第 3 段（清台 + 重发）", jumped.ok);
  if (!jumped.ok) throw new Error(`beginOnlineDuelRound(3): ${jumped.reason}`);
  live = playTable(jumped.state);
  // 第 3 段再挂第二件道具（同一角色最多 3 件）：让"道具挂载"不是 1 条而是 2 条，恢复时逐条比对
  const host = live.players[0].table.roles.find(Boolean);
  const secondItem = live.players[0].bag.find((card) => card.type === "item");
  if (host && secondItem) {
    const equipped = DG.duelEquipItem(live, "me", host.id, secondItem.id);
    ok("第 3 段给同一角色挂第二件道具", equipped.ok);
    if (equipped.ok) live = equipped.state;
  }
  eq("第 3 段：当前段号", [live.round, DG.duelSegmentOf(live)], [3, 3]);
  const before = tableOf(live);
  ok("第 3 段的废纸篓里有东西（前几段翻段清台进来的）", before.trash.length > 0);
  ok("第 3 段桌上有角色 + 场景 + 至少 2 件道具", before.roles.filter(Boolean).length >= 1 && !!before.scene && before.items.length >= 2);
  ok("第 3 段的手牌少于 5 张（摆上桌 + 挂道具）", before.hand.length < 5);

  const snapshot = TS.duelSeatSnapshotOf(live, "me");
  const restored = TS.restoreDuelSeat(freshGame(3), "me", snapshot);
  ok("段 3 快照恢复成功", restored.ok);
  if (restored.ok) {
    const after = tableOf(restored.state);
    const diffs = [
      ["角色位", after.roles, before.roles],
      ["场景位", [after.scene], [before.scene]],
      ["道具", after.items, before.items],
      ["手牌", after.hand, before.hand],
      ["废纸篓", after.trash, before.trash],
    ];
    for (const [label, got, want] of diffs) eq(`段 3 刷新前后：${label}逐位一致`, got, want);
    // 打印一份逐位读数，报告里直接抄
    console.log("段 3 逐位比对（刷新前 = 刷新后）：", JSON.stringify({ roles: before.roles, scene: before.scene, items: before.items, hand: before.hand, trash: before.trash }, null, 0));
    eq("段 3 刷新前后：桌面上摆的卡数不变", after.roles.filter(Boolean).length + (after.scene ? 1 : 0), before.roles.filter(Boolean).length + (before.scene ? 1 : 0));
    eq(
      "段 3 刷新前后：手牌 + 桌面 + 装备 + 废纸篓的总张数都不变",
      after.hand.length + after.roles.filter(Boolean).length + (after.scene ? 1 : 0) + after.items.length + after.trash.length,
      before.hand.length + before.roles.filter(Boolean).length + (before.scene ? 1 : 0) + before.items.length + before.trash.length,
    );
  }
}

// ────────────────────────────── 3. 反例：段号不符 / 卡认不出 / 不是对对碰 ──
{
  const live = playTable(freshGame(1));
  const snapshot = TS.duelSeatSnapshotOf(live, "me");
  const wrongRound = TS.restoreDuelSeat(freshGame(2), "me", snapshot);
  rejects("段 1 的快照不许摆进第 2 段", wrongRound, "round-mismatch");

  const ghost = { ...snapshot, roles: ["ghost-card", ...snapshot.roles.slice(1)] };
  rejects("快照里有这一局认不出的卡 → 整份不恢复", TS.restoreDuelSeat(freshGame(1), "me", ghost), "card-missing");

  // 手牌里混一张不属于这一段的卡（快照自相矛盾）：整份不恢复，而不是恢复出一份错桌面
  const mixed = { ...snapshot, hand: [...snapshot.hand, "not-in-this-segment"] };
  rejects("快照手牌里有这一局认不出的卡 → 整份不恢复", TS.restoreDuelSeat(freshGame(1), "me", mixed), "card-missing");

  const classicish = { ...freshGame(1), mode: "classic" };
  rejects("不是对对碰的状态不恢复", TS.restoreDuelSeat(classicish, "me", snapshot), "wrong-mode");

  // 快照打不出来（不是对对碰）→ 不落盘
  eq("经典状态打不出对对碰快照", TS.duelSeatSnapshotOf(classicish, "me"), null);
}

// ────────────────────────────── 4. 服务端桌面优先的重连：废纸篓从重放重建也会洗牌 ──
// ★★ 2026-12-01 双端验收缺陷 2 的回归：本机重连优先用服务端那份桌面（它没有废纸篓），
//   废纸篓由 `createDuelGame` + `beginOnlineDuelRound` 重放清台重建。重放时卡都在手里，
//   清台顺序是"发牌顺序"；而现玩那一段结束时的清台顺序取决于卡当时在手里还是桌上 ——
//   同一堆卡两种排列。修法是把废纸篓按实例 id 定序（duelGame.stableDiscardOrder）。
{
  // 现玩：第 1 段摆卡 → 换卡（产生废纸篓）→ 服务端直接推到第 3 段（清台两次）
  let live = playTable(freshGame(1));
  const swapped = live.players[0].bag.find((card) => card.type === "role");
  if (swapped) {
    const replaced = DG.duelPlaceCard(live, "me", swapped.id, { kind: "role", index: 0 });
    if (replaced.ok) live = replaced.state;
  }
  const jumped = DG.beginOnlineDuelRound(live, 3);
  ok("现玩推到第 3 段（两次清台进废纸篓）", jumped.ok);
  const before = jumped.ok ? tableOf(jumped.state).trash : [];
  ok("第 3 段废纸篓里有前两段清台的卡", before.length >= 10);
  // 重连（服务端桌面优先）那一份：同一 seed 从空局重放，废纸篓由 clearBoardToDiscard 重建
  const replay = freshGame(3);
  const fromReplay = tableOf(replay).trash;
  eq("服务端桌面优先的重连：重放重建的废纸篓顺序与刷新前逐项一致", fromReplay, before);
  // 顺序就是实例 id 升序 —— 换成语言 / 换一台设备也是同一张清单
  const sorted = [...before].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  eq("废纸篓顺序 = 实例 id 升序（稳定排序键）", before, sorted);
}

if (problems.length) {
  console.error(`✗ 对对碰刷新恢复检查：${problems.length} 条没过（正例 ${positives} / 反例 ${negatives}）`);
  for (const one of problems) console.error(`  · ${one}`);
  process.exit(1);
}
console.log(`✓ 对对碰刷新恢复检查通过：${positives} 条正例 + ${negatives} 条反例（段 1 / 段 3 逐位一致）`);
