# App 转向 · 阶段 2：游戏启动 + 游客登录 + 直接进大厅（2026-11 实施快照）

> 2026-11-29 · 分支 `feat/app-boot-guest` · 基线 main `0cad5b00`（阶段 1 已 merge）
> 设计正本：[`docs/app-pivot-plan.md`](app-pivot-plan.md) §C2 / §D。本文只记**落地了什么、量到多少、和方案差在哪、怎么验的**。
> 阶段 2 的边界：启动入口、登录/游客、方向、创意工坊 / 我的横屏、游客受限入口。
> **对局规则 / 计分 / 阶段机、两场景、穿窗时间线、匹配逻辑一个字节都没动**（`check-game-*` 全绿）。

> **现行状态（2026-12-18）**：本文记录阶段 2 当时的实现与验收，部分游客能力已被后续产品设置收紧。当前游客仅能浏览视频，不能进大厅/对局、生成 AI 或使用额度/游戏券（线上 `guests.play=false`）；游客升级仍沿用同一账号 id。注册 OTP 已在生产开启，App 2.90 已发布；Resend webhook #170 已部署，但生产 signing secret 尚未配置，退信提示暂不可用。下文旧快照保留作历史记录。

---

## 1. 结论（一两句话）

本文当时记录的目标路径为：横屏游戏加载页 → 登录/注册窗口 → 横屏工坊大厅；当时的游客能力描述是历史快照，现行限制见本文顶部状态说明与 §13。
除「手机入口 → 竖屏首页及其分区页面」外，方向统一锁横屏（启动 / 登录 / 大厅 / 对局 / 工坊 / 我的）；
创意工坊与我的改成横屏宽屏版式（左导航 / 资料 + 右内容）。启动入口有一条**可回滚的开关**，关掉即与今天完全一致。

---

## 2. 启动链路（`main.tsx` / `App.tsx` / `StartPage`）

```
图标点开 / 冷启动
  └─ main.tsx：hash 为空 / #/ / # 时 replaceState 到 #/start（只在启动入口 = game 时）
       └─ App 开机闸 bootData()：components/BootScreen（游戏式加载页，横屏；替代「正在打开作品库…」）
            └─ /start（pages/StartPage.tsx）
                 ├─ 加载页最短 1.5s（进度 rAF 爬到 96%，等会话结论最多 4.5s）
                 ├─ authState()==="in"  → replace 到 /studio?lobby=1（不经过竖屏首页）
                 └─ "out" → 登录/注册窗口：
                      · 左：品牌 + 「以游客身份开始」（游客优先）
                      · 右：AuthPanel（密码 / 邮箱验证码 / 手机 / 第三方 / 协议门，全 app 唯一一份）
                      · ?upgrade=1：右侧换成 GuestUpgradePanel（游客 → 正式，绑定同 id）
                      · ?next=：RequireAuth / 游客提示卡带回来的原地址，登录成功后落回去
```

- **加载页**：`components/BootScreen.tsx`（App 开机闸与 StartPage 共用同一份，避免冷启动中段闪一下、进度条位置跳）。
  三样动态：衬线「启梦」+ IDEAHUB WORKSHOP 小字 / 16 帧看板娘（`public/createbtn/idle.webp`，CSS steps 循环，
  `prefers-reduced-motion` 停第 0 帧）/ 进度条 + 百分比。不加载 3D、不拉视频流。
- **登录表单只有一份**：`pages/LoginPage` 的表单整体搬到 `components/auth/AuthPanel.tsx`，`LoginPage` 变成薄壳
  （返回键 + 语言 + 品牌头）。启动窗口与 `/login` 用同一份 —— 验证码冷却、`?err=` 回程、协议门、OAuth 深链不分叉。
- **第三方登录回程**：`data/oauthState.loginNextOf` 认 `/start`（原来只认 `/login`）。在启动窗口点 Google/GitHub，
  回程落回 `/start`（token 已由 App 根的桥落地），StartPage 自己把人送进大厅；失败落 `/start?err=`，同一个 AuthPanel 接住。
- **不做的事**：没有新增 router / 没有第二个 loading 实现 / 没有把「已登录判断」写进 main.tsx（唯一判据仍是 `data/account.authState()`）。

## 3. 游客身份（`data/guest.ts` / `data/account.ts` / `api/auth.ts`）

| 项 | 落法 |
|---|---|
| 本机凭据 | `localStorage["ideahub-app.guest.key.v1"]` = 32 字节随机 base64url（43 字符）。服务端只存 sha256(pepper+key)，换机 / 清数据 = 新游客 |
| 在线游客 | 服务端可达且能力位 `guestEnabled`：`POST /api/auth/guest { guestKey, nickname? }` → `{ ok, created, token, user }`，user.guest=true；90 天滑动续期，token 过期用同一 key 再换 |
| 本机游客（离线兜底） | 服务器不可达 / 老服务端：本地 `signIn("guest")` 建一个账号并显式打 `guest:true`（只能 AI 局、浏览、存本机） |
| 能力矩阵 | `data/guest.guestAllows()` 一处：`play` / `localSave` = 允许；`publish` / `social` / `purchase` / `crossDevice` = 需要正式账号。构建里 `scripts/check-guest.mjs` 51 条正反例 |
| 受限入口 | `data/guestGate.blockedForGuest()` → App 根的 `GuestGateHost` 画同一张卡（原因 + 游客能干什么 + 「升级为正式账号」）。已接：发布页（整页说明）、关注（首页右栏 / 个人页 / 关注列表）、评论发送、钱包充值购买（游客钱包只画余额） |
| 升级入口 | `/me` 游客横幅、「我的」钱包卡、发布页、任意受限提示卡 → `/start?upgrade=1&next=当前页`。`GuestUpgradePanel`：邮箱 / 手机 OTP 两步（`upgrade/start {mode,email|phone}` → `upgrade/verify {mode,email|phone,code,username,password}`），**绑定成功 = 沿用同一账号 id**（`finishRemoteSignIn` 同 id 落地，本机卡片 / 草稿不用搬）。服务端能力位 `guestUpgrade` 为空时**不摆点了必 404 的表单**，改走现有注册并说明「这是新账号」 |
| 过期提示 | 服务端 `created:true` 且本机 `guestSeenBefore()` = 旧游客过期后重建新账号 → 轻提示「旧数据找不回」；本机游客不走这条（没有服务端过期这回事） |
| 退出 | 退出登录回 `/start`（不是竖屏首页）；`guestKey` 保留，下次点游客回到同一身份。清除本机游客数据 = 系统「清除应用数据」（v1 不另做按钮） |

- 服务端契约（server 仓 agent-89，PR #166 `feat/guest-accounts`；撰写本文时尚未 merge / 部署，后于 2026-11-29 合并部署）：
  `created` / `guestExpiresAt` / `guestUpgrade` / `409 ACCOUNT_TAKEN` / `409 USERNAME_TAKEN` / 写操作 403 `GUEST_FORBIDDEN`。
  App 侧对这些码的展示在 `GuestUpgradePanel.fail()` 一处。
- 老服务端 / capabilities 读不到：`guestEnabled=false` → 启动窗口**不摆游客按钮**（不偷偷退成本机游客），
  只摆正式登录 —— 避免"进了线上游客、联机全不通"。

## 4. 屏幕方向（`hooks/useOrientationLock.ts`）

- `LANDSCAPE_ROUTES = ["/studio", "/start", "/login", "/workshop", "/me"]`（前缀匹配，`/workshop/mine` 一起收进来）。
- 横屏：启动加载页、登录窗口、`/login`、大厅、对局、创意工坊（含我的仓库）、我的。
- 竖屏：`/`（视频流）与 `/discover`（分区）—— 从大厅点「视频流」锁回竖屏，返回大厅锁回横屏。
  两条路径都走同一个 effect（按 pathname），没有在页面里另调方向 API。
- App 开机闸那一屏也挂 `OrientationGuard`：冷启动第一帧就按横屏算，不先画一帧竖屏加载页再转。
- 实测：模拟器 `864×360` 横屏 ↔ `412×840` 竖屏来回切，无黑边、无错位（截图 03/04/05/06）。

## 5. 创意工坊 / 我的 横屏版式

- **创意工坊 `/workshop`**：横屏两栏 —— 左 280px 导航（搜索框 + 卡片 / 卡组 / 模板 / 工作流 + 一句说明），右列表 / 货架自己滚；
  卡片栅格 3 列 → 4 列。竖屏时所有条件类名都是空串，与改版前逐像素一致。
- **我的 `/me`**：横屏两栏 —— 左 320px 资料栏（头像 64、名字、UID、统计、编辑 / 分享、简介、钱包、游客横幅，自己滚），
  右页签 + 内容自己滚。竖屏保持原样。页签 sticky 只在竖屏生效。
- **我的仓库 `/workshop/mine`**：跟着 `/workshop` 前缀锁横屏，版式改成居中宽页（max-w-5xl）+ 卡片 5 列。
- ⚠ 真机验收抓到的坑：横屏左列是**定高 flex-col 滚动容器**，子项默认 `flex-shrink:1`，文字块被压成 0 高
  （名字 / 统计整段消失，只剩头像与游客横幅）。修法：容器加 `[&>*]:shrink-0`，并注明在 `ProfilePage` 横屏左列。

## 6. 启动入口开关（回滚）

`src/data/bootEntry.ts` —— 优先级从高到低：**地址栏 `?boot=` > 本机 localStorage > 构建期 env > 缺省 game**。

| 方式 | 怎么用 | 关掉之后 |
|---|---|---|
| 地址栏 | `?boot=legacy`（`adb shell am start` 带该参数 / 浏览器地址） | main.tsx 不改写空 hash；默认仍是 `/` 首页 |
| 本机 | `localStorage["ideahub-app.boot.entry.v1"]="legacy"` | 同上；不用重新出包 |
| 构建期 | `VITE_BOOT_ENTRY=legacy npm run build` | 同上，整批关掉 |
| 清覆盖 | `setBootEntryOverride(null)`（dev 控制台） | 回到缺省 game |

开关关闭时：`/start` 路由仍然存在、可直达（与 `/login` 一样"存在但不主动去"），`RequireAuth` 回跳仍是 `/login`，
`*` 兜底仍是 `/`，退出登录仍回 `/` —— 与今天完全一致。`scripts/check-guest.mjs` 钉住了优先级与缺省值（6 条正反例）。

## 7. 验收

### 7.1 环境（如实）

- **模拟器**：`emulator-5554`（sdk_gphone64_x86_64，Android 模拟器；WebView 视口横屏 864×360 / 竖屏 412×840，dpr 2.625）。
- **包**：本分支 `assembleSideloadDebug`（`com.ideahub.branchvideo.debug`），验收时用 `.env.production.local` 把
  `VITE_API_BASE` 置空 = **离线包**（服务器还没部署游客接口；见 §8 风险 1）。装前 `git log -1` 对过、装后用
  `dumpsys package` 确认 `lastUpdateTime` 是本次安装；验收后 `.env.production.local` 已删除（不入仓、不影响后续构建）。
- **真机 `3C15CJ00C8V00000`**：验收时**不在** `adb devices`（只有 emulator-5554）⇒ 本轮**没有真机证据**，如实记。
- 语言：中文（`localStorage["ideahub-app.lang"]="zh"`）。

### 7.2 截图（本机 `C:\Users\tliu7\ideahub\_agent88_evidence\`）

