/**
 * 一期作品 → 联机交片请求体的**唯一一处翻译**（2026-11-24）。
 *
 * ★ 单机版的交片写的是本机 `rules.submitRoundEntry`；联机版还要把同一份事实发给服务端
 *   （`POST /rounds/entries`）。两处各拼一遍「卡名怎么取、档位写哪个」就是两份会漂的真相 ——
 *   服务端收到的卡名与屏幕上摆的对不上时，零报错，只有展映那一条看着不像自己交的。
 * ★ 卡名 = **桌面上的卡 + 挂在角色身上的道具**（`rules.castCardsOf`），与单机交片同一个来源。
 *   名字用界面语言（`gameCardName`）—— 服务端只存字符串，展映屏直接显示（跨语言玩家会看到对方语言的卡名，
 *   这是这一版接受的取舍：服务端没有卡目录，只有交片人当时看到的名字）。
 * ★ `roles` / `items`（2026-11-28，联机计分链的两个输入）= `rules.castCountsOf` —— 从**同一份**
 *   `castCardsOf` 数人物卡 / 道具卡。服务端把这两个数冻进这一回合的结算榜、由它现算 `phaseScores`；
 *   **不是** `cardNames.length`（那条被截到 20，满配会少一格，服务端就会少算一段分）。
 *   字段名与服务端契约 / App 账本 (`PhaseScoreEntry.roles / .items`) 逐字一致，别改名。
 * ★ `modelTier` 用规则层那一档的**语义名**（draft / hd / cinema），不是出片档位表里的 id
 *   （`draft-mm` 这种是这台机器 / 这个地区才定得下来的，服务端不需要也不该知道）。
 */
import { ROUND_CARD_NAMES_MAX, type RemoteRoundEntryInput } from "../../../api/game/rounds";
import { effectiveModelLevel } from "../genTier";
import { gameCardName } from "../labels";
import { castCardsOf, castCountsOf, MODEL_LEVEL_TIERS } from "../rules";
import { duelSeatTableFromPlayer } from "../duel/seatTable";
import type { GameView } from "../view";

/**
 * 拼这一发交片。
 * @param video 真出片的那一条（地址 + 首帧当封面）；不传 = 占位片（placeholder: true）
 */
export function entryPayloadOf(
  view: GameView,
  prompt: string,
  video?: { videoUrl: string; posterUrl?: string },
): RemoteRoundEntryInput {
  const cardNames = castCardsOf(view.player)
    .map((card) => gameCardName(card))
    // 服务端 CARD_NAMES_MAX = 20：满配（4 角色 + 4×4 道具 + 1 场景 = 21，事件给过道具上限加成时）会超一格。
    // 超了服务端整发拒（BAD_CARD_NAMES），那比少一个卡名更糟 —— 截到上限，卡片本体还在桌面上。
    .slice(0, ROUND_CARD_NAMES_MAX);
  // 两个计分输入单独数（**不截断**）：服务端的 64 防呆上限远大于真实卡数，截了只会少算分。
  const { roles, items } = castCountsOf(view.player);
  /**
   * 段内桌面（2026-11-30 跨设备恢复）：对对碰交片时把这一桌卡**内联**带上 —— 与交片同一次原子写
   * （服务端 `POST …/rounds/entries` 里的可选 `seatTable`）。好处是"交了片"与"桌面是哪几张"永远同拍，
   * 不会出现"片子交了、桌面还是上一拍那几张"。
   * ★ 经典局**不带这一格**（经典房服务端整份忽略；不带 = 零噪音，老 App 那条路一个字不变）。
   */
  const seatTable = view.mode === "duel" ? duelSeatTableFromPlayer(view.player, view.hud.round) : null;
  return {
    prompt: prompt.trim(),
    cardNames,
    roles,
    items,
    ...(video ? { videoUrl: video.videoUrl, ...(video.posterUrl ? { posterUrl: video.posterUrl } : {}) } : {}),
    placeholder: !video,
    modelTier: MODEL_LEVEL_TIERS[effectiveModelLevel(view.player.modelLevel)].tier,
    ...(seatTable ? { seatTable } : {}),
  };
}
