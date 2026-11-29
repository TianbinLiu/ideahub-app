// 游客受限入口的统一提示卡（2026-11-29，App 转向 阶段 2；同日主人收紧权限）。
//
// 挂在 App 根（<Routes> 外面）、portal 到 body：任何一页调 data/guestGate.blockedForGuest()
// 都会在同一张卡上得到解释 + 一个升级入口（design: docs/app-pivot-plan.md §C2.1 GuestGate）。
//
// ★ 提示卡要回答三件事：**为什么**这一次没办成（这是正式账号的能力）、**游客还能干什么**
//   （浏览视频、分区、详情、评论只读、搜索；存本机草稿）、**下一步怎么办**
//   （升级为正式账号；或先回去看视频）。
// ★ 2026-11-29 主人收紧口径：「游客不可游玩、不给券和 AI 额度，游客只能点击手机入口去浏览视频。」
//   所以文案里**不再说**"游客能玩大厅与对局"——那句话从这一天起是假的。
// ★ 「升级为正式账号」的去处 = 启动页的登录/升级窗口（/start?upgrade=1&next=当前页）：
//   那里是同一个 AuthPanel / GuestUpgradePanel，绑定成功 = 沿用同一账号 id（见 api/auth.ts）。
// ★ 不自动把人从当前页带走：卡片只是提示，点「先去看视频」就关掉，什么都不改变
//   （在 feed 上就等于继续刷；在大厅里就等于继续看这一屏）。
import { createPortal } from "react-dom";
import { useSyncExternalStore } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useLocation, useNavigate } from "react-router";
import { closeGuestGate, guestGateState, subscribeGuestGate } from "../../data/guestGate";
import { GAME_BOOT_HOME } from "../../data/bootEntry";

export default function GuestGateHost() {
  useSyncExternalStore(subscribeGuestGate, guestGateState, () => null);
  const { t } = useLingui();
  const navigate = useNavigate();
  const loc = useLocation();
  const state = guestGateState();
  if (!state) return null;

  const reason =
    state.feature === "play"
      ? t`开局、匹配、房间和对局里的商店都要正式账号。游客现在只能浏览视频。`
      : state.feature === "ai"
        ? t`生成内容（出片、铸卡、AI 对话）要正式账号：游客不发放 AI 额度。`
        : state.feature === "tickets"
          ? t`游戏券要正式账号：游客不发放游戏券，也不消耗任何生成额度。`
          : state.feature === "wallet"
            ? t`token 额度与钱包要正式账号：游客没有余额，也没有充值与商店。`
            : state.feature === "workshop"
              ? t`创意工坊要正式账号：游客只能浏览视频。`
              : state.feature === "publish"
                ? t`发布作品要正式账号：这样作品才能挂到你名下、让别人看到。`
                : state.feature === "social"
                  ? state.social === "comment"
                    ? t`评论要正式账号。游客可以先浏览视频、存本机草稿。`
                    : state.social === "message"
                      ? t`私信要正式账号。游客可以先浏览视频、存本机草稿。`
                      : state.social === "like"
                        ? t`点赞要正式账号。游客可以先浏览视频、存本机草稿。`
                        : state.social === "collect"
                          ? t`收藏要正式账号。游客可以先浏览视频、存本机草稿。`
                          : state.social === "danmaku"
                            ? t`发弹幕要正式账号。游客可以先浏览视频、存本机草稿。`
                            : t`关注要正式账号。游客可以先浏览视频、存本机草稿。`
                  : state.feature === "purchase"
                    ? t`充值与购买要正式账号：游客没有钱包，也付不了款。`
                    : state.feature === "crossDevice"
                      ? t`跨设备同步要正式账号：游客身份只在这台设备上。`
                      : t`这是正式账号才有的能力。游客现在只能浏览视频。`;

  const gotoUpgrade = () => {
    const next = `${loc.pathname}${loc.search}` || GAME_BOOT_HOME;
    closeGuestGate();
    navigate(`/start?upgrade=1&next=${encodeURIComponent(next)}`);
  };

  return createPortal(
    <div
      data-guest-gate
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 px-5"
      onClick={closeGuestGate}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-sm rounded-2xl border border-slate-700 bg-ink p-4 text-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-base font-bold text-slate-100">
          <Trans>这是正式账号的能力</Trans>
        </h3>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{reason}</p>

        <div className="mt-3 rounded-xl bg-panel px-3 py-2 text-[11px] leading-relaxed text-slate-400">
          <p>
            <Trans>游客现在可以：浏览视频流与分区、看作品详情和评论、搜索；把草稿存本机。</Trans>
          </p>
          <p className="mt-1">
            <Trans>升级为正式账号后：游玩、生成内容、领游戏券与 token 额度、发布作品、关注评论私信、换设备同步。</Trans>
          </p>
        </div>

        <button
          onClick={gotoUpgrade}
          className="mt-3 w-full rounded-xl bg-brand py-2.5 text-sm font-bold text-ink active:opacity-60"
        >
          <Trans>升级为正式账号</Trans>
        </button>
        <button onClick={closeGuestGate} className="mt-1.5 w-full py-2 text-center text-xs text-slate-400">
          <Trans>先去看视频</Trans>
        </button>
      </div>
    </div>,
    document.body,
  );
}
