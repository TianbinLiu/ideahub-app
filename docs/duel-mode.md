# 创意对对碰（阶段 3A 门面 + 3B 对局玩法）

> 2026-11-29 · 分支 `feat/duel-lobby-decks`（3A）/ `feat/duel-gameplay`（3B） · 设计正本 [`docs/app-pivot-plan.md`](app-pivot-plan.md) §B2 / §E2 / §E5
> 阶段 3 的**第一块**：新玩法的入口 + 卡组预选 + 匹配准备；**对局玩法本身下一轮做**。
> 这一轮把「大厅首屏长什么样」定下来，经典对局（4 / 8 人 / 自定义房间 / 凭码加入 / 公开房）**一个字段都没改**。
> **阶段 3B（对局玩法：6 段 / 手牌 / 废纸篓 / HUD / 计分）见 §9** —— 上面 §0~§8 是 3A 的落地记录，原样保留。

---

## 0. 这一轮的边界

| 做了 | 没做（下一轮） |
|---|---|
| 大厅首屏两张主卡：**创意对对碰** / **经典对局** | 真正的 duel 匹配队列（`duel4` / `duel8`）与服务端房间 |
| 卡组预选页（左列卡组 / 右列内容 / 违规原因 / 抽牌预览 / 选卡 / 新建） | 局内 6 段：抽手牌 → 摆桌 → 出片 → 展映投票 → 累计排名 |
| 数据模型 `duelDeck` + 校验（原因码）+ 抽牌纯函数 + 构建期正反例 | 内嵌完整组卡器（这一轮是轻量"点卡加减"；原方案 §E2 的完整编辑器） |
| 匹配准备页（当前卡组 / 4 或 8 人 / 券 / 「开始匹配」） | 服务端 `gameDuel` 能力位、deck 元数据上行、历史/回放 |

**没动的**：经典对局的规则 / 计分 / 阶段机、游客闸（`data/guestGate`）、两场景（大厅 / 对局）、穿窗时间线、navbar。

---

## 1. 大厅首屏：两张主卡怎么摆

```
┌─ 对局大厅（B 案）────────────────────────────────────────────────────┐
│ IDEAHUB WORKSHOP 对局大厅            ● 联机  🎟  ⚡  ?  ✕ 返回工坊      │
│                                                                     │
│  窗下 · 两张桌子                                                     │
│  玩哪一桌？                                                          │
│  ┌────────────────────────────────┐                                 │
│  │ [三张卡背] 创意对对碰   [新玩法·选卡组]│   ← 左列（36vw，底对齐）       │
│  │            用自己的卡组，6 段逐段出片竞争│                             │
│  ├────────────────────────────────┤                                 │
│  │ [4/8 铜徽] 经典对局     [原经济玩法] │                                 │
│  │            4/8 人匹配、自定义、凭码加入│                             │
│  └────────────────────────────────┘                                 │
│                              [视频流] [创意工坊] [我的]  ← 三扇门（阶段 1）│
└─────────────────────────────────────────────────────────────────────┘
```

- 两张卡**并列**、都在左列（与 B 案原来的左列同一个位置；中间留给 3D 的窗与月亮）。点卡片 = **进那个玩法的下一屏**，
  不是开局：这一屏没有"共同的主键"可摆（一个要卡组、一个要模式 + 主键）。
- 「经典对局」子屏 = 原来的 [`MatchLobbyB`](../src/studio/game/ui/MatchLobbyB.tsx) **原样挂载**（props / 字段 / 行为一个没改），
  顶栏多一颗 44×44 的「‹ 大厅」+ 标题换成「经典对局」；`4 人 / 8 人 / 自定义房间 / 票根 / 公开房 / 公开这间房` 全在。
- **零新图**：创意对对碰的图标是现有 `public/cards/tarot-back.jpg` 叠的三张卡背（纯 CSS 旋转）；
  经典对局是一枚纯 CSS 黄铜徽记（`4`/`8`）。织物底纹 + 铜线内描边沿用 B 案（`index.css` 的 `.lobby-mode-card`）。
- 热区：整张卡是按钮（864×360 下 311×76、800×363 下 288×76），≥44×44。
- 三扇门（视频流 / 创意工坊 / 我的）仍在首屏底部正中，位置与阶段 1 一致（不压主键、不挡窗）。

---

## 2. 数据模型（`src/studio/game/duel/draft.ts`，零依赖）

```ts
interface DuelDeck { id: string; name: string; cardIds: string[]; total: number }
type DuelCardKind = "character" | "scene" | "prop";
```

- **构造只有一处**：`duelDeckOf(账号卡组的 Deck)`；`total` 是快照（判据一律看 `cardIds`）。
- 卡组 = 账号库（`data/account.myDecks`）的**同一份**，不另造"对对碰卡组"表；卡片类型读 `myCards()` 的 `type`。
  背景卡 / 风格卡**不参与**（`duelKindOf` 回 null），预选页会点出来是哪几张。
- 常量只有一份：`DUEL_SEGMENTS=6`、`DUEL_SEGMENT_SIZE=5`、`DUEL_DECK_MIN_CARDS=40`、`DUEL_DECK_MAX_CARDS=50`、
  `DUEL_MIN_CHARACTERS=3`、`DUEL_MIN_SCENES=1`、`DUEL_FIRST_SEGMENT_SHAPE=[scene,character,character,prop,prop]`。

### 2.1 校验与原因码（`validateDuelDeck`）

| 原因码 | 什么时候 | 带给界面的数 |
|---|---|---|
| `empty-deck` | 0 张（空卡组只报这一条） | — |
| `count-too-few` | 去重后 < 40 张 | `need=40` / `actual` |
| `count-too-many` | 去重后 > 50 张 | `need=50` / `actual` |
| `duplicate-card` | 同一张卡出现两次 | `actual=重复张数` / `cardIds` |
| `unknown-card` | id 不在当前卡片库（被删 / 别人的卡） | `actual` / `cardIds` |
| `unsupported-kind` | 混进背景卡 / 风格卡 | `actual` / `cardIds` |
| `characters-too-few` | 人物卡 < 3 | `need=3` / `actual` |
| `scenes-too-few` | 场景卡 < 1 | `need=1` / `actual` |

规矩：**40~50 张；人物 ≥3；场景 ≥1；道具不限（可以为 0）**；同一张卡只出现一次；只认自己卡片库里、能参与对局的三种卡。
张数一律按**去重后**算（40 张里有一张重复 = 实际只有 39 张，判不合法）。原因**全部**给出来（页面上第一条加粗、其余列出），
说人话在 `duel/duelReasons.ts` 一处（`duelDeckIssueText` / `duelDeckIssueShort`）。

---

## 3. 抽牌（纯函数 `drawDuelDraft`）

输入 `{ deck.cardIds, cards, rng, fallbacks? }`，输出 6 段 × 5 张；**不改入参、不碰 Math.random**（`rng` 由调用方注入，
对局下一轮用 `roomCode + playerId` 当种子就能断线复现）。

1. **第 1 段**：先抽 1 场景 + 2 人物 + 2 道具（`DUEL_FIRST_SEGMENT_SHAPE`，顺序固定，抽牌预览照它画）。
2. **第 2~6 段**：从**剩余卡池**（第 1 段抽完之后剩下的真卡）抽 5 张，不分卡种。
3. **同一张卡整局只出现一次**：各池是"抽完就没"的栈；卡组里有重复 id 时只认第一次（校验会另外报 `duplicate-card`）。
4. **保底卡**：牌不够时用保底卡补，并标 `fallback: true`（界面标「保底」）：
   - 主人点名的两张：场景卡 **「空白地图」**（`duel.fallback.scene`）、人物卡 **「路人甲」**（`duel.fallback.character`）；
   - **道具保底卡「备用道具」**（`duel.fallback.prop`）是这一轮补的第三张：**「道具不限」允许 0 张道具，而首段要 2 张**——
     没有它，0 道具的合法卡组第一段就凑不满 5 张（详见 §9 风险 1）。
   - 保底卡是模型内的虚拟卡（不在账号库），同一段可以出现两次；它们不占卡组，也不影响"真卡不重复"。
5. **卡池耗尽 / 张数不足**：段数 × 每段张数 = 30 是硬不变量；牌不够就按「人物 → 场景 → 道具」的顺序轮着补保底卡，
   每一张都标 `fallback`（所以 12 张的坏卡组也能抽满 30 格，界面从第一格就能看出"这张是补的"）。
6. **确定性**：`shuffled(items, rng)` 是 Fisher–Yates；`rng` 回 NaN / 越界一律夹成 0（宁可顺序固定，也不要抽牌崩掉）。
   抽牌预览的种子 = `draftSeedOf(卡组 id)`（FNV-1a），同一套卡组每次看都是同一份顺序。

**示例**（42 张：3 场景 + 5 人物 + 34 道具，种子 `90563420`）：

| 段 | 场景/人物/道具 | 五张 |
|---|---|---|
| 第 1 段 | 1 / 2 / 2 | 景2 · 人4 · 人2 · 具24 · 具16 |
| 第 6 段 | 0 / 0 / 5 | 具11 · 具31 · 具22 · 具5 · 具6 |

**保底示例**（40 张：1 场景 + 39 人物 + **0 道具**，合法）：第 1 段 = 景1 · 人28 · 人26 · **保底（备用道具）** · **保底（备用道具）**；
第 6 段 = 人18 · 人8 · 人16 · 人17 · 人36。

构建期 `scripts/check-game-duel.mjs`（`npm run build` 里跑）拿正反例钉住：常量、卡种映射、8 个原因码、首段形状、
同卡不重复、保底补位（0 道具 / 1 人物 / 4 张牌 / 空组）、卡池耗尽（12 张 → 18 张保底）、重复 id 只抽一次、
背景卡抽不到、自定义保底卡、同 seed 同顺序、入参不被改、预览种子。

---

## 4. UI（三屏）

### 4.1 卡组预选页（`ui/DuelDeckPreselect.tsx`）

```
┌ ‹  CREATIVE DUEL · DECK  创意对对碰 ────────────────────────────────┐
│ 我的卡组 5 套     │ 夜航四人组                    合计 42 张  [合法✓] │
│ ┌──────────────┐ │ 人物 5 · 场景 3 · 道具 34 · 卡组要 40~50 张        │
│ │夜航四人组 42 ✓│ │ [卡组内容] [抽牌预览] [选卡]                       │
│ ├──────────────┤ │ ┌违规原因（红框，一/二条 + 其余条数）─────────────┐ │
│ │还差两个主角   │ │ │还差 7 张：对对碰卡组要 40~50 张（现在 33 张）  │ │
│ │33 张 [还差7张]│ │ │人物卡至少 3 张（现在 2 张）                     │ │
│ ├──────────────┤ │ └────────────────────────────────────────────┘ │
│ │混进了两张卡   │ │ 人物（摆上桌面当演员） 5   [卡面][卡面]…          │
│ └──────────────┘ │ 场景（这一段发生在哪） 3   …                      │
│ [＋ 新建卡组]    │ 道具（装备到人物身上） 34  …（可滚）              │
│                  │ 当前：… · 42 张 …            [使用这套卡组 →]     │
└─────────────────────────────────────────────────────────────────────┘
```

