/**
 * 大厅 → 对局的那一下（App 里**唯一**同时认识大厅 / 对局 / 联机回合三个 store 的地方）。
 *
 * ★ 为什么不写进 lobbyStore：那一层的纪律是纯状态（文件头 ★）；也不写进 game store：
 *   对局 store 已经在扛回合循环，再让它 import 大厅就变成两个 store 互相认识。
 *   页面是唯一该做"把手势接上"的地方，而这里是它的唯一实现 —— 匹配那一屏 / 房间那一屏都调它，
 *   不然"开始"就有两条路（一条把大厅留着、一条收掉）。
 * ★ 大厅**收掉**只在真的开起来之后（startGame 回 true）：开不起来时留着大厅，
 *   失败原因看得见（对局 store 的 rejection 由 Lobby 摆出来），玩家不用对着没开局的桌面猜。
 * ★ 联机那一支（startOnlineFromLobby）：本机局照样要建（买卡 / 摆卡 / 出片都靠它），
 *   只是把"这一局从哪来"一起交过去；服务端房间**不退**（回合引擎还要它）。
 */
import { currentUser, myCards, myDecks } from "../../../data/account";
import type { RemoteRoom } from "../../../api/game/rooms";
import type { RemoteRound } from "../../../api/game/rounds";
import { useGame } from "../store";
import { useLobby } from "../lobbyStore";
import { useRounds } from "../roundsStore";
import { saveOnlineResume } from "../onlineResume";
import { saveLastHistoryRoom } from "../historyLastRoom";
import { LOCAL_SEAT_ID } from "../lobby";
import { START_HP } from "../rules";
import { duelDeckOf } from "../duel/draft";
import { duelDeckForResume, duelSeedOf } from "../duel/deckMeta";
import { duelOpenRequired } from "../duel/matchRace";
import { readDuelTable } from "../duel/tableStorage";
import { duelResumeSeatOf } from "../duel/seatTable";

export function startFromLobby(playerCount: number): boolean {
  const started = useGame.getState().startGame(undefined, { playerCount });
  if (started) useLobby.getState().closeLobby();
  return started;
}

/**
 * 对对碰开局（阶段 3B）：**本机 AI 对局** —— 匹配没接通 / 玩家主动选"先用 AI 开一局"时走这条。
 * ★ 这一轮起它只是**退路**（正常路径是 `startDuelOnlineFromLobby`）：主键先进服务端队列，
 *   没接通、超时、或玩家点「先用 AI 开一局」才到这里。
 *
 * ★ 为什么在这里读卡库（`myCards()`）：大厅那一层只存 `duelSnapshot`（卡组 id / 名字 / 卡 id 快照），
 *   而开局要的是**卡片形状**（id / 卡种 / 名字）—— 账号库才是那份真相，一次性取成快照交给对局 store，
 *   之后玩家去编辑卡组也不影响这一局（与 3A 的"匹配期间改卡组不影响这一局"同一个口径）。
 * ★ 大厅收掉只在真的开起来之后（startDuelGame 回 true）：开不起来时把原因留着，别让人对着空桌面猜。
 */
export function startDuelFromLobby(snapshot: { deckId: string; deckName: string; cardIds: string[]; size: number }): boolean {
  const cards = myCards().map((card) => ({ id: card.id, type: card.type, name: card.name }));
  const started = useGame.getState().startDuelGame({
    deck: { id: snapshot.deckId, name: snapshot.deckName, cardIds: snapshot.cardIds.slice() },
    cards,
    playerCount: snapshot.size,
  });
  if (started) useLobby.getState().closeLobby();
  return started;
}

