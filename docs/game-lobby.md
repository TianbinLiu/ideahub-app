# 工坊对局大厅（2026-11-23；2026-11-24 接上服务端房间；同日接上服务端回合引擎；同日晚补完对局内剩余 P0，见 §7.13）

> 主人这一轮点名的四件事：① 进对局前先到**大厅**（4 人匹配 / 8 人匹配 / 自定义房间）；
> ② 对局人数从"固定 4"改成**参数化 2~8**（空位 AI 补）；③ 自定义房间（6 位房间码、房主踢人 / 改人数 / 开局）；
> ④ **真实联机**：2026-11-23 先把 App 侧做成接口桩，2026-11-24 服务端上线（`gameRooms` 能力位为真）后
> 换成真调用；同日服务端回合引擎上线（`gameRounds` 能力位为真），**联机房间里的这一局改成跟服务端回合走**
> （交片 / 展映 / 点赞 / 投票 / 结算 / 下一回合，见 §七）；本机单机那一套原样保留，只当**离线退路**。
> 规则正本仍是 `src/studio/game/rules.ts`；回合循环见 `docs/g3-round-loop.md`；界面那一块见 `docs/g2-game-ui.md`。

> **现行状态（2026-12-18）**：本文早期首屏“三张模式卡”描述是历史设计；大厅首屏现为两张主卡（左列上下叠放），见 `duel-mode.md` §1。服务端事件端点已上线；对局中 `StylePick` 的退出键已补，见 `game-lobby-ui-b-c.md` §10.3-3。联机经典 2/4/6 事件与单机节奏的差异目前保留、产品对齐待决，见 `game-scoring.md`。

## 文件

| 文件 | 内容 |
|---|---|
| `src/studio/game/lobby.ts` | **大厅 / 房间的纯状态机（零依赖）**：座位 id（`seatIdsFor` / `aiSeatIds`）、房间码（`roomCodeOf`，本机 6 位数字；`normalizeServerCode`，服务端 6 位字母数字）、开房（`createRoom`）、改人数（`setRoomSize`）、踢人（`kickSeat`）、准备（`toggleReady`）、离开（`leaveRoom`）、开局怎么坐（`roomStartPlan` / `canStartRoom`）。**一条 UI 都没有** |
| `src/studio/game/lobbyStore.ts` | 大厅界面状态（zustand）：开没开、停在哪一屏（`home` / `matching` / `room`）、房间那份状态、**联机快照 / 队列现状 / 底栏原因 / 退本机**。规矩递回 `lobby.ts`，网络递去 `api/game/rooms`，建局递出去（`ui/startFromLobby`） |
| `src/studio/game/lobbyReasons.ts` | `LobbyFailure` / 服务端错误码 / `LobbyNote` → 那一句人话（**唯一一处**，与 `reasons.ts` 同一条分工） |
| `src/studio/game/ui/Lobby.tsx` | 大厅外壳 + 顶栏货币条（🎟 券 / ⚡ token）+ 首屏三张模式卡（**点一下只选中**）+ 底部实心主键 + 凭码加入 + 4/8 人匹配那一屏（雷达 / 已排队与预计等待 / 取消；联机等真人 / 退回后 AI 补位） |
| `src/studio/game/ui/RoomScreen.tsx` | 自定义房间：房间码 / 复制 / 二维码 / 分享 / 成员表 / 房主开局、踢人（联机时藏改人数）/ 非房主准备 / 邀请卡 |
| `src/studio/game/ui/useLobbyOnline.ts` | **联机轮询的唯一一处定时器**：等匹配 2 秒一拍（60 秒上限）、房间快照 2 秒一拍、服务端开局后建本机局；换屏 / 卸载即 cleanup |
| `src/studio/game/ui/startFromLobby.ts` | 大厅 → 对局的**唯一**那一下（App 里唯一同时认识三个 store 的地方）；开局交接时**不退房**（回合引擎还要房间码），对局结束才退 |
| `src/api/game/rooms.ts` | **联机 HTTP 层**：`createRoom` / `joinRoom` / `readRoom` / `kickMember` / `setReady` / `startRoom` / `leaveRoom` / `findMatch` / `readQueue` / `cancelMatch` + `roomsAvailable()`（能力位） |
| `src/api/game/rounds.ts` | **回合引擎 HTTP 层**：`startRound` / `submitRoundEntry` / `readRound` / `setRoundPhase` / `likeRoundEntry` / `voteRoundEntry` / `settleRound` / `nextRound`；只认 code，`GAME_OVER` 的 winners 从 ApiError.payload 读 |
| `src/studio/game/roundsStore.ts` | 联机回合的界面状态（zustand）：会话 / 服务端快照 / 结算 / 胜者 / 失败原因 / 自动结算与弃权；**没有定时器** |
| `src/studio/game/roundsReasons.ts` | 回合失败原因 → 那一句人话（**唯一一处**，与 lobbyReasons 同一条分工） |
| `src/studio/game/ui/useOnlineRounds.ts` | **联机回合轮询的唯一一处定时器**（2 秒一拍）：读 current / 自动取结算 / 对齐本机阶段与下一回合 / 掉线退回单机 / 对局结束退房 |
| `src/studio/game/ui/OnlineScreeningPanel.tsx` | 展映 · 联机版：播服务端 entries、点赞写回服务端、**禁止自赞**、被淘汰只能看 |
| `src/studio/game/ui/OnlineVotingPanel.tsx` | 投票 · 联机版：投 / 弃权写回服务端，不能投自己，全员表态后自动结算 |
| `src/studio/game/ui/entryPayload.ts` | 一期作品 → 交片请求体的**唯一**翻译（卡名 / 档位 / 占位标记） |
| `src/studio/game/roster.ts` | **本桌玩家名单（零依赖纯函数）**：单机（我 + AI）与联机（服务端成员）两条来源折成同一张 `RosterSeat[]`；**拿不到的状态一律 `null`**（别人点没点赞 / 投没投票服务端不下发、在线位服务端没有）。`check-game-ingame.mjs` 直接 import 跑正反例 |
| `src/studio/game/connection.ts` | **顶部连接横幅的判据（零依赖纯函数）**：`bannerOf`（红 / 黄 / 不摆）、`isRoomGone`（哪些业务码算"房间没了"）、`recoveredOf`（黄 → 正常那一拍补绿条）、`RECOVERED_MS` |
| `src/studio/game/phaseClock.ts` | **回合「已进行时间」的本地计时口径**：`clockKeyOf`（回合:阶段 = 归零判据）、`elapsedMsOf`（负数按 0）、`formatElapsed`（`0:42`） |
| `src/studio/game/ui/PlayerPanel.tsx` | 对局内「👥 玩家」面板：左上角可开可收；每行名字 / ❤血量 / 房主（👑 前缀）/ 已交·未交 / 出局 / 我这一期的赞与票 / **拉黑**（复用 `components/BlockButton`）；AI 座位不摆动作键 |
| `src/studio/game/ui/ConnectionBanner.tsx` | 顶部连接横幅：黄（断了，正在用轮询 + 转圈）/ 绿（恢复，2 秒自己消失）/ 红（房间没了 + 「回大厅」+ ✕）；正常时一个像素都不摆 |
| `src/studio/game/ui/PhaseClock.tsx` | 阶段条最左边那一格「本回合 0:42」（本地计时，**不是倒计时**） |
| `scripts/check-game-ingame.mjs` | 对局内 P0 **95 条断言**（名单派生 / 横幅三态与错误码映射 / 计时格式 / 源码接线 / reduced-motion 登记），`npm run build` 里跑 |
| `src/studio/game/ui/RoomScreen.tsx` / `Lobby.tsx` | 联机房间**空位不参加回合**（2026-11-24 改口径，原来说"AI 补位"） |
| `src/data/serverCaps.ts` | 新增 `gameRooms` 能力位（健康端点）；`serverGameRooms()` 是它的读法（dev 配了 `VITE_API_BASE` 也照问） |
| `scripts/check-game-lobby.mjs` | 大厅 / 房间状态机 **100 条断言**（正例 85 / 反例 15），`npm run build` 里跑 |
| `scripts/check-game-online.mjs` | 联机回合编排 **93 条断言**（阶段对齐 / 下一回合 / 第 9 回合 / 掉线补齐 AI / 本机事件），`npm run build` 里跑 |

## 一、大厅：先选模式，再点主键（2026-11-24 视觉 P0 拆成两步）

```
创作入口「开始做完整作品」（src/pages/CreatePage，2026-11-24 起）→ `/studio?lobby=1`
▶ 开局（工坊顶栏，原来直接建局）→ lobbyStore.openLobby()
   └→ 大厅首屏（横屏；铺满舞台的实底，3D 停帧）
        ├─ 点模式卡（4 人 / 8 人 / 自定义）＝ **只选中**（高亮，不会直接开局）
        └─ 点底部实心主键（匹配 4 人局 / 匹配 8 人局 / 创建房间）＝ 真的开始
             ├─ 4/8 人匹配 → 等匹配那一屏（联机：队列人数 + 已排队 / 预计等待 + 取消；
             │                没接通：我 + AI 补位 →「用 AI 开局」）
             └─ 自定义房间 → 房间屏（房间码 + 复制 / 二维码 / 分享 + 成员表 + 房主动作）→「开始对局」
```

- **两个入口、一条落点**（2026-11-24）：创作入口那颗「开始做完整作品」不再直接落到 3D 铸卡桌面，
  而是带 `?lobby=1` 进 `/studio`，`StudioPage` 挂载时开大厅并把标记从地址里抹掉（与 `/me?wallet=1`
  同一套做法）。**不新造路由**：大厅本来就是这块舞台上的浮层，另开一条会把模型与场景挂两遍。
  不带标记进 `/studio`（我的仓库 / 回炉重做 / 发布之后回工坊）照旧落在 3D 桌面上。
  已开着一局时 `?lobby=1` 不抢（不把人从牌桌上拽走）。
- **模式卡只选中、主键才开始**（2026-11-24 视觉 P0 = 文档 `docs/game-lobby-ui-benchmark.md` #13）：
  以前点卡片直接进队 / 建房，误触一次就是一次开局。现在选中的是页内 state（默认 4 人），
  卡片 `aria-pressed` + 描边 + 轻微上浮（0.15s，`prefers-reduced-motion` 下不做位移与过渡）；
  主键文案跟着选中卡变，键盘 Tab 到它按 Enter 是原生行为；焦点不在任何可交互元素上时全局 Enter
  也触发主键（焦点在输入框 / 卡片上时归它们各自的默认动作）。
- **大厅顶栏摆货币条**（视觉 P0 = 文档 #4）：🎟 游戏券余额（`gameTickets` 能力位为真**且**读到余额才摆）
  + ⚡ token 余额（钱包快照有才摆），点进 `/me?wallet=1`（`components/UpgradeLink.UPGRADE_HREF`）。
  **局内金币 / 血量仍然不进大厅**（原来那条判断成立：那是对局中的读数）。
- **等匹配那一屏有"等多久"**（视觉 P0 = 文档 #17 / #19）：雷达（纯 CSS）+「已排队 N 秒 · 预计 x 分 xx 秒」
  —— `queue.etaSec` 是服务端的估算，null 时按客户端 `QUEUE_TIMEOUT_MS`（60 秒）说「预计最多 1 分 00 秒」，
  两个数不混成一个；「取消匹配」保留（取消是安全操作，不加确认弹窗）。
- **房间码的传播**（视觉 P0 = 文档 #22 / #23）：房间屏除了念房号，还有「复制 / 二维码 / 分享」。
  二维码编码的是**邀请文案**（房号 + 打开 App → 开工坊对局 → 加入房间）——今天没有"扫码直接进房"的
  路由，编码一条打不开的房间链接比编码一段能照做的文字更坏（将来加 `#/room/:code` 时只换这一处 payload）。
  分享走 `components/ShareSheet` 的纯文案变体（`TextShareSheet`，与视频分享同一层底壳、同一套
  `copyText` 退路）；复制成功给 1.4 秒浮字，失败说"剪贴板不可用，长按选中"。
- **离开 `/studio` 会收掉大厅**（视觉 P0 顺手修）：`lobbyStore.open` 是整场会话的持久值 ——
  以前带 `?lobby=1` 进来过、按系统返回键离开 `/studio` 之后，下次不带标记进来仍会看见大厅。
  现在 `StudioPage` 卸载时延迟一拍（避开 StrictMode 假卸载）调 `closeLobby()`，
  顺带退房 / 取消排队（`release()`）。
- **800×363 实测**（headless Chrome DeviceMetrics，舞台 788×351）：顶栏 788×42.8、模式卡 184×104、
  底部主键 256×36（y 277.8，底栏 y 333）、凭码输入 128×32、房间码 chip 88×26.5、邀请卡 352×251.6
  （二维码 88×88）；1384×797 对照：卡 192×104、主键 320×44。完整数字与验法见
  `docs/game-lobby-ui-benchmark.md` §2.5。
- 大厅**不挂 3D**：`absolute inset-0` 实底铺满舞台，同时把工坊画布的 `frameloop` 停掉
  （`StudioPage.canvasCovered` 认大厅，与画布浮层同一条理由；时钟由 `SceneClockKeeper` 接住）。
- 「结束对局」之后**回到大厅**（刚打完一局，下一个动作通常是换一张桌再来），不是回到空桌面。
- 竖屏两边都不挂（`{isLand && <Lobby />}`，与 `GameLayer` 同一条判据）—— G1 的竖屏逐字节不变。

## 二、N 人对局：人数参数化 2~8

### 2.1 一处参数、一处座位表

- `rules.MIN_PLAYERS = 2`、`MAX_PLAYERS = 8`（原来是 3 / 8）；人数超界是**程序员的错**，`createGame` 直接抛。
- 座位表只在一处生成：`lobby.seatIdsFor(n)` = `["me", "ai-1" …, "ai-(n-1)"]`；
  `game/store.startGame(seed, { playerCount })` 拿它建局，AI 名单**从 state 现算**（`aiIdsOf`）——
  原来那份写死三个 AI 的常量删掉了（人数由大厅决定，常量必然漂）。
- `labels.playerName` 补了 ai-4 … ai-7（8 人桌的对手 D~G）。
- `bots.ts` / `phases.ts` **本来就是 N 人**（它们只收 `aiIds` 列表、只遍历 entries），这一轮补的是**覆盖**：
  `scripts/check-game-bots.mjs` 多跑一整局 8 人（538 → 1236 条断言）。

### 2.2 扣血：把「人数 / 4」那条既有规则推广

公式（`rules.DAMAGE_LADDER` 头上逐字写着）：

```
base(r) = DAMAGE_LADDER[r]（r = 0 最后一名、1 倒数第二、2 倒数第三），再往后统一 DAMAGE_OTHERS = 5
damage  = max(5, floor(base(r) × 人数 / 4 / 5) × 5)
```

实测的数（`damageForRank(人数, r)`，r 从最后一名往前数）：

| 人数 | 最后一名 | 倒数第二 | 倒数第三 | 其余 | 整列 |
|---|---|---|---|---|---|
| 4 | 20 | 15 | 10 | 5 | 20 / 15 / 10 / 5 |
| 8 | 40 | 30 | 20 | 10 | 40 / 30 / 20 / 10 / 10 / 10 / 10 / 10 |
| 5 | 25 | 15 | 10 | 5 | 25 / 15 / 10 / 5 / 5 |
| 6 | 30 | 20 | 15 | 5 | 30 / 20 / 15 / 5 / 5 / 5 |
| 3 | 15 | 10 | 5 | 5 | 15 / 10 / 5 |
| 2 | 10 | 5 | — | — | 10 / 5 |

- ★ 8 人局最后一名一回合掉 40：3 回合内出局，整局大约 5~6 回合打完（实测那一局 6 回合、第 4 回合开始有人出局）。
  这是"人数越多每回合掉得越多"的必然结果（与 TFT 8 人同向），代价是 8 人局比 4 人局短。
- 连胜/连败线照人数推广：`ceil(人数 / 2)`（8 人局前 4 算胜、2 人局只有第 1 算胜）。
- 扣血按**存活人数**缩放（不是开局人数）：中途死掉一个人，下一期那一桌就按更小的人数算 —— 原有口径没动。

### 2.3 2 人局的胜负口径（这一轮必须跟着收）

设计稿 §2.5 是「剩下 ≤2 人 → 两名胜者」。在两人局里这句话**开局那一刻就成立**：
照字面判，第 1 回合结算完就是"两人都是胜者"，这一局等于没打。

所以 `rules.winnerTargetOf(座位数) = min(2, 座位数 − 1)`：4 / 8 人局 = 2（原行为一个字没变），
2 人局 = 1（只剩最后一个人赢）；`winnersOf` / `isGameOver` 都问它。
打满 8 回合还两人都在时，按血量取第一名（同 `winnersOf` 原有的"打满按血量"那一条）。

## 三、自定义房间：谁能在房间里做什么

房间有两种：**服务端房间**（联机能力位为真时；房间码由服务端发，别人能凭码进）与
**本机房间**（联机不可用 / 中途掉线时的退路；房间码本地生成、其余座位 AI 补位）。界面是同一屏，
`LobbyRoom.online` 区分两者；联机房间的成员表来自服务端快照，本机房间来自 `lobby.ts` 的纯函数。

| 动作 | 谁能做 | 规矩（`lobby.ts` / 服务端） |
|---|---|---|
| 改人数 2~8 | 房主 | **仅本机房间**：`setRoomSize`：长大补 AI；缩小只许缩 AI / 空位，**跨过坐着的真人整句拒**（`seat-occupied`）。服务端没有改人数端点，联机房间把这一组键**整组藏起来**（见 §4.1） |
| 踢人 | 房主 | `kickSeat`（本机踢 AI）/ `POST /rooms/:code/kick`（联机踢服务端成员）：踢了的位置变空位（**开局时仍由 AI 补上**）；踢自己 → `seat-host` |
| 开始对局 | 房主 | 本机：`canStartRoom`（非房主 → `not-host`；开局人数 = 房间人数，空位全补 AI）。联机：`POST /rooms/:code/start`，服务端要求人数达标 + 全员 ready；自定义房间**至少 2 个真人** |
| 准备 / 取消准备 | 非房主 | 本机：`toggleReady`（房主点 → `host-always-ready`）。联机：`POST /rooms/:code/ready`，房主不用准备 |
| 离开房间 | 所有人 | 本机：`leaveRoom`（房主走 = 这间房散掉）。联机：`POST /rooms/:code/leave`（房主走 = 房主自动转移；最后一人走 = 房间当场删） |
| 邀请 | 所有人 | 联机房间给**真的能用的 6 位房间码**（朋友在大厅「加入房间」里输入）；本机房间只能复制码，界面照实说"别人还进不来" |

状态机是纯函数，`scripts/check-game-lobby.mjs` 拿 100 条正反例跑它（谁被拒、拒绝原因对不对、失败时入参不动）。
为什么要单开一份纯函数：这一层的错全是"按钮点了没反应"（房主被当成客人 / 踢人踢错格 / 缩人数把真人挤掉），
在界面上看不出来。

