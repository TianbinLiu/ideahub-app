// 对局顶栏（A 案「克制极简」）+ 黄铜圆表（B 案）。
//
// 2026-11-28（feat/ui-game-hud-a）：主人拍板「A 的骨架 + B 的圆表 + C 的缝线卡位」。这一份是前两样。
// 2026-11-29（feat/ui-topbar-leaderboard，主人第 1 条修正）：**状态栏改到屏幕最上沿那一行**，
//   与右上角那排 44×44 圆键（✕ 结束对局 / ? / ⚙ / 🧩）并排 —— 上一版它落在圆键**下面**一行
//   （--game-hud-top = 安全区 + 52），主人真机上点名"被顶下去了"。
//   现在：行首 = --safe-float-top（真机 41 px 状态栏 → 49，整行不出安全区）、行高 44（= 圆键高，
//   圆表 40 在行里居中）；相机有效带的上沿就是这一行的下沿（GameLayer 量 [data-game-hud].bottom）。
//   ★ 与那排键共用横向空间：HUD 的右内边距 = GameLayer 实测的 `--game-keys-right`
//     （圆键左沿到舞台右沿 + 8 间隙），量不到时 17rem 兜底 —— 两排并排之后金币那一格
//     必须停在圆键左边，否则 800 宽上会叠在一起。
//
// ★ 为什么这一条几乎没有底色：对局下面已经是两层（3D 桌面 + 相机），UI 再糊一块不透明板子
//   就把桌子盖住了。A 案的纪律是"只有字号、留白与 1px 铜线"——所以这里没有面板、没有投影、
//   没有图标底，只有三档：主数字（金币 21px / 回合 16px）、卡名（阶段 11.5px 衬线）、
//   标签（8px、字距 0.26em）。**不设第三档字号**（设计稿 `?v=a&s=table` 的原话）。
// ★★ 2026-11-28（`feat/game-overhead-device-fit`，P2）：设计稿里的小标签原来写 6.5~7px，
//   真机 WebView（安卓 3.5 dpr）把 <8px 的字形抬到 **8px** 渲染 —— 设计稿与屏上读数对不上，
//   而且卡进 1px 的铜线里会糊。现在**最小字号就是 8px**（Eyebrow / 金币下那行利息 / 各面板
//   小标签），设计稿读数按真机更正；构建期 check-game-matchflow 扫一遍 `text-[<8px]` 挡回退。
// ★ 信息分两处，各只承担一件事：
//   · 顶栏（A）：阶段 / 回合 / 计时 + 金币（21px 主数字 + 利息预告那一行小字）；
//   · 圆表（B）：**生命值**一个数 —— conic 弧 + 12 道刻线 + 压印牌面。
//     B 案的口径是"每块铜牌只承担一个数"；A 案顶栏右组原来的「生命 78 + 一条血条」整条撤掉，
//     因为同一个数摆两处，一处是仪表、另一处就只是重复（而且血条与圆表抢同一档亮度）。
//     ★ 规则层本来就有血量（rules.START_HP / settleRound 夹在 0~100），所以按主人给的第二选
//       "（或血量，若现有规则里没有血量…）"直接取血量，不必编"本阶段投入卡数"那种假指标。
// ★ 一个数都不在这里算：回合 / 金币 / 血量 / 利息全部来自 view.hud（view.ts 去问 rules）。
//   利息那条小字读的就是 rules.incomeFor（利息 10 金一档、上限 5，已经是线上规则）——
//   这一轮只做展示，不改结算。
// ★ 位置：`--game-hud-top` = `--safe-float-top`（与 StudioPage 那排圆键同一个变量、同一行）。
//   左边让开左上角的玩家面板（`--game-hud-left`，它展开时也在那一列里）。
//   `pointer-events-none`：HUD 是读数，不许挡桌面上的卡。
// ★ 对手条进中间那一格（GameLayer 传 center）：并排之后 800 宽上这一格只剩几十 px，
//   容器查询（index.css `.game-hud-center`）在窄到读不出一个对手时整格收起 —— 完整名单在
//   左上角「玩家」面板里，同一行左侧，点一下就有。
import { Trans, useLingui } from "@lingui/react/macro";
import { phaseName } from "../labels";
import { MAX_ROUNDS, START_HP } from "../rules";
import type { HudModel, GameView } from "../view";
import PhaseClock from "./PhaseClock";

/**
 * 一格里的小标签（8px + 0.26em 字距）——设计稿 A 案 `.a-stat em` 那一档。
 * ★ 8px 是**下限**（真机 WebView 把 6.5/7 抬到 8；见文件头 P2 那条），别再往小写。
 */
function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <em className="text-[8px] not-italic leading-none tracking-[0.26em] text-[#a08a66]">{children}</em>
  );
}

/**
 * 回合：主数字 + 8 道刻线（不是胶囊）。
 * ★ 8 段 = MAX_ROUNDS；联机局的回合数可能超过 8（服务端回合引擎没有上限），所以 8 道刻线只画
 *   前 8 段：超出的回合把 8 段全点亮、aria 的 max 跟着真实回合数走（与 G2 那版 HUD 同一条规矩）。
 */
