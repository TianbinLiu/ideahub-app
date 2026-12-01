#!/usr/bin/env node
// 构建门禁：对局**流程机 + 三机位**（2026-11-28，主人点名的相机与流程这一轮）。
//
// ★★ 为什么必须有这一道：这一轮改的两件事**错了都不报错**——
//   · 第 1 轮不开商店：改错时界面上只是"第一轮商店栏又自动弹出来了"，只有对着屏幕看才发现；
//     而 `finishStyle` / `nextRound` / 联机重连三条路各写一次 `shopOpen: true` 时，改一处漏两处。
//   · 相机：三机位参数 / 过渡时长 / 环视上限 / 点 NPC 的距离全是数，写错只会表现为"镜头有点怪"；
//     自由环视不在商店时还接着手势，症状是"俯视桌面拖一下视角歪了"（没有报错、没有红字）。
//   所以这里跟 rules / phases 的检查同一条纪律：**import 线上那一份纯模块**（matchFlow / gameCamSpec），
//   正反例实跑；接线（React 那一半）用源码断言钉住，不重写一遍逻辑。
//
// 用法：node scripts/check-game-matchflow.mjs
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const load = (rel) => import(url.pathToFileURL(path.join(root, rel)).href);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const M = await load("src/studio/game/matchFlow.ts");
const C = await load("src/studio/scene/gameCamSpec.ts");

const problems = [];
let positive = 0;
const fail = (msg) => problems.push(msg);
const eq = (label, got, want) => {
  positive += 1;
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) fail(`${label}\n      want ${w}\n      got  ${g}`);
};
const ok = (label, cond) => {
  positive += 1;
  if (!cond) fail(`${label}：期待成立，实际是假`);
};
const near = (label, got, want, eps = 1e-6) => {
  positive += 1;
  if (!(Math.abs(got - want) <= eps)) fail(`${label}: want ${want}±${eps} got ${got}`);
};

// ── 1. 阶段名与顺序（主人给的那条链）─────────────────────────────────────────
console.log("1) 流程阶段（MATCH_STAGES / INITIAL_MATCH_FLOW）");
{
  eq("阶段顺序逐字是主人给的那条链（事件回合在选风格之后、桌面之前）", M.MATCH_STAGES, [
    "matching",
    "stylePick",
    "event",
    "table",
    "shop",
    "placing",
    "generating",
    "waiting",
    "voting",
    "leaderboard",
    "nextPhase",
  ]);
  eq("一开始是 matching（还没建局，镜头归大厅）", M.INITIAL_MATCH_FLOW, { stage: "matching", phaseIndex: 0 });
  eq("匹配完成 → stylePick（全屏浮层）", M.matchFlowAfterStart(), { stage: "stylePick", phaseIndex: 0 });
  eq("round 1（事件回合）→ phaseIndex 0（出片回合还没开始）", M.phaseIndexOf(1, 2), 0);
  eq("round 2（事件回合）→ phaseIndex 0", M.phaseIndexOf(2, 2), 0);
  eq("round 3（第 1 个出片回合）→ phaseIndex 0", M.phaseIndexOf(3, 2), 0);
  eq("round 4（第 2 个出片回合）→ phaseIndex 1", M.phaseIndexOf(4, 2), 1);
  eq("round 8（第 6 个出片回合）→ phaseIndex 5", M.phaseIndexOf(8, 2), 5);
  eq("联机（没有事件回合）：round 2 → phaseIndex 1（与接这一轮之前一致）", M.phaseIndexOf(2, 0), 1);
  eq("坏值（NaN）不把 NaN 传给镜头", M.phaseIndexOf(Number.NaN, 2), 0);
  eq("负数也夹到 0", M.phaseIndexOf(-3, 2), 0);
  eq("事件回合判定：第 1、2 回合是", [M.isEventRoundOf(1, 2), M.isEventRoundOf(2, 2), M.isEventRoundOf(3, 2)], [true, true, false]);
  eq("联机没有事件回合", [M.isEventRoundOf(1, 0), M.isEventRoundOf(2, 0)], [false, false]);
}

// ── 2. 第 1 轮不开商店（★★ 主人点名）──────────────────────────────────────
console.log("2) 第 1 轮不自动开商店（shopAutoOpen）");
{
  eq("第 1 期（phaseIndex 0）不自动开", M.shopAutoOpen(0), false);
  eq("第 2 期自动开（回合间要买卡）", M.shopAutoOpen(1), true);
  eq("第 3 期起继续自动开", M.shopAutoOpen(2), true);
  eq("负数不当成第 1 期之后", M.shopAutoOpen(-1), false);
}

// ── 3. 商店开关幂等（连点 / StrictMode 双跑不抖）────────────────────────────
console.log("3) 商店开关（setShopOpen / canToggleShop）");
{
  const table = { stage: "table", phaseIndex: 0 };
  const shop = M.setShopOpen(table, true);
  eq("桌面 → 商店", shop.stage, "shop");
  ok("已经是商店再开：**同一个对象**（引用不变 = 订阅不重渲 = 不抖）", M.setShopOpen(shop, true) === shop);
  const back = M.setShopOpen(shop, false);
  eq("商店 → 桌面", back.stage, "table");
  ok("已经是桌面再关：同一个对象", M.setShopOpen(table, false) === table);
  for (const stage of ["matching", "stylePick", "event", "placing", "generating", "waiting", "voting", "leaderboard", "nextPhase"]) {
    const flow = { stage, phaseIndex: 3 };
    eq(`${stage} 里商店开关是空操作`, M.setShopOpen(flow, true).stage, stage);
  }
  eq("table / shop 两格可以开", [M.canToggleShop("table"), M.canToggleShop("shop")], [true, true]);
  eq("其余格不许开", ["event", "placing", "generating", "waiting", "voting", "leaderboard"].map(M.canToggleShop), [false, false, false, false, false, false]);
}