/**
 * 对对碰**联机**开局（2026-11-29 联机接线）：匹配成功 / 房间开局 / 刷新重连都走这一条。
 *
 * ★★ 为什么不能复用 `startOnlineFromLobby`：那一条建的是**经典**局（`startGame` → beginRound：
 *   发金币 / 开商店 / 抽事件 / 抽风格 / 扣血），对对碰整局没有这些（docs/duel-mode.md §9）。
 *   判据在调用方：`room.rules === "duel"`（或房间模式是 duel4/duel8）→ 这里；否则经典那条。
 *   这里用 `createDuelGame`（3B 那条），只把"这一局从哪来"（online handoff）交过去。
 *
 * ★ 卡组从**房间成员快照**里认（服务端只存 `{id,name,cardCount,hash}`，没有 cardIds）：
 *   按 id / hash 在本地账号卡库里找到同一套（`duelDeckForResume`），对不上就**不硬开** ——
 *   拿另一副牌开进一个已经打了几段的房间，手牌和桌面全对不上，比"重连不了"更糟。
 *   回 "deck-missing" / "deck-changed" 让界面把原因说成人话（不是"没连上"）。
 *
 * ★ 种子 = `roomCode + myUserId`（`duelSeedOf`）：同一局同一个人，刷新前后抽到**同一份 6 段牌**；
 *   段号按服务端当前回合补（`resumeRound`），第 1 段之后的手牌由此逐段重发。
 * ★ 座位表仍用本机 id（me / ai-N），服务端 userId 只活在 `online.myUserId` —— 与经典联机同一套。
 */
export function startDuelOnlineFromLobby(
  remote: RemoteRoom,
  round: RemoteRound,
): boolean | "deck-missing" | "deck-changed" {
  const me = currentUser();
  if (!me) return false;
  const myMember = remote.members.find((member) => member.userId === me.id);
  if (!myMember) return false;
  const metas = myCards().map((card) => ({ id: card.id, type: card.type, name: card.name }));
  const decks = myDecks().map((deck) => duelDeckOf(deck));
  const found = duelDeckForResume({ stored: myMember.deck, decks });
  if ("issue" in found) return found.issue === "missing" ? "deck-missing" : "deck-changed";
  const seed = duelSeedOf(remote.code, me.id);
  /**
   * ★ 重复开局闸（2026-11-29）：同一间房、同一个账号的一局**已经建过**（撮合的 409 与开局那一拍
   *   几乎同时到达 / 刷新恢复与大厅回正常态撞在一起）→ 只补回合会话，**不再 startDuelGame**。
   *   `startDuelGame` 会把 state 整个换掉：手牌重发、桌面清空、废纸篓归零 —— 屏幕上就是
   *   "刷新一下就重开了一局"。判据与负例在 `duel/matchRace.duelOpenRequired`（构建里有断言）。
   */
  const existing = useGame.getState();
  const alreadyOpen = !duelOpenRequired(
    {
      stateOpen: existing.state !== null,
      roomCode: existing.online?.roomCode ?? null,
      myUserId: existing.online?.myUserId ?? null,
    },
    { roomCode: remote.code, myUserId: me.id },
  );
  /**
   * 段内桌面快照（2026-11-29 本机存档；2026-11-30 起**服务端优先**，判据在 `duel/seatTable.duelResumeSeatOf`）：
   * · 服务端那一份 = 重连两发里**本人**的 `seatTable`（回合快照优先 —— 它比房间快照更贴"当前段"；
   *   房间那一份作兜底：两发并发读，谁先到都能拿到）。段号不符 / 卡不在本人卡组里 → 整份不用；
   * · 本机 localStorage 那一份兜底（断网 / 老服务端 / 服务端这一拍没存过）；
   * · 两边都没有 → 空桌（`none`）。
   * ★ 只有真的建局时才取：`alreadyOpen` 时这一局已经开着，桌面就在 state 里，重取会把玩家
   *   刚摆的卡覆盖成一份旧的。服务端的读取**不改**这一局（只做恢复输入），所以不存在"两次写"。
   */
  const resumeSeat = alreadyOpen
    ? null
    : duelResumeSeatOf({
        round: round.round,
        server: round.seatTable ?? remote.seatTable,
        local: readDuelTable(remote.code, me.id, round.round),
        deckCardIds: found.deck.cardIds,
      });
  const session = {
    roomCode: remote.code,
    myUserId: me.id,
    myName: me.name ?? me.id,
    isHost: remote.hostId === me.id,
    // 对对碰没有 HP：成员上给满血只是为了形状（这是经典那一份 session 类型），界面按 rules 不显示
    members: remote.members.map((member) => ({ userId: member.userId, name: member.displayName, hp: START_HP })),
  };
  if (!alreadyOpen) {
    const started = useGame.getState().startDuelGame({
      deck: { id: found.deck.id, name: found.deck.name ?? "", cardIds: found.deck.cardIds.slice() },
      cards: metas,
      playerCount: remote.size,
      seed,
      resumeRound: round.round,
      resumeSeat: resumeSeat && resumeSeat.source !== "none" ? resumeSeat : null,
      online: {
        roomCode: remote.code,
        myUserId: me.id,
        myName: me.name ?? me.id,
        isHost: remote.hostId === me.id,
        hp: START_HP,
        eliminated: false,
      },
    });
    if (!started) return false;
    useRounds.getState().begin(session, round);
  } else if (!useRounds.getState().session) {
    // 已经开着这一局，但回合会话没了（重连与大屏切换之间的窄窗口）：补上，不重建对局。
    useRounds.getState().begin(session, round);
  }
  useLobby.getState().closeLobby({ keepRoom: true });
  saveOnlineResume({ roomCode: remote.code, myUserId: me.id });
  saveLastHistoryRoom({ code: remote.code, userId: me.id });
  return true;
}

