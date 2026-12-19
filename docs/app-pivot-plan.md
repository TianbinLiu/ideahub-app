# App 产品级改版方案：游戏大厅化 + 游客账号 + 创意对对碰

> 2026-11-29 · 基线 `376cb6ae`（= 主人给的 `7d546247` + `release/2.86` 两笔发布提交；**代码与 7d546247 相同，只多了版本号与 RELEASE_NOTES**）· 分支 `docs/app-pivot-plan`
>
> **本文只做方案、代码现状盘点与风险，不改产品代码。** 文档目标：让后续三个阶段可以并行开工，每个阶段有文件清单、依赖、风险、回滚与验收标准。

> **现行状态（2026-12-18）**：本文保留 2026-11-29 的原始方案；实现已演进。游客目前只能浏览视频，不能进大厅/对局、生成 AI、使用额度或游戏券（见 `app-pivot-phase2.md` §13 与线上 capabilities）；创意对对碰卡组为 40–50 张（见 `duel-mode.md`）；大厅两张主卡在左列上下叠放（见 `duel-mode.md` §1）；JWT 默认有效期为 3650 天。下文旧参数是当时的设计记录，现行参数以这些实现与契约为准。

---

## 0. 结论与已拍板决策

### 0.1 一句话结论

现在是「竖屏视频 App + 一个藏在工坊里的横屏卡牌游戏」；改版要做成「打开就是游戏 → 登录/游客 → 大厅 → 三扇门（看视频 / 逛工坊 / 我的）+ 两个对局入口（创意对对碰 / 经典对局）」。

**技术上最大的三件事不是 UI，而是：**
1. `main.tsx`/`App.tsx` 目前没有任何启动登录态判断，首屏硬编码为 `/` → `FeedPage`；
2. 大厅与对局**只挂横屏**（`StudioPage` 的 `isLand` 判断），而启动页/登录是竖屏，必须明确「转屏」还是「重做竖屏大厅」；
3. 现在**没有游客登录**，服务端 `/api/auth` 只有正式账号，且所有 `/api/game/*` 都是 `requireAuth`。

### 0.2 主人 2026-11-29 已拍板的三件事

| # | 决策 | 本文落点 |
|---|---|---|
| 1 | **游客账号必须有**：本机游客账号（设备 id + 本机存储）+ 服务端匿名账号；后续可在「我的」绑定手机号/邮箱成为正式账号；游客能玩大厅/对局，发布、跨设备、购买等需要正式账号；写清数据迁移与服务端改动 | §D 游客账号设计 |
| 2 | **旧经济玩法原样保留**：大厅模式卡改成「**创意对对碰**（新玩法，含卡组预选）」与「**经典对局**（原 4 人 / 8 人 / 自定义房间 / 公开房，一个字段都不改）」 | §B2、§E1、§E5 |
| 3 | **新玩法沿用现有计分公式**：`100 + 20×人物卡 + 6×道具卡 + 4×点赞 + 12×投票`，不新增「卡组契合度」；只是卡的来源从「商店买」改成「用自己卡组里的卡」 | §E4 |

> 关于决策 2 的措辞：主人原话里既有「旧经济玩法放在『创意对对碰』入口下」，又有「大厅模式卡改成创意对对碰与经典对局」。本文按**后者**落；这是原方案记录。现行大厅两张主卡在左列上下叠放，见 `duel-mode.md` §1；「经典对局」里面仍是原 `MatchLobbyB` 的三张模式卡 + 票根 + 公开房。

### 0.3 三条不可动摇的工程约束（来自本仓铁律）

1. **一条规则只有一处实现**：登录态只问 `data/account.authState()`；横竖屏只问 `hooks/useOrientationLock` + `hooks/useIsLandscape`；大厅开合只看 `lobbyStore.open`；出片档位只问 `account.tier*`。
2. **依赖方向单向**：`data → store → 组件`；`studioStore` 可以认识 `flowStore`，反向禁止；`pages/components` 不直接 import `@capacitor/*`。
3. **构建即测试**：`npm run build` = `tsc` + `lingui extract` + 50 余个 `scripts/check-*.mjs` + `vite build`；CI 还要求 `git diff --exit-code src/locales`。新增规则模块必须配一个 Node 可直接 import 的 check 脚本。

---

## A. 现状盘点（读代码，给文件与函数）

### A1. 启动链路与首屏

```
index.html
  └─ src/main.tsx  boot()
       ├─ adoptInstalledAppVersion()                 // 与语言并排，问原生版本号；失败不阻塞
       ├─ activateLang(pickLang())                   // 失败退中文；中文也失败 → bootError() 纯 DOM 双语错误屏
       ├─ await version
       ├─ 动态 import("./App")                        // 不许静态 import App（模块顶层翻译会早于激活）
       ├─ 若是 #/studio?lobby=1 → markBootLobbyIntent()
       └─ ReactDOM.createRoot(...).render(
            <I18nProvider><HashRouter><App/></HashRouter></I18nProvider>
          )
  └─ src/App.tsx
       ├─ bootData() 闸（data/boot.ts）：videos / account 是核心库，失败整页 BootFailed；
       │   social/templates/drafts/danmaku/cutSession 失败只降级
       ├─ 装载完成前：Spinner「正在打开作品库…」
       ├─ <UpdateGate/>     启动 3 秒后查更新；强制更新弹层关不掉，挂 Routes 外面
       ├─ <TermsGate/>      已登录但本机没同意当前协议 → 开屏补签
       ├─ <OnlineResumeGate/> 联机局恢复（冷启动 / 刷新）
       ├─ <OauthDeepLinkBridge/> 第三方登录深链回程
       └─ <Routes>
            TabLayout: "/" FeedPage、"/discover"、"/workshop"、"/workshop/mine"、"/me"
            "/login" LoginPage、"/oauth/callback"
            "/studio" StudioPage（RequireAuth）
            "/video/:id"、"/card/:id"、"/deck/:id"、"/flow"、"/cut" 等
            兜底 "*" → Navigate to "/"
```

**首屏结论：**

- **首屏是 `/` → `pages/FeedPage.tsx` 的竖屏上下滑视频流**（`App.tsx` 第 314 行，`TabLayout` 里）。
- **没有启动登录态判断**：`App` 只等 `bootData()`；`RequireAuth`（`App.tsx` 第 245–253 行）只拦 `"/studio"`、`"/create"`、`"/flow"` 等「需要登录」的页面。首页、创意工坊市场、我的都不设硬登录墙。
- **登录态三态**：`data/account.ts::authState()` 第 310 行返回 `"in" | "out" | "pending"`；`pending` 是「会话还在水合/自愈」，不能当未登录。这是全 app 唯一判据。
- **`UpdateGate`**：`App.tsx::UpdateGate` 第 138 行，延迟 3 秒 `checkUpdateForPrompt()`；`data/appUpdate.isMandatory` 为真时 `raiseForcedUpdate`，弹层没有关闭出口（`UpdateSheet` 强制分支），挂在 `<Routes>` 外，安卓返回键退不掉。
- **`boot` 闸**：`data/boot.ts::bootData()` 第 71 行；`videos`/`account` 是 `core`，失败整页 `BootFailed`；其余降级并在用到的那一屏说。**没有「登录成功才继续」这一层**。
- **冷启动留在哪一页**：Android 被系统杀进程后 Capacitor 重新加载的是入口 URL（hash 不保留），所以现在永远回首页；`OnlineResumeGate` 是唯一的例外，它靠 `onlineResume` 记录把界面带回 `/studio`。改默认入口后要重新验这条。

### A2. 登录 / 注册 / 游客 / 协议现状

| 能力 | 现状 | 文件与函数 |
|---|---|---|
| 正式密码登录 | `POST /api/auth/login`，字段 `emailOrUsername` + `password` | `src/api/auth.ts::login`；`data/account.ts::signInWithPassword` |
| 邮箱验证码注册 | 先 `POST /api/auth/email/register/start {username,email,password}` 发码；再 `.../verify +{code}` 建号并登录 | `api/auth.ts::emailRegisterStart/emailRegisterVerify`；`data/account.ts::registerWithEmailOtp` |
| 注册字段 | **`username` + `email` + `password`（≥6 位）**；服务端**不接受 `displayName`**，昵称注册后由 App 补一次 `PUT /api/me/profile` | `api/auth.ts::RegisterInput`；`data/account.ts::settleSignUpNick`；`docs/api-contract.md`「账号端点」 |
| 手机验证码 | `POST /api/auth/phone/login/start` 发短信；`.../verify` 登录即注册 | `api/auth.ts::phoneLoginStart/phoneLoginVerify`；`data/account.ts::signInWithPhoneOtp` |
| 第三方 | Google / GitHub（Web + 深链回跳）、QQ / 微信（原生 SDK） | `api/auth.ts::oauthStartUrl/qqNativeLogin/wechatNativeLogin`；`App.tsx::OauthDeepLinkBridge`；`utils/oauth.ts` |
| 图形验证码 | **没有** | 全仓无 captcha；防刷靠服务端 OTP 限流 / IP 限流 |
| 短信通道 | 服务端 `GET /api/auth/capabilities` 报 `phoneEnabled` 才摆；没配就隐藏 | `api/auth.ts::fetchCapabilities`；`pages/LoginPage.tsx` 第 146 行 |
| 游客登录 | **没有账号级游客** | 服务端 `grep guest` 只有「游客可访问的 optionalAuth」注释，没有游客 token；`login` 也不支持匿名 |
| 「游客」字样的现状 | 只是**本机存储桶的 key**：未登录时搜索历史/本机战绩记在 `"guest"` 名下 | `data/searchHistory.ts`、`studio/game/localHistoryOwner.ts` |
| 离线本地登录 | 没配 `VITE_API_BASE` / 服务器不可达时，`data/account.signIn(account,name)` 本地建号（账号不存在即注册） | `data/account.ts::signIn` 第 385 行；`remoteOn()` 第 264 行 |
| 登录页 | 独立路由 `/login`，三种方式 + OAuth；协议勾选门；`next` 回跳 | `pages/LoginPage.tsx`（696 行） |
| 协议 | `TermsGate` 开屏补签；登录页有「同意并继续」卡；服务端 `termsAcceptedVersion` 留痕 | `components/...`（`App.tsx::TermsGate`）、`data/agreements.ts`、`api/auth.acceptTermsRemote` |

**结论：** 游客登录 **不存在**。要做游客，必须新增服务端匿名账号 + 客户端游客生命周期；不能只把 `RequireAuth` 放开（放开后所有游戏接口仍 401，游玩会「进得去、每一步都失败」）。

### A3. 页面 / 路由：首页、创意工坊、我的、工坊游戏

| 页面 | 路由 | 组件 | 进入方式 / 登录墙 |
|---|---|---|---|
| 竖屏首页视频流 | `/` | `pages/FeedPage.tsx` | TabBar 第一格；**无登录墙**；当前默认首屏 |
| 分区 | `/discover` | `pages/DiscoverPage.tsx` | TabBar 第二格 |
| 创意工坊（市场） | `/workshop` | `pages/WorkshopPage.tsx` | TabBar 第四格；无硬登录墙，点「添加」才登录 |
| 我的仓库（工坊第二层） | `/workshop/mine` | `pages/WorkshopMinePage.tsx` | 市场顶部入口 / 我的页 |
| 我的 | `/me` | `pages/ProfilePage.tsx` | TabBar 第五格；无硬登录墙，未登录显示登录提示 |
| 创作者主页 | `/user/:userId`、`/u/:author` | `ProfilePage` | 首页点头像 |
| 工坊游戏 / 3D 桌面 | `/studio` | `studio/StudioPage.tsx` | CreatePage「开始做完整作品」→ `/studio?lobby=1`；工坊顶栏「▶ 开局」；**RequireAuth** |
| 大厅 | 不是独立路由 | `studio/game/ui/Lobby.tsx`（浮层） | `/studio` 内的 `lobbyStore.open`；**只在横屏挂载**（`StudioPage.tsx` 第 695 行 `{isLand && <Lobby />}`） |
| 创作岔路口 | `/create` | `pages/CreatePage.tsx` | 底栏 ➕；RequireAuth |

- 底栏五格：首页 / 分区 / ➕ / 工坊 / 我的（`components/TabBar.tsx` 第 21–28 行）。**没有「游戏」格**。
- 从旧 App 进大厅只有两条路：
  1. `CreatePage` 的「开始做完整作品」→ `go: (nav) => nav("/studio?lobby=1")`（第 68 行）；
  2. 直接进 `/studio`（3D 桌面）后点顶栏「▶ 开局」→ `useLobby.getState().openLobby()`（`StudioPage.tsx` 第 537–558 行）。
- 大厅打开后 `StudioPage` 会把地址里的 `?lobby=1` **抹掉**（第 385–392 行，`setSearchParams(next, {replace:true})`）。**这条对阶段 1 的三扇门回程有影响**：从大厅点「首页」再按返回键，历史里那条 `/studio` 已经没有 `lobby=1`，回来看到的是 3D 桌面而不是大厅。阶段 1 必须补回程（见 §C1）。
- 竖屏进 `/studio` 时，`Lobby` 不挂；只显示一句「对局大厅是横屏的：把手机横过来就能开局」（`StudioPage.tsx` 第 709–715 行）。

### A4. 大厅 UI（B 方案）与模式卡

**三屏换皮（2026-11-27，主人拍板 B / C / B）：**

| 屏 | 组件 | 说明 |
|---|---|---|
| 首屏 / 匹配页 | `studio/game/ui/MatchLobbyB.tsx` | B「卡片桌游」：左列三张厚卡 + 黄铜主键；右列票根「凭码加入」；公开房入口；中间留给 3D 窗与月亮 |
| 匹配中 | `ui/SearchingC.tsx` | C「沉浸全屏」：月亮三圈呼吸光环、顶部状态条、底部取消 |
| 开局加载 | `ui/DealingB.tsx` | B 加载页：三张发牌顺序卡 + 黄铜进度环；约 1.6 s；取消 = 什么都没发出去 |
| 房间 | `ui/RoomScreen.tsx` | 自定义房间：房间码、成员、准备、房主开局、改人数、踢人 |
| 公开房 | `ui/PublicRooms.tsx` | 公开房列表 / 加入 / 观战 |
| 观战 | `ui/SpectateScreen.tsx` | 观众席 |

**模式卡怎么渲染：**