- 左列：卡组行（44 高，选中金边 + ✓；不合法行红边 + 角标写**短原因**，如「还差 7 张」「人物少」「有不参与的卡」「空卡组」）、
  「＋ 新建卡组」（44 高；新建后自动切到「选卡」）。
- 右列：抬头（卡组名 / 合计 / 合法·不合规）、卡种统计、三个页签（各 44 高）：
  - **卡组内容**：人物 / 场景 / 道具分组 + 每组张数；卡面 38px 宽（42 张的卡组会滚动）；
  - **抽牌预览**：6 列 × 5 格，段名右边的三个数 = 场景/人物/道具；保底卡标「保底」（金色）；
  - **选卡**：卡片库里能参与的三种卡（44×44 热区），点一下加、再点拿出来；满 50 张后未选中的置灰并提示；
  - 不合法时的红框：前两条原因 + "另有 N 条"；有失效 / 不参与的卡时给「清掉不能用的卡」。
- 主键「使用这套卡组」：44×48；不合法时灰掉，底栏红字说「这套卡组还不能用：先按上面的原因改好」。
- 游客：只读（能切卡组 / 看预览 / 进匹配准备页；新建与选卡禁用并说明）。

### 4.2 匹配准备页（`ui/DuelMatchReady.tsx`）

- 左列：当前卡组（卡组名 / 张数 / 人物·场景·道具 / 合法标记 / 不合法原因）+「换一套卡组」（回预选页）+ 一局规则说明。
- 右列（票根样式）：**4 人 / 8 人** 两颗 44 高的模式键 + **券**那一格 + 主键「开始匹配」（48 高）+ 一句说明。
- 券：与经典对局**同一套**（`hooks/useGameTickets`）。有券 → `🎟 6 / 6 张 · 与经典对局同一套`；
  这台服务器没有游戏券能力位 → 如实写「没读到券：这台服务器没有游戏券时按 token 出片」（**不编数字**）；
  游客 → 锁 + 点它弹升级卡。
- 主键「开始匹配」：**这一轮不发任何请求**，只记快照 + 同屏翻到"已记下这一局"面板（见 §5），面板上写明
  「匹配队列与 6 段对局下一轮接入：这一下没有发出匹配请求，也不会开成一局经典对局」。
- 游客：主键不 disabled（点下去由 `blockedForGuest("play")` 弹升级卡，与经典铜主键同一条）。

### 4.3 文案 / 热区 / 横屏

- 全部文案走 Lingui（中英），`check-i18n` 绿；新增 90 条 msgid 的英文在同一个 PR 里补齐。
- 热区：两张主卡整卡、卡组行 / 页签 / 新建 / 选卡格 / 清理键 / 换卡组 / 模式键 / 主键 / 取消全部 ≥44×44。
- 横屏：预选页左右两列（左 30vw 上限 248、右 flex-1）；匹配准备页左右两列中间留给 3D 窗与月亮；
  预选页是实底 + 绒布（卡面网格盖住窗更清楚）。

---

## 5. 与经典对局的隔离

| 维度 | 经典对局（原样） | 创意对对碰 |
|---|---|---|
| 大厅入口 | 首屏「经典对局」→ 子屏 | 首屏「创意对对碰」→ 预选页 |
| 屏幕（`lobbyStore.screen`） | `home` / `classic` / `matching` / `room` / `public` | `duelDeck` / `duelMatch` |
| 队列 mode | `match4` / `match8` / `custom`（没改） | 下一轮 `duel4` / `duel8` |
| 卡来源 | 商店买（没改） | 自己卡组抽 |
| 状态字段 | `pick` / `joinCode` / 公开房字段 / `remoteRoom` … 一个没加没改 | `duelDeckId` / `duelSize` / `duelSnapshot`（新加的） |
| 开局 | `startFromLobby` / `chooseMatch`（没改） | 下一轮复用同一处，不新写开局函数 |

- `lobbyStore` 只**新增**了 `openClassic` / `openDuelDeck` / `openDuelMatch` / `pickDuelDeck` / `pickDuelSize` /
  `startDuelSearch` / `cancelDuelSearch` / `backToDuelDeck` 这几个动作；`chooseMatch` / `chooseRoom` / `backHome` 的既有行为没动
  （`backHome` 多清了一个 `duelSnapshot`：它本来就不应该在回大厅之后还挂着）。
- 首屏 Enter 兜底从 `screen === "home"` 收窄到 `screen === "classic"`（首屏两颗卡是"进玩法"，Enter 不该凭空开局）。
- 新手引导 `lobby` 那份跟着改成三颗新锚点（两张主卡 + 各自去哪），版本 1 → 2；`check-guides` / `check-game-ingame` 的钉住项同步更新。
- **下一轮的接缝**：`lobbyStore.duelSnapshot`（`{ deckId, deckName, cardIds, size }`）就是"按下开始匹配那一刻"的卡组快照。

---

## 6. 下一轮（对局玩法）要接的接口

1. **队列**：`api/game/rooms.findMatch({ mode: "duel4" | "duel8", deck })`（服务端契约 `docs/app-pivot-plan.md` §E6.1）；
   `deck = { id, name, cardCount, hash }`（hash 客户端算，展示元数据、不是安全边界）。`startDuelSearch` 之后那一小段改成就地替换。
2. **建局**：`GameState.mode = "classic" | "duel"`（缺省 classic）；`createDuelGame(players, decks, seed)`；开局 `round=1`、
   `phase="create"`；**不经过 `beginRound`**（不发金币、不开商店 / 事件 / 风格）。
3. **抽牌 / 手牌**：直接用 `duel/draft.drawDuelDraft` 产出的 6 段 × 5 张（服务端只存元数据，卡是本地事实）；
   `DuelState = { deckIds, drawn, used, discarded }`；同一张卡一局只用一次。
4. **局内 UI**：`DuelHandRail`（手牌 / 剩余牌库）、`DuelPanel`（提示词 + 手牌 + 出片）、HUD 的 duel 变体（段号 / 累计分 / 牌库数，无金币/血量）、
   `GameLayer` 在 duel 下不挂 `ShopPanel` / `EventPanel` / `StylePick`，展映 / 投票 / 排行榜复用。
5. **计分**：沿用 `scoring.segmentScoreOf`（`100 + 20×人物 + 6×道具 + 4×点赞 + 12×投票`），6 段累计；`roles/items` 只数本段摆上桌 / 装备的卡。
6. **结算**：`settleDuelRound`（无 HP、无淘汰、6 段上限）；联机由服务端 `rules: "duel"` 分支出 `phaseScores`（服务端 PR 待排）。
7. **能力位**：`GET /api/ark/health` 的 `gameDuel`（老服务端没有 → 首屏要不要隐藏「创意对对碰」主卡，按 `account.tier...` 那套口径另议；
   这一轮**没有**接能力位：主卡始终摆着，点进去了也只到"匹配准备"为止）。
8. **本机记忆**：上次用的卡组（`localStorage["ideahub-app.duel.deck.<userId>"]`）与"匹配中改卡组不影响这一局"（快照已有）。
9. **组卡**：内嵌完整组卡器（目前是"点卡加减"的轻量版 + 跳去我的仓库的出口留给下一轮）。

---

## 7. 构建期门禁

| 脚本 | 这一轮的变化 |
|---|---|
| `scripts/check-game-duel.mjs`（新） | 卡组模型 / 8 个原因码 / 抽牌（6×5、首段 1/2/2、保底、卡池耗尽、不重复、确定性）正反例；已挂进 `build` 与 `npm run check:all` |
| `scripts/check-import-direction.mjs` | 零依赖表加入 `src/studio/game/duel/draft.ts`（它一个 import 都没有，Node 直接跑） |
| `scripts/check-game-ingame.mjs` | 大厅 tour 三颗锚点改成阶段 3A 的新三者，800×363 的实测位置同步更新（§8） |
| `scripts/check-i18n.mjs` | 新增 90 条 msgid 的英文在同一个 PR 补齐（en 缺译 0） |
| `scripts/check-guides.mjs` | 23 份引导 / 71 个锚点全部落得到 DOM |
| 其余 | `npm run build` / `npm run check:all` 全绿；经典对局那几道（rules / scoring / lobby / matchflow / tickets / history / wrapup / spectate）一条没动 |

---

## 8. 验收

### 8.1 环境（如实）

- **模拟器**：`emulator-5554`（`sdk_gphone64_x86_64`），横屏 WebView **864×360 CSS / dpr 2.625**（`innerWidth/Height` 实测，
  与阶段 1 的读数同一个视口）；系统栏在外，`--safe-float-top` 那套照旧。
- **包**：本分支 `npm run apk` 的 sideload debug 包 `com.ideahub.branchvideo.debug`（`npm run build` 全绿后出包）。
- **账号 / 网络**：**本机账号 + 离线**。production 包里 `API_ON=true`，而这台模拟器能连到生产 API ——
  `data/account.readyRemote` 在没有 token 时也回 true（"可以匿名浏览"），于是永远回不到本机库、大厅进不去；
  验收时在 WebView 的 DevTools 里把 `*ideahubs.org*` 的请求挡掉（`Network.setBlockedURLs`），走的正是阶段 1/2 的
  「本机账号 + 离线」。测试数据是注入本机账号库（IndexedDB：60 张卡 / 5 套卡组，2 套不合规 + 1 套 0 道具）。
- **3D 窗景**：模拟器是软件渲染，`gsAutoGate` 自动判 off（与阶段 1 一样）⇒ 大厅是 `bg-ink` 实底，
  **窗与月亮不在画面上**。这不影响这一轮的布局判据（左右两列 + 三扇门的位置照旧；窗景由真机 / GPU 档验）。
- **截图**：`adb shell screencap` 原图 2400×1080（含系统栏），落在 `.tmp-accept-duel/shots/`（不进仓库）。

### 8.2 六张截图

| # | 截图 | 看什么 |
|---|---|---|
| 1 | `01-lobby-two-cards.png` | 首屏**两张主卡**：创意对对碰（卡背叠图 + 「新玩法 · 选卡组」）/ 经典对局（黄铜 4·8 徽记 + 「原经济玩法」）；左下两行说明；底部三扇门 |
| 2 | `02-classic-still-works.png` | 点「经典对局」→ 原 `MatchLobbyB` 原样：三张模式卡（4 人 ✓ / 8 人 / 自定义房间）+ 黄铜主键「落座 · 匹配 4 人」+ 右列票根「凭码加入」；顶栏多一颗「‹ 大厅」 |
| 3 | `03-deck-invalid-red.png` | 左列 5 套卡组（不合法行红边 + 短原因「还差 7 张」「有不参与的卡」）；选中「还差两个主角」→ 右侧红框两条原因、主键灰掉、底栏红字 |
| 4 | `04-draw-preview-fallback.png` | 选中 0 道具的合法卡组（40 张 / 人物 39 / 场景 1 / 道具 0）→「抽牌预览」：第 1 段 **1/2/2**，两张道具都是**保底**；6 段 × 5 格全部可见 |
| 5 | `05-match-ready.png` | 匹配准备页：当前卡组（42 张 / 5 / 3 / 34 / 合法 ✓）+「换一套卡组」；右列 4 人 ✓ / 8 人、**券那一格**、主键「开始匹配」（48 高） |
| 6 | `06-after-start-jump.png` | 点「开始匹配」（先切 8 人）→ 同屏跳转：`QUEUE · 创意对对碰` / 「已记下这一局」/ `夜航四人组 · 42 张 · 8 人局` / 如实写「队列与 6 段对局下一轮接入」+ 取消 / 换一套卡组 |

