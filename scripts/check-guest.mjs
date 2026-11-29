#!/usr/bin/env node
// 构建门禁：游客身份的本机半边（src/data/guest.ts）与启动入口开关（src/data/bootEntry.ts）正反例实跑。
//
// ★★ 为什么要有它：这两份都是**零运行时依赖的规则模块**，规则错一点都零报错 ——
//   · guestKey 形状变了（多了 `=` / 短于 16 / 带了空格）：服务端把它当"另一把 key"，
//     同一台设备每次进来都换一个匿名账号，用户读到的是"我的游客数据又没了"；
//   · 能力矩阵漏挡 publish / social / purchase / crossDevice 中任意一项：界面上不拦、
//     点下去吃 403（且升级入口也不会出现）；
//   · ★ 能力位**名字对不上**（2026-11-29 真出过一次）：线上是 `capabilities.guests` 对象
//     （`{ browse, play, write, aiGenerate, aiCredits, tickets }`，后两个是**数字**），
//     照着 `guestPlay / guestAi / …` 接的话一位都读不到 ⇒ 在线游客一律落进"不知道 ⇒ 本机规则"。
//     方向是安全的（从严），但"服务端明明放行 browse，App 却按最严处理"是一种静默的错，
//     所以下面 ③c 直接拿**线上真实 payload** 当 fixture。
//   · 启动入口开关的优先级写反（localStorage 压过地址栏 / 认错大小写）：回退演练时
//     `?boot=legacy` 不生效，只能重新出包 —— 这是"退路"本身，必须钉住；
//   · **落点判据**（2026-11-29 主人改口）：游客必须落竖屏首页、正式账号必须落大厅。
//     写反了是"游客被送进 3D 大厅白等 6 秒再被弹走"（或正式账号看不到大厅），零报错。
//   规则一条都不在这里重打：直接 import 那两个模块（Node 只剥类型，所以它们必须零依赖）。
// ★ 仓内门禁纪律：写完先造真违规试红（--guest= / --boot= 指向改坏的副本）。逐条试过，
//   下面这几条各自变红：① 删掉 GUEST_ALLOWED 里的 "browse"；② 把 publish 加进白名单；
//   ③ GUEST_KEY_RE 放宽成 /.*/；④ encodeBase64Url 用标准 base64 字母表（带 +/=）；
//   ⑤ bootEntry 里 localStorage 压过地址栏；⑥ DEFAULT_BOOT_ENTRY 写回 legacy；
//   ⑦ parseGuestCaps 改回读顶层 guestPlay（③c 立刻红）。
//
// 用法：node scripts/check-guest.mjs [--guest=<另一份 guest.ts>] [--boot=<另一份 bootEntry.ts>]
import path from "node:path";
import url from "node:url";

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const guestPath = path.resolve(arg("guest") ?? path.join(root, "src/data/guest.ts"));
const bootPath = path.resolve(arg("boot") ?? path.join(root, "src/data/bootEntry.ts"));

// ★ 先装浏览器环境的最小替身**再 import**：两个模块都只在函数里读 window/localStorage
//   （模块顶层不碰 DOM），所以 import 本身不需要它们；这里提前装好，下面直接调函数验证优先级。
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.window = { location: { search: "" } };

const G = await import(url.pathToFileURL(guestPath).href);
const B = await import(url.pathToFileURL(bootPath).href);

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

// ── ① base64url 编码 ──────────────────────────────────────────────
eq("16 字节全 0 → 22 个字符（无填充）", G.encodeBase64Url(new Uint8Array(16)).length, 22);
eq("32 字节全 0 → 43 个字符（无填充）", G.encodeBase64Url(new Uint8Array(32)).length, 43);
eq("全 0 的 16 字节", G.encodeBase64Url(new Uint8Array(16)), "A".repeat(22));
eq("逐字节不补 0：0x00 0x0f 0xff", G.encodeBase64Url(new Uint8Array([0, 15, 255])), "AA__");
eq("余 1 字节的尾巴", G.encodeBase64Url(new Uint8Array([0xff])), "_w");
eq("余 2 字节的尾巴", G.encodeBase64Url(new Uint8Array([0xff, 0xff])), "__8");
eq("空数组 → 空串", G.encodeBase64Url(new Uint8Array(0)), "");
ok("编码里不出现标准 base64 的 + / =", !/[+/=]/.test(G.encodeBase64Url(new Uint8Array(Array.from({ length: 32 }, (_, i) => (i * 37) & 255)))));
eq("GUEST_KEY_BYTES 是 32", G.GUEST_KEY_BYTES, 32);

// ── ② guestKey 形状与存取 ─────────────────────────────────────────
const key = G.guestKeyFromBytes(new Uint8Array(32).fill(7));
eq("32 字节 → 43 字符的 key", key.length, 43);
ok("生成的 key 落在服务端正则里", G.GUEST_KEY_RE.test(key));