- `Lobby.tsx` 第 137 行：`const [pick, setPick] = useState<LobbyPick>("match4")`，缺省选中 4 人。
- `MatchLobbyB.tsx` 第 69–73 行固定三张：

```ts
const cards: ModeCardSpec[] = [
  { glyph: "4", title: "4 人匹配", line: "你和 3 个对手，一桌人打得快", badge: "AI 补位", pick: "match4" },
  { glyph: "8", title: "8 人匹配", line: "你和 7 个对手，8 个座位的大桌", badge: "AI 补位", pick: "match8" },
  { glyph: "#", title: "自定义房间", line: "开一间房，把房间码念给朋友", badge: "房主开局", pick: "room" },
];
```

- 每张卡是一个 `<button class="lobby-card-b h-11 ...">`，选中态 = `is-selected`（金边 + 上浮 + 右侧 ✓）+ `aria-pressed`；点卡片**只选中**，真正开局是下面的黄铜主键 `lobby-brass-cta`（`primaryLabel` 随 `pick` 变：匹配 4 人 / 匹配 8 人 / 创建房间）。
- 大厅壳（`Lobby.tsx`）：
  - `screen` 来自 `lobbyStore`，类型 `LobbyScreen = "home" | "matching" | "room" | "public"`（`studio/game/lobby.ts` 第 64 行）；
  - 首屏顶栏：`IDEAHUB WORKSHOP` 小字 + 衬线「对局大厅」+ 右上角联机点 + 券 / token 余额 + 最近一局回放 + `?` + 「✕ 返回工坊」；
  - 底栏：失败原因 / 说明一句话；
  - 首屏 `MatchLobbyB` 挂在第 669 行；`DealingB` 第 563 行；`SearchingC` 第 566 行。
- **匹配逻辑**：`lobbyStore.chooseMatch(size)`（第 227 行）→ 进 `screen:"matching"` → `useLobbyOnline` 轮询 `api/game/rooms.findMatch(size)`（`src/api/game/rooms.ts` 第 472 行）→ 服务端撮合返回房间 → `useLobbyOnline` 调 `startOnlineFromLobby`；没有服务端能力位 / 超时 / 被拒则 AI 补位，走本机 `startFromLobby(size)`。
- **开局唯一收口**：`studio/game/ui/startFromLobby.ts::startFromLobby(playerCount)` 第 24 行（`useGame.startGame` + `closeLobby`）；联机版 `startOnlineFromLobby(remote, round)` 第 39 行。**新玩法必须复用这两个函数或扩展它们，不许另写第三个开局函数。**
- **大厅只在横屏**：`StudioPage.tsx` 第 695 行 `{isLand && <Lobby />}`；`MatchLobbyB` 的布局宽度按 `vw` 写（左列 `min(17rem,32vw)`、右列 `min(14.75rem,30vw)`），为 800×363 横屏真机调的。
- **转向唯一主人**：`hooks/useOrientationLock.ts` 第 31 行 `LANDSCAPE_ROUTES = ["/studio"]`；原生运行时 `ScreenOrientation.lock({orientation:"landscape"|"portrait"})`（第 90–93 行）。**别的页面不许自己调方向 API。**
- **新手引导**：`components/guide/tours.tsx` 的 `lobby` 三锚点 `lobby-modes` / `lobby-start` / `lobby-join`（第 1408–1446 行）；改大厅首屏 IA 必须同步改这三个锚点或新增步骤。

### A5. 对局规则 / 阶段机 / 卡组数据现状

#### A5.1 对局数据形状

`studio/game/types.ts`：

| 类型 | 关键字段 | 说明 |
|---|---|---|
| `GameCard` | `id / type: "role"\|"scene"\|"item" / quality: 1..5 / name` | **只有名字，没有图、没有简介、没有出片句** |
| `TableSlots` | `roles: (GameCard\|null)[4]`、`scene: GameCard\|null` | 桌面 5 卡位 |
| `GamePlayer` | `hp / gold / bag / equipment / table / styleCardId / styleChoices / modelLevel / eliminated / buffs` | 背包 + 装备 + 桌面 + 经济 + 风格 |
| `RoundEntry` | `cards / prompt / styleCardId / videoUrl / posterUrl / likedBy / votedBy` | 一期作品 |
| `GamePhase` | `"style" \| "ready" \| "shop" \| "create" \| "screening" \| "voting" \| "event" \| "round-end" \| "over"` | 规则闸 |
| `GameState` | `round / phase / players / shops / entries / abstained / lastRanking / currentEventId / eventPicks / phaseScores` | 一局 |

#### A5.2 规则层

`studio/game/rules.ts`（2001 行，零运行时依赖，Node 直接 import 跑检查脚本）：

- `CARD_LIBRARY`（第 287 行）：**固定 15 张游戏内卡**（只有 name/quality/type），不是用户卡库。
- `createGame(playerIds, rng)`（第 531 行）：所有人 `bag: []`、`table` 空、`gold: START_GOLD`、`hp: 100`、抽 3 张风格卡；**没有「带入卡组」参数**。
- `beginRound`（第 971 行）：发收入（基础 5 + 利息 + 连胜/连败）、刷商店、事件回合抽事件；`EVENT_ROUNDS = [1,2]`（第 116 行），`MAX_ROUNDS = 8`（第 122 行，2 个事件回合 + 6 个出片回合）。
- `PLACE_PHASES = ["shop","create"]`（第 1122 行）：摆卡/装备只在商店与创作阶段允许。
- `castCardsOf(player)`（第 1725 行）：本期用到的卡 = 桌面 5 卡位 + 挂在角色上的道具；**计分、交片、出片提示词三处共用**。
- `settleRound`（第 1560 行）：按名次扣血、淘汰、连胜/连败，`phase` → `round-end`/`over`；`settleRoundFromVotes`（第 1966 行）追加 `phaseScores` 段分账本。
- 出片/档位：`game/gen.ts::gameSegmentSpec`（第 52 行）把桌面卡折成 `AppendSpec`，`materials` 来自 `castCardsOf`；`gameMaterialOf`（第 33 行）只保留 `id/type/name`（没有封面/简介/出片句）。
- 经济/券：出片走 `flowStore.genNode`，可带 `payWithTicket`（`ui/GenSheet.tsx` 第 101 行）；游戏券每月 6 张、出片扣 1 张、不扣 token；**首帧图仍按 token 结算**。

#### A5.3 阶段机（流程 / 相机）

`studio/game/matchFlow.ts`：

- `MatchStage`（第 28 行）：`matching → stylePick → event → table → shop → placing → generating → waiting → voting → leaderboard → nextPhase`；
- `matchFlowAfterStart()`（第 78 行）固定先 `stylePick`；
- `shopAutoOpen(phaseIndex)`（第 119 行）第 2 个出片回合起自动开商店；
- 界面**不许**再写 `phase === "shop" && shopOpen`，只问 `store.match.stage`。

`studio/game/store.ts::startGame`（第 571 行）→ `phases.startMatch`（第 61 行）→ `createGame` + AI 选风格；`openRound`（第 92 行）→ `beginRound` + AI 商店/事件。

#### A5.4 三种「卡组」必须分清

| 名字 | 数据 | 谁在用 | 能不能直接做新玩法的「用户卡组」 |
|---|---|---|---|
| 账号卡组 | `data/account.ts::Deck { id, ownerId, name, intro, cardIds, coverCardId, createdAt }`；`myDecks()` 第 2602 行 | 创意工坊「我的仓库」、卡组详情页、工坊选卡组 | ✅ **就是用户自己的卡组**；卡面/简介/出片句在 `myCards()` 的 `Card` 里 |
| 工坊工作卡组 | `studioStore.deck: Card[]` + `activeDeck`；`pickDeck(deckId, name)` 第 1542 行 | 3D 工坊桌面、投影窗「选择卡组」 | ⚠ 可复用「从 `myDecks` 读卡 + 摊开」这套做法，但它**不是对局数据**，且 `pickDeck` 只改编辑器素材池 |
| 随片卡组 | `flowStore.deck` / `finalizeFromFlow` 提炼的「本片卡组」，`deckOff` 缺省 `true`（默认不出） | 发布页「随片带上这套卡组」、作品详情 | ❌ 不是用户预先组好的卡组，是 AI 从片子反推的 |

**结论：** 新玩法的「用户自己的卡组」应直接用 `myDecks()` + `myCards()`；对局的 `GameCard` 需要一层 **适配器**（`Deck` → `GameCard[]`），不能把 `GameCard` 直接当用户卡。

#### A5.5 现有 UI 里可复用的「选卡组」参考

- `studio/ui/projection.tsx` 的 `projection === "decks"` 分支（第 94–300 行）：右上角「卡组 / 卡片」视图切换、搜索、卡组封面拼贴、点一套卡组 → `pickDeck` 摊开卡片。这是全仓最接近《游戏王：大师决斗》预选卡组页的现有交互，但它是 3D 工坊里的**小窗**，不是全屏页；可复用卡面组件（`components/TarotCard`、`components/workshop/CardTile`）与卡组封面逻辑，不直接复用这个窗。
- `pages/DeckDetailPage.tsx`：卡组标题/简介/封面卡 + 卡片网格 + 编辑；`pages/WorkshopMinePage.tsx` 的「卡组」页签提供新建/编辑/设封面/分享/删除。

### A6. 排行榜窗口与状态栏组件

| 组件 | 位置 | 作用 |
|---|---|---|
| `studio/game/ui/LeaderboardWindow.tsx` | 对局层内 `absolute inset-0 z-50` 居中窗 | 实时排行榜：段号、累计段分、本段分、赞/票、人物/道具数；只读 `view.leaderboardViewOf` + `scoring.matchLeaderboardOf` |
| `studio/game/ui/GameHud.tsx` | 屏幕顶部（`--game-hud-top` = 安全区 + 48） | A 案「克制极简」：阶段 / 回合 / 计时 + 金币（21px）+ 利息预告；B 案圆表显示生命值 |
| `studio/game/ui/PhaseBar.tsx` | 屏幕底部 | 阶段提示 + 「进入下一阶段」主键；联机非房主显示「等房主…」 |
| `studio/game/ui/PlayerPanel.tsx` | 左上角可开可收小面板 | 玩家名单 / 血量 / 房主 / 已交未交 / 出局 / 我这一期的赞与票 / 举报/拉黑 |
| `studio/game/ui/OpponentStrip.tsx` | 顶部居中 | 对手条（玩家面板收起时） |
| `studio/game/ui/ConnectionBanner.tsx` | 顶部横幅 | 断线黄条 / 恢复绿条 / 房间没了红条 + 回大厅 |
| `studio/game/ui/ScoringVoteStage.tsx` | 整屏 | 投票/点赞全屏页（轮流播片、点赞、投票、弃权） |
| `studio/game/ui/GameLayer.tsx` | 对局覆盖层 | 按 `store.match.stage` 挂对应面板；`if (!state) return null` |

**新玩法的状态栏改造点：** `GameHud` 现在是「金币 + 血量」；新玩法没有金币/血量，必须加一个 duel 变体（段号 / 累计分 / 剩余手牌），但**不许在组件里另算分** —— 读 `view.hud` 的新增字段（`view.ts` 一处派生）。`LeaderboardWindow` 不用改公式，只换文案（「累计段分」口径相同）。

### A7. 资源与图标现状（阶段 1 资产清单的依据）

| 资源 | 内容 | 帧数 / 单格 | 用途 / 语义 |
|---|---|---|---|
| `public/createbtn/idle.webp` | Q 版看板娘待机（轻微歪头、肩随呼吸） | 16 帧，200×209 | 底栏 ➕ 常驻宠物，**无限循环** |
| `public/createbtn/wave.webp` | 右手挥、开心笑 | 16 帧，200×209 | 切 Tab / 随机反应 |
| `public/createbtn/peek.webp` | 上半身前倾、睁大眼张望 | 16 帧，200×205 | 切 Tab / 随机反应 |
| `public/createbtn/cheer.webp` | 双手举过头顶欢呼 | 16 帧，200×195 | 切 Tab / 随机反应 |
| `public/createbtn/nap.webp` | 托腮打盹、头顶气泡 | 16 帧，200×197 | 切 Tab / 随机反应 |
| `public/perch/*.webp` | Q 版挂件（home / explore / studio / mine / like / save） | 8 帧，160×160 单格 | **一次性进出场**演出（`CharacterPerch`），不是常驻循环 |
| `public/mascot/*.webp` | 二次元正片看板娘（handover / forge / forged…） | 16 帧，约 420×400 | 工作流页中央演出，**不是 Q 版** |
| `public/avatars/*.webp` | 官方 Q 版头像 8 张 | 静态 256² | 头像/空态 |
| `public/create/*.jpg` | 创作入口三张封面 | 静态 | 工坊/简约/模板入口 |
| `public/icon.png` | App 图标（Q 版 + 灯泡） | 静态 | 登录页、启动页 |

- 精灵图的生成与踩坑：`design/gen-createbtn-sprites.mjs`、`design/gen-mascot-sprites.mjs`、`public/createbtn/README.md`、`public/perch/README.md`。
- 现有代码里的两套动画：`components/CreatePerch.tsx`（常驻宠物状态机 + `SHEET` 尺寸表）与 `components/CharacterPerch.tsx`（一次性挂件）。`MascotStage` 是第三套（正片）。
- **现在没有「看板娘站在与她等高的手机后面」这张图/这段动画**；也没有「视频流」入口图标。需要新增或组合实现，见 §F。

### A8. 服务端契约现状（只读盘点，不动 server）