// ── 4. 规则阶段 → 流程阶段（store 的唯一同步点）──────────────────────────────
console.log("4) reconcileMatchFlow（规则阶段 → 流程阶段）");
{
  const at = (phase, shopOpen = false, stage = "matching") => M.reconcileMatchFlow({ stage, phaseIndex: 0 }, { phase, shopOpen }).stage;
  eq("没有 state（没开局）→ matching", at(null), "matching");
  eq("rules style → stylePick", at("style"), "stylePick");
  eq("rules ready（我选完 AI 没选完）→ 仍是 stylePick", at("ready"), "stylePick");
  eq("rules shop + 商店栏收起 → 桌面（第 1 轮落地就这一格）", at("shop", false), "table");
  eq("rules shop + 商店栏开着 → shop", at("shop", true), "shop");
  eq("rules create → placing", at("create"), "placing");
  eq("rules screening → voting（两屏合一，投票页下一轮做）", at("screening"), "voting");
  eq("rules voting → voting", at("voting"), "voting");
  eq("rules event → event（事件独占一回合，不再挂在排行榜上）", at("event"), "event");
  eq("rules round-end（出片回合）→ leaderboard（结算屏）", M.reconcileMatchFlow({ stage: "voting", phaseIndex: 0 }, { phase: "round-end", shopOpen: false, round: 3, eventRoundCount: 2 }).stage, "leaderboard");
  eq("rules round-end（事件回合）→ **回桌面**（主人流程：关闭事件屏回桌面，不弹排行）", M.reconcileMatchFlow({ stage: "event", phaseIndex: 0 }, { phase: "round-end", shopOpen: false, round: 1, eventRoundCount: 2 }).stage, "table");
  eq("联机（没有事件回合）round-end 照旧 → leaderboard", M.reconcileMatchFlow({ stage: "event", phaseIndex: 0 }, { phase: "round-end", shopOpen: false, round: 2, eventRoundCount: 0 }).stage, "leaderboard");
  eq("rules over → leaderboard（结束屏也在这一格）", at("over"), "leaderboard");
  // generating / waiting 在 rules.phase 里看不出来（都属 create），必须保留现场
  eq("create 里正在出片：保留 generating", at("create", false, "generating"), "generating");
  eq("create 里已交片等其他人：保留 waiting", at("create", false, "waiting"), "waiting");
  eq("换期（shop）时 generating 不残留", at("shop", true, "generating"), "shop");
  ok("阶段没变时返回同一个对象（每写一次 state 不白重渲）", (() => {
    const f = { stage: "table", phaseIndex: 0 };
    return M.reconcileMatchFlow(f, { phase: "shop", shopOpen: false }) === f;
  })());

  // ── 2026-11-29（阶段 3B 创意对对碰）：同一张翻译表加 mode 参数 —— duel 跳过 stylePick / event / shop ──
  const duelAt = (phase, stage = "matching", shopOpen = false) =>
    M.reconcileMatchFlow({ stage, phaseIndex: 0 }, { phase, shopOpen, mode: "duel" }).stage;
  eq("duel：style → table（没有选风格屏）", duelAt("style"), "table");
  eq("duel：shop 且商店栏开着也 → table（没有商店）", duelAt("shop", "matching", true), "table");
  eq("duel：event → table（没有事件回合）", duelAt("event"), "table");
  eq("duel：create → table（桌面就是摆卡页）", duelAt("create"), "table");
  eq("duel：create 时 generating 保留现场", duelAt("create", "generating"), "generating");
  eq("duel：create 时 waiting 保留现场", duelAt("create", "waiting"), "waiting");
  eq("duel：screening / voting → voting", [duelAt("screening"), duelAt("voting")], ["voting", "voting"]);
  eq("duel：round-end / over → leaderboard", [duelAt("round-end"), duelAt("over")], ["leaderboard", "leaderboard"]);
  eq(
    "duel：没有 state → matching",
    M.reconcileMatchFlow({ stage: "matching", phaseIndex: 0 }, { phase: null, shopOpen: false, mode: "duel" }).stage,
    "matching",
  );
  eq("duel 开局直接在桌面（matchFlowAfterDuelStart）", M.matchFlowAfterDuelStart(), { stage: "table", phaseIndex: 0 });
  // 经典路径一个字段没变：不传 mode / mode: "classic" 都还是老那一张表
  eq("不传 mode 时仍按经典（shop + 开着 → shop）", M.reconcileMatchFlow({ stage: "table", phaseIndex: 1 }, { phase: "shop", shopOpen: true }).stage, "shop");
  eq("mode: classic 显式传也按经典（style → stylePick）", M.reconcileMatchFlow({ stage: "matching", phaseIndex: 0 }, { phase: "style", shopOpen: false, mode: "classic" }).stage, "stylePick");
}

// ── 5. 生成 / 交片 / 投票 / 排行榜 / 下一期：能进能出（占位也要走通）──────────
console.log("5) 流程转移（generating / waiting / voting / leaderboard / nextPhase）");
{
  const placing = { stage: "placing", phaseIndex: 0 };
  const generating = M.startGenerating(placing);
  eq("placing → generating", generating.stage, "generating");
  eq("table 也能直接出片（老路径：桌面点生成）", M.startGenerating({ stage: "table", phaseIndex: 0 }).stage, "generating");
  eq("stylePick 不能直接进 generating（坏状态按不动处理）", M.startGenerating({ stage: "stylePick", phaseIndex: 0 }).stage, "stylePick");
  eq("出片结束回 placing（失败要能改词重试）", M.finishGenerating(generating).stage, "placing");
  eq("交片 → waiting", M.markSubmitted(placing).stage, "waiting");
  eq("重复交片不抖（同一个对象）", (() => {
    const w = { stage: "waiting", phaseIndex: 0 };
    return M.markSubmitted(w) === w;
  })(), true);
  eq("重交 / 改片回 placing", M.backToPlacing({ stage: "waiting", phaseIndex: 0 }).stage, "placing");
  eq("全员就绪 → voting", M.enterVoting({ stage: "waiting", phaseIndex: 0 }).stage, "voting");
  eq("投票完 → leaderboard", M.openLeaderboard({ stage: "voting", phaseIndex: 0 }).stage, "leaderboard");
  eq("关排行榜 → nextPhase", M.closeLeaderboard({ stage: "leaderboard", phaseIndex: 0 }).stage, "nextPhase");
  eq("nextPhase（第 2 个出片回合）→ shop（自动开商店）", M.advancePhase({ stage: "nextPhase", phaseIndex: 0 }, 1), { stage: "shop", phaseIndex: 1 });
  eq("nextPhase（第 1 个出片回合，理论上走不到）→ table（不开商店）", M.advancePhase({ stage: "nextPhase", phaseIndex: 0 }, 0), { stage: "table", phaseIndex: 0 });
  eq("不在 nextPhase 调 advancePhase 是空操作", M.advancePhase({ stage: "table", phaseIndex: 0 }, 1).stage, "table");
  eq("不在 leaderboard 调 close 是空操作", M.closeLeaderboard({ stage: "voting", phaseIndex: 0 }).stage, "voting");
  // ★ 2026-11-28（事件回合）：event 与 voting / leaderboard 同层，能进能出；出口是**回桌面**。
  eq("stylePick → event（第 1 回合就是事件回合）", M.enterEvent({ stage: "stylePick", phaseIndex: 0 }).stage, "event");
  eq("table → event（下一回合是事件回合）", M.enterEvent({ stage: "table", phaseIndex: 0 }).stage, "event");
  eq("nextPhase → event", M.enterEvent({ stage: "nextPhase", phaseIndex: 0 }).stage, "event");
  eq("已经在 event：同一个对象（不抖）", (() => {
    const f = { stage: "event", phaseIndex: 0 };
    return M.enterEvent(f) === f;
  })(), true);
  eq("出片中途不能弹事件（placing 进来按不动）", M.enterEvent({ stage: "placing", phaseIndex: 0 }).stage, "placing");
  eq("event 收尾 → table（回桌面，不是排行榜）", M.closeEvent({ stage: "event", phaseIndex: 0 }).stage, "table");
  eq("不在 event 调 closeEvent 是空操作", M.closeEvent({ stage: "table", phaseIndex: 0 }).stage, "table");
}

