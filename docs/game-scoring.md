# 对局计分链（投票 / 点赞 / 6 段 × 10 秒 / 利息 / 实时排行）

> 2026-11-28，分支 `feat/game-scoring-chain`，基线 `main f4e72f9a`。
> 主人规格：每阶段一段**固定 10 秒**视频、共 **6 个阶段**（每人 60 秒）；屏幕渐黑切到投票/点赞全屏页，
> 轮流播放每人的段；点赞与投票（不能赞/投自己、投票一人一票）；段分 = 基础分 + 点名人物卡 + 道具卡 +
> 点赞 + 投票；每阶段回桌面按金币发利息；全员表态后弹实时排行榜小窗，关闭回桌面进下一阶段。

> **现行规则（2026-12-18）**：单机为 8 回合（第 1、2 回合事件，后 6 回合出片）；联机经典仍由 server 在第 2/4/6 回合结算后发事件，且没有 8 回合硬上限。该差异暂按主人确认保留，产品是否对齐待决。本文早期 §7.4/§9 中“PR #164 未合并”的状态已过时，#164 已部署。

这一轮把**计分、利息、投票合法性**收成一份零依赖纯函数模块
[`src/studio/game/scoring.ts`](../src/studio/game/scoring.ts)，
规则层（[`rules.ts`](../src/studio/game/rules.ts)）与界面（[`view.ts`](../src/studio/game/view.ts)、
`ui/ScoringVoteStage.tsx`、`ui/LeaderboardWindow.tsx`）都只调用它；构建里
[`scripts/check-game-scoring.mjs`](../scripts/check-game-scoring.mjs) 直接 import 这一份跑 **200 条**正反例。

---

## 1. 段分公式（每项系数与为什么这么定）

每段：

```
段分 = 基础 100
     + 20 × 桌上参与本段的人物卡数
     +  6 × 被点名人物卡上携带的道具卡数
     +  4 × 这一段收到的点赞数
     + 12 × 这一段收到的投票数
```

一局 = 6 段段分相加：

```
一局总分 = Σ_{阶段=1..6} 段分
```

系数按 4 人桌、4 个角色位、每角色最多 3 张道具的上限推：

| 项 | 系数 | 这一段最多 | 为什么 |
|---|---|---|---|
| 基础分 | 100 | 100 | 交了片就有一份底分（空镜不归零，但后面四项会让它垫底） |
| 人物卡 | 20 / 张 | 4 张 = 80 | 主人点名"桌上参与本段的人物卡越多分越高"；人物是段子的主体，但单项不超过基础分 |
| 道具卡 | 6 / 张 | 12 张 = 72 | 主人点名"被点名人物卡上携带的道具卡越多加分越多"；满配仍**低于** 4 张人物卡的 80，堆道具压不过点名人物 |
| 点赞 | 4 / 个 | 3 人 = 12（不能赞自己） | 热度是轻评价；每人每条只能赞一次 |
| 投票 | 12 / 票 | 3 票 = 36（不能投自己） | 主人点名"投一票权重 > 点赞"；一票 = 三个赞，专业评价能翻盘 |

为什么是**线性**而不是对数：4 个角色位、每角色最多 3 张道具的上限很小（4 / 12），线性不会失控；
而"多一张卡多 20 分"是玩家在屏上能心算的口径（对数分解释不清）。以后卡位变多要引入递减时，只改
`scoring.ts` 的系数与这一段公式，界面里的"段分预览"（同一份 `segmentScoreOf`）与结算账本自动跟着变。

**特别地：投票 / 点赞是在一段的**作品**上，不在人对上**：这一段拿到的赞票只加到这一段的段分；
最终排行 = 6 段相加，所以"这一期没发挥好"不会把前几期吃掉。

## 2. 利息与边界

每阶段回到桌面时，按**发放之前**的金币发利息：

```
利息 = min(5, floor(金币 / 10))
```

| 金币 | 0~9 | 10~19 | 20~29 | 30~39 | 40~49 | ≥50 |
|---|---|---|---|---|---|---|
| 利息 | 0 | 1 | 2 | 3 | 4 | 5（上限） |

- 逐格边界（9 / 10 / 19 / 20 / 29 / 30 / 39 / 40 / 49 / 50 / 51 / 100、负数、NaN、19.9）在
  `check-game-scoring.mjs` 第 5 段逐条钉着；`rules.interestFor` 只是转发 `scoring.interestOf`，两处不会漂。
- 利息是既有回合收入的一项（`rules.incomeFor` = 基础 5 + 利息 + 连胜/连败），这一轮**没有改经济数值**，
  只把"每阶段发一次 + 一句可见提示"做到位：关闭排行榜 → 下一期开张那一拍发钱，底部黄铜提示条写
  `本阶段利息 +N 金 · 金币 X → Y（本期收入 +T）`，停 6 秒（普通轻提示 2.8 秒）。
- 第 1 期开局 4 金没有利息，所以第一条提示会出现在**第 4 期开张**（第 3 期结算后金币 14 → 利息 1）。
  这是按"发钱前金币"算的自然结果，不是漏发（第 1/2 期开张时金币分别只有 4 / 9）。

## 3. 投票 / 点赞合法性怎么保证

**一份纯函数，两个消费者**：

- `scoring.likeRejectionOf({ viewerId, ownerId, phase, entryExists, likedBy })`
  → `wrong-phase / entry-not-found / self-like / entry-already-liked`；
- `scoring.voteRejectionOf({ viewerId, ownerId, phase, entryExists, spoken })`
  → `wrong-phase / entry-not-found / self-vote / already-voted`（`spoken` = 投过**或**弃过权）。