| 文件 | 内容 |
|---|---|
| `01-loading.png` | 加载页动画中间态（62%，品牌 + 看板娘 + 进度，横屏） |
| `02-login-window.png` | 登录 / 注册窗口（「以游客身份开始」按钮可见，协议勾选行，横屏） |
| `03-guest-lobby.png` | 游客登录后直接进大厅（横屏；三扇门可见） |
| `04-video-feed-portrait.png` | 点「视频流」→ 竖屏首页（左上「← 大厅」，方向已切竖屏） |
| `05-workshop-landscape.png` | 创意工坊横屏（左导航 + 右内容） |
| `06-me-landscape.png` | 我的横屏（左资料 + 右页签；游客横幅 + 升级入口） |
| `07-guest-social-gate.png` | 游客点关注 → 统一提示卡「关注要正式账号…升级为正式账号」 |
| `08-guest-publish-gate.png` | 游客进 `/publish` → 整页「发布作品要正式账号」+ 升级入口 |
| `09-guest-wallet.png` | 游客钱包：只画余额 + 「充值 / 购买套餐要正式账号」+ 升级入口（不摆会 403 的价签） |

> 截图是 `adb shell screencap` + `adb pull`（PowerShell 直接 `exec-out >` 会把 PNG 写坏，第一次踩到过）。
> 首次进入各页会弹新手引导；截图前用 CDP 点了「跳过 / 下一步」把引导收掉，功能本身没改。

### 7.3 启动耗时（模拟器实测）

| 场景 | 口径 | 读数 |
|---|---|---|
| 冷启动（guest 已存在，进程被杀 → 大厅可交互） | `am start` → `[data-lobby-screen="home"]` 出现 | **6.67 s**（墙钟，含进程启动 + adb 轮询）；页面侧 `performance.now()` ≈ **4.29 s** |
| 热启动（退后台 → 回前台） | `am start` → `visibilityState==="visible"`（大厅已挂载） | **0.36 s** |
| 首次启动到登录窗口 | 冷启动 → 加载页 1.5s 最短 + 会话结论 | 约 **2.3–2.6 s**（页面时间；之后等用户点游客） |

> 模拟器无硬件加速、启动页还要等 3D 场景块；这是模拟器读数，真机应更快（阶段 1 同款环境下大厅也是这个量级）。

### 7.4 方向 / 游客受限

- 方向：大厅（横）→ 视频流（竖）→ 返回大厅（横）→ 创意工坊（横）→ 我的（横），每次切换后视口尺寸实测 864×360 / 412×840，
  没有黑边或错位；返回键与 PageHeader 返回都回到大厅。
- 游客受限：发布页、关注、评论、钱包 4 处都**先拦后提示**（`GuestGateHost` / 页面说明），没有出现「点了必 403 的按钮」；
  游客仍可开本机 AI 局、逛页面、存草稿 / 卡片本机。
- 游客身份：大厅 / 我的顶部 **没有 token 钱包充值入口的付款路径**；`/me` 显示「游客身份」与「升级为正式账号」。

### 7.5 构建 / CI / PR

- `npm run build`：本分支全绿（tsc + lingui extract + 47 道 check + vite build）。
- `npm run check:all`：**47 道全过**（含新增 `scripts/check-guest.mjs` 51 条；`check-i18n` en 缺译 0）。
- 新增英文文案 57 条已随 `src/locales/en.po` 提交（CI 的 `git diff --exit-code src/locales` 无差异）。
- PR / CI / merge / main commit：见文末「落地记录」。

## 8. 剩余风险（尤其与服务端 guest / 绑定的对接点）

1. **历史阻塞（已解除）**：本节验收时 server PR #166 尚未合并；它随后已合并部署，线上 `guestEnabled` 已可用。当前游客能力仍以线上 `guests` 矩阵为准，`play=false`，所以游客不能进入大厅/对局。
2. **绑定接口路径**：`api/auth.ts` 按 server 最终契约实现（`upgrade/start`、`upgrade/verify` 无 challengeId，
   verify 再带 mode + 目标 + username + password；`ACCOUNT_TAKEN` / `USERNAME_TAKEN` 已接文案）。
   若 server 合并时字段有变，只改 `api/auth.ts` 一处；`data/account.guestUpgradeVerify` 里留了 **TODO**：
   若最终不是"同一 id"而是新 id，需要在那里迁本机 ownerId（卡片 / 草稿 / 剪辑稿）。
3. **跨设备**：游客身份只在本机 guestKey 上；换机 = 新游客。文案已说清，不承诺跨设备。
4. **`/login` 横屏**：RequireAuth 从竖屏页面弹到 `/login` 会转一次屏（登录是横屏的口径），回来再转回去；
   模拟器上切换干净，但这是体验上的两次旋转。
5. **其它页面维持竖屏**：设置 / 发布 / 客服 / 老师等全屏页不在本阶段方向改造范围内（仍竖屏）。
6. **游客「清除本机数据」**：v1 只靠系统「清除应用数据」，设置页没有单独的「清除游客数据」按钮（设计文档 §D3.4 的 v1 简化）。
7. **真机未验**：真机不在，方向切换 / 安全区 / 首帧只在模拟器上看过；真机首次验收请重点看
   `--safe-float-top`（横屏 41px）下的加载页与两栏页顶栏。
8. **本机游客与在线游客的切换**：离线时先建了本机游客，之后联网**不会自动升级成在线游客**（仍是本机账号，
   guestKey 还在）；要联机需要退出后重新点「以游客身份开始」（联网时会走服务端）。这条会在下一阶段补"本机游客 → 在线游客"的接力。

## 9. 与方案 §C2 的偏差（都是按主人 2026-11-29 口径改的）

| 方案原文 | 落地 | 为什么 |
|---|---|---|
| 启动页 / 登录窗口**竖屏** | **横屏**（/start 在 LANDSCAPE_ROUTES） | 主人本轮明确「除手机入口 → 竖屏首页及其分区外都横屏；大厅、对局、登录、加载页都是横屏」 |
| `?lobby=1` 之外的启动标记方案 | main.tsx **只改写空 hash**，登录成功后 navigate `/studio?lobby=1` | 保持深链零影响；`?lobby=1` 是 StudioPage 早就支持的 boot 标记 |
| 游客升级 `challengeId` 两步 | 无 challengeId：`verify` 再带 `mode + email/phone + username + password` | server 最终契约（agent-89，PR #166）：OTP 沿用邮箱注册那套，按 target+purpose 查最新一条 |
| 阶段 2 服务端依赖在线游客 | 离线本机游客兜底 + 能力位控制 | 服务端未部署时 App 仍能启动 / 游玩；在线游客按钮按能力位自动隐藏 |
| `GUEST_NOT_ALLOWED` | `GUEST_FORBIDDEN`（403） | server 最终码；App 只做界面拦截，服务端才是门 |

## 10. 落地记录