## 四、联机接口：`src/api/game/rooms.ts`（2026-11-24 接真）

服务端契约的正本在 `ideahub-server` 的 `routes/gameRoom.routes.js` + `services/gameRoom.service.js` +
`docs/api-contract.md`「工坊对局：房间与匹配」（本轮**没改服务端一行**）。App 这一层只做三件事：
拼路径 / 解包形状 / 把失败折成两种（`unavailable` 与 `code`）。界面与 store 都**不直接 fetch**。

### 4.1 接口映射

| App 函数 | HTTP | 请求 | 回包（App 只取这些） |
|---|---|---|---|
| `roomsAvailable()` | `GET /api/ark/health` | — | 能力位 `gameRooms === true`（`data/serverCaps`，**不按版本号猜、不拿 404 当没有**） |
| `createRoom({ mode, size })` | `POST /api/game/rooms` | `{ mode: "custom", seats: size }` | 201 `{ room }` → `RemoteRoom` |
| `joinRoom(code)` | `POST /api/game/rooms/join` | `{ code }` | `{ room }` |
| `readRoom(code)` | `GET /api/game/rooms/:code` | — | `{ room }`（房间屏每 2 秒拉它） |
| `kickMember(code, userId)` | `POST /api/game/rooms/:code/kick` | `{ userId }` | `{ room }` |
| `setReady(code, ready)` | `POST /api/game/rooms/:code/ready` | `{ ready }` | `{ room }` |
| `startRoom(code)` | `POST /api/game/rooms/:code/start` | `{}` | `{ room }`（`room.status` 变 `playing`；**没有 matchId**） |
| `leaveRoom(code)` | `POST /api/game/rooms/:code/leave` | `{}` | `{ closed }`（房主走 = 自动转移；最后一人走 = 当场删房） |
| `findMatch(size)` | `POST /api/game/queue` | `{ mode: "match4" \| "match8" }` | `{ status, code?, room?, queued, need, etaSec, position }` |
| `readQueue()` | `GET /api/game/queue` | — | 同上（`status: "idle" \| "waiting" \| "matched"`） |
| `cancelMatch()` | `DELETE /api/game/queue` | — | `{ left }`（幂等） |

**没有「改人数」这一路**：服务端的 `seats` 只在建房时定，`custom` 的 2~8 由 `POST /rooms` 的 `seats` 给，
之后**没有** `PATCH /rooms/:code`。旧桩里那个 `setRoomSize(code, size)` 已删掉；界面在联机房间里
**把人数 −/+ 那一组整组藏起来**（`RoomScreen` 认 `room.online`；本机房间照旧能改，走 `lobby.setRoomSize`
纯函数）。不摆而不是灰着：灰着会让人以为"等一会儿就能改"。真要换人数 = 退出重建。

服务端房号是 **6 位大写字母数字**（`ABCDEFGHJKLMNPQRSTUVWXYZ23456789`，没有 I/O/0/1），
与本机那份纯数字码不是同一条规则：加入框用 `lobby.normalizeServerCode`（去空格 + 转大写 + 6 位字母数字），
本机码仍用 `lobby.isRoomCode`（检查脚本钉着"不认字母"）。

### 4.2 错误怎么映射（**认 code 不认 message**）

`RoomsResult<T> = { ok: true; value: T } | { ok: false; reason: "unavailable" } | { ok: false; reason: "code"; code: string }`。

| 收到什么 | 折成 | 界面怎么走 |
|---|---|---|
| 断网 / 10 秒超时 / 401 / 5xx / 429 | `unavailable` | 自动退回本机 AI，底栏「没连上房间服务，先用 AI 开局」 |
| 老服务端：404 且**没有**业务码 / 200 + index.html（SPA 回退） | `unavailable` | 同上 |
| 回包 2xx 但形状不认识（`room` 缺失 / 成员没有 `userId`） | `unavailable` | 同上（读出一个空房间比说"没连上"更坏） |
| `ROOM_NOT_FOUND` / `ROOM_FULL` / `ROOM_ALREADY_STARTED` / `ALREADY_IN_ROOM` / `NOT_IN_ROOM` / `NOT_HOST` / `NOT_ENOUGH_PLAYERS` / `NOT_ALL_READY` / `CANNOT_KICK_SELF` / `MEMBER_NOT_FOUND` / `QUEUE_MODE_CONFLICT` / `GAME_ROOMS_OFF` / `BAD_*` / `SEATS_LOCKED` | `code` | 底栏按 `lobbyReasons.roomCodeText` 说人话；不退回（房间还在，接着等 / 改操作） |

- **404 有两种**：服务端说「没有这间房」是 404 + `ROOM_NOT_FOUND` → `code`（界面说"房间码不对或已过期"）；
  老服务端根本没有这条路是 404 + 没有业务码 → `unavailable`。判据是**回包里的 code**，不是状态码。
- `message` 只进日志（英文、给老 App 兜底），**一个字都不上屏**。
- `GAME_ROOMS_OFF`（503）也照实说"这台服务器把房间服务关掉了"，然后按本机 AI 开局 ——
  能力位是会话级缓存，运维中途关掉时这一条还能兜住。

### 4.3 轮询 / 超时 / 退回策略

所有定时器只有一处：`ui/useLobbyOnline.ts`（组件卸载 / 换屏 / 关卡就 cleanup；store 里没有 setTimeout）。

**等匹配**
- 点 4/8 人 → `POST /api/game/queue` 进队；之后 **2 秒一拍，POST / GET 两拍一换**：
  - POST（第 0、2、4… 拍，约每 4 秒）= 续队 + 撮合（服务端的 `tryMatch` 只在 `enqueue` 里跑）+ 90 秒心跳；
  - GET（第 1、3、5… 拍）= 只读状态。
- ★ 为什么不是"全 GET"：服务端的撮合**只在 POST 里**，只 GET 的话四个人齐了也没人建房。
  ★ 为什么不是"全 POST"：匹配成功之后本人已经是房间成员，`enqueue` 会先查"你在不在房里"，
  下一发 POST 回 **409 `ALREADY_IN_ROOM`** 而不是 matched —— 全 POST 会在拿到房号之前把自己判成失败
  （2026-11-24 dev 实测：房间建出来了、客户端却退回了本机 AI）。收到这个 409 时改发 GET 读 matched + 房号。
- **60 秒上限**：到点主动停拍、`DELETE /api/game/queue`、底栏写「没匹配到真人，先用 AI 开局」，
  这一屏换成"我 + AI 补位"，玩家点「用 AI 开局」就按现有本机流程开（**不自动把人拖进对局**：
  那句话要让人看得见；再点一下是他的选择）。
- 轮询里任何接口不可用 / 超时 → 停拍 + 退本机 + 同一句「没连上房间服务，先用 AI 开局」。

**房间里**
- `GET /api/game/rooms/:code` 每 2 秒一拍：成员进出、准备状态、房主转移、开局都靠它。
- `status === "playing"` → 停拍，两个入口（房主点开始 / 别人开的局）汇到同一条路：
  `startFromLobby(room.size)` 建本机局（座位数 = 房间座位数，空位 AI 补），`closeLobby` 顺手退掉服务端房间
  （联机房间只是"谁跟谁一桌"的凭据，本机对局一开就没用了；留着下一局会撞 `ALREADY_IN_ROOM`）。
- `ROOM_NOT_FOUND` / `NOT_IN_ROOM` / `closed` → 退回本机同人数房间（AI 补位）+ 原因。
- **被房主踢掉**：房间还在、快照也读得到，但成员表没有我 → 退回本机房间，底栏「你被房主移出房间了」。
  （不认这一条的话，被踢的人会停在一间"自己不在了"的房间里，点准备才吃一个 `NOT_IN_ROOM`。）
- 快照连续失败 / 超时 → 退回本机房间，底栏「没连上房间服务，先用 AI 开局」。

**自定义房间的"真人不够"**
- 服务端 `custom` 开局**至少 2 个真人**（不看选了几座），且全员 ready。
- 房间里只有我一个真人时，房主那颗键直接是「用 AI 补位开局」+ 一句「服务端要至少 2 个真人才开局；
  现在只有你，点一下先用 AI 补位开一局」——点了就退掉联机房间、按本机 AI 补位开局（不先撞一次 409）。
- 真人 >= 2 时房主点「开始对局」走 `POST /start`；`NOT_ALL_READY` 照实说"还有队友没点准备"，
  `NOT_ENOUGH_PLAYERS`（有人中途走了）→ 换成本机 AI 房 + 原因，再点一次就开。

**退出 / 收尾**
- 关大厅 / 回大厅 / 离开房间 / 开局：主动退房 + `DELETE /queue`（开局后那一行 matched 也要清，
  它会在服务端留 10 分钟）。退房请求失败只在控制台留一行、底栏说「这间房可能还挂在服务端」。
- 不把"退房"挂在组件卸载上：React StrictMode 的假卸载会先跑一次 cleanup，在那里退房会让 dev 里
  刚建好的房当场散掉。真崩溃 / 杀进程由服务端兜底（waiting 房 30 分钟、playing 2 小时、排队心跳 90 秒）。

### 4.4 退回本机 AI 的触发条件（一张表）

| 触发 | 退到哪 | 底栏那一句 |
|---|---|---|
| 能力位 `gameRooms` 不是 true / 还没探到 | 本机匹配 / 房间 | 没连上房间服务，先用 AI 开局 |
| 建房 / 进房 / 进队 请求不可用或超时 | 本机 | 同上 |
| 匹配 60 秒没等到真人 | 本机匹配（AI 补位） | 没匹配到真人，先用 AI 开局 |
| 房间里快照连续失败 / 超时 | 本机房间（同人数） | 没连上房间服务，先用 AI 开局 |
| 房间已关闭 / 已过期 / 我不在成员表里 | 本机房间（同人数） | 没有这间房… / 你被房主移出房间了 |
| 自定义房间只有 1 个真人 | 本机房间（同人数） | 服务端只算真人座位（至少 2 人），已切回本机 AI 补位 |
| 退房请求失败 | 界面已退回大厅 | 没连上房间服务：这间房可能还挂在服务端 |

## 五、怎么验的（2026-11-24 接真）

1. `node scripts/check-game-rules.mjs` → **938** 条；`check-game-bots.mjs` → **1236** 条；
   `check-game-lobby.mjs` → **100** 条（纯状态机，本轮只给 `LobbySeat` 加了展示用 `name?`）。
2. `node scripts/check-i18n.mjs` → **en 缺译 0**（新增 40 条英文文案，同一 PR 进 `en.po`）。
3. `npm run build` 绿（tsc + lingui extract + 全部 check + vite build）。
4. 本地服务端（`ideahub-server`，`MONGO_URI` 指本机 Mongo；`CORS_ORIGINS` 临时加上 dev 的源，
   **没改服务端一行代码**）+ `npm run dev`，两个来源（`localhost:5178` / `127.0.0.1:5178`，
   localStorage 按源隔离）各登一个测试账号：
   - **4 人匹配**：浏览器 A 点 4 人匹配 → `POST /queue` 回 `1/4`；用 B/C/D 三个账号直接调
     `POST /api/game/queue` 填到 4 人 → 最后一发返回 `matched` + 房间码；A 的下一拍（GET 或 POST→409→GET）
     进房间屏，成员表 4 个真人（lobbya 房主 + lobbyb/c/d，服务端快照逐个对过）。
   - **房主开局**：A 点「开始对局」→ `POST /start` → 房间 `playing`；A 自动建 4 人本机局（me + 3 AI）、
     大厅收掉；A 离开后服务端房主自动转移给 lobbyb（`hostId` 变了、memberCount 3）。
   - **自定义房间**：A 建 `custom` 4 座（`WLYEU2`）→ B 在第二个来源的大厅「加入房间」输入码进房
     → 屏幕上 `2/4`、lobbya 房主、我未准备、两个空位写「AI 补位」；B 点「准备」→ A 的下一次轮询看到
     `ready:true`、`canStart:true` → A 点「开始对局」→ 两边都自动建 4 人本机局（各 2 个空位 AI 补）、
     两人都离开 → 服务端房间 404（当场删掉）。
   - **踢人**：A 建房（`XALTF5`）→ B 进房 → A 点 B 那一格的「踢掉」→ 服务端成员表只剩 A；
     B 的下一拍发现自己不在成员表 → 自动退回本机 4 人 AI 房 + 底栏「你被房主移出房间了，先用 AI 开局」。
   - **60 秒上限**：A 点 8 人匹配（只有自己）→ 队列 `1/8`；60 秒后 store 变
     `online:false / note:queue-timeout / queue:null`，界面换回"我 + 7 个 AI 补位" +
     「没匹配到真人，先用 AI 开局」，`GET /queue` 服务端回 `idle`（取消排队成功）；之后再等 7 秒
     没有新的 `/api/game/queue` 请求（轮询确实停了）。
   - **断开退回**：停掉本地服务端 → 大厅能力位探不到（`serverOnline:false`）→ 点 4 人匹配
     **一个房间请求都不发**，直接是"我 + Rival A/B/C（AI fill）" + 「没连上房间服务，先用 AI 开局」；
     点「用 AI 开局」正常开 4 人局。
   - **自定义房间只有自己**：A 建房（`FJHR7X`，1/4 真人）→ 房主键是「用 AI 补位开局」→ 点了之后
     本机 4 人局开起来、服务端房间 404（先退房再开）。
5. 真机（`3C15CJ00C8V00000`）：`npm run apk:release` 出 **release** 包（`com.ideahub.branchvideo`，
   不是 debug）→ `adb install -r` 成功（versionCode 93 / 2.81，和装之前同一个版本号）→ 启动后
   首页 / 创意工坊都能开，**但这台机器上的 release 包当时是登出状态**：点「我的仓库」只到登录页
   （登录页有密码登录，我们手里没有主人的生产账号密码；没有当场注册生产账号）。所以"真机上看一眼大厅"
   **没看到**：联机大厅在 `/studio` 的 `RequireAuth` 后面，登录墙挡住了。dev 两个来源上的联机流程
   （§五-4）是这一轮的真凭据；真机只证了"release 包能装、能起、能连服务器"。
   真机观感要主人在已登录的那台 release 上补看一眼。

## 六、还没做 / 剩下的风险

- ~~**对局本身没有联机**~~：2026-11-24 接上服务端回合引擎之后，**交片 / 展映 / 点赞 / 投票 / 结算 / 下一回合**
  已经是服务端在推进（§七）。**推送**也已接上（§7.10：`GET /rooms/:code/stream` 的 SSE，2026-11-24）——
  "WebSocket"这句从此不成立，剩下的仍然没有：回合级断线重连（流断了是**退回 2 秒轮询**继续打，不是找回失去的那几秒）。服务端事件端点已上线，联机事件 2/4/6 与单机事件回合不同，待产品决定是否对齐。
- **空位 AI 的口径（2026-11-24 改口）**：联机房间的空座位**不参加服务端回合**（服务端的回合只算真人成员，
  结算榜里没有 AI）。房间里只有 2 个真人时，这一局就是 2 人局。旧文档里"空位由 AI 补齐"那句
  只对**本机大厅**成立（服务端房间的空位不再补 AI）。
- **8 人匹配没有单独跑满一桌**：4 人匹配已经用 3 个 API 会话 + 1 个浏览器跑通；8 人走的是同一段代码
  （只差 mode / size 与 7 个 API 会话），本轮只验到"进队 / 超时退回"，没验到"8 个真人建房间"。
- **断线重连 / 心跳续命**：客户端侧断网会**明确说一句**然后退回单机（§七-6）；服务端那间房靠
  30 分钟寿命 / 90 秒排队心跳清掉。**App 被杀 / 刷新 / 切后台**的重连已经补上（§7.2 最后一条）：
  房间还活着且我在成员表 → 回到同一局、服务端当前回合；房间没了 → 回大厅并说「这一局的房间已经结束」。
  对局中**断网**（轮询连续失败）仍然按"改成单机继续"处理，不会自己重连回联机。
- **`ALREADY_IN_ROOM` 的收尾（2026-11-24 修掉了）**：如果某次退房请求真的失败（比如关大厅那一刻断网），
  服务端还留着这个人；下一次建房 / 进队会回 `ALREADY_IN_ROOM`。**旧行为**只照着说一句"你已经在另一间房里"、
  **没有退出键**，要等 30 分钟房寿命或去另一台设备退（真机验收就撞上了这间房：服务端已把房建出来、
  客户端却以为失败退回本机）。**现在的行为**（§7.12）：
  · 服务端在 `ALREADY_IN_ROOM` 回包**顶层**带 `roomCode`（create 与 join 两条分支都带；join 的
    "你本来就在这间房"那一支还带整份 `room` 快照），客户端据此在大厅底栏摆「你还在房间 XXXXXX，退出后重试」
    + 一颗「退出那间房」的键；点它 `POST /rooms/:code/leave`，成功之后按**原意**（建房 / 进房 / 排队）自动重试一次；
  · **契约缺口（服务端侧，App 改不了）**：没有"我当前在哪间房"的只读端点（`GET /api/game/queue` 只在
    matched 那一行带房号），也没有"按账号退掉所有房"。所以客户端只能在收到 `ALREADY_IN_ROOM` 之后才知道房号；
    老服务端 / 别的实现若不回 `roomCode`，App 会先 `GET /api/game/queue` 尽力找，再"重放一次原意"让服务端
    把房号再说一遍 —— 都不行时只能如实说"你还在别的房间里"并把键摆着（真到这一步要服务端补字段）。
- **大厅没在真机上被人看过**：本轮 release 包装上了、也能起，但那台机器上的 release 是登出状态
  （见 §五-5），`/studio` 在登录墙后面，没有主人的生产账号密码就进不去；观感与"真机上顺不顺手"
  要主人在登录着的包上补看一眼。
- **「✕ 结束对局」在选风格屏不可见（历史问题，已修）**：`StylePick` 曾被 z-40 全屏遮住顶栏；退出键已补，见 `game-lobby-ui-b-c.md` §10.3-3。

## 七、联机回合：房间里的这一局跟服务端走（2026-11-24；2026-11-23 接事件与结束状态）

服务端回合引擎的契约正本在 `ideahub-server` 的 `routes/gameRoom.routes.js` + `services/gameRound.service.js`
（2026-11-24 那一轮**没改服务端一行**；2026-11-23 这一轮的服务器一侧改动在 `ideahub-server` #158：
`rounds/events*` 两个端点 + 房间快照的 `state` / `winners` / `finishedAt`，App 只照契约接）。
App 这一侧只做"把服务端的事实接回本机状态"，榜与扣血**一个数都不重算**。

### 7.1 两条路的判据：什么时候联机、什么时候退回单机

