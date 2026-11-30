#!/usr/bin/env node
// 构建门禁：对对碰**跨设备 / 清数据恢复桌面**（2026-11-30，服务端 PR #168 的 seatTable）的正反例实跑。
//
// ★★ 为什么要它：这条链的错全是「零报错但桌面上少了几张卡 / 多发一堆请求」——
//   · 服务端那一份没优先 ⇒ 换设备 / 清 App 数据之后重连还是一张空桌（本机 localStorage 已经没了）；
//   · 服务端那份不校验卡组 ⇒ 服务端脏数据（别人的卡 / 被删的卡）被摆上桌，认都认不出；
//   · 本机兜底没接上 ⇒ 断网时摆的卡在重连后全丢（服务端那一拍根本没上报成功）；
//   · 上报不去抖 ⇒ 拖一次卡发十几条 PUT；
//   · STALE_TABLE 弹错 ⇒ 每翻一段玩家就吃一条红字（那是正常时序，不是失败）。
//   这些都只有把「解析 → 选源 → 恢复 → 上报（假计时器）」整条跑一遍才看得见。
//
// ★ 一条规则都不在这里重写：import 线上那份 seatTable.ts / tableSnapshot.ts / duelGame.ts /
//   seatSync.ts 实跑。只有"接线在哪一行"这种没法在 Node 里执行的东西才做源码断言（与
//   check-game-lobby.mjs 读 rooms.ts 原文同一条做法）。
//
// 用法：node scripts/check-game-duel-seat.mjs
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const imp = (rel) => import(url.pathToFileURL(path.join(root, rel)).href);
const DG = await imp("src/studio/game/duel/duelGame.ts");
const TS = await imp("src/studio/game/duel/tableSnapshot.ts");
const ST = await imp("src/studio/game/duel/seatTable.ts");
const SY = await imp("src/studio/game/duel/seatSync.ts");
const R = await imp("src/studio/game/rules.ts");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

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
const rejects = (label, result, reason) => {
  negatives += 1;
  if (!result || result.ok) {
    problems.push(`${label}：本该被拒（${reason}），却通过了`);
    return;
  }
  if (result.reason !== reason) problems.push(`${label}：拒绝原因不对，want ${reason}，got ${result.reason}`);
};