| 域 | 端点 / 字段 | 与新玩法的关系 |
|---|---|---|
| 账号 | `POST /api/auth/login`、`/api/auth/email/register/{start,verify}`、`/api/auth/phone/login/{start,verify}`、`/api/auth/oauth/*`、`GET /api/auth/capabilities`、`GET /api/auth/me` | **没有游客**；`User` schema 的 `username`、`email` 都是 `required: true` + unique（`server/src/models/User.js`） |
| 卡组 | `GET/POST/PATCH/DELETE /api/branch/decks`、`/decks/shared`、`/decks/:id/{publish,install}` | 账号卡组是服务端真相；新玩法可直接用 `deckId` + 本地卡快照 |
| 房间 | `POST /api/game/rooms`、`/rooms/join`、`GET /rooms/:code`、`ready`、`start`、`kick`、`leave`、`POST /rooms/:code/spectate` | 全部 `requireAuth`；`mode ∈ {match4, match8, custom}`（`server/src/config/gameRoom.js`）；**房间成员没有 deck 字段** |
| 匹配 | `POST/GET/DELETE /api/game/queue`，body `{mode}` | 只有 `match4`/`match8` 两个池；**没有卡组 / 规则字段** |
| 回合 | `POST /rooms/:code/rounds/{start,entries,phase,like,vote,settle,next}`、`GET .../rounds/{current,history,events}` | 服务端阶段只有 `creating/screening/voting/settled`（`config/gameRound.js`），**没有商店/事件/风格** —— 对新玩法非常友好 |
| 交片 | `POST .../rounds/entries` body `{prompt, cardNames, roles?, items?, videoUrl?, posterUrl?, placeholder?, modelTier?}` | `roles/items` 是计分链输入；`cardNames` 上限 20；**可加 deck 元数据** |
| 结算 | `settle` 回 `ranking[{roles,items,likes,votes…}]` + `phaseScores[]` | 公式与 App `scoring.ts` 同一份；**新玩法可直接复用** |
| 能力位 | `/api/ark/health`：`gameRooms`、`gameRounds`、`gameHistory`、`gameTickets` 等；`/api/auth/capabilities`：`phoneEnabled`、`oauthEnabled`、`providers` | 阶段 2/3 的灰度开关应走能力位，老服务端上新入口要自动隐藏 |
| 账号字段 | `User`: `username/email/passwordHash/tokenVersion/role/displayName/avatarUrl/...` | 加游客需要 `guest/guestKeyHash/guestExpiresAt`；可选合成 username/email 以避免改 required |
| JWT | `utils/jwt.signToken`，现行默认 `JWT_EXPIRES_IN=3650d`，带 `sub/role/tokenVersion` | 游客 JWT 默认同为 3650d；游客账号自身过期另由 `guestExpiresAt` 管理 |

**撰写本文时服务端没有「匿名账号 / 游客 token / 绑定正式账号」实现**；PR #166 后来已把游客账号能力合并部署。原方案中的这一状态描述为历史快照。

### A9. 构建门禁与检查脚本

- `npm run build`：`tsc && lingui extract && node scripts/check-guides.mjs && ... 50+ check ... && vite build`。
- 与本次相关的已存在检查：
  - `check-game-rules.mjs`（规则正反例）
  - `check-game-scoring.mjs`（200 条计分正反例）
  - `check-game-matchflow.mjs`（阶段机）
  - `check-game-lobby.mjs` / `check-game-online.mjs` / `check-game-ingame.mjs` / `check-game-matchflow.mjs`
  - `check-i18n.mjs`（中文字面量棘轮）、`check-import-direction.mjs`（`data` 不引 `studio/pages/components/hooks`、`flowStore` 不引 `studioStore`）、`check-hook-order.mjs`
  - `check-guides.mjs`（引导锚点必须存在）
- CI：`.github/workflows/build.yml` 在 PR 与 push main 上跑 `npm ci && npm run build`，并 `git diff --exit-code src/locales`；另有非 required 的 `android` job。
- 新玩法必须新增 `scripts/check-game-duel.mjs`（零依赖规则模块直接 import，正反例）并挂进 `package.json` 的 `build` 链。

---

## B. 目标形态与交互流程

### B1. 启动到大厅（阶段 2 后）

```
冷启动 / 图标点开
  └─ 游戏式加载页（竖屏，动画 + 进度）
       ├─ 已登录（本地会话 / token 有效）→ 直接进大厅（横屏）
       └─ 未登录 / 会话过期
            ├─「以游客身份进入」（主按钮，游客优先）→ 创建/续期游客 → 进大厅
            ├─「登录」→ 密码 / 邮箱验证码 / 手机号 / 第三方
            └─「注册」→ 邮箱验证码注册（现有链路），注册成功 → 进大厅
  大厅（横屏 B 首屏）
       ├─ 三扇门：看视频 / 创意工坊 / 我的
       ├─ 创意对对碰（新玩法）→ 卡组预选 → 4/8 匹配 → 新规则对局
       └─ 经典对局（原样）→ 4/8 匹配 / 自定义房间 / 凭码加入 / 公开房
```

### B2. 大厅首屏 IA（阶段 3 后）

```
┌─────────────────────────────────────────────────────────────┐
│ IDEAHUB WORKSHOP   对局大厅            ● 联机  🎟 6  ⚡ 12k  ?  ✕ 返回工坊 │
│                                                             │
│   ┌────────────────────┐                                    │
│   │ 创意对对碰          │   │ 3D 窗景 / 月亮                  │
│   │ 选好自己的卡组，    │   │                                │
│   │ 6 段逐段出片竞争    │   │                                │
│   │ [新玩法 · 选卡组]   │   │                                │
│   └────────────────────┘   │                                │
│   ┌────────────────────┐   │                                │
│   │ 经典对局            │   │                                │
│   │ 4 / 8 人匹配、      │   │                                │
│   │ 自定义房、公开房    │   │                                │
│   │ [原经济玩法]        │   │                                │
│   └────────────────────┘   │                                │
│   （两张主卡在左列上下叠放；三扇门在屏幕底部中部，见 §F）       │
└─────────────────────────────────────────────────────────────┘
```

- 原方案写作“两张并列主卡”；现行 UI 是左列**上下叠放**的两张主卡，见 `duel-mode.md` §1。点卡片只进入相应子屏，不直接开局。
- 进入「经典对局」后的子屏 = **现有 `MatchLobbyB` 原样**：三张模式卡 + 黄铜主键 + 票根 + 公开房 + 公开这间房开关；`MatchLobbyB` 的 props/字段/行为不改，只换一个父容器标题与「‹ 返回大厅」。
- 进入「创意对对碰」后的子屏 = **卡组预选页**（§E2）；确认卡组后再选 4/8 并进匹配。
- 三扇门（看视频 / 创意工坊 / 我的）位置见 §F；它们是大厅的「离开游戏」出口，不属于模式卡。

### B3. 三扇门的回程

- 从大厅点「看视频」→ `/`；点「创意工坊」→ `/workshop`；点「我的」→ `/me`。三者都是 `TabLayout` 页面，会卸载 `StudioPage`（大厅关闭）。
- 返回大厅的路径：
  - 阶段 1 用一次性标记（推荐 `sessionStorage`，见 §C1），保证安卓返回键 / 浏览器后退回到 `/studio` 时大厅自动打开；
  - 阶段 2 起，`/studio` 可以默认就是「大厅」入口（无 `?lobby=1` 时也开大厅），但「我的仓库 / 回炉重做 / 发布后回工坊」仍必须能落在 3D 桌面 —— 判据只能一处，见 §C2 风险。
- **不要在三个 Tab 页里各写一遍「回大厅」逻辑**：统一 `components/lobby/LobbyReturn` 或 `data/lobbyReturn` 一处。

---

## C. 分阶段改造方案（可独立上线）

> 三个阶段都把「可回滚」放在前面：阶段 1 无开关；阶段 2 用启动入口开关；阶段 3 用服务端能力位 + 入口开关。每个阶段单独 merge 到 main，单独出包验证。

### C1. 阶段 1：只加大厅三扇门（启动仍是原样）

**目标：** 不碰启动链路、不碰登录；在当前大厅首屏加「看视频 / 创意工坊 / 我的」三个入口，验证入口、图标、回程与横屏布局。玩家仍按现有路径（CreatePage「开始做完整作品」→ `/studio?lobby=1`）进大厅。

#### C1.1 文件清单

| 文件 | 改什么 | 所有者建议 |
|---|---|---|
| `src/studio/game/ui/LobbyPortals.tsx`（新） | 三扇门组件：三个 `button` + 动效精灵 + 文案 + `data-lobby-portals` / `data-portal` | Agent A |
| `src/studio/game/ui/Lobby.tsx` | 首屏（`screen==="home"`）挂 `<LobbyPortals/>`；不碰模式卡逻辑 | Agent A |
| `src/components/mascot/SpriteMascot.tsx`（新） | 通用逐帧精灵：`sheet={w,h,frames,src}`、`loop`、`prefers-reduced-motion` 静态首帧、预解码 | Agent A |
| `src/components/mascot/sheets.ts`（新） | 精灵元数据表：`createbtn` 五张 + 可选 `portal/feed`；`preloadSheets()` | Agent A |
| `src/index.css` | 新增 `.lobby-portals` / `.portal-card` / `.portal-feed-phone` 等 B 案样式；reduced-motion 分支 | Agent A |
| `src/data/lobbyReturn.ts`（新） | 一次性回程标记（`sessionStorage`），`markLobbyReturn()` / `consumeLobbyReturn()` | Agent A |
| `src/studio/StudioPage.tsx` | 挂载时若 `consumeLobbyReturn()` 且没有对局 → `openLobby()`；与现有 `?lobby=1` 分支共用一个 `openLobby` 调用点 | Agent A |
| `src/pages/CreatePage.tsx` / 其他入口 | 不改；阶段 1 仍从这里进大厅 | — |
| `src/locales/zh.po` / `en.po` | `lingui extract` 后提交新增 msgid（CI 要求） | Agent A |
| `docs/app-pivot-plan.md`（本文） | 方案 | 已完成 |

**不做：** `main.tsx`、`App.tsx`、`data/account.ts`、服务端、`MatchLobbyB.tsx` 的字段。

#### C1.2 回程设计（必须做）

现状 `StudioPage` 在打开大厅后会抹掉 `?lobby=1`（第 385–392 行）。三扇门点了以后历史条目是 `/studio`（无标记），返回看到的是 3D 桌面，不是大厅。两种做法：

- **推荐：一次性 `sessionStorage` 标记**
  - 点三扇门时 `markLobbyReturn()`；
  - `StudioPage` 挂载 effect：`if (!searchParams.get("lobby") && !useGame.getState().state && consumeLobbyReturn()) useLobby.getState().openLobby();`
  - 一次性消费，避免刷新永远开大厅；与 `?lobby=1` 分支共用同一个 `openLobby` 调用点，避免两处。
- 备选：保留 `?lobby=1` 不抹（刷新会重开大厅；阶段 2 后这是产品期望，但阶段 1 会改变「我的仓库 / 回炉重做」的刷新行为，不推荐）。

**验收：** 大厅点「看视频」→ 首页 → 安卓返回 → 大厅仍在；点「创意工坊」「我的」同理。返回后 3D 场景不重载两次（`sceneSplit` 的 boot 标记不受影响）。

#### C1.3 布局、尺寸与资产

见 §F（主人点名要的资产清单在这一节）。阶段 1 先落「视频流」图标（CSS 手机 + 现有精灵，无需新 AI 图），工坊/我的复用现有 `createbtn` 循环精灵。

#### C1.4 依赖与风险

- **依赖：** 无服务端、无登录改动、无新路由。
- **风险 1：** 大厅 B 布局左右列已占满底部，三扇门必须放在**中间底部**并缩放到 568×320 也不与左右列相交。用 `getBoundingClientRect()` 在 800×363 / 640×320 / 568×320 三档验收。
- **风险 2：** 精灵图常驻播放的耗电/掉帧。用 CSS `steps()` + `background-position`（与 `CreatePerch` 同一做法），只在 `screen==="home"` 且大厅可见时挂；`prefers-reduced-motion` 停首帧；预解码避免首帧空白。
- **风险 3：** 回程标记与 `OnlineResumeGate` 抢：有联机局在恢复时不要打开大厅（`useGame.getState().state` 判据）。
- **风险 4：** 新手引导锚点 `lobby-modes` / `lobby-start` 仍指向老模式卡；三扇门不抢锚点，但布局挤压可能让引导气泡遮住新按钮。验收时跑 `npm run guides`。

**回滚：** 纯 UI，revert 一个 commit 即可；没有数据迁移、没有服务端字段。

**预计人日：** 3.5 人日（组件 0.75 / 样式与三档布局 1 / 精灵与预加载 0.5 / 回程 0.25 / i18n 与构建 0.25 / 真机验收 0.75）。

**验收标准（阶段 1 完成定义）：**

1. `npm run build` 绿；CI 绿；`git diff --exit-code src/locales` 无差异。
2. 大厅首屏（800×363 / 640×320 / 568×320）三扇门可见、可点、热区 ≥ 44×44；不与左列模式卡、右列票根、顶部标题/余额/关闭键相交（有截图与 `getBoundingClientRect` 读数）。
3. 三扇门分别到 `/`、`/workshop`、`/me`；安卓返回 / 浏览器后退回到大厅（§C1.2）。
4. 图标动效：视频流为 Q 版看板娘 + 等高手机（手机不抖、不糊），工坊/我的为现有循环精灵；`prefers-reduced-motion` 下静态首帧；首帧不空白（预解码）。
5. 现有大厅流程（4/8/自定义/票根/公开房/券/token/回放）逐字节行为不变；`check-game-lobby` / `check-game-ingame` / `check-guides` 绿。
6. 竖屏进 `/studio` 仍是原提示；阶段 1 不改启动，冷启动仍进首页。

### C2. 阶段 2：启动页改为游戏加载 + 登录（游客优先），登录后进大厅

**目标：** 冷启动不再进竖屏视频流：先游戏式加载页，未登录显示登录/注册窗口（游客优先），登录后直接进 `/studio?lobby=1`；旧首页/创意工坊/我的仍可从大厅三扇门进入（阶段 1 已做）。**旧启动方式可用开关切回。**

#### C2.1 文件清单（App 侧）