规则层 [rules.likeEntry / rules.voteEntry](../src/studio/game/rules.ts) 不再自己写 if，直接把
`scoring` 的原因码当 `RuleFailure.reason` 交出去（`reasons.ts` 说人话：新加的那句是
「不能给自己的片子点赞——点别人的一条」）。界面的禁用态走同一份判据的 UI 版：
`scoring.likeStateOf` / `voteStateOf` → `view.scoringViewOf` → 投票页按钮。所以：

- **不能投自己 / 不能赞自己**：自己那条的 ♥ / ◆ 都是 `disabled`，卡上写明「这是你自己的段：可以看，不能赞、不能投」；
- **一人一票**：投过之后所有 ◆ 变「已投过（一人一票）」/「已投这一条 ◆」，再点被 rules 拒 `already-voted`；
- **一条只能赞一次**：点过变「已点赞 ♥」，再点拒 `entry-already-liked`；
- **展映 / 投票两个阶段**：点赞两个阶段都能点（投票页同屏），投票只在 `voting` 阶段；`◆` 在展映阶段
  是禁用态并写明「进入投票后才能投」——不是"灰着不说话"。

AI 那边：`bots.aiLikes` 先滤掉自己那条（否则 `toScreening` 会撞 `self-like` 把整局停住）；
`bots.aiVote` 本来就只挑别人。规则侧有没有后门？检查脚本里跑了一整局 2 人 × 6 期，每人每期
互相赞投，段分恒 116、账本 6 条、每人 60 秒，最终排行两人同分同名次。

## 4. 10 秒 / 6 段怎么落地

- **唯一出处**：`scoring.SEGMENT_SECONDS = 10`、`scoring.MATCH_PHASES = 6`、
  `scoring.MATCH_SECONDS = 60`；`rules.VIDEO_SECONDS = SEGMENT_SECONDS`、`rules.MAX_ROUNDS = MATCH_PHASES`。
- **生成**：`game/gen.ts` 的 `gameSegmentSpec` 从写死的 `durationSec: 5` 改成 `durationSec: VIDEO_SECONDS`
  —— 真出片那一发按 10 秒下单（档位时长上限允许 10 秒）；占位片也按 10 秒播。
- **播放**：投票页每段进度条按 10 秒走；真出片 `<video>` 的 `onEnded` 自动切下一条，占位片 10 秒到点自动切。
- **计分**：账本里的秒数**钉死 10**（`phaseScoreOf` 不看实测 10.04 秒），6 期合计严格 60 秒；
  `entry.seconds` 仍记实测值供播放器用。
- **规则上限**：`MAX_ROUNDS` 现在是 **8**（2026-11-28 第二轮：第 1、2 回合是纯事件回合，第 3~8 回合出片
  6 段；见下面第 10 节）。**段数仍然只由 `MATCH_PHASES = 6` 决定**，回合数与段数是两个数：
  `rules.MAX_ROUNDS = EVENT_ROUNDS.length + MATCH_PHASES = 2 + 6 = 8`。HUD 的回合刻度读 `MAX_ROUNDS`，
  所以显示 `1/8 … 8/8`；排行榜 / 投票页念的是**段号**（`rules.segmentNoOf`，第 X / 6 段）。
- 上一轮（6 回合版）的"第 2/4 回合结算后出事件"已经删掉：结算不再抽事件，事件整回合独立。
- 为什么可以改 8→6 再回到 8：主人第一轮把"一局 6 段 × 10 秒 = 60 秒"钉成规格（段数不回头）；
  第二轮要的是**8 个回合**的节奏（前两回合走事件），所以加回的是**回合**，不是段 —— 6 段规格原样。

## 5. 界面

### 5.1 投票 / 点赞全屏页（`ui/ScoringVoteStage.tsx`）

- 进入流程机的 `voting` 格时**整屏挂载**（z-40）。先是 400 ms 的**渐黑幕**（黑色 0→1），
  黑稳后才挂内容；内容入场复用对局内既有的 `ingame-rise` 160 ms 淡入（`prefers-reduced-motion` 时不做过渡）。
- 全屏顺序播放：`rules.screeningOrderOf`（上一期名次倒序）；`◀ / ⏸ / ▶ 下一条` + 排片点 + 10 秒进度条。
- 两个动作同屏：`♥ 点赞这一条` / `◆ 投这一条`；段分预览把五项系数逐项摆出来
  （`100 + 2×20 + 1×6 + 2×4 + 1×12 = 172`），与结算写账本是同一个函数。
- 阶段推进两颗键：展映 → `◆ 进入投票`（AI 的票在这一拍投完）；投票 → `📊 看排行榜`（`store.finishScoring`
  → 必要时 enterVoting → settle）。自己那条两个键都是禁用态，并写明原因。

### 5.2 实时排行榜小窗（`ui/LeaderboardWindow.tsx`）

- 由 `store.leaderboardOpen` 一个布尔控制：结算（单机 / 联机）按账本置真，`nextRound` / `dismissLeaderboard` 置假。
  **弹不弹的判据只有一处**：`phaseLedger.leaderboardPhasesOf(state.phaseScores)`（联机那一节见 §7.3）。
- 显示：名次 / 谁 / 本段人物与道具数 / 累计赞票 / **本段 +N** / **累计段分**；同分同名次，
  显示顺序按票 → 赞 → 座位定死。数据只来自 `state.phaseScores` 账本（`view.leaderboardViewOf` 现算），
  不另存一份总分。
- 关闭：单机 `round-end` → `dismissLeaderboard` 调 `nextRound` 并发利息提示，然后把商店收起一次
  （主人规格"关闭回桌面"）；`event` / `over` → 只关小窗（下面就是事件屏 / 结束屏）。
  联机 → **只收窗**：回合由服务端推进，客户端不能自己 `nextRound`（见 §7.3）。

## 6. 验收（模拟器 emulator-5554）

