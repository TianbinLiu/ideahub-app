/**
 * 联机撮合的**抖动窗口**：409 `ALREADY_IN_ROOM` 与"重复开局"的收口（2026-11-29，主人点名的第三件）。
 *
 * ★★ 为什么需要单独一份：服务端把"撮合"与"回去改队列行"分成两拍，客户端在这两拍之间看
 *   队列行时可能是 `waiting`（房间其实已经建好、人已经被拉进去了）—— 真机验收就撞上过：
 *   房间 4 个人都在，队列行却还是 waiting，客户端于是停在"你还在房间 X"，或者干脆又发一次
 *   匹配请求。服务端对"已经在房里的人再匹配"回 409 + 房号，唯一正确的做法是：
 *   **读一次房间快照 → 我是成员、规则是 duel → 直接进这一局**。
 *
 * ★ 两条闸分开、互不替代：
 *   ① `createRoomEntryGate`：**同一房号同时只跑一发**认房。重复的 409（自己发的那一发 +
 *      轮询那一拍几乎同时回来）复用同一发的结果，而不是两发都去 adopt / 都去开一局。
 *   ② `duelOpenRequired`：**开局那一拍**的幂等判据 —— 同一房间、同一账号的一局已经开着，
 *      就不许再 `startDuelGame`（它会把 state 整个换掉：手牌重发、桌面清空、废纸篓归零，
 *      屏幕上表现为"刷新一下就重开了一局"）。同一条请求连发两次只开一局靠它。
 *
 * ★ 零依赖（不 import store / React / api）：构建门禁 `scripts/check-game-duel-race.mjs`
 *   直接 import 这一份跑正反例 —— "连发两次只开一局"这件事必须在构建里能被证明，
 *   而不是只在某次真机验收里"看起来只开了一局"。
 */

/**
 * 409 带房号时"认房"的单飞闸。
 * @param run 真正那件事：读快照 → 我在不在房里 → 进房 / 开局（幂等的那一份）
 */
export interface RoomEntryGate {
  /** 同一房号同时只跑一发；跑的过程中重复调用的发拿到**同一份结果**。 */
  enter(code: string, run: () => Promise<boolean>): Promise<boolean>;
}

/** 造一道单飞闸（大厅 store 持有一份；检查脚本也能造一份跑并发）。 */
export function createRoomEntryGate(): RoomEntryGate {
  const inflight = new Map<string, Promise<boolean>>();
  return {
    enter(code, run) {
      const running = inflight.get(code);
      if (running) return running;
      let started: Promise<boolean>;
      started = run().finally(() => {
        // 只清自己那一发：同一房号在前一发 finally 之后又进来的那一发要能重新跑
        // （房间真的没了 / 换了账号时，认房要能重来一次，而不是永远拿一个旧的 false）。
        if (inflight.get(code) === started) inflight.delete(code);
      });
      inflight.set(code, started);
      return started;
    },
  };
}

/** 本机现在开着的那一局（只取判据要用的三格；不 import store 的类型）。 */
export interface DuelOpenFacts {
  /** game store 里有没有一局（state !== null） */
  stateOpen: boolean;
  /** 那一局的服务端房间码（单机局 / 还没开 = null） */
  roomCode: string | null;
  /** 那一局是哪个服务端账号的（换号 / 游客 = null） */
  myUserId: string | null;
}

/** 这一发请求要进的那一局。 */
export interface DuelOpenWanted {
  roomCode: string;
  myUserId: string;
}

/**
 * 这一发要不要真的建局。
 * `true` = 必须建局；`false` = **这一局已经开着**（同房间、同账号），直接复用它。
 * ★ 判据要求三格全同：只比房间码的话，同一台设备换号登录再进同一间房会复用别人的局。
 */
export function duelOpenRequired(have: DuelOpenFacts, want: DuelOpenWanted): boolean {
  const same =
    have.stateOpen &&
    typeof have.roomCode === "string" &&
    have.roomCode === want.roomCode &&
    typeof have.myUserId === "string" &&
    have.myUserId === want.myUserId;
  return !same;
}