| 条件 | 走哪条路 |
|---|---|
| 大厅里 `roomsAvailable()`（`health.gameRooms`）为真 **且** 这一局是从服务端房间开出来的 | **联机回合**：房主开局后先 `POST rounds/start`，双方读到回合快照才建本机局 |
| 能力位为假 / 房间是本机的 / `rounds/start` 或 `rounds/current` **真连不上**（超时、5xx、老服务端） | **本机单机**（`startFromLobby`）：底栏说「连不上回合服务（网络/服务异常），这一局改成单机继续」 |
| 房间已 `playing`、`rounds/current` 还是 `ROUND_NOT_FOUND`（房主还没建回合） | **继续等**（正常时序，不降级）：房间屏 / 底栏说「房主还没开始这一回合」，见 §14.1 |
| 中途轮询失败 / 房间没了 / 被移出房间 | 同上：**明确一句**，把本机 loop 接回来（补齐 AI 这一期的动作），不静默 |

- 联机开局**不退房**：`closeLobby({ keepRoom: true })` 只清大厅界面、收掉队列行；房间码交给回合引擎。
  退房只在**对局结束**（结束对局 / 返回大厅）由 `roundsStore.leaveNow` 做。
- 本机那几个 AI 座位**不参与联机回合**（服务端只认真人成员）；它们只是本机商店 / 摆卡界面的座位。
  对手条在联机局里画的是**服务端房间成员**（名字 + 服务端 hp），不是本机 AI。

### 7.2 阶段怎么对上

| 服务端 `phase` | 本机做什么 |
|---|---|
| `creating` | 本机照常走 选风格 → 商店 → 创作；创作屏交出片（服务端 `allSubmitted` 之前房主不能开演映） |
| `screening` | 本机阶段**强制**跟到 `screening`（不跑本机"全员交片"那道闸 —— 联机的全员 = 房间成员）；播服务端 entries |
| `voting` | 本机跟到 `voting`；投票 / 弃权写回服务端 |
| `settled` | 本机进 `round-end`：结算屏**只渲染服务端回包**，hp 用服务端值回写本机玩家；随后本机事件（见 7.5） |

- `POST rounds/start` 由**房主**在房间变 `playing` 之后发；其他人轮询 `GET rounds/current` 等回合出现。
  房主那一发回 `ROUND_ALREADY_STARTED`（双击 / 超时其实已建）时改读 current，不判失败。
- 房主推 `screening` / `voting` 用 `POST rounds/phase`；**非房主看到的是「等房主开始展映 / 投票 / 下一回合」**，
  不是灰按钮（任务点名）。
- **房主转移（2026-11-24 收口）**：`isHost` 不再是开局那一刻的常量 —— 对局里**每 2 秒**的那一拍
  同时读 `GET /rooms/:code` 与 `GET rounds/current`，用房间快照的 `hostId` 和 `session.myUserId` 比对，
  刷新 `session.isHost`（判据在 `studio/game/onlineHost.ts`，唯一一处）。旧房主退出后服务端把 `hostId`
  转给下一个人，**新晋房主在下一拍就拿到**「开始展映 / 去投票 / 📊 结算 / 下一回合」，
  剩下的人**不需要退出重进**。竞态（键还亮着的那一拍服务端已经换了房主）回 `NOT_HOST` / `WRONG_PHASE` /
  `ROUND_NOT_SETTLED` 时，客户端**拉一拍快照、不把"这一步只有房主能做"留在底栏**（那不是玩家做错了）。
- `POST rounds/next` 只有房主能发；所有人从轮询里读到新回合，本机跟着 `beginRound`（收入 + 新商店）。
  **服务端没有 8 回合上限**：本机 `beginRound` 加了 `allowPastLimit` 给联机这一条路（单机仍然拦第 9 回合）。
- **重连（2026-11-24 轻量版）**：开局成功时本机记一条 `{roomCode, myUserId}`（`onlineResume.ts`）；
  App 被杀 / 刷新 / 切后台回来时，App 根的 `OnlineResumeGate` 先 `GET /rooms/:code`：
  200 且我在成员表 + `rounds/current` 读得到 → 用房间快照 + 回合快照重建本机局（直接跳回服务端当前回合，
  见 `phases.resumeOnlineRound`）；房间没了 / 我不在成员表 / 已不在 playing → 清记录、回大厅并说
  「这一局的房间已经结束」。连不上时不删记录（下次冷启动再试）。
  ★ 卡组 / 金币 / 商店是本机事实（服务端不存）：重连之后**这一回合的桌面从空重开**，这是轻量重连的取舍。

### 7.3 交片（rounds/entries）

- 生成出片成功（GenSheet「用这一条交片」）或占位片（创作屏「用占位片交片」）都会先写本机这一期
  （`rules.submitRoundEntry`，单机的展映 / 结算要它），再发服务端：
  `{ prompt, cardNames（桌面卡 + 装备道具的名字）, videoUrl?, posterUrl?, placeholder, modelTier }`。
- 提示词上限取**本机规则与服务端更严的那个**：服务端 `PROMPT_MAX = 80`，本机带事件加成能到 120 ——
  联机屏按 80 显示与截断（否则写着 100 字，交片那一发被 `PROMPT_TOO_LONG` 拒）。
- 卡名最多 20 个（服务端 `CARD_NAMES_MAX`；满配 4 角色 + 道具上限加成可能到 21，截到 20 而不是整发被拒）。
- 提交成功后创作屏显式写「✅ 已交片，等其他人（x/y 已交）」，并弹一句轻提示「已交片，等其他人」——
  **不是**提交完就静默。服务端轮询到的 `entries` 里有没有我，是这句话的唯一判据。

### 7.4 展映 / 点赞 / 投票

- 展映屏（`OnlineScreeningPanel`）**照服务端 entries 的顺序播**，不自己排序；一条一条播 + 进度条与单机一样。
- 点赞 → `POST rounds/like {targetUserId}`；**联机版禁止自赞**（服务端 `CANNOT_LIKE_SELF`）：
  自己那条不摆点赞键，并写一句「联机版不能给自己的片子点赞」。
- 投票 → `POST rounds/vote {targetUserId}`（`null` = 弃权）；自己那条不列出来（不能自投）。
  服务端快照不暴露"我弃权了"，所以弃权只在本机 `roundsStore.abstainedRound` 记一笔（只影响界面）。
- 被淘汰的人不能交片 / 点赞 / 投票（服务端 `PLAYER_ELIMINATED`）：界面先把按钮挡住并说清楚。

### 7.5 结算 / 扣血 / 下一回合 / 事件

- **榜与扣血只渲染服务端 `settlement`**：`ranking[]` 的顺序就是服务端给的综合名次，`damage` / `hp` /
  `eliminated` 原样念；本机不跑 `rules.settleRoundFromVotes`，也不自己排名次。
- `hp` 用服务端值回写本机**我这个玩家**（HUD / 结算屏那个 ❤ 是服务端的数）；对手血量来自结算行 / 房间快照。
- 全员表态（`votesPending === 0`）之后**任何成员**都能触发结算（服务端契约），App 在轮询里自动调一次；
  房主那颗「📊 结算」随时可点（服务端允许房主提前结算）。
- 结算里带 `winners` = 这一局结束 → 本机直接进 `over`（所有人同一拍看到胜者）；**不带不代表没结束**
  （平局时服务端会把空数组省掉 → 靠下面那条房间快照的判定）。
  `rounds/next` 回 `GAME_OVER` 时（只有房主会收到，带顶层 `winners`）也进 `over`。
- **平局 / 结束的非房主感知（2026-11-24 收口；2026-11-23 改成读协议字段）**：`rounds/next` 只许房主发、
  且服务端**先判房主再看胜负**，非房主永远拿不到那个 `GAME_OVER`；平局时服务端连 `settlement.winners`
  都省掉（空数组被 `gameRound.settlementOf` 丢掉）。所以结束判定归到 `onlineHost.roomOverOf` 一处，
  今天**首读房间快照的 `state` / `winners`**（服务端 2026-11-23 起给了，见下面那条）。
  ★ 老服务端（没有 `state`）才走那条过渡分支：在当前回合**已结算**时按服务端 `gameOverOf` 的同一口径
  （存活人数 ≤ `winnerTargetOf(当前房间成员数)`）从 `members[].hp` 推胜者（同血按 userId，与服务端同序；
  0 人存活 = 空胜者 = **平局**）；为什么卡 settled：中途有人退房也会让存活数提前达标，但那时还没结算，
  服务端 next 也不会回 `GAME_OVER`。
- 结束时所有端（房主 / 非房主）都在同一拍进 `over` 屏，显示服务端名单；平局显示「平局（同归于尽）」。
- **结束 / 平局改读服务端字段（2026-11-23 服务端补齐，`ideahub-server` #158）**：
  `GET /rooms/:code` 现在带 `state`（`waiting | playing | over`）+ `winners`（`[]` = 平局）+ `finishedAt`，
  判结束**只看 `state`**（`onlineHost.roomOverOf` 一处）：`"over"` → 进 over（`winners` 空 = 平局）；
  `waiting` / `playing` → **没结束**（有协议字段之后就不再按 hp 猜）。落库时机是房主 `rounds/next` 遇
  `GAME_OVER` 那一发（`markRoomOver`），所以房主 / 非房主在**同一拍**从同一份快照读到它，不需要谁点下一回合。
  ★ 老服务端没有 `state` 时只剩**一条过渡分支**：按服务端 `gameOverOf` 同口径从 `members[].hp` 推、
  只在 `settled` 时认（注释写明是过渡）；服务端补字段之后它永远走不到，攒到下线老服务端就整段删。
- **回合间事件由服务端出题（2026-11-23，G5 联机第三块）**：`health.gameEvents` 为真时，结算后读
  `GET rounds/events`（同一房间同一回合同一道题，**两端的 `eventId` 一样**），面板用服务端给的 `title` /
  `options`；选择写 `POST rounds/events/choice {optionId}`（幂等，第一选作数；跳过 = `"skip"`）。
  ★★ **只落 `effects.client`**（金币 / 档位 / 道具上限 / 免费刷新 / 随机卡）：`effects.server.hp` 在服务端
  这一次原子更新里就已经落库，本机**一个数都不再应用** —— 新血量从房间快照 `members[].hp` 读回来
  （`rules.applyOnlineEventChoice` 见到 client 里带 hp 会当场抛错：那是契约变了，不是"少加一次"）。
  金币仍然由 App 扣（服务端没有金币账户），扣钱与"摆不摆得起"都问 `rules.optionAvailable` 同一个 gate。
  ★ `allChosen` **只用来念一句**「全员都选好了 / 还有人没选」，**不拦下一回合**（服务端刻意不拦：
  效果在 App 本地落，卡在事件屏对整桌没有好处）。回包只有布尔、没有人数，所以没有 `x/y` 那个数
  （要它得服务端多给两个字段；本轮不改契约）。
  ★ 能力位为假 / 这一发不可用（超时 / 5xx / 形状不认识 / `GAME_EVENTS_OFF`）→ **退回本机事件**，
  界面明写「事件只在本机生效（不会影响别人）」；能力位还没探到时先停在结算屏、下一拍再问
  （不当服务端，也不急着判成本机）。

### 7.6 定时器与失败

- **联机回合只有一个定时器**：`ui/useOnlineRounds`（递归 setTimeout，一拍没回来不叠下一拍）。
  每拍**并发两发**：`GET rounds/current`（打什么）+ `GET /rooms/:code`（谁在推进 / 谁还活着 / 这局结束没有）。
  服务端 `game-room-poll` 限流 240/分钟，这一端只花 60/分钟；房间快照这一发失败**不切单机**
  （沿用上一份房主 / 血量，下一拍再问），回合那一发失败才算断线。
  **2026-11-24 起**：推送（§7.10）正常时这一拍放宽到 **15 秒**（`ROUND_POLL_LIVE_MS`），
  流断了 / 重连中立刻回到 **2 秒**；流正常时轮询那一发**传输层**失败不再判死这一局（主通道还在推），
  但服务端**明确回了业务码**（`NOT_IN_ROOM` / `ROOM_NOT_FOUND` …）照旧收场。
  它同时负责：对齐本机阶段 / 回合、刷新房主、判结束、到结算阶段取 settlement、掉线退回单机、对局结束退房。
- 大厅那一侧仍然只有 `ui/useLobbyOnline` 一个定时器；它多了一段"房间 playing 之后等回合铺好"的逻辑
  （房主建 / 其他人等）。**业务码 waiting 不设总上限、不降级**（§14.1）；只有真连不上连 3 拍才说一句再退回单机。
- 掉线退回单机时 `phases.fillLocalOpponents` 会补齐 AI 这一期的动作（交片 / 点赞 / 投票），
  所以"这一局改成单机继续"是真的能继续打完的，不是停在一屏不动。

### 7.7 已知限制

- **推送是不是单实例，看服务端那一拍**：线上 pm2 cluster + nginx，服务端 2026-11-24 起用
  **Redis pub/sub** 把"这间房变了"跨实例转发（`services/gameRoomBus`，服务端 #160）；`/api/ark/health`
  的 `gameRoomStreamShared` 说这一刻它是不是真的共享（true = 两个实例上的订阅者都能收到）。
  **但 App 这一版不读那一位、轮询永不撤**：旧服务端 / Redis 掉线降级期间推送还是单实例的，
  最坏情况是"别人交片要等一次兜底轮询才看到"（流正常时 15 秒），不是"永远看不到"。
  实测见 §7.12：真机上 push 帧到达 → 屏幕翻牌只有 **2ms**，慢的是服务端写库与网络那 1~2 秒。
- **事件只在"服务端出题"那一档才跨端**（见 7.5）：`health.gameEvents` 为假的老服务端上仍退回本机那一套
  ——那时各人抽各人的题，界面明写「事件只在本机生效（不会影响别人）」。`GAME_EVENTS_API=off`
  急停的那一发也会落到这条路（503 → 本地事件），所以它不是"老服务端专属"的退路。
- **老服务端的结束位（过渡分支，待下线）**：没有 `state` / `winners` / `finishedAt` 的服务器上，
  `onlineHost.roomOverOf` **只在回合已结算时**按服务端 `gameOverOf` 的同一口径（存活 ≤ 胜者名额）从
  `members[].hp` 推。口径与服务端一致（同血按 userId、名额按当前成员数），但这是**镜像规则**不是协议字段：
  老服务端若改 `gameOverOf`（名额 / 排序 / 提前收局），这里必须同 PR 跟着改。新服务端给了 `state` 之后
  这条分支永远走不到（`state` 有值就照读），攒到老服务端下线可以整段删掉。
- **事件回包只有布尔 `allChosen`、没有「几个人选了」**：所以事件屏念的是「全员都选好了 / 还有人没选」，
  不是 `x/y`。要那个数得服务端在回包里多给两个字段（本轮不改契约）。
- **重连是轻量的**：只找回"同一局、同一回合、同一批对手"，**卡组 / 金币 / 商店 / 已摆的卡不恢复**
  （服务端不存本机牌桌）；`phases.resumeOnlineRound` 只补发**一回合**收入（重连那一回合要有钱买东西，
  也不能靠刷新刷金币）。记录在 `localStorage`（按账号对），超过 6 小时不再尝试（playing 房寿命 2 小时）。
- **中途离开对局**（关掉工坊 / 杀进程）不会主动退房，靠服务端 playing 2 小时寿命收掉；
  现在重进会**自动回房**（见 7.2 重连），但只在"记录还在 + 房间还活着"时。
- **中途有人退出**：对手条 / 成员数来自 `session.members`（开局快照），成员血量靠 `memberHp`
  （结算覆盖）；有人退房后成员名单本身不会跟着缩，`x/y 已交` 的分母可能偏大。结束判定读的是
  **服务端房间快照的当前成员**（不受影响）。要补的话是每拍把 `session.members` 一并刷新。
- **本机 AI 座位在联机局里不做任何动作**（它们不参与服务端回合）；商店里买卡 / 摆卡只影响**我这个真人**这一期交的卡名与本机出片。
- **换语言之后历史交片的卡名**是交片那一刻界面语言的字符串（服务端只存字符串，没有卡目录翻译）。
- **房主换手没有单独提示**：新晋房主看到的是阶段条上多出推进键（任务口径：提示条改成键）。
  如果希望"你成为房主了"那句轻提示，是下一轮的小改动（要新增文案 + 一次 `GameNotice`）。

### 7.8 怎么验的（2026-11-24 接回合引擎 + 房主转移 / 平局 / 轻量重连收口）

1. `node scripts/check-game-online.mjs` → **126 条**（正例 124 / 反例 2：阶段对齐 / 下一回合 / 第 9 回合 /
   掉线补齐 AI / 本机事件 + **房主转移**（hostId 换人后 isHost 翻转、阶段键跟着换手）+
   **平局结束**（服务端没 winners 时按 hp 推、同归于尽 = 空胜者）+
   **重连**（resumeOnlineRound 只补一次收入））；`check-game-rules` 938 / `check-game-bots` 1236 /
   `check-game-lobby` 100 不变。
2. `npm run build` 绿（tsc + lingui extract + 全部 check + vite build）；`check-i18n` → **en 缺译 0**
   （本轮新增 3 条：平局 / 房间已结束 / 重连没连上）。
3. 本机服务端（`ideahub-server` 最新 main = 回合引擎那一版；`MONGO_URI` 指本机 Mongo 的测试库，
   `GAME_ROUNDS=on`，**没改服务端一行**）+ `npm run dev`（这一轮 dev 在 **5178**，服务端 4000），
   两个来源（`localhost:5178` / `127.0.0.1:5178`，localStorage 按源隔离）各登一个测试账号
   （lobbyr1 房主 / lobbyr2 客人），另用两个 API 会话（lobbyr3 / lobbyr4）补齐 4 人桌
   （只调 `join` / `ready` / `entries` / `vote`，不经过界面）：
   - 建房 `BWSDNP`（custom 4 座）→ 4 人进房 / 准备 → lobbyr1 点「开始对局」；两边都进本机对局。
   - 第 1 回合：4 条占位片（A/B 界面、C/D API）→ 房主展映 → 投票 → 自动结算 → 房主「下一回合」
     → `round:2, phase:"creating"`，两边商店重开。
   - **房主转移（本轮重点）**：第 2 回合刚开始，lobbyr1 点「✕ 结束对局」（= 退房）。
     lobbyr2 的下一拍（≤2 秒）里 `GET /rooms/BWSDNP` 的 `hostId` 已经变成 lobbyr2、
     `__rounds.session.isHost` 翻成 `true`、房间成员只剩 3 个真人；lobbyr2 界面上出现
     「▶ 开始展映」→「🗳 去投票」→「📊 结算」→「➡ 下一回合」，并且真的把回合推到了
     `round:3, phase:"creating"` —— **没有退出重进**。旧房主退出前那边一直是「等房主…」的提示条。
   - **平局（非房主也能知道结束）**：另一个房间 `9Z8ZT4`（4 人桌），把本机 Mongo 里
     `members[].hp` 全改成 5 再让房主结算：`ranking` 四行全部 `hp:0 / eliminated:true`，
     服务端结算回包**没有 `winners`**；房主（lobbyr1）与非房主（lobbyr2，他全程没点过下一回合）
     都在同一拍进了 `over`，屏幕上是「🏁 本局结束 / **平局（同归于尽）** / 胜者由服务端判定」，
     `__rounds.winners === []`、`__game.onlineWinners === []`。
   - **轻量重连**：lobbyr2 在第 3 回合刷新整个页面 → 回来后还是 `BWSDNP / round:3 / creating`、
     `__game.online.roomCode === "BWSDNP"`、`session.isHost === true`；金币 9
     = 初始 4 + **一回合**收入 5（只补一次，不是补发 3 回合）。
   - **房间没了**：把一条指向不存在房号（`ZZZZZZ`）的恢复记录写进 localStorage 再刷新 →
     大厅打开、底栏「这一局的房间已经结束」、记录被清掉、`__game.state === null`。
   - **回归（本轮自己撞出来并修掉）**：连开第二局时第 1 回合结算不落地（投票屏卡住）——
     `ui/useOnlineRounds` 的去重键从"回合号"改成"**房间码:回合号**"；修完第二局的结算正常应用。