> 设备：`sdk_gphone64_x86_64` / Android 16 / 横屏；`innerWidth×innerHeight = 864×360`、dpr 2.625。
> 整局用调试口 `window.__game` 驱动（`gsAcceptDebug=1` 的包才有；不是产品入口），每一步都从页面读回 state。
> 截图在 `.tmp-score/shots/`（**不进仓库**，验收目录整体被 gitignore 之类挡在外面）。

### 6.1 六张截图（+ 最终排行一张）

| # | 文件 | 截的是什么 | 页面上读到的关键状态 |
|---|---|---|---|
| 1 | `01-vote-stage.png` | 投票/点赞页，正播对手 A 的段 | `第 1 / 6 期`、`2 / 4`、段分 `100 + 2×20 + 0×6 + 1×4 + 0×12 = 144`；`◆` 禁用（展映中） |
| 2 | `02-liked.png` | 给对手 A 点赞之后 | `♥` 计数 1→2、按钮变「已点赞 ♥」、段分 144→148 |
| 3 | `03-voted.png` | 进入投票、投给对手 A 之后 | 按钮「已点赞 ♥ / 已投这一条 ◆」、段分 172、主键变「📊 看排行榜」 |
| 4 | `04-self-disabled.png` | 自己那条：两个键都是禁用态 | 「不能赞自己」「不能投自己」+「这是你自己的段：可以看，不能赞、不能投」 |
| 5 | `05-leaderboard.png` | 第 1 期结算后的实时排行榜小窗 | 累计 172 / 124 / 120 / 108，`+172` 是本段分；关闭键「关闭 · 回桌面（发利息）」 |
| 6 | `06-interest.png` | 第 3 期结算、关闭排行榜回桌面 | 底部提示「本阶段利息 +1 金 · 金币 14 → 21（本期收入 +7）」；HUD 金币 21 / 利息 +2 |
| +1 | `07-final-leaderboard.png` | 第 6 期结算后的最终累计排行 | 1252 / 1142 / 932 / 668（最终名次见 6.3） |

### 6.2 逐期段分与金币 / 利息（这一局）

| 期 | 我（me）段分 | 对手 A | 对手 C | 对手 B | 关闭排行榜后金币 | 利息提示 |
|---|---|---|---|---|---|---|
| 1 | 124 | 172 | 120 | 108 | 4 → 9 | 无（0 利息） |
| 2 | 108 | 200 | 116 | 120 | 9 → 14 | 无（0 利息） |
| 3 | 104 | 208 | 204 | 142 | 14 → 21 | **+1**（14→21，本期 +7） |
| 4 | 108 | 218 | 206 | 170 | 25 → 34 | **+2**（25→34，本期 +9；本期事件「免费 +4 金」把 21 抬到 25） |
| 5 | 112 | 208 | 264 | 196 | 34 → 42 | **+3**（34→42，本期 +8） |
| 6 | 112 | 246 | 232 | 196 | 42（本局结束） | 无（打满 6 期收 over） |

- 每期账本里 4 条段分、每条 `seconds: 10`；这一段是 `phaseScores` 的原样记录（`record.json`）。
- 我这一局没往桌上摆卡（只有提示词），所以人物 / 道具两项恒 0、段分只吃基础 + 赞 + 票；
  对手 A 第 6 期时已累计 21 张人物 / 16 件道具的段分，正好把"人物卡 / 道具卡越多分越高"这条拉出差距。
- 第一笔利息出现在**第 4 期开张**（第 3 期结算后金币 14）：与"按发钱前金币算、9 金以下没有利息"逐格对得上。

### 6.3 最终排行（6 期累计段分）

| 名次 | 玩家 | 累计段分 | 累计人物 / 道具 | 累计 ♥ / ◆ |
|---|---|---|---|---|
| #1 | 对手 A | **1252** | 21 / 16 | 10 / 8 |
| #2 | 对手 C | **1142** | 13 / 21 | 9 / 10 |
| #3 | 对手 B | **932** | 6 / 18 | 11 / 5 |
| #4 | 我（me） | **668** | 0 / 0 | 14 / 1 |

（本局 4 人全部活到第 6 期，按打满 6 期的胜负口径：血最多的对手 A / 对手 B 是胜者；
这张榜是**计分链**的名次，与 rules 的扣血/胜者口径分开记，两者都来自同一期账本/结算。）

### 6.4 800×363 下的引导锚点

`data-guide="game-like"` / `"game-vote"` 实测 `top 88.3 / bottom 124.3`（两个按钮同一排），
已回填 `check-game-ingame` 的 `MEASURED`；该检查 301 条断言通过。

### 6.5 联机（构造数据）验收 + 单机回归（2026-11-28，没有后端的那条路）

> 当时服务端 PR #164 尚未合并 / 本机没有联机后端，所以**手工构造 settlement JSON** 直接喂
> `store.applyOnlineSettlement`（与 `useOnlineRounds` 收到结算时调的是**同一个函数**），
> 用调试口 `window.__game` 造一局联机态 + 读回 store 断言。单机那一行是同一套调试口真跑一整个回合
> （选风格 → 创作 → 交片 → 展映 → 投票 → 结算），确认闸门改成"一本账"之后单机没有回归。
> 截图在 `.tmp-online-scores/shots/`（不进仓库）。