// ────────────────────────────── 一副 40 张的合法卡组（与 3A 口径同一份） ──
const SEED = 15;
const FALLBACK = "duel.fallback.scene";
const cards = [];
const deckCardIds = [];
const push = (id, type) => {
  cards.push({ id, type, name: id });
  deckCardIds.push(id);
};
for (let i = 0; i < 5; i += 1) push(`st-char-${i}`, "character");
for (let i = 0; i < 3; i += 1) push(`st-scene-${i}`, "scene");
for (let i = 0; i < 32; i += 1) push(`st-prop-${i}`, "prop");
const seats = ["me", "ai-1", "ai-2", "ai-3"];
const setups = seats.map((id, index) =>
  index === 0
    ? { playerId: id, deck: { id: "deck-seat", name: "跨设备四人组", cardIds: deckCardIds }, cards }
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

const myPlayer = (state) => state.players.find((player) => player.id === "me");
const tableOf = (state) => {
  const me = myPlayer(state);
  return {
    roles: me.table.roles.map((card) => card?.id ?? null),
    scene: me.table.scene?.id ?? null,
    items: me.equipment.map((entry) => `${entry.roleCardId}<-${entry.item.id}`),
  };
};

/** 摆 2 角色 + 1 场景 + 挂 1 件道具（与玩家拖拽走同一批改法） */
function playTable(state) {
  const roles = myPlayer(state).bag.filter((card) => card.type === "role").slice(0, 2);
  for (const card of roles) {
    const placed = DG.duelPlaceCard(state, "me", card.id, null);
    ok(`摆角色 ${card.id}（自动落位）`, placed.ok);
    if (placed.ok) state = placed.state;
  }
  const scene = myPlayer(state).bag.find((card) => card.type === "scene");
  if (scene) {
    const placed = DG.duelPlaceCard(state, "me", scene.id, { kind: "scene" });
    ok(`摆场景 ${scene.id}`, placed.ok);
    if (placed.ok) state = placed.state;
  }
  const item = myPlayer(state).bag.find((card) => card.type === "item");
  const host = myPlayer(state).table.roles.find(Boolean);
  if (item && host) {
    const equipped = DG.duelEquipItem(state, "me", host.id, item.id);
    ok(`道具 ${item.id} 挂到 ${host.id}`, equipped.ok);
    if (equipped.ok) state = equipped.state;
  }
  return state;
}

// ────────────────────────────── 1. 服务端形状解析（与服务端 parseSeatTable 同一口径） ──
{
  const raw = {
    round: 3,
    roles: ["ch-2", null, "", undefined],
    scene: "sc-0",
    items: [{ roleCardId: "ch-2", itemCardId: "pr-25" }],
  };
  eq("解析：4 个角色位，空位三种写法都折成 null", ST.parseDuelSeatTable(raw), {
    round: 3,
    roles: ["ch-2", null, null, null],
    scene: "sc-0",
    items: [{ roleCardId: "ch-2", itemCardId: "pr-25" }],
  });
  eq("解析：null / undefined = 没有", [ST.parseDuelSeatTable(null), ST.parseDuelSeatTable(undefined)], [null, null]);
  eq("解析：缺 items = []（服务端同一条）", ST.parseDuelSeatTable({ round: 1, roles: [null, null, null, null], scene: null }), {
    round: 1,
    roles: [null, null, null, null],
    scene: null,
    items: [],
  });
  for (const [label, bad] of [
    ["段号不是正整数", { round: 0, roles: [null, null, null, null], scene: null, items: [] }],
    ["角色位不是 4 格", { round: 1, roles: [null, null, null], scene: null, items: [] }],
    ["角色位里是数字", { round: 1, roles: [7, null, null, null], scene: null, items: [] }],
    ["道具项缺字段", { round: 1, roles: [null, null, null, null], scene: null, items: [{ roleCardId: "x" }] }],
    ["items 不是数组", { round: 1, roles: [null, null, null, null], scene: null, items: "x" }],
    ["不是对象", "8"],
  ]) {
    negatives += 1;
    if (ST.parseDuelSeatTable(bad) !== null) problems.push(`解析反例没被拒：${label}`);
  }
}

// ────────────────────────────── 2. 从玩家状态打桌面（唯一构造处） ──
{
  let live = playTable(freshGame(1));
  const me = myPlayer(live);
  const table = ST.duelSeatTableFromPlayer(me, live.round);
  eq("构造：段号 = 当前段", table.round, 1);
  eq("构造：角色位恒 4 格", table.roles.length, 4);
  eq(
    "构造：与桌面上实际摆的一致",
    [table.roles.filter(Boolean).length, table.scene !== null, table.items.length],
    [me.table.roles.filter(Boolean).length, me.table.scene !== null, me.equipment.length],
  );
  ok("构造：道具项是 {roleCardId,itemCardId}", table.items.every((entry) => !!entry.roleCardId && !!entry.itemCardId));
  const snapshot = TS.duelSeatSnapshotOf(live, "me");
  eq("存档 → 线上形状：只取桌面四字段（不带 hand / trash）", Object.keys(ST.pickDuelSeatTable(snapshot)).sort(), [
    "items",
    "roles",
    "round",
    "scene",
  ]);
  eq("存档快照 = 桌面 + 手牌 + 废纸篓", Object.keys(snapshot).sort(), ["hand", "items", "roles", "round", "scene", "trash"]);
}

// ────────────────────────────── 3. 一致性：卡必须在本人卡组 + 保底卡里 ──
{
  const base = { round: 1, roles: ["st-char-0", null, null, null], scene: "st-scene-0", items: [] };
  ok("卡组闸：卡组里的卡通过", ST.duelSeatTableInDeck(base, deckCardIds));
  ok(
    "卡组闸：保底卡（含 #n 实例 id）也算合法",
    ST.duelSeatTableInDeck({ ...base, roles: [`${FALLBACK}#3`, "duel.fallback.character#1", null, null] }, deckCardIds),
  );
  negatives += 1;
  if (ST.duelSeatTableInDeck({ ...base, roles: ["别人的卡", null, null, null] }, deckCardIds)) {
    problems.push("卡组闸：不在这副牌里的卡本该整份不认");
  }
  negatives += 1;
  if (ST.duelSeatTableInDeck({ ...base, items: [{ roleCardId: "st-char-0", itemCardId: "ghost-prop" }] }, deckCardIds)) {
    problems.push("卡组闸：道具栏里的陌生卡本该整份不认");
  }
}

// ────────────────────────────── 4. 读取优先级：服务端 > 本机 > 空桌 ──
{
  let live = playTable(freshGame(1));
  const server = ST.duelSeatTableFromPlayer(myPlayer(live), live.round);
  const local = TS.duelSeatSnapshotOf(live, "me");
  const choose = (patch) =>
    ST.duelResumeSeatOf({ round: 1, server, local, deckCardIds, ...patch });

  eq("优先级：服务端有合法值 → 用服务端的", choose({}).source, "server");
  eq("优先级：服务端有合法值时，不会用本机那一份", choose({}).table.roles, server.roles);

  // ★ 段首的空桌（开局那一发）不许把本机更近的那一份挤掉：断网摆卡 → 重连正是这一格
  const emptyServer = { round: 1, roles: [null, null, null, null], scene: null, items: [] };
  eq("空桌：服务端空桌 + 本机有卡 → 用本机的（本机更近）", choose({ server: emptyServer }).source, "local");
  eq(
    "空桌：服务端空桌 + 本机也是空桌 → 空桌（用哪份都一样）",
    choose({ server: emptyServer, local: { ...local, roles: [null, null, null, null], scene: null, items: [] } }).source,
    "server",
  );
  eq(
    "空桌：服务端空桌 + 本机段号不符 → 段首空桌",
    choose({ server: emptyServer, local: { ...local, round: 2 } }).source,
    "server",
  );
  ok("空桌判据：段首空桌 = 空", ST.isDuelSeatTableEmpty(emptyServer));
  ok("空桌判据：有角色 / 场景 / 道具任一样都不算空", !ST.isDuelSeatTableEmpty(server));

  const stale = { ...server, round: 1 + 1 };
  eq("兜底：服务端段号不符 → 退回本机", choose({ server: stale }).source, "local");
  eq("兜底：服务端没有（null）→ 退回本机", choose({ server: null }).source, "local");
  eq("兜底：服务端卡不在卡组里 → 退回本机", choose({ server: { ...server, roles: ["ghost", null, null, null] } }).source, "local");
  eq("空桌：两边都没有 → none", choose({ server: null, local: null }).source, "none");
  eq(
    "空桌：服务端段号不符且没有本机存档 → none",
    choose({ server: stale, local: null }).source,
    "none",
  );
  eq(
    "空桌：本机存档段号不符也不算（宁可空桌，不摆上一段的卡）",
    choose({ server: null, local: { ...local, round: local.round + 1 } }).source,
    "none",
  );
  const picked = choose({});
  eq("优先级：返回的就是服务端那一份原文（逐字段）", picked.source === "server" ? picked.table : null, server);
}

// ────────────────────────────── 5. 恢复：服务端那份只有桌面，摆回原卡位 ──
{
  // 第 1 段：摆好 → 打服务端快照 → 「换设备」= 同 seed 重建（本机存档是空的）
  let live = playTable(freshGame(1));
  const before = tableOf(live);
  const handBefore = myPlayer(live).bag.length;
  const table = ST.duelSeatTableFromPlayer(myPlayer(live), live.round);
  const redo = freshGame(1);
  const handRedo = myPlayer(redo).bag.length;
  eq("恢复：重连那一手牌是这一段重发的 5 张", handRedo, 5);

  const restored = TS.restoreDuelSeatTable(redo, "me", table);
  ok("恢复：服务端桌面快照恢复成功（第 1 段）", restored.ok);
  if (restored.ok) {
    const after = tableOf(restored.state);
    eq("恢复：4 角色位逐位一致", after.roles, before.roles);
    eq("恢复：场景位一致", after.scene, before.scene);
    eq("恢复：道具挂载一致", after.items, before.items);
    eq(
      "恢复：手牌 = 重发那一手 - 摆上桌的卡（服务端没存手牌，不剔丢弃卡）",
      myPlayer(restored.state).bag.length,
      handRedo - (before.roles.filter(Boolean).length + (before.scene ? 1 : 0) + before.items.length),
    );
    eq("恢复：第 1 段清台后废纸篓仍是空的（服务端没有废纸篓）", restored.state.duel.seats.me.discarded.length, 0);
    ok("恢复：原快照打的时候手牌更少（摆过卡），证明两种恢复不是同一份", handBefore < handRedo);
  }

  // 反例：段号不符 / 认不出的卡 / 同一张卡摆两格 / 牌在卡组里但不是这一段那一手
  rejects("恢复：段 1 的桌面不许摆进第 2 段", TS.restoreDuelSeatTable(freshGame(2), "me", table), "round-mismatch");
  rejects(
    "恢复：认不出的卡 → 整份不恢复",
    TS.restoreDuelSeatTable(freshGame(1), "me", { ...table, roles: ["ghost-card", null, null, null], scene: null, items: [] }),
    "card-missing",
  );
  const handIds = myPlayer(freshGame(1)).bag.map((card) => card.id);
  rejects(
    "恢复：同一张卡摆两格（坏数据）→ 整份不恢复",
    TS.restoreDuelSeatTable(freshGame(1), "me", { round: 1, roles: [handIds[0], handIds[0], null, null], scene: null, items: [] }),
    "inconsistent",
  );
  const notDealt = deckCardIds.find((id) => !handIds.includes(id));
  rejects(
    "恢复：在卡组里、但不是这一段重发的那 5 张 → 摆不上去，整份不恢复",
    TS.restoreDuelSeatTable(freshGame(1), "me", { round: 1, roles: [notDealt, null, null, null], scene: null, items: [] }),
    "card-missing",
  );
  const classicish = { ...freshGame(1), mode: "classic" };
  rejects("恢复：不是对对碰的状态不恢复", TS.restoreDuelSeatTable(classicish, "me", table), "wrong-mode");
}

// ────────────────────────────── 6. 上报：去抖（假计时器 + 假发送） ──
/** 一个可手动推进的 backend：计时器排队、发送同步记账、可以排队指定结局 */
function fakeBackend(outcomes = []) {
  const timers = [];
  const sends = [];
  const warns = [];
  let seq = 0;
  return {
    sends,
    warns,
    timers,
    backend: {
      setTimer(callback, ms) {
        const id = (seq += 1);
        timers.push({ id, callback, ms });
        return id;
      },
      clearTimer(id) {
        const at = timers.findIndex((timer) => timer.id === id);
        if (at >= 0) timers.splice(at, 1);
      },
      warn(message) {
        warns.push(String(message));
      },
      send(roomCode, table) {
        sends.push({ roomCode, table });
        return Promise.resolve(outcomes.length > 0 ? outcomes.shift() : { ok: true });
      },
    },
    /** 让去抖窗口过去（跑掉当前所有计时器），再等发送链把结果记完 */
    async flushWindows() {
      while (timers.length > 0) timers.shift().callback();
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

const tableAt = (roles) => ({ round: 1, roles, scene: null, items: [] });

{
  const fake = fakeBackend();
  const sync = SY.createSeatSync(fake.backend);
  // 同一段连续 5 次摆卡（每次桌面都比上一次多一张）：只该有 1 个去抖计时器 → 1 条 PUT
  for (let i = 1; i <= 5; i += 1) {
    sync.publish("ROOMAA", tableAt(Array.from({ length: 4 }, (_, at) => (at < i ? `card-${at}` : null))));
  }
  eq("上报：5 次连续摆卡只排了 1 个去抖计时器", fake.timers.length, 1);
  eq("上报：去抖窗口按 400ms 排", fake.timers[0].ms, SY.SEAT_SYNC_DEBOUNCE_MS);
  await fake.flushWindows();
  eq("上报：5 次连续摆卡只发 1 条 PUT", fake.sends.length, 1);
  eq("上报：发出去的是最后那一份（整份覆盖，不是中间态）", fake.sends[0].table.roles, ["card-0", "card-1", "card-2", "card-3"]);
  eq("上报：成功计数", sync.stats.sent, 1);

  // 同一份内容再 publish（done 被点赞 / 结算那类动作触发）：不再发
  sync.publish("ROOMAA", tableAt(["card-0", "card-1", "card-2", "card-3"]));
  await fake.flushWindows();
  eq("上报：内容没变 → 不重复发", fake.sends.length, 1);
  ok("上报：内容没变的次数记进 skipped", sync.stats.skipped >= 1);

  // 第二波 5 次摆卡（换了一张）：又只发 1 条，累计 2 条
  for (let i = 1; i <= 5; i += 1) {
    sync.publish("ROOMAA", tableAt([`card-x${i}`, null, null, null]));
  }
  await fake.flushWindows();
  eq("上报：第二波 5 次摆卡仍然只多 1 条 PUT（累计 2）", fake.sends.length, 2);
}

// ────────────────────────────── 7. 上报错误策略：STALE_TABLE 静默 / NOT_DUEL 只 warn 一次 ──
{
  const fake = fakeBackend([{ ok: false, code: "STALE_TABLE" }]);
  const sync = SY.createSeatSync(fake.backend);
  sync.publish("ROOMBB", tableAt(["a", null, null, null]));
  await fake.flushWindows();
  eq("STALE_TABLE：发了 1 条、记进 stale", [fake.sends.length, sync.stats.stale], [1, 1]);
  eq("STALE_TABLE：不 warn、不弹错（没有任何日志）", fake.warns.length, 0);
  ok("STALE_TABLE：没有把这一局停掉（后面的桌面照发）", !sync.muted);
  sync.publish("ROOMBB", tableAt(["b", null, null, null]));
  await fake.flushWindows();
  eq("STALE_TABLE：下一份桌面照常发", fake.sends.length, 2);

  const fake2 = fakeBackend([{ ok: false, code: "NOT_DUEL" }]);
  const sync2 = SY.createSeatSync(fake2.backend);
  sync2.publish("ROOMCC", tableAt(["a", null, null, null]));
  await fake2.flushWindows();
  eq("NOT_DUEL：只 warn 一次", fake2.warns.length, 1);
  ok("NOT_DUEL：这一局停发（muted）", sync2.muted === true);
  sync2.publish("ROOMCC", tableAt(["b", null, null, null]));
  await fake2.flushWindows();
  eq("NOT_DUEL：之后不再发任何 PUT", fake2.sends.length, 1);
  eq("NOT_DUEL：也不再重复 warn", fake2.warns.length, 1);

  const fake3 = fakeBackend([{ ok: false, code: null }]);
  const sync3 = SY.createSeatSync(fake3.backend);
  sync3.publish("ROOMDD", tableAt(["a", null, null, null]));
  await fake3.flushWindows();
  ok("断网：失败不阻塞（不抛），也不静默到看不见", sync3.stats.failed === 1 && fake3.warns.length === 1);
  sync3.publish("ROOMDD", tableAt(["a", null, null, null]));
  await fake3.flushWindows();
  eq("断网：失败不记 lastSent → 下一次摆卡把同一份再发一遍", fake3.sends.length, 2);
}

// ────────────────────────────── 8. 交片内联：撤掉压着的 PUT ──
{
  const fake = fakeBackend();
  const sync = SY.createSeatSync(fake.backend);
  sync.publish("ROOMEE", tableAt(["a", null, null, null]));
  sync.settle("ROOMEE");
  await fake.flushWindows();
  eq("交片：内联带上桌面 → 压着的那一条 PUT 不发了", fake.sends.length, 0);
  ok("交片：别的房间的待发不受影响", (() => {
    const other = fakeBackend();
    const s = SY.createSeatSync(other.backend);
    s.publish("ROOMEE", tableAt(["a", null, null, null]));
    s.settle("ROOMFF");
    return other.timers.length === 1;
  })());
}

// ────────────────────────────── 9. 接线（这几行没法在 Node 里执行，只做源码断言） ──
{
  const roundsApi = read("src/api/game/rounds.ts");
  ok("接线：写端点 = PUT /api/game/rooms/:code/rounds/seat-table", roundsApi.includes("/rounds/seat-table") && roundsApi.includes("apiPut<unknown>"));
  ok("接线：回合快照解析 seatTable（读那一份）", /seatTable:\s*parseDuelSeatTable\(r\.seatTable\)/.test(roundsApi));
  ok("接线：交片体可选带 seatTable（同一次原子写）", /seatTable\?:\s*DuelSeatTable/.test(roundsApi));
  const roomsApi = read("src/api/game/rooms.ts");
  ok("接线：房间快照也解析 seatTable（重连两发并发读）", /seatTable:\s*parseDuelSeatTable\(r\.seatTable\)/.test(roomsApi));
  const entry = read("src/studio/game/ui/entryPayload.ts");
  ok("接线：交片请求体里内联桌面的唯一翻译", entry.includes("duelSeatTableFromPlayer") && entry.includes("seatTable"));
  const start = read("src/studio/game/ui/startFromLobby.ts");
  ok(
    "接线：重连读服务端优先（回合快照那份 → 房间快照兜底）",
    start.includes("duelResumeSeatOf") && /round\.seatTable\s*\?\?\s*remote\.seatTable/.test(start),
  );
  const store = read("src/studio/game/store.ts");
  ok("接线：每拍 done 两路都写（本机 + 节流上报）", store.includes("saveDuelTable") && store.includes("seatSync.publish"));
  ok("接线：服务端那一份走 restoreDuelSeatTable", store.includes("restoreDuelSeatTable"));
}

if (problems.length) {
  console.error(`✗ 对对碰桌面跨设备恢复检查：${problems.length} 条没过（正例 ${positives} / 反例 ${negatives}）`);
  for (const one of problems) console.error(`  · ${one}`);
  console.error("\n   规则正本：服务端 docs/api-contract.md「段内桌面快照」；App seatTable.ts / seatSync.ts 的文件头。\n");
  process.exit(1);
}
console.log(
  `✓ 对对碰桌面跨设备恢复检查通过：${positives} 条正例 + ${negatives} 条反例（形状 / 卡组闸 / 服务端优先 / 本机兜底 / 空桌 / 去抖 / STALE_TABLE 静默 / NOT_DUEL 停发）`,
);
