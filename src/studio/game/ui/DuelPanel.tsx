// 对对碰的创作面板（2026-11-29，阶段 3B）：这一段摆成什么样 + 一句想法 → 出片。
//
// ★ 与经典 `ui/CreatePanel` 的分工：结构一样（桌面虚框 + 提示词 + 出片 / 占位片），但这一份
//   **不提商店 / 不提卖卡 / 不提"买一张"** —— 对对碰里手上只有每段抽来的 5 张牌，没有金币。
// ★ 「虚框」= 3D 桌面那 5 个卡位（4 角色 + 1 场景，与经典同一套 TableSlots）+ 每张角色身上的
//   3 个道具位。拖卡走的是同一批动作（store.placeCard / equipOn → duel/duelGame），换下来的卡
//   由规则层记进废纸篓（见 DuelHandRail 的废纸篓那一格）。
// ★ 生成**没有风格选择**：对对碰整局 styleCardId 恒 null（不抽风格卡、不选风格），出片链路
//   （GenSheet → flowStore.genNode）与经典**同一份**，这里只是不摆那一屏。
// ★ 提示词住 store.createPrompt（GenSheet 读同一份），上限问 rules.promptLimitOf。
import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { VIDEO_SECONDS, promptLimitOf } from "../rules";
import { gameCardName } from "../labels";
import { useGame } from "../store";
import { roundViewOf, type GameView } from "../view";
import GameBtn from "./GameBtn";
import GameCardTile from "./GameCardTile";
import GenSheet from "./GenSheet";

