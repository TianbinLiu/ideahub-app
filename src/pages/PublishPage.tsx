// 合成完成后的编辑发布页：标题 / 分类 / 简介 / 封面 / 可见性 + 左侧成片预览。
//
// ★ 这一页有**两种模式**，判据只有一处：`draft.reviseOf`（见 types.DraftVideo.reviseOf）。
//     · 缺省 —— 全新发布，行为与从前一字不变；
//     · 有值 —— **回炉重做**：这条合成稿要去替换一条已发布作品的内容（同一个链接、
//       同一批播放/点赞/评论）。顶栏、主按钮、主按钮上那句话、以及壳字段的初值四处跟着换。
//   2026-08 曾有一种老的「回炉编辑」（把本次合成塞回既有作品的某一 P），随「发布即定稿」
//   一起删掉，两条理由是①观众零知情②它只写本地。2026-09-07 这一版把两条都堵上了：
//   版次下发 + 收藏者通知 + 确认卡当面报数；内容走 `PATCH` + `baseRevision` 乐观锁
//   （对不上 409，服务器上一个字都不写）。**分集（parts）不复活**。
//
// ★★ 失败路径**绝不调 `finishPublish`**：它会 `set({draft:null})` + `dropCutSession()` +
//   `retireWorkDraft()` 三件一起做 —— 替换没成功还调它，等于"既没换成、合成稿也没了"，
//   而那份合成稿里躺着真花过钱的卡组与成片。
import { badgeNote } from "../data/aigcLabel";
import Warn from "../components/Warn";
import { useEffect, useMemo, useRef, useState } from "react";
import PageHeader from "../components/PageHeader";
import { useLocation, useNavigate } from "react-router";
import { Trans, useLingui } from "@lingui/react/macro";
import ConfirmDialog from "../components/ConfirmDialog";
import InfoDialog from "../components/InfoDialog";
import { AGREEMENTS } from "../data/agreements";
import { CoverSection } from "../components/CoverPicker";
import HelpButton from "../components/guide/HelpButton";
import { useAutoGuide } from "../components/guide/useAutoGuide";
import AigcBadge from "../components/AigcBadge";
import VisibilityPicker from "../components/VisibilityPicker";
import SegmentPlayer from "../components/SegmentPlayer";
import TagInput from "../components/TagInput";
import { isArkAssetUrl } from "../ai/arkClient";
import { isMinimaxV2VideoUrl } from "../data/upstreamVideo";
import { addCards, createDeck, deckSynced, isGuest } from "../data/account";
import { getVideo, publishVideo, reviseVideo, type ReviseResult } from "../data/videos";
import { useVideosVersion } from "../hooks/useVideos";
import { showToast } from "../data/toast";
import { publishedExit, useStudio } from "../studio/studioStore";
import { useCut } from "../studio/cutStore";
import Sheet from "../components/Sheet";
import { CloseButton } from "../components/IconTapButton";
import { RecipeCast, RecipeExcludedNote, RecipeStoryboard, RecipeSummaryRow } from "../components/recipe/RecipeView";
import { markShareRecipe, pendingCanvasFor } from "../data/projects";
import { previewRecipe } from "../data/recipes";
import RemixRewardNote from "../components/recipe/RemixRewardNote";
import type { WorkflowRecipe } from "../data/recipe";
import { DEFAULT_VIDEO_CATEGORY, VIDEO_CATEGORIES, VIDEO_TAG_LEN, VIDEO_TAG_MAX, type Visibility, formatDuration, parseTags, revisionLabel, visibilityOf, visibilityWire } from "../types";