function RoundTicks({ round }: { round: number }) {
  const { t } = useLingui();
  const shownRound = Math.min(MAX_ROUNDS, round);
  const maxRound = Math.max(MAX_ROUNDS, round);
  return (
    <span data-game-rounds className="flex flex-col gap-[3px] leading-none">
      <Eyebrow>{t`回合`}</Eyebrow>
      <span className="flex items-center gap-2">
        <b className="game-num text-[16px] font-semibold leading-none text-[#f7ecd8]">
          {round}
          <small className="ml-0.5 text-[8px] font-normal tracking-[0.06em] text-[#a08a66]">/ {maxRound}</small>
        </b>
        <span
          role="progressbar"
          aria-valuemin={1}
          aria-valuemax={maxRound}
          aria-valuenow={round}
          aria-label={t`对局进度`}
          className="flex items-center gap-[3px]"
        >
          {Array.from({ length: MAX_ROUNDS }, (_, i) => {
            const passed = i + 1 < shownRound;
            const current = i + 1 === shownRound;
            return (
              <span
                key={i}
                className={`h-[2px] w-[9px] ${current ? "bg-[#f7e3ae]" : passed ? "bg-[#d8b26a]/50" : "bg-[#d8b26a]/25"}`}
                style={current ? { boxShadow: "0 0 6px rgb(247 227 174 / 0.8)" } : undefined}
              />
            );
          })}
        </span>
      </span>
    </span>
  );
}

/**
 * 对对碰的顶栏（阶段 3B）：**没有金币 / 没有利息 / 没有血量**，换成主人点名的三格 ——
 *   「段 N/6」+「手牌 N」+「废纸篓 N」。
 * ★ 一个数都不在这里算：三格全来自 `view.hud.duel`（duel/duelGame.duelInfoOf）。
 * ★ 商店键根本不在这一屏（ui/PhaseBar 在 duel 下不挂那颗键）——这颗键在这里也不出现。
 * ★ 行高 / 位置 / `data-game-hud` 与经典那一份完全一样：相机有效带靠量它的下沿（见 ui/GameLayer），
 *   换一套内容不影响那条带。
 */
function DuelHud({
  duel,
  center,
}: {
  duel: NonNullable<HudModel["duel"]>;
  center?: React.ReactNode;
}) {
  const { t } = useLingui();
  return (
    <div
      data-game-hud
      data-duel-hud
      className="pointer-events-none absolute inset-x-0 z-10 flex h-[var(--game-hud-row)] items-center gap-2 pl-[var(--game-hud-left)] pr-[var(--game-keys-right,17rem)]"
      style={{ top: "var(--game-hud-top)", textShadow: "0 1px 3px rgb(0 0 0 / 0.8)" }}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {/* 段：主数字 + 6 道刻线（与经典的回合那一格同一套骨架，换成段号） */}
        <span data-duel-segment className="flex flex-col gap-[3px] leading-none">
          <Eyebrow>{t`段`}</Eyebrow>
          <span className="flex items-center gap-2">
            <b className="game-num text-[16px] font-semibold leading-none text-[#f7ecd8]">
              {duel.segment}
              <small className="ml-0.5 text-[8px] font-normal tracking-[0.06em] text-[#a08a66]">/ {duel.segments}</small>
            </b>
            <span
              role="progressbar"
              aria-valuemin={1}
              aria-valuemax={duel.segments}
              aria-valuenow={duel.segment}
              aria-label={t`对局进度`}
              className="flex items-center gap-[3px]"
            >
              {Array.from({ length: duel.segments }, (_, i) => {
                const passed = i + 1 < duel.segment;
                const current = i + 1 === duel.segment;
                return (
                  <span
                    key={i}
                    className={`h-[2px] w-[9px] ${current ? "bg-[#f7e3ae]" : passed ? "bg-[#d8b26a]/50" : "bg-[#d8b26a]/25"}`}
                    style={current ? { boxShadow: "0 0 6px rgb(247 227 174 / 0.8)" } : undefined}
                  />
                );
              })}
            </span>
          </span>
        </span>

        <span className="lobby-serif flex items-center gap-1 pb-[3px] text-[11.5px] leading-none tracking-[0.16em] text-[#f0e2c6]">
          <i aria-hidden className="inline-block h-1 w-1 rounded-full bg-[#f7e3ae]" style={{ boxShadow: "0 0 6px rgb(247 227 174 / 0.85)" }} />
          <Trans>创意对对碰</Trans>
        </span>

        {/* 计时：本地"这一段已进行多久"（不是倒计时，见 ui/PhaseClock 的文件头） */}
        <span data-game-clockbox className="flex flex-col gap-[3px] leading-none">
          <Eyebrow>{t`计时`}</Eyebrow>
          <PhaseClock round={duel.segment} phase="duel" timeOnly />
        </span>

        <div className="game-hud-center flex min-w-0 flex-1 items-center justify-end overflow-hidden pr-1">{center}</div>
      </div>

      {/* 右：手牌 / 废纸篓两格（没有金币那一格） */}
      <div className="flex flex-none items-center gap-3.5 leading-none">
        <span data-duel-hand-stat className="flex flex-col items-end gap-[1px]">
          <Eyebrow>{t`手牌`}</Eyebrow>
          <b className="game-num text-[21px] font-semibold leading-none text-[#f7e3ae]">{duel.hand}</b>
          <span className="text-[8px] leading-none tracking-[0.08em] text-[#a08a66]">
            <Trans>每段抽 5 张</Trans>
          </span>
        </span>
        <span data-duel-trash-stat className="flex flex-col items-end gap-[1px]">
          <Eyebrow>{t`废纸篓`}</Eyebrow>
          <b className="game-num text-[21px] font-semibold leading-none text-[#d79a8c]">{duel.trash}</b>
          <span className="text-[8px] leading-none tracking-[0.08em] text-[#a08a66]">
            <Trans>不回手牌</Trans>
          </span>
        </span>
      </div>
    </div>
  );
}

