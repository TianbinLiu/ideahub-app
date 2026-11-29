/**
 * 联机路径真机验收的**调试钩子**（2026-11-29）——只给验收脚本用，生产里没有任何效果。
 *
 * ★★ 为什么需要它：实时排行榜的联机那一路要两样东西才走得通 —— `state.online`（这一局是从服务端
 *   房间开出来的）与一份**带 `phaseScores` 的结算回包**。真机上这两样都造不出来：自定义房要 ≥2 个真人、
 *   匹配 90 秒没真人就退回 AI、公开房 0 间。服务端 `phaseScores` 已经上线，缺的只是"收到那一份结算时
 *   界面弹不弹 / 幂等不幂等 / 旧格式退不退得回去"的最后一屏验收。
 *   所以这里用本机 store 造一局**假**联机态（假房间码 / 假 userId），再构造一份与线上契约同形的
 *   `RemoteSettlement` 喂给 `store.applyOnlineSettlement` —— 与 `ui/useOnlineRounds` 收到服务端结算时
 *   调的是**同一个函数**，走的同一条状态迁移。
 *
 * ★★ 门控（生产包无 effect）：安装点只有 `store.ts` 末尾那一处 `if (acceptHooksOn)`；判据与 `__game` /
 *   `__lobby` / `__rounds` 同一条 —— `import.meta.env.DEV` 或**显式写了** localStorage `gsAcceptDebug=1`。
 *   · 装好的包（`vite build` 的生产资产，debug 包与正式包同一份 JS）里这段代码存在，但没有任何路径
 *     在没人写那个键时调用 `installDevOnlineAccept`；没装过 devtools 的 WebView 用户写不了它。
 *   · 真机验收脚本第 0 步就是在**没写键**时读 `typeof window.__onlineAccept`（= "undefined"）当证据。
 *   · `import.meta.env.DEV` 那一支只对 `npm run dev` 生效（真机装的是 build 产物，DEV 恒假）。
 *
 * ★★ 不碰账号 / 规则 / 券：`start()` 只调本机 store 已有的 `startGame` / `pickStyle` / `beginOnlineRound`
 *   （一局本机对局，`online` 只是一份手递的凭据）；`feed*()` 只调 `applyOnlineSettlement`。全程
 *   **零 fetch**（`roundsStore` 没有 session，`ui/useOnlineRounds` 的轮询 / 推流都早退），不写 IndexedDB、
 *   不扣金币 / token、不上报任何数据。构造的 userId（`dev-u-*`）与昵称都是假的，不入库、不进历史。
 *
 * ★★ 构造数据（2 段账本，与 docs/game-scoring.md §6.5 / §11 同一份）：
 *   假共 4 人 `dev-u-a` / `dev-u-c` / `dev-u-me`（我） / `dev-u-b`；段号 round 3、4（联机回合号就是服务端
 *   回合号，没有单机前两回合的事件回合）→ 排行榜抬头念「第 2 / 6 段」。
 *   每段的 base / rolePoints / … / total 由 `scoring.segmentScoreOf` 现算（与线上同一份公式），
 *   服务端只发结果、App 不重算 —— 这里只是把"看起来像真回包"的数按同一份契约拼出来：
 *   累计分 458 / 394 / 374 / 256，名次 a > c > me > b。
 */
import type { RemoteSettlement, RemoteSettlementRow } from "../../api/game/rounds";
import { SEGMENT_SECONDS, matchLeaderboardOf, segmentScoreOf } from "./scoring";
import type { GameStore } from "./store";
import type { PhaseScore, PhaseScoreEntry } from "./types";

/** 本机假联机凭据（房间码 / userId 都带 dev 前缀：截图上一眼能认出不是线上房间）。 */
const DEV_ROOM_CODE = "DEV-ONLINE";
const ME_ID = "dev-u-me";

/** 假昵称（与玩家 id 一一对应；`settlement.ranking[].name` 就带这几句，排行榜的行名从它来）。 */
const NAMES: Record<string, string> = {
  // i18n-ignore-next-line: 验收夹具里的假昵称（只出现在调试口构造的结算回包与截图里，不是界面文案）
  "dev-u-a": "阿岩",
  // i18n-ignore-next-line: 同上，假昵称
  "dev-u-c": "小蒲",
  // i18n-ignore-next-line: 同上，假昵称
  [ME_ID]: "阿澈",
  // i18n-ignore-next-line: 同上，假昵称
  "dev-u-b": "折枝",
};

/** 一条账本项：四项计分输入 → `scoring.segmentScoreOf` 的明细（与单机账本同一份公式）。 */
function entryOf(playerId: string, roles: number, items: number, likes: number, votes: number): PhaseScoreEntry {
  return {
    playerId,
    seconds: SEGMENT_SECONDS,
    roles,
    items,
    likes,
    votes,
    ...segmentScoreOf({ roles, items, likes, votes }),
  };
}

