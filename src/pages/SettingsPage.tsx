// 设置页：只做入口列表——每个功能一行，点进去在各自的子页里改（2026-08-27 拆分）。
//
// ★ 为什么拆：原来八个功能竖着摞在一页里、说明文字铺满整屏，改个画质要先划过
//   头像、资料、24 把嗓子。现在每行只报「去哪 + 当前值」，动手改在各自的子页：
//   /settings/profile（头像/昵称/简介）、/settings/voice、/settings/quality、
//   /settings/storage。常驻说明进了引导弹窗（tours.tsx 的 setprofile/setvoice/
//   setquality/setstorage），本页只剩条件触发的事实（管理员免扣费、检查更新的结果）。
// ★ 「新手引导」「退出登录」不配子页：各自只有一颗按钮的量，点行弹确认小窗
//   （ConfirmDialog），说明写在窗里——用户要动手那一刻才需要那段话。
import { useEffect, useState } from "react";
import PageHeader from "../components/PageHeader";
import { Link, useNavigate } from "react-router";
import Icon, { type IconName } from "../components/Icon";
import ConfirmDialog from "../components/ConfirmDialog";
import InfoDialog from "../components/InfoDialog";
import { AGREEMENTS, TERMS_UPDATED, type AgreementId } from "../data/agreements";
import { signOut, isAdmin, isRemoteMode } from "../data/account";
import { isGameBoot } from "../data/bootEntry";
import { signOutBlocker } from "../studio/signOutGuard";
import { useCurrentUser } from "../hooks/useAccount";
import { useBackOr } from "../hooks/useBackOr";
import { resetGuidesSeen } from "../data/guide";
import { childSafetyUrl } from "../utils/shareLink";
import { openExternal } from "../utils/openExternal";
import { getQuality, qualityLabel } from "../studio/quality";
import {
  GS_SPLAT_TIERS,
  gsExperimentOn,
  gsSplatTierSetting,
  setGsExperiment,
  setGsSplatTier,
  type GsSplatTier,
} from "../studio/scene/gsStep0";
// ★ 2026-11-27（`feat/gs-auto-gate-align`）：这一档默认开不开由机型判定，见 studio/scene/gsGate
import { gsAutoGate } from "../studio/scene/gsGate";
import { currentVoice } from "../studio/voices";
import {
  checkUpdate,
  currentVersion,
  entryText,
  isMandatory,
  raiseForcedUpdate,
  releaseHistory,
  selfUpdateSupported,
  type ReleaseEntry,
  type UpdateInfo,
} from "../data/appUpdate";
import { pickLang } from "../i18n/locale";
import UpdateSheet from "../components/UpdateSheet";
import Sheet from "../components/Sheet";
import EmptyState from "../components/EmptyState";
import { CloseButton } from "../components/IconTapButton";
import { Trans, useLingui } from "@lingui/react/macro";
import { systemLang, type Lang } from "../i18n/locale";
import { setLangPref } from "../i18n/switch";
import { useLang } from "../i18n/useLang";