| # | 文件 | 截的是什么 | 读到的关键状态 |
|---|---|---|---|
| 1 | `01-online-leaderboard.png` | 联机（构造）结算后**实时排行榜弹出** | 抬头「第 2 / 6 期」；联机行按服务端 userId 取名（阿岩 / 小满 / 阿澈 / 折枝）；累计 458 / 394 / 374 / 256（= 服务端下发账本 2 段相加）；关闭键是「关闭」（联机不写"回桌面发利息"） |
| 2 | `02-online-duplicate-idempotent.png` | **重复收到同一份结算**（先关掉排行榜再喂一次） | 账本仍 2 段、累计不变（**未翻倍**）；`leaderboardOpen=false`（**未重弹**）；关闭走 `dismissLeaderboard` 后本机回合仍 = 2（联机不自己 `nextRound`） |
| 3 | `03-old-server-no-phase-scores.png` | **老服务端回包**（没有 `phaseScores`） | 排行榜不弹（`leaderboardOpen=false`），下面原样是旧的联机结算屏；同一局先收到过带账本的新结算时，账本 2 段**原样保留**（不清空） |
| 4 | `04-single-player-leaderboard.png` | **单机回归**：整一回合（选风格 → 创作 → 交片 → 展映 → 投票 → 结算）跑完 | 排行榜照常弹：座位名（对手 A / 我 / 对手 C / 对手 B）、段分 168 / 124 / 120 / 108（1 段账本）；关闭键「关闭 · 回桌面（发利息）」 |

- 断言（截图那一局读完就记）：`applyOnlineSettlement` 后 `state.phaseScores` 长度 2、累计分 458/394/374/256；
  再喂同一份 → 长度仍 2、累计不变、`leaderboardOpen` 不变（幂等）；喂不带 `phaseScores` 的 → 账本不清空、不弹。
- 真联机（服务端 PR #164 部署后）走同一条：`roundsStore` 拉回 settlement → `useOnlineRounds` 按
  `房间码:回合号` 去重后调 `applyOnlineSettlement` —— 上面的断言覆盖的就是这一发。


## 7. 联机结算的段分账本（`phaseScores`，2026-11-28，服务端 PR #164）

> 服务端 PR **#164**（`feat/phase-score-fields`）给交片请求加了两个计分输入（`roles` / `items`，
> 可选、缺省 0），给结算回包的 `ranking[]` 每行加了这两个数，并下发 `settlement.phaseScores`
> （**到这一回合为止**每段一条，形状与 App 的 `PhaseScore` **逐字同形**；历史回合的 `settlement` 里也有）。
> 字段名以 App 的 `scoring.ts` 为准：`roles` / `items`，不是 `charCards` / `propCards`。

### 7.1 交片时上报两个数（`roles` / `items`）

- [`ui/entryPayload.ts`](../src/studio/game/ui/entryPayload.ts) 的请求体新增 `roles` / `items`：
  来自 [`rules.castCountsOf`](../src/studio/game/rules.ts) —— 从 `castCardsOf`（桌面角色卡 + 挂在
  角色上的道具）里数 `type === "role"` / `"item"` 的张数；与单机账本 `scoring.phaseScoreOf` 读的
  `scoring.castCountsOf` 是**同一份实现**（场景卡不算人物、背包里没摆上桌的不算、道具只算挂在角色上的）。
- **不是 `cardNames.length`**：卡名截到服务端上限 20（满配 21 时少一格），截了服务端就会少算段分。
- 老服务端不认识这两个字段（白名单之外）→ 忽略；老客户端不发 → 服务端缺省 0。两个方向都能交片。

### 7.2 收结算时用 `phaseScores` 全量替换（幂等）

- 解析**只有一处**：零依赖的 [`phaseLedger.parsePhaseScores`](../src/studio/game/phaseLedger.ts)，
  `api/game/rounds.ts` 的结算 / 历史解析都调它：
  - 字段缺省（老服务端）/ 空数组 / 形状不认识 → **没有这一位**（不是空账本）；
  - 同一回合出现多次 → 只留最后一份；按回合号升序（累计分靠逐段相加，重复一条就是翻倍）；
- `store.applyOnlineSettlement` 用 `phaseLedger.applySettlementLedger` **全量替换**本机
  `state.phaseScores`，**不是追加**：联机里重复收到同一份结算是常态（2 秒轮询 / 重连 / 两端同时结算），
  追加一次就翻倍一次。
- 幂等：同一份重复收到 → 返回原引用、`changed=false` —— 累计分不翻倍，也不会把玩家已经关掉的
  小窗重新弹出来。缺字段 → 账本原样保留、**绝不清空**（老服务端打一局不会把已经累起来的分弄没），
  其余流程（hp / 事件 / 结束判定）照旧。

### 7.3 联机排行榜闸门（唯一一处）

- `phaseLedger.leaderboardPhasesOf(state.phaseScores)` 是**唯一判据**：有账本就弹，没有就退回旧面板。
  三路问同一份：单机 `settle`（rules 追加一段 → 有账本）、联机 `applyOnlineSettlement`（服务端账本
  替换进来 → 有账本）、历史回合（`rounds/history` 的 `settlement.phaseScores` 走同一份解析）。
- `ui/LeaderboardWindow` 不再写 `if (online) return null`；取数在 `view.leaderboardViewOf`：
  - 联机行是**服务端 userId**，名字取 `settlement.ranking[].name`（找不到才退回 id）；
    不补 0 分的座位 —— 本机 `state.players` 是 `me` / `ai-N`，不是服务端 id，补进去就是一排假行；
  - 关闭键：单机 `round-end` = 「关闭 · 回桌面（发利息）」；联机只收窗，**不许**调本机 `nextRound`
    （回合由服务端翻，客户端自己 +1 会跑到服务端前面，下一次轮询又把它拽回来）。
- 老服务端联机：没有 `phaseScores` → 不弹，下面原样是 `RoundResultPanel` 的联机结算屏（旧面板、旧数据）。
  **不拿本机卡数硬拼一份账本**：那是伪造服务端不知道的数据（服务端契约原文）。

### 7.4 取舍与边界

- **空数组当"没有账本"**：一次结算至少一段（第 1 回合就 1 条），空数组只可能是服务端 bug / 还没结算。
  按"有账本"处理会清空已累计的分、还弹一张空榜 —— 两种做法都比"如实当成没有"更坏。