/**
 * 两段账本（round 3 / 4）。
 * ★ 每段的 roles / items / likes / votes 是手挑的（一局 4 人、每角色最多 3 件道具的合理范围），
 *   `total` 一律由公式现算 —— 手写 total 就会与线上对不上，而 App 侧不校验和（那是服务端的事）。
 */
const PHASE_THREE: PhaseScore = {
  round: 3,
  entries: [
    entryOf("dev-u-a", 4, 6, 0, 2),
    entryOf("dev-u-c", 2, 6, 0, 2),
    entryOf(ME_ID, 3, 5, 0, 0),
    entryOf("dev-u-b", 0, 5, 0, 0),
  ],
};

const PHASE_FOUR: PhaseScore = {
  round: 4,
  entries: [
    entryOf("dev-u-a", 3, 5, 1, 2),
    entryOf("dev-u-c", 2, 5, 3, 1),
    entryOf(ME_ID, 2, 6, 2, 0),
    entryOf("dev-u-b", 0, 3, 2, 0),
  ],
};

/** 结算榜的一行（顺序 = 服务端给的综合名次，从好到差；数值是这一回合的，不是累计）。 */
function rankingRowOf(input: {
  userId: string;
  likes: number;
  votes: number;
  roles: number;
  items: number;
  likeRank: number;
  voteRank: number;
  damage: number;
  hp: number;
  eliminated?: boolean;
}): RemoteSettlementRow {
  return {
    userId: input.userId,
    name: NAMES[input.userId] ?? input.userId,
    likes: input.likes,
    votes: input.votes,
    roles: input.roles,
    items: input.items,
    likeRank: input.likeRank,
    voteRank: input.voteRank,
    composite: input.likeRank + input.voteRank,
    damage: input.damage,
    hp: input.hp,
    eliminated: input.eliminated ?? false,
  };
}

/**
 * 构造数据的两份回包：
 * · `settlement` = 新服务端（PR #164 之后）：`ranking[].roles/items` + `phaseScores` 2 段；
 * · `oldSettlement` = 老服务端：同一回合没有 `phaseScores`（也没有 roles/items，解析层按 0 兜底），
 *   排行榜的顺序 / 扣血也故意换了一份 —— 截图上一眼能看出"下面这屏换了数据、上面的账本没被清"。
 * 两份都只是数据，没有一次请求。
 */
export interface DevOnlineAcceptanceFixture {
  settlement: RemoteSettlement;
  oldSettlement: RemoteSettlement;
}

export function devOnlineAcceptFixture(): DevOnlineAcceptanceFixture {
  const settlement: RemoteSettlement = {
    // 综合名次（composite）排序这一回合：c 3 < a 5 = me 5 = b 5（同分按票/赞；这里按服务端契约由服务端定）
    ranking: [
      rankingRowOf({ userId: "dev-u-c", likes: 3, votes: 1, roles: 2, items: 5, likeRank: 1, voteRank: 2, damage: 0, hp: 100 }),
      rankingRowOf({ userId: "dev-u-a", likes: 1, votes: 2, roles: 3, items: 5, likeRank: 4, voteRank: 1, damage: 3, hp: 97 }),
      rankingRowOf({ userId: ME_ID, likes: 2, votes: 0, roles: 2, items: 6, likeRank: 2, voteRank: 3, damage: 4, hp: 93 }),
      rankingRowOf({ userId: "dev-u-b", likes: 2, votes: 0, roles: 0, items: 3, likeRank: 2, voteRank: 3, damage: 5, hp: 95 }),
    ],
    phaseScores: [PHASE_THREE, PHASE_FOUR],
  };
  const oldSettlement: RemoteSettlement = {
    ranking: [
      rankingRowOf({ userId: "dev-u-a", likes: 2, votes: 2, roles: 0, items: 0, likeRank: 1, voteRank: 1, damage: 1, hp: 99 }),
      rankingRowOf({ userId: "dev-u-c", likes: 2, votes: 1, roles: 0, items: 0, likeRank: 1, voteRank: 2, damage: 2, hp: 98 }),
      rankingRowOf({ userId: "dev-u-b", likes: 1, votes: 1, roles: 0, items: 0, likeRank: 3, voteRank: 2, damage: 3, hp: 95 }),
      rankingRowOf({ userId: ME_ID, likes: 1, votes: 0, roles: 0, items: 0, likeRank: 3, voteRank: 4, damage: 4, hp: 93 }),
    ],
  };
  return { settlement, oldSettlement };
}

/** 验收脚本读回的一屏读数（全部从 store 现读，界面一行都不替它算）。 */
export interface DevOnlineAcceptanceReadout {
  online: { roomCode: string; myUserId: string; myName: string } | null;
  round: number | null;
  phase: string | null;
  stage: string | null;
  leaderboardOpen: boolean;
  /** `state.phaseScores` 的回合号（升序）与条数 —— 幂等 / 不清账本的直接读数 */
  ledgerRounds: number[];
  /** 累计排行（`scoring.matchLeaderboardOf` 现算，名字从当前结算榜取，取不到回退夹具昵称） */
  totals: { playerId: string; name: string; total: number; rank: number }[];
  /** 当前渲染的 `onlineSettlement` 带不带 `phaseScores`（老格式 = false） */
  settlementHasPhaseScores: boolean;
  /** 当前结算榜的行（顺序 = 组件渲染顺序） */
  settlementRanking: { userId: string; name: string | null; hp: number; damage: number }[];
  /** 页面上排行榜小窗在不在（`[data-leaderboard]`；与 `leaderboardOpen` 互为对照） */
  leaderboardDom: boolean;
}