4. 真机这一轮**没跑**（这台机器没有连着已登录的 release 包）；上面是 dev 两个来源 + 本机服务端的真凭据。
   真机观感要主人在已登录的 release 上补看一眼。

### 7.9 怎么验的（2026-11-23 事件与结束状态接到服务端）

1. `node scripts/check-game-online.mjs` → **190 条**（正例 185 / 反例 5）。新增/改写的是三块：
   第 7 节改读 `state`（`winners: []` = 平局也进 over，判据 `overDecidedOf`；老服务端那条过渡分支单独断言）；
   第 9 节钉住"服务端事件**只落 `effects.client`**"（hp 一点不动、金币照扣、`eventPicks` 只落一次、
   client 里带 hp 当场抛错）；第 10 节钉住"服务端给全量选项、按本机档位 / 连胜筛"；
   第 11 节钉住"能力位为假 / 那一发失败 → 退回本机事件"。
2. `npm run build` 绿（tsc + lingui extract + 全部 check + vite build）；`check-i18n` → **en 缺译 0**
   （本轮新增 8 条：服务端出题那一句 / 全员选好 / 还有人没选 / 正在读服务端事件 / 服务端回血 /
   事件只在本机生效 / 服务端给的 hp / 档位不够那一句）。
3. 本机服务端（`ideahub-server` #158；`MONGO_URI` = 本机 Mongo 的测试库 `ideahub-g5events`，
   `GAME_ROOMS` / `GAME_ROUNDS` / `GAME_EVENTS_API` 全开，`/api/ark/health` 的三个能力位都是 true）
   + `npm run dev`（这一轮 dev 在 **5178**，服务端 4000）。两个来源（`localhost:5178` / `127.0.0.1:5178`，
   localStorage 按源隔离）各登一个新建测试账号（g5a 房主 / g5b 客人），custom 4 座房
   （服务端 `requiredPlayers` 只看真人 = 2），用 `window.__lobby / __game / __rounds` 驱动（与上一轮同一条
   自动化路子），**事件那一屏两次都是真的去点了卡 + 确认**：
   - 房间 `AG425B`：第 1 回合结算后 `eventState:"none"`（第 1 回合本来就不是事件回合）；
     第 2 回合结算后**两边** `__rounds.event.eventId === "model-arms-race"`、`eventState:"server"`、
     `onlineLocalEvents:false`，面板上是服务端的题面（「事件 · 模型军备」），两条升级线已按本机档位筛掉。
   - 各选一项：g5b 点「金币大使」（client `gold+4`）→ 金币 9→13、hp 80→80；g5a 点「批量采购」
     （client `next-round-cost-half`、cost 5）→ 金币 9→4、hp 90→90；两边的 `myChoice` 都写回服务端，
     而且**没等对方选完**就进了 round-end（`allChosen` 不拦下一回合）。
   - 房间 `EZ2SU3`（第 2 回合事件 = 补给站）：g5b 点「医疗补给」（`effects.server.hp = 15`、client 空）→
     金币 9→6、**hp 80→95**（只加了一次 15；两边都应用会是 110，封顶也会是 100）；
     服务端库里 `members[].hp = 95`、`eventPicks` 只有这一条；本机那个 ❤ 也是 95（从房间快照
     `members[].hp` 读回来的），g5a 那边看到对手血量同样是 95。
   - **平局**：房间 `AG425B` 第 3 回合先把库里 `members[].hp` 改成 5（"打空 hp"的等价做法，与上一轮同一条），
     双方照常交片 / 投票 / 结算 → `ranking` 两行 `hp:0 / eliminated:true`、结算回包**不带** `winners`；
     房主点「下一回合」拿 `GAME_OVER` 那一发之后房间落成 `state:"over"` + `winners: []` + `finishedAt`，
     **非房主那一端（全程没点过下一回合）在下一拍（≤2 秒）也进了 over 屏**，屏幕上是
     「🏁 本局结束 / 共 3 回合（联机）/ **平局（同归于尽）** / 胜者由服务端判定」，
     `__rounds.winners === []`、`__game.onlineWinners === []`。
4. 真机这一轮**没跑**；上面是 dev 两个来源 + 本机服务端的真凭据（`AG425B` / `EZ2SU3` 两个房）。
   「能力位为假 → 退回本机事件」只有 `check-game-online` 第 11 节的正反例，**没有**真的把
   `GAME_EVENTS_API` 关掉再打一局（下一轮要验就在起服务端时不带上这个开关）。

### 7.10 推送：一条 SSE 长连接（2026-11-24，服务端 server#159）

服务端：`GET /api/game/rooms/:code/stream`（`text/event-stream`）。App 侧的实现分布在三处，
**每一处都只有一份**：

| 在哪 | 管什么 |
|---|---|
| `api/game/roomStream.ts` | 建连 / 关连接 / 认事件名（`snapshot` / `update` / `ping` / `error` / `end`）/ 把帧里的 `{room, round}` 交给轮询那份解析器 |
| `api/sseBody.ts` | 响应体 → 帧（跨 chunk 半帧 / `\r\n` / 多行 data / 注释行）；`api/stream.ts`（AI 客服那两条流）也走它 |
| `ui/useOnlineRounds.ts` | **唯一**决定"开不开 / 什么时候重连 / 什么时候关"的地方；轮询间隔也在这里跟着切换 |

- **为什么不用 EventSource**：它带不了 `Authorization` 头（服务端留的 `?token=` 只是给 EventSource 的兜底）。
  这里走 `fetch` + `ReadableStream`，token 与全仓其它请求同一个来源、**不进 URL**。
- **帧格式**（服务端契约）：`snapshot` 建连即来（`round` 可能为 null = 还没开第一回合）；
  `update` 之后每次变化都推**整份**快照；`ping` 每 20 秒一次（**data 是空串**，不是没有 data 行）；
  `error` 发完就关；`end {reason:"lifetime"}` 是 30 分钟寿命到，客户端重连。
- **同一个应用函数**：推送帧的解包用 `rooms.remoteRoomOf` / `rounds.remoteRoundOf`（与轮询同一份），
  应用用 `roundsStore.applyRemote`（与轮询同一份）。推送**只是更快地拿到同一份东西**。
  ★ 推送帧里没有结算榜 / 事件：`settleIfDue` 会照旧 `POST rounds/settle` 取回来（与轮询同一处）。
  ★ 推送与轮询可能抢：轮询**在飞的时候**推送应用过快照，那一拍轮询结果整份丢掉（`roundsStore.pushSeq`）——
  否则 HTTP 响应晚到会把刚推来的 `allSubmitted:true` 盖回 `false`（本机实测撞到过，见那边的 ★★）。
- **能力位**：`health.gameRoomStream`（`data/serverCaps.serverGameRoomStream`）。
  读法是 `api/game/roomStream.roomStreamCapability()` 一处，返回 **true / false / null 三态**：
  · false（老服务端）= **一条流都不开**，就是改版前那套 2 秒轮询；
  · null（冷启动健康端点那一发还在飞 / 刚刚失败、`serverCaps` 要 30 秒后才允许重探）= **过 5 秒再问一次**，
    不把这一局永久关掉（2026-11-24 追延迟时发现这条缝：那个窗口里原来的写法会整局悄悄停在 2 秒轮询上，
    底栏连"实时"两个字都不摆）；探到了这一条 effect 会重跑、把流开起来。
- **降级**：流正常 → 轮询 15 秒；流断开 / 重连中 / 已放弃 → 轮询 **2 秒**，底栏一行小字
  「实时连接断了，正在用轮询」（正常时是「实时连接中」）。**轮询一拍都不停**：推送是单实例的（§7.7）。
- **重连**：`end` / 网络错 / 5xx / 半截帧 → 指数退避 **1s、2s、4s、8s、15s（上限 15 秒），最多 5 次**
  （`studio/game/streamRetry`，构建里 `check-game-stream.mjs` 实跑）；5 次都失败就停流、彻底用 2 秒轮询。
  **不重连**的那几种（重连只会把同一句话再要一遍）：`ROOM_NOT_FOUND` / `NOT_IN_ROOM` / `GAME_ROOMS_OFF` /
  `TOO_MANY_STREAMS`（429，服务端契约就写着"停止重试"）/ 401 / 404 / 200 + HTML（老服务端）。
- **心跳看门狗**：45 秒没有任何字节就当这条连接死了（心跳 20 秒一次，漏两拍才判）。手机切飞行模式 /
  Wi-Fi 掉线时 `reader.read()` 会挂在半开连接上直到内核放弃（几十秒到几分钟）—— 没有它，界面会一直写着
  「实时连接中」而对面的交片要等 15 秒那一拍轮询才看到。
- **清理点**（服务端每用户只许 **2 条**并发，泄漏一条就是下一次重连 429）：
  `ui/useOnlineRounds` 那个 effect 的 cleanup —— 离房（`roomCode` 变 null）/ 离开工坊 / 转竖屏（`GameLayer` 卸载）/
  对局结束（`winners` 非 null）；`roomStream.ts` 里 `close()` 幂等，且**任何一条收尾路径**（end / error / 断网 /
  调用方 close）都会 `AbortController.abort()` 关掉底层连接。
- **状态那一行小字**：`roundsStore.stream` 三态 `live` / `retrying` / `polling`（`off` 不摆），
  话只有 `roundsReasons.roundStreamText` 一处说（`retrying` 与 `polling` 是同一句 —— 对玩家是同一件事）。

### 7.11 怎么验的（2026-11-24 SSE）

1. `node scripts/check-game-stream.mjs` → **44 条**（正例）：服务端 `frameOf` 的**逐字格式**喂进真实的
   `api/sseBody` 读循环 —— 一 chunk 两帧 / 一个事件切三块 / CRLF / 心跳空 data / 多行 data + 注释行 /
   末尾没有空行的半帧（flush）/ UTF-8 多字节字符跨块 / 没有 `ReadableStream` 时走 `readText`；
   重连表 1s→2s→4s→8s→15s、5 次封顶、第 6 次停流；再加 15 条源码断言（Bearer 不进 URL / `withAppVersion` /
   帧切分只走 `sseBody` / 认 Content-Type / `close()` 与收尾都 abort / 能力位唯一判据 /
   `ROUND_POLL_LIVE_MS` / 推送与轮询共用 `applyRemote` / 流正常时轮询失败不切单机）。
2. `npm run build` 绿（tsc + lingui extract + 全部 check + vite build）；`check-i18n` → **en 缺译 0**
   （本轮新增 2 条：实时连接中 / 实时连接断了，正在用轮询）。
3. 本机服务端（`ideahub-server` main = SSE 那一版，本地 Mongo 测试库，`CORS_ORIGINS` 放行 dev 两个来源）
   + `npm run dev -- --port 5178`，两个来源（`localhost:5178` / `127.0.0.1:5178`，localStorage 按源隔离）
   各登一个新建测试账号（`sseA` 房主 / `sseB` 客人），custom 房 `PKXRTF`。真凭据：
   - **进入对局**：两边 `__rounds.stream === "live"`，底栏「实时连接中」；房主推进 / 交片都照常。
   - **① 对方交片**：`sseB` 用 API 交片（`POST rounds/entries`），`sseA` 的 store 在 **41ms** 后
     `snapshot.entries.length === 1`（比那一发 POST 的**回包还早 22ms** 到 —— 推送先到）；
     `sseA` 在界面上点「用占位片交片」后，`sseB` 的屏幕从「已交片，等其他人（1/2 已交）」
     翻到「全员都交片了（2/2）」用了 **36ms**（`Date.now()` 两边同机对比）。
   - **② 流断了**：把 `sseA` 的 `window.fetch` 对 `/stream` 打桩成必然失败（模拟"怎么都连不回来"），
     再重启服务端（真断了那一条）→ `live → retrying` 在 **0.5~2 秒**内，底栏立刻是
     「实时连接断了，正在用轮询」；5 次退避（1+2+4+8+15 = **30.2 秒**）后 `retrying → polling`
     （同一句话，不再重连）。整段期间**这一局没有被退回单机**（断网那几拍轮询失败被容忍，没留 fallback）。
     之后轮询实测 **2009 / 2014 / 2009 / 2016 / 2009 / 2010 ms**（2 秒一拍）；
     `sseB` 再交一版（换了提示词）→ 那一发 POST 回包之后 **1.69 秒** `sseA` 看到新提示词（≤ 一拍轮询）；
     房主 `sseA` 在轮询态下把阶段推到 `screening`，本机也进了展映屏 —— 对局能继续。
   - **③ 离房清理**：`sseB` 刚离房前，同一账号（App 那条 + 探针 1 条）再开第 3 条被服务端拒成
     **429 `TOO_MANY_STREAMS`，`details.active = 2`**（说明 App 那条确实占着服务端名额）；
     `__rounds.leaveNow()` 之后新建一间房（`CCNF9C`），探针**连开两条都拿到了 `event: snapshot`**、
     第三条才 429 `active:2` —— 旧连接已经关掉、名额释放了（泄漏的话第二条就会 429）。
   - **没验的**：能力位 `gameRoomStream` 为假的那条路（老服务端）只有 `check-game-stream` 的源码断言，
     没有真拿一台老服务端打一局；也没有真机。

### 7.12 真机验收那一轮的三件事（2026-11-24 晚：推送延迟 / ALREADY_IN_ROOM / 大厅陈旧数据）

这一轮的任务来自真机验收的三个问题。**服务端一行没改**（契约缺口只记在这里）。

#### 一、推送到底有没有生效：真机 + 线上服务端，证据

设备 `3C15CJ00C8V00000`，release 2.81 / versionCode 93 = main `c78bfc1b` 那一份
（量延迟时在同一个包上临时打开了 WebView 远程调试，**那个开关没有提交**；测完装回的是本分支的修复包，
版本号还是 93 —— 同一版本号覆盖装，登录态不丢）。线上 `https://api.ideahubs.org`
（`gameRoomStream=true`、`gameRoomStreamShared=true`）。测试账号 ssedbg1124a + 手机上的生产账号，
custom 房 `LFRRNN`（手机是房主）。

- `GET /api/game/rooms/LFRRNN/stream` → **200 + `content-type: text/event-stream; charset=utf-8`**；
  建连 **410ms** 后收到第一帧 `snapshot`（`members=2 round=1 entries=0 phase=creating`），之后 `ping`
  每 20 秒一次、每次变化一帧 `update`。底栏「实时连接中」不是摆设。
- **对方交片 → 手机翻牌**（对端那一发是在手机 WebView 里发的，同一个时钟）：
  - 请求发出 → 回包 **1263ms**；
  - 回包 → 手机收到 `update`（entries=2）**658ms**；
  - 收到 `update` → 屏幕文字翻到「（2/2 已交）」**2ms**。
- 手机 WebView 上量到的 API 延迟：`/api/ark/health`（不经库）190 / 401 / 199ms；
  `GET /game/rooms/:code` 1486 / 1110 / 1389ms；`GET /game/queue` 1030 / 1042 / 828ms；
  `rounds/current` 1256 / 1077 / 1076ms。
- **结论**：流是生效的，界面也是推送驱动的（2ms）。验收时量到的 2.18~3.08 秒是
  「服务端写库 + 跨太平洋 RTT + 推送扇出」那一段，不是轮询：同一份代码在真机上从请求发出到翻牌
  ≈ **1.9 秒**，其中手机自己那一发 POST 就 1.26 秒；真走 2 秒轮询时，流正常的那档轮询已经放宽到
  15 秒，量到的会是 0~15 秒的随机值，而不是稳定的 2~3 秒。
- 这一轮补了一条缝：能力位 `gameRoomStream` 是 **null**（冷启动健康探测那一发失败 / 还在飞）时，
  旧代码把整局永久当成"没有推送"（而且底栏连"实时"两个字都不摆）。现在 `ui/useOnlineRounds`
  在 null 时每 5 秒再问一次，探到就把流开起来。
- **渲染源**：`CreatePanel` 的「已交片 x/y」与 `PhaseBar` 的阶段条读的都是 `roundsStore.snapshot`
  （推送与轮询写同一份）；`check-game-stream` 钉住这一点，别有人改回"自己数一个本地计数"。

#### 二、`ALREADY_IN_ROOM` 死锁

- 现场（验收留下的那间）：手机账号在服务端有一间 `waiting` 房（房里就房主一个人），客户端却已经
  退回本机房间 —— 之后点建房只回「你已经在另一间房里」，要等 **30 分钟房寿命**。房号 `XXHAS5`
  （09:14Z 建、09:44Z 到期）；我们按服务端 `POST /rooms/:code/leave` 在到期前退掉、账号恢复。
- 服务端契约：`ALREADY_IN_ROOM` 回包**顶层带 `roomCode`**（create 分支：`roomCode` + `roomId`；
  join 的"你本来就在这间房"那一支还带整份 `room` 快照）。**契约缺口**（App 改不了，见 §六）：
  没有"我现在在哪间房"的只读端点，也没有"按账号退掉所有房"；客户端只能在撞上之后才知道房号。
- App 侧（这一轮）：
  - `api/game/rooms.RoomsFailure` 带上 `roomCode` / `room`（从 `ApiError.payload` 顶层读）；
  - 大厅底栏出 `in-room` 那一格：「你还在房间 XXXXXX，退出后重试」+ 一颗「退出那间房」的键
    （房号不知道时只说"别的房间"）；点它 → `POST /rooms/:code/leave` → 成功之后按**原意**
    （建房 / 进房 / 排队）自动重试一次；
  - **超时之后核对一次**：建房 / 进房这一发超时（`TIMEOUT`）时把同一发**幂等重发一次** ——
    服务端一人只能在一间房，重发要么真建成，要么回 `ALREADY_IN_ROOM`（带房号，说明第一次其实成了）；
  - `join` 撞上"我本来就在这间房"（回包带快照）时直接当进房成功，不把用户挡在自己房间外面；
  - 房间轮询连续失败 **5 拍（≈8~10 秒）**才退回本机（旧代码一拍就退：一次抖动就把还在服务端的房
    换成本机 AI 房，界面上看着还是"1/4"，房主键也变回「用 AI 补位开局」）。

#### 三、大厅数据陈旧导致误入 AI 单机局

