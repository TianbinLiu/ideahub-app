// 对局界面的那一层（G2 第二块起的覆盖层；G3 把回合循环的五屏接上；G4 第 3 步接摆卡与出片）。
//
// ★ 挂在工坊舞台（StudioPage 中间那一层）里，只在横屏且对局已开局时挂载（见 StudioPage 的 isLand &&）。
//   `pointer-events-none` 包一层、只有面板自己 `pointer-events-auto` —— 中间那块桌面照样能拖能转，
//   对局 UI 是"盖在桌上的仪表盘"，不是另一页。
// ★ 失败原因**只有这一处**说：rejection 是 store 从 rules 原样留下来的 RuleFailure，话由
//   reasons.ruleFailureText 统一翻（施工单"走 rules 的失败原因，别自己编话"）。
// ★ 阶段与挂哪个面板是一一对应的（§2.0）：商店 = 商店 + 背包 + 右侧道具栏（G4 §3）；
//   创作 = CreatePanel（出片小窗也长在里面）；展映 = ScreeningPanel；投票 = VotingPanel；
//   事件 = EventPanel；结算 / 结束 = RoundResultPanel。每一屏下面都有 PhaseBar 那颗"进下一阶段"的键。
// ★ 道具栏（右侧）与背包条（下方）**一直在**（只要对局开着）：商店阶段买完卡就地摆/装备，
//   创作阶段出片前也可以改 —— 摆卡与装备这两件事两阶段都允许（rules.PLACE_PHASES）。
// ★ 商店栏在**屏幕上方**（G4 §2 第 2 条）：商店一开相机就移到铸卡师正前方（gameCam.npcFront），
//   桌面上那 5 个卡位全在镜头背后，商店栏占顶部那一条，两边不叠；商店开着时 HUD 与对手条让位
//   （理由见第 2 步的 ★）。
// ★★ 2026-11-28（相机与流程机这一轮）：挂哪一屏 / 相机在哪**只看 store.match.stage**（matchFlow.ts），
//   这一层不再自己拼 `phase === "shop" && shopOpen`。相机三段（俯视 / NPC 正前 / 自由环视）在
//   scene/gameCam.ts，这一层只把阶段喂过去。
// ★ 这里没有任何 import 自 rules 的规则函数：一个数都从 view 来（view.ts 去问 rules），
//   一个动作都递回 store（store 去问 rules / phases）。3D 场景只按 drag / hover 高亮（scene/ 只读）。
import { useEffect, useRef, useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { isRoomGone } from "../connection";
import { ruleFailureText } from "../reasons";
import { roundsNoteText } from "../roundsReasons";
import { useRounds } from "../roundsStore";
import { useGame, type GameNotice } from "../store";
import { gameViewOf } from "../view";
// ★ 2026-11-28（相机与流程机这一轮）：对局相机不再借工坊的 orbit（studioStore.enterShopCam），
//   改成 scene/gameCam 的三机位；这一层只做一件事 —— 把**流程阶段**喂给它。
//   阶段本身来自 store.match（matchFlow.ts），这里不判 phase + shopOpen 的组合。
import { resetGameCam, setGameCamSafeBand, setGameCamStage, TABLE_TOP_CAM } from "../../scene/gameCam";
// 3D 命中探针（2026-11-28）：点商店栏外面时，要分得清"空白桌面 = 收起"与"NPC/卡 = 那个东西自己的动作"
import { hitInteractiveAt } from "../../scene/interactivePick";
import BagBar from "./BagBar";
import ConnectionBanner from "./ConnectionBanner";
import CreatePanel from "./CreatePanel";
import DuelHandRail from "./DuelHandRail";
import DuelPanel from "./DuelPanel";
import DuelWinnerCard from "./DuelWinnerCard";
import EventPanel from "./EventPanel";
import GameDragLayer from "./GameDragLayer";
import GenPreview from "./GenPreview";
import GameHud from "./GameHud";
import ItemRail from "./ItemRail";
import LeaderboardWindow from "./LeaderboardWindow";
import OnlineEventPanel from "./OnlineEventPanel";
import OnlineScreeningPanel from "./OnlineScreeningPanel";
import OnlineVotingPanel from "./OnlineVotingPanel";
import OpponentStrip from "./OpponentStrip";
import PhaseBar from "./PhaseBar";
import PlayerPanel from "./PlayerPanel";
import RoundResultPanel from "./RoundResultPanel";
import ScreeningPanel from "./ScreeningPanel";
import ScoringVoteStage from "./ScoringVoteStage";
import ShopPanel from "./ShopPanel";
import StickerBubbles from "./StickerBubbles";
import StickerPanel from "./StickerPanel";
import StylePick from "./StylePick";
import { useOnlineRounds } from "./useOnlineRounds";
import { useGameTutorial } from "./useGameTutorial";
import VotingPanel from "./VotingPanel";

export default function GameLayer() {
  const state = useGame((s) => s.state);
  const meId = useGame((s) => s.meId);
  const rejection = useGame((s) => s.rejection);
  const notice = useGame((s) => s.notice);
  const previewOpen = useGame((s) => s.previewOpen);
  const online = useGame((s) => s.online);
  const onlineLocalEvents = useGame((s) => s.onlineLocalEvents);
  const roundsNote = useRounds((s) => s.note);
  const { t } = useLingui();
  // 联机回合的轮询与对账（**唯一一处**定时器；单机局里这个 hook 什么都不做）
  useOnlineRounds();

  /**
   * 「跟着做一局」（2026-11-24，docs/game-lobby-ui-benchmark.md §2.1 #19）：进到哪个阶段，
   * 讲那个阶段的那几步（买卡 / 摆卡 → 写提示词交片 → 展映点赞 → 投票 → 看结算）。
   * ★ 为什么按阶段、不一次弹完整份：阶段面板挂在 `state.phase === …` 后面，一次弹完的话
   *   后四步的高亮圈没有目标（见 ui/gameTutorial 的文件头）。
   * ★ 传的是"我还没被淘汰"而不是恒 true：出局之后剩下的回合是 rules.playOutAiOnly 后台跑完的，
   *   给一个只能看的人弹"把卡摆上桌"是教一件他做不了的事。
   * ★ 排在早退之前：`state` 这一拍可能还是 null（hook 不许写在早退后面，check-hook-order）。
   */
  useGameTutorial("ingame", state?.phase ?? null, !(state?.players.find((player) => player.id === meId)?.eliminated ?? false));

  /**
   * 「👥 玩家」面板开着没有（2026-11-24 对局内 P0-1）。
   * ★ 状态放在这一层而不是 ui/PlayerPanel 里：对手条与面板是同一份名单的两种形态，
   *   面板一开就把对手条收起来 —— 800×363 上它俩本来就会抢同一条横向空间
   *   （对手条居中在 safe-top+6.1rem，面板在左上角）。面板收起时对手条原样回来。
   * ★ 这一局结束（state 变 null）就把它收掉：下一局开局不该停在一块已经不该开着的板上。
   */
  const [rosterOpen, setRosterOpen] = useState(false);

  // 轻提示 2.8 秒后自己消失（与 StudioPage 的 Toast 同一种做法：状态留在 store，显示由本地计时器管）
  // ★ 利息那条多停一会儿（6 秒）：它是"每阶段回桌面"唯一的一次金币变化提示，主人点名要看得见。
  const [shownNotice, setShownNotice] = useState<GameNotice | null>(null);
  useEffect(() => {
    if (!notice) return;
    setShownNotice(notice);
    const timer = setTimeout(() => setShownNotice(null), notice.kind === "interest" ? 6000 : 2800);
    return () => clearTimeout(timer);
  }, [notice]);

  // 这一局结束（结束对局 / 联机判结束）→ 把玩家面板收掉（见 rosterOpen 的 ★）
  useEffect(() => {
    if (!state) setRosterOpen(false);
  }, [state]);

  /**
   * 流程阶段（matchFlow.ts 的唯一真相）：挂哪一屏、相机在哪、商店开没开全看它。
   * ★ 算在早退之前：下面有 `if (!state) return null` 之类的早退，hook 不能排在它们后面。
   * ★ 别再写成 `state.phase === "shop" && shopOpen` —— 那一对组合正是这一轮收进状态机的东西。
   */
  const stage = useGame((s) => s.match.stage);
  /** 商店栏开着没有（= 流程机的 shop 格） */
  const shopVisible = stage === "shop";
  /** 这一层的根（只有面板自己带 pointer-events-auto）。点外面收起商店时靠它判"点在不在对局 UI 上" */
  const rootRef = useRef<HTMLDivElement>(null);
  /**
   * 相机跟阶段走（2026-11-28，主人点名的三机位）。
   * ★ 与商店 effect 分开：相机是**阶段**的函数，不是"商店栏挂没挂"的函数 —— 阶段进 shop 就移到
   *   NPC 正前方，离开（点商店键 / 点外面 / 换阶段 / 组件卸载）立即复位到俯视桌面并禁用滑屏。
   * ★ 同一阶段重复调是幂等的（gameCam.setGameCamStage 自己不重起过渡），所以连点商店键不抖。
   * ★ 卸载（转竖屏 / 结束对局 / 离开工坊）必须 reset：相机是模块单例，留着会带进下一局。
   */
  useEffect(() => {
    setGameCamStage(stage);
  }, [stage]);
  useEffect(() => () => resetGameCam(), []);

  /**
   * HUD 有效带实测（2026-11-28，`feat/game-overhead-table`；`feat/game-overhead-device-fit` 加固；
   * 2026-11-29 `feat/ui-topbar-leaderboard`：状态栏与右上角那排键并成一行，带的上沿跟着上移）。
   * 俯视机位要把"桌面 + 5 个卡位"摆进顶栏下沿与底带上沿之间，那两条线是 **DOM 的位置**
   * （不同机型安全区不同：真机 40 px 状态栏把整行推下 41 px），相机侧不许自己猜一个数。
   * 这里把「可视区 − 上 HUD − 下底带」量成两条内缩量（相对**画布**，不是视口——
   * 画布在窗口里还有 p-1.5 的边距）交给 `setGameCamSafeBand`，相机再按它解 80° 俯视位姿。
   * ★ 上沿量的是 `[data-game-hud]` 的**下沿**：HUD 现在与右上角那排圆键同一行（行高 44），
   *   它的 bottom 就是这一行的下沿 —— HUD 再改高矮/位置都不用动这里，也不用动相机。
   *
   * ★ 同时把右上角那排圆键的宽度量成 `--game-keys-right`（HUD 的右内边距）：
   *   两排并排之后，金币那一格必须停在「✕ 结束对局」左边，否则 800 宽上直接叠字。
   *   键的宽度不是常数（中文 / 英文文案、演示模式那枚「○ 演示模式」、HelpButton 的宽度）。
   *
   * ★ 商店阶段 HUD 与底带整条不挂（那一格是 NPC 正前，不用这条带）→ 退回兜底值；
   *   离开商店回到桌面时阶段又变，这个 effect 会再跑一遍，量到的就是真实位置。
   * ★★ 第一次模拟器验收踩到的坑（852×348 实测）：底带入场有一个向上的位移动画，**第一帧量到的
   *   带比落定位置高 45 px**（bottom 61 → 106），相机于是白拉远一档、桌面只占有效带的 63%。
   *   所以这里不是"量一次就完"：1.8 秒内每 120 ms 重量一遍，**顶栏取最大、底带取最小**
   *   （入场之后这两条只会往回收），落定值才是真值。
   * ★ 设备无关的那几路都接上：画布 / HUD / 底带的 ResizeObserver（手牌增减、字体换行、转屏）、
   *   window resize、visualViewport resize（状态栏收起 / 弹出、地址栏）、orientationchange。
   *   量不到的阶段（HUD 没挂）用 TABLE_TOP_CAM 的兜底值，挂上后任何一路触发都会覆盖。
   */
  useEffect(() => {
    let bestTop = 0;
    let bestBottom = Number.POSITIVE_INFINITY;
    /** 入场窗口（0~1.8 s）内取"顶栏最低 / 底带最低"，之后按**当前真实值**跟（手牌增减会改底带高度） */
    let settling = true;
    const measure = () => {
      // 舞台里那块画布：从这一层的父节点找，别拿 document 里第一块（工作流画布也在页面上）
      const cv = rootRef.current?.parentElement?.querySelector("canvas") ?? document.querySelector("canvas");
      if (!cv) return;
      const cr = cv.getBoundingClientRect();
      const hud = document.querySelector("[data-game-hud]");
      const band = document.querySelector("[data-game-band]");
      /**
       * 右上角那排圆键的右内缩（HUD 的 `--game-keys-right`）：键左沿到画布右沿 + 8 间隙。
       * ★ 只在这一层写（HUD 从根节点继承）；键没挂（大厅 / 竖屏 / 选风格）时不清空 ——
       *   留下一次量到的值，比在布局里塞一个估出来的数稳。
       */
      const keys = document.querySelector("[data-game-topkeys]");
      if (keys && rootRef.current) {
        const kr = keys.getBoundingClientRect();
        if (kr.width > 0) {
          rootRef.current.style.setProperty("--game-keys-right", `${Math.max(0, cr.right - kr.left + 8)}px`);
        }
      }
      const topM = hud ? hud.getBoundingClientRect().bottom - cr.top : null;
      const bottomM = band ? cr.bottom - band.getBoundingClientRect().top : null;
      if (settling) {
        if (topM != null && topM > bestTop) bestTop = topM;
        if (bottomM != null && bottomM < bestBottom) bestBottom = bottomM;
      } else {
        bestTop = topM ?? bestTop;
        bestBottom = bottomM ?? bestBottom;
      }
      // 没挂（商店阶段整条收起）就用兜底值：那一格是 NPC 正前，本来就不看这条带
      const top = bestTop || TABLE_TOP_CAM.safeTop;
      const bottom = bestBottom === Number.POSITIVE_INFINITY ? TABLE_TOP_CAM.safeBottom : bestBottom;
      setGameCamSafeBand(top, bottom);
    };
    measure();
    const raf = requestAnimationFrame(measure);
    const timer = setInterval(measure, 120);
    /** 入场动画（底带上滑）走完 → 之后就是真实布局，手牌变多/变少要跟着改有效带 */
    const stop = setTimeout(() => {
      settling = false;
      clearInterval(timer);
      measure();
    }, 1800);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    // 键那一排也要观察：文案变宽 / 演示模式徽记出现时不重跑这个 effect（阶段没变），靠它重写变量
    for (const sel of ["[data-game-hud]", "[data-game-band]", "[data-game-topkeys]", "canvas"]) {
      const el = document.querySelector(sel);
      if (el) ro?.observe(el);
    }
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    vv?.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(timer);
      clearTimeout(stop);
      ro?.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
      vv?.removeEventListener("resize", measure);
    };
  }, [stage]);
  /**
   * 点商店栏外面收起（G4 施工单 §2 第 1/4 条；相机那一半已挪到上面的阶段 effect）。
   * ★ 收起的两条路都通：再点商店键（BagBar 那颗 toggle）与**点商店栏外面** ——
   *   后者是这里那对 window 监听，判据四条：位移小于 8px（拖动不算点）、
   *   落点不在这一层的 DOM 里（商店栏 / 背包条 / 状态栏 / 阶段条都算"里面"）、
   *   也不压在 3D 的 NPC / 卡上（那一下是它们自己的动作，见下面那条 ★）。
   *   ★ 拖动中（drag 非空）不算"点外面"：从背包条往桌面拖卡的那一下会穿过这一层，松手不该把商店收掉。
   *   捕获阶段监听：R3F 的 pointer 事件挂在 canvas 上，冒泡阶段可能已经被它处理过一轮。
   */
  useEffect(() => {
    if (!shopVisible) return;
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent) => {
      const start = down;
      down = null;
      if (!start) return;
      if (useGame.getState().drag) return; // 正在拖卡：这一下是拖拽，不是点
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) return; // 拖 = 手势，不是点
      const el = e.target as Node | null;
      if (el && rootRef.current?.contains(el)) return; // 点在商店栏/背包条上
      /**
       * ★ 2026-11-28（模拟器验收抓到的）：点在 **3D 的 NPC / 卡**上不算"栏外"。
       *   这一层看到的目标永远是 `<canvas>`，分不清"空白桌面"与"她" —— 不区分的话，
       *   点 NPC = 那一拍先把商店关掉，于是 `TripoNpc.onClick` 里的 gameCamClickNpc 变成空操作
       *   （freeLookEnabled 已随阶段变回 false）。主人点名的"点 NPC 拉近到 0.8 m"就整个不成立。
       *   判据走 scene/interactivePick（TableCatcher 注册的同一条射线）；3D 没起来时回 false = 旧行为。
       */
      if (hitInteractiveAt(e.clientX, e.clientY)) return;
      useGame.getState().toggleShop(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
    };
  }, [shopVisible]);

  if (!state) return null;
  const view = gameViewOf(state, meId);
  if (!view) return null;
  /**
   * 这一局是不是**创意对对碰**（阶段 3B）：判据只在 duel/duelGame.isDuel 一处（view 里也带了一份）。
   * ★ 对局下要换的三处：底带手牌条（DuelHandRail）、创作面板（DuelPanel）、右侧道具栏（不挂）。
   *   商店 / 事件 / 风格那几屏流程机根本进不去（matchFlow 的 duel 那张表），所以这里不用再判它们。
   */
  const duelMode = view.mode === "duel";
  // 还没选风格：**全屏浮层**（3D 不卸载，只由 StudioPage 停帧）；选完回桌面 —— 第 1 轮不开商店。
  // ★ 判据是流程机的 stylePick（含 rules.phase "ready"：我选完、AI 没选完时仍是这一屏）。
  if (stage === "stylePick") return <StylePick view={view} />;

  /**
   * 投票 / 点赞**全屏页**（2026-11-28 主人规格，单机那一套计分链）。
   * ★ 判据只看流程机的 voting 格 + 规则阶段 screening / voting：联机局仍走自己的
   *   OnlineScreeningPanel / OnlineVotingPanel（服务端推阶段、服务端记赞票），这里不抢。
   * ★ 早退在 hooks 之后、在后面所有面板之前：全屏页要盖住 HUD / 底带 / 桌面（它自己 z-40）。
   * ★ 整局 6 段 × 10 秒这条规格在页面里念；此刻不挂底带，避免“阶段条与页面主键各说各的下一步”。
   */
  const scoringStage = !online && stage === "voting" && (state.phase === "screening" || state.phase === "voting");
  if (scoringStage) return <ScoringVoteStage />;

  /**
   * 底栏那条 note 还摆不摆。
   * ★ 2026-11-24（对局内 P0-2）：**房间没了 / 被踢 / 回合服务被关**这种结局已经交给顶部红条
   *   （它带一颗「回大厅」），底栏再念同一句就是同一条信息说两遍 —— 而且底栏那句是"小字"，
   *   红条那句是"要你动手"。判据只有 `connection.isRoomGone` 一处。
   */
  const showRoundNote = roundsNote !== null && !isRoomGone(roundsNote);

  // 商店栏那一屏（流程机的 shop 格）：顶部商店栏 + 相机在 NPC 正前方 + 允许小幅环视/拉近
  const inShop = stage === "shop";
  /**
   * 事件屏（G4 施工单 §5）：这一屏是一次决策，不是"桌上再加一块面板"。
   * ★★ 2026-11-28（事件回合）：判据从 `state.phase === "event"` 改成**流程机的 event 格**——
   *   事件独占一个回合（第 1/2 回合），这一整格不出片、不计段分、不弹排行榜；事件回合收尾
   *   （rules.phase = round-end）流程机落的是 `table`（回桌面），所以下面 `inResult` 不会挂结算屏。
   * ★ 为什么 HUD / 对手条 / 道具栏 / 背包条要在这一个阶段让位：真机横屏只有 363 CSS px 高，
   *   背包条 67 + 阶段条 22 一占，再给"图标 + 标题 + 一行收益 + 花费 + 确认键"的三张卡只剩 ~115px ——
   *   图标和收益都被挤没了，而那三样正是施工单点名的。让位之后三张卡有 ~140px 起（卡高 clamp）。
   * ★ 事件阶段这一屏里能点的只有卡与确认/跳过：卖卡、买卡、摆卡、拖道具在 rules 里全是 wrong-phase，
   *   商店键在 PhaseBar 里整颗收起（不是灰着），所以让位不拿走任何还能用的操作。
   * ★ 血量 / 金币 / 回合不跟着没：它们由事件面板自己念（数还是从同一份 view 来，见 EventPanel）。
   * ★ 阶段条**留着**：它在这一阶段写的是「事件回合：三选一，全员选完回桌面」。
   */
  const inEvent = stage === "event";
  /**
   * 结算 / 对局结束那一屏（G4 收尾）：结算面板是**满宽**的（`w-full max-w-[48rem]`，真机 776px），
   * 它一立起来就把右侧道具栏吃掉一半——真机 800×363 上表现为"🧹 拆除"那颗键被面板上沿切掉，
   * 看着像坏了。而那一栏在这一阶段**没有一个能用的动作**（装备/卸下只在商店与创作两个阶段，
   * rules.PLACE_PHASES），所以干脆收起来，下一个阶段原样回来。
   * ★ 只收道具栏：背包条与阶段条在结算面板**下面**，没有被压住（施工单：结算屏只修遮挡/溢出）。
   * ★ 2026-11-28（事件回合）：事件回合收尾也走 round-end，但流程机落的是 table（回桌面）——
   *   所以这里按**流程机**判，事件回合结束后不会凭空冒出一块"这一回合还没有结算"的面板。
   */
  const inResult = stage === "leaderboard" && (state.phase === "round-end" || state.phase === "over");

  /** 动作成功的那一句（种类在 store，话在这里；两条都带数字时数字来自 store 记的 rules 值） */
  const noticeText = (n: GameNotice): string => {
    switch (n.kind) {
      case "bought":
        return t`买好了`;
      case "sold":
        return t`卖掉了，+${n.gold ?? 0} 金`;
      case "placed":
        return t`摆到桌面上了`;
      case "returned":
        return t`收回背包了`;
      case "equipped":
        return t`装备好了`;
      case "unequipped":
        return t`卸下了，道具回到背包`;
      case "refreshed":
        return t`商店刷新了`;
      case "locked":
        return t`商店已锁定：下一回合不会自动刷新（手动刷新照样可以）`;
      case "unlocked":
        return t`商店解锁了`;
      case "entry-saved":
        return t`这一期交片了（占位片）——可以开始展映`;
      case "generated":
        return t`这一期交片了——真出片的那一条`;
      case "event-picked":
        return t`事件选好了——全员选完按「回桌面」，这一回合不出片、不计段分`;
      case "liked":
        return t`点了个赞`;
      case "voted":
        return t`票投出去了`;
      case "abstained":
        return t`这一期弃权了`;
      case "interest": {
        const detail = n.interest;
        return detail
          ? t`本阶段利息 +${detail.amount} 金 · 金币 ${detail.goldBefore} → ${detail.goldAfter}（本期收入 +${detail.total}）`
          : t`本阶段利息已发放`;
      }
      case "online-submitted":
        return t`已交片，等其他人`;
      case "discarded":
        return t`换下来的卡进了废纸篓（不回手牌）`;
    }
  };

  return (
    <div ref={rootRef} className="pointer-events-none absolute inset-0 z-30">
      {/* 纯预览的工作流面板（施工单 §2 第三条）：整屏盖住，只让看不让改 */}
      {previewOpen && <GenPreview />}

      {/* 实时排行榜小窗（2026-11-28 主人规格）：结算完立起来，关闭回桌面进下一阶段。
          ★ 挂在最前面（z-50）：它盖住结算屏 / 事件屏，关掉之后下面那一屏原样露出来。 */}
      <LeaderboardWindow />

      {/* 对对碰胜者卡（2026-12-01 验收缺陷 3）：6 段打完后屏幕中央摆"谁赢了 + 多少分"，
          与实时排行榜同一本账（见 ui/DuelWinnerCard 文件头）。经典局的结束屏仍是
          RoundResultPanel（下面 `inResult` 那一支，`!duelMode` 原样不变）。 */}
      {duelMode && state.phase === "over" && <DuelWinnerCard />}

      {/* ── 连接横幅（2026-11-24 对局内 P0-2）：正常时不摆；断了黄条、恢复绿条 2 秒、房间没了红条 + 回大厅 ──
          ★ 挂在最上面（安全区下沿那一条）：底栏原来那行「实时连接中」已经撤了（正常时不该占地方）。
          ★ 它自己判 stream / note 三态，这一层不替它判（判据在 studio/game/connection.ts）。 */}
      <ConnectionBanner />

      {/* ── 👥 玩家面板（2026-11-24 对局内 P0-1）：左上角那一列，可开可收 ──
          ★ 名字 / 血量 / 房主 / 交片 / 点赞 / 投票 / 出局全在 ui/PlayerPanel + studio/game/roster.ts。
          ★ 商店开着 / 事件屏时**整块收起来**（与 HUD、对手条同一条让位规矩）：商店栏是满宽的一条
            （真机 y 14~93），它会把左上角那颗开关键整个盖住 —— 摆一颗被盖住的键比不摆更糟。 */}
      {!shopVisible && !inEvent && <PlayerPanel open={rosterOpen} onToggle={() => setRosterOpen((v) => !v)} />}

      {/* ★ 商店开着时 HUD 与对手条让位（理由见文件头那段 ★）；事件阶段也一起让位（见 inEvent）
          ★ 玩家面板开着时对手条让位（同一份名单，见 rosterOpen 的 ★）
          ★ 2026-11-28（feat/ui-game-hud-a）：HUD 换成 A 案的顶栏 + B 案的黄铜圆表（生命那一个数），
            金币 / 利息预告跟着进了顶栏；玩家面板与对手条让开它的位置（各自组件里改）。
          ★ 2026-11-29（feat/ui-topbar-leaderboard）：HUD 与 StudioPage 右上角那排圆键**同一行**
            （行首 --safe-float-top、行高 44）；相机有效带的上沿就是它的下沿（见上面量带的 effect）。 */}
      {!shopVisible && !inEvent && (
        // ★ 对阵条只画血 / 出局：对对碰没有 HP，摆出来就是一行假的 ❤ —— duel 下整格不挂
        <GameHud view={view} center={!rosterOpen && !duelMode ? <OpponentStrip /> : null} />
      )}
      {/* ── 商店栏：**屏幕上方**那一条（施工单 §2 第 2 条）──
          ★ 2026-11-28：从"居中的圆角面板"改成 A 案的满宽横带（顶部 94% 黑 → 全透明的渐变 +
            一条铜架线），所以这里不再居中、也不再让安全区：渐变从屏幕最上沿开始，
            内容自己的留白（px-4 pt-2）由 ShopPanel 给。 */}
      {shopVisible && (
        <div className="absolute inset-x-0 top-0 z-10">
          <ShopPanel view={view} />
        </div>
      )}

      {/* ── 右侧道具栏（施工单 §3 第三条）：道具卡 + 拆除工具 ──
          位置在屏幕右侧、竖直正中偏下：横屏真机（800×363）上桌面卡位在中间那一带，
          右侧这一列避开它们、也不压 HUD 与背包条。
          ★ 事件屏与结算屏两个阶段收起来（见 inEvent / inResult）：那两屏的面板都是满宽的，
            它会有一半被面板压住（拆除工具被切掉半颗），而它在这两个阶段没有一个能用的动作。 */}
      {!shopVisible && !inEvent && !inResult && !duelMode && (
        <div className="absolute right-1 top-1/2 -translate-y-1/2">
          <ItemRail view={view} />
        </div>
      )}

      {/* ★ 这一层挂在 StudioPage 的**舞台那一层**里，所以 `inset-x-0` 的宽度就是舞台宽度（G4 删掉左右常驻条之后 = 整窗）。
          面板一律用 `w-full max-w-[…]`，**不许**写 `96vw` 这种按视口的宽度 —— 2026-11-23 真机实测：
          创作面板按 96vw 算出来比舞台还宽，右边伸进右栏底下，那半边的「🎬 拍好了」点了没反应
          （不报错、不提交，看起来像卡住了）。桌面浏览器窗口更宽，看不出来。 */}
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-1.5 p-1.5">
        {/* ── 状态栏：一次只显示一件事，优先级 = 失败 > 刚做完的那一下 ── */}
        {rejection ? (
          <div
            role="alert"
            className="pointer-events-auto flex max-w-[40rem] items-start gap-1.5 rounded-lg border border-danger/40 bg-danger/15 px-2 py-1 text-[10px] leading-snug text-danger-100"
          >
            <span className="font-semibold" aria-hidden>
              !
            </span>
            <span>{ruleFailureText(rejection.failure)}</span>
            <button
              type="button"
              onClick={() => useGame.getState().clearRejection()}
              aria-label={t`关掉这条提示`}
              className="ml-auto flex-none rounded px-1 text-danger-200 active:bg-white/10"
            >
              ✕
            </button>
          </div>
        ) : showRoundNote && roundsNote ? (
          // 联机回合那一句：退回单机 / 这一拍没连上 / 服务端拒了这一步。**必须看得见**（铁律八），
          // 与 rejection 同一行、同一优先级位置；点了 ✕ 才收掉（2 秒轮询不会把它冲掉）。
          // ★ 「房间没了 / 被踢 / 回合服务被关」那一类不在这儿（顶部红条说，它带一颗回大厅）——
          //   见 showRoundNote 的 ★。
          <div
            role="status"
            className={`pointer-events-auto flex max-w-[40rem] items-start gap-1.5 rounded-lg border px-2 py-1 text-[10px] leading-snug ${
              roundsNote.kind === "fallback"
                ? "border-danger/40 bg-danger/15 text-danger-100"
                : "border-gold/40 bg-gold/10 text-gold-100"
            }`}
          >
            <span className="font-semibold" aria-hidden>
              ↻
            </span>
            <span>{roundsNoteText(roundsNote)}</span>
            <button
              type="button"
              onClick={() => useRounds.getState().clearNote()}
              aria-label={t`关掉这条提示`}
              className="ml-auto flex-none rounded px-1 text-slate-300 active:bg-white/10"
            >
              ✕
            </button>
          </div>
        ) : shownNotice ? (
          <div
            data-game-notice={shownNotice.kind}
            data-game-interest-note={shownNotice.kind === "interest" ? "1" : undefined}
            className={
              shownNotice.kind === "interest"
                ? "pointer-events-none rounded border border-[#d8b26a]/45 bg-[#0d0b08]/90 px-3 py-1.5 text-[10px] leading-snug text-[#f7e3ae] shadow-[0_4px_18px_rgb(0_0_0/0.6)]"
                : "pointer-events-none rounded-lg bg-black/65 px-2.5 py-1 text-[10px] leading-snug text-slate-100"
            }
          >
            {noticeText(shownNotice)}
          </div>
        ) : null}

        {/* ── 阶段对应的那一屏（商店那一屏在顶部，见上面） ── */}
        {/* 对对碰（阶段 3B）：创作这一屏换成 DuelPanel（虚框 + 想法 + 生成，没有商店 / 卖卡） */}
        {state.phase === "create" && (duelMode ? <DuelPanel view={view} /> : <CreatePanel view={view} />)}
        {!inShop && state.phase === "screening" && (online ? <OnlineScreeningPanel /> : <ScreeningPanel />)}
        {!inShop && state.phase === "voting" && (online ? <OnlineVotingPanel /> : <VotingPanel />)}
        {/* ★ 事件屏两块牌子：服务端出题时渲染服务端那一份（OnlineEventPanel，[id] 同一张卡）；
            退回本机事件（能力位为假 / 接口不可用）时才用单机那一屏，并由它写明「事件只在本机生效」。
            ★ 2026-11-28（事件回合）：判据是流程机的 event 格 —— 它独占一个回合，不叠在结算屏上。 */}
        {!inShop &&
          stage === "event" &&
          (online && !onlineLocalEvents ? <OnlineEventPanel /> : <EventPanel view={view} />)}
        {!inShop && inResult && !duelMode && <RoundResultPanel />}

        {/* ── 底带（A 案）：**一条横带** —— 左手牌、右手主操作。设计稿 `?v=a&s=table` 的
            `.a-band`：上沿一条从中间淡出的 1px 铜线，整条不铺底板。
            ★ 2026-11-28（feat/ui-game-hud-a）：原来这是两层（背包条 / 阶段条各一行、各自一块药丸），
              现在并成一行：手牌（含每张「卖 +1」）｜提示｜贴纸｜利息商店键｜实心主键。
              并成一行是为了把屏幕下沿那 100px 还给桌面 —— 两层加起来原来占 ~170px（真机量过）。
            ★ 事件阶段让位（见 inEvent）：那一条在这一阶段没有一个能用的动作；阶段提示照样在
              PhaseBar 里（它由下面那条统一挂）。
            ★ 容器本身 `pointer-events-none`：底带中间那段空白不吃点击，否则"点商店栏外面收起"
              会把底带当成"栏内"（判据是 GameLayer 根节点的 contains）。 */}
        <div
          data-game-band
          className="game-band pointer-events-none flex w-full items-end justify-between gap-2"
        >
          {duelMode ? <DuelHandRail view={view} /> : !inEvent ? <BagBar view={view} /> : <span aria-hidden />}
          <PhaseBar view={view} extra={inEvent ? null : <StickerPanel view={view} />} />
        </div>
      </div>

      {/* 贴纸气泡（左下角那一摞）：常驻读数，`pointer-events-none`，让开卡位 / 背包条 / 阶段条。
          ★ 挂在这一层的根上而不是底部那条 flex 里：它定位在左下角，与底部那一条的流布局无关
            （塞进去会被 `items-center` 居中，跑到屏幕中间去）。 */}
      <StickerBubbles />

      {/* 拖动中的那张卡 + 落点判定（起点是背包条 / 右侧栏 / 桌面卡位，落点是 3D 卡位的屏投影）。
          常驻挂载：它自带 window 监听，只在 drag 非空时真的做事情。 */}
      <GameDragLayer />
    </div>
  );
}