> ★ 第 5 张里**券那一格没有数字**：离线模拟器上服务端能力位 `gameTickets` 探不到，代码按 `data/gameTickets` 的口径
> 如实写「没读到券 · 出片按 token 扣」（不编数字）。有券的服务器上同一格显示 `🎟 N / M 张 · 与经典对局同一套`
> —— 它读的就是经典对局那份 `hooks/useGameTickets`，没有另开一套。

### 8.3 读数（模拟器 864×360，`getBoundingClientRect`）

| 元素 | rect（x, y, w, h） | 判据 |
|---|---|---|
| 首屏两张主卡（整张卡是按钮） | 18, 165.6, **311×76** / 18, 247.6, **311×76** | ≥44×44 ✅ |
| 卡组行 | 宽 100%，高 ≥44（两行字） | ≥44×44 ✅ |
| 预选页三个页签 | 高 44 | ≥44×44 ✅ |
| 选卡格 | **44×44** | ≥44×44 ✅ |
| 主键「使用这套卡组」 | 高 48 | ✅ |
| 匹配准备页 4 / 8 两颗 | 各高 44 | ✅ |
| 主键「开始匹配」 | 高 **48** | ✅ |
| 跳转面板「取消 / 换一套卡组」 | 高 44 | ✅ |
| 三扇门 | 44×56（阶段 1 未动） | ≥44×44 ✅ |
| 子屏返回键「‹ 大厅」 | 44×44 | ✅ |

800×363（`check-game-ingame` 的 fixture 视口）实测：`lobby-mode-cards` 168.6~326.6、`lobby-duel-card` 168.6~244.6、
`lobby-classic-card` 250.6~326.6 —— 已写进 `scripts/check-game-ingame.mjs` 的 `MEASURED`（气泡贴得住目标、固定块不出屏）。

### 8.4 记录：原因码与抽牌结果

**违规卡组的原因码**（截图 3 那套 33 张：人物 2 / 场景 1 / 道具 30）：

```
count-too-few        need 40  actual 33   → 「还差 7 张：对对碰卡组要 40~50 张（现在 33 张）」
characters-too-few   need 3   actual 2    → 「人物卡至少 3 张（现在 2 张）」
```

另一套 39 张参与 + 1 张背景卡：`unsupported-kind`（actual 1）排第一，`count-too-few`（39）也在列表里。
重复 / 失效卡 / 空卡组 / 超过 50 张各有一条正反例（`scripts/check-game-duel.mjs`，反例 8 条）。

**抽牌结果示例**（42 张：3 场景 + 5 人物 + 34 道具，种子 `90563420` = `draftSeedOf("deck_a")`）：

| 段 | 场景/人物/道具 | 五张 |
|---|---|---|
| 第 1 段 | **1 / 2 / 2** | 景2 · 人4 · 人2 · 具24 · 具16 |
| 第 6 段 | 0 / 0 / 5 | 具11 · 具31 · 具22 · 具5 · 具6 |

（30 张真卡、0 张保底、剩 12 张没用；截图 4 那套 0 道具的卡组第 1 段 = 景1 · 人28 · 人26 · **保底** · **保底**。）

### 8.5 没做完 / 没验到的

- 服务端 `gameDuel` 能力位、`duel4/duel8` 队列、deck 元数据上行、6 段结算：**下一轮**（本轮按约定不碰）。
- 有券时的券数显示（需要一台 `gameTickets` 能力位为真的服务器 + 登录态；离线模拟器上只验了"没读到"那一支）。
- 3D 窗与月亮下的首屏视觉（模拟器软件渲染 gated off；阶段 1 那套几何没动，真机沿用同一判据）。
- 640×320 / 568×320 两档没有实跑（与阶段 1 同一批遗留风险）：预选页两列是百分比宽度，理论不重叠，但没有读数。

---

# 阶段 3B：对局玩法（2026-11-29）

> 分支 `feat/duel-gameplay`（基于 main `08443ecb`）。**经典对局的规则 / 计分 / 经济 / 事件 / 阶段机一个字节没动**：
> `check-game-rules` / `check-game-scoring` / `check-game-bots` / `check-game-matchflow` / `check-game-lobby`
> 全部原样通过；对局层只加了一条 `mode === "duel"` 的分叉（见 §9.1）。

## 9.0 一句话

每名玩家**用自己的预选卡组**打 **6 段**：每段抽 **5 张手牌** → 把角色 / 场景摆进桌面虚框、道具拖到人身上 →
写一句想法出片 → 全员展映点赞 / 投票 → 结算累计段分；**没有金币 / 利息 / 商店 / 事件回合 / 视频风格选择**。
换下台的卡进**废纸篓**，整局不回手牌、不回卡组。

## 9.1 状态机：复用 `matchFlow`，但跳过经济那几格

`src/studio/game/matchFlow.ts` 只加了 `matchFlowAfterDuelStart()` 与 `reconcileMatchFlow(input.mode)` 两个入口，
duel 那一张翻译表是：

```
建局（round 1 / phase create）
  └─ table ──点「生成这一段」──▶ generating ──出片结束──▶ table ──交片──▶ waiting
        └─ 进入投票 / 点赞 ──▶ voting（screening / voting 都翻这一格）
              └─ 结算 ──▶ leaderboard（phase round-end）
                    └─ 关闭排行榜 = 下一段（清台 + 抽 5 张）──▶ table（round + 1）
第 6 段结算：phase = over → leaderboard（关闭只关小窗，结束屏在阶段条上）
```

| 规则阶段 | 经典流程机 | 对对碰流程机 |
|---|---|---|
| `style` / `ready` | `stylePick`（选风格屏） | **`table`**（没有风格选择） |
| `event` | `event`（纯事件屏） | **`table`**（没有事件回合） |
| `shop` | `shop`（商店栏 + NPC 机位） | **`table`**（没有商店） |
| `create` | `placing` | **`table`**（保留 `generating` / `waiting`） |
| `screening` / `voting` | `voting` | `voting`（复用投票 / 点赞全屏页） |
| `round-end` / `over` | `leaderboard` | `leaderboard`（复用实时排行榜小窗） |

**怎么做到"不走 `beginRound`"**：

- 建局走 `duel/duelGame.createDuelGame`：`round = 1`、`phase = "create"`、`gold = 0`、`shops = {}`、
  `drawnEventIds = []`、`styleCardId = null`、`styleChoices = []`；**一次 `beginRound` 都不调用**
  （那一发会发金币 / 刷商店 / 抽事件 / 抽风格，正是这套玩法没有的东西）。
- 段推进走 `advanceDuelSegment`：清台 → `round + 1` → `phase = "create"`；**不发收入、不刷商店、不抽事件**。
- store 里那几个经济动作（`buy` / `refresh` / `toggleLock` / `sell` / `enterCreate` / `toggleShop` /
  `pickStyle` / `chooseEvent` / `skipEvent` / `closeEvent` / `nextRound`）在 duel 下**第一句就 return**：
  对应的键整套不挂（见 §9.4），这里再拦一道是为了"真被调到时什么都不做"，而不是让 rules 回一句红字。
- `settle` 分叉到 `settleDuelSegment`：段分账本照写（同一份 `scoring.phaseScoreOf`），**不扣血、不淘汰**，
  第 6 段之后直接 `over`。

## 9.2 抽牌 / 手牌 / 废纸篓

数据形状（`types.ts`）：

```ts
GameState.mode: "classic" | "duel"      // 缺省 classic（modeOf 一处兜底）
GameState.duel: { seats: Record<playerId, DuelSeatState> } | null
DuelSeatState = { deckId, deckName, cardIds, draft /* 6 段 × 5 张 */, dealt, discarded, fallbacks, serial, catalog }
```

- **抽牌只调 3A 的 `draft.drawDuelDraft`**（6 段 × 5 张、首段 1 场景 + 2 人物 + 2 道具、整局同卡唯一、
  不够用保底卡补并标 `fallback`）。建局时一次抽好；每段开始 `dealDuelSegment` 只把当前那 5 张
  发进 `player.bag`（= 手牌，复用经典"没摆到桌上的卡"那一格）。`seat.dealt` 记住发到第几段，
  重进这一屏 / 从投票页回来**不会补第二手**。
- **手牌就是 `bag`**：HUD / 手牌条都读它，不另存一份 `hand`（两份必然漂）。
- **保底卡实例 id**：同一张保底卡一局能出现多次，发牌时给实例 id 加 `#n`（`gameCardArt` / `gameCardName`
  都按 `#` 前那一段认），所以"同一张卡"的判据仍然是整局唯一。
- **废纸篓**（`discarded`）**只进不出**，三个写入口全在 `duel/duelGame.ts`：
  1. 换卡：同一格摆第二张 → 原来那张（连同它身上的道具）进废纸篓（`duelPlaceCard`）；
  2. 下架 / 卸道具：从桌面拖回、拆除 → 进废纸篓（`duelReturnCard` / `duelUnequipAll`）——**不回手牌**；
  3. 段末清台：手牌 + 桌面 + 装备一起倒进去（`advanceDuelSegment` → `clearBoardToDiscard`）。
- 判据（卡种 / 位子 / 空位 / 每角色 3 张道具）仍走 `rules.placeOnTable` / `rules.equipItem`：
  duel 这一层只多做"摆完之后把被换下来的那张从背包挪进废纸篓"。

## 9.3 生成与「固定风格」

- 点「🎬 生成这一段」→ `ui/GenSheet`（**与经典同一个组件、同一条出片链路**：`flowStore.regenProposal` /
  `genNode` → `game/gen.gameSegmentSpec`；10 秒 = `scoring.SEGMENT_SECONDS`）。
- **没有风格选择**：对对碰整局不抽风格卡、不进选风格屏（`styleCardId` 恒 null、`styleChoices` 是空数组），
  出片走默认档位/默认风格。GenSheet 里本来就没有风格选择器 —— 3A 之前只有开局那一屏 `StylePick`，
  这一轮把那一格从 duel 流程里整格删掉（`matchFlow` 的 duel 表里 `style / ready → table`）。
- 生成小窗抬头按 `view.mode` 写「第 N 段 · 生成这一段」（经典仍是「第 N 回合 · 视频生成」）；
  实拍仍可走「用占位片交片」这条不花钱的路（展映要全员有片才开得下去）。

## 9.4 HUD duel 变体

顶栏（`ui/GameHud` 里的 `DuelHud`）只有三格：**「段 N/6」+「手牌 N」+「废纸篓 N」**（+ 阶段名 / 计时）。

| 经典有 | 对对碰 |
|---|---|
| 金币（21px 主数字）+ 利息预告 | **不出现**（`gold` 恒 0，`hud.income` 不读） |
| 生命值黄铜圆表 | **不出现**（没有 HP） |
| 商店键（🛒 利息 +N） | **整颗不出现**（设计稿「HUD 的 duel 变体」） |
| 对手条（♥ 血量） | 不挂（没有 HP 的一条假 ❤；完整名单仍在左上「玩家」面板） |
| 回合 N/8 + 8 道刻线 | **段 N/6 + 6 道刻线** |

