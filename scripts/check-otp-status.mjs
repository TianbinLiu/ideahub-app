#!/usr/bin/env node
// 构建门禁：「邮件可能没收到」的轮询 / 提示 / 重发冷却 / 静默降级（2026-12-02，服务端 #170）.
//
// ★★ 为什么要有它：这段逻辑的四个结局里只有一个能在截图上看见 ——
//   · 退信（deliveryFailed=true）→ 提示；
//   · 没退信（false）/ 老服务端（没有 requestId）/ 端点不存在（404）/ 网络失败 → **屏幕上什么都没有**；
//   · 同一 requestId 三次轮询只弹一次；冷却里点重发必须被拦。
//   「什么都没发生」正是截图证明不了的那一类，而写错的代价是每 15 秒打一发、
//   或者把注册搅黄。判据只有一份（src/data/otpStatus.ts），这里拿它跑正反例，
//   再核对界面与 API 层真的只走这一份、两个面板真的共用同一个 OtpCodeField。
//
// ★ 仓内门禁纪律：写完先造真违规试红（把 otpStatusOutcomeOf 的 `=== true` 改成 `!= null`、
//   把 shouldPromptOnce 改成恒 true），确认本脚本当场退出非零。
//
// 用法：node scripts/check-otp-status.mjs
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const R = await import(url.pathToFileURL(path.join(root, "src/data/otpStatus.ts")).href);

const problems = [];
let ran = 0;
const show = (v) => JSON.stringify(v);
const eq = (what, got, want) => {
  ran++;
  if (show(got) !== show(want)) problems.push(`${what}\n      want ${show(want)}\n      got  ${show(got)}`);
};
const ok = (what, cond) => {
  ran++;
  if (!cond) problems.push(what);
};

// ── ① 轮询时机与次数：发出后 15 / 30 / 45 秒，各一次，往后不再查 ───────────────
eq("第一次查在发出后 15s", R.otpStatusDelayMs(0), 15_000);
eq("第二次 30s", R.otpStatusDelayMs(1), 30_000);
eq("第三次 45s", R.otpStatusDelayMs(2), 45_000);
eq("第四次 → null（不查了）", R.otpStatusDelayMs(3), null);
eq("负数 → null（不编一个立即执行）", R.otpStatusDelayMs(-1), null);
eq("小数 → null", R.otpStatusDelayMs(1.5), null);
eq("最多查 3 次", R.OTP_STATUS_MAX_CHECKS, 3);
eq("三次总跨度 45s", R.otpStatusDelayMs(R.OTP_STATUS_MAX_CHECKS - 1), 45_000);
// ★ 目标时刻是绝对的：上一发查得慢，后两发不能被顺延（否则第二发 45s、第三发 90s）
eq("发出瞬间等 15s", R.otpStatusWaitMs(0, 0), 15_000);
eq("已过 15s、第二发还等 15s（累计 30s）", R.otpStatusWaitMs(1, 15_000), 15_000);
eq("已过 20s、第二发只等 10s（仍是 30s 那一拍）", R.otpStatusWaitMs(1, 20_000), 10_000);
eq("已过 30s、第三发还等 15s（累计 45s）", R.otpStatusWaitMs(2, 30_000), 15_000);
eq("已过 50s、第三发立即发（不补等）", R.otpStatusWaitMs(2, 50_000), 0);
eq("第四次仍 null", R.otpStatusWaitMs(3, 0), null);
eq("负 elapsed 当 0（时钟回拨不把首发放到 45s）", R.otpStatusWaitMs(0, -9_000), 15_000);

// ── ② 有 requestId 才轮询：老服务端没有这一位 = 整段不启动 ─────────────────────
ok("null → 没有", !R.hasOtpRequestId(null));
ok("undefined → 没有", !R.hasOtpRequestId(undefined));
ok("空串 → 没有", !R.hasOtpRequestId(""));
ok("纯空白 → 没有", !R.hasOtpRequestId("   "));
ok("数字 → 没有", !R.hasOtpRequestId(123));
ok("对象 → 没有", !R.hasOtpRequestId({ requestId: "x" }));
ok("数组 → 没有", !R.hasOtpRequestId(["x"]));
ok("字符串 id → 有", R.hasOtpRequestId("65f000000000000000000000"));
ok("前后空白不吞掉合法 id", R.hasOtpRequestId("  65f0  "));

// ── ③ deliveryFailed 才显示：只认 200 + 严格 true ─────────────────────────────
eq("200 + deliveryFailed:true → hint", R.otpStatusOutcomeOf(200, { ok: true, deliveryFailed: true }), "hint");
eq("200 + deliveryFailed:false → quiet", R.otpStatusOutcomeOf(200, { ok: true, deliveryFailed: false }), "quiet");
eq("200 + 缺这一位 → quiet（不编）", R.otpStatusOutcomeOf(200, { ok: true }), "quiet");
eq('字符串 "true" 不算 → quiet', R.otpStatusOutcomeOf(200, { deliveryFailed: "true" }), "quiet");
eq("数字 1 不算 → quiet", R.otpStatusOutcomeOf(200, { deliveryFailed: 1 }), "quiet");
eq("200 + 空 body → quiet", R.otpStatusOutcomeOf(200, null), "quiet");