// 没有存过 → read null、has false；ensure 生成并落盘；再 ensure 同一把
store.clear();
eq("没存过 → readGuestKey null", G.readGuestKey(), null);
eq("没存过 → hasGuestKey false", G.hasGuestKey(), false);
const k1 = G.ensureGuestKey();
ok("ensure 生成的是合法 key", G.GUEST_KEY_RE.test(k1));
eq("ensure 落盘后可读回同一把", G.readGuestKey(), k1);
eq("再次 ensure 不会换 key", G.ensureGuestKey(), k1);
eq("hasGuestKey true", G.hasGuestKey(), true);
store.set(G.GUEST_KEY_STORAGE, "too-short");
eq("存了一把短 key → read 返回 null（不拿去冒认）", G.readGuestKey(), null);
eq("坏 key 时 ensure 会重生成一把合法的", G.GUEST_KEY_RE.test(G.ensureGuestKey()), true);
store.set(G.GUEST_KEY_STORAGE, key);
G.clearGuestKey();
eq("clear 之后 read null", G.readGuestKey(), null);

// 服务端正则的边界（与契约"8~200 字符"接得住即可；本机这一份更紧：16~128）
ok("16 个字符可收", G.GUEST_KEY_RE.test("A".repeat(16)));
ok("15 个字符不收", !G.GUEST_KEY_RE.test("A".repeat(15)));
ok("128 个字符可收", G.GUEST_KEY_RE.test("A".repeat(128)));
ok("129 个字符不收", !G.GUEST_KEY_RE.test("A".repeat(129)));
ok("带空格不收", !G.GUEST_KEY_RE.test("AAAA BBBB CCCC DDDD"));
ok("带 = 不收（base64 填充不是 base64url）", !G.GUEST_KEY_RE.test("A".repeat(15) + "="));
ok("中文不收", !G.GUEST_KEY_RE.test("这是十六个字的游客身份键啊"));

// ── ③ 能力矩阵（2026-11-29 主人收紧：游客只能浏览视频 + 存本机）──────
eq("游客能浏览视频", G.guestAllows("browse"), true);
eq("游客能存本机", G.guestAllows("localSave"), true);
eq("游客不能游玩（收紧后的规则）", G.guestAllows("play"), false);
eq("游客不能生成内容", G.guestAllows("ai"), false);
eq("游客没有游戏券", G.guestAllows("tickets"), false);
eq("游客没有 token 额度 / 钱包", G.guestAllows("wallet"), false);
eq("游客不能进创意工坊", G.guestAllows("workshop"), false);
eq("游客不能发布", G.guestAllows("publish"), false);
eq("游客不能社交写", G.guestAllows("social"), false);
eq("游客不能购买充值", G.guestAllows("purchase"), false);
eq("游客不能跨设备", G.guestAllows("crossDevice"), false);
eq(
  "白名单就是浏览视频 + 存本机两项",
  [...G.GUEST_ALLOWED].sort(),
  ["browse", "localSave"],
);
eq(
  "需要正式账号的那几项（提示卡按这个顺序列）",
  [...G.GUEST_FORMAL_ONLY],
  ["play", "ai", "tickets", "wallet", "workshop", "publish", "social", "purchase", "crossDevice"],
);
// ★ 反向：白名单里出现任何 formal-only 的一项都要红（这正是最难发现的回归）
ok("白名单里不含任何需要正式账号的能力", G.GUEST_FORMAL_ONLY.every((f) => !G.GUEST_ALLOWED.includes(f)));

// ── ③b 两个来源一处判据：在线游客以服务端为准 / 离线按本机规则 ──────
eq(
  "服务端那几位就是 guests 对象里的键（browse/play/write/ai/tickets/wallet）",
  [...G.SERVER_GUEST_FEATURES],
  ["browse", "play", "write", "ai", "tickets", "wallet"],
);
eq("没问到（离线 / 老服务端）时手上是空的", G.guestServerCaps(), null);

// 服务端说能玩：在线游客**以它为准**
G.setGuestServerCaps({ play: true });
eq("服务端 play:true → 游客能玩（在线以服务端为准）", G.guestAllows("play"), true);
eq("服务端没说 ai → 回到本机规则（不能生成）", G.guestAllows("ai"), false);
eq("服务端没说 write → 发布仍按本机规则（不能）", G.guestAllows("publish"), false);