底带：经典 `BagBar` 换成 `DuelHandRail`（借紧凑横条：26×40 缩略卡一行 5 张、展开面板是浮层不撑高底带），
三种卡都在手牌里（卡面角上一个人/景/具的字，道具是"拖到角色身上"），**没有「卖 +1」**，多一格
「🗑 废纸篓 N」——点开是整局的废纸篓清单（划掉的卡名 + 一句"换下 / 清台的卡，不会回来"）。
创作面板换成 `DuelPanel`（虚框 + 想法 + 生成，不提商店 / 卖卡）。**商店键在 `ui/PhaseBar` 里整颗收起**。

## 9.5 计分、投票与一局 6 段的数据

- 公式**一份没改**：`段分 = 100 + 20×人物卡 + 6×道具卡 + 4×赞 + 12×票`（`scoring.segmentScoreOf`），
  `roles/items` 只数**本段桌面上的角色卡 + 挂在它们身上的道具**（`rules.castCardsOf`，与经典同一条）。
- 点赞 / 投票闸也**同一份**（`LIKE_PHASES` / `VOTE_PHASES`、不能赞/投自己、一人一票）：
  展映页点 ♥、投票页投 ◆ 或弃权；全员表过态才结算（`votesPendingOf`）。
- 累计排行 = 6 段段分相加（`scoring.matchLeaderboardOf`），同分同名次；**利息不发**（没有金币）。
- 排行榜小窗的段号用 `duelSegmentOf`（对对碰回合号 = 段号；经典仍走 `rules.segmentNoOf`），
  页脚在 duel 的 round-end 写「关闭 · 下一段」。

**模拟器实测一局（4 人：我 + 3 AI，卡组「夜航四人组」42 张；seed 按开局时间）**：

| 段 | 开局手牌 | 计分的角色·道具 | 赞·票 | 段分 | 段末废纸篓 |
|---|---|---|---|---|---|
| 1 | 5 | 1 · 2 | 3 · 1 | **156** | 5 |
| 2 | 5 | 0 · 0 | 2 · 1 | **120** | 10 |
| 3 | 5 | 0 · 0 | 2 · 1 | **120** | 15 |
| 4 | 5 | 0 · 0 | 2 · 0 | **108** | 20 |
| 5 | 5 | 2 · 2 | 3 · 2 | **188** | 25 |
| 6 | 5 | 1 · 3 | 1 · 2 | **166** | 25（终局不再清台） |
| 合计 | 30 张（6 × 5） | — | — | **858** | 25 张 |

> 第 2~4 段角色 · 道具是 0：那几段抽到的手牌全是道具 / 场景，桌面摆不出角色 —— 这是真实抽牌结果
> （34 张道具的卡组必然有几段如此），不是计价漏了；每一段的段分都仍按 `100 + 赞×4 + 票×12` 算。
> 四名玩家的终局累计：对手 A 954 / 对手 C 878 / **我 858** / 对手 B 858（858 同名次第 3）。

**废纸篓账**：第 1 段开局手牌 5 张里换了 1 张下台 → 废纸篓 1（沈舟1）；段末清台（剩的手牌 + 桌面 + 装备）
→ 5；此后每段 +5 → 25。**任何时刻废纸篓里的卡都不在任何一手牌里**（构建期断言，见 §9.6）。

## 9.6 构建期门禁（`scripts/check-game-duel.mjs` 新增 §11）

在 3A 的卡组 / 抽牌正反例之外，这一轮把**一整局**跑完（直接 import 线上那两份模块：`duel/duelGame.ts` +
`rules.ts` + `scoring.ts`，不重写任何判据）：

- 建局：mode = duel、round 1 / phase create、**金币 0 / 商店空 / 无事件 / 无风格**、第 1 段 5 张 = 1 景 + 2 人 + 2 具；
- 换卡：同一格摆第二张 → 旧卡进废纸篓、**不在手牌**；作品里的卡 = 本段桌面 + 装备（逐张相等）；
- 6 段循环：交片 → 展映（AI 点赞）→ 投票（一人一票）→ 结算（只追加一段账本、**不扣血 / 不淘汰**）
  → 清台（手牌 / 桌面 / 装备都空、废纸篓涨了）→ 发下一手（5 张；重复发是 no-op；与废纸篓零交集）；
- 终局：6 段后 phase = over、整局金币恒 0 / 商店恒空 / 从没走过 shop·event·style、
  **6 段累计 = 逐段和**（858 那一类数）、账本 6 段 × 10 秒 = 60 秒；
- 闸：不是 round-end / voting 时推进或结算被拒、没全员表态结算被拒、1 个座位建局直接抛。

`check-import-direction` 的零依赖表加入 `src/studio/game/duel/duelGame.ts`（它只 import `rules.ts` /
`scoring.ts` / `draft.ts` 这三个同在表里的模块）。`npm run build` / `npm run check:all` 全绿。

## 9.7 模拟器验收（864×360 dpr 2.625，本机账号 + 离线）

与 3A 同一套环境（production 包 + 挡掉自家服务器的请求 → 本机账号库；测试数据 60 张卡 / 5 套卡组；
3D 窗景在模拟器软件渲染下 gated off）。六张截图（`.tmp-accept-3b/shots/`，不进仓库）：

| # | 截图 | 看什么 |
|---|---|---|
| 1 | `01-duel-seg1-hand.png` | 第 1 段开局：HUD「段 1/6 · 手牌 5 · 废纸篓 0」、底带 5 张手牌（景 / 人 / 人 / 具 / 具）、4 个角色位 + 场景位虚框、**没有金币 / 没有商店键** |
| 2 | `02-duel-placed.png` | 拖卡入位（同一批 action）之后：桌面虚框里 2 角色 + 1 场景、角色身上「道具 2/3」、手牌 0 |
| 3 | `03-duel-trash.png` | **换卡进废纸篓**：同一角色位换第二张 → HUD 废纸篓 1、展开清单「人 沈舟1（划掉）」、手牌 5→3 |
| 4 | `04-duel-gen-no-style.png` | 生成输入：小窗「第 1 段 · 生成这一段」+ 用桌面上的卡 + 提示词 + 报价；**没有风格选择器** |
| 5 | `05-duel-seg6-leaderboard.png` | 第 6 段结束：实时排行榜「第 6/6 段」+ 累计（我 858，同分同名次）；HUD 废纸篓 25 |
| 6 | `06-classic-still-works.png` | 经典对局原样：三张模式卡（4 人 ✓ / 8 人 / 自定义）+ 黄铜主键 + 凭码加入 |

**读数**：`seg1Hud` = 段 1/6、手牌 5、废纸篓 0、`shopKey: false`、`goldText: false`；
换卡后 `trash: 1 / trashNames: ["沈舟1"]`；终局 `hp: [100,100,100,100]`、`gold: [0,0,0,0]`、
`phaseScores: 6`、逐段 `[156,120,120,108,188,166]`、累计 `858 = 逐段和`、`pageErrors: none`。
（完整 JSON 在 `.tmp-accept-3b/readings.json`。）

**没验到的**：真出片那一发（验收机离线、且会花 token；生成小窗只截了 UI，真链路与经典共用同一份
`flowStore.genNode` + `GenSheet`）；服务端联机（见 §9.8）；640×320 一档；3D 桌面在真机 GPU 下的卡位高亮。

## 9.8 服务端 `rules: "duel"` 要接的清单（**本轮不动服务端**）

1. **队列 / 房间**：`config/gameRoom.MODES / QUEUE_MODES / MATCH_SEATS` 加 `duel4` / `duel8`（与
   `match4`/`match8` 分池）；`POST /api/game/queue`、`POST /api/game/rooms`、`rooms/join`、`ready`
   的 body 收 `deck: { id, name, cardCount, hash }`；房间快照 `members[].deck` 回显。
2. **房间开局**：`POST /rooms/:code/start` 的 mode 认 `duel4/duel8`（不能拿 `match4` 代跑：老客户端会进错规则）。
3. **回合引擎**：沿用 `creating / screening / voting / settled` 四态；**跳过事件**（不给 duel 房间出题）、
   **不扣血 / 不淘汰**；`maxRounds = 6`（`scoring.MATCH_PHASES`），第 6 段结算后 `GAME_OVER`。
4. **结算**：`settle` 的 `phaseScores` 用同一份公式（`server/src/services/gameRound.service.js` 的
   `phaseScoresOf` 已经是它，不用改）；duel 分支只要不回 `damages` / `eliminated`，按累计段分出
   `ranking` 与 `winners`（同分规则与 `scoring.matchLeaderboardOf` 一致）。
5. **交片**：`POST .../rounds/entries` 收 `deck` 元数据（展示用，不是安全边界）+ 现有的
   `roles/items`（客户端按本段桌面算）；`cardNames` 上限不变。
6. **能力位**：`GET /api/ark/health` 加 `gameDuel`（老服务端没有 → App 首屏按照经典那套口径隐藏入口 /
   显示「AI 对战」；这一轮主卡始终摆着，点进去开的是本机 AI 局）。
7. **断线重连**：客户端要拿到当前 `round`（已有 `GET rounds/current`）→ 用 `roomCode + playerId + round`
   当种子在本机重发这一段手牌（`drawDuelDraft` 的 rng 注入已经支持）；累计榜读 `phaseScores`。
8. **卡组合法性**：服务端只信元数据，坏卡组回 `BAD_DECK` + 一个原因码（与 `duel/draft.validateDuelDeck`
   的 8 个码同名：empty-deck / count-too-few / count-too-many / duplicate-card / unknown-card /
   unsupported-kind / characters-too-few / scenes-too-few）。
9. **历史 / 回放**：duel 的历史没有 HP / 伤害，只有 6 段 `phaseScores` + 每段作品（`videoUrl` 可空 =
   占位片）；排行榜照着累计段分排。
10. **券**：与经典**同一套**（`gameTickets`），出片那一发照旧扣券 / 扣 token；**不另开"对对碰券"**。

---

## 10. 联机接线（2026-11-29，`feat/duel-matchmaking`）

> 服务端那一半已合并部署（server PR #167，健康端点 `gameDuel: true`，队列 `duel4` / `duel8` 分池）。
> 这一节是 App 侧的接线：**匹配请求、hash、开局分流、能力位、错误码、重连**六件事，外加构建门禁。
> **经典对局的匹配 / 房间 / 规则 / 计分一行都没改**：`findMatch(size)` 仍然只发 `{mode:"match4"|"match8"}`。

### 10.1 匹配请求体（唯一实现 `duel/deckMeta.duelDeckRequestOf`）

「开始匹配」→ `lobbyStore.startDuelSearch` → `api/game/rooms.findDuelMatch(mode, deck)`
→ `POST /api/game/queue`：

```jsonc
{ "mode": "duel4",            // 4 人 = duel4、8 人 = duel8（与 match4/match8 **分池**，不能互代）
  "deck": {
    "id": "deck-abc",         // 必填
    "name": "夜航四人组",
    "cardCount": 42,          // 有效卡（三种卡种）去重后的张数
    "hash": "2f6ac4bc",       // 见 §10.2
    "cardIds": ["c1", "c2"],  // 去重；服务端用它判重复 / 认不出 / hash
    "cards": [{ "id": "c1", "type": "character" }], // 卡种表（服务端没有卡目录）
    "counts": { "character": 3, "scene": 1, "prop": 38 }
  } }
```