| 文件 | 改什么 | 说明 |
|---|---|---|
| `src/pages/StartPage.tsx`（新） | 启动页：加载动画（≥1.2 s，可配置）、登录/注册窗口、游客按钮、协议勾选、`next` 回跳 | 竖屏；不挂 TabBar |
| `src/components/auth/AuthPanel.tsx`（新） | 从 `LoginPage` 抽出的登录/注册表单（密码 / 邮箱验证码 / 手机 / 第三方 / 协议门） | **唯一一份**登录表单实现 |
| `src/pages/LoginPage.tsx` | 改成薄壳：返回键 + 语言 + 图标 + `<AuthPanel/>`；保留 `/login?next=` 给深链与 `RequireAuth` | 行为不变 |
| `src/main.tsx` | hash 为空 / `#/` / `#` 时 `replaceState` 到 `#/start`；其他深链不动 | 默认入口唯一改动点 |
| `src/App.tsx` | 新增 `/start` 路由（Routes 外或独立）；`RequireAuth` 的 `out` 目标从 `/login` 改为 `/start?next=…`（`/login` 仍可直接访问）；`*` 兜底从 `/` 改为 `/start`；启动 spinner 换成 `BootScreen` | 注意深链 `/video/:id` 不受影响 |
| `src/components/BootScreen.tsx`（新） | `bootData()` 期间的加载页（游戏式）；可在 `StartPage` 复用同一视觉 | 替代「正在打开作品库…」 |
| `src/data/account.ts` | 新增 `startGuest()` / `ensureGuestAccount()` / `isGuest()` / `upgradeGuest(...)`；`authState` 仍三态；`signOut` 保留 guestKey（见 §D） | **唯一账号实现** |
| `src/api/auth.ts` | 新增 `guestLogin(guestKey)`、`guestUpgradeStart/Verify`；`fetchCapabilities` 读 `guestEnabled`；`ApiUser`/`AuthCapabilities` 类型加 `guest` | 服务端契约见 §D4 |
| `src/data/guest.ts`（新） | 设备游客 key 的生成/存储/读取（`localStorage`，32 字节随机 base64url）；游客能力矩阵判断（`canPublish/canPurchase/canCrossDevice`） | 纯逻辑，零依赖，可被 check 脚本 import |
| `src/components/auth/GuestGate.tsx`（新） | 游客点发布/购买/分享时的统一提示 + 「去绑定」CTA | 一处实现，所有受限入口调用 |
| `src/pages/GuestUpgradePage.tsx`（新）或 `components/auth/GuestUpgradeSheet.tsx` | 绑定手机号/邮箱：OTP 发送/验证、已有账号合并提示、成功回「我的」 | 游客 → 正式 |
| `src/pages/ProfilePage.tsx` | 游客身份徽章 + 「绑定账号，保存进度」入口 | |
| `src/pages/SettingsPage.tsx` | 游客入口：绑定 / 退出游客（保留本机数据 / 清除） | |
| `src/pages/PublishPage.tsx`、`SettingsProfilePage` 等 | 受限入口统一走 `GuestGate` | 发布 / 购买 / 分享 |
| `src/data/lobbyReturn.ts` | 阶段 1 已建；若阶段 2 改成 `/studio` 默认开大厅，这里收敛或删除 | |
| `src/studio/StudioPage.tsx` | 若 `/studio` 无 `?lobby=1` 也开大厅：判据只能一处；同时保住「我的仓库 / 回炉 / 发布后回工坊」落 3D 桌面 | 见风险 |
| `src/locales/*.po` | 新增文案 | |

**服务端侧（另一个仓，见 §D4）：** 匿名账号模型 + `/api/auth/guest` + 绑定/升级 + 能力位 + 限流 + 清理。

#### C2.2 启动流程细节

1. `main.tsx` 先选语言、再动态加载 App；渲染前把空 hash 改成 `#/start`。
2. `App` 仍先 `bootData()`；期间显示 `BootScreen`（游戏式，而不是「正在打开作品库…」）。
3. boot 完成后渲染 `/start`：
   - `authState()==="in"`：直接 `navigate("/studio?lobby=1", {replace:true})`（或进入大厅的等价路由）；
   - `"pending"`：显示加载，等水合/自愈结束（有边界，不能无限转圈）；超时按 `"out"` 处理并说明；
   - `"out"`：加载动画最短展示时间后，滑出 `AuthPanel`（游客按钮在最上面）。
4. 游客按钮：`ensureGuestAccount()`：
   - 在线且服务端 `guestEnabled`：`POST /api/auth/guest`（`guestKey` 幂等）→ 写 token → `finishRemoteSignIn`；
   - 服务端没有游客能力位：本机游客（离线 `signIn` 分支）→ 只可 AI 对局 / 浏览；界面明确说「联机需要联网创建游客」；
   - 网络失败：给出「重试 / 先本机体验」两条路，不静默降级。
5. 登录按钮：展开 `AuthPanel` 的密码/邮箱/手机/第三方；成功后 `navigate(next ?? "/studio?lobby=1")`。
6. 注册按钮：`AuthPanel` 的邮箱验证码注册；成功后进大厅；已有账号的游客可走「绑定」把当前游客升级/合并（§D3）。
7. 协议：`AuthPanel` 的「同意并继续」与 `TermsGate` 共用 `data/agreements`；游客进入前必须勾选，`recordTermsAccepted(guestId)`。
8. 强制更新：`UpdateGate` 仍在 Routes 外，启动页也能弹；不因登录窗口而被盖住（z-index 验收）。
9. `OnlineResumeGate`：若存在联机局恢复记录，**优先恢复**；`StartPage` 不要在恢复成功时再 navigate 大厅。建议把 `OnlineResumeGate` 的 `useEffect` 判据加一条「`/start` 且 `authState==="in"` 时先试恢复，恢复失败再进大厅」，或把恢复尝试移到 `StartPage` 一步里；不要两份逻辑。
10. 退出登录：`signOut()` 后回到 `/start`（不是 `/`）；游客退出要区分「保留游客身份」与「清除本机游客数据」。

#### C2.3 方向与转屏

- 启动页/登录窗口是**竖屏**；登录成功跳 `/studio?lobby=1` 时 `useOrientationLock` 会锁横屏，真机 Activity 旋转。
- 产品上这是「游戏启动 → 横屏大厅」的常见体验，但需要验收：旋转前不闪首页、不打断动画、不丢登录结果；旋转失败时给出「把手机横过来」的提示（复用 `StudioPage` 第 709 行的竖屏提示）。
- **如果主人要求大厅保持竖屏**：阶段 2 的范围会大幅增加（B 布局按 `vw` 写、月亮投影 `moonAlign`、3D 窗景都是横屏基准；需要另做一套竖屏大厅或改 3D 机位/布局）。本文按**阶段 2 先横屏**排；竖屏大厅作为独立后续（§H 问题 1）。

#### C2.4 风险与回滚

- **风险 1：启动链路回归**。`main.tsx` 的动态 import / 语言激活 / 版本号顺序不能动；只加 hash 重写。用开关兜底。
- **风险 2：登录表单抽出后行为漂移**。`LoginPage` 696 行，含 OAuth 深链、协议、验证码冷却、`next`、错误回显；抽 `AuthPanel` 必须逐项对照，最好先加 characterization 手动清单（每种登录方式 + 错误路径）。
- **风险 3：`RequireAuth` 目标改成 `/start` 后，深链回跳丢 query**。`next` 必须带 `pathname+search`（现有 `App.tsx` 第 249–251 行已经这么写）；`/start` 登录成功后原样 `navigate(next)`。
- **风险 4：`OnlineResumeGate` 与启动页抢导航**。见 C2.2 第 9 条。
- **风险 5：游客创建失败时的「半登录」态**。本地游客有 user 但无 token；`isRemoteMode()` 为真时 `authState` 判 in，任何远端接口 401。必须把「本机游客」的能力矩阵与联机状态说清楚（大厅 `serverOnline=false` + 「游客需联网」）。
- **回滚：** 启动入口开关 `VITE_BOOT_ENTRY=legacy|start`（或本机 `localStorage` 覆盖，方便真机回退）；关掉即恢复阶段 1 的行为（`/` 为默认、`/start` 仍可直达）。服务端游客接口可 `GUEST_ACCOUNTS=off` 关闭，App 隐藏游客按钮。

**预计人日：** App 10–13 人日（启动页/加载 2、AuthPanel 抽取 2–3、游客生命周期 2、路由/RequireAuth/深链 1、退出/回程/联机恢复 1、真机与回归 2–4）；服务端 4–6 人日（匿名模型/接口/绑定/迁移/限流/清理）。**阶段 2 依赖服务端游客接口，不能纯 App 独立上线**；若服务端未就绪，先用「本机游客 + AI 对局」灰度，但必须明说联机不可用。

**验收标准（阶段 2 原始完成定义；游客能力已被现行限制取代）：**

1. 冷启动：加载页 → 登录/注册窗口；**不闪首页视频流**；强制更新仍能盖住启动页。
2. 游客路径（原方案，已被实际产品能力取代）：现行游客只能进入视频流浏览；`/studio` 与 `/api/game` 对游客关闭，AI 生成、写入、额度与游戏券均不可用。能力矩阵见下方 D2 与 `app-pivot-phase2.md` §13。
3. 正式登录路径：密码 / 邮箱验证码 / 手机号 / 第三方各一条成功路径；失败路径有可读原因；`next` 带 query 回跳正确。
4. 游客受限：发布作品、分享卡组/模板、购买/充值、跨设备提示「绑定后可用」；不出现点了必 401 的按钮。
5. 游客升级：游客 A 绑定新邮箱/手机 → 同一 `_id` 的用户变为正式（服务端侧）；大厅/历史/卡组仍在；本地数据不用搬家（同一 id）；若邮箱/手机已是正式账号 → 走合并/登录分支，给出明确选择（§D3）。
6. 退出登录回 `/start`；游客退出可选择保留/清除本机游客；清除后再次进入是新游客且旧数据不可见（有提示）。
7. 旧路径可用：`/login?next=`、`/oauth/callback`、深链 `/video/:id`、`/studio` 直接进、CreatePage「开始做完整作品」都仍工作。
8. `npm run build` 绿、CI 绿、locales 无 diff；`npm run guides` 绿。

### C3. 阶段 3：创意对对碰（新玩法）

**目标：** 在大厅加「创意对对碰」入口：先预选自己的卡组（大师决斗式），再 4/8 匹配；对局无金币/利息/商店/事件回合/风格选择，玩家从自己的卡组逐段选卡、生成视频、互评，按现有公式累计排名。**经典对局原样保留，不改一个字段。**

#### C3.1 文件清单（App 侧）

| 文件 | 改什么 |
|---|---|
| `src/studio/game/types.ts` | 新增 `GameMode = "classic" \| "duel"`；`GameState.mode`；`DuelState`（每人的牌库/弃牌堆/当前手牌 = 复用 `bag` 的约定见 §E3）；`GameCard` 不变 |
| `src/studio/game/rules.ts` | 新增 `createDuelGame`、`drawDuelHand`、`advanceDuelRound`、`settleDuelRound`（无 HP/无淘汰/6 段上限）；`settleRound` 增加 `mode==="duel"` 分支；`PLACE_PHASES` 复用；**经典路径一个字节不改** |
| `src/studio/game/duel.ts`（新，零依赖） | 卡组校验、`Card → GameCard` 适配、确定性洗牌/抽手牌、类型约束、AI 选卡计划、计分输入（不重写公式，调 `scoring.ts`） |
| `src/studio/game/store.ts` | `startGame` 增加 `opts.duel`；新增 `startDuelGame` / `chooseDuelMatch` 状态；`nextDuelRound`；`leaderboard` 复用；`restart` 带 deck |
| `src/studio/game/lobbyStore.ts` | `screen` 增加 `"classic" \| "duelDeck"`；`LobbyMode` 增加 `duel4/duel8` 或 `duel` + size；`chooseDuelMatch(size)`；`pickDeck`/`selectedDeck`；`closeLobby` 清理 |
| `src/studio/game/lobby.ts` | `LobbyMode`/`LobbyScreen` 类型；`seatIdsFor` 不变 |
| `src/studio/game/ui/LobbyModeSelect.tsx`（新） | 大厅首屏两张主卡（创意对对碰 / 经典对局）；B 案样式 |
| `src/studio/game/ui/Lobby.tsx` | 首屏挂 `LobbyModeSelect` + `LobbyPortals`；`screen==="classic"` 挂原 `MatchLobbyB`（props 不变，外加返回键容器）；`screen==="duelDeck"` 挂 `DuelDeckPreselect` |
| `src/studio/game/ui/DuelDeckPreselect.tsx`（新） | 大师决斗式预选：左卡组列表、右卡组卡片网格、类型统计/合法性、内嵌快速组卡、4/8 选择、确认匹配 |
| `src/studio/game/ui/DuelHandRail.tsx`（新） | 局内手牌/牌库/弃牌条（替代 `BagBar` 在 duel 下的位置）；点卡摆桌/装备走现有 `placeOnTable`/`equipItem` |
| `src/studio/game/ui/DuelPanel.tsx`（新） | 创作阶段面板：提示词 + 手牌 + 「出片」；复用 `GenSheet` 与 `CreatePanel` 的出片逻辑，不再有商店/事件/风格 |
| `src/studio/game/ui/GameHud.tsx` | 加 `duel` 变体：段号 / 累计分 / 牌库数；隐藏金币/血量 |
| `src/studio/game/ui/PhaseBar.tsx` | duel 文案：选卡 → 交片 → 展映/投票；无「开商店/发利息」 |
| `src/studio/game/ui/GameLayer.tsx` | duel 时不挂 `ShopPanel`/`EventPanel`/`StylePick`；`stage==="placing"` 挂 `DuelPanel`/`DuelHandRail`；screening/voting/leaderboard 复用 |
| `src/studio/game/ui/PlayerPanel.tsx` / `OpponentStrip.tsx` | duel 显示「卡组名 / 卡数 / 累计分」，不显示金币/血量 |
| `src/studio/game/matchFlow.ts` | 新增 `matchFlowAfterDuelStart`；`reconcileMatchFlow` 增加 `mode` 参数；duel 不进入 `stylePick`/`shop`/`event` |
| `src/studio/game/phases.ts` | 新增 duel 编排：开局直接 `create`、每段抽手牌、AI 交片/点赞/投票；**不调用** `beginRound`（否则发金币/开商店） |
| `src/studio/game/roundsStore.ts` / `ui/useOnlineRounds.ts` | duel 联机：服务端回合推进时抽手牌、跳过商店/事件/HP；结算只认 `phaseScores` |
| `src/studio/game/gen.ts` | `gameSegmentSpec` 增加卡面信息查找参数（`Card` 的 cover/summary/idLine/realPerson），真实卡参与出片；经典路径传 undefined 时逐字节不变 |
| `src/studio/game/ui/entryPayload.ts` | 交片请求加 `deck: { id, name, cardCount, hash }`（经典局不传） |
| `src/studio/strategies...`（无） | — |
| `src/api/game/rooms.ts` | `findMatch` / `createRoom` 支持 duel 模式与 deck 元数据；解析 `RemoteRoom.members[].deck` |
| `src/api/game/rounds.ts` | 交片输入加 deck 元数据；快照解析带成员 deck |
| `src/data/serverCaps.ts` | 新增 `gameDuel` 能力位（`/api/ark/health`） |
| `src/data/account.ts` | `myDecks()/myCards()` 已够用；新增「上次用的对对碰卡组」本机存储（按账号） |
| `src/components/workshop/CardTile.tsx` / `TarotCard` | 复用，不改（预选页直接引用） |
| `scripts/check-game-duel.mjs`（新） | 零依赖规则正反例：建局/抽牌/洗牌/类型/计分/6 段/无 HP；`package.json` 的 `build` 链挂上 |
| `package.json` | `build` 里加 `node scripts/check-game-duel.mjs`；可选 `game:duel` 脚本 |
| `docs/api-contract.md`（后续服务端 PR 同步） | 新端点/字段 |
| `docs/game-lobby.md` / `docs/game-scoring.md` | 新玩法的落地记录（后续阶段写） |