// 服务端明确说不能（本轮线上口径）→ 与本机规则同结论
G.setGuestServerCaps({ browse: true, play: false, write: false, ai: false, tickets: false, wallet: false });
for (const f of ["play", "ai", "tickets", "wallet", "publish", "social"]) {
  eq(`服务端 ${f}:false → 不能`, G.guestAllows(f), false);
}
eq("browse:true → 能浏览", G.guestAllows("browse"), true);
eq("服务端不归它管的位仍按本机规则（不能进创意工坊）", G.guestAllows("workshop"), false);
eq("服务端不归它管的位仍按本机规则（不能跨设备）", G.guestAllows("crossDevice"), false);

// 部分放行：只影响对应那一位（write 同时管发布与社交写）
G.setGuestServerCaps({ tickets: true, write: true });
eq("服务端 tickets:true → 券放行", G.guestAllows("tickets"), true);
eq("但额度没放行 → 仍然不能", G.guestAllows("wallet"), false);
eq("write:true → 发布放行", G.guestAllows("publish"), true);
eq("write:true → 社交写放行", G.guestAllows("social"), true);
eq("play 没放行 → 仍然不能玩", G.guestAllows("play"), false);

// ── ③c 解析器：拿**线上真实 payload** 当 fixture（2026-11-29 实测 api.ideahubs.org）──
// ★★ 这一条是"名字对不对"的唯一钉子：线上是 `guests` 对象，`tickets` / `aiCredits` 是**数字**。
//   曾经照着 guestPlay / guestAi / guestTickets / guestWallet 接过 —— 那时线上一个字段都读不到，
//   所有在线游客会一律落进"不知道 ⇒ 本机规则"（方向安全，但服务端明明放行 browse 时也会被按最严处理）。
const LIVE = {
  guestEnabled: true,
  guestUpgrade: ["email", "phone"],
  guests: { browse: true, play: false, write: false, aiGenerate: false, aiCredits: 0, tickets: 0 },
};
const live = G.parseGuestCaps(LIVE);
eq("线上 payload：browse 读成 true", live?.browse, true);
eq("线上 payload：play 读成 false", live?.play, false);
eq("线上 payload：write 读成 false", live?.write, false);
eq("线上 payload：aiGenerate:false → ai false", live?.ai, false);
eq("线上 payload：tickets:0（数字）→ 没有券", live?.tickets, false);
eq("线上 payload：aiCredits:0（数字）→ 没有额度（wallet）", live?.wallet, false);
eq("线上 payload 六位全读到", Object.keys(live ?? {}).length, 6);

// 传整份回包 / 直接传 guests 对象 都认
eq("直接传 guests 对象（没有外层）也认", G.parseGuestCaps({ browse: true, play: false })?.play, false);
// 数字键的正方向
eq("tickets:3（张数）→ 有券", G.parseGuestCaps({ guests: { tickets: 3 } })?.tickets, true);
eq("aiGenerate:true + aiCredits:5 → 能生成", G.parseGuestCaps({ guests: { aiGenerate: true, aiCredits: 5 } })?.ai, true);
eq(
  "aiGenerate:true 但 aiCredits:0 → 不能生成（别让用户点出一句 403）",
  G.parseGuestCaps({ guests: { aiGenerate: true, aiCredits: 0 } })?.ai,
  false,
);
// 兼容别名（线上没有；只在缺位时补）
eq("兼容别名 guestPlay:true → play true", G.parseGuestCaps({ guestPlay: true })?.play, true);
eq("兼容别名不覆盖 guests 里的真值", G.parseGuestCaps({ guestPlay: true, guests: { play: false } })?.play, false);
// 读不出来 = 不知道（null），不装作"服务端说不行"
eq("空对象 → null（不知道）", G.parseGuestCaps({}), null);
eq("null → null（不知道）", G.parseGuestCaps(null), null);
eq("形状不合法（guests 是字符串）→ 当没有 guests", G.parseGuestCaps({ guests: "x", play: true })?.play, true);

// 线上 payload 套进规则层：能浏览，别的一律不能
G.setGuestServerCaps(live);
eq("线上：能浏览视频", G.guestAllows("browse"), true);
for (const f of ["play", "ai", "tickets", "wallet", "publish", "social"]) {
  eq(`线上：${f} 不能`, G.guestAllows(f), false);
}

// 作废（换账号 / 断网）：回到本机规则，不留上一场的结论
G.setGuestServerCaps(null);
eq("作废后回到本机规则：不能玩", G.guestAllows("play"), false);
eq("作废后回到本机规则：不能看券", G.guestAllows("tickets"), false);
eq("作废后仍然能浏览视频", G.guestAllows("browse"), true);

// ── ④ 启动入口开关（优先级：地址栏 > 本机存储 > 构建期 > 缺省） ──────
eq("缺省入口是 game（新启动）", B.DEFAULT_BOOT_ENTRY, "game");
eq("启动页路由是 /start", B.START_ROUTE, "/start");
eq("正式账号的落点是大厅", B.GAME_BOOT_HOME, "/studio?lobby=1");
ok("localStorage 键非空", typeof B.BOOT_ENTRY_KEY === "string" && B.BOOT_ENTRY_KEY.length > 0);