- **每一发续队都带 `deck`**（POST 既是续队也是撮合）；只第一发带的话服务端排队行上的卡组会被清成空。
- `cards` 带账号卡库认得出的**每一张**（含背景 / 风格卡）：漏掉它们服务端只能报 `unknown-card`，
  而本地报的是 `unsupported-kind` —— 同一个坏卡组两种说法。它们不计进 `cardCount` / `counts`。
- 经典对局不带这个字段：`findMatch(size)` 的请求体逐字节不变（服务端对经典模式整份忽略 `deck`）。

### 10.2 hash（`duel/deckMeta.deckHashOf`，与服务端 `config/gameDuel.deckHashOf` 逐字节一致）

- 算法：**FNV-1a 32 位**；对**去重、排序后**的卡 id 用 `"\n"` 连接算；输出 8 位小写 hex。
- 排序 ⇒ 同一套卡换顺序 = 同一个 hash；去重 ⇒ 重复卡不参与（重复本身另有 `duplicate-card` 码）。
- 固定用例（服务端代码算出来的，App `check-game-duel` §12 与本文同一张表）：

  | cardIds | hash |
  |---|---|
  | `["c1","c2","c3"]` | `4abcb948` |
  | `["c3","c1","c2","c1"]`（换序 + 重复） | `4abcb948` |
  | `["deck-a-c0","deck-a-c1","deck-a-c2","deck-a-c3"]` | `fbca2875` |
  | `["b","a","a","c"]` | `d5eb74f7` |
  | `[]` | `811c9dc5`（FNV 偏移基数） |

- **跨两端一致性怎么保证**：① 算法逐字节照服务端实现（`Math.imul` 32 位乘法、`>>> 0` 收尾）；
  ② 上面四条固定用例是**拿服务端 `deckHashOf` 实算出来的**，App 侧门禁直接钉住 —— 改算法这一处会红；
  ③ 服务端收到 `hash` + `cardIds` 会**自己再算一遍**，对不上按 `unknown-card` 拒（`BAD_DECK`），
  所以即使哪天两端漂了，症状是匹配被拒而不是"用错卡组开局"；
  ④ 门禁还断言 `hash === deckHashOf(cardIds)`（请求体内部自洽）。
- 服务端只落元数据 `{id,name,cardCount,hash,counts}`，**不存 cardIds**（卡是玩家本机事实，
  快照会回给同屋其他人）。重连靠 id / hash 找回本地那一副，见 §10.6。

### 10.3 开局分流（匹配成功 / 房间开局 / 重连同一判据）

**判据 = 房间的 `rules`**（`room.rules === "duel"`；老服务端没这一位时按模式 `duel4` / `duel8` 补）：

| 分支 | 走的函数 | 为什么 |
|---|---|---|
| duel | `ui/startFromLobby.startDuelOnlineFromLobby` → `game/store.startDuelGame` → `duelGame.createDuelGame` | 6 段 / 每段 5 张手牌 / 无金币 / 无商店 / 无事件 / 无风格 / 不扣血；**一次 `beginRound` 都不调** |
| classic | `ui/startFromLobby.startOnlineFromLobby`（原样） | 经济流程 / 扣血淘汰 / 事件 / 商店全部照旧 |

- 分流点在 `ui/useLobbyOnline`（房间 `playing` 后铺回合那一拍）与 `ui/resumeOnlineGame`（重连），
  两处读同一个 `rules`；**不拿"玩家从哪个入口进来"判**。
- 联机 duel 的 `state.players` 仍用本机 id（`me` / `ai-N`），服务端 userId 只活在 `online.myUserId`；
  **不替真人对手跑 `aiDuelPlay`**（对手在别的设备上交片，本机替他们演只会与 `rounds/entries` 打架）。
- 服务端翻段 → `game/store.beginOnlineRound` 的 duel 分支 → `duelGame.beginOnlineDuelRound`
  （清台 → 段 +1 → 发那 5 张）；**不掉进经典的 `beginOnlineRound`**（发金币 / 刷商店 / 抽事件）。
- 结算：`applyOnlineSettlement` 的 duel 分支只换 `phaseScores` 账本 / 阶段 / 胜者，
  **不写 hp / damage / eliminated**（服务端那三格在 duel 里根本不出现，照经典算会得到 `NaN`）。
- 排行榜关闭：联机 duel **不**在本机 `nextDuelSegment`（段由服务端 `rounds/next` 翻）。

### 10.4 能力位缺失 → 藏掉主卡

- 健康端点 `gameDuel` → `data/serverCaps.gameDuel` + `serverGameDuel()`；
- 判据只有零依赖的 `duel/lobbyGate.duelLobbyCardVisible`：`true` 摆，`false` / `null` **都藏**
  （任务点名"读不到时藏掉主卡，不要点进去报错"）；藏掉时首屏留一句「这台服务器还没开放『创意对对碰』」。
- dev / 离线包（`noServerLayer`）的 `ALL.gameDuel = true`：主卡照摆，进的是**本机 AI 对局**（3B 那条路）。
- `GAME_DUEL=off` 急停时服务端 `gameDuel: false` → 主卡消失；已经在打的 duel 局不受影响。

### 10.5 错误码 → 人话

- `400 BAD_DECK` + 8 个原因码（与 App `DuelDeckIssueCode` 同名）：`duel/duelReasons.duelDeckIssueOfServer`
  1:1 映射到 `DuelDeckIssue`，说人话仍走 `duelDeckIssueText`（服务端回的 `need` / `actual` / `cardIds` 原样用）；
  前缀「服务器说这套卡组不能用：」。只回一个码、没带结构的老版本退 `roomCodeText("BAD_DECK")` 那一句。
- `409 DECK_LOCKED` → 「本局卡组已锁定：这一局用的还是进房时那一套，换组要等下局（或退出这间房重进）」。
- `503 GAME_DUEL_OFF` → 「这台服务器把创意对对碰关掉了：这一轮先玩经典对局」。
- 这三个码加进了 `api/game/rooms.GAME_CODES`（业务码，不能含混成"没连上"）。

### 10.6 重连（`roomCode + playerId + round`）

刷新 / 杀进程回来：`ui/OnlineResumeGate` → `ui/resumeOnlineGame`：

1. `GET /api/game/rooms/:code` → 房间还在、我在成员表、`rules === "duel"`；
2. `GET /api/game/rooms/:code/rounds/current` → 当前 `round` / `phase`（服务端已支持）；
3. 卡组：房间快照 `members[].deck`（只有 `{id,name,cardCount,hash}`）→ 本地 `myDecks()` 按
   **id、再按 hash** 找回同一副（`duel/deckMeta.duelDeckForResume`）。对不上 → **不硬开**：
   底栏说「这一局用的卡组已经不在本机 / 被改过了」，记录清掉，人回大厅；
4. 建局：`startDuelSeed = duelSeedOf(roomCode, playerId)`（**不含 round**：6 段牌是一次抽好的，
   种子随段变就会抽出另一副牌），`resumeRound = round` → `createDuelGame` 后
   `beginOnlineDuelRound` 逐段补到当前段（清台 + 重发那 5 张），再 `roundsStore.begin` 接上服务端回合；
5. 段内状态（展映 / 投票）由 `useOnlineRounds` 的轮询 / SSE 推到本机，不需要客户端另存一份。

> ⚠ 重连只恢复**段与手牌**：这一局已经交过的片、点赞、投票在服务端，本机那一份不重建；
> 桌面（摆到一半的卡）是轻量重连的取舍（与经典同一条：本机事实不落盘）。

### 10.7 构建门禁（`scripts/check-game-duel.mjs` §12）

- **匹配请求体形状**：七个字段名 / 顺序、`cardIds` 去重、`cards` 带卡种（含背景卡让服务端判 unsupported）、
  `cardCount` / `counts` 只算有效卡、空卡组拼不出请求体；
- **hash 与服务端一致**：四条**服务端算出来的**固定用例 + 换序 / 重复 / 8 位小写 hex / 请求体自洽；
- **能力位缺失时主卡隐藏**：`duelLobbyCardVisible(true|false|null)` = `true|false|false`；
- 另加：重连卡组按 id / hash 找回的三个结局，重连种子的确定性，`beginOnlineDuelRound` 与单机逐段推进
  得到同一份手牌、回头 / 超 6 段不动。

`npm run build` / `npm run check:all` 全绿；`check-import-direction` 的零依赖表加入
`duel/deckMeta.ts` 与 `duel/lobbyGate.ts`。

### 10.8 验收记录（模拟器 + 真实服务端）

见本文 §11「联机接线验收」—— 截图与读数在 `.tmp-accept-net/`（不进仓库）。

---

## 11. 联机接线验收（2026-11-29，模拟器 + 已部署服务端）

**环境**：`emulator-5554`（Android 16，864×360 dpr 2.625，横屏）+ 本分支 production debug 包
（`VITE_API_BASE=https://api.ideahubs.org`，健康端点当时 `gameDuel: true`）。
四个**真实服务端账号**（`1129neta/b/c/d`）：a 在模拟器上跑 App（房主），b/c/d 用同一份队列契约
（`POST /api/game/queue {mode:"duel4", deck}`）进同一池。**服务端撮合出真房 `TXZ7BB`（4/4 真人，
`rules:"duel"`）**，a 在房间屏点「开始对局」→ `rounds/start` → 本机 `createDuelGame` → 第 1 段。

> 坦白：**只有 a 这一台 App 进了对局屏**；b/c/d 三个账号只进队列、不跑 App（服务端成员齐 4 人，
> 但另外三端没有客户端画面）。双端同屏（两个 App 同时在段 1）这一轮**没跑到**。

### 11.1 匹配请求体（真机抓包）

CDP `Network.requestWillBeSent` 抓到实际发出的 `POST /api/game/queue`（完整一份在
`.tmp-accept-net/match-request.json`，卡 id 清单已截短）；每一拍续队都带同一份 `deck`：

```jsonc
{ "mode": "duel4",
  "deck": { "id": "6b0cfb74676346e5c8393d6c", "name": "夜航四人组",
            "cardCount": 42, "hash": "f6b53962",
            "cardIds": ["1129net-a-sc-0", "… 共 42 张 …"],
            "cards": [{ "id": "1129net-a-sc-0", "type": "scene" }, "… 共 42 项 …"],
            "counts": { "character": 5, "scene": 3, "prop": 34 } } }
```

服务端回 200 `waiting`（1/4），撮合那一拍回 `matched` + 房号 —— 请求体形状 / hash 与 §10.1–10.2 一致。
另：b/c/d 用同一份 `{mode, deck}`（`hash` 由 App 同一算法算出）进队，三次都 200，说明服务端认这份请求体。

### 11.2 读数和截图（`.tmp-accept-net/shots/`）