export default function SettingsPage() {
  const user = useCurrentUser();
  const navigate = useNavigate();
  // 返回键只走 useBackOr：深链冷启动没有上一页时退回「我的」（设置的入口在那一页），别退出 App
  const back = useBackOr("/me");
  const [signOutOpen, setSignOutOpen] = useState(false);
  /** 退出被拦下的原因（还有花钱的活在跑，见 studio/signOutGuard）。空串 = 没拦 */
  const [signOutWhy, setSignOutWhy] = useState("");
  const { t } = useLingui();

  // 路由已套 RequireAuth，未登录进不来；这里只为 TS 收窄。
  // （老写法是在 render 里 navigate 去登录页——navigate 本质是 setState，渲染期间
  //   会被 React 丢弃，真机实测未登录直开就是白屏卡死。2026-08-28 全组改走 RequireAuth）
  if (!user) return null;

  return (
    <div className="min-h-full px-4 pb-10">
      <PageHeader sticky inset onBack={back} title={t`设置`} />

      {/* ── 个性化 ────────────────────────────────────────────── */}
      <Group title={t`个性化`}>
        <NavRow to="/settings/profile" icon="id-card" title={t`编辑资料`} sub={t`头像 · 昵称 · 简介`} />
        {/* 行上报「当前用的是哪把」：这一节的信息价值九成在它（拆页前收起态就这么画） */}
        <NavRow to="/settings/voice" icon="mic" title={t`铸卡师的声音`} sub={currentVoice().name} />
        <NavRow to="/settings/quality" icon="palette" title={t`画面质量`} sub={t`${qualityLabel(getQuality()).name} · 只影响 3D 工坊`} />
        <LangRow />
      </Group>

      {/* ── 账号 · 安全 ────────────────────────────────────────
          ★ 拉黑是**账号级**的（跟着人走、换设备还在），所以不放在下面「本机」那一组里 */}
      <Group title={t`账号`}>
        <NavRow to="/settings/blocked" icon="ban" title={t`已拉黑的人`} sub={t`看名单 · 随时解除`} />
      </Group>

      {/* ── 本机 ─────────────────────────────────────────────── */}
      <Group title={t`这台设备`}>
        <NavRow
          to="/settings/storage"
          icon="hard-drive"
          title={isRemoteMode() ? t`本机缓存` : t`存储`}
          sub={t`查看用量 · 清理中间文件`}
        />
        <GuideRow />
        <VersionRow />
        <ReleaseHistoryRow />
        <GsExperimentRow />
      </Group>

      {/* ── 帮助 ─────────────────────────────────────────────── */}
      <Group title={t`帮助与 AI 伙伴`}>
        <NavRow to="/support" icon="headset" title={t`AI 客服 · 帮助与反馈`} sub={t`问小梦，解决不了转人工`} />
        {/* 数字人的形象 / 人格：主入口在客服页顶栏那一列小键，这里再给一条找得到的路（设置存服务端，官网同步） */}
        <NavRow to="/support/models" icon="shirt" title={t`数字人形象`} sub={t`给小梦换一套 Live2D 形象`} />
        <NavRow to="/support/personas" icon="drama" title={t`数字人人格`} sub={t`换一种说话风格，官网同步`} />
        {/* 创作中心（2026-09-07）：客服页那一列小键的第四颗是主入口，这里是第二条路 ——
            那一列在对话很热闹时可能被底部输入区盖住（SupportPage 那段量法），唯一入口不能只有一条 */}
        <NavRow to="/support/create" icon="sparkle" title={t`创作中心`} sub={t`自己做模型 · 音频 · 人格，可发布到市场`} />
        {/* 启梦老师（M3 是外链；2026-09-29 M4 起 App 内能上课了，tutor 仓 docs/06 §6）：进 App 内的 /tutor。
            ?from=app-settings 只用来记引流（服务端只记不奖励，落地即抹掉）；PDF / PPTX 建课那条路仍在网页端，/tutor 页里有链接 */}
        <NavRow to="/tutor?from=app-settings" icon="graduation-cap" title={t`AI 老师`} sub={t`用自己的教材做一位老师，在 App 里上课`} />
      </Group>

      {/* ── 协议与须知 ────────────────────────────────────────────
          应用商店与监管都要求协议在应用内可随时找到；文本只有 data/agreements 一份 */}
      <Group title={t`协议与须知`}>
        <DocRow id="terms" icon="file" sub={t`使用本应用的约定`} />
        <DocRow id="privacy" icon="lock" sub={t`收集什么、怎么用、找谁行使权利`} />
        <DocRow id="aigc" icon="flag" sub={t`标识、素材授权与违规处理`} />
        {/* ★ 儿童安全标准（CSAE）在官网上，不在 data/agreements 里 —— 理由见
            utils/shareLink 的 childSafetyUrl：那是要给 Google Play 核的网页资源，
            正文只该有一份。这一行的存在本身也算数：政策要求"用户在应用内找得到"。 */}
        <ExtDocRow
          icon="user"
          title={t`儿童安全标准`}
          sub={t`我们对涉及未成年人内容的立场与处理方式（在官网打开）`}
          url={childSafetyUrl()}
        />
      </Group>

      {/* ── 管理后台入口 ────────────────────────────────────────
          ★★ 非管理员**看不到这一行**（判断走 data/account 的 isAdmin 那一处，铁律六）。
            摆一个点进去就被拒的入口，只会让人以为功能坏了（CLAUDE.md 那条
            「界面上摆一个永远点不动的选项」）。
          ★ role 缺省（老服务端不返回）时 isAdmin() 为 false，这一段整块不出现 ——
            降级成"和普通用户一样"，而不是报错（铁律七）。
          ★ 「免扣费」是管理员才成立的条件事实，留在行上说（不进引导弹窗）：
            不说的话他会把"这一步免费"当成产品事实（各处报价旁边也有同一句，见 TokenCost）。 */}
      {isAdmin() && (
        <Group title={t`管理`}>
          <NavRow to="/admin" icon="settings" title={t`管理后台`} sub={t`处理举报（下架 / 驳回 / 删除）· 平台数据`} />
          <p className="px-4 pb-3 text-[11px] leading-relaxed text-slate-500">
            <Trans>你的账号是管理员：AI 生成走的是免扣费通道，消耗不从钱包里扣。</Trans>
          </p>
        </Group>
      )}

      <button
        onClick={() => {
          // ★ 还有花钱的活在跑就先说清楚、不退（理由见 studio/signOutGuard 文件头）
          const why = signOutBlocker();
          if (why) setSignOutWhy(why);
          else setSignOutOpen(true);
        }}
        className="mt-8 w-full rounded-xl border border-danger-500/40 py-2.5 text-sm text-danger-300"
      >
        <Trans>退出登录</Trans>
      </button>

      {/* 注销：与退出登录刻意拉开视觉重量（小字链接 vs 整宽按钮）——两者后果差一个账号。
          只在远端模式显示：离线包没有可注销的云端账号（子页里也有同一判断兜底，
          这里藏入口只是别引人去点） */}
      {isRemoteMode() && (
        <Link to="/settings/deactivate" className="mt-3 block text-center text-[11px] text-slate-500 underline underline-offset-2">
          <Trans>注销账号</Trans>
        </Link>
      )}

      {signOutWhy && (
        <InfoDialog title={t`先别退出登录`} onClose={() => setSignOutWhy("")}>
          {signOutWhy}
        </InfoDialog>
      )}
      {signOutOpen && (
        <ConfirmDialog
          title={t`退出登录？`}
          confirmLabel={t`退出`}
          danger
          onConfirm={() => {
            // 确认卡摆着的这段时间里世界会变（比如刚点了一次出片）：真退之前拿同一把尺再问一次
            const why = signOutBlocker();
            if (why) {
              setSignOutOpen(false);
              setSignOutWhy(why);
              return;
            }
            signOut();
            // 阶段 2：退出登录的落点是启动页（登录窗口 / 游客入口），不是竖屏首页；
            // 启动入口开关关掉时仍是原来的首页（行为与今天一致）。
            navigate(isGameBoot() ? "/start" : "/", { replace: true });
          }}
          onClose={() => setSignOutOpen(false)}
        >
          {/* 「退了会怎样」按模式如实说：远端模式本机只是镜像；离线模式数据全在本机、不动 */}
          {isRemoteMode()
            ? t`作品、卡片和钱包都记在服务器上，重新登录同一账号就回来。`
            : t`本机的作品与数据不会被删除，重新登录即可继续。`}
        </ConfirmDialog>
      )}
    </div>
  );
}