export default function GameHud({ view, center }: { view: GameView; center?: React.ReactNode }) {
  const { t } = useLingui();
  const hud: HudModel = view.hud;
  // 对对碰：整条顶栏换成「段 / 手牌 / 废纸篓」（没有金币 / 利息 / 血量）——判据是 view 里的那一格
  if (hud.duel) return <DuelHud duel={hud.duel} center={center} />;
  // 血条宽度按 rules.START_HP 归一；血量在规则层已被夹在 0~100（settleRound），这里只防越界
  const hpPct = Math.max(0, Math.min(100, (hud.hp / START_HP) * 100));
  const round = Math.max(1, hud.round);
  const income = hud.income;

  return (
    <div
      data-game-hud
      // ★ 行高 44（--game-hud-row）= 右上角那排圆键的高度：两排同一基线（圆表 40 在行里居中）。
      //   pr 让出实测的圆键宽度（--game-keys-right），金币那一格因此停在「✕ 结束对局」左边。
      className="pointer-events-none absolute inset-x-0 z-10 flex h-[var(--game-hud-row)] items-center gap-2 pl-[var(--game-hud-left)] pr-[var(--game-keys-right,17rem)]"
      style={{ top: "var(--game-hud-top)", textShadow: "0 1px 3px rgb(0 0 0 / 0.8)" }}
    >
      {/* ── 左：圆表（B） + 阶段 / 回合 / 计时（A） + 对手条（中间那一格） ── */}
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <div
          data-game-dial
          role="img"
          aria-label={t`生命值 ${hud.hp}`}
          className="game-dial"
          style={{ ["--p" as string]: `${hpPct}%` }}
        >
          <span aria-hidden className="game-dial-ring" />
          <span aria-hidden className="game-dial-ticks" />
          <span className="game-dial-face">
            <b>{hud.hp}</b>
            <em>{t`生命`}</em>
          </span>
        </div>

        <div className="flex flex-none items-center gap-3.5">
          {/* 阶段：衬线 + 一颗亮着的小点 + 一条 1px 铜线（A 案 `.a-phase`） */}
          <span
            className="lobby-serif flex items-center gap-1 pb-[3px] text-[11.5px] leading-none tracking-[0.16em] text-[#f0e2c6]"
            style={{ borderBottom: "1px solid rgb(216 178 106 / 0.36)" }}
          >
            <i
              aria-hidden
              className="inline-block h-1 w-1 rounded-full bg-[#f7e3ae]"
              style={{ boxShadow: "0 0 6px rgb(247 227 174 / 0.85)" }}
            />
            {phaseName(view.phase)}
          </span>

          <RoundTicks round={round} />

          {/* 计时：本地"这一段已进行多久"（不是倒计时，见 ui/PhaseClock 的文件头） */}
          <span data-game-clockbox className="flex flex-col gap-[3px] leading-none">
            <Eyebrow>{t`计时`}</Eyebrow>
            <PhaseClock round={hud.round} phase={view.phase} timeOnly />
          </span>
        </div>

        {/* 中：对手条（GameLayer 传进来；窄到读不出一个对手时由 container query 整格收起） */}
        <div className="game-hud-center flex min-w-0 flex-1 items-center justify-end overflow-hidden pr-1">
          {center}
        </div>
      </div>

      {/* ── 右：金币（21px 主数字）+ 利息预告（下一行小字） ──
          ★ 行距 1px：三行 = 8 + 21 + 8 + 2 = 39 ≤ 44 ⇒ 在行里垂直居中，不把行撑高。 */}
      <div data-game-gold className="flex flex-none flex-col items-end gap-[1px] leading-none">
        <Eyebrow>{t`金币`}</Eyebrow>
        <b className="game-num text-[21px] font-semibold leading-none text-[#f7e3ae]">{hud.gold}</b>
        <span className="text-[8px] leading-none tracking-[0.08em] text-[#a08a66]">
          {t`利息 +${income.interest} · 下回合 +${income.total}`}
        </span>
      </div>
    </div>
  );
}