#### C3.2 关键决定（本文推荐，待主人确认的见 §H）

1. **经典对局原样**：`MatchLobbyB` 的 `cards`、`pick`、`primaryLabel`、票根、公开房、公开开关、AI 补位全部不动；只把它挂到 `screen==="classic"`，外层加「‹ 返回大厅」。
2. **新玩法从大厅主卡进入预选页**，预选页确认后选 4/8（或直接在预选页选 4/8），再进匹配；匹配中/加载页/房间页复用现有 C/B 两屏，只是标题与队列模式不同。
3. **新玩法不经过 `beginRound`**：开局 `round=1`、`phase="create"`；每段 `advanceDuelRound` 不 income、不 shop、不 event、不 style。
4. **6 段**：`MATCH_PHASES = 6`（`scoring.ts`），每段 10 秒，合计 60 秒；无事件回合、无 HP 淘汰；最终按累计段分排名。
5. **计分公式不改**：`100 + 20×roles + 6×items + 4×likes + 12×votes`；`roles/items` 只数**本段摆上桌/挂在角色上的卡**（`castCardsOf`），不数牌库/手牌。
6. **经典/新玩法隔离**：`GameState.mode` + `lobbyStore` 的 `mode`；所有 `if (duel)` 分支只在一处（`rules` 与 `matchFlow`），不在 UI 里各判一遍。

#### C3.3 依赖

- **服务端：** 新队列模式（`duel4`/`duel8`）、房间成员 deck 元数据、无 HP 的 6 段结算 / `GAME_OVER` 上限（§E6）。没有服务端时，阶段 3 可先落**本机 AI 版**（能力位 `gameDuel` 为假时只显示「AI 对战」/「联机暂不可用」），但产品目标是对人竞争，服务端是正式依赖。
- **阶段 1：** 大厅首屏与 `Lobby.tsx` 的改动可能冲突；`LobbyModeSelect` / `LobbyPortals` 都挂在 `screen==="home"`，建议阶段 1 先 merge，阶段 3 在其上加两张主卡；或者阶段 3 一次重写首屏（`LobbyModeSelect` 内含三扇门的 slot），避免两次改同一块。**写作用域要串行。**
- **阶段 2：** 游客账号先落，阶段 3 的联机匹配才有「游客也能玩」；但阶段 3 不依赖阶段 2 的代码（只是产品上依赖游客能力）。

#### C3.4 风险

1. **规则分叉回归经典**：`rules.ts` 2001 行 + `check-game-rules` 大量正反例；duel 分支必须默认 `mode:"classic"`，所有新判据先判 `mode==="duel"`，经典路径保持字节级；新增 `check-game-duel` 并跑旧检查。
2. **HP/淘汰/结束条件**：若不改服务端，`settleRound` 仍扣血、`GAME_OVER` 可能提前；本机 duel 必须走 `settleDuelRound`，联机必须服务端分支（§E6）。不能只在 UI 隐藏血量。
3. **真实卡 vs 游戏卡**：`Card` 有封面/简介/出片句/真人声明；`GameCard` 没有。真实卡会新增参考图输入，改变报价/失败模式（真人卡审核、参考图预算）。`gen.ts` 的报价、券、`nodeCost` 必须同一份；不能让「屏幕上说 1 张券」实际多扣 token。
4. **玩家卡组合法性**：账号卡组可能有 0 张、上百张、背景/风格卡、重复卡；必须有唯一校验函数与可读原因，匹配前拦，不许进局后才报错。
5. **匹配池分裂**：经典 4/8 与 duel 4/8 各自排队，低峰期更难匹配；建议 duel 缺省优先，或服务端允许「经典/新玩法同池但进房后选规则」——后者是产品决策，别偷偷做。
6. **服务端回合限制**：没有 `maxRounds` 的 duel 会无限打；必须服务端加 6 段上限/无 HP 结算，否则联机局永远不结束。

**回滚：** 能力位 `gameDuel=false` + 大厅隐藏「创意对对碰」主卡；经典对局完全不受影响；服务端把 `duel4/duel8` 从 `QUEUE_MODES` 移除即可停新匹配。数据无迁移（卡组仍是账号卡组）。

**预计人日：** App 18–24 人日（规则/duel 引擎 4–5、预选页 3–4、局内 UI 4–5、联机/服务端对接 3–4、计分/排行榜 1、检查脚本/回归 2、真机 2–3）；服务端 7–10 人日（模式/匹配、房间 deck、无 HP 6 段结算、历史/快照、契约测试）。**可 AI-only 先上（能力位关闭联机）**，但正式上线需服务端。

**验收标准（阶段 3 完成定义）：**

1. 大厅首屏两张主卡；经典对局点进去 = 原 `MatchLobbyB`，三张模式卡/票根/公开房/公开开关/券/token/回放全部正常；截图与阶段 1 前一致（允许新增返回键）。
2. 创意对对碰：点进去 → 预选页；空卡组 / 不合法卡组给出具体原因与「去组卡」；合法卡组可保存选择并开始 4/8。
3. 对局：无金币/利息/商店/事件回合/风格选择；6 段，每段从手牌选卡 → 出片 → 展映 → 点赞/投票 → 排行榜；第 6 段后结束并给累计排名。
4. 计分：同一次对局的手算结果与 `scoring.segmentScoreOf` / `phaseScores` 逐段相等（写验收表：roles/items/likes/votes/段分/累计）。
5. 经典规则检查全绿；`check-game-duel` 新正反例绿；`npm run build` / CI 绿。
6. 联机（能力位为真）：duel 队列撮合、房间成员带卡组名/卡数、6 段结算、断线重连、`phaseScores` 完整；游客也能进（阶段 2 能力）。
7. 真机横屏 800×363 / 640×320：预选页、手牌条、HUD、排行榜不遮挡、可点；性能不掉帧（与经典对局同档）。

---

## D. 游客账号设计（阶段 2 的核心）

### D1. 两种游客，必须分清

| 形态 | 何时 | 身份 | 能力 | 升级 |
|---|---|---|---|---|
| **在线游客（推荐主路径）** | 首次进入，能连服务端且 `guestEnabled` | 服务端匿名 `User._id`；本机只存 `guestKey` + token | 大厅/对局（AI + 联机）、浏览、本机卡组、免费额度/游戏券 | 绑定手机/邮箱 → **同一 `_id`** 变正式；数据不用搬 |
| **本机游客（离线兜底）** | 没网 / 老服务端没有游客接口 | 本机 `data/account` 的本地 user（`id` 本地生成） | 大厅（AI 补位）、首页/工坊/我的、本机草稿/卡组 | 升级到服务端账号 = **换 id**，必须迁移本机数据（§D3.3）；v1 建议限制「离线游客不支持云同步」 |

> **原方案产品口径（已被现行限制取代）**：原案拟让游客进入大厅和对局；当前产品设置为仅浏览视频，不能进入 `/studio` 或使用对局、AI、额度与游戏券。现行能力矩阵见 D2。

### D2. 游客能力矩阵（现行事实，2026-12-18）

| 功能 | 游客 | 正式账号 | 实现 |
|---|---|---|---|
| 启动 / 登录窗口 | ✅ | ✅ | `StartPage` |
| 视频流浏览 | ✅ | ✅ | 线上 `guests.browse=true` |
| 大厅 / 对局 / 观战 | ❌ | ✅ | `guests.play=false`；`GuestLobbyGate` 与 server `guestPlayGate` 拦截 |
| AI 生成 / token 额度 / 游戏券 | ❌ | ✅ | `aiGenerate=false`、`aiCredits=0`、`tickets=0` |
| 写入（发布、社交、卡组等） | ❌ | ✅ | `guests.write=false`，需正式账号 |
| 游客升级绑定 | ✅ | — | 邮箱 / 手机 OTP；成功后沿用同一账号 id |

**免费额度与券（原方案，现行游客无额度）**：原案计划游客与正式免费账号共用余额与月券；线上现行 capabilities 明确 `aiCredits=0`、`tickets=0`、`aiGenerate=false`。不要据此推断游客可出片。

### D3. 生命周期

#### D3.1 创建（在线游客）

```
设备第一次进入
  └─ data/guest.ensureGuestKey()
        localStorage["ideahub-app.guest.key.v1"] = base64url(32B 随机)
  └─ POST /api/auth/guest { guestKey, deviceName?, platform?, appVersion? }
        ├─ 200 { token, user }  → api/auth.setToken → data/account.finishRemoteSignIn(user)
        └─ 503 GUEST_ACCOUNTS_OFF / 404（老服务端）→ 本机游客兜底
  幂等：同一 guestKey 再调返回同一个 user + 新 token；游客账号过期时间与 JWT 有效期分开管理。
```

- `guestKey` **只存本机**、不上传明文（服务端存 `sha256(guestKey + pepper)`）；换机/清数据 = 新游客，旧数据不可找回（明确告知）。
- 服务端 `User` 建议用**合成 username/email**，避免改现有 `required: true` 与唯一索引：
  - `username = "guest_" + base32(hash).slice(0, 10)`（唯一冲突重试）；
  - `email = "guest+" + hash + "@guest.ideahub.local"`；`emailVerified: false`，不可用于登录；
  - `displayName = "游客" + 4 位数字`；`avatarUrl` 用现有 Q 版头像之一。
- `guest: true`、`guestKeyHash`（unique sparse）、`guestExpiresAt`（建议 90 天，登录/对局时续期）、`guestCreatedAt`、`guestLastSeenAt`、`guestUpgradedAt`。
- JWT 沿用 `signToken`（默认 `3650d`）；`tokenVersion` 用于撤销旧 token。游客账号自身的过期时间由服务端另行管理。
- **限流：** 按 IP + `guestKeyHash`；例如 10 次/小时/IP、30 次/天/IP；`guestEnabled` 能力位控制。

#### D3.2 续期 / 失效

- token 过期或被撤销：App 按当前认证流程重新建立会话；不能把原方案的「7d 自动续」当成现行时限。服务端 JWT 默认 `3650d`，游客账号过期另由 `guestExpiresAt` 判定。
- 服务端 `guestExpiresAt` 到期：`POST /api/auth/guest` 不返回旧账号，新建（新 id）；App 明确提示「游客数据已过期，已为你创建新游客」；不要静默清空屏幕。
- 服务端清理：过期 + 长期不活跃的游客，走现有人工/定时 `purgeUserCascade`（`server/src/services`，注销账号同一条级联），先清房间/卡组/卡/通知；**不要用 Mongo TTL 直接删 User**（会留下无主卡片/卡组）。

#### D3.3 升级为正式账号（游客 → 正式）

**情况 A：在线游客（同一 `_id`，推荐）**

```
「我的」→「绑定账号，保存进度」
  → 选择手机号 / 邮箱
  → POST /api/auth/guest/upgrade/start { mode, phone|email, username?, password? }
       → 发 OTP；服务端校验该手机/邮箱是否已被占用
  → POST /api/auth/guest/upgrade/verify { challengeId, code, displayName? }
       ├─ 未被占用：把当前 User 改成正式（guest=false、username/email/phone/passwordHash/emailVerified、
       │             tokenVersion++），返回新 token + user（**同一个 _id**）
       └─ 已被正式账号占用：返回 ACCOUNT_TAKEN + 一个「登录并合并」挑战
  → App: setToken(newToken) → finishRemoteSignIn(same user) → 本地数据 ownerId 不变 → 完成
```

- **服务端数据不迁移**：`_id` 不变，卡组/卡/游戏历史/通知/钱包/订单都还在原用户名下；只是身份字段变了。
- **本地数据不迁移**：`data/account` 的 `db.cards/decks` 已按服务端 `_id` 存；`adoptUser` 后 id 相同。
- `tokenVersion++` 让旧游客 token 失效；App 立刻换新 token。
- 若游客期间有 `guest` 专属数据（例如本机草稿、本机搜索历史按 guest id 存）：id 未变，仍可读；`localHistoryOwner` 的 `"guest"` 桶只用于未登录本机局，游客登录后应改为 `userId`（阶段 2 要处理这个桶的归属，避免「游客打的本机局，绑定后看不到了」）。

**情况 B：邮箱/手机已被正式账号占用（合并）**

这是真实用户最可能踩的：先游客玩，后来想起自己有老账号。两种产品选择：

1. **登录老账号 + 合并游客数据**（推荐，但工作量大）：
   - OTP 验证老账号 → 服务端把 guest 的 `BranchCard`/`BranchDeck` 的 `ownerId` 改为老账号（同名冲突按「保留两份、加后缀」或「跳过重复卡」策略），游戏历史/通知按需迁移或保留在 guest 下只读；
   - 游客钱包/免费额度**不合并**（避免重复领免费额度）；只合资产；
   - App 本机 `db.cards/decks` 的 `ownerId` 从 guest id 改老账号 id（`migrateLocalOwner(from,to)`）；本地草稿/剪辑稿/收藏/搜索历史逐项迁移；
   - 结果要给**一份迁移报告**（成功 N 张卡 / M 个卡组 / 跳过重复 X），失败不阻塞登录，但必须能重试。
2. **以新身份绑定，放弃老账号的游客数据**（v1 简化）：
   - 如果邮箱/手机被占用，提示「这个手机号/邮箱已有一个账号，登录那个账号；游客数据会保留在这台设备上，但不会自动合并」，提供「登录老账号」/「继续用游客」两条路；
   - 本机游客数据留在 IndexedDB，换回游客仍可见；**明说不会自动合并**，不做假承诺。

**情况 C：本机离线游客 → 服务端正式账号（换 id）**