export default function DuelPanel({ view }: { view: GameView }) {
  const { t } = useLingui();
  const meId = useGame((s) => s.meId);
  const state = useGame((s) => s.state);
  const prompt = useGame((s) => s.createPrompt);
  const [genOpen, setGenOpen] = useState(false);
  const roundView = state ? roundViewOf(state, meId) : null;
  const duel = view.hud.duel;

  const limit = promptLimitOf(view.player);
  const length = Array.from(prompt.trim()).length;
  const tableRoles = view.table.roles.filter((card): card is NonNullable<typeof card> => Boolean(card));
  const itemCount = tableRoles.reduce((sum, card) => sum + (view.equippedOnRole[card.id]?.length ?? 0), 0);
  const mine = roundView?.mine ?? null;

  /** 占位片：不花 token 的那一条（展映要全员有片，没钱 / 不想花时也得走得下去） */
  const submitPlaceholder = () => useGame.getState().saveEntry();

  return (
    <div
      data-guide="game-create"
      data-duel-panel
      className="pointer-events-auto w-full max-w-[46rem] rounded-xl bg-panel/90 p-1.5 ring-1 ring-white/10 backdrop-blur"
    >
      {genOpen && <GenSheet view={view} onClose={() => setGenOpen(false)} />}

      {!genOpen && (
        <div className="flex items-start gap-2">
          {/* 桌面虚框：4 个角色位 + 1 个场景位（道具位是每张角色身上的 3 格，见每人下面那行） */}
          <div className="flex flex-none items-start gap-1" data-duel-table>
            {view.table.roles.map((card, index) => (
              <div key={`role-${index}`} className="w-[clamp(2.2rem,4.6vw,3.2rem)]">
                {card ? (
                  <div title={t`角色位 ${index + 1}：${gameCardName(card)}`}>
                    <GameCardTile card={card} />
                    <div className="mt-0.5 text-center text-[8px] leading-tight text-cyan-200">
                      <Trans>
                        道具 {view.equippedOnRole[card.id]?.length ?? 0}/{view.itemLimit}
                      </Trans>
                    </div>
                  </div>
                ) : (
                  <div className="game-stitch flex aspect-[2/3] w-full items-center justify-center text-[8px] text-[#a08a66]">
                    <span aria-hidden className="game-stitch-x tl" />
                    <span aria-hidden className="game-stitch-x tr" />
                    <span aria-hidden className="game-stitch-x bl" />
                    <span aria-hidden className="game-stitch-x br" />
                    <Trans>角色位</Trans>
                  </div>
                )}
              </div>
            ))}
            <div className="w-[clamp(1.8rem,3.8vw,2.7rem)]">
              {view.table.scene ? (
                <div title={t`场景位：${gameCardName(view.table.scene)}`}>
                  <GameCardTile card={view.table.scene} />
                </div>
              ) : (
                <div className="game-stitch flex aspect-[2/3] w-full items-center justify-center text-center text-[8px] leading-tight text-[#a08a66]">
                  <span aria-hidden className="game-stitch-x tl" />
                  <span aria-hidden className="game-stitch-x tr" />
                  <span className="game-stitch-x bl" aria-hidden />
                  <span aria-hidden className="game-stitch-x br" />
                  <Trans>场景位</Trans>
                </div>
              )}
            </div>
          </div>

          {/* 想法 + 两个出口 */}
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <input
              value={prompt}
              onChange={(event) => useGame.getState().setCreatePrompt(event.target.value)}
              maxLength={limit}
              placeholder={t`一句话：这一段拍什么？（例如：雨夜里一个女孩回头）`}
              aria-label={t`这一段的提示词`}
              className="w-full rounded-lg bg-ink/60 px-2 py-1 text-[11px] text-slate-100 ring-1 ring-white/10 placeholder:text-slate-500 focus:outline-none focus:ring-brand/50"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`text-[10px] ${length > limit ? "text-danger-200" : "text-slate-500"}`}>
                <Trans>
                  想法 {length}/{limit} 字
                </Trans>
              </span>
              <span className="text-[10px] text-slate-500">
                <Trans>
                  · {tableRoles.length} 角色 / {view.table.scene ? 1 : 0} 场景 / {itemCount} 道具
                </Trans>
              </span>
              <GameBtn onClick={() => setGenOpen(true)} tone="primary" className="ml-auto">
                <Trans>🎬 生成这一段</Trans>
              </GameBtn>
              <GameBtn onClick={submitPlaceholder} title={t`不花 token：用占位片交这一段`}>
                <Trans>用占位片交片</Trans>
              </GameBtn>
            </div>
            <div className="text-[9px] leading-snug text-slate-500">
              {mine ? (
                mine.entry.videoUrl ? (
                  <Trans>
                    这一段已经交过了（真出片的那一条，{Math.round(mine.entry.seconds)} 秒）——改了想法 / 重摆卡之后可以再交一次。
                  </Trans>
                ) : (
                  <Trans>这一段已经交过一条占位片（{VIDEO_SECONDS} 秒）——想要真片子就点「🎬 生成这一段」。</Trans>
                )
              ) : (
                <Trans>
                  第 {duel?.segment ?? 1}/{duel?.segments ?? 6} 段：把 5 张手牌拖进虚框（角色位 / 场景位），道具拖到人身上，写一句想法就能出片。
                </Trans>
              )}
            </div>
            {duel && (
              <div className="text-[9px] leading-snug text-[#a08a66]">
                <Trans>
                  卡组「{duel.deckName}」· 手牌 {duel.hand} · 废纸篓 {duel.trash}
                </Trans>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 道具位：挂在谁身上（右侧道具栏在对对碰里不挂，道具都在手牌条里） */}
      {!genOpen && (
        <div className="mt-1 flex flex-wrap items-center gap-1 text-[9px] leading-tight text-slate-400">
          {tableRoles.length === 0 ? (
            <span>
              <Trans>桌面上还没有角色卡——从下面的手牌条把人物卡拖进角色位。</Trans>
            </span>
          ) : (
            tableRoles.map((card) => {
              const items = view.equippedOnRole[card.id] ?? [];
              return (
                <span key={card.id} className="rounded bg-white/[0.06] px-1 py-0.5">
                  {gameCardName(card)}
                  {items.length > 0 ? `：${items.map((item) => gameCardName(item)).join("、")}` : t`：（道具位空着）`}
                </span>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