- 判据收口在 `lobby.hostStartPlanOf` / `hostStartLabelOf`（纯函数；`check-game-lobby` 跑正反例）：
  - 刚读到的快照说真人够（≥ `requiredPlayers`）→ 走服务端开局；
  - 刚读到、真人不够 → 本机 AI 补位（服务端要至少 2 个真人，只有自己时这条路是对的）；
  - **没读到**最新快照：最近一次说够 → 走服务端；最近一次说不够但刚同步过（≤5 秒）→ AI 补位；
    最近一次说不够**且已陈旧**（或从没读到过）→ **先别开**。
  - 房主键：成员数 ≥2 →「开始对局」；真人不够且数据新鲜 →「用 AI 补位开局」；
    **数据陈旧 → 也写「开始对局」**（点了先强制刷新，不拿旧数据说"还是我一个人"）。
- 点开局：`lobbyStore.prepareStart` **先 `GET /rooms/:code` 强制刷新**，再按上面的判据决定；
  刷新失败且最近一次也不够 / 已陈旧 → 底栏「没读到最新的房间状态：先别开，等连上再试」，**不开局**。
- 大厅房间屏接上 SSE：`ui/useLobbyOnline` 用 `subscribeRoomStream` 收帧 → `lobbyStore.applyPushedRoom`；
  2 秒轮询照旧在（这条流**不做重连**，断了就靠轮询），对局开局时大厅卸载、这条流跟着关
  （服务端每用户限 2 条）。

#### 四、真机上怎么验的（2026-11-24 夜；release 2.81 / 93 + 线上服务端）

1. **推送 / 延迟**（数字见上面「一」）：手机 WebView 里以对端账号交片 → 回包 → push 帧
   627~658ms → 屏幕翻牌 **2ms**；从请求发出到翻牌 **1.88~1.92 秒**。底栏「实时连接中」，
   `/stream` 回了 200 + `text/event-stream`、建连 410ms 内一帧 `snapshot`。
2. **`ALREADY_IN_ROOM`**（真机 + 线上）：先用同一个生产账号在服务端**直接建一间房**
   （`POST /api/game/rooms`，模拟"服务端建成了、客户端不知道"）：
   - 手机上点「自定义房间」→ 409 `ALREADY_IN_ROOM`（`roomCode: UHCTWE`）→ 底栏
     「你还在房间 UHCTWE，退出后重试」+「退出那间房」（真机截图里能看到这颗键）；
   - 点键 → `POST /rooms/UHCTWE/leave` 200（`closed:true`）→ **自动重试**建房 201 → 新房 `9XV7WE`；
     另一个账号读 `UHCTWE` = **404**（真的退掉了）；
   - 第二次复现（掉线退回本机时那次退房没成功）：同一颗键解开 `9XV7WE`、新建 `DZFEFS`；
     之后 `DZFEFS` → `4Q7772` 也是同一颗键解的 —— 三次都在一颗键内解开，没有一次等房寿命。
3. **大厅刷新 / 开局语义**（真机 + 线上）：
   - 对端 join → 大厅房间屏的 SSE `update` 帧到 → 屏幕 **3~13ms** 后变成「2/4」，
     同一拍房主键是「开始对局」（不是「用 AI 补位开局」）；
   - 点「开始对局」后 **1ms** 内发出 `GET /rooms/:code`（强制刷新），1.3 秒后才发
     `POST /rooms/:code/start`（200）→ 两边进对局（本机看到的是风格卡）；
   - 把 `GET /rooms/:code` 挡住 6.5 秒（数据变旧）：房主键**从「用 AI 补位开局」变成「开始对局」**，
     状态那句变「房间状态还没同步上：点「开始对局」会先拉一次最新的，拉不到就先不开。」；
     此时点开局 → 底栏「没读到最新的房间状态：先别开，等连上再试」、**没有开出一局 AI 单机**；
     放开之后下一拍同步回来，那句临时原因自己收掉、键回到「用 AI 补位开局」（房里只有我一个人）。
4. **账号收尾**：两个测试账号（这一轮在线上注册的 `ssedbg1124a` / `ssedbg1124b`，密码不在仓库里）
   与手机上那个生产账号都退掉了所有房（各建一间 → 退房 200 / 201 验证过；`GET /game/queue` = idle），
   服务端那几间房都是 404。
5. **没验的**：能力位 `gameRoomStream` 为 null 时那 5 秒一次的重问只有源码断言 —— 真机上要造
   "冷启动时健康探测失败" 得控网络，这一轮没造。

### 7.13 对局内剩余 P0（2026-11-24）：玩家面板 / 连接横幅 / 本地回合计时

任务来自 `docs/game-lobby-ui-benchmark.md` §2.2 的 P0 五项里**剩下的三件**（另两件——对局内设置页、
投降/退出——已在 #511 / #510 落地）。这一轮**服务端一行没改、没有新依赖**，三条全是对局内 UI。

#### 一、三条落点

| 条目（§2.2） | 落点 | 交互 / 取舍 |
|---|---|---|
| 玩家列表与举报（#3 = 缺口表 #2 + #18） | `ui/PlayerPanel.tsx` + `studio/game/roster.ts`（零依赖纯函数）+ `ui/GameLayer` 挂载 | 左上角「👥 玩家 N」一颗键（收起时就是全部）；展开是**一行一个玩家**的小板：名字 + ❤血量 + `👑`房主前缀 + 已交/未交 + 出局 + 我这一期的 👍/🗳 + **拉黑**（复用 `components/BlockButton`）。**AI 座位没有服务端账号 id → 一颗动作键都不摆**（本机局整张板只有我一行有读数、AI 行只有 AI 徽记）。商店开着 / 事件屏时整块收起（与 HUD、对手条同一条让位规矩：商店栏是满宽一条，会把开关键盖住） |
| 断线/推送状态 → 顶部横幅（#4 = 缺口表 #10） | `ui/ConnectionBanner.tsx` + `studio/game/connection.ts`（零依赖纯函数） | 正常**一个像素都不摆**（底栏原来那行「实时连接中」撤了）；断了 → 顶部细黄条「实时连接断了，正在用轮询」+ 转圈；恢复 → 绿条 2 秒自己消失；房间没了 → 红条 + 「回大厅」+ ✕。判据只读 `roundsStore.stream` 三态与 `roundsStore.note`，**没有新状态** |
| 回合「已进行时间」（#5 = 缺口表 #6 前半） | `ui/PhaseClock.tsx` + `studio/game/phaseClock.ts`（零依赖纯函数），挂在 `ui/PhaseBar` 最左边 | 阶段条上写「本回合 0:42」；**阶段一切换（或换回合）就归零**；**不做倒计时**（不写"还剩 xx 秒"） |

#### 二、状态映射（横幅：三态 / 错误码 → 颜色与文案）

判据在 `studio/game/connection.ts` 的 `bannerOf` 一处（构建门禁逐条断言），话在 `roundsReasons`：

| `roundsStore` 的事实 | 横幅 | 文案 | 动作 |
|---|---|---|---|
| `stream` = `live` / `off`（正常、或本机根本没开流） | **不摆** | — | — |
| `stream` = `retrying`（退避重连中） | 黄条 | 「实时连接断了，正在用轮询」+ 转圈图标 | 无（轮询兜着，对局照常能打完） |
| `stream` = `polling`（重连 5 次都没成） | 黄条 | 同上（对玩家是同一件事） | 无 |
| 黄条 → 恢复正常的那一拍 | **绿条 2 秒** | 「实时连接恢复了」 | 2 秒后自己消失（`RECOVERED_MS`） |
| `note` = `fallback` **带业务码** 且码 ∈ `NOT_IN_ROOM` / `ROOM_NOT_FOUND` / `GAME_ROUNDS_OFF` | 红条 | `roundsReasons.roundCodeText(code)`（如「你不在那间房里了」） | 「回大厅」（= `quitGameToLobby`，与「✕ 结束对局」同一条路）+ ✕ |
| `note` = `code` 且码 ∈ 上面三个 | 红条 | 同上 | 同上 |
| `note` = `fallback` **不带码**（真连不上：网络断 / 5xx） | **不摆红条** | 底栏那一句「连不上回合服务（网络/服务异常），这一局改成单机继续」 | 无（这一局还能打完） |
| `note` = `waiting` / `waiting-long`（房主还没开这一回合） | **不摆红条** | 底栏那一句「房主还没开始这一回合，正在等…」（超过 3 分钟换一句） | 无（继续轮询，不降级） |
| `note` = `unavailable`（这一拍没连上） | **不摆** | 底栏那一句「这一拍没连上回合服务，正在重试」 | 无 |
| `note` = `code` 且是 `GAME_OVER` / `ROUND_NOT_FOUND` / `NOT_HOST` / `WRONG_PHASE` … | **不摆** | 底栏（竞态由 `roundsStore` 自己重拉快照，不留红字） | — |

- ★ **为什么要给 `RoundNote.fallback` 补一个可选 `code`**：原来 `poll` 把业务码丢了、统一记成
  `{kind:"fallback"}`，于是"被房主移出房间"与"网络断了"在界面上长得一模一样（同一句小字）。
  两个结局不同（前者的唯一出路是回大厅、后者这一局还能打），必须分开（铁律八）。
  判据只有 `connection.isRoomGone` 一处，红条与底栏共用它 —— 红条说了，底栏就不再说同一句。
- ★ 红条压过黄条：房间都没了，再说"正在用轮询"是废话。

#### 三、计时口径（**本地计时，不是服务端约束**）

- 服务端回合契约里**没有**截止时间字段（`api/game/rounds.ts` 的 `RemoteRound` 只有 round / phase /
  entries / allSubmitted / likesPending / votesPending；§2.4 的"必须服务端配合的缺口"那一行就是它）。
  所以这一版**只显示"已进行多久"**：
  - 起点 = 本机**看到**这一阶段的第一帧（`PhaseClock` 挂载 / `clockKeyOf(round, phase)` 变了的那一拍）；
  - **阶段切换（或换回合）就归零** —— 判据只有 `phaseClock.clockKeyOf` 一处；
  - 界面上**永远不写"还剩 N 秒"**：两台设备的本地时钟不可能一样，那是拿本机时间冒充服务端时间，
    等于给玩家一个不会到点的承诺；
  - 负数（用户改时间 / NTP 校正）按 0 显示，不出现 "-0:03"。
- 文案是「本回合 0:42」（施工单原话）。它读的是**本阶段**的时长（阶段一换归零），
  由 `PhaseClock` 的 title 说明，别在别处再解释一遍。
- 服务端补上 `phaseEndsAt` 之后：换掉 `PhaseClock` 这一个组件即可（`formatElapsed` 的 `m:ss` 可复用），
  界面其余部分不用动。

#### 四、800×363 / 1384×797 实测（headless Chrome，dev 本机模式）

真机口径舞台 788×351（`p-1.5` 各 6px）；**桌面卡位与 HUD 的坐标来自 `scene/layout.ts` 的 `TABLE_SLOTS_LAND`
量过的百分比**，其余是 DOM 实测（`getBoundingClientRect`）：

| 元素 | 800×363 | 1384×797 |
|---|---|---|
| 黄/红横幅 | x 6、y 10、高 **17.6**（红条宽 180、黄条 150） | x 6、y 10、高 25.6 |
| 「👥 玩家」开关键 | 140×19（y 33.2） | 192×19（y 41.2） |
| 玩家面板（8 人） | 140×**87**（y 56.2 → 底 143.2；列表视口 87，**5 行可见** + 滚动） | 192×59.8（3 人局，不滚） |
| HUD 药丸（进度 / 血） | x 160~640、y 70~96 → 面板右沿 **152**，不碰 | x 452~932 |
| 桌面卡位（3D） | 场景位 x 24.0~31.4%（≈189~247）、角色排 32.6~67.4% → 面板右沿 152 **不压** | 同比例 |
| 底部：创作面板上沿 / 背包条 / 阶段条 | 148.2 / 248.1 / 321.3 → 面板底 143.2 **都不碰** | 649 / 709 / 755 |
| 阶段条上的「本回合」 | 与文案同一行最左（`本回合 0:42`，11px 灰） | 同 |

- 三个数都是**被别的元素卡出来的**（不是审美）：宽 17.5vw = HUD 药丸左沿减 8px；高 24vh = 创作面板
  上沿减 5px；顶点 = 横幅高度（`clamp(1.1rem, 4.6vh, 1.6rem)`）+ 间距（两个组件**同一个公式**，
  1384×797 上横幅比 363 上高一截，写死 27px 会撞）。
- 一行一个玩家（不是两行）：140px 宽一行放得下"名字 + 血量 + 徽记 + 拉黑"，同样高度能看到 5 行；
  拆成两行时只看得到 3 行。房主用名字前面的 `👑` 前缀而不是单独一枚徽记（省 22px，正好是
  "名字还能不能读全"）。

#### 五、怎么验的（2026-11-24，dev 本机模式 + 本机服务端）

1. `node scripts/check-game-ingame.mjs` → **95 条**（名单两种来源的正反例：`hp:0` 不被 `??` 吞、
   结算行名字优先、联机局别人点赞/投票是 `null`；横幅 mapping 逐条；计时格式与归零；
   源码接线；reduced-motion 登记）。`npm run build` 绿（tsc + lingui extract + 全部 check + vite build），
   `check-i18n` → **en 缺译 0**（本轮新增 21 条）。
2. **800×363**：dev 用 800×363 的 iframe 量（`innerWidth/innerHeight` 实测 800/363，`env(safe-area-inset-*)`
   在浏览器里是 0，与真机 41px 的差别只影响顶部的起点，不影响相对关系）：
   - 本机 8 人局（`__game.startGame(seed,{playerCount:8})`）→ 面板 8 行、**AI 行 0 颗动作键**（DOM 里
     一行都没有 button）、我这一行 `未交`；
   - 收起 / 展开：开关键 `aria-expanded` 由 true→false、面板 DOM 当场消失（`外框 0 个`）；
   - 联机（强制 store：`startGame(...,{online})` + `__rounds.begin(session, snapshot)` + `room.hostId`）：
     行是服务端昵称（同桌甲 / 同桌乙）、`👑` 在房主那一行、`❤75` 来自成员快照、`❤0 出局`、
     我这一行 `已交 + 👍`；**拉黑键出现在另两行**（点开是 `BlockButton` 的弹层「拉黑「同桌乙」？」）；
   - 横幅三态：`__rounds.setStream("retrying")` → 黄条（转圈）；`setStream("live")` → 绿条 2.2 秒后
     DOM 里已经没有横幅；`__rounds.setState({note:{kind:"fallback",code:"ROOM_NOT_FOUND"}})` → 红条
     「没有这间房…」+「回大厅」；点「回大厅」→ `__game.state === null`、`__lobby.open === true`；
   - 计时：创造屏 2:21 时进展映 → 归零成 `0:00`，1.2 秒后 `0:04`（每拍 +1）；再进投票 → 又归零。
3. **1384×797**：同一个 iframe 拉到 1384×797 量（横幅 25.6 高、面板 192 宽、HUD 在 x 452），
   红/黄/绿三态与面板同样走了一遍，没有一处重叠。
4. 真机**没跑**：这一轮改的全是横屏对局内的 HTML 浮层，dev 的 800×363 就是真机口径（舞台 788×351）；
   观感仍要主人在已登录的 release 包上补看一眼（与 §六同一条）。

#### 六、这一轮剩下的风险

- ✅ **局内举报已支持（`user` / `game-entry`）**：`Report.TARGET_TYPES` 现在六类（video / comment / danmaku /
  persona / **user / game-entry**，服务端 2026-11-24 `feat/game-ugc-reports` 上线），`POST /api/branch/reports`
  收后两类、且**按 id 现查靶子**（不存在回 404 `TARGET_NOT_FOUND`）。两处挂点：
  - `PlayerPanel` 每一行（真人 + 不是我）：`ReportButton targetType="user" targetId={seat.userId}`；
  - 展映 / 投票面板每条投稿：`ReportButton targetType="game-entry" targetId={entry.entryId}`。
  判据只有 `studio/game/reports.ts` 一处（构建门禁 `scripts/check-game-ingame.mjs` 跑正反例）：
  能力位 `gameReports !== true`（老服务端 / 还没探到）→ **不摆**（点了必然 400）；
  **老房间的存量投稿 `entryId` 为 null → 不摆投稿那颗键**（服务端 2026-11-24 才给投稿加 entryId）；
  不是我自己的内容才摆；靶子 id 必须是 24 位 ObjectId。AI 座位没有 userId，照旧一颗动作键都不摆。
  失败话术复用 `api/admin.reportErrorText`（404 `TARGET_NOT_FOUND` 单独一句「这条内容已经不在了」，
  不再冒充"服务端不支持举报"）；后台这两类只剩「驳回」（服务端本轮只受理不处置，`reportActionsFor` 已按它写）。
- **在线 / 掉线状态没有来源**：服务端房间快照的成员只有 userId / displayName / seat / ready / isHost /
  avatarUrl / hp，**没有在线位**；这一版不猜（面板里不摆）。要它就等于服务端补一列（心跳时间或 `online`）。
- **面板尺寸是被硬卡出来的**：800×363 上宽 140（HUD 左沿）/ 高 87（创作面板上沿），所以 8 人局
  **一屏只看得到 5 行**（可滚）。想看得更多只能借空间（HUD 让位 / 面板做成可拖的浮层），
  这一轮没做：面板是"瞄一眼"的读数，不是主操作面。
- **商店开着 / 事件屏时面板整块收起**（商店栏满宽会盖住开关键）。要"边买边看名单"得把商店栏
  改窄或让面板换个位置 —— 那是下一轮的重排，不在这一批。
- 绿条只在"黄 → 正常"那一拍出现；**红条不会变绿**（会话已经收掉，再报"恢复了"是骗人）。

### 7.14 本局战绩 + 每回合影片回放（2026-11-24 晚；服务端 `GET …/rounds/history`）

服务端同日上线历史回合端点（`/api/ark/health` 的 `gameHistory`，server#162）。这一轮 App 侧**不接新依赖、
服务端一行不改**，只做"一局打完之后能按回合回看"这一屏。契约正本在 **server 仓**
`docs/api-contract.md`「历史回合与战绩」；App 仓这份 `docs/api-contract.md` 还没有工坊对局那几节，
所以形状以 `api/game/rounds.ts` 的 `RemoteGameHistory` 与 server 那份为准。

#### 一、落点