- 必须先 `POST /api/auth/guest` 建一个在线游客（拿到服务端 id），再把本机数据迁到该 id；或者直接登录正式账号后迁移。
- 迁移清单（顺序敏感）：
  1. 卡片：本机 `Card` → `POST /api/branch/cards`（逐张，失败记录）；
  2. 卡组：`createDeck` + `updateDeck`（卡 id 映射旧→新）；
  3. 草稿：`data/drafts` 的 owner 字段重写；
  4. 剪辑稿 / 剪辑工程（`data/cutSession`）；
  5. 本机对局历史（`localHistory`）owner 键；
  6. 收藏 / 点赞 / 搜索历史 / 协议记录；
  7. 作品（本机游客不能发布，通常为空）。
- 每一步失败不能回滚已成功的步骤；给「迁移报告 + 重试」；迁移完成前不要 `loadRemoteAssets` 覆盖本机库（顺序：先读本机快照 → 建服务端资产 → 再 `adoptUser` 拉服务端）。

> **建议：阶段 2 先做情况 A（在线游客同 id 升级）+ 情况 B 的「登录老账号」入口（不做自动合并），情况 C 标为 2b。** 这样能把「游客 → 正式」的主路径做扎实，又不把本机数据迁移这个大坑塞进首个版本。

#### D3.4 游客退出 / 删除

- 「保留游客身份退出」：清 token、保留 `guestKey` 与本地数据；下次点游客自动回到同一账号（token 重新换）。
- 「清除游客数据」：清 token + `guestKey` + 本机账号库/卡组/草稿；二次确认，说明不可恢复。
- 服务端不主动删除；过期清理走后台任务；用户可在「设置」申请删除游客账号（若产品要求）。

### D4. 服务端要加什么（游客）

> 只列清单，本轮不改 server。所有端点都要进 `docs/api-contract.md` 与测试。

**User schema（`server/src/models/User.js`）**

- `guest: { type: Boolean, default: false, index: true }`
- `guestKeyHash: { type: String, unique: true, sparse: true }`（`sha256(guestKey + GUEST_KEY_PEPPER)`）
- `guestExpiresAt: { type: Date, default: null, index: true }`
- `guestCreatedAt / guestLastSeenAt / guestUpgradedAt`
- 保留 `username/email` 为 required，用**合成值**（避免改现有唯一索引与大量代码）；`emailVerified:false`。
- `serializeAuthUser` 增加 `guest: boolean`、`guestExpiresAt`（ISO）；`/api/auth/me` 同样带。

**端点**

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/auth/guest` | body `{ guestKey, deviceName?, platform? }`；幂等；返回 `{ ok, token, user }`；503 `GUEST_ACCOUNTS_OFF`；限流 |
| GET | `/api/auth/capabilities` | 增加 `guestEnabled`（以及 `guestUpgrade: ["email","phone"]`） |
| POST | `/api/auth/guest/upgrade/start` | body `{ mode:"email"\|"phone", email/phone, username?, password?, displayName? }`；校验占用；发 OTP；返回 `{ challengeId, cooldown }` |
| POST | `/api/auth/guest/upgrade/verify` | body `{ challengeId, code, displayName? }`；未被占用 → 同一 `_id` 升级并返回新 token；已被占用 → 409 `ACCOUNT_TAKEN` + 合并挑战（或只回「去登录」） |
| POST | `/api/auth/guest/merge/{start,verify}`（2b） | 登录老账号 + 合并 guest 资产（卡/卡组/历史） |
| — | 支付 / 发布 / 分享 / 社交写端点 | 加 `requireFullAccount`（guest → 403 `GUEST_NOT_ALLOWED`，带可读原因与 `bind` 提示） |

**服务层 / 运维**

- `guestKeyHash` 的 pepper 放 env（`GUEST_KEY_PEPPER`，缺失时生产自检拒绝启动）。
- 游客清理：定时任务扫 `guest:true && guestLastSeenAt < now-90d`，用 `purgeUserCascade` 级联删卡组/卡/通知/房间；不要 Mongo TTL 直接删 `User`。
- 限流：`POST /api/auth/guest` 按 IP + guestKeyHash；升级/合并同样限流；OTP 复用现有 `OtpToken` + 冷却（60s）+ 每日上限。
- 封禁/注销：游客也可被封禁/注销；`signToken` 现有 `deactivatedAt`/`banned` 守卫照旧。
- 迁移安全：升级时 `tokenVersion++`；旧 token 立即失效；返回的新 token 写回 App。

### D5. 失败与降级（必须说清楚，不许静默）

| 情况 | 表现 | 处理 |
|---|---|---|
| 服务端没有 `guestEnabled` | 启动页不摆游客按钮（或摆但标注「本机游客」） | 能力位为假即隐藏/降级；老服务端不报错 |
| `POST /api/auth/guest` 503/404 | 游客按钮 → 本机游客（AI 对局） | 大厅顶栏写「本机游客 · 联机不可用」；不假装在线 |
| 网络超时 | 「重试 / 先本机体验」 | 不自动降级成正式账号；不丢 `guestKey` |
| token 过期 | 自动用 `guestKey` 重换；失败 → 登录窗口 | 不把游客踢回首页 |
| 游客账号过期 | 创建新游客 + 明说旧数据不可找回 | 不静默覆盖 |
| 绑定时手机/邮箱被占用 | 409 `ACCOUNT_TAKEN` + 「登录老账号」/「继续游客」 | 不做假合并；不自动清数据 |
| 游客点发布/购买 | 统一 `GuestGate` 提示 + 绑定 CTA | 不出现点了必 403 的按钮 |

---

## E. 创意对对碰（新玩法）设计

### E1. 入口、匹配与房间

**大厅 IA：** 两张主卡（§B2）。「创意对对碰」→ `screen:"duelDeck"` 预选页 → 确认卡组 + 选 4/8 → `screen:"matching"`（复用 `SearchingC`）→ 服务端队列或 AI 补位 → 开局加载（复用 `DealingB`）→ 对局。

**匹配模式：** 建议服务端新增 `duel4` / `duel8`（`config/gameRoom.MODES`、`QUEUE_MODES`、`MATCH_SEATS`），与经典 `match4`/`match8` 分开排队。理由：
- 经典对局「一个字段都不改」的前提是它仍走原来的 mode；新玩法不能复用 `match4`，否则旧客户端会进错规则；
- 两个池子的低峰匹配问题见 §H 问题 5；如果产品要求同池，需要服务端在匹配成功后再协商规则（更复杂，不推荐 v1）。

**房间/加载/匹配中：** 复用 `SearchingC` / `DealingB` / `RoomScreen`；标题/模式名按 `duel` 换文案；`startOnlineFromLobby` / `startFromLobby` 扩展 `duel` 选项（唯一开局收口不变）。

**自定义房间：** 阶段 3 先不动（经典自定义房间保留）。「对对碰自定义房」可作为后续（`duelCustom`），不在首个版本。

### E2. 卡组预选（「大师决斗」式）

**数据来源：** `data/account.myDecks()` + `myCards()`；卡组本身是服务端真相（`/api/branch/decks`），卡面/简介/出片句在 `Card`。

**页面结构（横屏，B 案视觉）：**

```
┌──────────────────────────────────────────────────────────────────────┐
│ ‹ 返回大厅     创意对对碰 · 选卡组                     [4 人] [8 人]    │
├──────────────┬───────────────────────────────────────────────────────┤
│ 我的卡组       │  选中卡组的卡片网格（按 人物 / 场景 / 道具 分组）        │
│ ┌──────────┐ │  ┌────┐ ┌────┐ ┌────┐ ┌────┐ ...                     │
│ │ 卡组 A 45│ │  │人物│ │人物│ │场景│ │道具│                         │
│ │ 合法 ✓   │ │  └────┘ └────┘ └────┘ └────┘                         │
│ ├──────────┤ │  统计：人物 20 · 场景 10 · 道具 15 · 合计 45             │
│ │ 卡组 B 30│ │  校验：至少 3 人物 / 1 场景 / 共 40~50 张；背景与风格卡 │
│ │ 缺人物 ✗ │ │        不参与（灰掉并说明）                            │
│ └──────────┘ │  [＋ 添加卡] [编辑卡组]                                │
│ [＋ 新建卡组] │                                                       │
├──────────────┴───────────────────────────────────────────────────────┤
│ 当前卡组：卡组 A · 45 张 · 人物 20 / 场景 10 / 道具 15 [确认卡组，开始匹配] │
└──────────────────────────────────────────────────────────────────────┘
```

- 左侧卡组列表：封面拼贴（`deckCoverOf`）+ 名称 + 卡数 + 合法/不合法原因；缺省选「上次用过的合法卡组」，没有则选第一套合法，仍没有则提示新建。
- 右侧卡片网格：只显示人物/场景/道具；背景/风格卡灰掉并给一句「不参与对对碰」；重复卡去重；卡面复用 `CardTile` / `TarotCard`。
- **内嵌快速组卡**：不跳出大厅即可新建/编辑（`createDeck`/`updateDeck`/`myCards` 选卡）；避免「去 `/workshop/mine` 再回来大厅被关」的断头路。若工期不够，v1 先做「跳去我的仓库编辑，返回后重新进入大厅」并明说；但这会伤体验，建议排进阶段 3。
- 底部：卡组摘要 + 4/8 切换 + 主 CTA「确认卡组，开始匹配」；CTA 在卡组不合法时灰掉并给原因（不弹死路）。
- **校验（唯一函数 `duel.validateDeck`）：**
  - 40–50 张；人物 ≥ 3；场景 ≥ 1；道具不限；
  - 卡 id 不重复；只允许 `character/scene/prop`；`background/style` 明确拒绝并解释；
  - 卡必须属于当前账号且未被删（`myCards` 里存在）。
- **存储：**
  - 服务端：不新增卡组表；沿用 `BranchDeck`；匹配请求只带 `deckId + name + cardCount + hash`（§E6）。
  - 本机：`localStorage["ideahub-app.duel.deck.<userId>"] = deckId`（上次选择）；卡组内容仍以 `myDecks` 为准；进入匹配时**快照完整 `Card[]`** 到对局 store，匹配期间改卡组/删卡不影响这一局。
  - 游客：卡组存本机（`myDecks` 的离线分支）或匿名账号；同样只带元数据到服务端。

### E3. 局内：逐段选卡与出片

**核心复用：** 现有桌面 5 卡位、`placeOnTable`/`equipItem`/`returnToBag`、`castCardsOf`、`CreatePanel`、`GenSheet`、`entryPayload`、`settle`/`voting`/`leaderboard`。新玩法**不是另一套对局引擎**，而是 `rules` 的 `mode==="duel"` 分支 + 新的「牌库/手牌」来源。

**推荐规则（v1）：**

1. 开局：每名玩家把自己的卡组洗牌（确定性 seed：`roomCode + playerId + duelSeed`），抽 **5 张手牌**；桌面清空；`phase="create"`、`round=1`。
2. 每段：手牌 5 张可选；玩家把人物/场景拖上桌（最多 4 人物 + 1 场景），道具拖到人物身上（每角色最多 3 张，沿用 `itemLimitOf`）；可以空位/少放。
3. 写提示词 → `GenSheet` 出片（先首帧、再视频；券/ token 规则不变）→ 交片。
4. 本段结束（进入下一段）：桌面/装备/未用手牌全部进弃牌堆；从牌库重新抽 5 张（牌库不足时把弃牌堆洗回牌库）；`round += 1`；`phase="create"`。
5. 6 段结束：按累计段分排名；无 HP、无淘汰、无金币/利息/商店/事件/风格。
6. 牌库/手牌**不参与计分**；只有本段摆上桌/装备的卡计入 `roles/items`（`castCardsOf`）。这保证公式与经典完全一致。

**确定性：** 抽牌只依赖 `(牌库卡 id 排序, roomCode, playerId, round/cycle)`，不依赖 `Math.random`；App 重启 / 联机断线重连能复现同一手牌。纯函数放 `duel.ts`，`check-game-duel.mjs` 直接 import 跑。

**简化备选（若工期不够）：** 不做抽牌，全部卡组卡每段可见、每段桌面清空重摆；卡组只是「你带哪些卡」的池子。好处是代码少一半；坏处是「预选卡组」的战略意义弱，6 段容易每段摆同一套最强卡。**本文推荐抽牌版**，因为它才是「用自己的卡组」而不是「用自己卡池」。

**AI：** 新增 `bots.aiDuelPlan`（读手牌 + 桌位，按 quality/类型选卡）；AI 也受同一牌库/手牌/6 段约束，不许直接拿 `CARD_LIBRARY` 作弊。单机局 AI 补位用生成卡组（固定模板或随机 8–12 张）。

### E4. 计分与排行榜（沿用现有公式）

- 公式：`段分 = 100 + 20×人物卡 + 6×道具卡 + 4×点赞 + 12×投票`（`scoring.segmentScoreOf`，第 92 行）。
- `roles/items` 来源：本段 `castCardsOf(player)`（桌面 + 装备），不是牌库/手牌。
- 点赞/投票：沿用 `LIKE_PHASES`/`VOTE_PHASES`、`likeRejectionOf`/`voteRejectionOf`（不能赞自己/投自己、一人一票、一条一次）。
- 累计：`scoring.matchLeaderboardOf(phaseScores, playerIds)`（第 193 行），6 段相加；同分同名次，显示顺序按总分→票→赞→id 的 tie-break。
- **不新增「卡组契合度」**；卡组名/卡数只作为展示元数据，不进分数。
- 服务端 `phaseScores` 已经按同一公式算（`server/src/services/gameRound.service.js` 的 `phaseScoresOf`），**新玩法不需要改计分服务**；只需保证 `entries.roles/items` 上报正确（`entryPayload` 已做）。
- 排行榜窗口 `LeaderboardWindow` 直接复用；只需把「血量/金币」相关文案换成「累计段分」，且 `GameHud` duel 变体不出血量/金币。

### E5. 与经典模式的隔离

| 维度 | 经典对局（原样） | 创意对对碰（新） |
|---|---|---|
| 入口 | 大厅「经典对局」→ 原 `MatchLobbyB` | 大厅「创意对对碰」→ 预选页 |
| 队列 mode | `match4` / `match8` / `custom` | `duel4` / `duel8` |
| 卡来源 | 商店买 + 开局空背包 | 自己卡组；抽手牌 |
| 经济 | 金币/利息/商店/事件/风格 | 无 |
| HP/淘汰 | 有 | 无（6 段累计分） |
| 计分 | 同一公式 | 同一公式 |
| 服务端回合 | 现有 `create/screening/voting/settled` + 事件/扣血 | 同一套回合引擎；结算分支无 HP、6 段上限 |
| 代码 | `mode:"classic"` 默认路径 | `mode:"duel"` 分支，集中判 |

**实现纪律：**
- `GameState.mode` 缺省 `"classic"`（老状态/草稿/联机快照没有这一位时按经典）；所有新分支先判 `mode==="duel"`。
- `lobbyStore` 的 `mode`/`screen` 分开：经典 `pick` 仍 `match4/match8/room`；duel 用 `duelSize`/`selectedDeck`。
- `MatchLobbyB`、`RoomScreen`、`PublicRooms`、`startFromLobby`/`startOnlineFromLobby` 的经典路径不改；duel 只加参数/新函数。
- 检查脚本：`check-game-rules` 必须仍绿；新增 `check-game-duel` 覆盖 duel；`check-game-lobby` 覆盖新入口/预选页存在性（可选）。

### E6. 服务端契约设计（新玩法，只列清单）

#### E6.1 队列 / 房间

```
POST /api/game/queue
body: {
  mode: "duel4" | "duel8",
  deck: { id: string, name: string, cardCount: number, hash: string }
}
→ 现有 MatchTicket 形状 + `deck` 回显
```

```
POST /api/game/rooms
body: {
  mode: "duel4" | "duel8" | "custom"（custom 仍经典）,
  seats?: number,
  visibility?: "private" | "public",
  deck?: { id, name, cardCount, hash }   // 房主自己的
}
→ { room: { ..., members: [{ userId, displayName, ready, hp, deck }] } }
```

```
POST /api/game/rooms/join { code, deck? }
POST /api/game/rooms/:code/ready { ready, deck? }   // 非房主进房时带上自己的卡组
GET  /api/game/rooms/:code → members[].deck
```

- `GameQueue` / `GameRoom.member` 新字段：
  ```
  deck: {
    id: string,          // 客户端卡组 id（BranchDeck._id 或本地 id）
    name: string,        // 展示名
    cardCount: number,   // 40~50（现行实现；原方案为 8~16）
    hash: string,        // sha256(排序后的 cardIds) 前 16 位，客户端算
    cardNames?: string[] // 可选：最多 20，给对手/观战展示；不要传图/简介
  }
  ```
- 服务端**不存完整卡面**（与现有 `entries.cardNames` 同一原则：卡是本地事实，服务端没有卡目录）。`hash` 只用于「同一局内卡组没被换」的校验/展示；**不是安全边界**（客户端可伪造，和现有 roles/items 一样）。
- 校验：现行 `cardCount` 为 40–50、人物 ≥3、场景 ≥1（见 `server/src/config/gameDuel.js` 与 `duel-mode.md`）；本段 8–16 张及场景上限 4 是原方案参数，已被现行实现取代。

#### E6.2 回合 / 结算

- 现有回合端点全部复用：`rounds/start`、`entries`、`phase`、`like`、`vote`、`settle`、`next`。
- `rounds/entries` body 增加可选：
  ```
  deck: { id, name, cardCount, hash }   // 这一期用的仍是同一套卡组；服务端存快照
  ```
  `roles/items` 必须继续上报（本段实际用到的卡数），服务端 `phaseScores` 才算得出同一公式。
- **无 HP / 无淘汰 / 6 段上限**（服务端必须做，否则联机局不结束）：
  - `GameRoom` 增加 `rules: "classic" | "duel"`（或从 `mode` 推导；推荐显式字段，避免以后加模式再判）；
  - `config/gameRound.js` 增加 `DUEL_ROUNDS = 6`；
  - `settle`：`rules==="duel"` 时**不扣血、不淘汰、不更新连胜/连败**，只记 `phaseScores`，`ranking` 仍返回（给段分名次/界面）；
  - `next`：`rules==="duel"` 且 `round >= 6` → `409 GAME_OVER` + `winners` = 累计段分前 N（或全员并列按分）；`room.status="over"`；
  - `settlement.winners` 对 duel 用累计分，不用 HP；`phaseScores` 全量下发（现有）。
- **不新增计分端点**：`phaseScores` 已是 App 需要的全部输入。
- **历史/回放**：`GET /rooms/:code/rounds/history` 的 entries 增加 `deck` 元数据；`gameHistory` 的 summary 可带每人的 deck 名；可选。

#### E6.3 能力位 / 灰度

- `GET /api/ark/health` 增加 `gameDuel: boolean`（服务端 `GAME_DUEL=off` 可关；老服务端没有这一位 → App 隐藏「创意对对碰」主卡）。
- `GET /api/auth/capabilities` 增加 `guestEnabled`（阶段 2）。
- App 侧：`data/serverCaps` 读 `gameDuel`；`LobbyModeSelect` 只在为真时摆「创意对对碰」（或摆但标注「本服务器暂未开放」——不要摆一个点了必失败的键）。

#### E6.4 服务端字段/接口清单（汇总）

| 类别 | 新增/修改 |
|---|---|
| 配置 | `config/gameRoom.MODES/QUEUE_MODES/MATCH_SEATS` 加 `duel4/duel8`；`config/gameRound.DUEL_ROUNDS=6` |
| 模型 | `GameRoom.rules`（或由 mode 推导）；`GameRoom.members[].deck`；`GameQueue.deck`；`roundEntrySchema.deck`（可选） |
| 队列 | `POST /api/game/queue` body 加 `mode` 枚举 + `deck` |
| 房间 | `POST /rooms`、`/rooms/join`、`/rooms/:code/ready` 接受 `deck`；快照返回 `members[].deck` |
| 回合 | `settle` duel 分支无 HP；`next` 6 段结束；`settlement` 的 winners 用累计分 |
| 历史 | `history` entries 带 deck 元数据（可选） |
| 能力位 | `/api/ark/health.gameDuel`；`/api/auth/capabilities.guestEnabled`（阶段 2） |
| 契约 | `docs/api-contract.md` 新增「创意对对碰：队列/房间/结算」与「游客账号」两节；`server` 仓同步 |
| 测试 | `server/tests/gameRoom.spec.js`（duel 匹配/卡组校验）、`gameRound.spec.js`（无 HP/6 段/累计分）、`authGuest.spec.js` |

---

## F. 阶段 1 的按钮与图标资产清单（主人点名）

### F1. 布局与尺寸（大厅 B 案，横屏）

**位置：屏幕底部中间**，在左列（模式卡 + 主键）与右列（票根）之间，`pointer-events-auto`；不盖满、不压 3D 月亮的上半部分。

| 元素 | 800×363（参考真机） | 640×320 | 568×320 |
|---|---|---|---|
| 三扇门整行（居中） | 240×112 | 208×100 | 186×88 |
| 视频流主卡 | 96×112 | 84×100 | 74×88 |
| 创意工坊次卡 | 64×72（贴底对齐） | 56×64 | 50×58 |
| 我的次卡 | 64×72 | 56×64 | 50×58 |
| 卡间距 | 8 | 6 | 6 |
| 距底 | 12（安全区以上） | 10 | 10 |
| 标签字号 | 11px / 8px（eyebrow） | 10px | 9px |
| 热区 | ≥ 44×44（均满足） | ≥ 44×44 | ≥ 44×44 |

- 计算依据：800 宽时左列 `12+min(272,32vw=256)=268`，右列从 `800-12-min(236,30vw=240)=552` 起，中间可用约 **284px**；240 的整行 + 两侧各 14px 余量（268）仍在可用区内。640 时左列到 `12+min(272,204.8)=216.8`、右列从 `640-12-192=436` 起，中间约 **219px**，208 可放；568 时中间约 **192px**，186 可放。
- 如果实测与左列/票根相交（例如字体放大 / 安全区变大），**先缩次卡，再缩视频卡，最后才允许把三扇门改成右侧竖排**；不许盖住票根或主键。
- DOM 建议：

```tsx
<div data-lobby-portals className="pointer-events-none absolute inset-x-0 bottom-3 z-[3] flex justify-center">
  <div className="pointer-events-auto flex items-end gap-2" style={{ ... }}>
    <PortalCard kind="feed" ... />
    <PortalCard kind="workshop" ... />
    <PortalCard kind="mine" ... />
  </div>