/**
 * 联机房间开局：本机建局（座位数 = 房间座位数）+ 接上服务端第 1 回合。
 *
 * ★ 大厅的联机状态（房间码 / 成员 / 谁是房主）在这一刻交给两个 store：
 *   game store 只留 handoff（我是谁 / 房主 / 开局血），回合事实全部在 roundsStore。
 * ★ `closeLobby({ keepRoom: true })`：**不能退房** —— 服务端的 rounds/start 刚把回合挂在房间上，
 *   一退房（尤其最后一人）服务端会当场删房，两个客户端下一页就 404。
 * ★ 建局失败回 false：调用方（useLobbyOnline）把大厅留着并说原因，别让人对着空桌面猜。
 */
export function startOnlineFromLobby(remote: RemoteRoom, round: RemoteRound): boolean {
  const me = currentUser();
  const myUserId = me?.id ?? LOCAL_SEAT_ID;
  const myMember = remote.members.find((member) => member.userId === myUserId) ?? null;
  // 服务端房间快照的 hp 是真相；老快照没有这一位时按满血（与服务端 hpOf 同一个兜底）
  const hp = myMember?.hp ?? START_HP;
  const members = remote.members.map((member) => ({
    userId: member.userId,
    name: member.displayName,
    hp: member.hp ?? START_HP,
  }));
  const session = {
    roomCode: remote.code,
    myUserId,
    myName: me?.name ?? myUserId,
    isHost: remote.hostId === myUserId,
    members,
  };
  const started = useGame.getState().startGame(undefined, {
    playerCount: remote.size,
    online: {
      roomCode: remote.code,
      myUserId,
      myName: session.myName,
      isHost: session.isHost,
      hp,
      eliminated: hp <= 0,
    },
  });
  if (!started) return false;
  // 重连（App 被杀 / 刷新）时服务端可能已经打到第 N 回合：本机建局是第 1 回合的选风格，
  // 直接跳到服务端当前回合的商店（只发一次收入；不补发中间回合，见 phases.resumeOnlineRound）。
  // 正常开局 round === 1，这里是 no-op。
  if (round.round > 1 && !useGame.getState().resumeOnlineRound(round.round)) {
    // 跳不过去（理论上走不到：服务端回合号总是 ≥1）——把这一份本机局收掉，别让大厅开着却已经有 state
    // （大厅按 inGame 会自己隐藏，玩家会看到一张没接上回合的桌面）。endGame 会清掉 rejection，
    // 所以这条路上玩家看到的是"大厅没开起来"而不是原因；真要走到这里，先查 resumeOnlineRound 的入参。
    useGame.getState().endGame();
    return false;
  }
  useLobby.getState().closeLobby({ keepRoom: true });
  useRounds.getState().begin(session, round);
  // 记下"这一局是联机的、房间码是多少"：App 被杀 / 切后台回来时靠它找回同一局（ui/OnlineResumeGate）。
  // ★ 只在**联机局真的开起来之后**写：写早了会在"开局失败"时留下一条恢复不了的记录。
  saveOnlineResume({ roomCode: remote.code, myUserId });
  // 大厅「最近一局回放」的入口靠这一条：结束之后 game store / roundsStore 都会把房号收掉，
  // 而回放要的服务端历史是按房号读的（见 historyLastRoom 的文件头）。
  saveLastHistoryRoom({ code: remote.code, userId: myUserId });
  return true;
}
