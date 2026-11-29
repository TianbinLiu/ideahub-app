// 游戏式启动加载页（2026-11-29，App 转向 阶段 2）。
//
// 两处共用同一份视觉（铁律六）：
//   ① App 开机闸 `bootData()` 期间（data/boot.ts，本地库装载）—— 替代原来那句「正在打开作品库…」；
//   ② StartPage 的「加载 → 登录窗口」那一段（最短展示 + 等会话水合）。
// 为什么必须共用：这两段在冷启动里是**连着的一屏**（先 App 闸、再 /start 的会话结论），
// 各画一个加载页的话中间会闪一下、颜色和进度条位置都会跳（真机最容易看见的一种"启动不干净"）。
//
// ★ 横屏：游戏启动页与登录后的工坊大厅同向（阶段 2 的口径「除竖屏首页及其分区外都横屏」，
//   见 hooks/useOrientationLock 的 ★★）。布局按短边（363px）排，竖向居中、宽屏不摊开。
// ★ 动态三样（主人点名）：品牌名（衬线「启梦」+ IDEAHUB WORKSHOP 小字）、看板娘
//   （public/createbtn/idle.webp，16 帧循环；prefers-reduced-motion 停首帧）、进度
//   （rAF 爬升 + 百分比；`progress` 传了就以它为准）。
// ★ 不加载 3D 场景、不拉视频流（启动页抢带宽会把真正要等的那几样拖慢）。
// ★ 文案走 Lingui；纯 DOM 没有图片以外的资源。
import { useEffect, useRef, useState } from "react";
import { Trans } from "@lingui/react/macro";

/**
 * 进度爬升的节奏：没人给真实进度时（App 闸那一段拿不到），用一条**有上限的假进度**——
 * 0 → 0.9 大约 4 秒、越来越慢，然后停住等真正的结论。为什么不是无限转圈：转圈分不出
 * "在跑"和"卡死了"；一条走到 90% 就停住的条至少说明"卡在最后一步"。
 */
const CREEP_MS = 4000;
const CREEP_MAX = 0.9;

export interface BootScreenProps {
  /** 0..1；不给 = 自动爬升（App 开机闸那一段） */
  progress?: number;
  /** 进度条下面那句状态（不给就用默认的「正在点亮工坊…」） */
  detail?: React.ReactNode;
  /** 出错信息：有值时进度条旁边画一句红的（例如游客创建失败后仍留在启动页） */
  error?: string | null;
}

export default function BootScreen({ progress, detail, error }: BootScreenProps) {
  const [creep, setCreep] = useState(0.02);
  const startRef = useRef(0);
  useEffect(() => {
    if (progress !== undefined) return;
    startRef.current = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - startRef.current) / CREEP_MS);
      // easeOut：前快后慢，最后停在 0.9（等真正的结论）
      setCreep(0.02 + (CREEP_MAX - 0.02) * (1 - Math.pow(1 - p, 2.2)));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [progress]);

  const shown = Math.max(0, Math.min(1, progress ?? creep));
  const pct = Math.round(shown * 100);

  return (
    <div
      data-boot-screen
      data-boot-progress={pct}
      className="fixed inset-0 z-0 flex flex-col items-center justify-center overflow-hidden bg-[#070a12] px-6 text-[#ece4d2]"
    >
      {/* 底：冷色暗角 + 中心一圈暖光（与大厅 B 案的绒布/暖金同一族，登录后不跳色） */}
      <div aria-hidden className="pointer-events-none absolute inset-0" data-boot-bg />
      <div aria-hidden className="boot-glow pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" />

      <div className="relative flex w-full max-w-[520px] flex-col items-center">
        <div className="boot-eyebrow">IDEAHUB WORKSHOP</div>
        <h1 className="boot-serif mt-1 text-[30px] font-semibold leading-none tracking-[0.12em] text-[#f8efdd]">
          <Trans>启梦</Trans>
        </h1>
        <p className="mt-2 text-[11px] tracking-[0.18em] text-[#cdbf9f]/80">
          <Trans>有想法，就是梦想启程的第一步</Trans>
        </p>

        {/* 看板娘：与底栏 ➕ 同一张 16 帧待机精灵图，纯 CSS steps 循环 */}
        <div className="boot-mascot mt-3" aria-hidden>
          <span className="boot-mascot-art" />
        </div>

        {/* 进度条 + 状态 */}
        <div className="mt-3 w-full max-w-[340px]">
          <div className="flex items-end justify-between text-[10px] tracking-[0.14em] text-[#cdbf9f]/80">
            <span className="truncate">{detail ?? <Trans>正在点亮工坊…</Trans>}</span>
            <span className="ml-2 tabular-nums">{pct}%</span>
          </div>
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-[#d8b26a] transition-[width] duration-200"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        {error && (
          <p className="mt-3 max-w-[420px] text-center text-[11px] leading-relaxed text-danger-300">{error}</p>
        )}
        <p className="mt-4 text-[10px] text-[#cdbf9f]/45">
          <Trans>正在进入工坊</Trans>
        </p>
      </div>
    </div>
  );
}