- **半份坏账本整份不认**：能读多少读多少会让累计分静默缺一段，比不弹更难查。
- **不重算任何分**：分项与 `total` 一律信服务端，App 只验形状（服务端从落库结算榜现算，
  改系数会连历史段分一起变 —— 服务端契约有 ⚠；App 本机账本不受影响）。
- **历史兼容记录**：PR #164 合并部署前，联机实时排行榜会退回旧结算屏，老服务端忽略额外计分字段；#164 已部署后，当前联机结算可返回 `phaseScores`。
- **联机局的段数 / 每段时长仍由服务端回合引擎决定**（单机 `MAX_ROUNDS = 8`；
  联机 `beginRound` 走 `allowPastLimit`），不要把单机 6 段当成服务端的硬上限 —— 联机榜按服务端
  下发的账本渲染，长度是多少就是多少。

## 8. 构建与检查

- `npm run build`：**通过**（tsc + lingui extract + 全部构建期检查 + vite build）。
- 新增 `scripts/check-game-scoring.mjs`（**245** 条断言；2026-11-28 联机账本那一批在 §8 段：
  解析正反例 / 重复回合去重 / 全量替换幂等 / 闸门 / 交片计数）并接进 `build` 串；
  `scoring.ts` 与 `phaseLedger.ts` 进 `check-import-direction` 的零依赖表（值导出为零，只 `import type`）。
- 相邻检查同步更新：`check-game-rules`（单机 8 回合 / 10 秒 / 单机事件 1·2、联机事件 2·4·6 / 自赞拒 / 段分账本）、
  `check-game-bots`（自赞拒、事件回合、6 回合文案）、`check-game-ingame`（计分页与排行榜接线 / 新锚点）、
  `check-game-matchflow`（排行榜闸门改问账本，不再是写死 `true`）。
- 分支 `feat/game-scoring-chain` → PR → CI → merge 的记录见 PR 页面（报告里带 PR 号 / CI run / main commit）。

## 9. 剩余风险

1. **联机经典与单机回合节奏不一致（产品待决）**：单机 8 回合、事件在 1/2；联机经典事件在 2/4/6，服务端无 8 回合上限。当前按主人决定保留联机行为，是否统一以后续产品决策为准。
   反过来：本 App 给老服务端交片会多带 `roles` / `items`，老服务端按未知字段忽略（白名单校验只认
   它认识的字段），不影响交片。
2. **服务端改系数会连历史段分一起变**：`phaseScores` 由服务端从落库结算榜**现算**（服务端契约的 ⚠），
   所以改 `gameScoring` 系数时，历史回合的联机榜分会跟着变；App 本机账本存的是当时算好的，不跟着变。
   要冻结历史分数，得让服务端把每段段分落库（服务端侧还没做）。
3. **8 回合的节奏与平衡**：2026-11-28 第二轮把回合数从 6 改回 **8**（前两回合事件、后 6 回合出片），
   扣血阶梯没改 —— 4 人局最后一个出片回合最多掉 120 血，仍然可能打满前就剩 ≤2 人；
   `check-game-bots` 的 seed=20261123 那一局第 8 回合淘汰真人、AI 胜出，符合"剩 ≤2 人或打满 8 回合"
   的既有胜负口径，但**平衡需要主人再拍一次**（尤其第 2 回合事件也发一次收入）。
4. **事件从"3 次"到"2 个事件回合"**：上一轮"第 6 期打完就 over，所以事件 [2,4]"的说明已作废 ——
   现在事件就是**第 1、2 回合整回合各一次**（共 2 次，池子不重样）；出片回合的结算不再抽事件。
5. ~~排行榜小窗与事件屏的先后~~（已删）：上一轮"第 2/4 期结算后先在事件屏上面弹排行、关掉才选事件"
   那条顺序逻辑在 2026-11-28 第二轮随**事件回合**一起删掉 —— 一个回合只有一件事：事件回合只有事件屏，
   出片回合结算只弹排行榜。两件事不再挤在同一拍，也就没有"先谁后谁"。
6. **联机榜的"我"高亮与补位**：联机行是服务端 userId，只补账本里出现过的人（不补 0 分的座位）；
   被早早淘汰、后面几期没再交片的人仍会靠前面几期的段分留在榜上，名字取最近一次结算榜的
   `ranking[].name`，取不到时显示 userId（服务端没有单独的人员名接口）。
7. **联机的事件回合（待产品对齐决策）**：服务端事件按结算回合 `[2,4,6]` 下发；App 用
   `rules.ONLINE_EVENT_AFTER_ROUNDS` 对齐。主人已决定暂保留该差异；若将来要改成单机的第 1、2 回合事件，需先定产品口径再同步修改 server 与 App。
8. **真机未验**：本轮只在模拟器 `emulator-5554` 上验；真机 `3C15CJ00C8V00000` 本轮没插，
   10 秒真出片播放与 800×363 下的全屏页排版还要在真机上再看一眼。

## 10. 8 回合 + 事件回合（2026-11-28 第二轮）

> 主人拍板：`MAX_ROUNDS` 回 **8**；前两个回合是**纯事件回合**；视频段仍是 **6 段 × 10 秒 = 60 秒**。
> 分支 `feat/game-eight-rounds-events`，基线 `main c210c216`（上一轮计分链 #570）。
> 一句话：**回合数 ≠ 段数** —— 加回来的是回合（前两格走事件），段数一个都没动。

### 10.1 排布表