| 文件 | 做什么 |
|---|---|
| `src/api/game/rounds.ts` | `readHistory(code)`（10 秒超时，与其余回合端点同一条）+ `RemoteGameHistory` 系列与严格解析（`settled` / 可选 `settlement` / `summary.perPlayer` 四个计数位缺一个就整份不认） |
| `src/data/serverCaps.ts` | 能力位 `gameHistory` + `serverGameHistory()`（force 探测，与 gameRooms / gameEvents / gameReports 同一套） |
| `src/studio/game/history.ts` | **零依赖纯规则**：`historyPlanOf`（发不发请求）/ `historyBarsOf`（从 `settlement.ranking` 取我的名次、从 entries / 结算行取计数）/ `historySummaryRowsOf`（**原样**返回 `perPlayer`）/ `historyFailureOf` / `historyRetryAllowed` |
| `src/studio/game/historyStore.ts` | 打开时拉一次、失败重试一次、晚到的回包按序号作废；**两种来源**：联机回包 / 本机记录（本机局、或联机读不到时的退路），界面只多读一位 `source`；`window.__history` 只在 DEV 挂（假数据验收用） |
| `src/studio/game/ui/MatchHistory.tsx` | 横屏整屏浮层（与大厅同一套壳）：顶部标题 + 房号 + 结束时间；中部每回合一条（封面 96×54、第 N 回合、你第 x 名 / −N 血、❤ / 🗳）；点一条弹原生 `<video controls>`（占位投稿只摆封面 +「占位片，没有成片」）；底部 summary 表（可折叠 + 自己滚动） |
| `src/studio/game/ui/RoundResultPanel.tsx` | 结束态（联机 / 本机两支持）加「📼 查看回放」；本机局没有房号 → 打开后读本机战绩（见第七节），没有记录才说"这一局没有回放" |
| `src/studio/game/ui/Lobby.tsx` | 首屏「📼 最近一局回放」：联机那一路的房号来自 `historyLastRoom` 的 localStorage 记录（能力位明确为假 / 没记录 → 那一支不摆）；本机那一路读 `localHistory`（见第七节），两路都有时打开**更近**的那一局 |
| `src/studio/game/historyLastRoom.ts` | 最近一局的房号（开局成功时写；缓存里的记录过期由服务端 404 兜底） |
| `src/studio/game/localHistory.ts` | **本机战绩**（2026-11-24 晚，第七节）：每期结算 → 联机回包同形状的一回合；整局 summary；localStorage 按账号留最近 5 局 + 读侧校验；"这一局该不该看存储"的判据 `localPickOf`（写失败不许拿上一局顶替） |
| `src/studio/game/localHistoryOwner.ts` | 本机记录记在谁名下（写 / 读同一个键，唯一一处） |
| `src/studio/StudioPage.tsx` | 浮层挂在页面层（两个入口同一份）；开屏时进 `canvasCovered`，3D 桌面停帧；**卸载时（延迟一拍避开 StrictMode 假卸载）与大厅同一个清理点关掉回放浮层** |

#### 二、取数映射（App 一个数都不重算）

| 屏上的东西 | 从哪来 |
|---|---|
| 回放条**数量** | `rounds.length`（含正在打的那一回合；`settled:false` 也有一条） |
| 封面 | 我这一回合投稿的 `posterUrl`；没有就画占位色块（`art.placeholderColors`） |
| 「你第 x 名 / −N 血」 | `round.settlement.ranking` 里我的**位置 + 1**（服务端已按 composite → voteRank → votes → likes → userId 排成不并列一列）；`damage` / `hp` 取同一行。没结算 / 没进榜 → 不编数字（「还没结算」/「没你的名次」） |
| 回放条的 ❤ / 🗳 | 我这一期投稿的 `likes` / `votes`（服务端计数；没有投稿时取结算行同一对计数）。**谁投给谁不暴露** |
| 播放器 | 我这一回合投稿的 `videoUrl`；`placeholder` 为真或没有地址 → 不摆空 `<video>`，说「占位片，没有成片」 |
| summary 表 | `summary.perPlayer` **原样**：名字 / `hp` / `wins` / `likesTotal` / `votesTotal`；顺序 = 座位；`userId === myUserId` 那一行高亮 |
| 顶部「已结算 N / M 回合」 | `summary.roundsPlayed` / `rounds.length` |
| 结束时间 | `room.finishedAt`（ISO → `Intl.DateTimeFormat`，界面语言）；`room.state !== "over"` 时写「本局还没结束」 |

#### 三、入口与退路（4 种，都不是空白页）

| 状态 | 界面说 | 动作 |
|---|---|---|
| 本机单机局（没有房号） | 本机战绩有记录 → 正常摆回放条（顶部标「本机对局」）；没有 → 「这一局没有回放（房间已结束或本机对局）」 | 回大厅 / 右上角关闭（**不发请求**：`historyPlanOf` 的 `request:false`，构建门禁 + 浏览器网络面板各核过一次） |
| 本机局该有记录却没有（写失败 / 存储坏了） | 「这一局的回放没存下来」+ 一句"战绩在刚才那一屏上、存储写不进去或读不出来" | 回大厅 / 右上角关闭 |
| 能力位为假（这台服务器没有回放） | 本机有记录 → 先摆本机那一局（顶部「本机对局」+「联机那一局的战绩没读到，这是本机最近一局回放」）；没有 → 「这一局没有回放（房间已结束或本机对局）」 | 回大厅 |
| 403 `NOT_IN_ROOM` / 404 `ROOM_NOT_FOUND` / 网络超时 | 本机有记录 → 先摆本机那一局 + 同一句说明；没有 → 分别显示"你不在这一局里了…" / "这一局的房间已经过期…" / "没连上回放服务" | 回大厅（网络那一支可**重试一次**，第 2 次失败之后不再摆重试键） |

- 断线**不影响**这一屏：它不订阅 roundsStore / 轮询，只在自己打开时拉一发；失败重试一次。
- 能力位 `null`（健康端点还没答上来）**照发**：历史是只读端点，白跑一发只会多一次"没连上"；
  把"还没探到"当成"老服务端"会把刚上线的能力藏到 App 重启。能力位明确 `false` 才是不发。

#### 四、800×363 实测（headless Chrome + `Emulation.setDeviceMetricsOverride`，dev 本机模式，假数据）

舞台 788×351（StudioPage 的 6px 边）；数据用 `window.__history.setState(...)` 摆两回合 + 一回合进行中：

| 元素 | 实测 |
|---|---|
| 浮层 | x 6、y 6、788×351，铺满舞台，背景实底 |
| 顶栏 | 788×41（y 6） |
| 回放带那一段 | 788×121.8（y 47）；回放条 **104×92.8**；封面 **96×54** |
| 回放条（3 条 / 4 人局） | 3 条；横向可滚；进行中那条有「进行中」角标 |
| summary 表 | 宽 764、4 行（= `perPlayer`）；表头 + 行高 95；容器视口 164、`overflow-y:auto`；我那一行 `rgba(56,189,248,.15)`（品牌蓝 15%） |
| 占位播放器 | 点第 1 回合 → 弹层有封面 +「Placeholder clip — no finished video」，DOM 里 **0 个 `<video>`** |
| 真成片 | 把第 2 回合的 `videoUrl` 填上再点 → DOM 里 `<video>` 出现、`controls:true`、`src` 就是那一条 |
| 能力位为假 | `openFor` 之后状态 = `blocked` / `block:"off"`，正文是那句"没有回放"，**网络面板里 `/rounds/history` 请求数 0** |
| 403 / 404 | 分别显示"你不在这一局里了…" / "这一局的房间已经过期…" |
| 重试 | `unavailable` + attempts=1 时有「重试」；attempts=2 时没有 |

#### 五、怎么验的

1. `node scripts/check-game-history.mjs` → **107 条**：回放条数量 = rounds 数（含未结算）、
   名次只从 `settlement.ranking` 取（反例：entries 顺序与榜相反）、没有我投稿时条数不变、
   summary 行数 = `perPlayer` 且顺序不动、`historyPlanOf` 的四种能力位 / 房号组合（能力位假 → 不发）、
   403 / 404 / 503 / 网络四种失败分类、重试只一次、界面接线源码断言；
   第七节那部分另有：本机一期 → 一回合的形状映射（用真的 `historyBarsOf` / `historySummaryRowsOf` 读）、
   blob 地址当占位片、最多留 5 局、坏数据 / 写失败、"写失败不许拿上一局顶替"（`localPickOf`）。
2. `npm run build` 绿（tsc + lingui extract + 全部 check + vite build）；`check-i18n` → en 缺译 0。
3. 800×363 的实测就是上一节那张表；截图没提交（铁律：不提交截图）。
4. **没打真服务端**：本机 server 的 Mongo Atlas 当前 IP 不在白名单（`server.log` 里那条），
   所以"真 `GET …/rounds/history` 回包 → 界面"这一跳是用**同形状假数据**验的；端点解析由
   `check-game-history` 用契约同形状回包跑过。真服务端的联调留给有白名单的机器补一次。

#### 六、剩下的风险

- **服务端只留"房间里"的历史**：房间过期被懒清理之后 404（跨房间的持久战绩 / 回放服务端还没做），
  所以大厅的「最近一局」在房间过期后点开就是"房间已过期"那一屏 —— 不是 App 丢了数据。
- **淘汰后的回合没有我的投稿**：回放条还在（数量 = rounds），点开是"这一回合你没有交片"；
  想回看别人的片子属于"观战席"（benchmark #11），不在这一批。
- **本机记录只在这台设备上**：换机 / 清数据 / 隐私模式就没了（写完读不出会说"这一局的回放没存下来"）；
  按账号分开存，没登录时记在 "guest" 名下，登录之后看不到没登录时打的那局（与搜索历史同一条规矩）。
- **本机记录只留最近 5 局**（`LOCAL_HISTORY_MAX`）：更早的被挤掉，界面上没有"第 6 局"可点。
- **联机局退回本机之后才开打的那一截**也算本机局：`online = null` 之后的回合才会进本机战绩，
  整局只有这一截（联机那几回合不会有我的投稿）；这是"退回本机"那条路本来的语义，不是丢数据。
- **`localHistory` 只记这一场会话里刚打完的那一局**：杀掉 App 再打开，大厅的「最近一局」靠存储读，
  这时"这一局是不是刚打的那一局"没法再分辨 —— 显示的是存储里最新的一局（带「结束于 …」）。

#### 七、本机战绩：对局结束把每回合存一份（2026-11-24 晚）

**为什么**：本机单机局没有房号，服务端那边更没有它的历史；而每回合的片子（真出片或占位）只活在
`GameState.entries` 上，`beginRound` 一换回合就清掉。做完这一节，结束屏的「📼 查看回放」与大厅的
「最近一局回放」对本机局也能打开，摆的是这一局每回合的片子 + 战绩表。

**记录形状**（`localHistory.LocalGameRecord`，与联机 `RemoteGameHistory` 同形）：

```
{ v: 1, owner: "<账号 id / guest>", savedAt: <毫秒>, meId: "me",
  history: {
    room: { code: "", state: "over", winners: [...], finishedAt: "<ISO>" },
    rounds: [ { round, settled: true,
                entries: [ 只有「我」这一条：{ entryId, userId, name, prompt, cardNames,
                           videoUrl, posterUrl, placeholder, modelTier, likes, votes } ],
                settlement: { ranking: [ 整榜：userId/name/likes/votes/likeRank/voteRank/
                                         composite/damage/hp/eliminated ] } } ],
    summary: { roundsPlayed, perPlayer: [{ userId, name, hp, wins, likesTotal, votesTotal, bestRound? }] } } }
```

- **只收我这一条投稿**：回放条只认我交的片子（`historyBarsOf` 按 `myUserId` 找 entry），别人的片子这一版
  没有入口（观战席不在这一批），存了只是把 localStorage 撑大。
- **整榜收进 settlement.ranking**：底部 summary 的 `wins` / `likesTotal` / `votesTotal` / `bestRound`
  是每个人的数，`localGameOf` 从这些行累加（口径与 server `gameRound.service.getHistory` 逐条对齐）。
- **`savedAt` = 结束时刻**，大厅拿它和联机那间房的记录比谁更新；`meId` 单独记（本机行 id 是 `me` / `ai-1`，
  不是账号 id）。
- **只留活得过重启的地址**：`blob:` / `mock:` 一律写成 `null` + `placeholder: true`（否则点开是一块黑）。
- **写点**：`store.settle` 每期结算收一条（`localRoundOf`）；真人被淘汰之后由 `playOutAiOnly` 的
  `onSettled` 回调把 AI 跑完的回合也补进来；打到 `over` 那一刻 `saveLocalHistory` 落盘。
  落盘结果记在 `store.localHistory`（`saved` / `failed`），开局清空 —— 写失败时界面**不许**拿存储里
  上一局顶替（`localPickOf`），如实说"这一局的回放没存下来"。
- **保留策略**：localStorage 键 `ideahub.game.localHistory.v1`，桶 = `owner → 局数组`（新的在前），
  每人最多 `LOCAL_HISTORY_MAX = 5` 局；读侧逐字段校验，最新那条坏了 = `broken`（不退回上一局）。

**两种来源怎么共用渲染**：本机记录被翻译成**联机回包那一份类型**，所以

| 屏上的东西 | 联机来源 | 本机来源 |
|---|---|---|
| 回放条数量 / 名次 / ❤ / 🗳 | `historyBarsOf(remote, myUserId)` | `historyBarsOf(local, meId)` —— **同一个函数** |
| summary 表 | `historySummaryRowsOf(remote)` | `historySummaryRowsOf(local)` —— **同一个函数** |
| 回放带 / 播放器 / 占位片文案 | `MatchHistory` 那一套组件 | 同一份（只有顶栏那块标与 summary 的口径说明按 `source` 换一句） |

`historyStore` 只多一位 `source`（`remote` / `local`）与 `fallback`（点的是联机、读不到才摆本机）；
本机局**一个请求都不发**，联机读不到时先摆本机那一局并在顶部写明
「联机那一局的战绩没读到，这是本机最近一局回放」。

**800×363 实测**（dev，`800×363` 的 iframe 里跑一局 4 人本机局：第 1 回合真出片地址 + 首帧，其余占位；
第 7 回合被淘汰、AI 把第 8 回合跑完）：

| 元素 | 实测 |
|---|---|
| 跑完整局 | `localHistory = { kind:"saved" }`，存储 6478 字节；`rounds` = **8**（含淘汰后 AI 跑完的第 8 回合，`entries: []`） |
| 结束屏「📼 查看回放」 | 打开即 `ready` / `source: "local"` / 不发光一个请求 |
| 浮层 | 788×351（舞台），顶栏 `📼 本局战绩 · 本机对局 · 结束于 11/24 07:23 · 已结算 8 / 8 回合` |
| 回放带 | **8 条**（104×92.8，封面 96×54）；第 1 回合有封面图（`posterUrl`），其余画占位色 |
| 第 1 回合播放器 | DOM 里 `<video>` 出现、`controls:true`、`src = https://cdn.example/local-round1.mp4`、`poster` 是那一期首帧 |
| 第 2 回合（占位） | DOM 里 **0 个 `<video>`** +「占位片，没有成片」+ "这一期只交了占位片…" |
| summary 表 | 4 行（= `perPlayer`）；口径那句换成「名次、夺冠与合计都是本机对局里算的」 |
| 离开 `/studio` 再进 | 浮层是**关的**（`open:false` / `status:idle`，DOM 里没有 `[data-match-history]`） |
| 大厅「最近一局回放」 | 按钮在（title「最近一局：本机对局」）；点开读的是存储里那一份（8 条、无 fallback 说明） |
| 联机那一局读不到 | 用假房号 `openFor({code:"AB3K7Q"})` → `source:"local"` + `fallback:true` + 顶部那说明 + 8 条照常 |
| 存储坏掉 | 把键写成坏 JSON 再开 → `block:"local-missing"`，正文「这一局的回放没存下来」+ 一句说明 + 回大厅（不是白屏） |



### 7.15 局内贴卡 / 贴表情（2026-11-24 晚，P1「贴纸」）

任务来自 `docs/game-lobby-ui-benchmark.md` §2.1 #7 / #8 与 §2.3 第 3 条（"聊天 = 贴表情 / 贴卡片，
不做自由打字"）。**服务端一行没改、没有新依赖、一个新请求都没有**，所以这一版是"贴纸"的
**本机那一半**：贴纸只进本机的一条气泡列表，服务端没有房间广播端点（缺口与要它给什么见
benchmark 文档 §2.4 表最后一行，摘要见本文第六段）。

#### 一、落点

| 文件 | 做什么 |
|---|---|
| `src/studio/game/stickers.ts` | **零依赖纯模块**：16 格表情目录（8 张 `public/avatars` 看板娘头像 + 8 个内置 emoji）、节流（`stickerWaitMs` / `canStickerAt`）、气泡列表（`pushStickerBubbles` / `liveStickersAt` / `stickerFadingAt` / `pruneStickers`）、AI 计划（`aiStickerPlanOf`）、气泡栈那三个几何常量。构建门禁 `scripts/check-game-ingame.mjs` 直接 import 它跑正反例 |
| `src/studio/game/stickerStore.ts` | 本机状态（气泡 / 每人最后一次 / AI 播过的回合 / 这一局的 seed）。**一个定时器都没有**（时钟在 ui 那一层）；节流的**闸**在 `deliver` 一处，面板只是灰键 |
| `src/studio/game/ui/StickerPanel.tsx` | 底部「😀 贴纸」键 + 面板：16 格表情 + "贴我的卡"那一行（卡面 = `art.gameCardArt`，卡名 = `labels.gameCardName`，与商店 / 背包同一份）。发出去就收起 |
| `src/studio/game/ui/StickerBubbles.tsx` | 左下角那一摞气泡：最近 5 条、4 秒淡出、带发送者名字；`pointer-events-none`。同时也是那个 200ms 时钟与 AI 播种的唯一一处 |
| `src/studio/game/ui/GameLayer.tsx` | 挂两样：底部那排里 `absolute bottom-0 left-full ml-1.5` 的贴纸键（**不进流**），以及根上的 `<StickerBubbles />` |
| `src/studio/game/labels.ts` | `stickerFaceName`（贴纸名，按 id 翻）与 `stickerSyncNote`（"联机贴纸要服务端支持后才会同步"那一句） |
| `src/index.css` | `.sticker-bubble` / `.sticker-out`：4 秒那一拍挂类 → opacity 过渡 320ms（与 `STICKER_FADE_MS` 同一个数，门禁对过）；reduced-motion 段里把过渡关掉 |

#### 二、四条上限 / 判据（都只有一处实现）

| 规则 | 值 | 落在哪 / 为什么 |
|---|---|---|
| 同一人两条之间 | **2 秒** | `stickers.STICKER_GAP_MS`；`stickerStore.deliver` 是闸，`StickerPanel` 只把格子弟掉 + 写"还差 1.x 秒"。**时钟往回跳最多等回 2 秒**（不是锁几分钟） |
| 同时挂几条 | **5** | `STICKER_MAX`；`pushStickerBubbles` 在**进列表**那一拍裁（画的时候不再裁，否则上限有两处） |
| 一条活多久 | **4 秒 + 320ms 淡出** | `STICKER_TTL_MS` / `STICKER_FADE_MS`；`liveStickersAt` 决定画不画、`stickerFadingAt` 决定挂不挂 `.sticker-out`、`pruneStickers` 只清"已经过了 TTL + 淡出"的（**未来时刻的那条不许清** —— AI 第 2 条延迟 1.4 秒，拿"看不看得见"当判据就永远只贴得出一条） |
| AI 每回合 | **1~2 条** | `aiStickerPlanOf`：45% 概率 2 条、其余 1 条；按 `seed + round` 确定性抽取（同一局复盘得到同一批）；**两条必是不同的人**（同一人 2 秒一条是全局规则，而第 2 条只隔 1.4 秒）；可贴的只剩一个人时只贴 1 条 |

