// 创意对对碰：把**规则层的原因码**说成人话（唯一一处）。
//
// ★ 与 lobbyReasons / reasons 同一条分工：`duel/draft.ts` 只回代码（empty-deck / count-too-few / …），
//   句子在这里、在渲染那一刻才翻（函数体里的 t；别在模块顶层拼常量，会冻结在开机语言）。
// ★ 为什么单独一份而不是塞进 lobbyReasons：卡组的原因码是**新玩法**的（下一轮匹配前的闸、预选页红字、
//   新建卡组后的提示都读它），而 lobbyReasons 认的是房主 / 座位的旧码。混在一起改一处会牵到另一处。
// ★ 数字全部插值：40 / 50 / 3 / 1 只在 draft.ts 里有一份，这里不写死。
import { t } from "@lingui/core/macro";
import { CARD_TYPE_SHORT } from "../../../types";
import {
  DUEL_DECK_MAX_CARDS,
  DUEL_DECK_MIN_CARDS,
  DUEL_MIN_CHARACTERS,
  DUEL_MIN_SCENES,
  type DuelCardKind,
  type DuelDeckIssue,
  type DuelDeckIssueCode,
} from "./draft";

/** 服务端 `BAD_DECK` 带回来的结构化字段（`reason` = 8 个码之一，与 App 的 `DuelDeckIssueCode` 同名）。 */
export interface DuelServerDeckIssue {
  reason: string;
  need?: number;
  actual?: number;
  cardIds?: string[];
}

/**
 * 服务端的 `BAD_DECK` 原因 → App 的 `DuelDeckIssue`（**复用同一份原因码**，2026-11-29 联机接线）。
 * ★ 服务端与 App 的八个码逐字同名（`server/src/config/gameDuel.DECK_ISSUES` / App `DuelDeckIssueCode`），
 *   所以这里是 1:1 映射，不另编第九个码 —— 编了 `duelDeckIssueText` 的 switch 就没有那一支，
 *   界面上会是一句空话（与 `docs/duel-mode.md` §2.1 的边界同名）。
 * ★ 服务端给的 `need` / `actual` / `cardIds` 原样带过来（它算出来的数才是这一发的真相：
 *   客户端说 42 张、服务端按有效卡算 30 张时会回 `actual: 30`）。
 * ★ 认不出的码回 null（老服务端 / 未来新码）：调用方退回 `duelServerDeckIssueText` 的兜底句，
 *   不把一句英文 message 直接摆给玩家。
 */
export function duelDeckIssueOfServer(issue: DuelServerDeckIssue): DuelDeckIssue | null {
  const codes: readonly DuelDeckIssueCode[] = [
    "empty-deck",
    "count-too-few",
    "count-too-many",
    "duplicate-card",
    "unknown-card",
    "unsupported-kind",
    "characters-too-few",
    "scenes-too-few",
  ];
  const code = codes.find((known) => known === issue.reason);
  if (!code) return null;
  return {
    code,
    ...(typeof issue.need === "number" ? { need: issue.need } : {}),
    ...(typeof issue.actual === "number" ? { actual: issue.actual } : {}),
    ...(Array.isArray(issue.cardIds) ? { cardIds: issue.cardIds } : {}),
  };
}

/**
 * 服务端拒掉卡组时**给玩家看的那一句**（匹配 / 开局两处共用；2026-11-29）。
 * ★ 只说原因、不重复"服务器返回 400"：玩家要的是"卡组哪里不对"。
 * ★ 八个码说人话仍走 `duelDeckIssueText` 一处（这一句只加"服务器"这个前缀，
 *   因为本地预检与服务器复判的差别正是"服务器说"）。
 */
export function duelServerDeckIssueText(issue: DuelServerDeckIssue): string {
  const known = duelDeckIssueOfServer(issue);
  if (!known) return t`服务器说这套卡组不能用（${issue.reason}）：回预选页改一下再匹配`;
  return t`服务器说这套卡组不能用：${duelDeckIssueText(known)}`;
}

/**
 * 本局卡组已锁定（服务端 `409 DECK_LOCKED`，2026-11-29）。
 * ★ 卡组在进房那一刻冻住：断线重连靠"同一副牌"回到同一段手牌，中途换组等于换了一副牌。
 *   所以这句话要给出路（下一局 / 退出这间房再换），不能只说"不行"。
 */