- 分支：`feat/app-boot-guest`
- 提交：`b844f75`（游戏启动 / 游客登录 / 方向 / 横屏版式 / 检查脚本 / 本文档首版）→ 本行所在的一次文档补充提交紧随其后
- PR：[#584](https://github.com/TianbinLiu/ideahub-app/pull/584)（base main `0cad5b00`）
- CI：PR 的 `build` job（`npm run build` + `git diff --exit-code src/locales`）
- merge 后 main：以 PR #584 的 merge commit 为准（不为一行 sha 再开一次 PR）

---

## 11. 底栏收窄：只留「首页 / 分区」（2026-11-29，`feat/navbar-scope`）

> 主人口径（2026-11-29）：创意工坊 / 我的是从大厅入口进来的独立页面，不要底栏；只有竖屏的
> 首页与分区保留底栏；保留的底栏里去掉 `+`（创作）、`工坊`、`我的` 三格 —— 这三件事都由大厅入口承担，
> 底栏再留一遍就是同一件事两个入口；只剩两项时要重新居中。基线 main `cb34d748`。

### 11.1 结论

- 底栏从五格收成**两格：首页 / 分区**，两项居中成一对（每个 112px，`2×112+8=232`）。
- **创意工坊 `/workshop`、我的 `/me`（以及 `/workshop/mine`、创作者主页 `/user/:id`、`/u/:author`）
  不再挂底栏**：页面根按满屏 `100dvh` 排，底部只让 `env(safe-area-inset-bottom)`；
  原来被底栏占掉的 56px 全部还给内容（两页可视高度各 +56px），底部没有留白条。
- 首页 / 分区的底栏**高度与底缘几何一个数都没动**（仍 `h-14`，内容区仍让 `--tabbar-h`），
  滚动 / 下拉 / 评论 / 播放器都没碰。

### 11.2 改了哪几个文件

| 文件 | 改动 |
|---|---|
| `src/components/TabBar.tsx` | `TABS` 只剩首页 / 分区；去掉中间 ➕（含常驻宠物）、工坊、我的三格；容器 `justify-center` + 每格 `w-28`，高度仍 `h-14`；文件头保留「登录门禁只在 RequireAuth」的历史取舍 |
| `src/App.tsx` | `TabLayout` 只包 `/` 与 `/discover`；`/workshop`、`/workshop/mine`、`/me`、`/user/:id`、`/u/:author` 移出（不再吃 `padding-bottom: var(--tabbar-h)`，也不再渲染 TabBar） |
| `src/pages/WorkshopPage.tsx` | 横屏根 `h-[calc(100dvh-var(--tabbar-h))]` → `h-[100dvh]`，底边 `pb-2` → `pb-[max(env(safe-area-inset-bottom,0px),0.5rem)]`；竖屏根 `pb-10` → `pb-[calc(2.5rem+env(safe-area-inset-bottom,0px))]` |
| `src/pages/WorkshopMinePage.tsx` | 横屏根 `h-[100dvh]` + `pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]`；竖屏根同上补安全区 |
| `src/pages/ProfilePage.tsx` | 横屏根 `h-[100dvh]`；左资料栏与右内容栏的 `pb-4` → `pb-[calc(1rem+env(safe-area-inset-bottom,0px))]`；竖屏根补 `pb-[env(safe-area-inset-bottom,0px)]` |
| `src/components/CreatePerch.tsx` | **删除**：它只服务底栏那颗 ➕。贴图没删（`public/createbtn/` 仍是启动加载页与大厅入口的素材），目录 README 补了退役说明 |
| `src/index.css` | 只改「底栏 ➕ 上的宠物」那段注释（记录退役）；`.perch-pop` / `.perch-art` 的规则与 reduced-motion 分支原样保留（CharacterPerch 还在用） |
| `src/locales/{zh,en}.po` | `lingui extract` 只删掉 3 条 `#: src/components/TabBar.tsx` 引用行（`创作` / `工坊` / `我的` 这几个 msgid 仍被别的文件使用），无缺译、无新增文案；未新增动效，`prefers-reduced-motion` 的分支照旧覆盖两个 Tab 的挂件 |

### 11.3 量出来的数（改前 / 改后）

> 设备：模拟器 `emulator-5556`（同一 AVD `Pixel_8_API_36` 的只读实例，`1080×2400 @420dpi`）。
> WebView 视口：横屏 `864×360` CSS、竖屏 `412×840` CSS，`dpr 2.625`；本机 `env(safe-area-inset-*)` 全为 **0px**。
> 改前读数来自 `emulator-5554` 上同一台 AVD 的旧包（视口与 dpr 相同）。两组都不是真机。

| 项目 | 改前（五格底栏） | 改后（两格底栏） |
|---|---|---|
| 底栏项数 | 5 | **2**（首页、分区） |
| 底栏高度 | 56.8px（`h-14` + safe 0） | **56px**（`h-14`，未动） |
| 竖屏项宽 / 位置（412 宽） | 每项 79.2px；x = 8 / 87.2 / 166.5 / 245.7 / 325 | 每项 **112px**；x = **90.1 / 210.1**（左右留白各 90.1px，对称） |
| 横屏项宽 / 位置（864 宽，旧版 `/me`） | 每项 99.2px；x = 184 / 283.2 / 382.4 / 481.6 / 580.8 | **无底栏**（DOM 里没有 `[data-tabbar]`） |
| `--tabbar-h` | `calc(3.5rem + 0px)` | `calc(3.5rem + 0px)`（未动，首页照旧读它） |
| `/workshop` 横屏页面根高 | 304px（`100dvh − 56.8`） | **360px**（满屏，+56） |
| `/workshop` 右栏可视高 / 栏底 | 222px / y=296 | **278px / y=352**（+56） |
| `/me` 横屏页面根高 | 304px | **360px**（+56） |
| `/me` 左栏可视高 | 234px | **290px**（+56） |
| `/me` 右内容可视高 | 169.2px | **225.2px**（+56） |
| 无底栏页滚到底：内容下沿离页面底 | — | `/me` 两栏 15.9 / 16.2px；`/workshop` 7.9px（页面自己的底留白 8 / 16px + safe 0）——**没有原来 56px 那条空白** |
| 竖屏首页底缘 | 右操作栏最下沿离底 104px（`--tabbar-h + 3rem`） | 同一处仍是 **104px**（首页代码与 `--tabbar-h` 都没动） |

### 11.4 截图（模拟器，本机 `C:\Users\tliu7\ideahub\_agent90_evidence\`）

| 文件 | 内容 |
|---|---|
| `01-feed-portrait.png` | 竖屏首页：底栏只剩「首页 / 分区」两项、居中、无 +/工坊/我的；推荐页签与右侧操作栏照旧 |
| `02-discover-portrait.png` | 分区页：同一底栏、选中态在「分区」（实心图标 + 白字），内容/搜索行照旧 |
| `03-workshop-landscape.png` | 创意工坊横屏：无底栏，左导航 + 右内容，页面铺满全屏 |
| `03b-workshop-templates-top.png` | 创意工坊「模板」货架的顶部（补充）：内容被底部裁切后仍继续到屏幕下沿，证明没有预留 56px |
| `04-workshop-bottom.png` | 创意工坊滚到底（离线时卡片/卡组/工作流都是空态，只有「模板」货架可滚 249px）：内容下沿离栏底 7.9px，底栏原来那条空白已还给内容 |
| `05-me-landscape.png` | 我的横屏：无底栏，左资料 / 右页签铺满全屏 |
| `06-me-bottom.png` | 我的滚到底：token 说明最后一行离屏底 15.9px（左栏）/ 16.2px（右栏），没被手势条挡 |
| `07-feed-comment-sheet.png` | 首页评论抽屉（回归用）：照旧从底部升起、盖住整条底栏、关得掉 |

> 截图是 `adb shell screencap` + `adb pull`；左右/上下的白边是模拟器把 App 窗口 letterbox 在 1080×2400 的
> 屏幕里（旧包截图同样有，不是这次改出来的）。离线包下首页示例作品没有视频源，所以进度条不出现。

### 11.5 回归（竖屏首页 / 分区）

- 首页与分区：底栏 `h-14` / `--tabbar-h` / 右侧栏 `bottom: var(--tabbar-h) + 3rem` / 进度条容器
  `bottom: var(--tabbar-h) - 0.375rem` 全都没动（读数见 §11.3 最后两行），截图与改前一致。
- 首页上下滑：`.snap-y` 容器 3 屏（`scrollHeight 2520 / clientHeight 840`），滑一屏后 `scrollTop 0 → 840`。
- 首页页内页签：`关注` 与 `推荐` 来回点，选中态（字重 600 + 下划线）跟着切换。
- 评论抽屉：从首页点评论 → 打开（有「0 条评论 / 发送」），再点遮罩关掉；抽屉层级仍在底栏之上。
- 分区页：选中态在「分区」；页面照旧滚动（没动它的任何类名）。
- 未覆盖：播放器 / 弹幕（离线示例作品本来没有视频源），这一轮没有改它们一行代码。

### 11.6 剩余风险

1. **真机没有证据**：开始时真机 `3C15CJ00C8V00000` 在 adb（装的是 release 2.86），验收装机前掉线了
   ⇒ 本轮只有模拟器读数，`env(safe-area-inset-*)` 在模拟器上是 0；真机横屏曾量到 inset-top 41px，
   首次真机验收请重点看底部手势条与两栏底留白。
2. **并行工作区**：这一轮同时有别的改动在共享工作区 `C:\Users\tliu7\ideahub\app` 上改游客权限，
   本次改动是在独立 worktree `C:\Users\tliu7\ideahub\app-navbar-scope` + 独立 AVD `emulator-5556` 上做的
   （不重装 5554 的包、不 `git add -A`）；共享工作区里还留着同一份未提交改动，合流顺序由 lead 协调。
3. **创作者主页也不挂底栏**：按「只有首页 + 分区保留底栏」的口径，`/user/:id`、`/u/:author` 一起撤了。
   如果主人想保留「逛完一个作者直接切回首页」，需要另说（现在靠顶栏返回箭头 / 系统返回键）。
4. **Toast 位置**：`components/Toast` 仍按 `calc(var(--tabbar-h) + 1rem)` 浮起 —— 在无底栏的两页上位置比
   页面底高一截（不挡内容，只是偏高）。这是全局组件，要按当前路由判有无底栏才能改，本轮没动。
5. **离线包数据**：创意工坊 / 我的的底部关系是在离线空态与本机数据上量的；服务端有内容时滚动长度不同，
   但「页面根 = 100dvh、底边只让安全区」的容器几何不受数据影响。

### 11.7 构建 / CI / 落地记录

- 分支：`feat/navbar-scope`（远端同名；本地 worktree 分支名 `feat/navbar-scope-agent90`）
- `npm run build`：**绿**（tsc + lingui extract + 47 道 check + vite build）
- `npm run check:all`：**47 道全过**
- 提交：`db817b2`（底栏收窄 / 路由 / 三页根容器 / 删 CreatePerch / 本节首版）
  → 本行所在的一次文档补充提交紧随其后（补 PR 号）
- PR：[#585](https://github.com/TianbinLiu/ideahub-app/pull/585)（base main `cb34d748`）
- CI：PR 的 `build` job（`npm run build` + `git diff --exit-code src/locales`；另有一条不 required 的 `android` job）—— 以 PR 上最后一次绿灯为准
- merge 后 main：以 PR #585 的 merge commit 为准（不为一行 sha 再开一次 PR）
- 截图证据：`C:\Users\tliu7\ideahub\_agent90_evidence\`（7 张 + 4 份 JSON 读数）

---

## 12. 阶段 2.1（2026-11-29 同日）：游客权限收紧 —— 只能浏览视频

> 分支 `feat/guest-browse-only` · 基线 main `cb34d748`（阶段 2 已 merge）。
> **主人原话：「游客不可游玩、不给券和 AI 额度，游客只能点击手机入口去浏览视频。」**
> 本轮只动"游客能做什么"这一条线：游客身份、登录链路、对局规则 / 计分 / 匹配 / 3D 场景**一个字节都没改**。

### 12.1 结论

- **落点仍是大厅**（见 §12.2 为什么不是竖屏首页）。大厅对游客变成「只读样板间」：
  模式卡能点（只改选中态、不发任何请求），**黄铜主键「落座 · 匹配 N 人」/ 凭码加入 / 公开房 /
  「✕ 返回工坊」/ 🎟 券格 / ⚡ 额度格** 全都点得动、但点下去弹升级卡；
  整屏唯一能走的是底栏正中那颗**手机入口（视频流）**。
- **能做什么**：视频流、分区、作品详情、评论只读、搜索、把草稿 / 卡片存本机；
  自己的「我的」页（只读，钱包卡换成「游客没有 token 额度」）；设置 / 通知 / 草稿箱。
- **不能做什么**：开局 / 匹配 / 房间 / 对局内商店、生成内容（出片 / 铸卡 / AI 对话 / 老师）、
  游戏券、token 额度与钱包、创意工坊与市场、发布、社交写（关注 / 评论 / 点赞 / 收藏 / 发弹幕）、
  充值购买、跨设备。App 内**没有私信入口**（`rg 私信` 只命中文案与文档），所以"私信"这一条无接口可拦。
- **升级入口**（主人要求"大厅和首页都要有"）：大厅顶栏实心键「升级为正式账号」、
  首页右上角胶囊「游客 · 升级为正式账号」、任意受限入口的提示卡 → `/start?upgrade=1&next=当前页`。

### 12.2 落点为什么选「大厅」，不选竖屏首页

> ★★ **同日晚上主人改口了**：游客落点改成竖屏首页、大厅对游客关闭 —— 见本文 **§13**。
> 这一节保留的是 §12 当时（同一天更早）的理由与代价，别再按它实现。

1. **主人原话里的"手机入口"只在大厅**：那是 `studio/game/ui/LobbyPortals` 底部一排中间那颗
   （手机机身 + 看板娘）。游客落在大厅，才叫"点击手机入口去浏览视频"；落在首页就没有这个动作了。
2. **首页落点会让大厅对游客彻底消失**：`← 大厅` 那颗键只在"从大厅进来"时出现
   （`lobbyEntryReturn.isFromLobby`），游客若直接从首页开始，大厅与它的升级入口再也进不去，
   等于把产品最想卖的那一屏从游客世界里删掉。
3. **验收也要它**："游客点『落座·匹配』被拦"这条要求，前提是游客看得见那颗键。
4. 代价如实记：游客要多看一屏（大厅的 3D 窗与月亮要加载，模拟器冷启动 ~6 s）。这是有意的——
   样板间的意思是"看得见、点不动、随时升级"，不是"藏起来"。

### 12.3 能力位：两个来源，**一处判据**

| 来源 | 判据 | 落点 |
|---|---|---|
| 在线游客（服务端权威） | `GET /api/auth/capabilities` 的 **`guests` 对象**（2026-11-29 线上实测：`{ browse:true, play:false, write:false, aiGenerate:false, aiCredits:0, tickets:0 }`） | `src/api/auth.ts` 原样保留 `guests` → `src/data/guest.parseGuestCaps()`（**唯一的形状 / 语义解析**）→ `setGuestServerCaps` |
| 离线游客 / 老服务端 / 还没问到 | 本机规则 `GUEST_ALLOWED`（只有 `browse` + `localSave`） | `src/data/guest.ts` |

字段语义（`parseGuestCaps` 一处读，别在别处再认一遍）：`browse` = 浏览；`play` = 游玩；`write` = 发布 + 社交写（关注 / 评论 / 点赞 / 收藏 / 弹幕）；`aiGenerate` + `aiCredits`（额度数，0 = 没有）= 生成；`tickets`（**张数**，0 = 没有）= 游戏券；`aiCredits > 0` 同时算「有额度 / 钱包」。`tickets` / `aiCredits` 是**数字**，不是布尔。

★ **曾按顶层 `guestPlay / guestAi / guestTickets / guestWallet` 接过一版（线上没有这四位）——这是"名字对不上"的静默错**：在线游客会一律落进"不知道 ⇒ 本机规则"（从严、方向安全，但服务端放行 `browse` 时也会被按最严处理）。现已改成读 `guests`，那四个旧名字降级成**兼容别名**；`check-guest.mjs` 的 ③c 拿线上真实 payload 当 fixture（见下）。

- **判据只有一处**：`data/guest.guestAllows(feature)`。服务端有位的那几项（browse / play / ai /
  tickets / wallet / publish+social）先问服务端，其余（创意工坊 / 购买 / 跨设备 / 存本机）恒按本机规则。
  页面里**不许**再写 `user.guest && …` 之类的条件（铁律六）。
- **不落盘、换号作废**：`data/guestCaps` 只活这一场会话（同 `data/videoZone` 的理由：
  这一位决定"能不能玩 / 能不能花钱"，拿上一次会话的结论会把刚收紧的服务器当成还开着）。
- **不知道 ≠ 允许**（与 `data/serverCaps` 那几位乐观口径相反）：猜"能玩"的代价是摆着开局键、
  点下去吃 403；猜"不能玩"的代价只是多一次升级提示。
- **谁去问**：App 根上的 `GuestCapsProbe`（已登录 + 是游客时问一次，单飞 + 60 s 节流）；
  启动页本来就要问能力位（游客入口），那一发顺手落地，不多发第二次。
- 构建门禁：`scripts/check-guest.mjs` 从 51 条扩到 **101 条**（能力矩阵 ③、两个来源 ③b、
  **线上 payload fixture ③c 三十余条**：guests 六位读出 / 数字键 / aiGenerate+aiCredits 合取 /
  兼容别名不覆盖真值 / 空对象回 null / 作废回本机规则）。

### 12.4 前端硬闸：请求层也不许发

界面入口都接 `blockedForGuest(feature)` 了，但生成请求不只"人点按钮"一条路（回执重试、深链、
以后漏接的入口）。所以 `ai/arkClient` 与 `ai/minimaxVideo` 在**花钱的那一发之前**各有一道死闸：

- `data/guestGate.guestBlocksAi()`（判据仍是 `guestAllows("ai")`），
- `ai/arkClient.guestStop()`：`generateImage` / `startImageGroup` / `generateVideo` /
  `generate3dModel` / `chatVision` / `chatTurns` / `chatBounded` 七处；
- `ai/minimaxVideo`：`minimaxVideo` / `minimaxV2Video` 两处（真人档）。

服务端还有第三道（对游客 403 `GUEST_FORBIDDEN`，另一仓）——前后端双闸，前端这一半是这里。

### 12.5 改了哪些入口（逐个）

**能走通（游客）**

| 入口 | 说明 |
|---|---|
| `/studio?lobby=1` 大厅 | 落点；模式卡可点（只改选中态） |
| 大厅底部「视频流」（手机入口） | 唯一能走的那颗 → `/`（自动切竖屏） |
| `/` 视频流 | 上下滑、播放、长按菜单（清屏 / 倍速）、分享 |
| `← 大厅`（首页左上） | 回大厅 |
| `/discover` 分区 + 搜索 | 首页右上角搜索键 / 分区搜索框 |
| `/video/:id`、`/video/:id/recipe` | 详情 / 制作过程，只读 |
| 评论抽屉 | 只读（发送与评论点赞被拦） |
| `/card/:id`、`/deck/:id`、`/template/:id`、`/templates` | 只读；「做同款 / 用它出片」跳 `/flow` 时被整页说明拦住 |
| `/drafts`、`/me`、`/settings*`、`/notifications` | 本机草稿 / 自己的资料 / 设置 / 通知 |
| 升级入口 | 大厅顶栏、首页胶囊、提示卡 → `/start?upgrade=1` |

**被拦（统一升级卡 / 整页说明）**

| 入口 | 拦法 |
|---|---|
| 大厅「落座 · 匹配 N 人」（4 / 8 人、自定义房） | 提示卡 `play` |
| 大厅「凭码加入」、公开房列表、「公开这间房」开关 | 提示卡 `play` |
| 大厅 🎟 券格 / ⚡ 额度格 | **不画数字**（画 🔒），点它 → 提示卡 `tickets` / `wallet` |
| 大厅「✕ 返回工坊」 | 提示卡 `workshop`（3D 桌面是铸卡 / 出片的地方） |
| 大厅底部「创意工坊」 | 提示卡 `workshop`（「我的」放行） |
| 首页 / 详情：点赞（含双击）、收藏、关注、发弹幕、评论点赞 | 提示卡 `social`（分别按 kind 措辞） |
| 评论发送 | 提示卡 `social/comment`（阶段 2 已有） |
| 首页碟片 + 底部芯片 + 详情吸底「做同款」/「做你自己的版本」 | 提示卡 `ai`（`hooks/useRemake` 一处拦两个页面） |
| `/workshop`、`/workshop/mine` | 整页说明（商店 / 市场） |
| `/create`、`/simple`、`/quick`、`/flow`、`/cut`、`/video-editor`、`/custom-card`、`/edit/:id` | 整页说明（生成内容） |
| `/publish` | 整页说明（"发布"这一件事自己的文案） |
| `/support`、`/support/models`、`/support/personas`、`/support/create`、`/support/models/new`、`/support/personas/new` | 整页说明（AI 对话 / 数字人创作） |
| `/tutor`、`/tutor/new`、`/tutor/run/:id` | 整页说明（上课花 token / 建课是生成） |
| `/me` 钱包卡 | 换成「游客没有 token 额度」，点它 → 提示卡 `wallet`；`/me?wallet=1` 直达的抽屉里也只有一个数都不画的说明 |
| 任何 `/api/ark` 生成请求 | 请求层死闸（§12.4），界面到不了也发不出去 |

### 12.6 验收（模拟器）

- **设备**：`emulator-5554`（本轮 5554 归我用；5556 是并行的 navbar 那位，两边互不覆盖）。
- **包**：本分支 `assembleSideloadDebug`（`com.ideahub.branchvideo.debug`，`versionName=2.86-debug`）。
  验收时用 `.env.production.local` 把 `VITE_API_BASE` 置空 = **离线包**（走本机游客，验的是
  "离线按本机规则"那一支；线上 `guests` 能力位已部署，但**在线游客仍没有端到端证据**；见 §12.8）。
  `dumpsys package com.ideahub.branchvideo.debug | grep lastUpdateTime` 实测：
  **装前 `2026-11-29 02:58:04` → 装后 `2026-11-29 03:31:45`**（首版）→ **`03:37:02`**（改两句旧文案后重出）
  → **`03:51:10`**（合完 #585 底栏收窄后的最终版）。**六张截图都取自 `03:51:10` 这一版**（即 main `f874fd44` 的代码）；
  前两版只用来确认落点与提示文案，行为与最终版一致。
- **真机 `3C15CJ00C8V00000`**：本轮**没有用**（上面是 release 2.86，debug 包会覆盖它）⇒ 真机未验，如实记。
- **语言**：中文。
- **交互方式**：WebView CDP（`adb forward tcp:9340 localabstract:webview_devtools_remote_<pid>`）
  按选择器 / 可见文字点击，`adb shell screencap` 取屏。

**截图**（`C:\Users\tliu7\ideahub\_agent92_evidence\`）

| 文件 | 内容 |
|---|---|
| `01-guest-landing-lobby.png` | 游客登录后落点：大厅（顶部游客行 + 升级键，模式卡与主键带 🔒，券 / 额度是锁格） |
| `02-guest-play-blocked.png` | 游客点「落座 · 匹配 4 人」→ 升级卡「开局、匹配、房间和对局里的商店都要正式账号…」 |
| `03-guest-tickets-wallet-blocked.png` | 游客点 🎟 券格 → 升级卡「游戏券要正式账号…」（⚡ 额度格同一张卡，措辞换成钱包） |
| `04-guest-video-feed.png` | 游客点手机入口 → 竖屏视频流可正常刷（右上角「游客 · 升级为正式账号」胶囊） |
| `05-guest-write-blocked.png` | 游客点关注 / 点赞 → 升级卡「关注要正式账号…」 |
| `06-guest-upgrade-panel.png` | 点升级 → `/start?upgrade=1`（绑定正式账号窗口） |

### 12.7 构建 / CI / PR

- `npm run build`：绿（tsc + lingui extract + 47 道 check + vite build）。
- `npm run check:all`：绿（含 `check-guest.mjs` **101 条**、`check-i18n` en 缺译 0）。
- 新增英文文案 37 条已随 `src/locales/en.po` 提交（CI 的 `git diff --exit-code src/locales` 无差异）。
- 分支 / PR / CI / main commit：见 §12.9「落地记录」。

### 12.8 剩余风险（尤其"前后端已经不一致"时怎么降级）

1. **服务端已经部署（2026-11-29 线上实测）**：`GET https://api.ideahubs.org/api/auth/capabilities`
   带着 `guests:{ browse:true, play:false, write:false, aiGenerate:false, aiCredits:0, tickets:0 }`。
   App 读的是这个 `guests` 对象（`parseGuestCaps` 一处解析，构建里拿这份真实 payload 当 fixture），
   两边结论一致；**曾经照顶层 `guestPlay` 名字接的那一版已修**（那种情况下四位都读不到 ⇒ 一律从严，
   属于安全的错，但会让"服务端放行 browse"读不出来）。
   ⚠ 线上若再改字段名 / 改成布尔，只改 `parseGuestCaps` 一处 + ③c 的 fixture。
2. **降级方向永远是严的那一边**：缺位、超时、断网、老服务端 → 本机规则；只有服务端**明确说 true**
   才放开。风险因此只在"服务端想放开、App 还是老包"这一种：老包没有这道闸，界面上会出现
   "点了才被拒"（服务端 403 `GUEST_FORBIDDEN` 兜底）。**不能**反过来说成"服务端已拦，App 可以不拦"。
3. **老包（2.86 及以前）**：没有 §12.4 的请求层死闸，也没有大厅的禁用态；它们靠服务端的 403。
   这是可接受的（发布顺序：App 先收紧，服务端随后），但**服务端上线后不要回滚这份 App 规则**，
   否则会出现"新服务器放行、新 App 仍然拦"的反向不一致 —— 那时以服务端为准的只有那四位，
   而本机白名单里的 `browse` / `localSave` 之外全是 false。
4. **在线游客没有端到端证据**：本轮验收是离线包（服务端未部署），`guestPlay:true` 那一支只有
   `check-guest.mjs` 的正反例。等 server#166 + 本轮 server 四位上线后要补一次真机：游客登录 → 大厅
   → 看 🎟 格子是否按服务端口径显示。
5. **游客进大厅却只能看，还要等 3D（体验上说不过去）**：大厅那一套窗景 / 月亮在模拟器冷启动
   要 ~6 s（真机更快），而游客进去只做一件事 —— 点底部手机入口去看视频。样板间是"看得见、点不动、
   随时升级"，但**为一个不能玩的房间付 6 秒**确实不划算。两个候选方案（**本轮按主人要求不改，等定**）：
   ① 游客态**直接落竖屏首页**（大厅入口对游客隐藏或改成"升级后可进"），首页 1~2 s 就能刷；
   ② 游客进大厅时用**轻量背景**（纯色 / 静态窗景图，不挂 3D 场景、不加载 splat），点住"手机入口"
   那一块仍是真实入口。倾向 ①：游客的合法动作只有浏览视频，落地即所见，升级入口在首页右上角本来就有；
   ② 保留"看到产品形态"的价值，但要多维护一套背景。
6. **点赞 / 收藏 / 弹幕**：App 已拦。服务端 `GUEST_FORBIDDEN` 是否覆盖这三样由服务端那一仓定，
   App 不依赖它（App 自己先拦）；服务端若没盖住，最坏情况是"界面拦了、绕过界面仍能写"，属安全余量不足、
   不是功能错误。
7. **`/workshop` 整页说明**：游客点底栏「创意工坊」看到的是一张说明页而不是市场。这是按主人
   "不能进商店"收紧的；如果之后想放开"市场只读"，只改 App.tsx 那一条路由的 `RequireFullAccount`。

### 12.9 落地记录

- 分支：`feat/guest-browse-only`（基线 main `cb34d748`）
- 改动文件（**只动这些**）：`src/data/guest.ts` / `guestGate.ts` / `guestCaps.ts`（新）、
  `src/api/auth.ts`、`src/components/auth/{GuestGateHost,GuestDenied,RequireFullAccount,GuestUpgradePanel}.tsx`、
  `src/App.tsx`（路由闸 + GuestCapsProbe）、`src/pages/{StartPage,FeedPage,VideoPage,PublishPage,ProfilePage}.tsx`、
  `src/components/CommentSheet.tsx`、`src/hooks/useRemake.tsx`、`src/studio/StudioPage.tsx`、
  `src/studio/game/ui/{Lobby,MatchLobbyB,LobbyPortals}.tsx`、`src/ai/{arkClient,minimaxVideo}.ts`、
  `scripts/check-guest.mjs`、`src/locales/{zh,en}.po`、本文件。
  ★ 在**独立 worktree** 里提交（`app-guest-browse`），并行的 navbar 那位的
  `TabBar.tsx` / `index.css` / `Workshop*` / `CreatePerch` 改动**一个都没进这一次提交**。
- `npm run build` / `npm run check:all`：绿（`check-guest.mjs` **101 条**；`check-i18n` en 缺译 0）。
- PR：[#587](https://github.com/TianbinLiu/ideahub-app/pull/587)（head `land/feat/guest-browse-only`，base main `d86a897a`）
- CI：`build` ✅ 1m23s / `android` ✅ 1m50s（run 46258889865）
- merge：`f874fd44`（2026-11-29 11:48:42Z，`gh pr merge --merge`）—— 合并时与 #585（底栏收窄）冲突两处，
  已按"App.tsx 的 /workshop 路由闸跟到新位置 + 游客这一节改成 §12"解掉。
- 复验：合并后的代码重新出包（`lastUpdateTime 03:51:10`）在模拟器 5554 上把六张截图**重拍了一遍**，
  行为与合并前一致（大厅锁定态 / 提示卡 / 券闸 / 视频流 / 关注闸 / 绑定窗口）。
- 截图证据：`C:\Users\tliu7\ideahub\_agent92_evidence\`（01~06 六张 + `07-guest-video-detail-read-only.png`
  与 `08-guest-create-blocked.png` 两张补充）。

---

## 13. 阶段 2.2（2026-11-29 同日）：游客落点改竖屏首页、大厅对游客关闭

> 分支 `feat/guest-landing-feed` · 基线 main `148c7137`（#584 / #585 / #587 / #589 已 merge）。
> 主人拍板：**「游客登录后直接落竖屏首页（视频流），不进大厅」**，以及**「升级成功后自动跳大厅」**。
> 本轮只动**落点 / 大厅闸 / 升级收尾 / 方向**四条线；对局规则、计分、匹配、3D 场景**一个字节都没改**。

### 13.1 结论（四句话）

1. **游客登录 / 「以游客身份开始」→ `/`（竖屏视频流）**；已登录的游客冷启动也直接落 `/`，不经过 3D 大厅。
2. **大厅对游客关闭**：`/studio`（无论带不带 `?lobby=1`、从哪条入口 / 深链进来）在**挂载 StudioPage 之前**
   就 `replace` 回 `/`，并给一句轻提示「升级为正式账号后可进入对局大厅」——**不再白等 ~6 s 的 3D**。
   方向也不再先翻横屏（`useOrientationLock` 对游客的 `/studio` 保持竖屏），否则屏幕会闪一下。
3. **升级入口只有首页右上角那颗胶囊**（游客态）：点它 → `/start?upgrade=1`（不再带 next）。
   **绑定成功 → 直接 `/studio?lobby=1`**；「先继续用游客 / 稍后再说」→ 回首页（或来处，但不会是游客进不去的大厅）。
4. **离线 / 老服务端**：判据只问 `isGuest()`，拿不到能力位也按游客最严规则 → 仍落 `/`。

### 13.2 落点：唯一判据 `data/bootEntry.landingAfterSignIn`

| 身份 | 落点 | 代码路径 |
|---|---|---|
| 游客（在线 / 本机 / 拿不到能力位） | `/`（`GUEST_HOME`） | `StartPage`：加载页会话结论那一拍、游客建号成功那一拍、登录窗口里变成已登录那一拍 |
| 正式账号，无 next | `/studio?lobby=1`（`GAME_BOOT_HOME`，一个字节没变） | 同上 |
| 正式账号，有 `?next=` | 原样落回去（第三方登录 / 深链回程） | 同上 |

- 判定收在 `src/data/bootEntry.ts` 的 `landingAfterSignIn(guest, next)` 一处（零依赖、`check-guest.mjs` 实跑），
  启动页三处落点都问它，没有第二份 `guest ? "/" : lobby` 的写法。
- **游客不认 `?next=`**：从登录墙带回来的 next 多半是 `/studio`（大厅）、`/publish`（游客整页说明）这类
  他进不去的页；按它落回去只会让人先看一眼「你不能用」再被弹走。正式账号那一支照旧认 next。
- 已登录游客冷启动：`main.tsx` 把空 hash 改写到 `/start` → 加载页 1.5 s 最短 → 直接 `/`；
  `#/studio` 的旧深链由 13.3 的闸兜底（不会再进大厅）。

### 13.3 大厅对游客关闭：路由闸在**挂载之前**

- 新组件 `src/components/auth/GuestLobbyGate.tsx`，挂在 `App.tsx` 的 `/studio` 路由里（套在 `RequireAuth` 内）：
  判据 `authState() === "in" && user.guest === true` → `showToast("升级为正式账号后可进入对局大厅", 3200)` +
  `navigate("/", { replace: true })`；**这一帧不渲染 StudioPage**（3D 场景 / `lobbyStore.openLobby` 一个都不执行）。
- 为什么不是"进了大厅再拦"：大厅那一屏要先挂 3D 窗景 / 月亮 / 模型（模拟器冷启动 ~6 s，§7.3）。
  闸在挂载之前，游客从任何入口（直输 `/studio`、`/studio?lobby=1`、三入口深链、分享链接）进来都是
  **一帧之内**回首页 + 一句轻提示。`StudioPage` 里原来那段「游客一进来就开大厅」的兜底与本页游客整页说明一并删掉
  （留着的活，万一哪天有人从别处又挂一次 StudioPage 就会绕过路由闸）。
- **方向**：`hooks/useOrientationLock.ts` 对「游客 + `/studio`」不再锁横屏 —— 否则路由闸生效前会先转一次横屏，
  屏幕在「横 → 竖」之间闪一下（模拟器 screencap 抓到了中间那帧是斜的）。正式账号 / 其它横屏路由一个字节没变。
- 轻提示文案的英文在 `src/locales/en.po`（`Upgrade to a full account to enter the match lobby.`）。

### 13.4 升级入口与「绑定成功 → 大厅」

- 入口：竖屏首页右上角胶囊「游客 · 升级为正式账号」→ `/start?upgrade=1`（`data-guest-upgrade="feed"`，
  游客态才画；沉浸全屏时按既有口径收起）。受限入口（发布 / 关注 / 评论 / 我的钱包…）的升级卡仍带 `next=`，
  但**绑定的落点不再看 next**。
- `GuestUpgradePanel` 新增 `done` prop：**绑定成功**走 `done`（= `GAME_BOOT_HOME`），放弃 / 绑定接口未开通 /
  不是游客走 `next`。`StartPage` 传 `next=upgradeBackHome(params.next)`、`done=/studio?lobby=1`。
- `upgradeBackHome` 把「大厅」从放弃回程里剔掉：游客点「先继续用游客」不会再撞一次路由闸。
  离线时那句「先回大厅」改成了「先回首页」。

### 13.5 离线 / 老服务端（拿不到能力位）

- 判据不是 `caps.guestEnabled`，而是 `data/account.isGuest()`（服务端 `user.guest` 的权威值；本机游客打同一个字段）。
  所以：断网、老服务端没有 `guests` / `guestUpgrade`、启动页能力位请求超时，**都不影响落点** —— 是游客就落 `/`。
- 在线游客本来就在服务端 `guests` 里被收紧（`play/write/ai/tickets` 全 false，§12.3）；离线本机游客走
  `GUEST_ALLOWED`（browse + localSave）。两处都**不知道 ≠ 允许**，方向仍是严的那一边。

### 13.6 验收（模拟器）

- **设备**：`emulator-5556`（`Pixel_8_API_36`，Android 36，1080×2400 / dpr 420；本轮 5554 被并行任务
  占用，新开一台互不覆盖）。启动参数与 5554 同一套：`-no-window -no-audio -no-boot-anim -gpu host -no-snapshot`。
- **包**：本分支 `assembleSideloadDebug`（`com.ideahub.branchvideo.debug`，`versionName=2.86-debug`）。
  - 游客落点 / 重定向 / 耗时：**离线包**（`.env.production.local` 置空 `VITE_API_BASE`；与 §7.3 的 6.67 s
    是同一环境，才可比）。
  - 升级面板 / 绑定成功进大厅 / 正式账号登录：**在线包**（`.env.production` = `https://api.ideahubs.org`）。
    ⚠ 绑定那一发在验收里是**页面内 fetch 替身**（真服务端要往邮箱发一次性验证码，验收机没有那个收件箱）：
    只替 `guest/upgrade/start` 与 `guest/upgrade/verify` 的两发回包（verify 回真游客 token + `guest:false` 的同一账号），
    App 自己的代码路径（`GuestUpgradePanel → guestUpgradeVerify → finishRemoteSignIn → StartPage.onDone`）原样跑；
    **正式账号登录**那一张同理，只替 `POST /api/auth/login` 的回包（token 用同一张真实游客 token），
    `AuthPanel → signInWithPassword → finishRemoteSignIn → StartPage` 原样跑。**产品代码没有为验收加任何钩子**。
- **装包核对**（`adb shell dumpsys package com.ideahub.branchvideo.debug | grep lastUpdateTime`）：
  在线包 **05:04:55**（截图 01–05 全部取自这一版）、离线包 **05:14:23**（耗时三次取自这一版）；
  两次都是 `install -r` 覆盖，装前对过 `git log -1` = 本分支 HEAD。
- **语言**：中文（清数据后先写 `localStorage["ideahub-app.lang"]="zh"` 再重载）。

**截图**（`C:\Users\tliu7\ideahub\_agent93_evidence\`）

| 文件 | 内容 |
|---|---|
| `01-guest-landing-feed.png` | 游客（在线）登录后落竖屏首页：视频流在播，右上角「游客 · 升级为正式账号」胶囊可见 |
| `01a-guest-landing-feed-offline.png` | 同一落点的离线包版本（本机游客；首页示例作品） |
| `02-guest-studio-redirect-toast.png` | 游客访问 `/studio` → 被重定向回 `/` + 轻提示「升级为正式账号后可进入对局大厅」；测量里 `canvas` 数恒为 0 |
| `03-guest-upgrade-panel.png` | 点胶囊 → `/start?upgrade=1` 绑定面板（邮箱 / 手机、用户名、密码、验证码） |
| `04-upgrade-success-lobby.png` | 绑定成功 → 自动 `/studio?lobby=1`（大厅首屏） |
| `05-formal-login-lobby.png` | 正式账号在登录窗口登录 → 直接进大厅（不经过首页） |

**耗时**（游客，离线包，`emulator-5556`；冷启动 = `am force-stop` → `am start` → 首页出现视频与升级胶囊）

| 次数 | 墙钟（`am start` → 首页可刷） | 页面内 `performance.now()` | 备注 |
|---|---|---|---|
| 1 | 7.65 s | 6.02 s | 刚装完包的第一跑（JIT / 资源冷） |
| 2 | 4.52 s | 3.41 s | |
| 3 | 4.32 s | 3.35 s | |
| **中位数** | **4.52 s** | **3.41 s** | 对比 §7.3 游客冷启动 → 大厅 **6.67 s**（约 -32%） |

- **同机同包的对照**（正式账号，旧落点大厅；离线本地账号 `agent93lobby`，冷启动 → `[data-lobby-screen="home"]`）：
  墙钟 5.55 / 4.87 / 4.46 s，中位数 **4.87 s**；页面内 3.72 / 3.64 / 3.28 s。
  ⇒ 今天这台机器整体比 §7.3 那天快，**首页落点比大厅落点只快约 0.35 s（墙钟）**；
  冷启动的大头是开机装载（`bootData`：作品库 / 账号 / 社交 / 模板 / 草稿 / 弹幕）加加载页最短 1.5 s，
  落点本身（路由级）只占 **1.8 s** 左右（见下一条）。如实记，不把"落点变快"说成"启动被重写"。
- **路由级落点**（同一个已启动的 App 里从 `/start` 出发）：游客 `#/start` → 首页可刷 **1.85 s**；
  正式账号 `#/start` → 大厅首屏 **1.78–1.85 s**（三次）—— 两者都被加载页最短 1.5 s 主导，差别在落点之后。
- **游客访问 `/studio` 的重定向**：`location.hash="#/studio"` → 轻提示出现，页面内 `performance.now()` 差
  **101 ms**（另一次 45 ms）；同一次测量里 `document.querySelectorAll("canvas").length` **恒为 0**、
  `[data-lobby-screen]` 不存在 ⇒ 3D / 大厅 store **一次都没挂过**（对比 §12 之前"等 6 s 3D 再弹升级卡"）。
- **离线 / 老服务端**：离线包（`VITE_API_BASE` 为空 = `isRemoteMode()` 假，能力位请求一发都不发）`pm clear`
  后走本机游客，登录成功落 `/`；之后三次冷启动也都落 `/`。在线老服务端的等价条件（拿不到 `guests` 能力位）
  由 `check-guest.mjs` 的正反例与判据本身覆盖：落点只问 `isGuest()`，不读能力位。

### 13.7 构建 / CI / PR / 落地记录

- `npm run build`：绿（tsc + lingui extract + 47 道 check + vite build）。
- `npm run check:all`：绿（`check-guest.mjs` 从 101 条扩到 **118 条**：新增落点 / 大厅路径 / 升级回程正反例；
  `check-i18n` en 缺译 0）。
- 新增英文文案 2 条（`先回首页` / `升级为正式账号后可进入对局大厅`）随 `src/locales/{zh,en}.po` 提交。
- 分支：`feat/guest-landing-feed`（基线 main `148c7137`），提交 `42122f5`（代码 + 本节首版；PR 号/CI 那一行在随后
  一次文档提交里补上，不重写代码）。
- PR：[#591](https://github.com/TianbinLiu/ideahub-app/pull/591)（base main `148c7137`）。
- CI：PR 的 `build` job（`npm run build` + `git diff --exit-code src/locales`）与不设 required 的 `android` job，
  以 PR checks 为准。
- merge：`gh pr merge --merge`；merge 后 main commit 以 PR #591 的 merge commit 为准。
- 改动文件（只动这些）：`src/data/bootEntry.ts`、`src/pages/{StartPage,FeedPage}.tsx`、
  `src/components/auth/{GuestLobbyGate,GuestUpgradePanel}.tsx`、`src/App.tsx`、`src/studio/StudioPage.tsx`、
  `src/hooks/useOrientationLock.ts`、`scripts/check-guest.mjs`、`src/locales/{zh,en}.po`、本文件。
- 截图证据：`C:\Users\tliu7\ideahub\_agent93_evidence\`（01~05 五张 + `01a` 离线版 + `redirect.json` 读数）。

### 13.8 剩余风险

1. **绑定成功那一张是替身回包**（见 13.6）：真服务端 `/guest/upgrade/verify` 没有端到端证据 ——
   验收机收不到邮箱验证码。真机上有收件箱时请补一次：游客登录 → 首页 → 胶囊 → 绑定 → 大厅。
   代码里 `guestUpgradeVerify` 与 `finishRemoteSignIn` 一行未改，落点是 `StartPage.onDone(done)`。
2. **老包（2.87 及以前）没有这道大厅闸**：升级后仍可能被登录链路送进大厅；服务端对游客的 `GUEST_FORBIDDEN`
   是另一道。低风险，但"游客不进大厅"只对新包成立。
3. **游客在 `/studio` 上不再看到样板间**：§12.2 当时"让人看见产品形态"的价值随本次改口一起放弃；
   要恢复只需删掉 `GuestLobbyGate` 并把 `StudioPage` 那段兜底接回来（§12.2 记着当时的理由与代价）。
4. **方向**：游客在 `/studio` 保持竖屏（不闪横屏）；如果将来"游客可看大厅只读版"回来，
   `useOrientationLock` 里那条 `guestAtLobby` 要一起删。
5. **升级入口只有首页右上角一颗胶囊**：游客从 `/me` / 发布页这类受限页进来的升级卡也能用，但
   首页胶囊在沉浸全屏时按既有口径收起（抖音式全屏里不叠按钮）—— 这是有意的，不是丢入口。

## 14. 阶段 2.3（2026-11-30 夜）：服务端注册加固第二层 —— App 支持 OTP 注册

> 分支 `feat/app-otp-register` · 基线 main `8dde52b0`（#601 之后）。
> 服务端 `ideahub-server#169` 已合并（capabilities 新增 `registerRequiresOtp`）；生产现已开启该能力位，见本文顶部状态说明。
> 本轮只动「注册」一条线：**读能力位 / 注册页签两种形态 / 错误映射 / 抽出共用的验证码行**；
> 游客闸、对局、大厅、发布与 AI 生成一个字节没改；**当时没有打开生产环境的 OTP 开关**（那是部署决策）。

### 14.1 结论（五句话）

1. **能力位只认服务端明确给 `true`**：`registerRequiresOtp=true` 才走「发码 → 带码注册」；
   缺省 / 老服务端 / 离线 / 字段写成 `"true"` 一律按 false（保持直接注册）。读法只有
   `data/registerFlow.registerRequiresOtpFromPayload` 一处，`check-register-flow.mjs` 实跑。
2. **能力位为假**：注册页签 = **一张表单**（邮箱 + 用户名 + 密码 + 昵称，没有验证码行），
   `POST /api/auth/register` **不带 code**，注册成功直接进大厅/首页。
3. **能力位为真**：同一份表单拆两步 —— 第一步收齐邮箱/用户名/密码（服务端 `/email/register/start`
   要先挡重名与短密码才发码），主键是「发送验证码」；第二步只剩 6 位码 + 会读秒的重发键，
   并常驻一句「验证码已发到 xxx」。提交仍走同一个 `registerAccount`，只多带 `code`。
4. **错误映射只有一份**（`components/auth/registerMessages.ts` + 零依赖的 `data/registerFlow.ts`）：
   `DUPLICATE` / 400 "already in use" → 「这个邮箱 / 用户名已注册，直接登录」；
   `REGISTER_RATE_LIMITED` → 读 `details.retryAfter`（秒）向上取整成分钟 →「尝试太频繁，请 N 分钟后再试」；
   `OTP_REQUIRED` → 当场切两步式并提示先取码；验证码错误 / 过期 / 重放 / 输太多次 / 发码太密各一句。
5. **游客升级面板复用了同一套零件**：验证码行抽成 `OtpCodeField`（码框 + 冷却发送键，60s 与
   `OTP_RESEND_COOLDOWN_SECONDS` 对齐），错误映射也共用；面板自身的 `ACCOUNT_TAKEN` / `USERNAME_TAKEN`
   仍留在它那一层（绑定语义不同，不能乱并）。

### 14.2 能力位怎么读（在线为准，离线 / 老服务端 = false）

| 场景 | 读到什么 | 注册形态 |
|---|---|---|
| 在线，服务端 `REGISTER_REQUIRE_OTP=off`（默认） | `registerRequiresOtp:false` | 一张表单直连 `/api/auth/register` |
| 在线，服务端 `REGISTER_REQUIRE_OTP=on` | `registerRequiresOtp:true` | 两步式，`/api/auth/register` 带 `code` |
| 老服务端没有这一位 / 回包读不出 | 缺省 `false` | 一张表单直连（与第二层未上线时一致） |
| 离线（`VITE_API_BASE` 为空）/ 能力位请求失败 | `false` | 本机账号（`signIn`），不碰网络 |

- `api/auth.ts` 的 `fetchCapabilities()` 把这一位收进 `AuthCapabilities`，**只认 `=== true`**；
  `AuthPanel` 用 `registerRequiresOtpOf(caps) || otpRequired` 交给 `registerFormPlan` 决定画什么。
- 多一个兜底：能力位说 false、服务端其实开着 → `/register` 回 **403 `OTP_REQUIRED`**；
  `AuthPanel` 的 catch 把本次会话切到两步式（第一步）并显示「这台服务器要求邮箱验证码」，
  不把人卡在一句红字上。

### 14.3 两种表单与「为什么第一步带用户名/密码」

- **false（旧表单）**：`email / username / password / nickname` 四栏，没有验证码框、没有「发送验证码」键；
  主键「注册」。这是本轮**唯一一处行为变化**：注册请求从 `POST /api/auth/email/register/verify`
  换成 `POST /api/auth/register`（不带 code）。服务端契约里第一层本来就允许这样注册（老版本一直如此），
  代价是**服务端第二层关着时不再强制邮箱验证**；要维持"注册即验邮箱"应把第二层打开（见 14.7）。
- **true（两步式）**：`registerFormPlan(true, codeSent)` 的两格 ——
  - `account`（未发码）：email / username / password / nickname + 主键「发送验证码」；
  - `code`（已发码）：只剩码框 + 重发键，顶部常驻「验证码已发到 xxx」。
  发码冷却 60s（`OTP_RESEND_SEC`，与服务端默认一致）；服务端回 `OTP_RESEND_COOLDOWN` 带
  `details.retryAfter` 时，冷却按服务端秒数对齐。
- **顺序受服务端约束**：`POST /api/auth/email/register/start` 的 body 要 `{ email, username, password }`
  （发码前先挡重名 / 短密码）。所以两步式的第一步必须把用户名与密码一起收齐，
  不能做成「只填邮箱 → 发码 → 再填用户名密码」——那样发码这一发就会 400。
  这条约束写在 `data/registerFlow.ts` 文件头；要改顺序得先改服务端契约。

### 14.4 错误映射（两种模式共用一份）

| 服务端回包 | 界面说 |
|---|---|
| 409 `DUPLICATE` / 400 "username or email already in use" | 这个邮箱 / 用户名已注册，直接登录 |
| 429 `REGISTER_RATE_LIMITED` + `details.retryAfter`（秒） | 尝试太频繁，请 **N 分钟**后再试（向上取整；读不到 N 时退回「稍后再试 / 换网络」） |
| 403 `OTP_REQUIRED` | 这台服务器要求邮箱验证码，请先获取验证码再注册（并切两步式） |
| 400 "Invalid code" | 验证码不对，请检查后重试 |
| 400 "Code expired" | 验证码已过期，重新获取一个 |
| 400 "Invalid or expired code" | 验证码不正确或已过期，重新获取一个 |
| 400 "Code already used" | 这个验证码已经用过了，重新获取一个 |
| 400 "Too many attempts…" | 验证码输错太多次，重新获取一个 |
| 429 `OTP_RESEND_COOLDOWN` / 400 "Please wait before requesting…" | 验证码刚发过，N 秒后可重发（冷却同步到服务端秒数） |

★ OTP 那几种全是 `VALIDATION_ERROR`，只能在服务端 message 上按子串认（顺序从具体到宽泛）；
种类判定在零依赖的 `registerFailureKind`，构建里对 9 种回包跑正反例，`retryAfter` 另钉了
3210→54 分钟、59→1、61→2、details 优先于顶层、负数 / 非数字 → null 等边界。

### 14.5 复用（游客升级面板）

- 抽出的两样：`components/auth/OtpCodeField.tsx`（码框 + 发送/重发键 + 冷却读秒 + `AUTH_INPUT`；
  注册两步式、重置密码、手机号登录、游客升级四处同一份）与 `registerMessages.ts`（错误映射）。
- `GuestUpgradePanel` 的 `fail()` 先处理自己的 `ACCOUNT_TAKEN` / `USERNAME_TAKEN`（绑定语义），
  其余交给 `registerErrorText`；验证码行换成 `OtpCodeField`。**绑定流程 / 落点一个字节没改**，
  改的只是"错误怎么说"。
- 没有把整个注册表单与游客绑定面板并成一个组件：两者的第一步字段与提交端点不同
  （注册是 `register/start → register`，绑定是 `guest/upgrade/start → verify`），
  强行合并会把两套契约缠在一起。共用的是**零件**，不是流程。

### 14.6 验收（模拟器 + 真机）

- **设备**：`emulator-5554`（sdk_gphone64_x86_64，1080×2400 @ dpr 2.625，横屏 WebView 864×360）；
  真机 `3C15CJ00C8V00000`（1272×2800，补一张旧表单）。
- **包**：本分支 `assembleSideloadDebug`（`com.ideahub.branchvideo.debug`，`versionName=2.89-debug`，
  `versionCode=101`，`lastUpdateTime=2026-12-01 00:21:36`）。e2e 构建：
  `vite build --mode e2e` + `.env.e2e.local` 写 `VITE_API_BASE=http://127.0.0.1:4211` + `adb reverse tcp:4211 tcp:4211`
  （e2e 模式 CSP 放行 loopback；debug 的 `network_security_config` 放行 localhost/127.0.0.1 明文）。
- **本地服务端**：`ideahub-server/scripts/dev-memory-server.js`（一次性内存 Mongo，**不碰生产 env**），
  `EMAIL_PROVIDER=dev`（验证码打到日志：`[DEV EMAIL OTP] to=… code=…`，不真发邮件）、
  `CORS_ORIGINS=https://localhost,…`（App 的源是 `https://localhost`；不加这一条 WebView 会
  因 CORS 报 `Failed to fetch`）。两轮：
  - 旧表单：`REGISTER_REQUIRE_OTP=off`；
  - 两步式 + 限流：`REGISTER_REQUIRE_OTP=on`、`REGISTER_RATE_IP_HOUR=1`（第一发注册成功用掉额度，
    第二发必 429，`Retry-After≈3600`）。
- **走了一遍**：注册页签（能力位 false）→ 截图；切服务端 OTP on、重载 App → 填邮箱/用户名/密码 →
  发送验证码（日志取码）→ 输入码 → 验证并注册 → **落地 `/studio` 大厅**；
  此时 `localStorage` 的 token 已落盘（`tokenLen=213`），**reload 之后仍在 `/studio`**（修复前这一步会退回未登录）。
  再发起第二次注册 → 429 → 显示「尝试太频繁，请 **60** 分钟后再试」。
- **截图**（`C:\Users\tliu7\ideahub\_agent111_evidence\`）

| 文件 | 内容 |
|---|---|
| `01-old-form-caps-false.png` | 能力位 false：`/start` 登录窗口注册页签（邮箱 / 用户名 / 密码 / 昵称，**无验证码行、无发送键**） |
| `01b-old-form-submit.png` | 同一表单下半：协议勾选 + 主键「注册」 |
| `02-otp-code-sent.png` | 能力位 true：发码后第二步 —— 「验证码已发到 otp-final@example.com」、6 位码框、59s 冷却 |
| `03-otp-code-entered.png` | 填入 6 位码 + 勾协议，主键「验证并注册」 |
| `04-otp-register-success-lobby.png` | 注册成功 → `/studio` 对局大厅（无「昵称没存上」提示；token 已落盘） |
| `05-register-rate-limited.png` | 第二次注册 → 429 → 「尝试太频繁，请 60 分钟后再试」（`details.retryAfter≈3600`） |
| `06-real-device-old-form.png` | 真机 `3C15CJ00C8V00000` 同包（debug）旧表单一张（能力位 false） |

- **验收中抓到并修掉的一条**：新写的 `api/auth.register` 一开始只 `readAuth`、漏了 `setToken`。
  界面照样进大厅（内存里有 user），但 `finishRemoteSignIn` 的每一发都 401：`api/client` 收到 401
  会广播 `AUTH_EXPIRED`、把 token 清掉 —— 表现是**刷新即退出登录、昵称补不上**。
  修复后 `register()` 当场 `setToken(out.token)`；`check-register-flow.mjs` 加断言钉住。

### 14.7 构建 / CI / PR / 落地记录（待补 PR 号与 main commit）

- `npm run build`：绿（tsc + lingui extract + 52 道 check + vite build）。
- `npm run check:all`：绿（新增 `check-register-flow.mjs` **64 条**；`check-i18n` en 缺译 0）。
- 新增英文文案 16 条随 `src/locales/{zh,en}.po` 提交。
- 分支 `feat/app-otp-register`（基线 main `8dde52b0`）；PR：[#602](https://github.com/TianbinLiu/ideahub-app/pull/602)。
- CI：PR 的 `build` job（`npm run build` + `git diff --exit-code src/locales`）与不设 required 的 `android` job，
  以 PR checks 为准。merge：`gh pr merge --merge`；merge 后 main commit 以 PR #602 的 merge commit 为准。
- 改动文件：`src/data/registerFlow.ts`（新）、`src/components/auth/{OtpCodeField.tsx,registerMessages.ts}`（新）、
  `src/{api/auth.ts,data/account.ts,components/auth/AuthPanel.tsx,components/auth/GuestUpgradePanel.tsx}`、
  `scripts/{check-register-flow.mjs（新）,check-import-direction.mjs}`、`package.json`、`src/locales/{zh,en}.po`、本文件。

### 14.8 打开服务端第二层之前还要做的准备（逐条）

1. **先把带 OTP 能力的 App 发出去**：本 PR merge 只是代码在 main；要等一次正式发版（versionCode 涨到
   main 的下一个号）并确认目标用户装上。2.63 及以后的版本注册走 `/email/register/verify`，
   第二层打开**不会**打断它们；2.62 及更早的老包走 `/api/auth/register` 不带 code，打开后会全部 403
   —— 需要先查版本分布 / 走强制更新。
2. **确认能力位真的按环境走**：打开后 `curl https://api.ideahubs.org/api/auth/capabilities` 必须看到
   `registerRequiresOtp:true`，且中间层（CDN / 反代）没缓存这份 JSON。
3. **邮箱通道**：`EMAIL_PROVIDER` / `RESEND_API_KEY` 真发得出去（本轮验收用的是 dev 日志，不是真收件箱）；
   退信率、发信限额、垃圾箱提示准备好。
4. **验证码参数对齐**：`OTP_RESEND_COOLDOWN_SECONDS=60`（App 的 `OTP_RESEND_SEC`）、
   `OTP_TTL_MINUTES=10`（界面说"10 分钟内有效"）、`OTP_MAX_ATTEMPTS=5`（"输太多次"的判据）。
   任一改动，App 文案/常量要跟着发版。
5. **限流参数**：`REGISTER_RATE_IP_HOUR` / `REGISTER_RATE_IP_DAY` 按真实出口（CGNAT / 校园网）定；
   打开后盯 429，必要时把 `Retry-After` / `details.retryAfter` 调到用户能接受的分钟数。
6. **观测**：403 `OTP_REQUIRED`（说明还有老客户端或能力位缓存）、429 `REGISTER_RATE_LIMITED`、
   邮件发送失败、注册成功率分开看；建议先小流量或只在内测域名打开一天。
7. **回退**：`REGISTER_REQUIRE_OTP=off` 即回，不用发版；App 下一次探到 false 自动回直连。
8. **产品口径**：第二层关着时本版 App 注册**不再强制邮箱验证**（与第一层的老行为同形）。
   如果要保持"注册即验证邮箱"，应把第二层打开 —— 不要长期停在 false。
9. **顺序不可单方面改**：两步式第一步带用户名/密码是因为 `/email/register/start` 的契约；
   若产品坚持「先邮箱后账号名」，要先改服务端 start 端点，再改 App 与本节。

## 15. 阶段 2.4（2026-12-02）：「邮件可能没收到」提示（服务端 #170）

> **后续状态（2026-12-18）**：#170 已合并并部署；App 2.90 已发布。生产 `RESEND_WEBHOOK_SECRET` 尚未配置，因此 endpoint 暂回 503，`deliveryFailed` 退信提示尚不能触发。不要按下面的“未部署”快照判断当前代码状态。

> 分支 `feat/otp-status-ui` · 基线 main `803d0283`（2.90 版本线，在 `8dde52b0` 之后）。
> 本文记录当时服务端 [ideahub-server#170](https://github.com/TianbinLiu/ideahub-server/pull/170) **尚未合并、部署**：
> 本轮只接 App 侧契约，并保证老服务端上**完全静默**——没有部署服务端、没有改生产 env、
> 没有打开 `REGISTER_REQUIRE_OTP`，注册主流程与对局一个字节没动。

### 15.1 结论（六句）

1. 发码成功后只把回包里的 `requestId` 记在**内存**（`useState`，不落盘、不进日志），交给共用的验证码行 `OtpCodeField`。
2. 验证码行在发出后 **15 / 30 / 45 秒**各查一次 `GET /api/auth/email/otp/status?requestId=…`（3 次封顶），
   按**绝对时刻**排，不是「查完再等下一次」。
3. 只有 `deliveryFailed === true` 才在码框正下方多画一行「**邮件可能没收到，点这里重发**」；
   点击复用宿主原来的发送函数（`onSend`），冷却中灰着并读剩余秒数（与发送键共用同一个 `cooldown`）。
4. 同一 `requestId` 只提示一次；重发换新 id 后提示行**留着给冷却反馈**（灰着读秒），不会重新弹。
5. 注册两步式与游客升级面板**共用同一个组件**里的这套逻辑，没有第二份定时器 / 第二套文案。
6. 没有 `requestId`（老服务端）/ 404 / 网络失败 / 非 200：一律静默。404 当场停，其余按计划下一拍再查；
   一个错误字符都不上屏。

### 15.2 契约（服务端 #170；App 只消费）

| 端点 | 回包 / 用途 |
|---|---|
| `POST /api/auth/email/register/start` | `{ ok, requestId }`（= 那条 `OtpToken` 的 `_id`）。**老服务端没有这一位** |
| `POST /api/auth/guest/upgrade/start`（email） | 同上带 `requestId`；phone 模式没有（短信不走 Resend） |
| `GET /api/auth/email/otp/status?requestId=…` | `{ ok: true, deliveryFailed: boolean }`。**按 requestId 查，不按邮箱查**（防账号探测）；查不到 / 过期 / 已用掉一律 `false`；老服务端没有这个端点 → 404 |

`api/auth.ts` 里 `emailRegisterStart` / `guestUpgradeStart` 只把 `requestId` 读出来（空 / 非字符串当没有），
回包形状不在那儿判；`reset/start` 服务端也带 `requestId`，本轮没接（见 15.8 第 6 条）。
契约同步写进了 [`docs/api-contract.md`](api-contract.md)「验证码（authOtp.routes）」下面。

### 15.3 轮询与状态机（判据只在 `src/data/otpStatus.ts`）

- 目标时刻是**发出后 15 / 30 / 45 秒**（`otpStatusDelayMs`），每次查询前用
  `otpStatusWaitMs(attempt, Date.now() - startedAt)` 现算还差多久 —— 上一发慢一点也不会把后两发往后拖。
  ★ 第一版写成「查完再等 30s」，模拟器上量到 **50 秒只查了 2 次**（第二发落 45s、第三发落 90s）；
  改成绝对时刻后 50 秒时正好 3 次（见 15.7 的 B/E 两行）。
- 一次查询压三档（`otpStatusOutcomeOf`）：
  - `200 + deliveryFailed === true` → **hint**（只认严格 `true`，字符串 `"true"`、数字 1 都不算）；
  - `404` → **stop**（这台服务端没有这个端点，不每 15 秒再撞）；
  - 其余（200 false / 别的非 2xx / 网络失败 status 0）→ **quiet**（这一拍静默，按计划下一拍再查）。
- 命中 hint 后立刻停，同一 `requestId` 不再查；`shouldPromptOnce(prompted, id)` 保证三次轮询里只弹一次。
- 没有可用 `requestId` → `useEffect` 第一行就 return，**一次 fetch 都不发**。

### 15.4 提示与重发交互

- 提示行在 `OtpCodeField` 内部（`hintUp`），位置在验证码输入行**正下方**；文案「邮件可能没收到，点这里重发」，
  有冷却时后面跟「（{cooldown}s 后可重发）」。
- `resendAllowed(cooldown)` 是唯一判据；按钮 `disabled={!resendLive}`，点击处理器里**再判一次**
  （`if (resendLive) onSend()`）——两把尺同一个 `cooldown`，不会出现「提示能点、发送键还在冷却」。
- 提示一旦出现就留到这一行验证码卸载 / 换流程：重发之后冷却还有 60s，用户需要看到那一下确实发出去了；
  它本来也不是一次性 toast，而是「没收到？重发」的常驻入口。换登录方式 / 换注册-重置页签 / `OTP_REQUIRED`
  兜底 / 换游客绑定方式时宿主会把 `requestId` 清成 null，提示跟着收起。

### 15.5 两个面板共用（同一份实现）

- `OtpCodeField` 新增 `requestId` prop；轮询、去重、提示、冷却全在组件里，**页面只负责把 start 回包的 id 交过来**。
- `AuthPanel`（注册两步式的第二步）与 `GuestUpgradePanel`（游客升级）都只多了一个
  `const [otpRequestId, setOtpRequestId] = useState<string | null>(null)` + `requestId={otpRequestId}`。
- 重置密码、手机号登录的 `OtpCodeField` 不传 `requestId` → 行为与以前逐字节一致。

### 15.6 门禁（`scripts/check-otp-status.mjs`，63 条，已接进 `build` 串）

断言五件事，全部零依赖实跑 + 源码接线：

1. **有 requestId 才轮询**：`null` / `undefined` / 空串 / 纯空白 / 数字 / 对象 / 数组都当没有；
   合法字符串才算；老服务端回包没有这一位 → 0 次请求。
2. **deliveryFailed 才显示**：200 + `true` → hint；`false` / 缺位 / 字符串 `"true"` / 数字 1 / 空 body → quiet。
3. **404 不显示**：`404` → stop（带任何 body 都是 stop），不提示也不再查。
4. **同一 requestId 不重复提示**：`shouldPromptOnce` 第一次 true、加入 Set 后 false，换 id 才又能提示。
5. **冷却中点击被拦**：`resendAllowed(0)=true`、`45/1=false`；组件里 `disabled={!resendLive}` + 点击处理器再判。

另钉了轮询时刻（15/30/45s、`otpStatusWaitMs` 在 20s/50s 等边界的剩余量）、两个面板都传 `requestId`、
`api/auth.ts` 走 `/otp/status?requestId=`（没有按邮箱查的分支）、`otpStatus.ts` 无 import。
写完先造真违规试红过（把 `=== true` 改成 `!= null`，3 条断言当场红、退出码 1）。

### 15.7 验收（模拟器）

- **设备**：`emulator-5554`（Pixel 8 API 36，1080×2400 @ 420dpi；横屏 WebView 截图 2268×945）。
- **包**：本分支 `assembleSideloadDebug`（`com.ideahub.branchvideo.debug`，`versionName=2.90-debug`，
  `versionCode=102`，`lastUpdateTime=2026-12-02 02:41:32`）。
- **e2e 构建**：`npx vite build --mode e2e` + `.env.e2e.local` 写 `VITE_API_BASE=http://127.0.0.1:4211` +
  `adb reverse tcp:4211 tcp:4211`（不碰 `.env.local` / `.env.production`）。
- **构造响应**：本机一次性 Node 桩（只在验收目录，不入仓）实现 start / otp-status 与 capabilities，
  可切 `fail`（true）/ `ok`（false）/ `404` / `500` / `old`（无 requestId）五档，并把每次请求写日志；
  驱动与截图走 WebView CDP（`adb forward` + `Runtime.evaluate` / `Page.captureScreenshot`）。
- **实跑读数**（原始日志在 `_agent117_evidence\requests.log`）：

| 场景 | 结果 |
|---|---|
| 注册 + `deliveryFailed=true` | 提示在 **15003ms** 出现，文案「邮件可能没收到，点这里重发（45s 后可重发）」，`disabled=true`；冷却中点击后 mock 的 send 计数 **+0** |
| 冷却结束再点重发 | **60555ms** 时可点；点击后 send 计数 +1，提示行变「（58s 后可重发）」且 `disabled=true` |
| `deliveryFailed=false` | 20s 时 1 次查询、50s 时 **3 次**（15/30/45s），全程不显示 |
| `404` | 只查 **1 次**就停，不显示、无错误 |
| 老服务端（无 `requestId`） | status 查询 **0 次**，不显示 |
| `500` | 静默、查满 **3 次**，不显示 |
| 游客升级面板 + `true` | 提示在 **14949ms** 出现，同款文案与冷却拦截 |

- **截图**（`C:\Users\tliu7\ideahub\_agent117_evidence\`）：

| 文件 | 内容 |
|---|---|
| `01-hint-appears.png` | 提示出现：验证码框下方「邮件可能没收到，点这里重发（45s 后可重发）」，灰着 |
| `02-resend-cooldown.png` | 点重发之后的冷却：新码已发、提示行灰着读「（58s 后可重发）」 |
| `03-404-silent.png` | 404 静默：码框下面什么都没有，无提示、无错误 |
| `04-guest-upgrade-hint.png` | 游客升级面板同款提示（17s 冷却） |
| `03b-false-no-hint.png` | `deliveryFailed=false`：不显示 |
| `05-upgrade-panel.png` | 游客升级面板（发送前） |

- 真机 `3C15CJ00C8V00000` 本轮**不在线**（`adb devices` 只有 `emulator-5554`），按约定未补真机截图；
  下一次真机联调时补一张即可。

### 15.8 构建 / CI / PR / 落地记录

- `npm run build`：绿（tsc + lingui extract + 53 道 check + vite build）。
- `npm run check:all`：绿（53 道；新增 `check-otp-status.mjs` **63 条**）。
- 新增英文文案 2 条随 `src/locales/{zh,en}.po` 提交（`（{cooldown}s 后可重发）` / `邮件可能没收到，点这里重发`）；
  `en` 缺译条数不变。
- 分支 `feat/otp-status-ui`（基线 main `803d0283`）；PR：[#605](https://github.com/TianbinLiu/ideahub-app/pull/605)。
- CI 以 PR #605 的 checks 为准（`build` job = `npm run build` + `git diff --exit-code src/locales`；
  `android` job 不设 required）；merge 用 `gh pr merge --merge`。
- 改动文件：`src/data/otpStatus.ts`（新）、`scripts/check-otp-status.mjs`（新）、
  `src/{api/auth.ts,data/account.ts,components/auth/OtpCodeField.tsx,components/auth/AuthPanel.tsx,components/auth/GuestUpgradePanel.tsx}`、
  `src/locales/{zh,en}.po`、`package.json`、`docs/api-contract.md`、本文件。
- **当时没做**：本轮未部署服务端 #170、未改生产 env、未打开生产发信开关 / `REGISTER_REQUIRE_OTP`、未打印 token / 验证码。

### 15.9 剩余风险（历史兼容性与当前状态）

1. **当时未部署期间（历史）**：start 回包没有 `requestId` → 一次 status 都不发、什么都不显示；这就是 15.7 里
   「老服务端 0 次查询」那一行。回归风险是 0，但也拿不到任何退信信号。
2. **部署后没配 webhook secret**：webhook 端点会 503，`deliveryFailed` 永远是 false → 提示永远不出现
   （**方向安全**：不会误报「邮件没收到」）。真正的提示要等 `RESEND_WEBHOOK_SECRET` 配好、Resend 面板注册 webhook 之后。
3. **45 秒窗口**：Resend 的 bounced 事件一般在秒级到达，但延迟超过 45 秒就错过了这一轮轮询 —— 不提示，
   用户仍可手动重发；这是有意的上限（不为一个退信提示长期打请求）。
4. **`requestId` 只在内存**：发出后 App 被杀 / 页面重挂，退信提示不会补 —— 用户重发即可；不落盘的代价是有意换来的（少一个可被探测的凭据）。
5. **重发后提示行仍留着**：新邮件若正常到达，用户输入码就离开，提示行不挡路；它的语义是「没收到？这里重发」，
   不是「这封一定没收到」。若要改成「重发后立刻消失」，冷却反馈就看不出来了。
6. **重置密码这一条没接**：服务端 `reset/start` 也回 `requestId`（邮箱不存在时回随机 id），
   本轮只按任务接「注册 + 游客升级」两个宿主；同一行验证码已经支持，下一轮把 `requestId` 传进去即可（判据无需改）。
7. **手机号游客升级没有提示**：短信不走 Resend，没有退信回连；接口本来就不回 `requestId`。
8. **验证用的是构造响应**：真 Resend webhook 的联调要等服务端 #170 合并部署后，用一个会永久退信的测试邮箱
   走一遍「bounced → deliveryFailed=true → App 显示提示」；本轮无法替服务端验这一跳。

