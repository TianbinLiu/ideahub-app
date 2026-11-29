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
} from "./draft";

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