/** 一组入口行：一个圆角框，行间细分隔线（比每行各自一张卡安静得多）。
 *  `title` 画在框上方（2026-10-14 CSCI 187 UX 课的「布局要可扫视」）：五个框原来只靠空隙分组，分组名只写在源码注释里，
 *  读的人得逐行看才知道这一框是什么 —— 名字摆出来，扫一眼就能跳到要找的那一组 */
function Group({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="mb-4">
      {title && <div className="mb-1.5 px-1 text-xs font-semibold text-slate-400">{title}</div>}
      <div className="divide-y divide-slate-700/60 overflow-hidden rounded-xl border border-slate-700/70 bg-panel">{children}</div>
    </div>
  );
}

/* i18n-frozen: 固定双语 —— 切错了语言的人也得认得出这一行 */
const LANG_TITLE = "语言 · Language";
/* i18n-frozen: 每种语言用它自己的文字写 */
const LANG_NAME = { zh: "简体中文", en: "English" } as const;

/**
 * 界面语言：跟随系统 / 简体中文 / English 三态（多语言方案 §5.3）。
 * ★ 标题固定双语、选项名各用自己的文字：切错了语言的人也找得到回来的路。
 * ★ 切换不重挂、不 reload（见 i18n/switch 的 ★）：在途的出片 / 合并照常跑，所以任何时候都能切。
 * ★ 抽屉底部那句说桌面图标名：它跟 Android 系统语言走（res/values-*），App 里切换改不了它 —— 不说的话
 *   多语言手机上两者不一致会被当成 bug。
 */