| 回合 | 类型 | 发生什么 | 段分 / 排行榜 |
|---|---|---|---|
| 1 | 事件回合 | 选风格 → 事件屏（三选一 / 跳过）→ 全员选完 → 关闭事件屏回桌面 | 无（不记段分、不弹榜） |
| 2 | 事件回合 | 同上（第二个不重样事件；收入照发） | 无 |
| 3 | 出片回合（第 1 段） | 桌面（**不自动开商店**）→ 商店 → 创作 → 展映/投票 → 结算 | 第 1 段；结算弹实时排行榜 |
| 4~8 | 出片回合（第 2~6 段） | 商店（自动开）→ 创作 → 展映/投票 → 结算 | 每段 10 秒；第 8 回合结算完 over |

- 常量：`rules.EVENT_ROUNDS = [1,2]`、`rules.SEGMENT_ROUNDS = [3..8]`、
  `rules.MAX_ROUNDS = EVENT_ROUNDS.length + MATCH_PHASES = 8`；`scoring.MATCH_PHASES = 6`、
  `MATCH_SECONDS = 60`。`rules.segmentNoOf(round)` 把回合号翻成段号（第 3 回合 = 第 1 段），
  `eventNoOf(round)` 翻成第几次事件（1/2）。
- 收入：第 1 回合不发（开局 4 金）；第 2 回合（事件）照发一次（4 → 9）；
  第 3~8 回合各发一次（9 → 14 → …，按发钱前金币算利息）。
- 商店品质权重仍按**回合号**取行（单机六间商店落在第 3~8 回合 → 第 3~8 行；联机回合号就是服务端
  回合号，同一函数同一语义）。不按段号取，避免联机第 3 回合拿到第 1 行的早期卡池。
- HUD：回合刻度 8 格、显示 `1/8 … 8/8`；**排行榜 / 投票页念段号**（`第 X / 6 段`），
  账本里记的仍是回合号（3~8）—— 两者由 `rules.segmentNoOf` 一处换算。

### 10.2 事件回合的状态机

- **rules**：`beginRound` 认出 `isEventRound(round)` → 清上一期作品 / 弃权 → `drawRoundEvent` 抽一个
  不重样事件 → `phase = "event"`（**不滚商店**）。`applyEventChoice` / `skipEventChoice` 只记
  `eventPicks`，**不自动收回合**；`eventPicksComplete` 判全员，**`closeEventRound`** 才把 phase 收到
  `round-end`（没选完回 `event-pending`，不静默放行）。
- **matchFlow**：新增 `event` 阶段（与 `voting` / `leaderboard` 同层，能进能出）。翻译表：
  rules `event` → stage `event`；事件回合的 `round-end` → stage **table**（回桌面）；
  出片回合的 `round-end` / `over` → `leaderboard`。`phaseIndex` 从"回合号 − 1"改成
  **第几个出片回合（0 起始）**：单机 round 3 → 0、round 8 → 5；联机没有事件回合，extra 0 退化成旧口径。
- **store**：`chooseEvent` / `skipEvent` 只记表态并给一句轻提示；`closeEvent` 走 `rules.closeEventRound`
  回桌面（不结算、不弹排行榜）；`nextRound` 在事件回合把 `shopOpen` 按住；`settle` 不再抽事件、
  不再让 AI 选事件。
- **UI**：`EventPanel` 标题挂「事件回合 x / 2」徽标、写明「本回合不出片、不计段分」；全员选完后中间
  那颗键换成「回桌面」；`PhaseBar` 在事件阶段整颗收起商店键，事件回合结束写
  「回桌面，进下一回合」；事件阶段 HUD / 对手条 / 背包条 / 道具栏让位（事件面板自己念血 / 金币 / 回合）。
- **联机**：服务端回合引擎没有"事件回合"这个概念（事件由服务端在结算后下发，契约
  `server/config/gameEvent.js` 的 `EVENT_AFTER_ROUNDS = [2,4,6]`）。所以联机推进
  `beginRound` 带 `skipEventRounds`，事件仍按服务端契约走 `ONLINE_EVENT_AFTER_ROUNDS`；
  联机事件屏等 **POST 回包的 `allChosen`** 才收屏（没全选完留在屏上等，`refreshEvent` 每 2.5 秒补读），
  房主仍可按「下一回合」（服务端刻意不拿 allChosen 拦 next，否则一个人掉线整桌卡死）。

### 10.3 删掉的旧逻辑

- `rules.EVENT_AFTER_ROUNDS`（[2,4]）、`drawEventAfterRound`、`settleRound` 里"结算之后抽事件"整条；
- `store.settle` 里"AI 先选事件、真人事件屏压在排行榜下面"那一段，`dismissLeaderboard` 的 `event` 分支；
- `EventPanel` 里"事件是结算之后那一屏"的说明（那块"上期结算"只留给联机退回本机事件的路）；
- `matchFlow` 里 rules `event` → `leaderboard` 的翻译（事件不再挂在排行榜上）。

### 10.4 验收（模拟器 emulator-5554，独占窗口）

> 设备 `sdk_gphone64_x86_64` / Android 16 / 横屏；`innerWidth×innerHeight = 864×360`。
> 整局用调试口 `window.__game`（`gsAcceptDebug=1` 的包）驱动；加速局交的是**占位片**
> （与上一轮计分链验收同一条加速路），真出片那一发不在本轮验收范围。
> 截图与 `record.json` 在 `.tmp-eight/`（**不进仓库**）。