| # | 截图 | 读数 |
|---|---|---|
| 1 | `01-duel-matching.png` | 屏 `duelMatch`，标题「正在匹配对手…」，`4 人池：1 / 4 人 · 还差 3 个`，联网点「联机已接通」 |
| 2 | `02-duel-seg1.png` | `mode:"duel"`、`round:1`、`phase:"create"`、**手牌 5**（`scene, role, role, item, item`）、废纸篓 0、金币 0、HP 100；HUD「段 1/6 · 手牌 5 · 废纸篓 0」，**没有金币 / 商店键** |
| 3 | `03-duel-reconnect.png` | 服务端推到第 2 段后 `location.reload()` → 恢复闸按 `roomCode+playerId+round` 重连：`round:2`、手牌 5、废纸篓 5、金币 0；HUD「段 2/6 · 手牌 5 · 废纸篓 5」 |
| 4 | `04-capability-hidden.png` | CDP 把 `GET /api/ark/health` 截成**没有 `gameDuel`** 的一份 → 大厅只剩「经典对局」，`data-lobby-duel-available="0"`、`duelCard:false`、`classicCard:true`，并显示「这台服务器还没开放『创意对对碰』」 |

`readings.json` 关键读数（页面错误 0 条）：`seg1 {round:1, hand:5}` /
`reconnect {round:2, hand:5, trash:5, gold:0}` / `capOff {duelCard:false, classicCard:true}`；
服务端推段用四个账号的 API：entries ×4 → screening → voting → settle → next 全部 200。

### 11.3 本轮没验到的（风险）

- **两个 App 同时进段 1** 没跑到（见上面坦白）；双端段内同步（谁交片 / 谁点赞 / 投票进度）仍需补验。
- 服务端并发撮合有一个抖动窗口：队列行被另一拍回滚成 `waiting`、房间却已经建好 —— 客户端收到
  `ALREADY_IN_ROOM` 后**不能只信 `GET /queue`**。本轮的修法是「按 409 带回的房号读房间快照认房」
  （`lobbyStore.enterDuelRoomByCode`，真机验收就是撞到这个才进房）；服务端那一侧建议另开一条修。
- duel 的在线节拍界面（PhaseBar）复用经典联机那一条，文案仍写「回合 / 开始展映」而不是「段 / 投票」；
  功能键（服务端推进 / 结算）是对的，纯文案待收。
- 段内刷新只恢复段与手牌；桌面摆到一半的卡不恢复（与经典轻量重连同一条取舍）。


---

## 12. 阶段 3C 打磨（2026-11-29，分支 `feat/duel-polish`）

三件已知瑕疵：① duel 的 PhaseBar 仍说「回合 / 开始展映」；② 段内刷新只回到「段 + 手牌」，桌面上的卡丢了；
③ 服务端并发撮合的 409 抖动在 App 侧要收成一处、幂等。

### 12.1 文案：duel 一律「段 N/6 / 展映 / 下一段」，经典一字不动

改法：`ui/PhaseBar.tsx` 的**联机**那一支引入 `duelMode = isDuel(state)`，同一批键与闸只换文案；
段号只从 `duel/duelGame.duelSegmentOf` 读（对对碰回合号就是段号，经典第 3 回合才是第 1 段，两个口径）。

| 位置 | duel 现在说 | 经典 |
|---|---|---|
| PhaseBar · 创作（没交片） | 「第 N/6 段：交片后其他人也能看到——全员交片之后房主才能开始展映」 | 「交片后其他人也能看到：…」 |
| PhaseBar · 创作（已交片） | 「第 N/6 段已交片，等其他人（x/y 已交）」「第 N/6 段：全员都交片了（x/y）」 | 原文 |
| PhaseBar · 结算 | 「第 N/6 段结算完了——段分榜是服务端给的」/「第 N/6 段结算完了」 | 「第 N 回合结算完了——榜与扣血是服务端给的」 |
| PhaseBar · 推进键 | 「➡ 下一段」/「等房主开下一段」 | 「➡ 下一回合」/「等房主开下一回合」 |
| PhaseBar · 结束 | 「6 段打完了：累计段分排名看排行榜」 | 「这一局打完了」 |
| RoundResultPanel（联机结束） | 「共 N/6 段（联机）」 | 「共 N 回合（联机）」 |
| RoundResultPanel（联机结算） | 「📊 第 N/6 段结算（联机）」「你第 X 名」「榜与段分来自服务端」，**不摆扣血 / ❤血 / 出局**（duel 结算行没有这三格） | 原四格全摆 |
| OnlineScreeningPanel | 「服务端这一段还没有收到片子」「一段每人一票赞」 | 「这一回合…」 |
| OnlineVotingPanel | 「这一段没有别人的片子可投（只有你自己）」 | 「这一回合…」 |
| WrapupPanel / WrapupSheet（收尾保存 / 发布） | 「工坊对局 · 第 N 段」「第 N 段 · ❤ … · 🗳 …」 | 「第 N 回合」 |
| LeaderboardWindow | 已是「第 N/6 段」（`duelSegmentOf`，2026-11-29 阶段 3B） | 段号规则不变 |
| GameHud（DuelHud） | 已是「段 N/6 · 手牌 · 废纸篓」，没有「回合」 | 经典 HUD 原样 |
| DuelPanel / DuelHandRail / DuelMatchReady / DuelDeckPreselect / GenSheet | 已是「段」措辞（3B 落地） | — |

**核过但没改的**：
- `labels.phaseName("round-end")` 仍是「回合结算」，但只有经典 HUD 调它（`GameHud` 在 `hud.duel` 时直接返回 `DuelHud`），duel 看不到。
- `MatchHistory` 的回放条 / 「已结算 x/y 回合」仍按回合编号：服务端历史契约 **不带玩法字段**
  （`rounds/history` 的 `round` 是回合号），大厅「最近一局回放」也没有本机对局态可判。
  要对齐得服务端在历史抬头加 `rules`；本轮记为剩余风险。

所有新文案走 lingui 宏，中英都补了（`npm run build` 里的 `lingui extract` + `check-i18n` 绿，en 缺译 0）。

### 12.2 段内刷新恢复桌面（桌面 / 手牌 / 废纸篓三者一致）

**存哪**：`localStorage["ideahub.game.duelTable"]`，一条记录 = `{ roomCode, myUserId, at, seat }`；
`seat` 是这一段的牌桌快照（`duel/tableSnapshot.DuelSeatSnapshot`）：

```ts
{ round, roles: [id|null ×4], scene: id|null,
  items: [{ roleCardId, itemCardId }],        // 道具挂载
  hand: [id…], trash: [id…] }                 // 手牌 / 废纸篓与桌面一起存
```

- **写**：`store.done()` 每拍写一次（摆卡 / 换卡 / 装备 / 拆除 / 下架 / 翻段 / 结算 / 恢复成功都走它）。
  只存桌面不存手牌 / 废纸篓是不行的：这一段里换下 / 拆掉的卡在快照里同时在「废纸篓」与「重放清台」里，
  恢复时必须按快照把多余的手牌剔掉、把废纸篓整份换回来，三者才对得上。
- **读 / 恢复**：`ui/startFromLobby.startDuelOnlineFromLobby` 只读「同房间 + 同账号 + 服务端当前段」那一份，
  交给 `startDuelGame({ resumeSeat })`；后者在 `beginOnlineDuelRound` 重放到当前段之后调
  `restoreDuelSeat`：按**显式卡位**摆角色（不走"第一个空位"）、摆场景、逐条装备道具、按快照重排手牌、
  整份替换废纸篓。
- **严格失败**：快照段号与当前段不符 / 任何一张卡在重连那一局里认不出 / 快照自相矛盾（手牌缺卡）→
  **整份不还原**，保留重发的那一手牌（只 `console.warn`，不拦开局）。半份桌面比空桌面更像"卡丢了"。
- **清**：`onlineResume.clearOnlineResume()`（"这一局不再恢复"的唯一出口）顺手 `clearDuelTable()`；
  `endGame()` 也清。

**降级（重要）**：这是**本机 localStorage** 方案，服务端回合快照本轮**没有**加桌面字段。后果：
- ✅ 同一台设备、同一账号：刷新 / 切后台被回收 / 断线重连 → 桌面、手牌、废纸篓逐位恢复；
- ⚠️ 换设备 / 清 App 数据 / 换账号登录同一间房：段号与手牌仍按 `roomCode+playerId` 种子重放，**桌面是空的**；
- 服务端加字段之后，只需把「读本机快照」换成「读服务端回合快照里的座位数据」，
  `restoreDuelSeat` 的合并逻辑不用动。

**构建期断言**：`scripts/check-game-duel-resume.mjs`（已进 `build` 串）—— 摆 2 角色 + 场景 + 道具 →
打快照 → 同 seed 重建 + `beginOnlineDuelRound(当前段)` → 恢复 → **逐位比对**；第 1 段与第 3 段各一遍，
外加「段号不符 / 卡认不出 / 不是对对碰」四条反例。

### 12.3 409 / 409-with-room：一处处理、幂等、连发两次只开一局

`duel/matchRace.ts`（零依赖，构建期正反例 `scripts/check-game-duel-race.mjs`）：

- `createRoomEntryGate()`：**同一房号同时只跑一发**认房。自己发的那一发与轮询那一拍几乎同时收到 409 时，
  第二发复用第一发的结果 —— 不会 readRoom×2、不会 adopt×2。
- `duelOpenRequired(have, want)`：开局那一拍的幂等判据。`stateOpen && roomCode === 目标房 && myUserId === 我`
  → **不许再 `startDuelGame`**（它会重发手牌 / 清桌面 / 清废纸篓，屏幕上就是"刷新一下重开了一局"）。

接线：
- `lobbyStore.enterDuelRoomByCode` 已进闸，且"这一屏已经在同一间房"直接回 true；
- 新增 `resolveDuelAlreadyInRoom(res, readQueueFirst)`：`startDuelMatch` 与 `pollDuelQueue` 原来各抄一份
  「先读队列、再按房号读快照」的两段代码，现在只走这一处；
- `startFromLobby.startDuelOnlineFromLobby` 用 `duelOpenRequired` 判「已开着这一局」：只补回合会话，
  不再建局；真正建局时才把段内快照一起交给 `startDuelGame`。

**断言读数**（`node scripts/check-game-duel-race.mjs`）：13 条全过 ——
两发同时 409 时 `readRoom` 只跑 **1** 次；同一请求连发两次后 `startDuelGame` 计数 **1**；
不同房号 / 换账号 / 单机局都照常建局。

### 12.4 验收（模拟器 + 真实服务端，2026-11-29）

**环境**：`emulator-5554`（Android 16，864×360 dpr 2.625，横屏）+ 本分支 production debug 包
（`VITE_API_BASE=https://api.ideahubs.org`；健康端点 `gameDuel: true`）。四个真实服务端账号
（`1129neta/b/c/d`）：a 在模拟器上跑 App，b/c/d 用队列契约进同一池，服务端撮合出真房
（本轮 `XMSPCA`，4/4 真人，`rules:"duel"`），房主是 a。截图与读数在 `.tmp-polish-accept/`
（不进仓库；另有一份在 `../_agent98_evidence/`）。

