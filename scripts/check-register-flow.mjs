#!/usr/bin/env node
// 构建门禁：注册能力位 + 两步式表单 + 错误映射（2026-11-30，服务端「注册加固」第二层）。
//
// ★★ 为什么要有它：`registerRequiresOtp=false` 与 `true` 是两条**长得不一样、提交也不一样**的路，
//   而这轮唯一能靠截图确认的是"屏幕上是几张表单"——截不到的是：
//     · 能力位为假时还偷偷发 code（老服务端 400 / 新服务端白跑一趟）；
//     · 能力位为真时表单分了两步、提交却漏了 code（403 落在最后一步，前面发码白花）；
//     · `REGISTER_RATE_LIMITED` 的 retryAfter（秒）被当成分钟 / 丢成"稍后再试"；
//   判据只有一份（src/data/registerFlow.ts），这里拿它跑正反例，再核对界面真的照着它画、
//   两个面板真的共用同一份错误映射与验证码行。
//
// ★ 仓内门禁纪律：写完先造真违规试红（改坏 registerFlow 的 true/false 分支、把 AuthPanel 的
//   判据换回 `caps?.registerRequiresOtp` 各一次），确认本脚本当场退出非零。
//
// 用法：node scripts/check-register-flow.mjs
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const R = await import(url.pathToFileURL(path.join(root, "src/data/registerFlow.ts")).href);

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

// ── ① 能力位怎么读：只有服务端**明确 true** 才算 ─────────────────────────────
// 老服务端缺这一位、离线拿不到回包、字段被写成 "true"/1 —— 一律 false（保持直接注册）。
// 反过来才是灾难：把"不知道"当 true，所有人注册前都被要求先收一封邮件。
eq("caps = null（离线 / 老服务端）→ false", R.registerRequiresOtpFromPayload(null), false);
eq("caps = {}（缺这一位）→ false", R.registerRequiresOtpFromPayload({}), false);
eq("明确 false → false", R.registerRequiresOtpFromPayload({ registerRequiresOtp: false }), false);
eq('字符串 "true" 不算 true', R.registerRequiresOtpFromPayload({ registerRequiresOtp: "true" }), false);
eq("数字 1 不算 true", R.registerRequiresOtpFromPayload({ registerRequiresOtp: 1 }), false);
eq("明确 true → true", R.registerRequiresOtpFromPayload({ registerRequiresOtp: true }), true);
eq("组件层同一读法（true）", R.registerRequiresOtpOf({ registerRequiresOtp: true }), true);
eq("组件层同一读法（缺省）", R.registerRequiresOtpOf(null), false);

// ── ② 表单：false = 一张旧表单；true = 两步式 ────────────────────────────────
const direct = R.registerFormPlan(false, false);
eq("能力位 false → stage=direct", direct.stage, "direct");
ok("旧表单要 email / username / password", direct.email && direct.username && direct.password);
ok("旧表单**没有**验证码框", direct.code === false);
ok("旧表单**没有**发送验证码键", direct.sendCode === false);

const first = R.registerFormPlan(true, false);
eq("能力位 true、未发码 → stage=account（第一步）", first.stage, "account");
ok("第一步收 email / username / password（服务端 start 要它们才发码）", first.email && first.username && first.password);
ok("第一步没有码框、给发码键", first.code === false && first.sendCode === true);

const second = R.registerFormPlan(true, true);
eq("能力位 true、已发码 → stage=code（第二步）", second.stage, "code");
ok("第二步只剩 6 位码", second.code === true && second.email === false && second.username === false && second.password === false);
ok("第二步仍可重发", second.sendCode === true);
ok("true 的两种 stage 都与 false 的旧表单不同", first.stage !== direct.stage && second.stage !== direct.stage);
// codeSent 只在能力位为真时才改变形态；为假时不该因为 sent 变了而多出码框
eq("能力位 false + sent=true 仍是旧表单（不因发码状态变形）", R.registerFormPlan(false, true).stage, "direct");

// ── ③ 错误码映射与 retryAfter 秒数 ──────────────────────────────────────────
const k = (o) => R.registerFailureKind(o);
eq("409 DUPLICATE → 已注册", k({ code: "DUPLICATE" }), "duplicate");
eq('start 的 400 "already in use" → 已注册', k({ code: "VALIDATION_ERROR", message: "username or email already in use" }), "duplicate");
eq("429 REGISTER_RATE_LIMITED → 注册太频繁", k({ code: "REGISTER_RATE_LIMITED" }), "register_rate_limited");
eq("403 OTP_REQUIRED → 切发码流程", k({ code: "OTP_REQUIRED" }), "otp_required");
eq('400 "Invalid code" → 验证码错误', k({ message: "Invalid code" }), "otp_invalid");
eq('400 "Code expired" → 验证码过期', k({ message: "Code expired" }), "otp_expired");
eq('400 "Invalid or expired code" → 错或过期（分开说）', k({ message: "Invalid or expired code" }), "otp_invalid_or_expired");
eq('400 "Code already used" → 已用过', k({ message: "Code already used" }), "otp_used");
eq('400 "Too many attempts..." → 输太多次', k({ message: "Too many attempts. Please request a new code." }), "otp_locked");
eq('发码冷却 → otp_cooldown', k({ code: "OTP_RESEND_COOLDOWN", details: { retryAfter: 42 } }), "otp_cooldown");
eq('400 "Please wait before requesting..." → 冷却', k({ message: "Please wait before requesting another code" }), "otp_cooldown");
eq("认不出 → other（原样显示服务端那句）", k({ message: "boom" }), "other");