| # | 截图 | 截的是什么 | 页面上读到的关键状态 |
|---|---|---|---|
| 1 | `01-round1-event.png` | **第 1 回合事件屏** | 「事件回合 1 / 2」、灵感爆发、三选一、金币 4、无商店键 / 无排行榜 |
| 2 | `02-round1-back-to-table.png` | **全员（AI + 我）选完 → 回桌面** | 回合 `1/8`、提示「第 1 回合（事件回合）结束——回桌面，进下一回合」、主键「➡ 下一回合」 |
| 3 | `03-round2-event.png` | **第 2 回合事件屏** | 「事件回合 2 / 2」、模型军备、金币 9、仍无段分 / 排行榜 |
| 4 | `04-round3-shop.png` | **第 3 回合正常出片 + 商店** | 「第 3 回合」商店 5 张卡、金币 19、利息提示「13 → 19（本期收入 +6）」、主键「🎬 开始创作」 |
| 5 | `05-round8-final-leaderboard.png` | **第 8 回合结束最终排行** | 「第 6 / 6 段」、累计 1320 / 1204 / 1154 / 668、下层「本局结束」+「再来一局」 |

**整局时序（record.json 的步骤时间，加速局）**：

| 步骤 | 时刻（相对准备完成） | 状态 |
|---|---|---|
| 第 1 回合事件屏 | 3.8s | round 1、phase event、scores=0、leaderboardOpen=false |
| 全员选完（第 1 回合） | 5.8s | phase 仍 event、`[data-event-close]` 出现 |
| 回桌面（关闭事件屏） | 7.1s | round 1、stage table、phase round-end |
| 第 2 回合事件屏 | 9.4s | round 2、phase event、scores 仍 0、leaderboardOpen=false |
| 第 3 回合开张 | 12.1s | round 3、stage table（第 1 个出片回合不自动开商店） |
| 第 3 回合商店 | 13.5s | stage shop、金币 19 |
| 第 8 回合最终排行 | 39.7s | round 8、phase over、6 段累计、排行榜「第 6/6 段」 |
| 收尾 | 41.5s | phase over、`drawnEventIds = [inspiration-burst, model-arms-race]` |

**断言（record.json / 页面读回）**：

- 事件回合 = 第 1、2 回合；两回合 `phaseScores` 长度都停在 **0**（事件回合不记段分）；
  两回合 `leaderboardOpen = false`、页面上 `[data-leaderboard]` 不存在（不弹排行榜）；
  两回合 `currentEventId` 都在池子里且**不重样**（`drawnEventIds` 恰好 2 个）。
- 出片回合 = 第 3~8 回合，账本 **6 条**、回合号 `[3,4,5,6,7,8]`；
  每人 **60 秒**（4 人 × 6 段 × 10 秒）；第 8 回合 `phase = over`。
- 最终排行榜按 6 段累计、段号显示 `6/6`（不是回合号 `8/6`），名次与 `scoring.matchLeaderboardOf` 同一份。

## 11. 联机路径真机验证（2026-11-29，真机 3C15CJ00C8V00000）

> **补的缺口**：§6.5 的联机验收是在本机浏览器（`127.0.0.1:5189`）里用 CDP 注入构造的，**不是真机**；
> 真机上这条路径原本造不出来 —— 自定义房要 ≥2 个真人、匹配 90 秒没真人就退回 AI、公开房 0 间。
> 这一节用**只在调试态存在的钩子**在本机构造一份与线上契约同形的结算回包，喂给
> [`store.applyOnlineSettlement`](../src/studio/game/store.ts)（`ui/useOnlineRounds` 收到服务端结算时调的是
> **同一个函数**），把联机实时排行榜的最后一屏在真机上验掉。

### 11.1 钩子与门控（生产包无 effect）

- [`src/studio/game/devOnlineAccept.ts`](../src/studio/game/devOnlineAccept.ts) 导出 `installDevOnlineAccept`，
  装成 `window.__onlineAccept`，API：`fixture`（构造数据）/ `start()`（造一局假联机态到第 4 回合）/
  `feedPhaseScores()` / `feedOldFormat()` / `read()`（只读读数）。
- **安装点只有一处**：[`store.ts` 末尾](../src/studio/game/store.ts) 的 `if (acceptHooksOn)`，
  判据与 `__game` / `__lobby` / `__rounds` 同一条 —— `import.meta.env.DEV` **或**显式写了
  localStorage `gsAcceptDebug=1`。没有第二个调用点。
- **生产包无 effect 的运行时证据**：debug 包用的是 `vite build` 的生产资产（与正式包同一份 JS），
  **没写 `gsAcceptDebug=1` 时**真机读回 `typeof window.__onlineAccept === "undefined"`（record.json 的 `gate`，
  同一拍页面已经渲染出工坊首页）；写了键、刷新之后它才出现。正式包 2.85(97) 是这次改动之前构建的，
  不含这段代码；真机上写不了这个键（正式包没开 WebView 调试）。
- **构建产物核对**：debug 包里这段编译成
  `const OAe = typeof localStorage < "u" && localStorage.getItem("gsAcceptDebug") === "1"; OAe && (window.__game = Oe, MAe(Oe));`
  （`MAe` = 压缩后的 `installDevOnlineAccept`）—— `import.meta.env.DEV` 在生产构建里恒假、被折掉；
  解包正式包 2.85(97) 的 `assets/public/assets/App-*.js`，`__onlineAccept` / `installDevOnlineAccept` 出现 **0 次**。
- 钩子全程**零 fetch**：`roundsStore` 没有 session，`ui/useOnlineRounds` 的轮询 / 推流都早退；
  验收时还额外用 CDP `Network.setBlockedURLs` 把 `api.ideahubs.org` 挡掉（8 个请求被 block、
  0 个 api 响应），App 退回 debug 包自己的本地账号 —— 不碰正式包登录态、不花 token / 券。
- **不改游戏规则**：`start()` 只调已有的 `startGame` / `pickStyle` / `beginOnlineRound(4)`；
  `feed*()` 只调 `applyOnlineSettlement`。没有一条 `if` 写进 rules / scoring。

### 11.2 构造数据（契约同形，假 id）

夹具（`devOnlineAccept.ts` 的 `devOnlineAcceptFixture()`）与 §6.5 同一份，假 id / 假昵称：