export function duelDeckLockedText(): string {
  return t`本局卡组已锁定：这一局用的还是进房时那一套，换组要等下局（或退出这间房重进）`;
}

/** 重连时本机找不到那一局用的卡组（deckMeta.duelDeckForResume 的两个结局）。 */
export function duelResumeDeckText(issue: "missing" | "changed"): string {
  return issue === "missing"
    ? t`这一局用的卡组已经不在本机了（删掉或换了账号）：重连回不到同一副牌`
    : t`这一局用的卡组被改过了：重连前后手牌会变，不接着打这一局了`;
}

/** 保底卡的名字（空白地图 / 路人甲 / 备用道具）。抽牌预览与对局里的卡面都读它。 */
export function duelFallbackName(kind: DuelCardKind): string {
  switch (kind) {
    case "scene":
      return t`空白地图`;
    case "character":
      return t`路人甲`;
    case "prop":
      return t`备用道具`;
  }
}

/** 卡种的**短名**（分组标题 / 小角标用，与工坊的 CARD_TYPE_SHORT 同一份）。 */
export function duelKindShort(kind: DuelCardKind): string {
  return CARD_TYPE_SHORT[kind];
}

/** 卡种的一句说明（预选页分组标题右侧的小字）。 */
export function duelKindHint(kind: DuelCardKind): string {
  switch (kind) {
    case "character":
      return t`摆上桌面当演员`;
    case "scene":
      return t`这一段发生在哪`;
    case "prop":
      return t`装备到人物身上`;
  }
}

/** 一条不通过的原因 → 完整的一句话（预选页红字 / 匹配页拦人）。 */
export function duelDeckIssueText(issue: DuelDeckIssue): string {
  switch (issue.code) {
    case "empty-deck":
      return t`这套卡组还是空的：点「选卡」往里加卡`;
    case "count-too-few":
      return t`还差 ${Math.max(0, DUEL_DECK_MIN_CARDS - (issue.actual ?? 0))} 张：对对碰卡组要 ${DUEL_DECK_MIN_CARDS}~${DUEL_DECK_MAX_CARDS} 张（现在 ${issue.actual ?? 0} 张）`;
    case "count-too-many":
      return t`多了 ${Math.max(0, (issue.actual ?? 0) - DUEL_DECK_MAX_CARDS)} 张：对对碰卡组要 ${DUEL_DECK_MIN_CARDS}~${DUEL_DECK_MAX_CARDS} 张（现在 ${issue.actual ?? 0} 张）`;
    case "duplicate-card":
      return t`有 ${issue.actual ?? 1} 张卡重复放了：同一张卡一局只能出现一次`;
    case "unknown-card":
      return t`有 ${issue.actual ?? 0} 张卡已经不在卡片库里：删掉它们，或重新加卡`;
    case "unsupported-kind":
      return t`有 ${issue.actual ?? 0} 张背景卡 / 风格卡：它们不参与对对碰，换成人物 / 场景 / 道具卡`;
    case "characters-too-few":
      return t`人物卡至少 ${DUEL_MIN_CHARACTERS} 张（现在 ${issue.actual ?? 0} 张）`;
    case "scenes-too-few":
      return t`场景卡至少 ${DUEL_MIN_SCENES} 张（现在 ${issue.actual ?? 0} 张）`;
  }
}

/** 一条原因 → 列表角标上的**短句**（一行放得下；完整句子在右边红字里）。 */
export function duelDeckIssueShort(issue: DuelDeckIssue): string {
  switch (issue.code) {
    case "empty-deck":
      return t`空卡组`;
    case "count-too-few":
      return t`还差 ${Math.max(0, DUEL_DECK_MIN_CARDS - (issue.actual ?? 0))} 张`;
    case "count-too-many":
      return t`多 ${Math.max(0, (issue.actual ?? 0) - DUEL_DECK_MAX_CARDS)} 张`;
    case "duplicate-card":
      return t`有重复`;
    case "unknown-card":
      return t`有失效卡`;
    case "unsupported-kind":
      return t`有不参与的卡`;
    case "characters-too-few":
      return t`人物少`;
    case "scenes-too-few":
      return t`没有场景`;
  }
}