// ── ④ 降级：404 不显示且停；别的失败这一拍静默、按计划下一拍再来 ───────────────
eq("404 → stop（老服务端没有这个端点，不每 15s 再撞）", R.otpStatusOutcomeOf(404, null), "stop");
eq("404 带任何 body 仍是 stop", R.otpStatusOutcomeOf(404, { deliveryFailed: true }), "stop");
eq("500 → quiet（下一拍再试）", R.otpStatusOutcomeOf(500, { deliveryFailed: true }), "quiet");
eq("403 → quiet", R.otpStatusOutcomeOf(403, null), "quiet");
eq("网络失败（status 0）→ quiet", R.otpStatusOutcomeOf(0, null), "quiet");

// ── ⑤ 同一 requestId 只提示一次 ───────────────────────────────────────────────
const prompted = new Set();
ok("第一次见到这张 id → 提示", R.shouldPromptOnce(prompted, "req-A"));
prompted.add("req-A");
ok("第二 / 第三次轮询同一张 id → 不再提示", !R.shouldPromptOnce(prompted, "req-A"));
ok("换一张 id（重发）→ 可以再提示一次", R.shouldPromptOnce(prompted, "req-B"));

// ── ⑥ 冷却中重发被拦 ─────────────────────────────────────────────────────────
ok("冷却 0 → 可点", R.resendAllowed(0));
ok("冷却 45 → 不可点", !R.resendAllowed(45));
ok("冷却 1 → 不可点", !R.resendAllowed(1));
ok("负数冷却当可点（宿主误传也不至于永久灰着）", R.resendAllowed(-1));

// ── ⑦ 源码接线：界面 / API / 两个面板真的走同一份判据 ─────────────────────────
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const field = read("src/components/auth/OtpCodeField.tsx");
ok("验证码行用唯一判据问「有没有 requestId」", field.includes("hasOtpRequestId(requestId)"));
ok("验证码行按唯一时间表轮询（绝对时刻，不链式顺延）", field.includes("otpStatusWaitMs(attempt, Date.now() - startedAt)"));
ok("验证码行按唯一分档决定提示", field.includes("otpStatusOutcomeOf(200"));
ok("验证码行按唯一判据去重提示", field.includes("shouldPromptOnce("));
ok("验证码行复用宿主 onSend 重发（不自己写网络）", field.includes("onSend()"));
ok("提示行冷却灰掉走唯一判据", field.includes("resendAllowed(cooldown)") && field.includes("disabled={!resendLive}"));
ok("验证码行没有把 requestId 落盘", !field.includes("localStorage"));
ok("提示文案是「邮件可能没收到，点这里重发」", field.includes("邮件可能没收到，点这里重发"));

const api = read("src/api/auth.ts");
ok("api 层封装了 status 端点（按 requestId 查）", api.includes("`/api/auth/email/otp/status?requestId="));
ok("api 层没有按邮箱查退信状态", !api.includes("otp/status?email="));
ok("start 回包读 requestId（注册）", /emailRegisterStart[\s\S]{0,400}?readRequestId\(res\)/.test(api));
ok("start 回包读 requestId（游客升级）", /guestUpgradeStart[\s\S]{0,600}?readRequestId\(res\)/.test(api));

const authPanel = read("src/components/auth/AuthPanel.tsx");
ok("注册面板把 start 回包的 requestId 交给验证码行", authPanel.includes("setOtpRequestId(out.requestId ?? null)"));
ok("注册面板渲染时传 requestId", authPanel.includes("requestId={otpRequestId}"));
ok("注册面板换页签 / 换方式时清掉 requestId", authPanel.includes("setOtpRequestId(null)"));

const guestPanel = read("src/components/auth/GuestUpgradePanel.tsx");
ok("游客升级面板也读 start 回包的 requestId", guestPanel.includes("setOtpRequestId(out.requestId ?? null)"));
ok("游客升级面板渲染时传 requestId", guestPanel.includes("requestId={otpRequestId}"));
ok("游客升级面板换绑定方式时清掉 requestId", guestPanel.includes("setOtpRequestId(null)"));
ok("两个面板共用同一个 OtpCodeField", guestPanel.includes("OtpCodeField") && authPanel.includes("OtpCodeField"));

const rules = read("src/data/otpStatus.ts");
ok("otpStatus 零依赖（源码里没有 import）", !/^\s*import\s/m.test(rules));

const pkg = JSON.parse(read("package.json"));
ok("check-otp-status 接进 build 串", String(pkg.scripts?.build ?? "").includes("node scripts/check-otp-status.mjs"));

if (problems.length) {
  console.error(`✗ check-otp-status：${problems.length} / ${ran} 条不过\n`);
  for (const p of problems) console.error(`   · ${p}`);
  process.exit(1);
}
console.log(`✓ check-otp-status：${ran} 条（15/30/45s 三次轮询 / 只有 deliveryFailed=true 才提示 / 404 停 / 同 id 只提示一次 / 冷却拦重发 / 两面板共用）`);