| playerId | name | 段 3 total | 段 4 total | 累计 |
|---|---|---|---|---|
| `dev-u-a` | 阿岩 | 240 | 218 | **458** |
| `dev-u-c` | 小蒲 | 200 | 194 | **394** |
| `dev-u-me`（我） | 阿澈 | 190 | 184 | **374** |
| `dev-u-b` | 折枝 | 130 | 126 | **256** |

- `phaseScores` 2 段（round 3 / 4；联机回合号就是服务端回合号，没有单机前两回合的事件回合）；
  每项 11 格齐全（`seconds / roles / items / likes / votes / base / rolePoints / itemPoints /
  likePoints / votePoints / total`），`total` 由 `scoring.segmentScoreOf` 同一份公式现算
  （例：段 3 阿岩 = 4 人物 + 6 道具 + 0 赞 + 2 票 = 100 + 80 + 36 + 0 + 24 = **240**）。
- `settlement.ranking` 4 行都带 `roles / items`（这一回合的数：2/5、3/5、2/6、0/3）与
  `likeRank / voteRank / composite / damage / hp`；`winners` 不传（= 这一局还没结束）。
- `oldSettlement` = 同一回合、**不带** `phaseScores` 的老格式回包（`ranking` 换成 a/c/b/我 + 不同扣血），
  用来验"退回旧结算屏、不清本机账本"。

### 11.3 四项结论（真机读数）

| # | 验什么 | 真机读数（record.json） |
|---|---|---|
| 1 | 带 `phaseScores` → 实时排行榜弹出，行名来自 `settlement.ranking[].name`，分数与构造数据一致 | `leaderboardOpen=true`、`[data-leaderboard]` 在 DOM；抬头「第 2 / 6 段」；四行 阿岩 458 / 小蒲 394 / 阿澈（我）374 / 折枝 256；每行 `+218 / +194 / +184 / +126` = 最近一段；关闭键是「关闭」 |
| 2 | 点关闭只收窗，不触发本机 `nextRound` | 点 `[data-leaderboard-close]` 后 `leaderboardOpen=false`、DOM 无；`state.round=4`、`phase=round-end`（联机局回合由服务端翻，本机没 +1） |
| 3 | 重复喂同一份 → 不翻倍、不重弹 | 第 2 次 `feedPhaseScores()` 后 `state.phaseScores` 仍 2 段（round 3,4）、累计 458/394/374/256 不变、`leaderboardOpen=false`、DOM 无（幂等） |
| 4 | 不带 `phaseScores` 的旧格式 → 退回旧结算屏、不崩、不清本机账本 | `settlementHasPhaseScores=false`（下面换成旧结算屏，顺序 a/c/b/我）；`state.phaseScores` 仍 2 段、累计不变；`leaderboardOpen=false`、DOM 无；页面异常 0 条、进程还活着 |

### 11.4 截图（4 张，`.tmp-online-leaderboard/shots/`，不进仓库）

| # | 文件 | 截的是什么 |
|---|---|---|
| 1 | `01-online-leaderboard.png` | 真机联机（构造）结算后**实时排行榜弹出**（纯产品 UI） |
| 2 | `02-closed-round-unchanged.png` | 点关闭后：小窗收起、下面联机结算屏还在、HUD 仍是「回合结算 4 / 8」 |
| 3 | `03-duplicate-idempotent.png` | 重复喂同一份后的读数（账本 2 段、累计不变、不重弹） |
| 4 | `04-old-format-retained-ledger.png` | 喂旧格式后：旧结算屏（顺序 a/c/b/我）、账本 2 段原样保留 |

> 截 2~4 左上角的「联机验收读数」是验收脚本注入的调试浮层（`[data-accept-readout]`），
> **不是产品 UI**；`[data-gs-hud]`（gsAcceptDebug 的角标）在截图前已摘掉。
> 设备：`3C15CJ00C8V00000`，横屏 `innerWidth×innerHeight = 800×363`、dpr 3.5。

### 11.5 装回正式包

验完卸掉 debug 包、装回正式包 `2.85 / versionCode 97`，sha256 核对：

- APK：`C:\Users\tliu7\ideahub\app-release-1128\android\app\build\outputs\qimeng-2.85.apk`
- `sha256 = e0ce5b45c2db117bb7c2bd77b92aeebb1213656e3cbda13b4f6717c2da4bf30a`、
  `109,696,797 B`（与发版包逐字节一致）；
- `dumpsys package com.ideahub.branchvideo`：`versionCode=97` / `versionName=2.85` /
  `lastUpdateTime=2026-11-28 23:11:36`；设备上只剩正式包（debug 包已卸载）。
  正式包的登录态 / 数据没有被碰（同签名 `install -r`，没有卸载正式包）。

### 11.6 边界与剩余风险

1. **构造的是"服务端已经解析完"的那一份**：`applyOnlineSettlement` 收的是 `api/game/rounds.ts` 解析后的
   `RemoteSettlement`。HTTP 解析层（缺字段 / 坏形状 → 不认）由 §7 的单测与 `check-game-scoring` 覆盖，
   本节的构造数据只是形状同形，不能替代真实联机回包。
2. **真实联机仍走真服务端**：假房间码 / 假 userId 只在调试口里；正式包不安装这个钩子，线上行为一个字节没变。
3. **段分公式若改动**，夹具 `total` 会由 `segmentScoreOf` 跟着变，本节截图里的 458/394/374/256 是
   2026-11-29 当天的读数（历史验收记录，不随未来系数改动回填）。
4. **没有覆盖**：真出片 / 交片 / 服务端点赞投票链路（那要后端与两个真人），以及 6 段打满后的最终榜
   —— 本轮只补"联机收到结算 → 排行榜小窗"这一屏。