// REGISTER_RATE_LIMITED 的 retryAfter 是**秒**，界面按分钟向上取整说 —— 这里钉住几个边界：
// 3210 秒 = 53.5 分钟 → 说 54（说 53 会让人在最后一分钟反复点）；59 秒 → 1；61 秒 → 2。
const rate = { code: "REGISTER_RATE_LIMITED", details: { retryAfter: 3210 } };
eq("retryAfter 3210 秒 → 3210", R.retryAfterSecondsOf(rate), 3210);
eq("retryAfter 3210 秒 → 54 分钟", R.retryAfterMinutesOf(rate), 54);
eq("59 秒 → 1 分钟", R.retryAfterMinutesOf({ details: { retryAfter: 59 } }), 1);
eq("60 秒 → 1 分钟", R.retryAfterMinutesOf({ details: { retryAfter: 60 } }), 1);
eq("61 秒 → 2 分钟", R.retryAfterMinutesOf({ details: { retryAfter: 61 } }), 2);
eq("字符串秒数也认", R.retryAfterMinutesOf({ details: { retryAfter: "120" } }), 2);
eq("0 秒也至少说 1 分钟", R.retryAfterMinutesOf({ details: { retryAfter: 0 } }), 1);
eq("details 优先于顶层同名字段", R.retryAfterSecondsOf({ details: { retryAfter: 30 }, retryAfter: 999 }), 30);
eq("顶层 retryAfter 兜底", R.retryAfterSecondsOf({ retryAfter: 90 }), 90);
eq("负数 / 非数字 → null（不编数）", R.retryAfterSecondsOf({ details: { retryAfter: -5 } }), null);
eq("非数字 → null", R.retryAfterMinutesOf({ details: { retryAfter: "nope" } }), null);
eq("没有 retryAfter → null", R.retryAfterMinutesOf({ code: "REGISTER_RATE_LIMITED" }), null);

// ── ④ 源码接线：界面真的照着唯一判据画、两个面板真的共用 ───────────────────────
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const authApi = read("src/api/auth.ts");
ok("api/auth 读能力位走唯一判据", authApi.includes("registerRequiresOtpFromPayload("));
ok(
  "api/auth 把能力位放进 capabilities 回包",
  /registerRequiresOtp:\s*registerRequiresOtpFromPayload\(r\)/.test(authApi),
);
ok("api/auth 封装了 /api/auth/register（不是只走 verify 那条）", authApi.includes('"/api/auth/register"'));
// ★ 注册回包里的 token 必须落盘：漏了的话 finishRemoteSignIn 的每一发都 401，
//   界面照样进大厅（内存里有 user），但一刷新就退回未登录、昵称也补不上。
const registerFn = authApi.split("export async function register(")[1]?.split("\n}")[0] ?? "";
ok("register 把回包 token 落盘（setToken）", registerFn.includes("setToken(out.token)"));

const panel = read("src/components/auth/AuthPanel.tsx");
ok("AuthPanel 用 registerFormPlan 决定画哪几栏", panel.includes("registerFormPlan("));
ok(
  "AuthPanel 把能力位（含 OTP_REQUIRED 兜底）交给表单判据",
  /registerFormPlan\(\s*registerRequiresOtpOf\(caps\)\s*\|\|\s*otpRequired\s*,\s*sent\s*\)/.test(panel),
);
ok("AuthPanel 两种模式共用 registerAccount 提交", panel.includes("registerAccount("));
ok("AuthPanel 的错误走共用映射", panel.includes("registerErrorText("));
ok("两步式第二步显示「验证码已发到」", panel.includes("验证码已发到"));
ok("两步式第一步主键是「发送验证码」", panel.includes("t`发送验证码`"));

const msgs = read("src/components/auth/registerMessages.ts");
for (const [label, needle] of [
  ["已注册", "这个邮箱 / 用户名已注册，直接登录"],
  ["注册限流（含分钟数）", "尝试太频繁，请 ${mins} 分钟后再试"],
  ["OTP_REQUIRED", "这台服务器要求邮箱验证码"],
  ["验证码错误", "验证码不对"],
  ["验证码过期", "验证码已过期"],
  ["次数过多", "验证码输错太多次"],
]) {
  ok(`错误映射包含「${label}」`, msgs.includes(needle));
}

const guest = read("src/components/auth/GuestUpgradePanel.tsx");
ok("游客升级面板复用 OtpCodeField（验证码行只一份实现）", guest.includes("OtpCodeField"));
ok("游客升级面板复用 registerErrorText", guest.includes("registerErrorText("));

const flowSrc = read("src/data/registerFlow.ts");
ok("registerFlow 零依赖（源码里没有 import）", !/^\s*import\s/m.test(flowSrc));

const pkg = JSON.parse(read("package.json"));
ok("check-register-flow 接进 build 串", String(pkg.scripts?.build ?? "").includes("node scripts/check-register-flow.mjs"));

if (problems.length) {
  console.error(`✗ check-register-flow：${problems.length} / ${ran} 条不过\n`);
  for (const p of problems) console.error(`   · ${p}`);
  process.exit(1);
}
console.log(`✓ check-register-flow：${ran} 条（能力位默认 / 两步式字段 / 错误映射 / retryAfter 分钟 / 源码接线）`);