// ── 6. 相机：三机位 / 限幅 / 拉近 ──────────────────────────────────────────
console.log("6) 三机位（cameraModeOf / freeLookOf / gameCamSpec）");
{
  eq("matching 镜头不归对局这一套", M.cameraModeOf("matching"), "off");
  eq("商店 = NPC 正前", M.cameraModeOf("shop"), "npcFront");
  eq("桌面 / 事件 / 摆卡 / 生成 / 等待 / 投票 / 排行榜 = 固定俯视", [
    "stylePick",
    "event",
    "table",
    "placing",
    "generating",
    "waiting",
    "voting",
    "leaderboard",
    "nextPhase",
  ].map(M.cameraModeOf), ["tableTop", "tableTop", "tableTop", "tableTop", "tableTop", "tableTop", "tableTop", "tableTop", "tableTop"]);
  eq("自由环视只有商店这一格", M.MATCH_STAGES.map((s) => [s, M.freeLookOf(s)]), [
    ["matching", false],
    ["stylePick", false],
    ["event", false],
    ["table", false],
    ["shop", true],
    ["placing", false],
    ["generating", false],
    ["waiting", false],
    ["voting", false],
    ["leaderboard", false],
    ["nextPhase", false],
  ]);

  eq("过渡上限 0.6 s", C.GAME_CAM.transitionMs, 600);
  ok("过渡时长 ≤ 主人给的上限", C.GAME_CAM.transitionMs <= 600);
  eq("NPC 正前基准距离 1.6 m", C.GAME_CAM.npcFrontDistance, 1.6);
  eq("点 NPC 拉近到 0.8 m", C.GAME_CAM.npcCloseDistance, 0.8);
  eq("距离上下限 0.8~1.6 m", [C.GAME_CAM.distanceMin, C.GAME_CAM.distanceMax], [0.8, 1.6]);
  eq("环视上限 ±6° / ±3°", [C.GAME_CAM.freeLookMaxYawDeg, C.GAME_CAM.freeLookMaxPitchDeg], [6, 3]);

  // 纯位姿：头骨 (0,1,0)、面朝 +x，站在 1.6 m 外 = (1.6,1,0) 看向 (0,1,0)
  eq("NPC 正前位姿（头 0,1,0 / 面朝 +x / 1.6 m）", C.npcFrontPose([0, 1, 0], [1, 0, 0], 1.6, 0, 0), {
    pos: [1.6, 1, 0],
    look: [0, 1, 0],
  });
  eq("拉近到 0.8 m 的位姿", C.npcFrontPose([0, 1, 0], [1, 0, 0], 0.8, 0, 0).pos, [0.8, 1, 0]);
  eq("环视偏移夹到 ±6°/±3°", (() => {
    const c = C.clampFreeLook(10, 10);
    return [Number(c.yaw.toFixed(6)), Number(c.pitch.toFixed(6))];
  })(), [Number(((6 * Math.PI) / 180).toFixed(6)), Number(((3 * Math.PI) / 180).toFixed(6))]);
  near("自由环视的 yaw 最大值就是 6°", (C.FREE_LOOK_YAW_MAX * 180) / Math.PI, 6);
  near("自由环视的 pitch 最大值就是 3°", (C.FREE_LOOK_PITCH_MAX * 180) / Math.PI, 3);
  eq("距离夹进 0.8~1.6", [C.clampNpcDistance(0.1), C.clampNpcDistance(9), C.clampNpcDistance(Number.NaN)], [0.8, 1.6, 1.6]);
  // 环视之后视线方向与"正前方"的夹角不超过 6°（垂直不超过 3°）——不是把相机转走
  const base = C.npcFrontPose([0, 1, 0], [1, 0, 0], 1.0, 0, 0);
  const turned = C.npcFrontPose([0, 1, 0], [1, 0, 0], 1.0, (6 * Math.PI) / 180, 0);
  ok("环视时相机位置不动（只转视线）", base.pos.join(",") === turned.pos.join(","));
  const dir = [turned.look[0] - turned.pos[0], turned.look[1] - turned.pos[1], turned.look[2] - turned.pos[2]];
  near("yaw 6° 后视线偏转角（相对正前方 -x）", (Math.atan2(dir[2], -dir[0]) * 180) / Math.PI, 6, 1e-6);
}

