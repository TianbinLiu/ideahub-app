// 游客整页拦截（2026-11-29，主人收紧游客权限）。
//
// ★★ 为什么是"整页"而不是"把按钮灰掉"：这些页面整个就是"生成 / 售卖 / 编辑"这一类动作
//   （创作、工作流、剪辑、发布、创意工坊与市场、AI 客服、老师、上传向导…）。摆一个填得完、
//   点下去却必然 403 GUEST_FORBIDDEN 的界面是骗人，而游客能从底栏 ➕ / 深链 / 分享链接
//   直接进到这些页 —— 所以拦在页面这一层，且**说清楚为什么、下一步做什么**。
// ★ 判据只有 data/account.isGuest()（一处）；能力矩阵在 data/guest.guestAllows。
// ★ 与 pages/PublishPage 里那一页同一形态（🔒 + 一句为什么 + 升级 + 先去看视频），
//   那边是"发布"这一件事自己的文案，这里给所有"正式账号才成立"的页面共用一份。
// ★ 升级入口回到启动页的绑定窗口（/start?upgrade=1&next=当前页）：绑定成功沿用同一账号 id。
import type { ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useLocation, useNavigate } from "react-router";

export interface GuestDeniedProps {
  /** 被拦的是哪一页（给一句话的抬头；不传就用通用那句） */
  title?: ReactNode;
  /** 这一页为什么需要正式账号（缺省那句覆盖"生成内容"这一类） */
  why?: ReactNode;
  /** 「先去看视频」的落点（缺省首页视频流） */
  backTo?: string;
  /** 页内返回键（可选）：从某一页点进来时先把人退回去 */
  onBack?: () => void;
  backLabel?: string;
}

export default function GuestDenied({ title, why, backTo = "/", onBack, backLabel }: GuestDeniedProps) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const loc = useLocation();
  const next = `${loc.pathname}${loc.search}`;

  return (
    <div className="safe-top flex min-h-full flex-col bg-ink" data-guest-denied>
      {onBack && (
        <div className="flex items-center px-3 pt-2">
          <button onClick={onBack} className="rounded-lg px-2 py-1.5 text-xs text-slate-300 active:opacity-60">
            ← {backLabel ?? t`返回`}
          </button>
        </div>
      )}
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-3 px-5 py-10 text-center">
        <div className="text-4xl" aria-hidden>
          🔒
        </div>
        <h2 className="text-base font-bold text-slate-100">
          {title ?? <Trans>这一页要正式账号</Trans>}
        </h2>
        <p className="text-xs leading-relaxed text-slate-400">
          {why ?? <Trans>生成内容（出片、铸卡、AI 对话）要正式账号：游客不发放 AI 额度。</Trans>}
        </p>
        <p className="text-[11px] leading-relaxed text-slate-500">
          <Trans>游客现在可以：浏览视频流与分区、看作品详情和评论、搜索；把草稿存本机。</Trans>
        </p>
        <button
          onClick={() => navigate(`/start?upgrade=1&next=${encodeURIComponent(next)}`)}
          className="w-full rounded-xl bg-brand py-2.5 text-sm font-bold text-ink active:opacity-60"
        >
          <Trans>升级为正式账号</Trans>
        </button>
        <button onClick={() => navigate(backTo, { replace: true })} className="py-1 text-xs text-slate-400">
          <Trans>先去看视频</Trans>
        </button>
      </main>
    </div>
  );
}