| # | 截图 | 读数 |
|---|---|---|
| 1 | `01-duel-phasebar.png` | PhaseBar：「第 1/6 段：交片后其他人也能看到——全员交片之后房主才能开始展映」+「▶ 开始展映」；HUD「段 1/6 · 手牌 5 · 废纸篓 0」 |
| 2 | `02-table-three-cards.png` | 桌面摆好 2 角色 + 1 场景 + 挂 1 道具（「2 角色 / 1 场景 / 1 道具」），手牌 1、废纸篓 0 |
| 3 | `03-after-refresh.png` | `location.reload()` 后同一屏：角色位 / 场景位 / 道具挂载 / 手牌 / 废纸篓**逐位一致**（`allEqual: true`，见下） |
| 4 | `04-classic-phasebar.png` | 经典单机事件回合收尾：HUD「回合 1/8」、PhaseBar「第 1 回合（事件回合）结束——回桌面，进下一回合」+「➡ 下一回合」——经典一字未动 |
| 5 | `05-409-enter.png` | 真 409 `ALREADY_IN_ROOM` + 房号 `XMSPCA` → `pollDuelQueue(true)` 走 `resolveDuelAlreadyInRoom`：`out: "matched"`、`screen: "room"`、`room: "XMSPCA"`（409 兜底后直接进局） |

**刷新前后逐位比对**（`readings.json` 的 `before` / `after` / `diffs`）：

```
roles  ["1129net-a-ch-2","1129net-a-ch-0",null,null]  → 同左
scene  "1129net-a-sc-0"                                → 同左
items  ["1129net-a-ch-2<-1129net-a-pr-25"]             → 同左
hand   ["1129net-a-pr-23"]                             → 同左
trash  []                                              → 同左
diffSummary: { allEqual: true, round: [1,1],
               slotCount: { roles: [2,2], scene: [1,1], items: [1,1] } }
```

刷新前的 `localStorage["ideahub.game.duelTable"]` 与屏幕上一致（`readings.beforeStored`：
同房间 `XMSPCA` / 同 userId / `round:1` / 同五个字段）；页面错误 0 条。

**409 读数**：直接对 `POST /api/game/queue` 发一发（a 已在房里）→ `409 ALREADY_IN_ROOM` +
`roomCode:"XMSPCA"`；把大厅放回 `duelMatch` 后调 `pollDuelQueue(true)` → `out:"matched"`、
`screen:"room"`、`room:"XMSPCA"`，**没有重复开局**（回合会话仍是同一份）。构建期断言见 §12.3。

**没验到的**：真机 `3C15CJ00C8V00000` 在会话开始时还在 `adb devices` 里，验收跑到这一步时已掉线
（`adb -s 3C15CJ00C8V00000` 回 `device not found`）—— 所以真机这轮**没测**，四账号联机验收只在模拟器完成；
"两个 App 同屏"仍没跑到（与 §11.3 同一条）。

---

## 13. 跨设备恢复（桌面写进服务端 `seatTable`，2026-11-30）

> 服务端正本：ideahub-server PR **#168**（已 merge，main push 即部署）与它的 `docs/api-contract.md`
> 「工坊对局：创意对对碰」的**段内桌面快照**一节。这一节只记 App 侧这一半。

### 13.1 一句话

§12.2 的桌面只在本机 `localStorage`：同一台设备刷新能救，**换设备 / 清 App 数据救不回来**。
服务端现在存「本人这一段摆上桌的卡」；App 把读的优先级换成**服务端 > 本机 > 空桌**，
写的地方从"一个 localStorage"变成"本机 + 服务端两条路"。

### 13.2 契约（App 只认这几样）

```json
"seatTable": { "round": 2, "roles": ["ch-2","ch-0",null,null],
               "scene": "sc-0", "items": [ { "roleCardId": "ch-2", "itemCardId": "pr-25" } ] }
```

| 方向 | 位置 | 说明 |
|---|---|---|
| 写 | `PUT /api/game/rooms/:code/rounds/seat-table` body `{ seatTable }` | **整份覆盖**；`null` = 清空；段号必须是当前段，否则 `409 STALE_TABLE`；经典房 `409 NOT_DUEL`；没开回合 `404 ROUND_NOT_FOUND` |
| 写 | `POST …/rounds/entries` body 里可选 `seatTable` | 与交片**同一次原子写**；不带这一格 = 库里的不动；经典房整份忽略 |
| 读 | `GET /rooms/:code` 与 `GET …/rounds/current`（及交片 / 点赞 / 投票 / 阶段回包） | duel 房多一格 `seatTable`，**只有本人有值**（他人 / 观众是 null）；经典房**不出现这个键** |

形状与 App `DuelSeatSnapshot` 的桌面部分**逐字一致**，两边共用 `duel/seatTable.DuelSeatTable`
（本机存档 `DuelSeatSnapshot extends DuelSeatTable`，多带 `hand` / `trash` —— 那两样服务端不存、也不抽牌）。

### 13.3 App 侧四件事

1. **写：节流上报 + 交片内联**（`duel/seatSync.ts` / `duel/seatUploader.ts`）
   - `store.done()` 每一拍照旧写本机存档（`tableStorage`），**同一拍**再 `seatSync.publish`
     —— 摆卡 / 换卡 / 装备 / 拆除 / 下架 / 翻段 / 恢复成功都走这一处，漏一处就是那一处之后桌面少一张；
   - **400ms 尾部去抖**：拖动一次卡连打的好几拍合成**一条** `PUT`（整份覆盖，中间态没有价值）；
     内容与上一次成功那一份相同 → 不发（点赞 / 结算这类动作也会走 `done()`）；
     请求**串行**发（两条同时在飞时后发的可能先到，整份覆盖谁后到谁赢）；
   - 交片时 `ui/entryPayload.ts` 把这一桌卡**内联**进 `POST …/rounds/entries`（同一份翻译：
     `duelSeatTableFromPlayer`），`roundsStore.submit` 同时在开头丢掉还压着的那一条 PUT
     （`seatSync.settle`）—— 同一次事实不发两趟；
   - 错误策略（任务口径）：`409 STALE_TABLE` **静默**（已翻段，这一发本来就该被丢，不弹错、不重试、不写日志）；
     `409 NOT_DUEL` **只 warn 一次**、之后这一局不再发；其它 4xx/5xx/断网不阻塞游戏、不重试，
     下一次摆卡自然把最新桌面再发一遍（成功之前不记 `lastSent`）。
2. **读：服务端优先，本机兜底，两边都没有 = 空桌**（`duel/seatTable.duelResumeSeatOf`，唯一判据）
   - 重连两发（房间 + 回合快照）里取**回合快照的 `seatTable`**，房间那一份兜底（两发并发读，谁先到都能拿到）；
   - 服务端那一份要过三道闸才用：**段号 = 当前段** + **卡都在本人卡组 / 保底卡里**
     （`duelSeatTableInDeck`；保底卡 `duel.fallback.*` 与 `#n` 实例 id 也算合法）+
     **不是"服务端空桌 + 本机有卡"**。任何一道不过 → 整份不用；
   - ★ 第三道闸为什么必需：开局那一拍会把"段首空桌"写进服务端（`done()` 每拍都写）。
     断网摆卡时那几发 PUT 上不去，服务端就停在这张空桌上；只看"服务端有合法值就优先"的话，
     重连会被段首空桌覆盖成空桌 —— 本机有卡说明摆过、这一份一定更近，所以取本机
     （`isDuelSeatTableEmpty`）。反过来"服务端清空了桌面、本机还留着卡"不会走到这里：
     清空那一拍本机也写成了空桌；
   - 退回本机存档的条件与"服务端没有"是同一件事：`null` / 段号不符 / 卡组认不出 / 老服务端没有这一位 /
     读那一发失败（`resumeOnlineGame` 的 `pending` 不删记录，下次再试）；
   - 两边都没有 → 空桌（不猜、不伪造）。
3. **恢复：只摆桌面那一份**（`tableSnapshot.restoreDuelSeatTable`）
   - 重连照旧 `createDuelGame(同 seed)` → `beginOnlineDuelRound(服务端当前段)`（发这一段的 5 张手牌、桌面空着）；
   - 服务端那一份**只摆角色 / 场景 / 道具**（按显式卡位）；手牌就是重发那一手（摆上桌的卡从背包里少掉）；
   - 卡必须都在重连这一手牌里才摆得上去：认不全 / 段号不符 / 同一张卡出现两次 → **整份不还原**（保留空桌），
     与 `restoreDuelSeat` 同一条"半份桌面比没桌面更像卡丢了"。
4. **本机存档那条路一个字没改**：同一台设备刷新仍走 `restoreDuelSeat`（桌面 + 手牌 + 废纸篓三者逐位一致）；
   两条恢复的分工只在"服务端那一份没有手牌 / 废纸篓"这一点上。

### 13.4 构建期门禁（`scripts/check-game-duel-seat.mjs`，已进 `build` 串）

`node scripts/check-game-duel-seat.mjs` → **73 条正例 + 13 条反例全过**，把整条链跑一遍：

- **形状**：与服务端 `parseSeatTable` 同一口径（4 格角色位 / 空位三种写法 / 缺 items = [] / 六种坏形状）；
- **卡组闸**：卡组里的卡过、保底卡（含 `#n`）过、陌生卡 / 陌生道具整份不认；
- **读取优先级**：服务端有合法值 → 用服务端（本机那份不覆盖它）；服务端 null / 段号不符 / 卡不在卡组 → 本机；
  服务端段首空桌 + 本机有卡 → 本机；两边都空 / 本机也过期 → 空桌；
- **恢复**：第 1 段服务端快照 → 同 seed 重建 → 角色位 / 场景 / 道具逐位一致；手牌 = 重发那一手 - 摆上桌的卡；
  段号不符 / 认不出的卡 / 同一张卡两格 / 卡在卡组但不在这一手 → 四条反例；
- **去抖**：同一段连续 5 次摆卡 = **1 个去抖计时器、1 条 PUT**（发的是最后那一份）；第二波 5 次再 1 条；
  同一份内容重复 `publish` 不发；
- **错误策略**：`STALE_TABLE` 不抛、不 warn、不停发；`NOT_DUEL` 只 warn 一次且之后一条不发；
  断网失败不记 `lastSent` → 下一次摆卡把同一份再发；
- **交片内联**：`settle(roomCode)` 丢掉压着的那一条，别的房间不受影响；
- **接线源码断言**：写端点路径 / 两处快照解析 / 交片体可选 `seatTable` / `startFromLobby` 的
  `round.seatTable ?? remote.seatTable` / `store.done` 两路都写。
- 零依赖表新增 `duel/seatTable.ts` 与 `duel/seatSync.ts`（`api` 层的两个快照解析值引用前者的形状校验）。

### 13.5 验收（模拟器 + 已部署服务端，2026-11-30）

**环境**：`emulator-5554`（Android 16，864×360 CSS / dpr 2.625，横屏）+ 本分支 production debug 包
（`.env.production` 的 `VITE_API_BASE=https://api.ideahubs.org`，versionName `2.86-debug` / versionCode `98`）。
四个真实服务端账号（`1129neta/b/c/d`）：a 在模拟器上跑 App（房主），b/c/d 用队列契约进同一池，
服务端撮合出真房（4/4 真人）。同一个脚本跑了两轮、各开一间真房（`5CCMU4` / `LT9FGG`），三个场景两轮都过；
截图与读数在 `.tmp-seat-accept/`（不进仓库）。**A/B 的截图来自后一轮，C 的 409 读数引的是拿到它的那一轮。**