// ── 7. 接线（React 那一半：源码断言，别在检查脚本里重写一遍）────────────────
console.log("7) 接线（store / GameLayer / TableScene / TripoNpc / StudioPage）");
{
  const store = read("src/studio/game/store.ts");
  ok("store 有流程机状态", /match:\s*MatchFlowState/.test(store) && /match:\s*INITIAL_MATCH_FLOW/.test(store));
  ok("每个动作写完 state 都经 reconcileMatchFlow 同步（唯一同步点）", /reconcileMatchFlow\(prev\.match/.test(store));
  ok("finishStyle 的商店开关走 shopAutoOpen（不再硬写 true）", /shopAutoOpen\(phaseIndexOf\(advanced\.state\.round, eventRoundCount\)\)/.test(store));
  ok("nextRound 的商店开关也走 shopAutoOpen", /shopAutoOpen\(phaseIndexOf\(opened\.state\.round, eventRoundCount\)\)/.test(store));
  ok("toggleShop 用 setShopOpen（幂等）+ 同一目标态不写", /setShopOpen\(match, desired\)/.test(store) && /if \(next === match\) return/.test(store));
  ok("交片显式把阶段推到 waiting", /match:\s*markSubmitted\(get\(\)\.match\)/.test(store));
  ok("生成 / 结束生成两个动作在 store 里", /beginGenerating:/.test(store) && /endGenerating:/.test(store));
  // ★ 2026-11-28（对局计分链）：leaderboard 这一格不再是占位 —— settle 弹实时排行榜小窗，
  //   关闭（dismissLeaderboard）走 nextRound 回下一期，利息提示由 nextRound 那一拍留下。
  //   ★ 同日接联机段分账本后，弹不弹改成**一本账**的判据（phaseLedger.leaderboardPhasesOf）：
  //     单机 settle 与联机 applyOnlineSettlement 问同一处，不再写死 `true`。
  ok("结算按账本弹实时排行榜（leaderboardPhasesOf，不再是写死 true）", /leaderboardOpen:\s*leaderboardPhasesOf\(next\.phaseScores\)\s*!==\s*null/.test(store));
  ok("联机结算也走同一道闸门（账本换了才弹）", /leaderboardOpen:\s*ledger\.changed\s*\?\s*leaderboardPhasesOf\(ledger\.ledger\)\s*!==\s*null/.test(store));
  // ★ 2026-11-29（对对碰联机）：关闭排行榜在经典局仍然推进下一期，而对对碰局推进的是**下一段**
  //   （nextDuelSegment），联机局两条都不在本地推 —— 段 / 回合都是服务端翻的。
  ok("关闭排行榜回下一期（dismissLeaderboard → nextRound，单机才推）", /!online && state\.phase === "round-end"[\s\S]{0,120}nextRound\(\)/.test(store));
  ok("关闭排行榜对对碰回下一段（dismissLeaderboard → nextDuelSegment，单机才推）", /if \(isDuel\(state\)\) \{[\s\S]{0,160}?if \(!online && state\.phase === "round-end"\) get\(\)\.nextDuelSegment\(\)/.test(store));
  // ★★ 2026-11-28（事件回合）：事件回合不结算 → 账本不长 → 排行榜自然不弹；旧顺序必须删干净。
  ok("事件回合不往账本里写段分（结算拍才会写）", /phaseScores:\s*\[\.\.\.\(state\.phaseScores/.test(read("src/studio/game/rules.ts")));
  ok("事件回合有收口动作（closeEvent → rules.closeEventRound）", /closeEventRound\(/.test(store) && /closeEvent:\s*\(\)/.test(store));
  ok("联机推进回合带 skipEventRounds（服务端没有事件回合）", /skipEventRounds/.test(store) && /skipEventRounds/.test(read("src/studio/game/phases.ts")));

  const layer = read("src/studio/game/ui/GameLayer.tsx");
  ok("GameLayer 从 store.match 读阶段", /useGame\(\(s\) => s\.match\.stage\)/.test(layer));
  ok("商店栏 = 流程机的 shop 格（不再 phase + shopOpen 两处拼）", /const shopVisible = stage === "shop"/.test(layer));
  ok("GameLayer 挂计分全屏页与排行榜小窗（计分链两屏）", layer.includes("ScoringVoteStage") && layer.includes("LeaderboardWindow"));
  ok("风格屏 = stylePick（浮层）", /if \(stage === "stylePick"\)/.test(layer));
  ok("事件屏 = 流程机的 event 格（事件独立一回合，不再看 phase）", /const inEvent = stage === "event"/.test(layer));
  ok("阶段喂给 gameCam", /setGameCamStage\(stage\)/.test(layer));
  ok("卸载时 resetGameCam（相机是模块单例，不能带进下一局）", /resetGameCam\(\)/.test(layer));
  ok(
    "不再调工坊的 enterShopCam / exitShopCam（相机归 gameCam）",
    !/getState\(\)\.(enter|exit)ShopCam\(/.test(layer),
  );

  // 事件屏上的「回桌面」与阶段条的文案（事件回合在 UI 上看得出来）
  const eventPanel = read("src/studio/game/ui/EventPanel.tsx");
  ok("事件屏写明这是事件回合（回合 x/2）", /事件回合 \{eventNoOf\(view\.hud\.round\)\} \/ \{EVENT_ROUNDS\.length\}/.test(eventPanel));
  ok("事件屏全员选完有「回桌面」出口（store.closeEvent）", /data-event-close/.test(eventPanel) && /closeEvent\(\)/.test(eventPanel));
  const phaseBar = read("src/studio/game/ui/PhaseBar.tsx");
  ok("阶段条在事件回合写明不出片 / 不计段分", /本回合不出片、不计段分/.test(phaseBar));
  ok("事件回合结束回桌面（不再弹排行）", /事件回合）结束——回桌面/.test(phaseBar));
  ok("事件回合里商店键收起（不是灰着）", /state\.phase !== "event" && \(/.test(phaseBar) && /data-game-shopkey/.test(phaseBar));

  const table = read("src/studio/scene/TableScene.tsx");
  ok("CameraRig 每帧问 gameCam 要位姿", /stepGameCam\(dt/.test(table));
  ok("对局里手势只走 gameCam（tableTop 一律不接）", /if \(gameCamActive\(\)\) return freeLookEnabled\(\)/.test(table));
  ok("单指滑屏接 gameCamLookDrag", /gameCamLookDrag\(dx, dy\)/.test(table));
  ok("捏合 / 滚轮接 gameCamZoomBy", /gameCamZoomBy\(/.test(table));

  const npc = read("src/studio/scene/TripoNpc.tsx");
  ok("对局里点 NPC = 拉近（非商店阶段什么都不做，不弹对话框）", /if \(gameCamActive\(\)\)[\s\S]{0,80}gameCamClickNpc\(\);[\s\S]{0,40}return;/.test(npc));
  // ★ 2026-11-28（模拟器验收抓到）：点 NPC 那一拍原来会先被"点商店栏外面收起"吃掉 ——
  //   商店一关，gameCamClickNpc 就变成空操作。现在两层用同一条 3D 命中探针分开。
  ok("3D 命中探针只有一条实现（scene/interactivePick）", read("src/studio/scene/interactivePick.ts").includes("export function hitInteractiveAt"));
  ok("商店的'点栏外收起'不吞 3D 物件上的点击", /hitInteractiveAt\(e\.clientX, e\.clientY\)/.test(layer));
  ok("TableCatcher 注册/归还同一条射线", /setInteractiveHitProbe\(hitAt\)/.test(table) && /setInteractiveHitProbe\(null\)/.test(table));
  // 验收探针 `__pickProbe`：只在 DEV / 显式 gsAcceptDebug 下挂（生产里不存在，与 __gsAccept 同一条约定）
  ok(
    "命中探针的验收口子只在 DEV / gsAcceptDebug 下挂",
    /__pickProbe/.test(table) && /acceptHooks[\s\S]{0,500}localStorage\.getItem\("gsAcceptDebug"\)/.test(table),
  );

  const gen = read("src/studio/game/ui/GenSheet.tsx");
  ok("出片那一发打 beginGenerating", gen.includes("beginGenerating()"));
  ok("出片结束（成功 / 失败）打 endGenerating", gen.includes("endGenerating()"));

  const studio = read("src/studio/StudioPage.tsx");
  ok("风格浮层时 3D 停帧、不卸载（canvasCovered 含 stylePick）", /stylePickCover/.test(studio) && /canvasCovered\s*=/.test(studio));
  const pick = read("src/studio/game/ui/StylePick.tsx");
  ok("风格屏是全屏浮层（absolute inset-0 + z-40）", /absolute inset-0 z-40/.test(pick));
  // ★ 2026-11-28：入场动效原先是 160 ms 的 ingame-rise（普通淡入），主人要求"复用工作流那套：波浪/淡入"
  //   —— 现在走 ui/waveReveal 的圆扩散（与工作流小窗同一份实现）。
  ok("风格屏的入场是工作流那套波浪（playWaveReveal）", pick.includes("playWaveReveal") && pick.includes("__stylePickWave"));
  ok(
    "波浪只有一份实现（工作流小窗与风格屏共用 ui/waveReveal）",
    read("src/studio/ui/WorkflowWindow.tsx").includes("playWaveReveal") && read("src/studio/ui/waveReveal.ts").includes("export function playWaveReveal"),
  );
  ok(
    "波浪参数是主人给的数（开 520 ms / 收 460 ms / reduced-motion 180 ms）",
    /WAVE_OPEN_MS = 520/.test(read("src/studio/ui/waveReveal.ts")) &&
      /WAVE_CLOSE_MS = 460/.test(read("src/studio/ui/waveReveal.ts")) &&
      /WAVE_FADE_MS = 180/.test(read("src/studio/ui/waveReveal.ts")),
  );
  // ★ 2026-11-28：gameCam 接管相机时也要过一遍取景右移 —— 否则桌面机位的 viewOffset 会带进 NPC 正前那一台。
  ok(
    "gameCam 接管时同步取景右移（NPC 正前不带桌面机位的移轴）",
    (table.match(/syncGsFrameShift\(/g) ?? []).length >= 2 && /gameCamMode\(\) === "tableTop"/.test(table),
  );
}

// ── 8. 俯视桌面机位（2026-11-28 `feat/game-overhead-table` / `feat/game-overhead-device-fit`）
// 主人第 2 条：俯角 70~90°（建议 80±5）、NPC 不在画面、玩法面占有效带 ≥9 成、
// 4 个角色位 + 场景位不被顶栏/底带挡住。
// ★★ 2026-11-28 真机验收（`feat/game-overhead-device-fit`）：只按模拟器那组 fixture 断言会在真机上
//   翻车 —— 真机 `3C15CJ00C8V00000` 有 40 px 状态栏，有效带只有 144.43 px（模拟器 181），
//   同一台相机在真机上玩法面只有 **80.5%**。所以这一节同时跑**两种设备口径**（fixture =
//   页面里真实测到的画布尺寸 + 有效带，不是按机型写死机位）：
//     ★ 2026-11-29（`feat/ui-topbar-leaderboard`）：状态栏与右上角那排圆键并成**一行**
//       （行首 = 安全区 + 8、行高 44）⇒ 上沿从 141 抬到 **93**，有效带从 157.43 涨到 **205.43**：
//       · 模拟器 emulator-5554：852×348 画布，有效带 52 / 55（env=0：行 8~52 + 底带 3）
//       · 真机 3C15CJ00C8V00000：788×351 画布（800×363 dp − p-1.5），有效带 93 / 53
//         （41 状态栏 + 8 + 44 行高 = 93）
//   断言直接写「有效带高 → 期望玩法面占比」；以后 HUD 再长高 / 底带再变厚 / 顶栏再被顶下去，
//   这里当场红（"行首读 --safe-float-top、行高 44" 那几条在 8c 里）。
console.log("8) 俯视桌面机位（tableTop / TABLE_AABB / 拖拽落点换算）");
{
  const L = await load("src/studio/scene/layout.ts");
  const css = read("src/index.css");
  const hud = read("src/studio/game/ui/GameHud.tsx");
  const tableScene = read("src/studio/scene/TableScene.tsx");
  const camTs = read("src/studio/scene/gameCam.ts");
  const npcTs = read("src/studio/scene/TripoNpc.tsx");
  const gameLayer = read("src/studio/game/ui/GameLayer.tsx");

  // ── 8a. 模拟器口径（852×348；有效带 241 px）──────────────────────────────
  const SIM = C.tableTopProbe(852 / 348, 348, 52, 55);
  // 桌面 AABB：2.15×1.17 的玩法面，长轴 z 跟着 GS_TABLE_SHIFT 平移 −0.20
  eq("桌面 AABB（世界米）", SIM.table.aabb, { x0: -0.585, x1: 0.585, z0: -1.275, z1: 0.875 });
  eq("俯角 = 80°（主人给的 80±5）", +SIM.pose.depressionDeg.toFixed(6), 80);
  ok("俯角在 70~90° 规格内且落在建议的 80±5", SIM.pose.depressionDeg >= 75 && SIM.pose.depressionDeg <= 85);
  near("相机的 pos（852×348，有效带 241）", SIM.pose.pos[1], 1.26, 0.01);
  near("视线目标高（顶栏上移 48 px 之后桌子更大，看向桌面下方一点）", SIM.pose.look[1], -0.2394, 0.01);
  near("到桌心距离 1.2794 m（按有效带解出来的）", SIM.pose.distance, 1.2794, 0.01);
  eq("相机在玩家这一侧（+x）、横向对准整张桌子的中心（z = 0）", [+SIM.pose.pos[0].toFixed(3), +SIM.pose.pos[2].toFixed(3)], [0.222, 0]);
  ok("5 个卡位全部落在顶栏下沿与底带上沿之间（不被挡）", SIM.slots.length === 5 && SIM.slots.every((s) => s.inSafe));
  ok("整张玩法面四角都在画布里（不裁桌）", SIM.table.insideCanvas);
  // ★ 主人第 2 条：出画可以（木框可以出去），**玩法面四角 + 5 个卡位**不能出画
  ok(
    "整张桌面占有效可视区 ≥90%（852×348 实测 133.1%）",
    SIM.whole.areaPctOfSafe >= 90,
  );
  ok(
    "玩法面（2.15×1.17）占有效可视区 ≥90%（852×348 实测 103.7%）",
    SIM.table.areaPctOfSafe >= 90,
  );
  ok("NPC 头骨投影在画面上沿之外（y < 0）", SIM.npcHeadOutOfFrame && SIM.npcHead[1] < 0);
  ok("桌面左边缘 5cm 的落点换算在画布内、且在桌面投影的左半边", (() => {
    const [sx, sy] = SIM.leftEdge5cm.screen;
    const leftMost = Math.min(...SIM.tableCorners.map((p) => p[0]));
    return sx > leftMost && sx < 852 * 0.5 && sy > SIM.safe.top && sy < 348 - SIM.safe.bottom;
  })());

  // ── 8b. 真机口径（788×351.43；有效带 93 / 53 ⇒ 205.43 px）─────────────────
  const DEV = C.tableTopProbe(788 / 351.43, 351.43, 93, 53);
  eq("真机有效带高 = 205.43 px（状态栏行 93 下沿 → 底带上沿 351.43−53）", +DEV.safe.height.toFixed(2), 205.43);
  eq("真机有效带两条线（画布 CSS px）", [DEV.safe.top, DEV.safe.bottom], [93, 53]);
  ok(
    "真机玩法面占有效带 ≥90%（205.43 px ⇒ **101.21%**；并排之前 157.43 px ⇒ 92.34%）",
    DEV.table.areaPctOfSafe >= 90,
  );
  ok("真机 5 卡位全部 inSafe、上下溢出 0 px", DEV.slots.every((s) => s.inSafe));
  ok(
    "真机卡位上下溢出 = 0 px（逐卡核到带边）",
    DEV.slots.every(
      (s) => s.rect.y >= DEV.safe.top - 1e-6 && s.rect.y + s.rect.h <= 351 - DEV.safe.bottom + 1e-6,
    ),
  );
  ok("真机玩法面四角都在画布里（卡位更不许出画）", DEV.table.insideCanvas);
  ok("真机 NPC 头骨投影在画面上沿之外（y < 0）", DEV.npcHeadOutOfFrame && DEV.npcHead[1] < 0);
  near("真机相机的 pos（788×351.43）", DEV.pose.pos[1], 1.4535, 0.01);
  near("真机视线目标高", DEV.pose.look[1], 0.2219, 0.01);
  near("真机到桌心距离（比模拟器远，因为带更窄）", DEV.pose.distance, 1.4759, 0.01);
  eq("真机俯角仍是 80°", +DEV.pose.depressionDeg.toFixed(6), 80);

  /**
   * **有效带 → 期望玩法面占比**（这一节就是主人要的那条判据）：
   * 带越窄，玩法面投影面积 ∝ 带高²、分母 ∝ 带高 ⇒ 占比上限越低，这不是相机没解好。
   * 157.43 px 那一行是"状态栏被顶到圆键下面"的旧读数（92.34%），留着挡"把顶栏改回去"。
   */
  const OLD_DEV = C.tableTopProbe(788 / 351.43, 351.43, 141, 53);
  const FIT = [
    { name: "真机旧（状态栏在圆键下面一行：有效带 157.43 px）", probe: OLD_DEV, lo: 90, hi: 100 },
    { name: "真机（状态栏与圆键同一行：有效带 205.43 px）", probe: DEV, lo: 100, hi: 110 },
    { name: "模拟器（有效带 241 px）", probe: SIM, lo: 100, hi: 110 },
  ];
  for (const row of FIT) {
    positive += 1;
    const pct = row.probe.table.areaPctOfSafe;
    if (!(pct >= row.lo && pct <= row.hi)) fail(`${row.name}：玩法面占比 ${pct.toFixed(1)}% 不在 [${row.lo}, ${row.hi}]`);
  }
  ok(
    "有效带越宽，玩法面占比越高（157.43 → 92.34 ≤ 205.43 → 101.21 ≤ 241 → 103.67）",
    OLD_DEV.table.areaPctOfSafe < DEV.table.areaPctOfSafe && DEV.table.areaPctOfSafe < SIM.table.areaPctOfSafe,
  );
  ok("相机真的跟着有效带重解（改前 / 改后 pos 不同）", Math.abs(OLD_DEV.pose.pos[1] - DEV.pose.pos[1]) > 0.1);

  // 方窗（浏览器 dev / ROM 拒绝转屏）：拉远到整桌可见，**卡位也要留在带里**（旧版拉远后
  // 把整桌在画布里居中，卡位会跑出有效带 —— 真机 40 px 状态栏那次就是这么翻的）。
  const SQUARE = C.tableTopProbe(1.0, 800, 52, 61);
  ok("方窗（aspect 1.0）把玩法面放进画布", SQUARE.table.insideCanvas);
  ok("方窗（aspect 1.0）5 卡位 still inSafe（拉远后在带里居中，不在画布里居中）", SQUARE.slots.every((s) => s.inSafe));

  // ── 8c. HUD / 底带的尺寸（相机按它们解，改一处要连带看占比）────────────────
  ok("圆表 40 px（行高 44 由右上角那排圆键定，圆表在行里居中）", /\.game-dial\s*\{[\s\S]{0,120}height:\s*40px/.test(css));
  ok("金币那一列三行 + 1px 间隙 = 39 px，不反超 44 的行高", /flex-col items-end gap-\[1px\]/.test(hud));
  ok("底带 padding-top 3 px（有效带再 +6 px）", /\.game-band\s*\{[\s\S]{0,120}padding-top:\s*3px/.test(css));
  /**
   * ★★ 2026-11-29（`feat/ui-topbar-leaderboard`，主人第 1 条修正）：状态栏与右上角那排圆键
   *   **同一行**。四条一起守（少一条就会退回"状态栏被顶到按钮下面一行"）：
   *   ① 行首读 --safe-float-top（安全区 + 8，整行不出安全区）；② 行高 44 = 圆键高；
   *   ③ 右上角那排键的 padding-top 读**同一个变量**（不是自己写 env()+8）；
   *   ④ HUD 的右内边距 = GameLayer 实测的 --game-keys-right（金币停在圆键左边）。
   */
  ok("CSS：--game-hud-top 读 --safe-float-top（与圆键同一行首）", /--game-hud-top:\s*var\(--safe-float-top\)/.test(css));
  ok("CSS：--game-hud-row: 44px（= 右上角圆键高）", /--game-hud-row:\s*44px/.test(css));
  ok("GameHud 行高读 --game-hud-row、右内边距读 --game-keys-right", /h-\[var\(--game-hud-row\)\]/.test(hud) && /pr-\[var\(--game-keys-right/.test(hud));
  ok(
    "StudioPage：局内那排圆键的 padding-top 读同一个 --safe-float-top（不再各写 env()+8）",
    /paddingTop:\s*"var\(--safe-float-top\)"/.test(read("src/studio/StudioPage.tsx")) &&
      /data-game-topkeys/.test(read("src/studio/StudioPage.tsx")),
  );
  ok(
    "GameLayer：实测圆键宽度写 --game-keys-right（并观察它，文案变宽会重量）",
    /--game-keys-right/.test(gameLayer) && /\[data-game-topkeys\]/.test(gameLayer) && /setProperty\("--game-keys-right"/.test(gameLayer),
  );
  ok("相机兜底上沿 = 52（浏览器 / 模拟器 env=0：8 + 44）", C.TABLE_TOP_CAM.safeTop === 52);
  // P2：真机 WebView 把 6.5 / 7 px 字形抬到 8 px 渲，设计值一律 ≥8（构建期扫一遍，挡回退）
  const smallPx = [];
  for (const file of fs.readdirSync(path.join(root, "src/studio/game/ui"))) {
    if (!file.endsWith(".tsx")) continue;
    const text = read("src/studio/game/ui/" + file);
    for (const m of text.matchAll(/text-\[(\d(?:\.\d)?)px\]/g)) {
      if (Number(m[1]) < 8) smallPx.push(`${file}: ${m[0]}`);
    }
  }
  positive += 1;
  if (smallPx.length) fail(`对局内还有 <8px 的字号（真机会被抬到 8px 渲）：${smallPx.join(", ")}`);
  ok("圆表上「生命」标签 8px（P2 最小字号）", /\.game-dial-face em\s*\{[\s\S]{0,220}font-size:\s*8px/.test(css));

  // ── 8d. 卡位排的深度跨度（相机能靠多近只由它定）──────────────────────────
  eq("卡位排深度 ±0.23 m（第 5 版：真机 9 成再各收 1 cm）", [L.GS_SLOTS.roleAlong, L.GS_SLOTS.sceneX], [0.23, -0.23]);

  // ── 8e. P4：商店自由环视的"点击 → 拖拽"阈值 ─────────────────────────────
  eq("起手 8 px 内算点击、超过算环视", C.GAME_CAM.lookDragClickPx, 8);
  ok(
    "手势阈值在 gameCam 一处判（起手落在 NPC 上也照样记这一指）",
    /gameCamLookGestureBegin/.test(camTs) && /gameCamLookDragged/.test(camTs) && /lookDragClickPx/.test(camTs),
  );
  ok(
    "TableScene 起手不再因'按在交互物件上'整段 return（P4 的根）",
    /if \(m === "gameLook"\) gameCamLookGestureBegin\(hitInteractive\(e\)\)/.test(tableScene),
  );
  ok("NPC 的 onClick 吞掉拖拽后补发的那一发 click", /gameCamLookDragged\(\)\) return;/.test(npcTs));
  ok(
    "验收读数带手势位移 / 是否成拖 / 起手是否在物件上",
    /dragPx: state\.lookGesture\.px/.test(camTs) && /startedOnObject: state\.lookGesture\.onObject/.test(camTs),
  );

  // ── 8f. 接线（React 那一半只断言长相，不重写逻辑）──────────────────────────
  ok("CameraRig 把**画布尺寸**喂给 gameCam（俯视位姿按它解）", /stepGameCam\(dt, size,/.test(tableScene));
  ok(
    "俯视机位不再套取景右移（GS_FRAME_SHIFT 只留给工坊默认机位）",
    /syncGsFrameShift\(camera as THREE\.PerspectiveCamera, size\.width, size\.height, false/.test(tableScene),
  );
  ok(
    "俯视阶段藏掉 NPC（过渡跑完才藏、商店立即显示）",
    tableScene.includes("NpcTableGate") && /gameCamTransitioning\(\)/.test(tableScene) && /NpcTableGate>/.test(tableScene),
  );
  ok("桌面投影（实际可放置区域）每帧写进命中层", /TABLE_SCREEN\.quad = front \? quad : null/.test(tableScene));
  const slot = read("src/studio/scene/slotScreen.ts");
  ok("命中层有'在不在桌面上'与'最近同类卡位'两条判据", slot.includes("export function tableAtScreen") && slot.includes("export function nearestSlotAtScreen"));
  const dragLayer = read("src/studio/game/ui/GameDragLayer.tsx");
  ok(
    "拖拽落点：先认卡位、再认桌面投影（桌边 5 cm 内也能放）",
    dragLayer.includes("tableAtScreen") && dragLayer.includes("nearestSlotAtScreen"),
  );
  ok(
    "HUD 有效带实测后喂给相机（顶栏下沿 / 底带上沿，相对画布量）",
    /setGameCamSafeBand/.test(gameLayer) && /\[data-game-hud\]/.test(gameLayer) && /\[data-game-band\]/.test(gameLayer),
  );
  ok(
    "有效带跟着底带真实高度走（入场 1.8s 取最低 / 之后手牌增减都重量）",
    /settling/.test(gameLayer) && /setTimeout\(/.test(gameLayer) && /ResizeObserver/.test(gameLayer),
  );
  // ★ 2026-11-28 第 2 版：手牌改紧凑横条 —— 底带不再被塔罗手牌撑到 100 px（那样带牌时玩法面只有
  //   70.2% 有效带）。牌高必须 ≤ 44 px（右侧按钮高度），否则底带又会长高、相机又得拉远。
  const bagBar = read("src/studio/game/ui/BagBar.tsx");
  ok("手牌是紧凑横条（牌高 40 px、一行最多 5 张）", /h-\[2\.5rem\]/.test(bagBar) && /HAND_PAGE = 5/.test(bagBar));
  ok("手牌超过一页给 ‹ › 翻页", bagBar.includes("上一页手牌") && bagBar.includes("下一页手牌"));
  ok(
    "名字 / 卖 +1 / 大图在点开的浮层里（absolute，不撑底带）",
    /absolute bottom-full/.test(bagBar) && bagBar.includes("GameCardTile") && /卖 \+/.test(bagBar),
  );
  ok("拖起一张卡时展开面板自动收起（不挡桌子）", /if \(dragging\) setExpanded\(false\)/.test(bagBar));
  const tableComp = read("src/studio/scene/WorkshopTable.tsx");
  ok("木框/端板换成能接光的哑光木色（材质走 WOOD 一处）", tableComp.includes("const WOOD") && tableComp.includes("color={WOOD.color}"));
  ok("米制毡面暗角 0.42 → 0.16（老场景不动）", /metric \? "rgba\(0,0,0,0\.16\)" : "rgba\(0,0,0,0\.42\)"/.test(tableComp));
  ok("桌面补光（俯视这一端不再纯黑）", read("src/studio/scene/GsStep0Environment.tsx").includes("桌面补光"));
  ok("光毯近端抬亮（design 脚本 nearDark 0.42）", /nearDark: 0\.42/.test(read("design/gen-table-lightmap.mjs")));

  // ── 2026-11-29（阶段 3B 创意对对碰）：接线只在"换组件 / 隐藏经济键"这几处 ──
  const storeSrc = read("src/studio/game/store.ts");
  const gameLayerSrc = read("src/studio/game/ui/GameLayer.tsx");
  const phaseBarSrc = read("src/studio/game/ui/PhaseBar.tsx");
  const hudSrc = read("src/studio/game/ui/GameHud.tsx");
  const duelHand = read("src/studio/game/ui/DuelHandRail.tsx");
  const duelPanel = read("src/studio/game/ui/DuelPanel.tsx");
  ok("store 建局走 matchFlowAfterDuelStart（不经过选风格屏）", /match: matchFlowAfterDuelStart\(\)/.test(storeSrc));
  ok("store 的经济 / 事件 / 风格动作在 duel 下先 return（不是回一句红字）", (storeSrc.match(/if \(isDuel\(state\)\) return;/g) ?? []).length >= 6);
  ok("GameLayer：duel 换手牌条与创作面板", /duelMode \? <DuelHandRail/.test(gameLayerSrc) && /duelMode \? <DuelPanel/.test(gameLayerSrc));
  ok("GameLayer：duel 不挂右侧道具栏（道具都在手牌条里）", /!inResult && !duelMode/.test(gameLayerSrc));
  ok("PhaseBar：duel 不挂商店键", /!duelMode && state\.phase !== "event"/.test(phaseBarSrc));
  ok("GameHud：duel 变体有段 / 手牌 / 废纸篓、没有金币那一格", /data-duel-hud/.test(hudSrc) && /data-duel-hand-stat/.test(hudSrc) && /data-duel-trash-stat/.test(hudSrc) && !/data-game-gold[^]*DuelHud/.test(hudSrc));
  ok("DuelHandRail：废纸篓计数 + 清单（只进不出的那个读法）", /data-duel-trash-count/.test(duelHand) && /discarded\.map/.test(duelHand));
  ok("DuelHandRail：道具是「拖到角色身上」（equip）", /kind: card\.type === "item" \? "equip" : "place"/.test(duelHand));
  ok("DuelPanel：生成按钮开 GenSheet（出片链路与经典同一份）", /GenSheet view=\{view\}/.test(duelPanel) && duelPanel.includes("生成这一段"));
  // ── 2026-12-01 双端验收的三件修复：接线只在这几处，React 层用源码断言钉住 ──
  const winnerCard = read("src/studio/game/ui/DuelWinnerCard.tsx");
  const duelGameSrc = read("src/studio/game/duel/duelGame.ts");
  const classicPanel = read("src/studio/game/ui/CreatePanel.tsx");
  ok(
    "DuelPanel：占位片联机时**真的提交**（useRounds.submit + entryPayloadOf，不只写本机）",
    duelPanel.includes("useRounds") && duelPanel.includes("entryPayloadOf(view, prompt)") && /\.submit\(/.test(duelPanel),
  );
  ok(
    "DuelPanel：服务端收下才 markOnlineSubmitted（清本机待交）",
    /then\(\(ok\) =>[\s\S]{0,160}markOnlineSubmitted\(\)/.test(duelPanel),
  );
  ok(
    "DuelPanel：失败给「提交失败，点此重试」（data-duel-submit-retry 重走同一发）",
    duelPanel.includes("提交失败，点此重试") && /data-duel-submit-retry/.test(duelPanel) && /setSubmitState\("failed"\)/.test(duelPanel),
  );
  ok("DuelPanel：单机（没有 online）不碰回合服务（行为与修复前一致）", /if \(!online\) return;/.test(duelPanel));
  ok(
    "经典 CreatePanel 原样（同一处 if (!online) return + submit，没被这次改动牵着走）",
    /if \(!online\) return;/.test(classicPanel) && /useRounds\.getState\(\)\.submit\(entryPayloadOf\(view, prompt\)\)/.test(classicPanel),
  );
  ok(
    "GameLayer：duel 的 over 挂胜者卡，经典结束屏仍是 RoundResultPanel",
    /duelMode && state\.phase === "over" && <DuelWinnerCard/.test(gameLayerSrc) && /!duelMode && <RoundResultPanel/.test(gameLayerSrc),
  );
  ok(
    "胜者卡与实时排行榜同一份取数（leaderboardViewOf，一个数都不自己算）",
    winnerCard.includes("leaderboardViewOf(") && winnerCard.includes("data-duel-winner-card") && winnerCard.includes("data-duel-winner-score"),
  );
  ok(
    "胜者卡并列时写「并列第 1」（判据是账本里的竞赛名次 rank===1 有多人）",
    winnerCard.includes("并列第 1") && /top\.length > 1/.test(winnerCard) && winnerCard.includes('rank === 1'),
  );
  ok(
    "废纸篓稳定排序：两个写入口都过 stableDiscardOrder（刷新 / 重放同一顺序）",
    (duelGameSrc.match(/discarded: stableDiscardOrder\(/g) ?? []).length >= 2 && duelGameSrc.includes("export function stableDiscardOrder"),
  );
}

// ── 汇总 ───────────────────────────────────────────────────────────────────
console.log("");
if (problems.length > 0) {
  console.error(`✗ check-game-matchflow: ${problems.length} 条不通过（共 ${positive} 条断言）`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`✓ check-game-matchflow: ${positive} 条断言全部通过`);