export interface DevOnlineAcceptance {
  fixture: DevOnlineAcceptanceFixture;
  /** 造一局假联机态并推进到第 4 回合（服务端回合号；相册/事件回合在联机不存在） */
  start: () => DevOnlineAcceptanceReadout;
  /** 喂带 `phaseScores` 的新格式结算（第一次会弹榜） */
  feedPhaseScores: () => DevOnlineAcceptanceReadout;
  /** 喂不带 `phaseScores` 的老格式结算（账本应原样保留、不弹榜） */
  feedOldFormat: () => DevOnlineAcceptanceReadout;
  /** 只读当前 store / DOM 读数（不改变任何状态） */
  read: () => DevOnlineAcceptanceReadout;
}

/** 给安装方用的一层最小接口（store.ts 里传 `useGame`；这里不 import 它的值，避免循环依赖）。 */
type DevOnlineStore = { getState: () => GameStore };

/**
 * 把钩子装到 `window.__onlineAccept`（调用点已过 dev 门控）。
 * ★ 返回的对象是**同一个**、幂等的：重复安装只覆盖同名属性，不叠监听、不留定时器。
 */
export function installDevOnlineAccept(store: DevOnlineStore): void {
  if (typeof window === "undefined") return;
  const fixture = devOnlineAcceptFixture();

  const read = (): DevOnlineAcceptanceReadout => {
    const g = store.getState();
    const phases = g.state?.phaseScores ?? [];
    const names = new Map<string, string>();
    for (const row of g.onlineSettlement?.ranking ?? []) {
      if (row.name?.trim()) names.set(row.userId, row.name.trim());
    }
    return {
      online: g.online ? { roomCode: g.online.roomCode, myUserId: g.online.myUserId, myName: g.online.myName } : null,
      round: g.state?.round ?? null,
      phase: g.state?.phase ?? null,
      stage: g.match.stage,
      leaderboardOpen: g.leaderboardOpen,
      ledgerRounds: phases.map((phase) => phase.round),
      totals: matchLeaderboardOf(phases).map((row) => ({
        playerId: row.playerId,
        name: names.get(row.playerId) ?? NAMES[row.playerId] ?? row.playerId,
        total: row.total,
        rank: row.rank,
      })),
      settlementHasPhaseScores: (g.onlineSettlement?.phaseScores?.length ?? 0) > 0,
      settlementRanking: (g.onlineSettlement?.ranking ?? []).map((row) => ({
        userId: row.userId,
        name: row.name,
        hp: row.hp,
        damage: row.damage,
      })),
      leaderboardDom: typeof document !== "undefined" && document.querySelector("[data-leaderboard]") !== null,
    };
  };

  const requireState = () => {
    const g = store.getState();
    if (!g.state) throw new Error("[devOnlineAccept] no game yet: call start() first");
    return g;
  };

  const start = (): DevOnlineAcceptanceReadout => {
    const g = store.getState();
    // 先清掉上一局（保证重复调 start 也是从第 1 回合起的干净一局）
    g.endGame();
    const started = store.getState().startGame(20261129, {
      playerCount: 4,
      online: {
        roomCode: DEV_ROOM_CODE,
        myUserId: ME_ID,
        myName: NAMES[ME_ID],
        isHost: true,
        hp: 100,
        eliminated: false,
      },
    });
    if (!started) throw new Error("[devOnlineAccept] startGame returned false");
    const state = store.getState().state;
    const me = state?.players.find((player) => player.id === store.getState().meId);
    const styleCardId = me?.styleChoices[0];
    if (!styleCardId) throw new Error("[devOnlineAccept] no style card to pick");
    store.getState().pickStyle(styleCardId);
    // 假联机直接从第 1 回合推到第 4 回合（服务端回合号）：第 4 回合落地是商店，
    // 紧接着的 feed 会把它切到 round-end —— 与真实联机"收到结算"那一拍同形。
    store.getState().beginOnlineRound(4);
    const after = requireState();
    if (after.state?.round !== 4) throw new Error(`[devOnlineAccept] did not reach round 4 (round=${after.state?.round})`);
    return read();
  };

  const feed = (settlement: RemoteSettlement): DevOnlineAcceptanceReadout => {
    requireState();
    store.getState().applyOnlineSettlement(settlement, null, { kind: "none" });
    return read();
  };

  const api: DevOnlineAcceptance = {
    fixture,
    start,
    feedPhaseScores: () => feed(fixture.settlement),
    feedOldFormat: () => feed(fixture.oldSettlement),
    read,
  };
  (window as unknown as Record<string, unknown>).__onlineAccept = api;
}