</div>
```

- 每张卡：`button` + `aria-label`（「看视频」「创意工坊」「我的」）+ `data-portal="feed|workshop|mine"`；点按 `navigate("/")` / `("/workshop")` / `("/me")`，并 `markLobbyReturn()`。
- 动效性能：CSS `steps()` 逐帧（与 `CreatePerch` 同一做法），只在 `screen==="home"` 与 `lobbyStore.open` 时挂；`prefers-reduced-motion` 停首帧；`preloadSheets()` 在 `Lobby` 首屏空闲时解码；不引入 rAF 循环。
- 竖屏：大厅不挂，三扇门不出现（与现有大厅一致）。

### F2. 三个图标分别用什么

#### ① 视频流（主卡，最大的那张）

**需求：** 动态 Q 版看板娘站在与她等高的手机后面。

**推荐实现（阶段 1，无需新 AI 图）：**

- **底：DOM/CSS 手机**（保证边框笔直、不抖、不糊，能随尺寸精确缩放）：
  - 外壳 `rounded-[10px] border border-[#d8b26a]/70 bg-[#0a0806] shadow`；内屏 `aspect-[9/16] rounded-[6px] overflow-hidden`；
  - 屏幕内容：优先 `videos` store 第一条作品的封面（`<img>`，`object-cover`）；拿不到时用 CSS 渐变 + 小 `▶` 图标，**不加载视频流**（启动/大厅不为此抢带宽）；
  - 手机高度 = 主卡内容高度的 ~92%，宽度按 9:16；在主卡中偏右，角色从后面左侧探出。
- **角色：现有 `public/createbtn/idle.webp`**（16 帧、200×209、无限循环；`CreatePerch` 已在用）。取她「站在手机后面」的构图：角色 `z-0`、手机 `z-10`；角色底部与手机底部对齐，角色上半身从手机左后方露出；角色显示高度 ≈ 手机高度 × 0.9（视觉上「等高」）。
- 动画：16 帧 `background-position` 步进，一轮 `1.8s`（`CreatePerch.IDLE_MS` 同一节奏）；`prefers-reduced-motion` 用第 0 帧。
- **优点：** 0 新素材、手机永远清晰、尺寸可调、帧率稳；**缺点：** 不是一张「画好的整体图」，但用户读到的仍是「Q 版看板娘站在等高手机后面」。

**可选（若主人要一张整体美术图）：**

- 新脚本 `design/gen-portal-sprites.mjs`（从 `design/gen-createbtn-sprites.mjs` 派生）；
- 输出 `public/portal/feed.webp`：16 帧、单格 200×?；构图硬要求：手机边框与屏幕内容**全程静止且笔直**、角色始终居中、纯绿背景 `#00FF00`、镜头完全静止、只有角色呼吸/眨眼；
- 生成后逐帧检查手机边缘是否弯折/抖动；不合格就退回 CSS 组合版。**成本 1.5–2 人日 + AI 生成费用**，不阻塞阶段 1。

#### ② 创意工坊（次卡）

- **复用 `public/createbtn/peek.webp`**（16 帧、200×205、上半身前倾张望）——与「逛市场 / 找东西」语义贴，且是**无限循环**设计，适合常驻图标。
- 不建议用 `public/perch/studio.webp`：那是 8 帧**一次性进出场**挂件（`CharacterPerch` 的语义是「对这一次操作的即时反馈」），拿来当常驻图标会每秒重播一次「出场」，很怪。
- 无新素材。

#### ③ 我的（次卡）

- **复用 `public/createbtn/wave.webp`**（16 帧、200×209、右手挥 + 笑）——与「我的 / 打个招呼」语义贴，无限循环。
- 备选 `public/createbtn/cheer.webp`（欢呼）或 `nap.webp`（打盹）；按大厅气氛选 `wave`。
- 不建议 `public/perch/mine.webp`（8 帧一次性，理由同上）。
- 无新素材。

### F3. 组件 / 文件 / 资源清单

| 类型 | 文件 | 说明 |
|---|---|---|
| 新组件 | `src/studio/game/ui/LobbyPortals.tsx` | 三张卡 + 手机 DOM + 精灵 + 点击导航 + `markLobbyReturn` |
| 新组件 | `src/components/mascot/SpriteMascot.tsx` | 通用逐帧精灵：`src/w/h/frames/loop/ms`；`reduced-motion` 静态首帧；`decoding="async"` |
| 新模块 | `src/components/mascot/sheets.ts` | 精灵元数据（从 `CreatePerch.SHEET` 抽出 createbtn 五张；不含 perch 一次性图） |
| 修改 | `src/studio/game/ui/Lobby.tsx` | 首屏挂 `<LobbyPortals/>`（`screen==="home"`） |
| 修改 | `src/index.css` | `.lobby-portals` / `.portal-card` / `.portal-phone` / 三档媒体查询 / reduced-motion |
| 修改 | `src/data/lobbyReturn.ts`（新） | 一次性回程标记 |
| 修改 | `src/studio/StudioPage.tsx` | 消费回程标记 → `openLobby`（与 `?lobby=1` 共用一处） |
| 资源（复用） | `public/createbtn/idle.webp`、`peek.webp`、`wave.webp` | 不改文件 |
| 资源（可选新做） | `public/portal/feed.webp` + `design/gen-portal-sprites.mjs` | 只有主人要整张美术图时才做 |
| 文档 | `public/createbtn/README.md` | 补一句「大厅三扇门复用 idle/peek/wave；perch 是一次性，不要拿去做常驻图标」 |
| i18n | `src/locales/zh.po` / `en.po` | 「看视频」「创意工坊」「我的」「返回大厅」等 |

### F4. 阶段 1 图标验收

1. 800×363 / 640×320 / 568×320 三档截图：三扇门不与左列、票根、顶栏相交；文字不截断；热区 ≥ 44。
2. 视频流卡：手机边框在 3 档尺寸下都是直线、屏幕内容不变形；角色可见、动效为 16 帧循环；首帧不空白。
3. 工坊/我的：复用精灵的帧数与 `SHEET` 尺寸一致（不拉扁）；`reduced-motion` 下停第 0 帧。
4. 点三张卡分别到 `/`、`/workshop`、`/me`；返回大厅见 §C1.2。
5. 不新增 AI 图也能验收；若采用可选的 `public/portal/feed.webp`，则同一验收 + 帧稳定性检查。

---

## G. 风险登记（Top 10）

| # | 风险 | 影响 | 触发条件 | 缓解 |
|---|---|---|---|---|
| 1 | **大厅/对局只有横屏，启动页是竖屏** | 阶段 2 体验断点；若产品要求竖屏大厅，工作量翻倍 | 登录后转屏失败 / 产品不接受旋转 | 阶段 2 按「启动竖屏 → 大厅横屏」上线；竖屏大厅单独立项；真机验证旋转不闪首页 |
| 2 | **游客账号是新增身份体系** | 注册/升级/合并/清理/限流/合规全都要动服务端；做浅了就是「进得去、每步 401」 | 只放开 `RequireAuth`、不建游客 token | 先服务端匿名账号 + 能力位；App 只在 `guestEnabled` 时摆游客；本机游客明确标「联机不可用」 |
| 3 | **规则层分叉污染经典对局** | 经典是唯一在跑的玩法，回归就是线上事故 | 在 `rules.ts` 里改默认路径 / 忘记 `mode` 判据 | 所有 duel 分支先判 `mode==="duel"`；`mode` 缺省 classic；`check-game-rules` + 新增 `check-game-duel` 双跑 |
| 4 | **真实卡进出片** | 参考图/真人审核/报价/失败模式全变；券与 token 口径可能对不上 | `gameMaterialOf` 只补图，不同步报价/券逻辑 | 卡适配与 `nodeCost`/`genNode` 同一份；参考图预算、真人卡、失败退款按现有 `failCharge`；先纯文字/无图灰度 |
| 5 | **服务端 6 段/无 HP 结算** | 联机 duel 永远不结束 / 提前淘汰 | 只改 App、不改 server | 服务端 `rules:"duel"` + `DUEL_ROUNDS=6` + 无 HP 分支；能力位 `gameDuel` 门控 |
| 6 | **匹配池分裂** | 低峰期两队都排不到人 | duel4/8 与经典 4/8 分开池 | 灰度期 duel 也要 AI 补位；产品决定是否同池协商规则 |
| 7 | **抽牌/卡组规则复杂度** | 预选页 + 手牌 + 弃牌/洗牌，测试面大 | 一上来做完整大师决斗式 | v1 抽 5 张/段、确定性洗牌；先做纯函数 + check 脚本；简化备选见 §E3 |
| 8 | **启动链路回归** | 白屏 / 语言未激活 / 更新弹层被盖 / 深链丢失 | 在 `main.tsx` 里提前 import 业务模块、改 hash 规则 | 只改空 hash；保留动态 import；深链/`next`/OAuth 全回归；开关回退 |
| 9 | **引导与文案** | 锚点找不到（`check-guides` 红）/ 中英混排 | 大厅 IA 改了但 `tours.tsx` 没改 | 阶段 3 同步更新 `lobby` tour；所有新文案走 Lingui；`check-i18n` |
| 10 | **游客付费/免费额度被薅** | 无限新建游客领新人额度/券 | `POST /api/auth/guest` 无限流、按设备无上限 | 按 IP + guestKeyHash 限流；新人额度按设备/IP 去重；游客不合并钱包；监控异常创建 |

**次级风险：**

- 阶段 1 三扇门 + 现有 B 布局在 568 宽装不下（预留竖排降级方案）。
- `?lobby=1` 抹除导致回程失效（阶段 1 必须做一次性标记）。
- `AuthPanel` 抽取导致登录回归（用清单 + 真机逐条验）。
- 游客 `localHistoryOwner` 的 `"guest"` 桶与正式账号桶的归属（绑定后本机历史看不到）。
- 服务端 `User.username/email` required + unique，游客合成值的碰撞/索引（重试/监控）。
- 游客 token 被复制到另一台设备（guestKey 只在本机，但没有设备绑定；不承诺跨设备，安全风险记 R2）。

---

## H. 待主人拍板的问题

1. **大厅竖屏还是横屏？** 本文按「启动页竖屏 → 登录后横屏大厅」；如果要竖屏大厅，需要另做一套 B 布局 + 3D 窗景/月亮对齐，阶段 2 工期 +8–10 人日。
2. **游客能不能评论/弹幕/点赞/关注？** 本文按「不能，需绑定」；放行会增加防刷成本。
3. **对对碰用手牌抽 5 张，还是全卡组可见？** 本文推荐抽牌（卡组有意义）；简化备选见 §E3。
4. **对对碰的出片是否仍扣游戏券/token？** 现在 6 段 = 6 张券 = 免费用户一整月的券；若希望对对碰更轻量，需要单独的产品口径（例如每月额外 N 张、或对对碰首局免费）。
5. **经典/新玩法匹配池是否合并？** 分开最简单，低峰期难匹配；同池需要服务端在匹配成功后协商规则。
6. **视频流图标要 CSS 组合还是整张新美术图？** 本文推荐 CSS 组合（0 新图、手机不抖）；整张图需要 `public/portal/feed.webp` 生成与逐帧验收。
7. **卡组规则参数（已定）**：40–50 张 / 人物 ≥3 / 场景 ≥1 / 道具不限，见 `duel-mode.md` §1；本条原问题关闭。
8. **游客绑定已有账号时：** 自动合并 guest 资产，还是只提示「登录老账号」、不自动合并？（本文建议先做后者，合并放 2b）
9. **游客过期时间：** 90 天是否合适？过期后新建游客、旧数据不可找回，需要文案。

---

## I. 验收与测试矩阵

### I1. 每阶段通用

```bash
npm run build                  # tsc + lingui extract + 全部 check + vite build
npm run check:all              # 单独跑全部构建期检查
npm run game-rules             # 规则
npm run game-scoring           # 计分
npm run game-matchflow         # 阶段机
npm run game-lobby             # 大厅
# 新增（阶段 3）：npm run game:duel
```

- CI：PR 上 `.github/workflows/build.yml` 必须绿；`git diff --exit-code src/locales` 无差异。
- 真机横屏截图：800×363 / 640×320 / 568×320；竖屏启动页 360×800 / 390×844。
- 每个阶段单独出 debug 包，装前 `git log --oneline -1` 对版本；装后 `adb shell dumpsys package com.ideahub.branchvideo | grep -E "versionCode|lastUpdateTime"`（本仓纪律）。

### I2. 阶段 1

- [ ] 三扇门三档布局 / 热区 / 文案
- [ ] 视频流图标（手机 + idle 精灵）三档不抖不糊
- [ ] 工坊 peek / 我的 wave 帧数与 `SHEET` 一致
- [ ] 三页导航 + 安卓返回回大厅（§C1.2）
- [ ] 现有大厅流程与引导不回归
- [ ] build / CI / locales

### I3. 阶段 2

- [ ] 冷启动加载页 → 登录窗口；不闪首页
- [ ] 游客：在线匿名、本机兜底、能力矩阵、升级/合并、退出/清除
- [ ] 正式：密码/邮箱/手机/第三方各一条；失败可读；`next` 带 query
- [ ] 强制更新 / 协议 / OAuth 深链 / 联机恢复 / 深链 `/video/:id` / `/studio` 直接进
- [ ] 转屏（竖→横）无闪白、无丢登录
- [ ] build / CI / locales

### I4. 阶段 3

- [ ] 大厅两主卡；经典对局原样（截图/检查脚本）
- [ ] 预选页：卡组列表/校验/快速组卡/4-8/CTA
- [ ] 对局：无金币/利息/商店/事件/风格；6 段；抽手牌；出片；展映/投票；累计榜
- [ ] 计分手算 = `scoring` 逐段一致（roles/items/likes/votes）
- [ ] 联机：队列/房间 deck/无 HP 6 段/重连/history
- [ ] `check-game-duel` 正反例；`check-game-rules` 仍绿
- [ ] build / CI / locales

---

## J. 后续 agent 开工指引（并行 / 写作用域）

> 三个阶段的代码可以并行起，但有**共享文件**；按下面的写作用域拆，冲突点串行。

| 阶段 | Agent | 写作用域（建议） | 依赖 | 可并行起 |
|---|---|---|---|---|
| 1 | Agent A | `src/studio/game/ui/LobbyPortals.tsx`、`src/components/mascot/*`、`src/index.css`、`src/data/lobbyReturn.ts`、`src/studio/game/ui/Lobby.tsx`、`src/studio/StudioPage.tsx` | 无 | 立即 |
| 2 | Agent B | `src/pages/StartPage.tsx`、`src/components/auth/*`、`src/pages/LoginPage.tsx`、`src/main.tsx`、`src/App.tsx`、`src/data/account.ts`、`src/data/guest.ts`、`src/api/auth.ts`、`src/pages/ProfilePage.tsx`、`src/pages/SettingsPage.tsx`、受限入口 | 服务端游客契约（可先按契约写，能力位为假时降级） | 立即（与 A 文件不重叠） |
| 3 | Agent C | `src/studio/game/**`（types/rules/duel/store/lobbyStore/matchFlow/phases/roundsStore/gen/ui/*）、`src/api/game/*`、`src/data/serverCaps.ts`、`scripts/check-game-duel.mjs`、`package.json` | A 的 `Lobby.tsx` 首屏合并；服务端 duel 契约 | 规则/duel 引擎/预选页可先起；`Lobby.tsx`/`MatchLobbyB` 相关 UI 等 A merge |
| 服务端 | Agent S（另一仓） | `server/src/models/User.js`、`auth*`、`gameRoom*`、`gameRound*`、`config/gameRoom.js`、`config/gameRound.js`、`docs/api-contract.md`、tests | 游客/duel 契约评审 | 立即（与 App 契约先行） |

**协调规则：**

1. **`Lobby.tsx` 只有一个主人**（阶段 1 Agent A）。阶段 3 需要改首屏时，先在 A 的分支上 rebase，或 A merge 后再改；不要两个 agent 同时编辑。
2. `src/studio/StudioPage.tsx` 阶段 1 改回程、阶段 2 可能改默认大厅；**阶段 1 先 merge**，阶段 2 再动；或者阶段 2 复用阶段 1 的回程标记，不改这个文件。
3. `src/data/account.ts` 阶段 2 动；阶段 3 只读 `myDecks/myCards`，不改。
4. `src/api/game/*` 阶段 3 动；阶段 2 不动。
5. 每个任务在共享任务板上记录写作用域；跨作用域先 `team_task_create` 依赖。
6. 服务端与 App 契约先对齐 `docs/api-contract.md`（字段名、错误码、能力位），再各自实现；不要 App 先猜字段。

---

## 附录 A：现状关键文件索引

| 主题 | 文件 |
|---|---|
| 启动 / 多语言 | `src/main.tsx`、`src/i18n/*` |
| 路由 / 开机闸 / 更新 / 协议 | `src/App.tsx`、`src/data/boot.ts`、`src/data/appUpdate.ts`、`src/data/agreements.ts` |
| 登录 / 账号 / 卡组 | `src/pages/LoginPage.tsx`、`src/data/account.ts`、`src/api/auth.ts` |
| 大厅 | `src/studio/game/ui/Lobby.tsx`、`MatchLobbyB.tsx`、`SearchingC.tsx`、`DealingB.tsx`、`RoomScreen.tsx`、`PublicRooms.tsx`、`lobbyStore.ts`、`lobby.ts`、`startFromLobby.ts` |
| 对局规则 | `src/studio/game/types.ts`、`rules.ts`、`phases.ts`、`matchFlow.ts`、`store.ts`、`scoring.ts`、`gen.ts`、`genTier.ts` |
| 对局 UI | `GameLayer.tsx`、`GameHud.tsx`、`PhaseBar.tsx`、`PlayerPanel.tsx`、`LeaderboardWindow.tsx`、`ScoringVoteStage.tsx`、`CreatePanel.tsx`、`GenSheet.tsx`、`BagBar.tsx`、`ShopPanel.tsx`、`EventPanel.tsx`、`StylePick.tsx` |
| 工坊 / 卡组 | `src/studio/StudioPage.tsx`、`studio/ui/projection.tsx`、`pages/WorkshopMinePage.tsx`、`pages/DeckDetailPage.tsx`、`src/data/account.ts`（`Deck`/`myDecks`） |
| 出片卡组 | `src/studio/flowStore.ts`、`src/studio/studioStore.ts`、`src/data/drafts.ts`、`src/data/publishAssets.ts` |
| 图标资源 | `public/createbtn/`、`public/perch/`、`public/mascot/`、`public/avatars/`、`public/create/`、`public/icon.png`、`src/components/CreatePerch.tsx`、`src/components/CharacterPerch.tsx`、`src/components/MascotStage.tsx` |
| 服务端（只读盘点） | `server/src/models/User.js`、`GameRoom.js`、`GameQueue.js`、`config/gameRoom.js`、`config/gameRound.js`、`services/gameRound.service.js`、`routes/gameRoom.routes.js`、`utils/jwt.js`、`docs/api-contract.md` |

## 附录 B：改版后路由/入口一览（目标）

```
#/start                  启动/加载/登录（阶段 2 起默认入口）
#/                       竖屏视频流（大厅「看视频」进入）
#/workshop               创意工坊市场（大厅「创意工坊」进入）
#/workshop/mine          我的仓库
#/me                     我的（游客徽章 + 绑定入口）
#/studio?lobby=1         大厅（阶段 2 起登录后的落点）
#/studio                 3D 工坊桌面（我的仓库 / 回炉 / 发布后回工坊）
#/login?next=…           登录（深链兼容）
```

## 附录 C：验收记录模板（每阶段 PR 用）

```md
## 验收
- 基线：main <sha>
- 构建：`npm run build` ✅ / CI ✅
- 设备：<机型> / Android <版本> / 横屏 <w×h>
- 截图：
  - 阶段 1：大厅三扇门 800×363 / 640×320 / 568×320
  - 阶段 2：加载页、登录窗口、游客大厅、绑定成功
  - 阶段 3：预选页、手牌条、一段结算、最终榜
- 计分表（阶段 3）：段号 / roles / items / likes / votes / 段分 / 累计（手算 vs 实现）
- 回滚演练：关闭 <开关> 后行为
- 旧功能回归：经典 4/8/自定义/公开房/券/token/回放
```

---

**本文不包含产品代码改动。** 下一步：主人确认 §H 的问题 1 / 4 / 8，然后按 §J 开三个 App agent + 一个 server agent；阶段 1 先 merge，阶段 2/3 按写作用域并行。