function LangRow() {
  const { t } = useLingui();
  const { pref, active } = useLang();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const sub = pref === null ? t`跟随系统（${LANG_NAME[active]}）` : LANG_NAME[pref];
  const options: Array<{ key: string; value: Lang | null; label: string }> = [
    { key: "system", value: null, label: t`跟随系统（${LANG_NAME[systemLang()]}）` },
    { key: "zh", value: "zh", label: LANG_NAME.zh },
    { key: "en", value: "en", label: LANG_NAME.en },
  ];
  const pick = (next: Lang | null) => {
    setBusy(true);
    setErr("");
    setLangPref(next)
      .then(() => setOpen(false))
      .catch((e) => {
        console.error("[i18n] 切换语言失败:", e);
        setErr(t`没能切换语言，请重试`);
      })
      .finally(() => setBusy(false));
  };
  return (
    <>
      <button onClick={() => setOpen(true)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left active:bg-slate-800/40">
        <Icon name="globe" size={20} className="flex-none text-slate-400" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-slate-100">{LANG_TITLE}</span>
          <span className="block truncate text-[11px] text-slate-500">{sub}</span>
        </span>
        <Icon name="chevron" size={16} className="flex-none text-slate-600" />
      </button>
      {open && (
        <Sheet onClose={() => setOpen(false)}>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-100">{LANG_TITLE}</h3>
            <CloseButton chip="sm" size={13} align="end" onClick={() => setOpen(false)} />
          </div>
          <div className="divide-y divide-slate-700/60 overflow-hidden rounded-xl border border-slate-700/70 bg-panel">
            {options.map((o) => (
              <button
                key={o.key}
                disabled={busy}
                onClick={() => pick(o.value)}
                className="flex w-full items-center justify-between px-4 py-3 text-left text-sm text-slate-100 active:bg-slate-800/40 disabled:opacity-40"
              >
                <span>{o.label}</span>
                {pref === o.value && <span className="text-brand">✓</span>}
              </button>
            ))}
          </div>
          {err && <p className="mt-2 text-xs text-danger-300">{err}</p>}
          <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
            <Trans>桌面图标上的名字跟随手机系统语言，这里切换不会改它；多语言手机上两者可能不一致。</Trans>
          </p>
        </Sheet>
      )}
    </>
  );
}

/**
 * 高斯场景那一行（2026-11-25 起是本机开关；2026-11-27 起改成**机型自动判定 + 用户覆盖**）。
 *
 * ★ 自动判定（`studio/scene/gsAutoGateRules` + `gsGate`）：够格的机器默认开 1.6M 档，
 *   不够格的保持今天的程序化书房；取不到 GPU / Android 版本时保守不开。
 * ★ 这一行上的开关仍然是**用户覆盖**：点一下写 localStorage `gsStep0Experiment`（"1"/"0"），
 *   从此按用户的来（显式开/关优先于自动判定）—— 所以副标题要把**自动判定的结论**写出来，
 *   不然用户看不出"现在这个开着的状态是自动给的，还是我上次点的"。
 * ★ 下面那四颗芯片是同一件事的第二维：真机上量「全部 / 1.6M / 1.4M / 1.2M」的帧率与观感，
 *   不用为了每一档再出一个 APK（读数记在 docs/gs-table-light-log.md §15）。
 *   ★ 2026-11-26 起这四档是**四份文件**（`design/decimate-spz.mjs` 均匀抽稀 + gzip），
 *   不是渲染期截断 —— 截尾会把整块房间切掉（§14.4-④）。换档要重进工坊才生效。
 * ★ 文案照设置页其余行：图标一列 + 标题/副标题，右边是开关本身（不再给箭头 —— 这一行不跳页）。
 */
function GsExperimentRow() {
  const { t } = useLingui();
  const [on, setOn] = useState(() => gsExperimentOn());
  const [tier, setTier] = useState<GsSplatTier>(() => gsSplatTierSetting());
  /** 自动判定的结论（只探一次，结论缓存）——副标题写它；`title` 里挂完整依据（验收/排查用） */
  const auto = gsAutoGate();
  /** 「全部」= 2.0M 原文件；其余三档 = 均匀抽稀后的独立 spz（文件名见 gsStep0.GS_STEP0_TIER_ASSETS）。
   *  顺序只认 GS_SPLAT_TIERS（本地存储与 HUD 认的是同一个顺序），这里只补人看的标签。 */
  const TIER_LABELS: Record<GsSplatTier, string> = {
    full: t`全部`,
    "1.6": "1.6M",
    "1.4": "1.4M",
    "1.2": "1.2M",
  };
  return (
    <div>
      <button
        onClick={() => {
          const next = !on;
          setGsExperiment(next);
          setOn(next);
        }}
        aria-pressed={on}
        // 完整判定依据（cores / mem / screen / android / gpu）挂在 title 上：HUD 只在开着时有，
        // 而"为什么这台机器没有高斯房间"要有个地方能看（验收/客服排查都问这一句）。
        title={auto.reason}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left active:bg-slate-800/40"
      >
        <Icon name="sparkle" size={20} className="flex-none text-slate-400" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-slate-100">{t`高斯场景（实验）`}</span>
          <span className="block truncate text-[11px] text-slate-500">
            {/* ★ 副标题要**短到不截断**：真机竖屏一行只有 ~240 CSS px，11px 中文字约 22 个 ——
                "（自动判定：已启用）"这 10 个字必须整段落在可见区里（验收要看这一行）。 */}
            {auto.on
              ? t`实景重建的房间（自动判定：已启用）`
              : t`实景重建的房间（自动判定：未启用）`}
          </span>
        </span>
        <span className={`relative h-6 w-11 flex-none rounded-full transition ${on ? "bg-brand" : "bg-slate-700"}`}>
          <span
            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
              on ? "left-[22px]" : "left-0.5"
            }`}
          />
        </span>
      </button>
      {on && (
        <div className="flex items-center gap-2 px-4 pb-3">
          <span className="text-[11px] text-slate-500">{t`高斯数量`}</span>
          {GS_SPLAT_TIERS.map((key) => (
            <button
              key={key}
              onClick={() => {
                setGsSplatTier(key);
                setTier(key);
              }}
              className={`rounded-lg px-2.5 py-1 text-[11px] ${
                tier === key ? "bg-brand/15 text-brand ring-1 ring-brand/60" : "bg-ink text-slate-400 ring-1 ring-slate-700"
              }`}
            >
              {TIER_LABELS[key]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 入口行：图标 + 名字 + 当前值/去向，右侧箭头。整行都是热区。
 *  ★ 图标走 Icon 不走 emoji（2026-10-23）：emoji 三台手机三个样，彩色位图还抢过旁边的字；Icon 退一档灰（slate-400）让名字当主角 */
function NavRow({ to, icon, title, sub }: { to: string; icon: IconName; title: string; sub: string }) {
  return (
    <Link to={to} className="flex w-full items-center gap-3 px-4 py-3.5 text-left active:bg-slate-800/40">
      <Icon name={icon} size={20} className="flex-none text-slate-400" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-slate-100">{title}</span>
        <span className="block truncate text-[11px] text-slate-500">{sub}</span>
      </span>
      <Icon name="chevron" size={16} className="flex-none text-slate-600" />
    </Link>
  );
}

/** 协议行：点开在小窗里读全文（正文在 data/agreements，这里只借） */
function DocRow({ id, icon, sub }: { id: AgreementId; icon: IconName; sub: string }) {
  const [open, setOpen] = useState(false);
  const doc = AGREEMENTS[id];
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left active:bg-slate-800/40"
      >
        <Icon name={icon} size={20} className="flex-none text-slate-400" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-slate-100">
            {doc.title} <span className="text-[10px] text-slate-400">{TERMS_UPDATED}</span>
          </span>
          <span className="block truncate text-[11px] text-slate-500">{sub}</span>
        </span>
        <Icon name="chevron" size={16} className="flex-none text-slate-600" />
      </button>
      {open && (
        <InfoDialog title={doc.title} onClose={() => setOpen(false)}>
          {doc.body}
        </InfoDialog>
      )}
    </>
  );
}

/**
 * 站外文档行：点开在系统浏览器里读（正文在官网，不在这个包里）。
 *
 * ★ 原生壳里用 Capacitor 的 Browser 而不是 <a target="_blank">：APK 里 origin 是
 *   https://localhost，`target=_blank` 会被 WebView 当成站内导航吞掉 ——
 *   表现是"点了没反应"（与 utils/oauth 走 Browser.open 同一个理由）。
 * ★★ **网页那一支不能靠 try/catch**（2026-09-03 复核抓到）：
 *   @capacitor/browser 的 web 实现就是 `window.open(...)`，被拦截时它
 *   **返回 null 而不抛错** —— catch 永远不会进，于是这里原本写着"要防的静默失败"
 *   恰恰就是它自己的行为。所以网页下直接 window.open 并**看返回值**。
 * ★ 打不开要**说出来**（铁律八）：这一行通向的是一份对外承诺，静默失败等于
 *   政策要求的"应用内找得到"其实没做到，而屏幕上什么都不会显示。
 */
function ExtDocRow({ icon, title, sub, url }: { icon: IconName; title: string; sub: string; url: string }) {
  const { t } = useLingui();
  const [err, setErr] = useState("");
  return (
    <>
      <button
        onClick={async () => {
          setErr("");
          try {
            await openExternal(url); // 原生 Browser.open / 网页 window.open（被拦截时 throw）：唯一实现在 utils/openExternal
          } catch {
            setErr(t`没能打开浏览器（可能被拦截了）。你可以直接访问 ${url}`);
          }
        }}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left active:bg-slate-800/40"
      >
        <Icon name={icon} size={20} className="flex-none text-slate-400" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-slate-100">{title}</span>
          <span className="block truncate text-[11px] text-slate-500">{sub}</span>
        </span>
        <Icon name="chevron" size={16} className="flex-none text-slate-600" />
      </button>
      {err && <p className="px-4 pb-3 text-[11px] leading-relaxed text-danger-300">{err}</p>}
    </>
  );
}

// ── 新手引导 ──────────────────────────────────────────────────
//
// ★★ 为什么这颗是**必需**的而不是锦上添花：引导是**强制**弹的（第一次进某一屏时
//   自动拦下来，只能一路点「下一步」，没有跳过）。用户在没看懂的时候连点几下过去，
//   那一屏就再也不会自动出现了——所以必须另给一条回头路。
// ★ 说明写在确认小窗里，不常驻：一年点不了几次的动作，话在动手那一刻说就够。
// ★ 只清**这台设备**上的记录：引导状态本来就只存在 localStorage，不上服务端。
function GuideRow() {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left active:bg-slate-800/40"
      >
        <Icon name="lightbulb" size={20} className="flex-none text-slate-400" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-slate-100"><Trans>新手引导</Trans></span>
          <span className="block truncate text-[11px] text-slate-500">
            {done ? t`已恢复——下次进各个界面会重新弹一遍` : t`重看各个界面的使用说明`}
          </span>
        </span>
        <Icon name="chevron" size={16} className="flex-none text-slate-600" />
      </button>
      {open && (
        <ConfirmDialog
          title={t`重看所有新手引导`}
          confirmLabel={t`恢复`}
          onConfirm={() => {
            resetGuidesSeen();
            setDone(true);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        >
          <Trans>
            每个界面第一次打开时会自动放一遍使用引导，之后不再自动弹；想单独重看某一屏，点那一屏角落的
            <b className="text-slate-300"> ? </b>就行。这里是把<b className="text-slate-300">所有</b>
            引导恢复成「没看过」——之后每个界面第一次打开时会重新弹一遍。
          </Trans>
        </ConfirmDialog>
      )}
    </>
  );
}

// ── 版本与更新 ────────────────────────────────────────────────
//
// ★ 「检查更新」只在**侧载渠道**出现。上架包由商店负责更新，摆一个"检查更新"在那里
//   就是一颗点了没反应的按钮（原生那边直接 reject，见 android 的 play 渠道空壳）。
// ★ 手动检查失败要把原因说出来——和启动时那次静默检查不同：用户主动点了，
//   "已是最新"和"根本没查成"必须分得开（铁律八）。
// ★ 浏览器里跑没有版本号可显示，整行不出现。
// ★ 查到的是**强制**的那一版时不在这里画（2026-10-10 评审抓到）：交给 App 根上的 UpdateGate（raiseForcedUpdate）。
//   画在这一页里的话，安卓返回键（WebView 后退）把设置页连同那张「关不掉」的弹层一起卸掉 —— 见 data/appUpdate 那一对的 ★。
function VersionRow() {
  const { t } = useLingui();
  const [ver, setVer] = useState<{ versionCode: number; versionName: string } | null>(null);
  const [supported, setSupported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [info, setInfo] = useState<UpdateInfo | null>(null);

  useEffect(() => {
    void currentVersion().then(setVer);
    void selfUpdateSupported().then(setSupported);
  }, []);

  if (!ver) return null;

  return (
    <div className="flex w-full items-center gap-3 px-4 py-3.5">
      <Icon name="info" size={20} className="flex-none text-slate-400" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-slate-100">
          <Trans>
            版本 {ver.versionName} <span className="text-[11px] text-slate-500">（{ver.versionCode}）</span>
          </Trans>
        </span>
        {/* ★ 有 note（检查的结果 / 失败原因）时允许折行（2026-10-19 复核抓到）：失败那句英文将近 90 个字符，单行 truncate
            正好把「为什么没查成」那半截截掉；缺省那句短，照旧单行 */}
        <span className={`block text-[11px] text-slate-500 ${note ? "leading-relaxed" : "truncate"}`}>
          {note || (supported ? t`可以检查有没有新版本` : t`由应用商店负责更新`)}
        </span>
      </span>
      {supported && (
        <button
          onClick={() => {
            setBusy(true);
            setNote("");
            void checkUpdate(false)
              .then((r) => {
                if (r && isMandatory(r)) raiseForcedUpdate(r);
                else if (r) setInfo(r);
                else setNote(t`已经是最新版本`);
              })
              .catch((e) => setNote(e instanceof Error ? e.message : t`检查失败`))
              .finally(() => setBusy(false));
          }}
          disabled={busy}
          className="flex-none rounded-full bg-slate-700 px-3 py-1.5 text-xs text-slate-200 disabled:opacity-40"
        >
          {busy ? t`检查中…` : t`检查更新`}
        </button>
      )}
      {info && <UpdateSheet info={info} onClose={() => setInfo(null)} />}
    </div>
  );
}

// ★ 「更新记录」（2026-10-30）：更新弹窗从此只写当前这一版（同类 App 都这么做），NN/g 对 What's new 的另一半要求是「以后找得回」——
//   找回的地方就是这里：清单上最近几版（含还没装的那一版），按界面语言画。只在侧载渠道出现（上架包没有清单）；
//   老清单 / 老原生插件没有 history 时如实说「这个版本的清单里没有」+ 重试，不装一个空列表。
function ReleaseHistoryRow() {
  const { t } = useLingui();
  const [supported, setSupported] = useState(false);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ busy: boolean; list: ReleaseEntry[] | null; failed: boolean }>({ busy: false, list: null, failed: false });
  const lang = pickLang();

  useEffect(() => {
    void selfUpdateSupported().then(setSupported);
  }, []);

  function load() {
    setState({ busy: true, list: null, failed: false });
    void releaseHistory().then((list) => setState({ busy: false, list, failed: !list }));
  }

  if (!supported) return null;

  return (
    <>
      <button
        onClick={() => {
          setOpen(true);
          load();
        }}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left active:bg-slate-800/40"
      >
        <Icon name="file" size={20} className="flex-none text-slate-400" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-slate-100">
            <Trans>更新记录</Trans>
          </span>
          <span className="block truncate text-[11px] text-slate-500">
            <Trans>最近几版各改了什么</Trans>
          </span>
        </span>
        <Icon name="chevron" size={16} className="flex-none text-slate-600" />
      </button>
      {open && (
        <Sheet onClose={() => setOpen(false)} label={t`更新记录`}>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-100">
              <Trans>更新记录</Trans>
            </h3>
            <CloseButton chip="sm" size={13} align="end" onClick={() => setOpen(false)} />
          </div>
          {state.busy ? (
            <EmptyState loading compact text={t`正在取更新记录…`} />
          ) : state.failed || !state.list?.length ? (
            <EmptyState
              compact
              text={t`没取到更新记录`}
              hint={t`可能是网络没通，或者这个版本的清单里还没有这一项。`}
              cta={{ label: t`重试`, onClick: load }}
            />
          ) : (
            <div className="max-h-[60vh] space-y-3 overflow-y-auto">
              {state.list.map((e) => (
                <div key={e.versionName} className="rounded-xl border border-slate-700/70 bg-panel p-3">
                  <div className="mb-1 flex items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-100">{e.versionName}</span>
                    {e.date && <span className="text-[11px] text-slate-500">{e.date}</span>}
                  </div>
                  <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-400">{entryText(e, lang)}</p>
                </div>
              ))}
            </div>
          )}
        </Sheet>
      )}
    </>
  );
}