// ── ④b 落点判据（2026-11-29 主人改口：游客落竖屏首页，大厅对游客关闭）──────
// ★ 验收口径：游客从 /start 登录 / 「以游客身份开始」→ `/`；正式账号 → 大厅；
//   游客碰到任何大厅地址（含 ?lobby=1 / 尾斜杠 / 完整 URL）→ 回 `/`；
//   升级成功 → 大厅（upgradeBackHome 只管"先继续用游客"那条收尾，别把它和后一条搞混）。
eq("游客落点是竖屏首页", B.GUEST_HOME, "/");
eq("游客登录后落竖屏首页（不管 next 是什么）", B.landingAfterSignIn(true), "/");
eq("游客 next=/video/1 也回竖屏首页（游客只浏览，不按深链落）", B.landingAfterSignIn(true, "/video/1"), "/");
eq("游客 next 指向大厅 → 竖屏首页", B.landingAfterSignIn(true, "/studio?lobby=1"), "/");
eq("正式账号缺省落大厅", B.landingAfterSignIn(false), "/studio?lobby=1");
eq("正式账号显式 next 照旧落回去", B.landingAfterSignIn(false, "/video/1"), "/video/1");
ok("大厅路径认 /studio", B.isLobbyPath("/studio"));
ok("大厅路径认 /studio?lobby=1", B.isLobbyPath("/studio?lobby=1"));
ok("大厅路径认尾斜杠 /studio/", B.isLobbyPath("/studio/"));
ok("大厅路径认完整 URL 的 hash 段", B.isLobbyPath("https://localhost/#/studio?lobby=1"));
ok("非大厅不误判：/", !B.isLobbyPath("/"));
ok("非大厅不误判：/studio2", !B.isLobbyPath("/studio2"));
ok("非大厅不误判：/workshop", !B.isLobbyPath("/workshop"));
eq("升级面板「先继续用游客」回 /", B.upgradeBackHome(), "/");
eq("升级面板「先继续用游客」认非大厅 next", B.upgradeBackHome("/me"), "/me");
eq("升级面板 next 是 /studio 时回 /（游客进不去大厅）", B.upgradeBackHome("/studio"), "/");
eq("升级面板 next 是 /studio?lobby=1 时回 /", B.upgradeBackHome("/studio?lobby=1"), "/");

store.clear();
globalThis.window.location.search = "";
eq("什么都没有 → game", B.bootEntry(), "game");
eq("isGameBoot 与 bootEntry 一致", B.isGameBoot(), true);

globalThis.window.location.search = "?boot=legacy";
eq("地址栏 ?boot=legacy 生效", B.bootEntry(), "legacy");
eq("legacy 时 isGameBoot false", B.isGameBoot(), false);
globalThis.window.location.search = "?boot=GAME";
eq("地址栏大小写不敏感", B.bootEntry(), "game");
globalThis.window.location.search = "?boot=xxx";
store.set(B.BOOT_ENTRY_KEY, "legacy");
eq("地址栏认不出 → 退回本机存储", B.bootEntry(), "legacy");
globalThis.window.location.search = "?boot=game";
eq("地址栏压过本机存储（回退演练不能被上次残留盖住）", B.bootEntry(), "game");

globalThis.window.location.search = "";
eq("本机存储 legacy 生效", B.bootEntry(), "legacy");
store.set(B.BOOT_ENTRY_KEY, "nonsense");
eq("本机存储认不出 → 回到缺省 game", B.bootEntry(), "game");
B.setBootEntryOverride("legacy");
eq("setBootEntryOverride 写入后生效", B.bootEntry(), "legacy");
B.setBootEntryOverride(null);
eq("清掉覆盖 → 回到缺省 game", B.bootEntry(), "game");

if (problems.length) {
  console.error(`\n❌ 游客 / 启动入口检查没过（${problems.length} / ${ran}）：\n`);
  for (const p of problems) console.error("  · " + p);
  console.error(
    "\n改法：规则只在 src/data/guest.ts（key 形状 / 能力矩阵 / parseGuestCaps 的字段名）与 " +
      "src/data/bootEntry.ts（入口优先级 / 落点判据）；页面只读它们，别把判断抄第二份。" +
      "能力位名字对不上时先看 https://api.ideahubs.org/api/auth/capabilities 的 guests 对象。\n",
  );
  process.exit(1);
}
console.log(
  `✓ 游客 / 启动入口检查通过（${ran} 条：base64url 编码 / guestKey 形状与存取 / 能力矩阵 / 启动入口优先级）`,
);