- **AI 为什么只在本机局播**：联机局里那些座位是真人 —— 照着脚本给他们编一条表情就是编数据
  （与 `roster.ts` 里"别人赞没赞服务端不下发就不摆"同一条纪律）。
- **AI 为什么第 2 条晚 1.4 秒**（`AI_STICKER_STAGGER_MS`）：两条同时冒出来会一起消失，
  看着像刷新出来的两条静态字；错开之后"另一个人跟着贴了一句"才看得出来。它必须 < 4 秒的存活期。
- **卡是快照**：气泡里存的是贴出去那一刻的 `GameCard`（卡名 + 卡面按 id 算），
  所以卖掉 / 换掉那张卡之后，气泡里那条还是当时那张。

#### 三、联机缺口（这一版为什么只在本机播）

服务端 `api/game/rooms.ts` / `api/game/rounds.ts` **没有**"房间里发一条小事件"的通道：
SSE（§7.10）只推 `{room, round}` 两帧，塞不了自定义事件；也没有房间消息集合。所以：

- `stickerStore` **一个请求都不发**；联机局里只有我自己贴的那些气泡；
- 面板底部写的是 `labels.stickerSyncNote(online)`：联机 →「联机贴纸：要服务端支持后才会同步给同桌
  （现在只有你自己看得到）」，本机 →「本机局：贴纸只在这一台设备上播（对面是 AI，它也会自己贴）」。
  **不写这一句就是铁律八**：玩家贴完看到自己屏幕上冒出来，会以为同桌也看见了；
- 接上服务端时要动的只有三处：`StickerBubble.senderName` 收服务端昵称、
  `stickerStore.sendFace / sendCard` 加一发上行、`StickerBubbles` 里"online 时不播 AI"那段。
  界面上其余部分（面板 / 气泡 / 节流）不用动。

#### 四、800×363 实测（dev 本机模式，舞台 788×351）

量法：`getBoundingClientRect`（`800×363` 的 iframe，`innerWidth/Height` 实测 800/363，
`env(safe-area-inset-*)` 在浏览器里是 0）。**GameLayer 那一层从 (6,6) 起、高 351，底边 y 357。**

| 元素 | 800×363 | 1384×797 |
|---|---|---|
| 「😀 贴纸」键 | x 657.5、y 248.1、**44.8×67.2** | x 958.3、y 654.9、**62.4×94.4** |
| 贴纸面板（打开时） | 320×**134.6**（0 张卡）/ **146.9**（2 张卡）（x 382.3、y 107.5 / 95.1 → 底 242.1）；右沿 702.3 不碰道具栏（x 724.5） | 320×**162.9**（x 700.6、y 485.9 → 底 648.8） |
| 气泡栈（5 条都在场） | x 6~**146**、y **226.4**~315.4（宽 140 / 高 89） | x 6~**182**、y 660.4~749.4（宽 176 = 11rem 上限 / 高 89） |
| 背包条盒 | x **148.5** 起 → 气泡右沿 146，留 **2.5px** | x **431.8** 起 → 气泡右沿 182，留 **249.8px** |
| 阶段条 | y **321.3**（高 29.8）→ 气泡底 315.4，留 **5.9px** | y **755.3**（同一套公式）→ 气泡底 749.4，留 **5.9px** |
| 3D 桌面卡位 | 场景位 x 189~247、角色排 x 263~537 → 气泡右沿 146 碰不到 | 同比例 |
| 头像 / emoji 气泡高 | 17px（头像 15 + 上下 1px）；卡片气泡 24px | 同样 16~17px（与窗口高度无关：字号是 px，不是 vh） |

- **宽度 140 是被背包条卡出来的**：17.5vw（800）→ 右沿 146；**写 `left-1.5` 就会挪到 12**（右沿 152，
  压上背包条 3.5px —— 第一版就是这么错过的），所以气泡栈是 `left-0`。
- **高度 28vh 是被"5 条"卡出来的**：一条单行 17px、间距 2px → 5 条 89px，装得下；
  封到创作面板下沿（只剩 79px）就只放得下 4 条。
- **唯一的让步**：创作 / 展映那几屏，5 条堆满时栈顶 y 226.4 与那块面板（y 135.8~242.1）的
  **左下角**重叠 15.7px —— 那 15.7px 上只有一行"道具挂在哪张卡上"的小字。本机局实际最多同时
  4 条（我 2 秒 1 条 + AI 每回合最多 2 条），4 条以内不重叠。
- **贴纸键为什么绝对定位**：它要是进流，整条底部栏（背包条 + 商店键）会被推左 ~25px，
  左下角的气泡栈就压在背包条上了。绝对定位之后背包条一个像素都不动，键落在商店键右边那 90px 空档里
  （商店键右沿 651.4、道具栏下沿 y 243，中间什么都没有）。
- **打开的面板会压在创作面板 / 桌面上**（它是向上展开的一层）：这是刻意的 —— 它只在"我要贴一张"
  那两秒里存在，发出去就收起（点 ✕ 也收）。**常驻的气泡栈才是"不许挡"的那一半**。
  带 2 张卡时面板顶 y 95.1、HUD 药丸底沿 y 96 —— 差 0.9px，视觉上是贴着但不盖住内容。

#### 五、怎么验的（2026-11-24，dev 本机模式）

1. `node scripts/check-game-ingame.mjs` → **184 条**（本轮 +89：表情目录 12~16 / id 不重 /
   素材来自 `public/avatars`；列表 5 条上限与"挤掉最老的"；4 秒 / 淡出 / 彻底消失三拍；
   节流 2 秒与"时钟回跳不锁死"；AI 每回合 1~2 条、同 seed 同一手、不撞人不撞脸、扫 200 回合不超上限、
   1 与 2 都出现过；800×363 的四个落点数字；源码接线；CSS 淡出时长与 `STICKER_FADE_MS` 相等）。
2. **800×363**：`__game.startGame(seed,{playerCount:8})` → 选风格 → 商店买两张卡 → 点「😀 贴纸」：
   16 格在、卡那行两张（卡面 + 卡名）；点头像（真点 + `getBoundingClientRect`）→ 气泡**出现在左下角
   x 6**、**面板当场收起**；点卡 → 气泡是"卡面 + 卡名"（`Rival G | Handheld Fan`）；
   把"我上一次贴"设成刚刚再开面板 → **16 格 + 2 张卡全灰**、抬头写 `One per person every 2s · 1.9s to go`，
   点那颗灰键**不多一条**；寿命实测 0.3 / 1.5 / 3.3 / 3.9 秒都在、4.3 秒挂 `.sticker-out`、
   **4.7 秒 DOM 与 store 一起清空**；6 个人各贴一条 → 列表只留 5 条；推进回合 →
   AI 每回合 1~2 条、第 2 条晚 1.4 秒、`aiRound` 跟着回合。
3. **联机局**（`__game.setState({online:{…}})` 强行塞一份 handoff）：**AI 一条都不贴**（0 条 / `aiRound:null`）、
   气泡名字换成服务端昵称（`Tianbin`）、面板底部换成「联机贴纸：要服务端支持后才会同步给同桌……」那句；
   商店开着点贴纸键 → 商店**不会被"点外面"那条逻辑收掉**。
4. **1384×797**：同一个 iframe 拉到 1384×797，键 / 面板 / 气泡栈 / 背包条 / 阶段条各量一遍，
   没有一处压住关键元素（数字见上表）。
5. **减少动态效果**：dev 样式表里实测到 `.sticker-bubble { transition: none !important; }`
   （气泡的消失由 4 秒的 JS 时钟决定、与过渡无关）。**没用 `Emulation.setEmulatedMedia` 真模拟一遍**
   （这一轮的浏览器工具没开那个口子；上一轮 §2.5 用过）。
6. 真机**没跑**（这台机器没有已登录的 release 包）：这一轮改的全是横屏对局内的 HTML 浮层，
   dev 的 800×363 就是真机口径（舞台 788×351）。

#### 六、剩下的风险

- **贴纸不跨端**（这一版的最大缺口，见第三段）：联机局的同桌收不到。界面上已经写明，
  但"两个真人打同一桌、互相贴表情"这件事要等服务端端点。
- **AI 的贴纸是脚本**：本机局里它每回合 1~2 条、按 seed 确定性抽取 —— 玩久了能看出是脚本
  （同一 seed 同一批）。真要做"有反应"的 AI（比如别人贴卡之后回一个表情）得让它读场面，
  那是 AI 那一层的活，不在这一批。
- **一次只发出一张就收面板**：这是刻意的（面板会压在创作面板 / 桌面上），代价是"连贴 3 张"
  要点三次键；2 秒的节流本来就限制了一次能发多少，先这样。
- **创作 / 展映那几屏 5 条堆满时与面板左下角重叠 15.7px**（见第四段）：要彻底消掉得把那一排小字
  挪出左下角，或者把气泡栈改成可滚的浮层 —— 那是下一轮的重排。

### 7.16 新手引导「跟着做一局」（2026-11-24，P1）

任务来自 `docs/game-lobby-ui-benchmark.md` §2.1 #19 与 §2.3 第 4 条：App 有一套完整的引导框架
（`components/guide/tours.tsx` + `GuideOverlay` + `data/guide`），**却一条工坊 / 对局的 tour 都没有**。
这一批补两组，**一条新引擎都没写**：数据结构、遮罩、落盘全用现成那套，只多两样东西 ——
`GuideStep.phase`（按阶段分窗）与 `GuideTour.skippable / skipAll`（跳过 / 全部跳过）。
服务端一行没改、没有新依赖。

#### 一、两组 tour 的步骤与落点

| # | 步骤（title） | 阶段 | 锚点 `data-guide` | 指的真实控件 | 800×363 实测（top~bottom） |
|---|---|---|---|---|---|
| 大厅 1/3 | 先选一种开局方式 | — | `lobby-modes` | 三张模式卡那一排（`ui/Lobby`） | 91.2~195.3 |
| 大厅 2/3 | 这颗键才真的开局 | — | `lobby-start` | 底部那颗实心主键（匹配 N 人局 / 创建房间） | 277.8~313.8 |
| 大厅 3/3 | 凭房间码进去 | — | `lobby-join` | 6 位房间码那个表单 | 203.3~235.3 |
| 对局 1/6 | 先买卡 | `shop` | `game-shop` | 商店栏（顶部那一条） | 14.0~93.3 |
| 对局 2/6 | 把卡摆上桌 | `shop` | `game-bag` | 背包条（卡从这儿拖出去） | 275.3~315.3 |
| 对局 3/6 | 写一句话交片 | `create` | `game-create` | 创作面板（提示词 + 🎬 视频生成 / 用占位片交片） | 148.2~242.1 |
| 对局 4/6 | 展映时点赞 | `screening` | `game-like` | 展映控制条（上一条 / 暂停 / 下一条 / 👍 点赞这一条） | 214.3~236.1 |
| 对局 5/6 | 一人一票 | `voting` | `game-vote` | 投票卡排（每张卡里的「投这一条」/「弃权」） | 140.8~244.1 |
| 对局 6/6 | 看结算 | `round-end`（`over` 共用） | `game-result` | 结算面板（榜、扣血、名次） | 160.6~242.1 |

- **两份分开的理由**：大厅与对局是两个挂载点（`Lobby` 在"还没有 state"那一拍，`GameLayer` 之后）——
  一份串到底的话，跨过开局那一刻就在指一个已经卸载的面板。
- **对局为什么按阶段分窗**（`ui/gameTutorial.ts` + `ui/useGameTutorial.ts` + `data/guide.openGuideSteps`）：
  六个动作散在五个阶段，而阶段面板是**按阶段挂载**的（`GameLayer` 里每屏都挂在 `state.phase === …` 后面），
  遮罩又锁死整屏（开着的时候点不动「🎬 开始创作」，阶段根本不会往前）。⇒ 进到哪个阶段只开属于它的那几步
  （商店讲 1~2 步、创作讲第 3 步……），走到窗口末步按钮变「知道了」；`?` 才是整份重看。
- **`over` 与 `round-end` 共用最后一窗**（`gameTutorial.PHASE_ALIAS`）：两个阶段挂的是同一个
  `RoundResultPanel`，讲的内容一字不差；各写一步的话，先打完一局的人永远看不到另一步。

#### 二、锚点 / 高亮做法（不写死坐标）

1. **锚点挂在"这个阶段一定在"的容器上**，不挂某一张卡、某一颗随状态换字的键：
   `game-like` 挂在展映控制条（点赞键在联机版 / 已点过时会换成一句字）、`game-vote` 挂在卡片那一排
   （张数按对手数来）、`game-result` 在结算屏的**四个分支根**上各挂一次（联机结算 / 联机结束 / 本机结算 /
   本机结束 —— 少挂一个，那一支的圈就凭空没了，零报错）。`game-shop` 挂面板不挂卡（商店每刷新一次换一批卡）。
2. **高亮圈的位置一律现量**：`GuideOverlay.rectOf` 按 `[data-guide="…"]` 查 DOM、`getBoundingClientRect()`
   取矩形，圈是"矩形 ± 6px"、遮罩靠一圈超大 `box-shadow` 挖洞。引导里没有一个像素坐标。
3. **800×363 的紧凑卡**（`GuideOverlay` 的 `COMPACT_MIN_H = 90`）：横屏只有 363px 高，阶段面板压在屏幕中间
   （上沿 142~161、下沿 236~250），目标上下各只剩 ~100 / ~90px —— 按原来 190 的门槛，**每一步**都会退成
   居中卡片、正好盖住它要指的那个面板（任务点名的"气泡在目标旁边而不是正中"当场不成立）。
   ⇒ 空隙 < 190 时换紧凑版（`p-2` / `mt-2 py-1.5`，固定那几块 72px），省下的全给正文；间距也从 12/16 收到 10/10。
   判据两边都验过：卡片仍在空隙里、圈完整露在卡片外、按钮永远在卡内可见。
4. **跳过 / 全部跳过摆在标题行右侧**（不是在底部键旁边）：底部那排只有一颗主键时它是"唯一的出口"，
   363px 高的屏上再塞一颗就得再吃一行；标题行本来有富余。两颗的语义不同：
   `跳过` = 这一窗不看了（后面几屏照讲，`skippable`）；`全部跳过` = 整份别再拦我（`skipAll`，只有分窗那份摆）。

#### 三、存储与重看

| 键 | 形状 | 谁写 |
|---|---|---|
| `ideahub-app.guide.seen.v1` | `{ 引导 id: 看过的版本号 }` | 原来那把（20 份一步讲完一屏的引导 + 「全部跳过」）。**没改名、老数据不丢** |
| `ideahub-app.guide.steps.v1` | `{ 引导 id: [讲过的步骤下标] }` | 新增：只有 `openGuideSteps` 写（按阶段分窗那一份） |

- **分窗那一路不记整份看过**：`openGuide` 的 auto 那一路会把 id 记成整份看过（那一开后面四屏就再也不讲），
  分窗走的是 `openGuideSteps`，只把**这一窗的几步**记下来；整份的"不再自动弹"要么等所有窗都讲过，
  要么玩家自己按「全部跳过」（`markGuideSeen`）。
- **开窗那一刻就记**（与 `openGuide` 的 auto 同一条纪律）：用户可能半路被电话打断；代价是"跳过这一窗"
  也算讲过 —— 那正是"跳过"该有的意思。
- **复位**：设置页那颗「重看所有新手引导」= `resetGuidesSeen()`，**两把键一起清**（只清整份那把的话，
  按阶段讲过的几步仍然算讲过，用户点了"重看"却一条都不回来，零报错）。
- **重看入口两颗**：大厅顶栏那颗 `?`（`ui/Lobby` 头部，`HelpButton tour="lobby"`）与对局顶栏那颗
  （`StudioPage` 顶栏、**只在开局时**摆，`HelpButton tour="ingame"`）。对局那颗点开是**整份 6 步**：
  不在当前阶段的那几步此时没有目标，会退成居中卡片（老兜底）—— 文字照读，圈没有。
- **按设备不按账号**：沿用 `data/guide` 的既有机制（localStorage，理由见那个文件头：首帧就要同步判断
  "这一屏要不要自动弹"，IndexedDB 是异步的、会闪一下才出来）。任务原文写的是"按账号存"，实现按的是
  "沿用 guide 现有机制" —— 这一条**没有**为对局特别改成按账号，改的话 20 份老引导会跟着一起变。

#### 四、800×363 实测（dev 本机模式，舞台 788×351，`getBoundingClientRect`）

| 步骤 | 高亮圈（top~bottom） | 气泡（top~bottom，高） | 变体 |
|---|---|---|---|
| 大厅 1/3 | 85.2~201.3 | 211.3~306.8（95.5） | 紧凑（在圈下方） |
| 大厅 2/3 | 271.8~319.8 | 130.3~261.8（131.5） | 正常（在圈上方） |
| 大厅 3/3 | 197.3~241.3 | 91.8~187.3（95.5） | 紧凑（在圈上方） |
| 对局 1/6 | 8.0~99.3 | 109.3~240.8（131.5） | 正常（在圈下方） |
| 对局 2/6 | 269.3~321.3 | 127.8~259.3（131.5） | 正常（在圈上方） |
| 对局 3/6 | 142.2~248.1 | 36.7~132.2（95.5） | 紧凑（在圈上方，**这一格原来会被居中卡片盖住**） |
| 对局 4/6 | 208.3~242.1 | 102.8~198.3（95.5） | 紧凑（在圈上方） |
| 对局 5/6 | 134.8~250.1 | 29.3~124.8（95.5） | 紧凑（在圈上方） |
| 对局 6/6 | 154.6~248.1 | 49.1~144.6（95.5） | 紧凑（在圈上方） |

- **每一步都满足三条**：气泡不出屏（top ≥ 0、bottom ≤ 363）、与圈留 10px 不压住圈、
  卡片内正文只滚不撑破（中文每步正文在 768px 宽上都是 **1 行**：`clientHeight = scrollHeight = 20`）。
- **英文那一档**（`ideahub-app.lang=en`，同一屏）：对局 3/6 的卡片长到 109.8、正文 34 / 40（滚 6px），
  按钮仍在卡内（83.8~111.8）—— 英文靠"正文滚"兜住，不撑破卡片。
- 对局顶栏那颗 `?` 落点 654~698 × 18~62：HUD（y 70 起）、道具栏（x 725 起）都不碰。

#### 五、怎么验的（2026-11-24，dev 本机模式 + 800×363 的 iframe）

1. `npm run build` 绿；`node scripts/check-game-ingame.mjs` 289 条（第 8 段 104 条是这一批：
   两组 tour 的步骤数 / 阶段顺序与 `GamePhase` 对账 / 分窗判据 / 接线 / 跳过 / 存储真跑一遍 /
   九个锚点在 800×363 上的几何）。**造过两次真违规确认它会红**：把 `phase: "screening"` 改成
   `screeningX` → 红 3 条；把联机展映那条控制条上的锚点删掉 → 红 1 条。
