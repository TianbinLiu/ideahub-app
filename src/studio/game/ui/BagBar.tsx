// 底带左半：手牌（G4 施工单 §2 / §3；2026-11-28 按 A 案「克制极简」重排）。
//
// ★ 这一条只放**会摆到桌面卡位上的两种卡**（角色 / 场景）：道具在屏幕右侧（见 ItemRail）——
//   一条栏里塞三种卡，真机横屏连卡名都读不全，而"道具拖到角色身上"与"卡拖到卡位"是两种动作。
// ★ 摆卡的动作分两半：从这一条**按下**开始拖（beginDrag）；松手落在哪一格由 GameDragLayer 判。
// ★ 2026-11-28（feat/ui-game-hud-a）：金币搬到顶栏（A 案主数字那一格），利息商店键搬到右下
//   主操作带（PhaseBar）——这一条现在**只**剩手牌。
//
// ★★ 2026-11-28 第 2 版（`feat/game-overhead-table`，主人第 2 条「俯视时桌面占画面 9 成」）：
//    **手牌改成紧凑横条**。原来每张牌按塔罗卡原比例画（34.6 px 宽 → **89 px 高** + 名字 + 「卖+1」），
//    底带被撑到 **100 px** 高：游戏相机的"有效可视区"（HUD 之间的那条带）从 181 px 掉到 136 px，
//    带手牌时俯视玩法面只能占到 **70.2%**，不达标。现在：
//      · 横条里的牌是 **26×40 px 的缩略卡**（封面裁切 + 品质点），按下即可拖；一行最多 5 张，
//        超过给 ‹ › 翻页；牌高 40 < 右侧按钮 44 ⇒ **底带高度不再随手牌数量变化**（回到 55 px），
//        相机按 61 px 底带解出来的俯视取景在手牌常态/拖拽态都保持（玩法面 94.2% 有效带）。
//      · 名字 / 「卖 +1」/ 大图移进**点开的展开面板**：面板是 `absolute bottom-full` 的浮层
//        （不参与底带布局 ⇒ 不把底带撑高），拖起一张卡时自动收起，不挡桌子。
//      · 手牌张数（`手牌 N`）与右侧主键一直在底带里，看得见、点得到（主人验收口径）。
import { useEffect, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { resetDayOf } from "../../../data/gameTicketRules";
import { useGameTickets } from "../../../hooks/useGameTickets";
import { gameCardArt } from "../art";
import { CARD_SELL_GOLD } from "../rules";
import { useGame } from "../store";
import { gameCardName, qualityClass, qualityName } from "../labels";
import type { GameCard } from "../types";
import type { GameView } from "../view";
import GameCardTile from "./GameCardTile";

/** 紧凑横条一页几张（26 px 宽 + 6 px 缝，5 张 154 px；加上抬头/翻页在 852 宽里还余一大截） */
const HAND_PAGE = 5;

export default function BagBar({ view }: { view: GameView }) {
  const { t } = useLingui();
  const usage = view.hud.bag;
  /** 券（null = 这台服务器没有 / 还没读到 —— 不摆那一格） */
  const ticket = useGameTickets();
  const showTickets = ticket.mode === "ticket" || ticket.mode === "empty";
  const perGen = ticket.tickets?.perGeneration ?? 1;
  const resetDay = resetDayOf(ticket.tickets?.nextResetAt ?? "");
  const cards = [...view.bag.roles, ...view.bag.scenes];
  const pages = Math.max(1, Math.ceil(cards.length / HAND_PAGE));
  const [page, setPage] = useState(0);
  /** 展开面板（名字 / 卖 / 大图）：它是浮层，不影响底带高度 */
  const [expanded, setExpanded] = useState(false);
  /** 正在拖一张卡：收起展开面板（它盖在桌面上，会挡落点视线） */
  const dragging = useGame((s) => s.drag !== null);
  useEffect(() => {
    if (dragging) setExpanded(false);
  }, [dragging]);
  // 手牌变少 / 换页之后页号可能越界：夹回去（不额外存一份"上次张数"）
  useEffect(() => {
    if (page > pages - 1) setPage(Math.max(0, pages - 1));
  }, [page, pages]);
  const pageCards = cards.slice(page * HAND_PAGE, page * HAND_PAGE + HAND_PAGE);

  /** 按下即开始拖：移动超过阈值才叫拖（拖动层自己判），原地松手 = 没动静 */
  const startDrag = (card: GameCard) => useGame.getState().beginDrag({ kind: "place", cardId: card.id, hover: null });

  return (
    <div
      data-game-bag="1"
      data-guide="game-bag"
      className="pointer-events-auto relative flex items-end gap-2 pb-0.5"
    >
      {/* 抬头（竖排两行）+ 手牌张数：张数一直在，牌条再短也看得见 */}
      <div className="flex flex-col gap-[5px] pb-1">
        <span className="lobby-serif whitespace-nowrap text-[11px] leading-none tracking-[0.14em] text-[#e9dcc2]">
          <Trans>手牌</Trans>{" "}
          <b className="game-num text-[13px] font-semibold text-[#f7e3ae]">{usage.total}</b>
        </span>
        <span className="whitespace-nowrap text-[7px] leading-none tracking-[0.06em] text-[#a08a66]">
          <Trans>拖卡到桌面空位</Trans>
        </span>
        {showTickets && (
          <span
            className={`whitespace-nowrap text-[8px] leading-none ${ticket.canPay ? "text-[#8fb8a8]" : "text-[#7b7b7b]"}`}
            title={t`游戏券：出片扣 ${perGen} 张，不扣 token（每月 ${ticket.tickets?.limit ?? 0} 张，${resetDay} 号刷新；做任务也能领）`}
          >
            🎟 {ticket.tickets?.left ?? 0}
          </span>
        )}
      </div>

      {/* 紧凑横条：缩略卡 26×40（高 40 < 右侧按钮 44 ⇒ 底带不增高） */}
      <div className="flex items-center gap-1.5">
        {pages > 1 && (
          <button
            type="button"
            aria-label={t`上一页手牌`}
            onClick={() => setPage((p) => (p - 1 + pages) % pages)}
            className="grid h-6 w-4 place-items-center text-[11px] leading-none text-[#d8b26a]/80 active:text-[#f7e3ae]"
          >
            ‹
          </button>
        )}
        <div className="flex items-end gap-1.5">
          {pageCards.map((card) => (
            <button
              key={card.id}
              type="button"
              onPointerDown={(event) => {
                event.preventDefault();
                startDrag(card);
              }}
              aria-label={t`把「${gameCardName(card)}」拖到桌面空位上`}
              title={`${gameCardName(card)} · ${qualityName(card.quality)}`}
              className="relative block h-[2.5rem] w-[1.625rem] flex-none touch-none overflow-hidden rounded-[4px] ring-1 ring-[#d8b26a]/35 active:ring-[#f7e3ae]"
              style={{ backgroundImage: `url(${gameCardArt(card)})`, backgroundSize: "cover", backgroundPosition: "center" }}
            >
              {/* 品质角标：紧凑卡上只留一颗色点（名字/星级都在展开面板里） */}
              <span
                aria-hidden
                className={`absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-current ${qualityClass(card.quality)}`}
              />
            </button>
          ))}
        </div>
        {pages > 1 && (
          <button
            type="button"
            aria-label={t`下一页手牌`}
            onClick={() => setPage((p) => (p + 1) % pages)}
            className="grid h-6 w-4 place-items-center text-[11px] leading-none text-[#d8b26a]/80 active:text-[#f7e3ae]"
          >
            ›
          </button>
        )}
        {cards.length === 0 && (
          <span className="max-w-[9rem] self-center text-[9px] leading-snug text-[#a08a66]">
            <Trans>手上没有角色 / 场景卡了——去商店买一张</Trans>
          </span>
        )}
      </div>

      {/* 展开 / 收起（点开才变高）：面板是浮层，底带高度不变 */}
      {cards.length > 0 && (
        <button
          type="button"
          aria-label={expanded ? t`收起手牌` : t`展开手牌`}
          onClick={() => setExpanded((v) => !v)}
          className={`mb-1 grid h-6 w-5 place-items-center rounded text-[10px] leading-none ${expanded ? "text-[#f7e3ae]" : "text-[#d8b26a]/80"} active:bg-white/10`}
        >
          {expanded ? "▾" : "▴"}
        </button>
      )}

      {expanded && (
        <div className="pointer-events-auto absolute bottom-full left-0 z-10 mb-1 flex max-w-[26rem] flex-wrap items-end gap-2 rounded-lg border border-[#d8b26a]/45 bg-[#0d0b08]/95 p-2 shadow-[0_6px_22px_rgb(0_0_0/0.65)]">
          {cards.map((card) => (
            <div key={card.id} className="w-[3.15rem] flex-none">
              <button
                type="button"
                onPointerDown={(event) => {
                  event.preventDefault();
                  startDrag(card);
                }}
                aria-label={t`把「${gameCardName(card)}」拖到桌面空位上`}
                className="block w-full touch-none text-left"
              >
                <GameCardTile card={card} />
              </button>
              <button
                type="button"
                onClick={() => useGame.getState().sell(card.id)}
                aria-label={t`卖掉「${gameCardName(card)}」，回收 ${CARD_SELL_GOLD} 金`}
                className="mt-1 flex h-[20px] w-full items-center justify-center border-t border-[#d8b26a]/20 text-[8px] leading-none tracking-[0.06em] text-[#d8b26a]/80 active:text-[#f7e3ae]"
              >
                <Trans>卖 +{CARD_SELL_GOLD}</Trans>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
