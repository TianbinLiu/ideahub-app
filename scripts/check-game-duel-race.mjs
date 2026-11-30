#!/usr/bin/env node
// 构建门禁：联机撮合的 409 抖动与「连发两次只开一局」（2026-11-29，主人点名的第三件）。
//
// ★★ 为什么要它：这两件事在界面上的症状都是**偶发**的 ——
//   · 409 带房号的第二发（自己发的那一发 + 轮询那一拍几乎同时回来）各自读快照 / 各自进房：
//     屏幕上闪一下房间屏、队列状态被 adopt 两次；真机上看起来像"点了两次开始"；
//   · 同一局「409 认房 → 大厅回正常态 → 再进一次」撞在一起时又 `startDuelGame` 一次：
//     state 整个被换掉（手牌重发 / 桌面清空 / 废纸篓归零），表现为"刷新一下重开了一局"。
//   这两条都没有异常可抓，只能把判据本身跑正反例。
//
// ★ 一条规则都不在这里重写：import 线上那份 `duel/matchRace.ts`（store 用的同一份）。
//
// 用法：node scripts/check-game-duel-race.mjs
import path from "node:path";
import url from "node:url";

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const M = await import(url.pathToFileURL(path.join(root, "src/studio/game/duel/matchRace.ts")).href);

const problems = [];
let positives = 0;
const eq = (label, got, want) => {
  positives += 1;
  if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`${label}\n      want ${JSON.stringify(want)}\n      got  ${JSON.stringify(got)}`);
};
const ok = (label, cond) => {
  positives += 1;
  if (!cond) problems.push(`${label}：期待成立，实际是假`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ────────────────────────────── 1. 409 认房的单飞：同一房号同时只跑一发 ──
{
  const gate = M.createRoomEntryGate();
  let runs = 0;
  let release;
  const run = async () => {
    runs += 1;
    await new Promise((resolve) => {
      release = resolve;
    });
    return true;
  };
  const first = gate.enter("K7M2QX", run);
  const second = gate.enter("K7M2QX", run);
  await sleep(0);
  eq("两发同时 409：真正读快照的次数", runs, 1);
  release();
  eq("两发放行后拿到同一份结果", [await first, await second], [true, true]);
  eq("两发都结束后跑过几次", runs, 1);

  // 跑完之后同房号还能重来一次（房间真的没了 / 换号时认房要能重来，不能被闸永久缓住）
  let rerun = 0;
  const again = await gate.enter("K7M2QX", async () => {
    rerun += 1;
    return false;
  });
  eq("前一轮结束后同房号能重新认房", [rerun, again], [1, false]);

  // 不同房号互不挡：两间房的 409 各自跑（这里第一发必须能独立返回）
  let other = 0;
  const a = await gate.enter("AAAAAA", async () => {
    other += 1;
    return true;
  });
  const b = await gate.enter("BBBBBB", async () => {
    other += 1;
    return true;
  });
  eq("不同房号的认房互不影响", [other, a, b], [2, true, true]);
}

// ────────────────────────────── 2. 开局闸：同一请求连发两次只开一局 ──
{
  const want = { roomCode: "K7M2QX", myUserId: "u-a" };
  const have = { stateOpen: false, roomCode: null, myUserId: null };
  let opens = 0;
  /** 线上 `startDuelOnlineFromLobby` 的判据用法：required = 真建局；false = 复用已经开着的那一局 */
  const request = () => {
    if (!M.duelOpenRequired(have, want)) return false;
    opens += 1;
    // 建局成功之后（startDuelGame 会写 online handoff）facts 变成"已开"
    have.stateOpen = true;
    have.roomCode = want.roomCode;
    have.myUserId = want.myUserId;
    return true;
  };
  eq("第一发：必须建局", request(), true);
  eq("第二发（同一请求连发）：不建局，复用那一局", request(), false);
  eq("同一请求连发两次之后：只开了一局", opens, 1);

  // 换房 / 换账号 / 单机局都不能被"已经开着"挡住
  const facts = (roomCode, myUserId, stateOpen = true) => ({ stateOpen, roomCode, myUserId });
  eq("另一间房 → 要建局", M.duelOpenRequired(facts("AAAAAA", "u-a"), want), true);
  eq("同一间房但换了账号 → 要建局（不能复用别人的局）", M.duelOpenRequired(facts("K7M2QX", "u-b"), want), true);
  eq("没开着局 → 要建局", M.duelOpenRequired(facts("K7M2QX", "u-a", false), want), true);
  eq("同一间房同一账号且已开着 → 不建局", M.duelOpenRequired(facts("K7M2QX", "u-a"), want), false);
  eq("联机凭据缺字段（单机局）→ 要建局", M.duelOpenRequired({ stateOpen: true, roomCode: null, myUserId: null }, want), true);
}

if (problems.length) {
  console.error(`✗ 对对碰 409 / 开局幂等检查：${problems.length} 条没过（共 ${positives} 条）`);
  for (const one of problems) console.error(`  · ${one}`);
  process.exit(1);
}
console.log(`✓ 对对碰 409 / 开局幂等检查通过：${positives} 条断言（单飞认房 1 次 / 连发两次只开 1 局）`);
