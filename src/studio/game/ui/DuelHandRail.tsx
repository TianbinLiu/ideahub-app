// 对对碰的底带左半：**手牌**（每段 5 张）+ **废纸篓**（2026-11-29，阶段 3B）。
//
// ★ 借的是经典 `ui/BagBar` 那条**紧凑横条**（26×40 缩略卡、一行最多 5 张、展开面板是浮层
//   所以不把底带撑高）—— 对局相机按底带高度解俯视取景，手牌多一张就把桌面压小一截。
// ★ 与经典那一条的三处不同（都由对对碰的规则决定）：
//   ① 手牌里**三种卡都在**（角色 / 场景 / 道具）：道具是"拖到角色身上"（beginDrag equip），
//      所以这一条不再只摆角色 / 场景；
//   ② **没有「卖 +1」**（对对碰没有金币）；
//   ③ 多一格**废纸篓**：换下 / 清台的卡进这里、**不回手牌**（主人 2026-11-29 的规则），
//      计数一直可见，点开能看清单 —— 这是"卡没了"与"卡进了废纸篓"之间唯一能确认的地方。
// ★ 一个数都不在这里算：手牌 / 废纸篓 / 段号全读 `view.hud.duel`（duel/duelGame.duelInfoOf）。
import { useEffect, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { DUEL_FALLBACK_IDS } from "../duel/draft";
import { gameCardArt } from "../art";
import { gameCardName, qualityClass, qualityName } from "../labels";
import { useGame } from "../store";
import type { GameCard } from "../types";
import type { GameView } from "../view";

/** 卡种的一个字（紧凑条上只放得下一个字） */
function kindGlyph(card: GameCard): string {
  // i18n-ignore-next-line: 「人 / 景 / 具」是卡种的一个字排版符号（不是句子），换语言也不翻
  return card.type === "role" ? "人" : card.type === "scene" ? "景" : "具";
}

/** 是不是保底卡（「空白地图 / 路人甲 / 备用道具」三张里的一张） */
function isFallback(card: GameCard): boolean {
  const base = card.id.split("#")[0];
  return base === DUEL_FALLBACK_IDS.scene || base === DUEL_FALLBACK_IDS.character || base === DUEL_FALLBACK_IDS.prop;
}

export default function DuelHandRail({ view }: { view: GameView }) {
  const { t } = useLingui();
  const duel = view.hud.duel;
  /** 展开的是哪一栏：手牌详情 / 废纸篓清单；null = 都收着 */
  const [panel, setPanel] = useState<null | "hand" | "trash">(null);
  const dragging = useGame((s) => s.drag !== null);
  // 拖起一张卡就收起面板：它盖在桌面上，会挡住落点（与 BagBar 同一理由）
  useEffect(() => {
    if (dragging) setPanel(null);
  }, [dragging]);
  if (!duel) return null;

  const cards = view.bag.cards;

  /** 按下即开始拖：角色 / 场景 → 桌面卡位；道具 → 角色卡（装备） */
  const startDrag = (card: GameCard) => {
    useGame
      .getState()
      .beginDrag({ kind: card.type === "item" ? "equip" : "place", cardId: card.id, hover: null });
  };

  return (
    <div data-game-bag="1" data-duel-hand data-guide="game-bag" className="pointer-events-auto relative flex items-end gap-2 pb-0.5">
      {/* 抬头：手牌张数 + 废纸篓张数（两个数一直在，牌条再短也看得见） */}
      <div className="flex flex-col gap-[5px] pb-1">
        <span className="lobby-serif whitespace-nowrap text-[11px] leading-none tracking-[0.14em] text-[#e9dcc2]">
          <Trans>手牌</Trans>{" "}
          <b data-duel-hand-count className="game-num text-[13px] font-semibold text-[#f7e3ae]">
            {duel.hand}
          </b>
        </span>
        <span className="whitespace-nowrap text-[8px] leading-none tracking-[0.06em] text-[#a08a66]">
          <Trans>拖卡到桌面虚框</Trans>
        </span>
        <button
          type="button"
          data-duel-trash
          data-duel-trash-count={duel.trash}
          onClick={() => setPanel((now) => (now === "trash" ? null : "trash"))}
          aria-label={t`废纸篓 ${duel.trash} 张：点开看清单`}
          title={t`换下 / 清台的卡进废纸篓，不回手牌、不回卡组`}
          className="flex items-center gap-1 whitespace-nowrap text-[8px] leading-none text-[#d79a8c] active:text-[#f7e3ae]"
        >
          <span aria-hidden>🗑</span>
          <Trans>废纸篓</Trans>
          <b className="game-num text-[11px] font-semibold">{duel.trash}</b>
        </button>
      </div>

      {/* 紧凑横条：缩略卡 26×40（高 40 < 右侧按钮 44 ⇒ 底带不增高）；三种卡都在手牌里 */}
      <div className="flex items-center gap-1.5">
        <div className="flex items-end gap-1.5" data-duel-hand-cards>
          {cards.map((card) => {
            const fallbackMark = isFallback(card) ? " · " + t`保底` : "";
            return (
            <button
              key={card.id}
              type="button"
              onPointerDown={(event) => {
                event.preventDefault();
                startDrag(card);
              }}
              aria-label={
                card.type === "item"
                  ? t`把「${gameCardName(card)}」拖到一张角色卡上装备`
                  : t`把「${gameCardName(card)}」拖到桌面虚框里`
              }
              title={`${gameCardName(card)} · ${qualityName(card.quality)}${fallbackMark}`}
              className="relative block h-[2.5rem] w-[1.625rem] flex-none touch-none overflow-hidden rounded-[4px] ring-1 ring-[#d8b26a]/35 active:ring-[#f7e3ae]"
              style={{ backgroundImage: `url(${gameCardArt(card)})`, backgroundSize: "cover", backgroundPosition: "center" }}
            >
              <span aria-hidden className={`absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-current ${qualityClass(card.quality)}`} />
              {/* 卡种一个字：这一条里三种卡混着，光看卡面分不出"拖到桌上"还是"拖到人身上" */}
              <span aria-hidden className="absolute left-0 bottom-0 bg-black/70 px-[2px] text-[8px] leading-[10px] text-[#f7e3ae]">
                {kindGlyph(card)}
              </span>
              {isFallback(card) && (
                <span aria-hidden className="absolute inset-x-0 bottom-0 bg-[#7a5a1e]/85 text-center text-[8px] leading-[9px] text-[#ffe9b0]">
                  <Trans>保底</Trans>
                </span>
              )}
            </button>
            );
          })}
          {cards.length === 0 && (
            <span className="max-w-[11rem] self-center text-[9px] leading-snug text-[#a08a66]">
              <Trans>这一手摆完了——点生成出片，或者进投票</Trans>
            </span>
          )}
        </div>

        <button
          type="button"
          aria-label={panel === "hand" ? t`收起手牌详情` : t`展开手牌详情`}
          data-duel-hand-expand
          onClick={() => setPanel((now) => (now === "hand" ? null : "hand"))}
          className={`mb-1 grid h-6 w-5 place-items-center rounded text-[10px] leading-none ${panel === "hand" ? "text-[#f7e3ae]" : "text-[#d8b26a]/80"} active:bg-white/10`}
        >
          {panel === "hand" ? "▾" : "▴"}
        </button>
      </div>

      {/* 展开面板（浮层，不参与底带布局）：手牌详情 / 废纸篓清单 */}
      {panel && (
        <div
          data-duel-hand-panel={panel}
          className="pointer-events-auto absolute bottom-full left-0 z-10 mb-1 flex max-w-[32rem] gap-3 rounded-lg border border-[#d8b26a]/45 bg-[#0d0b08]/95 p-2 shadow-[0_6px_22px_rgb(0_0_0/0.65)]"
        >
          {panel === "hand" ? (
            <div className="min-w-[13rem]">
              <div className="mb-1 flex items-baseline gap-2">
                <span className="lobby-serif text-[10px] leading-none tracking-[0.16em] text-[#f0e2c6]">
                  <Trans>这一段的手牌</Trans>
                </span>
                <span className="text-[8px] leading-none text-[#a08a66]">
                  <Trans>同一张卡整局只出现一次</Trans>
                </span>
              </div>
              <ul className="flex flex-col gap-[3px]">
                {cards.map((card) => (
                  <li key={card.id} className="flex items-center gap-1.5 text-[9px] leading-tight text-[#e9dcc2]">
                    <span aria-hidden className="w-3 flex-none text-center text-[8px] text-[#d8b26a]">
                      {kindGlyph(card)}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{gameCardName(card)}</span>
                    {isFallback(card) && (
                      <span className="flex-none rounded bg-[#7a5a1e]/70 px-1 text-[8px] text-[#ffe9b0]">
                        <Trans>保底</Trans>
                      </span>
                    )}
                    <span className={`flex-none text-[8px] ${qualityClass(card.quality)}`}>{"★".repeat(card.quality)}</span>
                  </li>
                ))}
                {cards.length === 0 && (
                  <li className="text-[9px] text-[#a08a66]">
                    <Trans>这一手已经全部摆出去了</Trans>
                  </li>
                )}
              </ul>
            </div>
          ) : (
            <div className="min-w-[13rem] max-w-[20rem]">
              <div className="mb-1 flex items-baseline gap-2">
                <span className="lobby-serif text-[10px] leading-none tracking-[0.16em] text-[#f0e2c6]">
                  <Trans>废纸篓</Trans> <b className="game-num text-[#d79a8c]">{duel.trash}</b>
                </span>
                <span className="text-[8px] leading-none text-[#a08a66]">
                  <Trans>换下 / 清台的卡，不会回来</Trans>
                </span>
              </div>
              <ul className="flex max-h-[7rem] flex-col gap-[2px] overflow-y-auto pr-1">
                {duel.discarded.map((card) => (
                  <li key={card.id} className="flex items-center gap-1.5 text-[9px] leading-tight text-[#c9b391]">
                    <span aria-hidden className="w-3 flex-none text-center text-[8px] text-[#a08a66]">
                      {kindGlyph(card)}
                    </span>
                    <span className="min-w-0 flex-1 truncate line-through decoration-[#7a5a1e]">{gameCardName(card)}</span>
                  </li>
                ))}
                {duel.discarded.length === 0 && (
                  <li className="text-[9px] text-[#a08a66]">
                    <Trans>还是空的——换下来的卡会进这里</Trans>
                  </li>
                )}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