export default function PublishPage() {
  const navigate = useNavigate();
  const { t } = useLingui();
  // ★ 合并那一拍带过来的话。剪辑页合完立刻换路由，写进它自己的 err 一个字都显示不出来
  //   （本仓那格坑），所以走 navigate 的 state —— 这一屏是用户接下来唯一会看的。
  const loc = useLocation();
  const [mergeWarn, setMergeWarn] = useState(() => {
    const st = loc.state as { warn?: unknown } | null;
    return typeof st?.warn === "string" ? st.warn : "";
  });
  const draft = useStudio((s) => s.draft);
  const clearDraft = useStudio((s) => s.clearDraft);
  /**
   * 这条合好的成片还能不能回到合并之前接着剪（剪辑工程里留着源段才行，见 studioStore.reopenCut）。
   * 2026-09-30 之前合的老稿没有留底，那时这颗键不摆 —— 摆一颗按下去必被拒的键比不摆更糟。
   */
  const canReopenCut = useCut((s) => !!s.project?.merged?.sources.length) && !!draft?.merged;
  // ★ 标题 / 标签的初值读稿子（新稿子上它们是空的，行为与从前一样）：从这一页「回剪辑页改一改」时
  //   填好的几格会先写回稿子（见 backToCut），合完再回来才不用重新敲一遍
  const [title, setTitle] = useState(draft?.title ?? "");
  const [category, setCategory] = useState<string>(draft?.category ?? DEFAULT_VIDEO_CATEGORY);
  const [description, setDescription] = useState(draft?.description ?? "");
  const [cover, setCover] = useState(draft?.cover ?? "");
  const [tags, setTags] = useState<string[]>(draft?.tags ?? []);
  // 可见性默认公开：发布这个动作本身的意思就是"给人看"。
  // 想先自己留着的人可以在这里改，发完在作品编辑页也随时能改回来。
  const [visibility, setVisibility] = useState<Visibility>("public");
  /**
   * 「随片带上这套卡组」。★ **默认开**，不是默认关。
   *
   * ★★ 这颗开关 2026-08-31 加，是为了给作者一条**退出**的路，不是把功能关掉：
   *   新人最低成本的入口就是抄一套现成卡组接着改（「收入卡组」「做同款」都靠它），
   *   默认关等于事实上永远关，广场的冷启动池会当场空掉。
   *   但"我这条片子用了哪几张卡"确实是作者该有权决定的 —— 尤其是他用了自己家人
   *   的照片做真人卡的时候（那种卡的形象图服务端已经对别人扣下了，见
   *   types.Card.portraitWithheld，但连名字都不想给别人看的诉求同样成立）。
   */
  const [shareDeck, setShareDeck] = useState(true);
  const [err, setErr] = useState("");
  /** 发布途中的一句进度（存卡组要等网络，不说话就是"点了没反应"） */
  const [busy, setBusy] = useState("");
  /**
   * 作品发出去了、但**本片卡组没能存进工坊**。
   * ★ 单独一格而不是并进 err：这两件事的处置完全不同 —— err 是"没发成，改完再发"，
   *   这一格是"已经发成了，卡组要不要再试一次"，而且它必须给一条离开这一页的路。
   */
  const [deckIssue, setDeckIssue] = useState<{
    videoId: string;
    why: string;
    retry: () => Promise<string | null>;
  } | null>(null);
  /** 「放弃本次合成」的确认小窗。丢的是已经合成好的整条成片，一点就没太草率 */
  const [discardOpen, setDiscardOpen] = useState(false);
  /** AIGC 内容须知全文（data/agreements 唯一一份） */
  const [aigcOpen, setAigcOpen] = useState(false);
  useAutoGuide("publish", !!draft);

  // ── 回炉态 ──────────────────────────────────────────────
  const reviseOf = draft?.reviseOf ?? null;
  const version = useVideosVersion();
  /** 要被替换的那条作品（壳字段的初值从它来）。取不到（本机库里没有）时**照样能提交** ——
   *  真正的判据在服务端（作者 + baseRevision），这里拿不到只是初值退回合成稿自己的值 */
  const origin = useMemo(() => (reviseOf ? getVideo(reviseOf.videoId) : null), [reviseOf?.videoId, version]);
  /**
   * 替换失败那条页内横幅。★ 三样一起存：档（决定 amber/rose）、整句原话、以及这一档给哪几颗键。
   *   ⚠ **不与 `err` 合并**：err 是"没发成，改完再发"（表单校验），这一格是"服务器拒了/撞车了"，
   *     出路完全不同（重试 / 取回最新工程重来 / 只能知道了）。
   */
  const [reviseFail, setReviseFail] = useState<Extract<ReviseResult, { ok: false }> | null>(null);

  // ── 公开制作过程（2026-10-02，主人拍板：默认开、公开前先过一屏预览）──
  // recipe：组稿那一拍抓下的画布（data/projects 的待办）投出来的配方。null = 这条稿子没有可公开的制作过程
  //   （简约模式 / 捕获失败 / 换过设备 / 画布投不出来），那时这颗开关**根本不摆**；undefined = 还没读到（IndexedDB 异步）。
  // ★ 预览画的是瘦身**之前**的画布（帧还是本机地址，previewRecipe 允许），真公开的那份在留存工程那一拍从瘦身好的画布再投一次
  //   （projects.submit）—— 两份只差"画面地址"，段 / 卡 / 空位逐一相同（同一个 projectRecipe）。
  const [recipe, setRecipe] = useState<WorkflowRecipe | null | undefined>(undefined);
  const [shareRecipe, setShareRecipe] = useState(true);
  /** 「同时上架到模板市场」（工作流模板 = 上了架的公开配方，P2）：从属于 shareRecipe，缺省不勾（上货架是作者的主动选择） */
  const [listRecipe, setListRecipe] = useState(false);
  /** 预览抽屉开着；`gate` = 是「发布」键顶出来的（确认之后要接着发），不是链接点开看看 */
  const [recipeOpen, setRecipeOpen] = useState<{ gate: boolean } | null>(null);
  /** 预览看过了没有：第一次点「发布」先摆预览，之后再点直接发（看过一遍就够了，别每次都拦） */
  const recipeSeen = useRef(false);
  useEffect(() => {
    let on = true;
    void pendingCanvasFor(reviseOf).then((c) => {
      if (on) setRecipe(c ? previewRecipe(c) : null);
    });
    return () => {
      on = false;
    };
  }, [reviseOf?.videoId]);

  // 壳字段初值：回炉态一律**预填原作品的值**（不是新草稿的自动标题）——用户回炉是来换内容的，
  // 让他把标题简介再敲一遍是把"改内容"伪装成"发新片"。
  // ★ 只在"表单还是空白"时回填，避免覆盖用户已经输入的内容（同 EditPage 那条）。
  // ★ 可见性与标签**按 id 变化重置**，不用"空了才填"：它们的合法值里就有一个是默认值，
  //   "是不是空"分辨不出"还没改"与"用户选了这个"（EditPage 那条教训逐字同源）。
  useEffect(() => {
    if (!origin) return;
    setTitle((cur) => (cur ? cur : origin.title));
    setCategory((c) => (c !== DEFAULT_VIDEO_CATEGORY ? c : origin.category));
    setDescription((d) => (d ? d : origin.description));
    setCover((c) => (c ? c : origin.cover));
  }, [origin]);
  useEffect(() => {
    if (!origin) return;
    setVisibility(visibilityOf(origin));
    setTags(origin.tags ?? []);
    // 回炉：开关跟着原作品现在的状态走（作者关过就别替他重新打开）；没留存过配方的老作品按默认开
    setShareRecipe(origin.recipeState ? origin.recipeState.public : true);
    setListRecipe(origin.recipeState?.listed === true);
  }, [origin?.id]);

  /** 这一发要不要公开制作过程：开关 × 有东西可公开（`over` 给预览抽屉里那两颗键用，state 还来不及变） */
  const wantShare = (over?: { shareRecipe?: boolean }) => (over?.shareRecipe ?? shareRecipe) && !!recipe;
  /**
   * 主按钮：公开着而且还没看过预览 → 先摆预览（主人点名"公开前先过一屏"），确认之后接着发。
   * `over` 是预览抽屉里那两颗键传下来的（「这次不公开」要带着 shareRecipe:false 直接发，别让人再点一次）。
   */
  function primary(over?: { shareRecipe?: boolean }) {
    if (wantShare(over) && !recipeSeen.current) {
      setRecipeOpen({ gate: true });
      return;
    }
    if (reviseOf) void submitRevise(over);
    else void publish(over);
  }

  /**
   * 本页刚刚发布过（publish() 已经把去处发出去了）。
   * 两件事都靠它，缺一件都出过问题：
   *   ① 守卫别抢跳 —— 这个 effect **真的会在发布那一拍跑起来**：HashRouter 的路由切换
   *      走 startTransition（低优先级），而清稿经 useSyncExternalStore 是同步更新，
   *      React 会先用空 draft 把本页重画一遍并跑完 effect，路由那一拍才落地；
   *   ② 防连点 —— 正因为路由切换是低优先级，那颗「发布」按钮在跳走前还能再按一次，
   *      而 publishVideo 是同步落库的，两条一模一样的作品就这么出去了。
   */
  const publishedRef = useRef(false);
  /**
   * 这一页还挂着吗（回炉提交要传好几分钟，人完全可能先走开）。
   * ★ effect 体里重新置真：StrictMode 下 effect 会 mount → unmount → mount，只在 cleanup 置假的话 dev 里一挂上就是假的。
   */
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  /**
   * 草稿没了就别把人晾在这一页上 —— 但**去哪儿要看是怎么没的**（判据只在
   * studioStore.publishedExit 一处，铁律六）：发布收工留下的死页送回首页，
   * "直接输地址闯进来 / 热更新丢了状态"才回工坊。
   */
  const published = useStudio((s) => s.publishedWorkId);
  useEffect(() => {
    // ★ 游客进来时**不重定向**：这一页对游客整页换成「要正式账号」的说明（见下面 isGuest 那一支），
    //   重定向会把人送回工坊、那一句解释根本看不到（阶段 2 真机验收时抓到过）。
    if (draft || publishedRef.current || isGuest()) return;
    navigate(publishedExit() ?? "/studio", { replace: true });
  }, [draft, published, navigate]);

  /**
   * 游客不能发布作品（2026-11-29，App 转向 阶段 2；主人拍板：发布 / 社交 / 购买 / 跨设备要正式账号）。
   * ★ 为什么不只是把发布键灰掉：这一页整个就是"发布"这一个动作，摆一张填得完、点下去却必然
   *   403 GUEST_FORBIDDEN 的表单是骗人。整页换成说明 + 升级入口，草稿仍在（游客可以存本机）。
   * ★ 判据只有 data/account.isGuest()；升级入口回启动页的绑定窗口（同一个 AuthPanel / GuestUpgradePanel）。
   * ★ 排在 `if (!draft) return null` **之前**：游客哪怕手里没有草稿（直接输地址进来）也要读到这句解释。
   */
  if (isGuest()) {
    return (
      <div className="safe-top flex min-h-full flex-col">
        <PageHeader
          sticky
          onBack={() => navigate("/studio")}
          backLabel={t`返回工坊`}
          title={reviseOf ? t`回炉重做` : t`发布视频`}
        />
        <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-3 px-5 py-10 text-center">
          <div className="text-4xl" aria-hidden>🔒</div>
          <h2 className="text-base font-bold text-slate-100"><Trans>发布作品要正式账号</Trans></h2>
          <p className="text-xs leading-relaxed text-slate-400">
            <Trans>游客能玩大厅与对局、把草稿和卡片存本机。绑定邮箱或手机号之后，就能把作品发出去、让别人看到。</Trans>
          </p>
          <button
            onClick={() => navigate(`/start?upgrade=1&next=${encodeURIComponent("/studio")}`)}
            className="w-full rounded-xl bg-brand py-2.5 text-sm font-bold text-ink active:opacity-60"
          >
            <Trans>升级为正式账号</Trans>
          </button>
          <button onClick={() => navigate("/studio?lobby=1")} className="py-1 text-xs text-slate-400">
            <Trans>先回大厅玩</Trans>
          </button>
        </main>
      </div>
    );
  }

  if (!draft) return null;
  const total = draft.segments.reduce((s, x) => s + x.durationSec, 0);
  const segCount = draft.segments.length;
  const totalText = formatDuration(total);
  const originTitle = origin?.title || t`原作品`;
  const note = badgeNote();

  /**
   * 回炉提交：拿这份合成稿**替换**原作品的内容。
   *
   * ★★ 失败**绝不调 `finishPublish`**（见文件头那条 ★★）：合成稿原样留着，用户从个人页
   *   那条「剪到一半」横幅回来重试。也**不入待发队列** —— 队列里那份 `baseRevision` 会
   *   陈旧，自动重试必然 409，而且是在用户看不见的地方连着 409。
   * ★ `publishedRef` 只在**真成了**之后才置位：置早了失败时那颗键就永久禁着，
   *   而用户此刻最需要的就是再点一次。
   */
  async function submitRevise(over?: { shareRecipe?: boolean }) {
    if (!draft || !reviseOf || publishedRef.current || busy) return;
    if (!title.trim()) {
      setErr(t`先给视频起个标题`);
      return;
    }
    setErr("");
    setReviseFail(null);
    setBusy(t`正在替换…`);
    // 「公开制作过程」的选择先记进待办（要 await：与 retain 那边是对同一格的读改写），留存工程那一拍照它办
    await markShareRecipe(reviseOf.videoId, wantShare(over), listRecipe);
    // ★ 记下提交的是**哪一份**合成稿（2026-09-18，2.46 发版前复核抓到）：这一发要传好几分钟，人完全可能先回去
    //   打开了另一条草稿 / 另一份合成稿。回包之后 finishPublish 清的是**那一刻**的 draft、剪辑稿存档与 workDraftId ——
    //   不核对的话，删掉的是他后来打开的那一份。
    const submitted = useStudio.getState().draft;
    const submittedWork = useStudio.getState().workDraftId;
    const res = await reviseVideo(
      reviseOf.videoId,
      {
        ...draft,
        title: title.trim(),
        category,
        description: description.trim(),
        ...(tags.length > 0 ? { tags } : { tags: [] }),
        cover,
        // 本片卡组：那颗「随片带上这套卡」在回炉时**真的有效**（作者随时可以改主意不带卡组）。
        // ★★ 关掉时发的是**空卡组**（`{ name: "", cards: [] }`），不是 `deck: undefined`。
        //   `undefined` 会在序列化时整个键消失、服务端 zod strip 掉、`$set` 碰不到 deck ——
        //   库里那套旧卡组原样留着，而按钮上写着"别人看不到你用了哪几张卡"。
        //   一颗看着生效、实际什么都没做的开关，正是本仓点名的那种禁忌。
        //   服务端把「空卡组」翻成 `$unset deck`（见 branchVideo.controller 的 `clearDeck`）。
        // ★ 只在**这颗开关真的画出来了**的时候才发这一格（条件与下面那段 UI 逐字同源：
        //   `draft.deck?.cards.length`）。这一版没有卡组时一个字都不发 —— 那时用户没做过
        //   "不带卡组"这个决定，替他把原作品上的卡组撤下来是自作主张。
        ...(draft.deck?.cards.length
          ? { deck: shareDeck ? { name: t`《${title.trim()}》卡组`, cards: draft.deck.cards } : { name: "", cards: [] } }
          : {}),
        ...visibilityWire(visibility),
      },
      reviseOf.baseRevision,
    );
    const alive = aliveRef.current;
    if (alive) setBusy("");
    if (!res.ok) {
      // ★ 人已经走开了：这一页的失败卡他看不到 —— 用全局轻提示把那一整句原话说出去（合成稿原样留着，回来能重试）
      if (alive) setReviseFail(res);
      else showToast(res.why, 6000);
      return;
    }
    publishedRef.current = true;
    // ★ 回炉**不做**「同名卡组落进作者工坊」那一步（全新发布那条路才做）：`createDeck`
    //   按名字再建一条，回炉多半用的还是同一套卡 —— 用户的工坊里会多出一条同名卡组，
    //   而卡本身随作品的 deck 一起上行了（详情页「收入卡组」拿得到）。
    // ★ 只在合成稿还是提交的那一份时才收尾（见上面 submitted 的 ★）：换过了就一样都别动，他手上的是另一摊活
    //   （finishPublish 连工程草稿 workDraftId 一起退休，所以两样都要还是提交时那一份）
    const st = useStudio.getState();
    if (st.draft === submitted && st.workDraftId === submittedWork) st.finishPublish(res.videoId);
    const rev = revisionLabel(res.revision) ?? t`新的一版`;
    if (!alive) {
      // 人不在这一页了：别把他从正在看的页面拽走（HashRouter 的 navigate 在卸载后照样生效，CLAUDE.md 合成那一格）
      showToast(t`已替换。这条作品现在是${rev}，收藏过它的人会收到通知。`, 5000);
      return;
    }
    navigate(`/video/${res.videoId}`, {
      replace: true,
      // 成功要说一句"发生了什么"，而且要说在**结果所在的那一页**上（本 app 没有 toast）。
      // ★ 只说已知事实：版次是回包里的；"会收到通知的人"数拿不到就不提（不许拼一个数）
      // ★ 版次的说法与详情页那一行、个人页那颗角标**同一把尺**（types.revisionLabel，
      //   全仓一处）：revision 是"回炉过几次"，第一次回炉之后是第 2 版。三处印不同的数
      //   比不印更糟。这条路上 res.revision 一定 ≥ 1（回执自己校过 base+1），所以
      //   revisionLabel 不会是 null；`?? "新的一版"` 只是不让一句 UI 文案依赖那个推理。
      state: {
        banner: t`已替换。这条作品现在是${rev}，收藏过它的人会收到通知。`,
      },
    });
  }

  /** @param over 立刻要生效、还来不及经过 state 的字段（放弃确认卡里那条"先私密发出去"、预览抽屉里「这次不公开」用） */
  async function publish(over?: { visibility?: Visibility; shareRecipe?: boolean }) {
    if (!draft || publishedRef.current) return;
    if (!title.trim()) {
      setErr(t`先给视频起个标题`);
      return;
    }
    // 本片卡组定名（合成时聚合了素材/派生卡，名字要等最终标题定下来）
    const deck =
      shareDeck && draft.deck?.cards.length
        ? { name: t`《${title.trim()}》卡组`, cards: draft.deck.cards }
        : undefined;
    const item = publishVideo(
      {
        title: title.trim(),
        category,
        description: description.trim(),
        ...(tags.length > 0 ? { tags } : {}),
        cover,
        segments: draft.segments,
        branchTree: draft.branchTree,
        deck,
        merged: draft.merged,
        // 三档 → 两个字段，映射只有 types.visibilityWire 一处
        ...visibilityWire(over?.visibility ?? visibility),
        // 「按谁的流程做的同款」（组稿时从 flowStore.remixOf 折进稿子的）：这里是逐字段拼的发布体，不带就丢了
        ...(draft.remixOf ? { remixOf: draft.remixOf } : {}),
      },
      // 公开制作过程：不进发布体，盖进画布待办，留存工程那一拍顺手投成配方 PUT 上去（data/projects.submit）
      { shareRecipe: wantShare(over), listRecipe },
    );
    // ★ 作品已经落库了，从这一刻起不许再发第二条（下面要 await，窗口比原来长）
    publishedRef.current = true;

    // 同名卡组落进作者自己的创意工坊（派生场景卡先入账号卡库，卡组引用才不悬空）
    //
    // ★★ **要等结果，不能即发即忘**（2026-08-30 修）：原来这两句是同步调完就跳走。
    //   两条同步失败都是 `emitApiError` 静默的（全 app 没有任何地方监听它），于是
    //   用户看着「本片卡组」已经在工坊里，下次冷启动 `loadRemoteAssets` 拿服务端那份
    //   整体覆盖 —— 整组卡无声消失。而这批卡里可能有派生角色卡，一张的 3D 建模就是
    //   十几万 token（铁律八：钱花出去的失败必须响）。
    // ★ 失败也**不回滚、不拦着人走**：作品本身已经发出去了，把用户扣在这一页上更糟。
    //   这里只做两件事：如实说没存上、给一条"再试一次"的出路。
    if (deck) {
      setBusy(t`正在把本片卡组存进你的工坊…`);
      const r = await addCards(deck.cards);
      const d = createDeck(deck.name, deck.cards.map((c) => c.id));
      const deckOk = !!d && (await deckSynced(d.id));
      setBusy("");
      if (!r.synced || !deckOk) {
        setDeckIssue({
          videoId: item.id,
          why: r.reason || t`这组卡没能同步到服务器`,
          retry: async () => {
            const again = await addCards(deck.cards);
            if (!again.synced) return again.reason || t`还是没能同步到服务器`;
            const d2 = createDeck(deck.name, deck.cards.map((c) => c.id));
            return !d2 || !(await deckSynced(d2.id)) ? t`卡片存上了，卡组本身没建成` : null;
          },
        });
        return;
      }
    }
    finishAndGo(item.id);
  }

  /** 收工三件事（记下作品 + 清合成稿 + 退休在途草稿）收在 store 一处：
   *  顺序错一点，守卫就会抢在跳转前把人送去工坊（见 finishPublish 的 ★） */
  function finishAndGo(videoId: string) {
    useStudio.getState().finishPublish(videoId);
    navigate(`/video/${videoId}`, { replace: true });
  }

  /**
   * 「回剪辑页改一改」：在这一页看完成片，发现片段 / 配乐还想动 —— 回到合并之前接着剪，改完重新合一次。
   *
   * ★ 这一页填好的几格先写回稿子：表单只活在这个组件里，走开再回来就归零了，而人只是想去换一条配乐。
   * ★ 用 replace：这一格此刻对着的是一条**没合**的稿子，留在返回栈里的话，按返回会落到一个
   *   "发布一条还没合的片子"的页面上。
   */
  function backToCut() {
    if (!draft || publishedRef.current || busy) return;
    useStudio.setState({
      draft: { ...draft, title: title.trim(), category, description, cover, ...(tags.length > 0 ? { tags } : {}) },
    });
    if (!useStudio.getState().reopenCut()) {
      // 「回工作流」这条路不存在（组稿已清空流水线）：能回的是「我的 → 草稿」里自动存下的那条，简约模式不进草稿库（同 CutPage 那几句）
      setErr(t`这条成片回不到合成之前了：它没有留下合成前的片段。可以直接发布，或回「我的 → 草稿」打开草稿重做一条（简约模式没有草稿，只能重新创作）。`);
      return;
    }
    navigate("/cut", { replace: true });
  }

  return (
    <div className="min-h-full">
      {/* ★ safe-top 挂在 header 自己身上、不挂页面根：header 是 sticky top-0，
          安全区留白必须【在它内部】，否则它会滑到状态栏底下（ProfilePage 那条注释同理）。
          原来这三页压根没挂，顶栏文案直接压在状态栏上。 */}
      <PageHeader
        sticky
        onBack={() => navigate("/studio")}
        backLabel={t`返回工坊`}
        title={reviseOf ? t`回炉重做` : t`发布视频`}
        subtitle={t`${segCount} 段 · 共 ${totalText}`}
        right={<HelpButton tour="publish" />}
      />

      {/* ★★ 合并那一拍才知道、而剪辑页当场就 navigate 走的话（成片是哑的 / 稿子没存住 /
          音轨没取下来）—— 随导航带过来，这一屏是用户接下来唯一会看的（本仓那格坑：
          写进 store 的 err 活不过 reset() 与换路由）。可关掉：它是提醒不是错误。 */}
      {mergeWarn ? (
        <div className="mx-auto max-w-6xl px-4">
          <div className="flex items-start gap-2 rounded-lg border border-warn-500/40 bg-warn-500/10 px-3 py-2">
            <Warn className="flex-1 whitespace-pre-line">{mergeWarn}</Warn>
            <button
              onClick={() => setMergeWarn("")}
              aria-label={t`知道了`}
              className="flex-none rounded-full px-3 py-1.5 text-[11px] font-semibold text-warn-200 active:opacity-60"
            >
              <Trans>知道了</Trans>
            </button>
          </div>
        </div>
      ) : null}

      <main className="mx-auto grid max-w-6xl gap-6 px-4 py-5 lg:grid-cols-[1.2fr_1fr]">
        {/* 成片预览 —— 手机上排在表单**下面**（2026-10-30，UX 走查第 1 条：标题框原来在首屏之下；抖音发布页也是文案 / 封面在前）；
            宽屏仍在左栏 */}
        <div className="order-2 lg:order-1">
          <SegmentPlayer segments={draft.segments} cover={cover || draft.cover} frame="card" rate={1} overlay={null} onFull={null} />
          <div className="mt-2 text-center text-xs text-slate-500"><Trans>成片预览（各段按时间线依次播放）</Trans></div>
          {/* 看完成片还想动片段 / 配乐：回到合并之前接着剪（合并时源段留了底才有这条路，见 canReopenCut） */}
          {canReopenCut && (
            <div className="mt-2 text-center">
              <button
                onClick={backToCut}
                disabled={!!busy}
                className="rounded-full bg-panel px-3.5 py-1.5 text-xs text-slate-200 ring-1 ring-slate-700 disabled:opacity-40"
              >
                <Trans>↩ 回剪辑页改一改</Trans>
              </button>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                <Trans>片段、配乐还想调就回去接着剪，改完重新合一次（合成不花钱）。这一页填好的标题、简介和封面会留着。</Trans>
              </p>
            </div>
          )}
          {/* 每段的来历必须可见：真实 Seedance 影像还是首尾帧渐变回退。
              此前两者在预览里长得都"会动"，用户分不清哪些是真生成的 */}
          <div data-guide="publish-segments" className="mt-3 space-y-1.5">
            {draft.segments.map((sg, i) => (
              <div key={i} className="flex items-center gap-2 rounded-lg bg-panel/60 px-3 py-1.5 text-xs">
                <span className="flex-none text-slate-500"><Trans>第 {i + 1} 段</Trans></span>
                <span className="min-w-0 flex-1 truncate text-slate-300">{sg.title}</span>
                {/* 「✓ 真实影像」只在有别的段回退了时才标（Refactoring UI §2.4 弱化次要）：每一行都打绿勾，那一个 ⚠ 反而被淹掉 */}
                {sg.videoUrl ? (
                  draft.segments.every((s) => s.videoUrl) ? null : (
                    <span className="flex-none rounded-full bg-ok-500/15 px-2 py-0.5 text-ok-300">
                      <Trans>✓ 真实影像</Trans>
                    </span>
                  )
                ) : (
                  <span
                    className="flex-none rounded-full bg-warn-500/15 px-2 py-0.5 text-warn-300"
                    title={t`该段视频生成失败或处于演示模式，播放时用首尾帧渐变代替`}
                  >
                    <Trans>⚠ 没出成片 · 画面过渡代替</Trans>
                  </span>
                )}
              </div>
            ))}
          </div>
          {/* 2026-08-20 起成片出片即转存永久地址，这句只对"转存失败退回方舟直链"的少数段成立 ——
              无条件挂着就是对多数用户撒谎（他们的链接根本不会过期） */}
          {/* ★ 24 小时是方舟 TOS 链接的事实；MiniMax H3 的成片链接（isArkAssetUrl 也认它）有时效、但上游没说多久 —— 有 H3 链接的就不写小时数
              （2026-10-26 P2b 审核：与 data/videoJobs「MiniMax 不许出现编出来的小时数」同一条；两种混着时也不写，H3 那几段可能更早过期） */}
          {draft.segments.some((sg) => isArkAssetUrl(sg.videoUrl)) && (
            <div className="mt-2 text-center text-[11px] leading-relaxed text-slate-500">
              {draft.segments.some((sg) => isMinimaxV2VideoUrl(sg.videoUrl)) ? (
                <Trans>有片段还挂在临时链接上（有时效）——尽快发布，发布后会换成长期地址</Trans>
              ) : (
                <Trans>有片段还挂在临时链接上（约 24 小时有效）——尽快发布，发布后会换成长期地址</Trans>
              )}
            </div>
          )}
        </div>

        {/* 发布表单 */}
        <div className="order-1 space-y-5 lg:order-2">
          <div>
            <div className="mb-1.5 text-sm font-semibold text-slate-300"><Trans>标题 *</Trans></div>
            <input
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setErr("");
              }}
              maxLength={40}
              placeholder={t`给这支视频起个好名字`}
              className="w-full rounded-xl border border-slate-700 bg-panel px-3.5 py-2.5 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:border-brand"
            />
          </div>

          <div>
            <div className="mb-1.5 text-sm font-semibold text-slate-300"><Trans>分类</Trans></div>
            <div className="flex flex-wrap gap-2">
              {VIDEO_CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setCategory(c.id)}
                  className={`rounded-full px-3.5 py-1.5 text-xs ${
                    category === c.id ? "bg-brand font-semibold text-ink" : "bg-panel text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          {/* 话题标签：分区只有 6 个固定值，长尾内容没有落点，标签就是给它们准备的。
              上限与规范化都在 types 一处，与服务端 zod 逐字相等（那边有用例钉着） */}
          <div>
            <div className="mb-1.5 text-sm font-semibold text-slate-300"><Trans>话题标签</Trans></div>
            <TagInput
              tags={tags}
              onChange={setTags}
              max={VIDEO_TAG_MAX}
              maxLen={VIDEO_TAG_LEN}
              split={parseTags}
            />
          </div>

          <div>
            <div className="mb-1.5 text-sm font-semibold text-slate-300"><Trans>简介</Trans></div>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={5}
              maxLength={1000}
              className="w-full rounded-xl border border-slate-700 bg-panel px-3.5 py-2.5 text-sm leading-relaxed text-slate-100 outline-none focus:border-brand"
            />
          </div>

          <CoverSection cover={cover} onCover={setCover} segments={draft.segments} />

          <VisibilityPicker value={visibility} onChange={setVisibility} />

          {/* 公开制作过程（2026-10-02 主人拍板：默认开、公开前先过一屏预览）。只在这条稿子真有可公开的画布时才摆 ——
              简约模式 / 捕获失败 / 换过设备的稿子没有可公开的东西，摆一颗恒灰的开关是噪声（与下面卡组那颗同一条理由） */}
          {recipe && (
            <div data-guide="publish-recipe">
              <div className="mb-1.5 text-sm font-semibold text-slate-300"><Trans>制作过程</Trans></div>
              <button
                onClick={() => setShareRecipe((v) => !v)}
                className={`flex w-full items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-left ${
                  shareRecipe ? "border-brand/40 bg-brand/5" : "border-slate-700 bg-panel"
                }`}
              >
                <span className={`mt-0.5 flex-none text-base ${shareRecipe ? "text-brand" : "text-slate-500"}`}>
                  {shareRecipe ? "☑" : "☐"}
                </span>
                <span className="text-xs leading-relaxed text-slate-300">
                  <Trans>公开制作过程</Trans>
                  <span className="mt-0.5 block text-[11px] text-slate-500">
                    {shareRecipe
                      ? t`看到这条片子的人能点「查看制作过程」看每一段的剧情、档位、时长与卡组，并按这条流程做同款。你的原话、没选中的方案、圈选与导演台都不会给出去。`
                      : reviseOf && origin?.recipeState?.public
                        // ★ 回炉态要多说一句：关掉它，原作品上那份公开着的制作过程也会一并下线（服务端按版次判：旧配方配不上新一版）
                        ? t`别人只看得到成片，看不到它是怎么一段段做出来的。原作品上公开着的制作过程也会一并下线。`
                        : t`别人只看得到成片，看不到它是怎么一段段做出来的。`}
                  </span>
                </span>
              </button>
              {shareRecipe && (
                <button type="button" onClick={() => setRecipeOpen({ gate: false })} className="mt-1.5 text-xs text-brand underline underline-offset-2">
                  <Trans>看看别人会看到什么</Trans>
                </button>
              )}
              {/* 上架到模板市场（工作流模板，P2）：从属于上面那颗；只有公开着才摆（关了公开上架也无从谈起） */}
              {shareRecipe && (
                <button
                  onClick={() => setListRecipe((v) => !v)}
                  className={`mt-2 flex w-full items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-left ${
                    listRecipe ? "border-brand/40 bg-brand/5" : "border-slate-700 bg-panel"
                  }`}
                >
                  <span className={`mt-0.5 flex-none text-base ${listRecipe ? "text-brand" : "text-slate-500"}`}>{listRecipe ? "☑" : "☐"}</span>
                  <span className="text-xs leading-relaxed text-slate-300">
                    <Trans>同时上架到模板市场（工作流模板）</Trans>
                    <span className="mt-0.5 block text-[11px] text-slate-500">
                      {listRecipe
                        ? t`模板市场的「工作流」货架上会多一张卡，这条作品就是它的示例视频；别人从那儿点进来按这条流程做同款。随时能在编辑页下架。`
                        : t`不上货架：只有看到这条作品的人才会发现它的制作过程。`}
                    </span>
                  </span>
                </button>
              )}
              {visibility !== "private" && <RemixRewardNote className="mt-2" />}
            </div>
          )}
          {/* 同款奖励（P3b）：别人照着这条做同款不需要它公开制作过程（首页 / 详情页那颗「做同款」照着分段剧本就能做），
              所以没有制作过程可公开的稿子也说这一句。仅自己可见的没人看得到，不说。规则没到时这个组件什么都不画 */}
          {!recipe && visibility !== "private" && <RemixRewardNote />}

          {/* 随片带卡组：只在这条片子真的有卡组时才摆（没有卡组时摆一颗恒灰的开关是噪声） */}
          {!!draft.deck?.cards.length && (
            <div>
              <div className="mb-1.5 text-sm font-semibold text-slate-300"><Trans>这套卡组</Trans></div>
              <button
                onClick={() => setShareDeck((v) => !v)}
                className={`flex w-full items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-left ${
                  shareDeck ? "border-brand/40 bg-brand/5" : "border-slate-700 bg-panel"
                }`}
              >
                <span className={`mt-0.5 flex-none text-base ${shareDeck ? "text-brand" : "text-slate-500"}`}>
                  {shareDeck ? "☑" : "☐"}
                </span>
                <span className="text-xs leading-relaxed text-slate-300">
                  <Trans>随片带上这 {draft.deck.cards.length} 张卡</Trans>
                  <span className="mt-0.5 block text-[11px] text-slate-500">
                    {/* ★ 不带卡组也照样能「做同款」：flowStore.remakeNodesOf 照着分段剧本铺，卡组有才带（上面同款奖励那段注释同一个事实）。
                        2026-10-21 之前这里写着「也不能做同款」，说反了 —— 会让想被人复刻的作者为了这个去开卡组 */}
                    {shareDeck
                      ? t`看到这条片子的人能看到卡面与设定，也能「收入卡组」接着创作——这是别人找到你的主要方式。声明过真实人物的卡，形象图不会给出去。`
                      : reviseOf
                        // ★ 回炉态要多说一句：关掉它**会把原作品上那套卡组一起撤下来**
                        //   （服务端收到空卡组会 $unset deck）。不说的话用户以为只是"这一版不带"
                        ? t`别人看不到你用了哪几张卡，也拿不到这几张卡；「做同款」照样能用，只是照着分段剧本做、不带你的卡。原作品上那套卡组也会一并撤下。`
                        : t`别人看不到你用了哪几张卡，也拿不到这几张卡；「做同款」照样能用，只是照着分段剧本做、不带你的卡。`}
                  </span>
                </span>
              </button>
            </div>
          )}

          {/* ★★ 「付费解锁」这一档 2026-08-31 **下架**（主人拍板），别顺手加回来 ——
              先把结算做出来，再放开关。当时的事实（逐处核过）：
              ① `toVideoItem` 根本不映射 pricing（`ApiVideo` 里连这个键都没有，所以 TS
                 连"你忘了传"都提示不了）⇒ 发布之后**任何一次从服务端读回**这条作品都没有
                 定价 ⇒ `partPrice = 0`、`locked = false`，那把锁一次都不会出现；
              ② 就算把映射补上也只是一把**假锁**：远端模式 `spendTokens` 直接返回、一分不扣，
                 `creditAuthorAddon` 按显示名在本机 db 里找作者、必然找不到，`persist()`
                 是 no-op、purchases 从不上行，服务端**没有任何解锁/分账端点**，
                 `segments[].videoUrl` 对所有读得到这条作品的人原样返回；
              ③ 于是这颗开关的真实含义是"作者以为自己在收钱，实际一分没有，也没人被拦"。
                 生产库当时 7 条作品、标了付费的 0 条 —— 趁没人踩上去先收起来。
              ⇒ 要恢复它，先做服务端那一侧：解锁端点（扣费 + 落购买记录 + 给作者入账）、
                按购买态决定发不发 `segments[].videoUrl`、客户端购买态从服务端读。
              ★ 这个 `data-guide` 锚点留着：引导里那一步（tours 的「谁能看」）指着它。 */}
          {/* 没有可选项的东西不配一整节标题 + 卡片（Refactoring UI §2.5 标签只在必要时）：一句话说清现状就够 */}
          <p data-guide="publish-pricing" className="text-xs leading-relaxed text-slate-400">
            <Trans>目前所有作品都是<b className="font-semibold text-slate-200">免费观看</b>。付费解锁还没开放——等收款和分账真的通了再放出来，免得你以为在收钱、其实一分也到不了账。</Trans>
          </p>

          {/* ★ 错误行挂在**发布键这一侧**（2026-08-30 移）：用户按的是这颗键，而原来它
              画在最上面那个标题输入框底下 —— 定价那条整句拒绝报在两屏之外，
              在手机上等于没报（铁律八：报错要落在动作发生的地方）。 */}
          {err && (
            <div className="rounded-lg border border-danger-500/40 bg-danger-500/10 px-3 py-2 text-xs leading-relaxed text-danger-200">
              {err}
            </div>
          )}

          {/* 作品发出去了、卡组没存上：如实说 + 再试一次 + 一条离开的路（铁律八） */}
          {deckIssue && (
            <div className="rounded-xl border border-warn-500/40 bg-warn-500/10 px-3 py-2.5 text-xs leading-relaxed text-warn-100">
              <Trans><span className="font-bold">作品已经发布成功了</span>，但本片卡组没能存进你的工坊：{deckIssue.why}。<span className="text-warn-200/80">卡还在这台设备上，重试一次多半就好。</span></Trans>
              <div className="mt-2 flex gap-2">
                <button
                  onClick={() => {
                    setBusy(t`正在重试…`);
                    void deckIssue.retry().then((why) => {
                      setBusy("");
                      if (why) setDeckIssue({ ...deckIssue, why });
                      else finishAndGo(deckIssue.videoId);
                    });
                  }}
                  disabled={!!busy}
                  className="rounded-full bg-warn-400/90 px-3 py-1.5 text-[11px] font-bold text-ink disabled:opacity-40"
                >
                  {busy ? t`重试中…` : t`再试一次`}
                </button>
                <button
                  onClick={() => finishAndGo(deckIssue.videoId)}
                  className="rounded-full border border-warn-500/40 px-3 py-1.5 text-[11px] text-warn-100"
                >
                  <Trans>先去看作品</Trans>
                </button>
              </div>
            </div>
          )}

          {/* 回炉失败的页内横幅（非 toast）。★ 服务端那句话**原样显示**：付费/已下架/复核中
              那几档都是写给用户看的整句中文，这里再翻译一遍必然与服务端分叉（铁律六）。 */}
          {reviseFail && (
            <div
              className={`rounded-xl border px-3 py-2.5 text-xs leading-relaxed ${
                reviseFail.kind === "conflict"
                  ? "border-warn-500/40 bg-warn-500/10 text-warn-100"
                  : "border-danger-500/40 bg-danger-500/10 text-danger-200"
              }`}
            >
              {reviseFail.why}
              {/* ★★ 这一句**三档都要说**（2026-09-07 评审改）：这份合成稿是真花过钱的
                  （卡组最多 8 张 + 3D 建模 + 实时录的成片），而 blocked 那一档原来只有一句
                  原因加一颗「知道了」—— 用户此刻看得见的另一颗键是「不要了」。
                  不告诉他东西还在，等于把"稿子没丢"这件事藏起来。 */}
              <span className="block opacity-80"><Trans>合成稿还留在「我的」里，没有丢。</Trans></span>
              <div className="mt-2 flex flex-wrap gap-2">
                {reviseFail.kind === "conflict" && (
                  <button
                    onClick={() => {
                      // ★ 出路是「回编辑页取回最新工程重来」，**不是**「把我这一版另发成新作品」：
                      //   那颗键会拿一份全是永久 Cloudinary 地址的画布走发布路径，于是新旧两条
                      //   作品**逐字共享**同一批资产 —— 删掉任一条，另一条当场黑屏且零报错。
                      navigate(`/edit/${reviseOf?.videoId ?? ""}`);
                    }}
                    className="rounded-full bg-warn-400/90 px-3 py-1.5 text-[11px] font-bold text-ink"
                  >
                    <Trans>取回最新工程重来</Trans>
                  </button>
                )}
                {/* ★ blocked 也给一颗重试：服务端那三档里有两档**会自行解除**
                    （`REVISE_LOCKED` 是"有待处理的举报"，管理员处理完就没了；`REVISE_TAKEN_DOWN`
                    的下架也可能被撤销），而 `REVISE_PAID` 要作者自己去把定价改回免费 ——
                    三档都是"过一会儿/改个设置再来"，唯独不是"这条路永远走不通"。
                    ⛔ `stale-server`（这台服务器还不支持回炉）**不给**重试：那一档再点一万次
                    也是同一句话，摆一颗永远不会成的键比不摆更坏。 */}
                {(reviseFail.kind === "network" || reviseFail.kind === "blocked") && (
                  <button
                    onClick={() => void submitRevise()}
                    disabled={!!busy}
                    className="rounded-full bg-danger-400/90 px-3 py-1.5 text-[11px] font-bold text-ink disabled:opacity-40"
                  >
                    <Trans>重试</Trans>
                  </button>
                )}
                <button
                  onClick={() => setReviseFail(null)}
                  className="rounded-full border border-slate-600 px-3 py-1.5 text-[11px] text-slate-300"
                >
                  <Trans>知道了</Trans>
                </button>
              </div>
            </div>
          )}

          {/* 主按钮上方那一行：回炉态说清"这一下会动谁"；全新发布态说清"发完还能回炉" */}
          {reviseOf ? (
            <p className="rounded-lg border border-warn-500/40 bg-warn-500/10 px-3 py-2 text-xs leading-relaxed text-warn-200">
              <Trans>会替换《{originTitle}》的内容，链接不变。</Trans>
            </p>
          ) : (
            <p className="text-xs leading-relaxed text-slate-500"><Trans>发布后会留存这条片的工坊工程，之后可回炉重做。</Trans></p>
          )}

          {/* ★ 声明摆在主键**上面**（2026-10-23，《Refactoring UI》走查 §3.6 / §2.8）：人先读到自己要声明什么、再按发布；
              原来它在按钮下面，读起来像按完之后才告诉你的脚注。 */}
          {/* ★★ 内容声明。**恒开、不可关**，而且是**主动声明**不是默示同意（2026-08-30 改）。
              《人工智能生成合成内容标识办法》第十条要求用户"主动声明并使用服务提供者提供的
              标识功能进行标识"—— 原来这里是一句"发布即视为同意《AIGC 内容须知》"的脚注，
              那在法律上是**默示**，而且藏在按钮下面像免责声明，不像声明。
              ⚠ 不给关：本 app 的每一条作品都是 AI 生成的（画面要么是 Seedance 出的片、
                要么是两张 AI 设定帧之间的渐变），给一个永远不能选"否"的开关只是装样子，
                还会让人以为可以关掉。所以画成"已声明"的既成事实 + 说清楚都做了什么。
              ⚠ 2026-09-07 按事实改口：这一段原来写的是「成片**每一帧**的右下角带角标」。
                现在这一句与《AIGC 内容须知》二、《用户协议》五**同源**：这里取
                `aigcLabel.badgeNote()`，那两处取 `aigcLabel.badgeLegalClause()`，
                盖法（`aigcBadgeSpec()`）一改三处同一拍跟着变。⚠ 别再往任何一处抄字面 ——
                2026-09-08 评审就是在协议正文里抓到一句「逐帧写入」，而 `drawAigcBadge`
                当时已经全仓零调用点、`AigcBadge` 也从来没进过播放器。 */}
          <div className="rounded-xl border border-slate-700/70 bg-panel/60 px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <AigcBadge />
              <Trans>内容声明：本作品由 AI 生成</Trans>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
              {/* ★ 这句话必须与实际盖法同源（data/aigcLabel.badgeNote）：写死「每一帧」的那一版
                  在 2026-09-07 把盖法改成"起始画面 ≥2 秒"之后就成了假话（铁律八） */}
              <Trans>发布后会做三件事：{note}并按<button onClick={() => setAigcOpen(true)} className="text-brand">《AIGC 内容须知》</button>承担发布者责任。<span className="text-slate-500">这项声明不可关闭。</span></Trans>
            </p>
          </div>
          {/* ★ 主键吸底（2026-10-30，UX 走查第 1 条）：抖音发布页的「发布」就是底部那颗红键；原来它排在十几块内容之后、三四屏外。
              背景用实色 bg-ink（别加 backdrop-blur：会给 fixed 后代造包含块，见 CLAUDE.md 已知的坑） */}
          <div
            data-guide="publish-actions"
            className="sticky bottom-0 z-10 -mx-4 flex items-center gap-3 border-t border-slate-700/60 bg-ink px-4 pt-2.5"
            style={{ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom, 0px))" }}
          >
            <button
              onClick={() => primary()}
              disabled={!!busy || !!deckIssue}
              className="min-w-0 flex-1 rounded-xl bg-brand px-6 py-2.5 text-sm font-bold text-ink hover:brightness-110 disabled:opacity-40"
            >
              {busy || (reviseOf ? t`替换原作品` : t`发布`)}
            </button>
            <button
              onClick={() => setDiscardOpen(true)}
              disabled={!!busy || !!deckIssue}
              className="flex-none rounded-xl bg-panel px-4 py-2.5 text-sm text-slate-400 hover:text-slate-200 disabled:opacity-40"
            >
              <Trans>放弃本次合成</Trans>
            </button>
          </div>
        </div>
      </main>

      {aigcOpen && (
        <InfoDialog title={AGREEMENTS.aigc.title} onClose={() => setAigcOpen(false)}>
          {AGREEMENTS.aigc.body}
        </InfoDialog>
      )}

      {/* 「别人会看到这些」：公开制作过程的预览（三处共用的 RecipeView）。gate 为真时是发布键顶出来的，两颗键都接着发 */}
      {recipeOpen && recipe && (
        <Sheet onClose={() => setRecipeOpen(null)}>
          <div className="mb-3 flex items-center justify-between">
            <div className="text-sm font-bold text-slate-100"><Trans>别人会看到这些</Trans></div>
            <CloseButton chip="sm" size={13} align="end" onClick={() => setRecipeOpen(null)} />
          </div>
          <RecipeSummaryRow recipe={recipe} />
          <div className="mt-3">
            <RecipeStoryboard recipe={recipe} />
          </div>
          <div className="mt-3">
            <RecipeCast recipe={recipe} />
          </div>
          <div className="mt-3">
            <RecipeExcludedNote />
          </div>
          <div className="mt-4 flex gap-2">
            <button
              onClick={() => {
                const gate = recipeOpen.gate;
                setShareRecipe(false);
                setRecipeOpen(null);
                if (gate) primary({ shareRecipe: false });
              }}
              className="flex-1 rounded-xl bg-panel py-2.5 text-sm font-bold text-slate-200 ring-1 ring-slate-700"
            >
              {recipeOpen.gate ? t`这次不公开，直接发` : t`这次不公开`}
            </button>
            <button
              onClick={() => {
                const gate = recipeOpen.gate;
                recipeSeen.current = true;
                setRecipeOpen(null);
                if (gate) primary();
              }}
              className="flex-1 rounded-xl bg-brand py-2.5 text-sm font-bold text-ink"
            >
              {recipeOpen.gate ? (reviseOf ? t`就这样公开，替换原作品` : t`就这样公开，发布`) : t`好`}
            </button>
          </div>
        </Sheet>
      )}

      {discardOpen && (
        <ConfirmDialog
          title={t`放弃本次合成？`}
          confirmLabel={t`放弃`}
          danger
          onConfirm={() => {
            clearDraft();
            // ★ replace 而不是 push：草稿一丢，这一格就是死页 —— 用 push 的话那个守卫
            //   （同一拍就会跑）先把本格 replace 成 /studio，再叠一格 /studio 上去，
            //   用户得按两次返回才走得掉
            navigate("/studio", { replace: true });
          }}
          onClose={() => setDiscardOpen(false)}
        >
          {/* 只说已知事实：丢的是这条合成稿和填好的发布信息。各段素材/草稿丢没丢
              取决于上游存盘情况，这里不知道，就不许诺（DiscardFlowDialog 那条教训） */}
          <p>
            {reviseOf ? (
              <Trans>这条合成好的成片和填好的标题、简介会被丢掉，回到工坊。《{originTitle}》不受影响，还是现在这一版。</Trans>
            ) : (
              <Trans>这条合成好的成片和填好的标题、简介会被丢掉，回到工坊。</Trans>
            )}
          </p>
          {/* ★★ 第三条路（2026-08-30）：这一页原来只有"现在就定死"和"全丢掉"两个选项，
              而用户手上是一条**真金白银炼出来的成片** —— 它是一次性的（合成稿丢了就没了，
              要再有一条只能把每一段重炼一遍、再合并一次），而**可见性发布后随时能改**。
              两者的代价完全不对等。
              ⚠ 这一句原来写的是"发布即定稿" —— 2026-09-07 起不再成立（编辑页那颗「🛠 回炉重做」
                能换掉成片内容）。但**这条中间路的理由一个字没变**：回炉换的是内容，
                换不回这条已经合成好的成片，丢了还是得重炼。
              所以给一条中间路：先按「仅自己可见」发出去，人还在、片还在，什么时候想好了
              再去作品编辑页改成公开。⚠ 这不是"偷偷替他发布"：按钮上写清楚了这一下会做什么。 */}
          {/* ★★ 这条中间路**只在全新发布时成立**：回炉态下"先私密发出去"会走 publishVideo
              ——那是**另发一条新作品**，而用户此刻要的是替换原作品。两条作品会逐字共享
              同一批 Cloudinary 资产（服务端对非方舟 http 地址一律 kept 原样落库），
              删掉任一条另一条当场黑屏、零报错。所以回炉态整颗键不画。 */}
          {!reviseOf && (
          <button
            onClick={() => {
              setVisibility("private");
              setDiscardOpen(false);
              void publish({ visibility: "private" });
            }}
            // ★ 没标题就禁用，而不是"点了之后关掉弹层再在两屏之外报错"——
            //   那种失败方式用户读不出因果（发布键那条整句拒也是同一个理由挪的位置）
            disabled={!!busy || !title.trim()}
            className="mt-3 w-full rounded-xl border border-warn-500/40 bg-warn-500/10 px-3 py-2 text-left text-[11px] leading-relaxed text-warn-100 disabled:opacity-40"
          >
            <span className="font-bold"><Trans>还是先按「仅自己可见」发出去吧</Trans></span>
            <br />
            {title.trim()
              ? t`片子留住、不出现在任何人的首页；想好了再去作品编辑页改成公开。`
              : t`得先给它起个标题，才发得出去（关掉这张卡去填一个）。`}
          </button>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