驱动方式与玩家同一批代码：本机用 `window.__game`（`gsAcceptDebug=1` 的验收钩子）调 store action
（摆卡 / 装备 / 拆装与拖拽走的是同一批 `done()`）；服务端那一半用 4 个真账号的 API 推进回合。

| 场景 | 做法 | 读数 |
|---|---|---|
| **A 清 App 数据** | 第 1 段摆 2 角色 + 1 场景 + 2 道具 → `pm clear`（清完本机牌桌记录确认不存在：`localBefore: null`）→ 只补回「联机恢复记录」→ reload | 服务端 `seatTable` 恢复出 `roles:["1129net-a-ch-0","1129net-a-ch-1",null,null]` / `scene:"1129net-a-sc-0"` / 道具有 2 件，与清数据前逐位一致；恢复那一拍本机存档被补写 |
| **B 断网兜底** | 拦掉写桌面那一发（CDP 把 PUT 打成 Network 失败）→ 5 次连续摆卡 → reload | 服务端只有段首空桌（`{roles:[null×4], scene:null, items:[]}`）→ 重连落回本机存档：2 角色 + 1 场景 + 2 道具逐位恢复 |
| **C 翻段** | 服务端（4 账号 API）交片 → 展映 → 投票 → 结算 → 下一段；客户端轮询从翻段前被按住 → 本机仍按第 1 段再写一次桌面 | `PUT` → **409 `STALE_TABLE`**（回包正文 code 确认）；`rejection: null`、无 `role=alert`、无桌面快照日志；放行后本机跟到第 2 段、桌面为空（`roles` 全空 / 手牌 5） |
| **去抖** | B 里那 5 次摆卡（2 角色 + 1 场景 + 2 道具，5 次 `done()`） | **1 条 PUT**（400ms 尾部去抖，发的是最后那一份）；第 2 段再摆 4 次 → 1 条 PUT |

**四张截图**（`.tmp-seat-accept/shots/`）：

1. `01-a-restored-after-clear.png` —— 清 App 数据后重连：HUD「段 1/6 · 手牌 0」，桌面 2 角色 + 1 场景 + 2 道具；
2. `02-b-local-fallback.png` —— 断网摆的桌面在本机存档兜底下恢复（服务端只有段首空桌）；
3. `03-c-stale-ignored.png` —— 翻段之后本机跟到新的一段：HUD「段 5/6 · 手牌 5」、桌面为空、没有任何错误提示
   （同一脚本连续抢翻段的末段；409 那一拍本身没有弹层，见上表读数）；
4. `04-put-throttle.png` —— 上报请求数证据：整个验收里每一条写桌面 PUT 的请求体与结果
   （B 的 5 次连续摆卡 = 1 条 PUT，被打成 Network 失败）。

**⚠ 环境上的坑（如实记）**：模拟器 WebView 在反复 `pm clear` + 冷启动之后会偶发"App 内请求全超时、
页面里同一发请求却 200"（`[account] 服务器不可达` → 启动页停在"正在确认登录状态…"），
把模拟器**冷重启**一次就恢复。验收脚本因此带了两处兜底（reload 前预热连接；冷启动等 90 秒、不打断账号层自愈）。
这是模拟器环境的问题，与本轮改动无关（同一台机上第一次跑就正常，同一条链重复跑两次都过）。

### 13.6 没做的 / 风险

- **手牌 / 废纸篓不跨设备**：服务端不存、也不抽牌（契约原文）。跨设备恢复后手牌 = 重连重发的那一手，
  这一段里被换下 / 拆掉的卡会回到手上（同一台设备刷新仍走本机存档，三者逐位一致）。
- **桌面仍以"本机事实"为前提**：服务端只保证"这个人 / 这一副卡组 / 这一段"的那一份
  （卡组指纹与段号不符读回 `null`）；"这张卡是不是我这副牌的"只有 App 判（`duelSeatTableInDeck`）。
- **写入不判阶段**：服务端接受展映 / 投票阶段写桌面（只给本人读、不影响计分）；App 只在桌面有变化时发。
- **占位片交片的联机那一支**（2026-12-01 已修，见 §14.1）：`ui/DuelPanel` 的「用占位片交片」原来只写本机、
  **没有**调 `roundsStore.submit` —— 联机时服务端 `entries` 永远是 0，房间停在 creating；现在与经典
  `CreatePanel` 同一条路（本机 + 服务端），失败给「提交失败，点此重试」。
- **"服务端空桌 + 本机有卡 → 本机"的边界**：同一账号在两台设备上同时打同一局、且其中一台刚把桌面清空时，
  另一台带旧卡的存档会盖过服务端的空桌（一台设备 / 顺序切换的常见路径不受影响：清空那一拍本机也写空桌）。

---

## 14. 2026-12-01 双端验收的三件修复（分支 `feat/duel-submit-fix`）

验收基线：生产 API + `emulator-5554`（A=e2e-duel-a）/ `emulator-5556`（B=e2e-duel-b）两端同一个 debug 包，
duel4 房 `3XJVDE`，第 3/4 席是只看 API 的 e2e 机器人（`e2e-duel-c107` / `e2e-duel-d107`；匹配模式要 4 席、
不能 2 人开）。**两端交片只点 UI 的「用占位片交片」**，阶段推进 / 机器人交片 / 赞票走服务端契约 API。
全程 0 张券消耗（验收前后 A/B `spent:0 used:0 left:6`），未真出片。读数与截图在本机
`_duel_evidence/agent107/`（不进仓库）。

### 14.1 🔴 联机占位片交片真的提交（阻塞级）

**根因**：`ui/DuelPanel` 的「用占位片交片」只调 `useGame.saveEntry()`（只写本机），联机时没有
`roundsStore.submit` —— 服务端 `entries` 永远是 0，房间停在 `creating`，展映开不了。经典 `ui/CreatePanel`
一直是对的（本机 + `submit(entryPayloadOf(view, prompt))` + 成功后 `markOnlineSubmitted`），对对照着接上。

**改法**（`ui/DuelPanel.tsx`）：

- 先 `saveEntry()`（单机的展映 / 结算也要它），`if (!online) return;` —— **单机对对碰与经典局行为一个字节没变**；
- 联机：`useRounds.submit(entryPayloadOf(view, prompt))`，**成功才** `markOnlineSubmitted()`（清本机待交、弹
  「已交片，等其他人」）；提交中按钮灰掉；
- **失败不静默**（铁律八）：`submit` 回 false 或真抛 → 提示词下方一颗红色「提交失败，点此重试」
  （`data-duel-submit-retry`，`role=alert`），点它重走同一发（本机那条已写进去，只重发服务端那一半）。

**验收**（6 段，每段两端都点 UI）：服务端每段 `entries=4 / allSubmitted=true / 4 条 placeholder=true`，
阶段逐段 `creating→screening→voting→settled`，6 段后 `next` 回 409 `GAME_OVER`（winners=[A]）；累计
888 / 696 / 600 / 600。第 2 段用 CDP `Fetch` 把 `POST …/rounds/entries` 打成网络失败：界面出现
「提交失败，点此重试」、服务端 entries 为空；放开后点重试 → entries 落库。截图：占位片交片成功
（房间推进到展映）、失败 + 重试提示。

### 14.2 废纸篓顺序刷新后不再洗牌

**根因**：重连优先用服务端那份桌面（服务端不存手牌 / 废纸篓），废纸篓由 `createDuelGame` +
`beginOnlineDuelRound` **重放清台**重建；`clearBoardToDiscard` 的顺序是「手牌 → 角色位 → 场景位 → 装备」，
取决于卡当时在手里还是桌上，与玩家当时真正下架 / 清台的顺序不同 —— 同一堆卡、两种排列。

**改法**：`duelGame.stableDiscardOrder`（**按卡片实例 id 升序**，`<`/`>` 代码元序、不用
`localeCompare`）作为唯一稳定顺序：`discardCards`、`clearBoardToDiscard` 两个写入口 + `restoreDuelSeat`
恢复（老存档顺手归一）都过它。服务端拿不回"进篓时间"，顺序按 id 定死之后**现玩 / 重放 / 本机存档 /
服务端桌面四条路给出同一个排列**，刷新前后逐项一致。只换顺序、不增删（废纸篓只进不出）。

**验收**：第 3 段 create（10 张）打开清单记录 → reload → 自动恢复到同一段 → 再记录：`idsEqual:true`、
`domEqual:true`、`sortedByInstanceId:true`；刷新前后前 8 项逐项相同。截图：刷新前 / 刷新后对照。

### 14.3 结束态胜者卡

**根因**：`GameLayer` 的结束屏一直写着 `!duelMode && <RoundResultPanel />` —— 对对碰的 over 没有任何
结果块，屏幕上只剩阶段条一句「6 段打完了…」。

**改法**：新增 `ui/DuelWinnerCard`（duel + `phase === "over"` 才挂）。数据**不自己算**：与实时排行榜
共用 `view.leaderboardViewOf`（同一本 `phaseScores` 账、同一套竞赛名次）—— 第 1 名 + 累计段分 +
「🏁 本局结束」；并列判据是 `rank === 1` 有多人，>1 写「并列第 1」。UI 沿用对局 A/B/C：不铺面板底，
只靠 1px 铜线（`.game-seam`）+ 衬线标题（`.lobby-serif`）+ 名次印（`.game-seal`）+ 累计分铜牌
（`.game-plate`）。经典结束屏仍是 `RoundResultPanel`，一个字没动。

**验收**：6/6 段后两端胜者卡文本一致 `1 🏁 本局结束 第 1 名 e2e-duel-a 888 累计段分`，888 = 实时排行榜
第 1 行的累计分；`next` 的 `GAME_OVER` winners 与卡上名字一致。并列分支本次没有实跑（需要两账号同分），
由 `check-game-matchflow` 源码断言钉住。

### 14.4 构建期断言 / 门禁

- `scripts/check-game-duel-resume.mjs` 新增第 4 节：服务端桌面优先重连时，重放重建的废纸篓顺序与刷新前
  **逐项一致**，且就是实例 id 升序（修前这条会红）。
- `scripts/check-game-matchflow.mjs` 新增：占位片真的 `submit + entryPayloadOf`、成功才
  `markOnlineSubmitted`、失败有「提交失败，点此重试」、单机 `if (!online) return;`、经典 `CreatePanel`
  原样、duel over 挂胜者卡 / 经典仍挂 `RoundResultPanel`、胜者卡与排行榜同取数且并列写「并列第 1」、
  两个废纸篓写入口都过 `stableDiscardOrder`。
- `npm run build` + `npm run check:all` 绿；新文案中英都补了（`lingui extract` + `check-i18n` 绿）。

### 14.5 剩余风险

- 废纸篓清单是**实例 id 序**，不再等于"进篓先后"（服务端不存垃圾篓、重放拿不回时间）。要时间序必须
  服务端把 `trash` 也落库；本轮按验收要求选了不依赖服务端改造的稳定序。
- 胜者卡没有账本（老服务端 / 房间没有 `phaseScores`）时整块不摆——与实时排行榜同一道闸，不伪造分数。
- 本次未验：真机、`duel8`、iOS、并列胜者卡的实跑（仅源码断言）。