2. `scripts/check-guides.mjs` 认两个自动弹入口（`useAutoGuide` / `useGameTutorial`）：23 份引导、
   71 个锚点全落得到 DOM。
3. **800×363 走一遍完整引导**（iframe `innerWidth/Height` 实测 800/363）：
   `#/studio?lobby=1` → 大厅那份自动弹（1/3，`跳过` 在）→ 三步走完 → `?` 重看（回到 1/3）→
   点主键 → 用 AI 开局 → 选风格 → **商店那份自动弹（1/2）** → 走完 → 开始创作 →
   **创作那份（3/3）** → 交占位片 → 开始展映 → **展映那份（4/4）** → 去投票 → **投票那份（5/5）** →
   结算 → **结算那份（6/6）** → 下一回合：**不再弹**（`steps` 已经是 `[0..5]`）。
4. **跳过与全部跳过各验一遍**：商店那窗点「跳过」→ `seen` 不写、`steps = [0,1]`；推进到创作 →
   **创作那窗照弹**（3/3）。清掉 `steps` 键重来一次、这次点「全部跳过」→ `seen = {"ingame":1}`、
   推进到创作与下一回合都**不再弹**。
5. **重看入口**：大厅顶栏 `?` → 回到 1/3（`openGuide` 手动那一路不写落盘）；对局顶栏 `?` → 整份 6 步
   从 1/6 开始（不在当前阶段的那几步退成居中卡片，符合兜底）。
6. `node scripts/check-i18n.mjs`：新增 20 条 msgid 全部带英文，**en 缺译 0**；中文字面量 144 处均在基线内。
7. 真机**没跑**（这台机器没有已登录的 release 包）：dev 的 800×363 就是真机口径（舞台 788×351）。

#### 六、剩下的风险

- **遮罩是模态的**：读的时候点不动任何东西（这是 `GuideOverlay` 从第一天起的做法，"引导期间锁住整屏"）。
  "不挡操作"这一条在代码里落的是**气泡不盖住目标、不溢出、圈与控件对齐**，不是"可以一边读一边点"。
  真要边读边做，得给遮罩开一个非模态档（`pointer-events-none` + 跟阶段换步），那是下一轮。
- **`?` 重看在别的阶段会退成居中卡片**：整份六步里只有当前阶段那一步有圈。要么按阶段只放那一步
  （就看不到别的阶段），要么保持现在这样（读得到字、没有圈）—— 选了后者。
- **分窗是"阶段刚到"那一刻弹**：玩家在那一屏里停很久才动手也只在第一次进入时讲过；反过来，被淘汰之后
  剩下的回合由 `playOutAiOnly` 后台跑，几个阶段可能一闪而过 —— 那几窗会在阶段切换那一拍弹出来、
  而画面已经翻篇。"出局的人不弹"（`useGameTutorial` 的 `enabled`）兜住了后半段，前半段（AI 跑得快）没额外兜。
- **按设备不按账号**（见第三段最后一条）：换账号登录这台设备，引导不会重弹。
- **英文那档的正文靠滚动**：紧凑卡在 800×363 上正文只有 1~2 行，英文比中文长，偶尔要滚 6px 才读完
  （按钮永远在）。没为英文单独加高卡片 —— 加了会把卡片顶出上沿。

## 公开房与观战（2026-11-24）

服务端契约见 `ideahub-server` 的 `docs/api-contract.md`「工坊对局：公开房列表与观战」（server#163）。
这一节记 App 这一侧的形状与取舍。

### 一、入口：大厅第四张卡

- 首屏模式卡那一行多一张「🏠 公开房」（比三张模式卡窄一档：4 张按原宽在 800×363 上会折行、把底栏主键挤出屏幕）。
  它**不是"选中"**，点一下直接开列表那一屏（`lobbyStore.openPublicRooms`）。
- 能力位 `gamePublicRooms` 为假 / 读不到（老服务端）= **一格都不摆**（`ui/useSpectateCaps.usePublicRoomsCap`）；
  实测关掉 `GAME_PUBLIC_ROOMS` 时大厅一条 `/api/game/rooms` 请求都不发。
- 建房那一侧的开关「公开这间房（别人能搜到）」只在选中「自定义房间」且能力位为真时摆，**缺省关**；
  勾了才在 `POST /api/game/rooms` 里带 `visibility:"public"`（不勾一个字段都不多发，缺省 private 是服务端的口径）。

### 二、列表：一行五件事

- 每行 = 房主名 / 模式（`lobbyReasons.roomModeText`）/ 人数 x/y / 状态（`roomStateText`）/「加入」或「观战」。
  `joinable` 是**服务端给的**（waiting 且没坐满），客户端不按 `members < seats` 再推一遍。
- 三个页签（等真人 / 进行中 / 已结束）不是滤镜：服务端的 `state` 是必选查询参数，换页签 = 换一份列表、页码从 1 重来。
- 下拉刷新（pointer 事件，只在 `scrollTop === 0` 且往下拖时才算）+ 滚到底加载更多（`hasMore` 为真才发；按房号去重）。
- 空列表：「现在没有公开房」+「去建房」（回首屏并选中自定义房间，不直接建 —— 还得让人勾公开 / 选人数）；
  读失败与"真的没有"分开说，读失败给「重试」。
- 「观战」键只在 `gameSpectators` 为真时摆；为假 / 读不到时这一行留一格空（不摆一颗点了必 404 的键）。

### 三、观战屏：只读

`ui/SpectateScreen.tsx`（状态在 `studio/game/spectateStore.ts`；`quitSpectateToLobby` 是"退出观战"的唯一实现）。

- **摆**：顶部「👁 观战中 · 房主 XXX」+ 房号 / 模式 / 人数 / 观众数；左「桌面」（座位、血量、房主 / 已交片 / 出局 / 空位）；
  阶段条（创作 → 展映 → 投票 → 结算）；展映播放（原生 `<video>`，上一条 / 下一条 / 圆点）；
  结算榜（`settlement.ranking` 原样渲染）；历史回放（每回合所有人的片子 + 结算 + 播放器）。
- **砍**：商店、创作、背包、道具栏、贴纸、点赞、投票、推进阶段、准备 / 开局 / 踢人 —— 一颗写键都没有。
  设置页照摆（音量 / 画质 / 语言），但「退出游戏」换成「退出观战」、观战里不摆「操作提示」（观众一个手势都做不了）。
- 数据每 2 秒跟一拍（`spectateStore.poll`：房间快照 + 当前回合；结算那一拍顺带拉一次历史回合）。
  观众**不开 SSE**：只读、没有要抢的动作，2 秒足够（服务端允许观众连流，以后要上再换）。
- 为什么自己画一套、不挂 `GameLayer`：那一层读 `useGame.state`（我的牌桌 / 手牌 / 我的交片），观众本机没有那份 state；
  造一份假的，屏幕上就会出现一副不存在的牌。观众能看的只有服务端给的四样（快照 / 当前回合 / 历史 / 结束位）。
- 失败要响且局部：弱网那一拍不清画面、只留一句原因；房间没了 / 不在观众席了才停拍，只留「退出观战」。

### 四、拒绝兜底（服务端只回 code，人话在 `lobbyReasons`）

| 服务端 | 界面 |
|---|---|
| 403 `SPECTATOR_NOT_ALLOWED`（观众撞上写端点） | 观战不能操作这个 |
| 429 `TOO_MANY_SPECTATORS`（席位满 20） | 观战席位满了 |
| 409 `ALREADY_IN_ROOM`（已经是这间房的玩家） | 你已经是这间房的玩家，直接进房 + 一颗「直接进房」（走普通进房） |
| 404 `ROOM_NOT_FOUND` / `ROUND_NOT_FOUND` | 这间房已经不在了 / 还没开打（后者是正常状态，不当错误） |

映射表是零依赖的 `studio/game/spectate.ts`（`spectateNoteOf`），`scripts/check-game-spectate.mjs` 直接 import 跑正反例。

### 五、怎么验的（2026-11-24）

1. `node scripts/check-game-spectate.mjs`：**74 条**（四类拒绝映射 / 能力位只认 `=== true` /
   列表一行五件事与空态 / 下拉刷新与分页 / 观战屏不 import 任何写操作或商店背包创作组件 / 三句文案）。
2. `npm run build` 绿（含 lingui extract、`check-game-lobby` / `check-game-online` / `check-game-ingame` 等全部门禁）；
   `check-i18n` en 缺译 0（新增 93 条都带英文）。
3. **本机真服务端**（server 仓，本地 Mongo `ideahub-verify`）：建房 `visibility:"public"` → 列表可见；
   观众 `spectate` / `leave`、30 秒房间、两回合结算与历史回放都真跑过；观众写端点实测 403 `SPECTATOR_NOT_ALLOWED`、
   第 21 个观众 429 `TOO_MANY_SPECTATORS`、房主观战自己的房 409 `ALREADY_IN_ROOM`。
4. **800×363（同源 iframe，innerWidth/Height 实测 800/363）**：大厅第四张卡与「公开这间房」开关不折行；
   列表有房 / 空态 / 三个页签都摆得下；观战屏（展映 / 结算 / 历史回放 / 设置页）一屏无溢出、无横向滚动；
   点「退出观战」回到公开房列表并刷新一次。
5. **能力位为假实测**：`GAME_PUBLIC_ROOMS=off` → 大厅不摆第四张卡、`performance` 里 `/api/game/rooms` **0 条请求**；
   `GAME_SPECTATORS=off` → 列表照常（有「加入」），**没有「观战」键**。

### 六、剩下的风险

- **列表不自动轮询**：服务端契约说"大厅每 2~5 秒轮询一次"，这一版是进屏 + 下拉刷新 + 翻页；
  别人新建 / 打完的房要等一次刷新才出现在列表里（观战屏自己是 2 秒一拍的）。
- **观战看不到牌面**：服务端不给观众的玩家牌桌（手牌 / 金币 / 装备），所以「桌面」只有座位与血量。
- **观众数只在顶部**：观战屏顶栏读快照的 `spectators.count`；列表不显示观众数（服务端列表行没这一格）。
- **没上 SSE**：2 秒轮询的延迟在"观众"这个场景够用；服务端两个急停（`GAME_PUBLIC_ROOMS` / `GAME_SPECTATORS`）
  只验证了能力位与不摆键，没有在真机上等运维中途关掉再观察。
- **本轮只在 dev + 本机服务端验过**：真机 release 包与线上服务端没跑（线上服务端已是这一版，但本机没有已登录的包）。

## 十四、联机验收两个 bug 的收口（2026-11-24 晚）

这一轮只改 App，服务端一行没动。两个 bug 都是"零报错、只在真残局里出现"的那种。

### 14.1 Bug A：房主慢一步，整局被静默降级成单机

- **现场**：客人进房后，房主（curl）先 `POST /rooms/:code/start`（房间 `playing`），**隔 5 秒**才
  `POST /rounds/start`。客人端在这 5 秒里轮询 `GET rounds/current` 得到 404 `ROUND_NOT_FOUND`，
  旧代码把**任何** `!ok` 都当"回合服务没响应"→ `roundsStore.abandon` 把会话收掉、`game store`
  退回单机本机 loop —— 对手当场变成本机 AI，而服务端仍是 `state=playing`、两人都在房里、
  回合随后就建出来。大厅那一段（`useLobbyOnline` 的 30 秒上限）与对局内轮询犯的是同一个错：
  业务码（房主还没开）与网络错误（真连不上）被压成同一种。
- **判据**：`studio/game/roundWait.ts`（零依赖，`check-game-online.mjs` 跑正反例）——
  `ROUND_NOT_FOUND` / `NO_ACTIVE_ROUND` = **正常时序**：继续轮询、不降级；
  网络 / 5xx / 认不出的码 = 真错误：走原来的 fallback。等过 **3 分钟**只把话说明
  （`waiting-long`），**仍然不降级**。
- **两句话分开**：`roundsReasons` 里 `waiting` =「房主还没开始这一回合，正在等…」、
  `waiting-long` =「已经等了 3 分钟…」、`fallback` =「连不上回合服务（网络/服务异常），这一局改成单机继续」。
  旧的那句「回合服务没响应，这一局改成单机继续」不再用于降级（与"还没开始"分开）。
- **大厅**：`useLobbyOnline` 不再有 30 秒总上限；业务码 waiting 一律继续等（房间屏 status 那行
  画「房主还没开始这一回合，正在等…」），只有真连不上连 3 拍（≈6 秒）才说一句再走本机。
- **出口（2026-11-24 晚补上，原「剩的风险」那条）**：房主**永远**不开回合时，客人不再只能干等 ——
  房间屏在等待态把原来那颗「离开房间」换成「**不等了，退出房间**」（同一颗键、同一个
  `lobbyStore.leaveCurrentRoom`，退房请求 / 回大厅一行都不新写；次级样式，不抢主键）；
  等满 **3 分钟**再多一句提示，**同一颗键**、不另造一颗。摆不摆 / 3 分钟门槛只判在
  `roundWait.roomWaitExitOf`（零依赖，`check-game-online.mjs` 218 → 237 条断言），门槛复用对局内
  同一个 `ROUND_WAIT_MAX_MS`（大厅与对局内不许有两个"算等多久"的表）。
  · 后果照实说：**游戏券只在出片那一发扣**（`data/gameTickets` / `ui/GenSheet` → `flowStore.genNode`），
    开局 / 进房一张都不扣 —— 这一段离开**没有已扣的券要退**，所以不照搬对局内「认输并退出」那句
    「已经花掉的游戏券与 token 不退」；页面上写「这一局还没开始：现在离开不扣游戏券、也没有券要退」，
    按钮 `title` 另写服务端会把你移出成员表（最后一人离开时房间关闭）。
  · 房主端**不摆**这颗：房主手上是开局主键（`useLobbyOnline` 每 2 秒自动补 `rounds/start`），
    「不等了」只对等的人成立；房主那边的出路仍是同一屏原来那颗「离开房间」。
  · 验过（模拟器 `emulator-5554` + 生产 API）：curl 建房 → 客人进房 → 客人 ready → 房主 `start`
    （**不** `rounds/start`）→ 等待态出现这颗键 → 等满 3 分钟出现那句提示 → 点它回大厅，
    服务端房间成员 **2 → 1**；收尾房主退房（房间当场删）。

### 14.2 Bug B：已退出的联机局，"最近一局回放"看不到

- **现场**：观战 / 打完 / 认输退出房间后，点大厅「📼 最近一局回放」只有一句「你不在这一局里了，
  看不到它的回放」——服务端 `GET rounds/history` 要**房间成员**身份（403 `NOT_IN_ROOM`），
  退出即失身份；而本机战绩只在"对局真正结束"那一刻落盘，中途退出 / 认输就没有记录。
- **落盘点**（能读的每一拍，全部复用 `localHistory` 的桶：`{v:1, owner, savedAt, meId}` + 同一份
  `RemoteGameHistory`，最多 5 局、**同一间房只留一条**）：
  · 战绩屏读到 history 那一拍（`historyStore.load` 成功后 `cacheHistoryLocally`）；
  · 对局打完那一拍（`ui/useOnlineRounds` 见 `overDecidedOf(winners)` 时 `captureOnlineHistory`）；
  · 离开房间前（`roundsStore.leaveNow` / `abandon` 都走 `leaveAfterSnapshot`：先发历史那一发、再退房）；
  · 观战屏拉到历史那一拍（`spectateStore.refreshHistory`）。
- **回落顺序**：`rounds/history` 403 时**先按房号查本机**（`localHistory.readLocalGameOfRoom`），
  找到就摆那一份、顶部写「服务端已经读不到这一局了（你不在房里），下面是本机留的那一份回放」；
  找不到才如实说「你不在这一局里了，看不到它的回放」。**不拿最近一局顶替**（403 不是"这局不存在"）；
  其余失败仍走原来的退路（本机最近一局 / 重试 / 说过期）。
- **本机 / 联机那块标**：改看**房号**（`history.historyIsLocalGame`：房号为空 = 本机单机局），
  不再看"数据从哪读的"——联机那一局缓存进本机之后仍按服务端口径显示房号与"按服务端结算"。
- **大厅入口**：本机那份比"最近一局"的房号记录新时优先开本机（`savedAt >= lastRoomAt`），
  按钮 title 也认缓存里的房号（不再写成「本机最近一局」）。
- **剩的风险**：`leaveNow` 里"先发历史、再退房"是同一时刻的两个请求；极端顺序下（退房先到）
  这一份可能没留下 —— 前面"打完 / 读战绩屏"那两个点仍会留下，最坏只是一局中局退出的最新快照缺一版。

## 十五、收尾：对局打完，这一局的片子怎么带走（2026-11-24 晚）

规则正本、平台发布的缺口与逐条断言在 `docs/workshop-game-design.md` §七，这里只记接线。

- **挂在结束屏上**（`ui/RoundResultPanel` 的两个 `over` 分支各挂一块 `ui/WrapupPanel`；结算屏那一支不挂）：
  「⬇️ 保存到本地」「🚀 发布」「先不存」三颗键。`先不存` 记的是**这一局的 seed**（模块级，见
  `WrapupPanel` 文件头：新的一局 seed 变了自然重新问；发布走一趟 `/publish` 回来也不会再问 ——
  写进 store 的话 `startGame` / `endGame` / 重连三条路都得记得归位，漏一条就是"下一局不问"）。
  `over` 的判据沿用现有那一条（有 winners / 平局 / 本机打满 `rules.MAX_ROUNDS`），这一块不另判"打完了没有"。
- **片子来源**：判据全在 `studio/game/wrapup.ts`（零依赖，`check-game-wrapup.mjs` 跑正反例）——
  联机局读本机**打完那一拍**留下的那份战绩（`historyCache.captureOnlineHistory` 存好会广播，面板跟着重读，
  还没读到时给「再试一次」）；本机局读本机战绩（`localHistory`，写失败 / 读到坏数据 / `savedAt` 对不上
  一律说"没存下来"，**绝不拿上一局顶替**）。占位片不进 `clips` → 那三颗键不出，只说
  「这一段是占位片，没有成片」。
- **保存**：`data/videoDownload.planClipDownload`（保存到本地那唯一一份实现里的窄入口），多段 = 逐段存
  （每回合一条独立短片，不合并；合并要原生 `VideoMergePlugin`，只在真机上跑）。整批结局 + 每行原因 +
  落点目录（`downloadsPathOf`）都摆在面板上。
- **发布**：把这一局最好的那一段（名次 → 热度 → 更早的回合）翻成一份合成稿塞进 `studioStore.draft`
  （`wrapup.wrapupDraftOf`：一段、封面/标题/正文预填、不写 `videoTier`）→ 跳现有 `/publish`。
  **发布到 B 站等平台：App 没有这个能力**，那一格只有说明与「先保存到本地」，没有假键。



