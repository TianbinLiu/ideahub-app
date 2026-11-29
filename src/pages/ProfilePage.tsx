// 创作者主页（对标 TikTok 个人页）。一套实现同时服务三个入口：
//
//   /me           我的主页 —— 多出 设置 / 钱包 / 草稿 / 卡片 / 卡组 / 收藏
//   /user/:userId 别人的主页（**正路**）—— 关注 + 分享主页
//   /u/:author    别人的主页（老路径，按展示名）—— 分享出去的链接、老包缓存、
//                 已经发出去的评论里都还带着它，必须继续能开
//
// ★★ 主页上那份作品列表**要真的去问服务端**（getUser + fetchAuthorWorks），不能只拿
//   `listVideos()` 去筛。远端模式下那份 cache 只有推荐流的前 30 条 —— 从搜索结果
//   点一个陌生人进来，筛出来必然是 0 条，页面就会显示「作品 0 / 获赞 0 / 播放 0」
//   加一句「TA 还没有发布作品」。那是**编出来的空状态**：真相是"App 从来没问过
//   服务器这个人的事"（铁律八）。所以下面把「在问」「问不到」「真的没有」画成
//   三种不同的样子，一种都不能省。
//   ⚠ **自己的主页同样如此**（2026-08-31 补）：这条规则原来只写在"别人"那一支上，
//   而 self 那一支无条件 `works = localWorks`、`worksKnown = true` —— 于是"我的作品"
//   实际是"全站最新 30 条里恰好是我的那几条"，平台上再发 30 条我的墙就空了，
//   页面还斩钉截铁地写「还没有发布作品」。公开作品还能从首页刷回来，
//   **「仅自己可见」在 app 内没有第二个入口**，而作品编辑页那颗软替代按钮
//   （见下面 visFilter 那段 ★）的全部前提正是"他之后找得回来"。
//   同一条规则的两个入口，漏一个就等于没有（铁律六）。
//
// ★ 不拆成两个组件：版式、统计口径、作品栅格三样必须永远一致（铁律六）。
//   拆开之后「获赞怎么算」「封面上放什么」就会各写一遍，改一处漏一处。
//
// 版式抄 TikTok 那套竖排居中：头像 → @账号 → 三连统计 → 动作按钮 → 简介 →
// 图标页签 → 3 列贴边栅格。旧版是左对齐的资料卡 + 文字页签，与首页的
// 短视频形态完全不搭，而且首页压根没有入口能走到"别人"的主页。
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Warn from "../components/Warn";
import { showToast } from "../data/toast";
import EmptyState, { type EmptyMascot } from "../components/EmptyState";
import { CloseButton } from "../components/IconTapButton";
import MagicBand from "../components/MagicBand";
import BlockButton from "../components/BlockButton";
import LangChip from "../components/LangChip";
import PageHeader from "../components/PageHeader";
import { takedownReasonText } from "../api/admin";
import HelpButton from "../components/guide/HelpButton";
import { useAutoGuide } from "../components/guide/useAutoGuide";
import Sheet from "../components/Sheet";
import DraftSheet from "../components/DraftSheet";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { Trans, useLingui } from "@lingui/react/macro";
import AigcBadge, { isAigcWork } from "../components/AigcBadge";
import SeedBadge from "../components/SeedBadge";
import Icon, { type IconName } from "../components/Icon";
import DeckCard from "../components/DeckCard";
import Avatar from "../components/Avatar";
import AuthPending from "../components/AuthPending";
import AvatarPicker from "../components/AvatarPicker";
import { copyText } from "../components/ShareSheet";
import {
  authorDisplayName,
  authorIdOfName,
  dropPendingPublish,
  fetchAuthorWorks,
  fetchVideoById,
  type VideoLookup,
  isMyAuthor,
  isSeedWork,
  listVideos,
  pendingErrorText,
  pendingPublishes,
  profileHref,
  publishUploadStatus,
  rememberAuthorId,
  remoteOn,
  retryPendingPublishes,
  type AuthorWorks,
} from "../data/videos";
import { getUser, ipRegionLabel, userDisplayName, type ApiUserProfile } from "../api/users";
import { activeLang } from "../i18n/switch";
import { MAX_DRAFTS, type WorkDraftMeta } from "../data/drafts";
import { useDrafts, useDraftsLoad } from "../hooks/useDrafts";
import { DraftsUnavailable, LocalStoreBanner } from "../components/LocalStoreIssue";
import { useLocalRetry } from "../hooks/useLocalRetry";
import { cardsLoadIssue,
  billingExempt,
  buyPlan,
  deckCoverOf,
  freeQuota,
  isGuest,
  isFollowing,
  myCards,
  payingNow,
  tierFreeOk,
  tierNamesFor,
  myDecks,
  buyWithPlay,
  sweepPlayPurchases,
  rechargeAddon,
  refreshRemoteWallet,
  toggleFollow,
  walletOf,
  type RechargeResult,
} from "../data/account";
import { blockedForGuest } from "../data/guestGate";
import { useIsLandscape } from "../hooks/useIsLandscape";
import { fetchOrder, fetchPayConfig, type PlayCatalogItem } from "../api/wallet";
import { PlayBilling, playBillingAvailable, type PlayProduct } from "../utils/playBilling";
import { API_ON } from "../api/client";
import { CHAT_TURN_TOKENS, IMAGE_TOKENS, PLANS, RECHARGE_PACKS, fmtTokens, perSecTokensOf, priceTag, tierOf } from "../data/economy";
import { notificationsState, refreshUnreadCount, subscribeNotifications } from "../data/notifications";
import { useAccountVersion, useAuthState, useCurrentUser } from "../hooks/useAccount";
import { useBackOr } from "../hooks/useBackOr";
import { useVideosVersion } from "../hooks/useVideos";
import { CARD_TYPE_COLORS, CARD_TYPE_LABELS, VideoItem, type Visibility, formatPlays, relativeTime, revisionLabel, videoCategoryLabel, visibilityOf } from "../types";
import { cutSession, cutSessionLoadIssue, dropCutSession, readyCutSession, subscribeCutSession } from "../data/cutSession";
import { useStudio } from "../studio/studioStore";
import { useCut } from "../studio/cutStore";
import { isFromLobby, useReturnToLobby } from "../studio/game/ui/lobbyEntryReturn";

type TabKey = "works" | "drafts" | "cards" | "decks" | "collects";

/**
 * sticky 顶栏（PageHeader sticky）在安全区之下占多高。页签要 sticky 到它下面，所以提成常量。
 * ★ 2026-10-21 改：原来写 2.75rem（44px，「h-11」那个年代的顶栏），而 PageHeader 2026-09-05 收口后是
 *   safe-top 的 10px + h-12 的 48px + border-b 的 1px = 59px —— 滚动时页签那一行有 15px（图标的上半截）钻到半透明顶栏底下。
 *   改 PageHeader 的高度要同时改这里。
 */
const HEADER_H = "calc(10px + 3rem + 1px)";

/** 陌生人主页的远端状态。★ 四件事分开记，页面才画得出四种不同的样子 */
interface Stranger {
  /** 还在问（问出结果之前不许下任何结论） */
  loading: boolean;
  profile: ApiUserProfile | null;
  /** 服务端明确说没有这个人（注销/id 不对） */
  missing: boolean;
  /** 这台服务器没有这个端点（判的是响应形状，不是状态码） */
  unsupported: boolean;
  /** 没问出结果的原因，直接给用户看；空串 = 没出错 */
  error: string;
  /** 他的作品（含"服务端认没认 author 参数"），null = 这一趟没问 */
  works: AuthorWorks | null;
}

const STRANGER_IDLE: Stranger = {
  loading: false,
  profile: null,
  missing: false,
  unsupported: false,
  error: "",
  works: null,
};

/**
 * 去服务端把这个人和他的作品取回来。
 *
 * ★ 资料与作品**一起发、分开判**：作品拉挂了不该把整页判成"查无此人"，
 *   反过来也一样。两条各有各的降级说法。
 * ★ 拿到资料就把「展示名 → userId」登记进去：关注打的是 /api/users/:id/follow，
 *   而本地 following 存的是作者名，不登记的话在陌生人主页点关注只会在本地亮一下
 *   （见 data/videos.rememberAuthorId）。
 */
function useStranger(userId: string | null, reloadKey: number): Stranger {
  const [s, setS] = useState<Stranger>(STRANGER_IDLE);
  useEffect(() => {
    if (!userId || !remoteOn()) {
      setS(STRANGER_IDLE);
      return;
    }
    let alive = true;
    setS({ ...STRANGER_IDLE, loading: true });
    void Promise.all([getUser(userId), fetchAuthorWorks(userId)]).then(([p, w]) => {
      if (!alive) return;
      if (p.status === "ok") rememberAuthorId(userDisplayName(p.user), p.user._id);
      setS({
        loading: false,
        profile: p.status === "ok" ? p.user : null,
        missing: p.status === "missing",
        unsupported: p.status === "unsupported",
        error: p.status === "failed" ? p.error : "",
        works: w,
      });
    });
    return () => {
      alive = false;
    };
  }, [userId, reloadKey]);
  return s;
}

export default function ProfilePage() {
  const { author: routeAuthor, userId: routeUserId } = useParams<{ author?: string; userId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const loc = useLocation();
  const navigate = useNavigate();
  const backOrHome = useBackOr("/");
  /**
   * 从大厅（App 转向 阶段 1）点「我的」进来的：返回键回大厅，而不是回上一页。
   * ★ 判据只有 studio/game/ui/lobbyEntryReturn 那一处；没从大厅进来时这一页一个像素都不变。
   */
  const fromLobby = isFromLobby();
  const backToLobby = useReturnToLobby();
  // 版本号订阅要在最前面：关注/收藏/钱包都是原地改对象，不订阅拿不到变更
  const accV = useAccountVersion();
  const videoV = useVideosVersion();
  const user = useCurrentUser();
  const auth = useAuthState();
  const drafts = useDrafts();  // ★ 草稿索引没读出来时 drafts 恒为空 —— 草稿页签先判它（data/drafts 的 loadIssue ★★）
  const draftsLoad = useDraftsLoad();
  const { t } = useLingui();
  /**
   * 横屏宽屏两栏（2026-11-29，App 转向 阶段 2）：左 = 资料卡（头像 / 统计 / 钱包 / 游客升级），
   * 右 = 页签 + 内容。判据只用 hooks/useIsLandscape（与方向锁同一套视口判据）；
   * 竖屏时所有布局条件类名都是空串，只有底边多让一个系统手势条。
   * ★★ 2026-11-29（底栏收窄）：这一页**没有底部 TabBar**（「我的」整支从底栏撤了，
   *   由大厅入口进来）。根不再减 `--tabbar-h`：横屏按满屏 100dvh 排、底边只让
   *   `env(safe-area-inset-bottom)`；竖屏根上同样补这条，免得最后一行压到手势条底下。
   */
  const land = useIsLandscape();
  /** 游客态（阶段 2）：横幅与受限入口都读它；判据只有 data/account.isGuest 一处 */
  const guest = isGuest();
  /** 打开启动页的「升级为正式账号」（绑定成功 = 沿用同一账号 id，见 api/auth.ts） */
  const goGuestUpgrade = () => navigate(`/start?upgrade=1&next=${encodeURIComponent(`${loc.pathname}${loc.search}`)}`);

  const [tab, setTab] = useState<TabKey>("works");
  /** 作品墙的可见性筛选（只对自己有意义）。判否定：老作品没有 visibility = 公开 */
  const [visFilter, setVisFilter] = useState<"all" | Visibility>("all");
  const [pickDraft, setPickDraft] = useState<WorkDraftMeta | null>(null);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [walletOpen, setWalletOpen] = useState(false);
  // 「去升级」（components/UpgradeLink）落到 `/me?wallet=1`：直接打开钱包抽屉（套餐与充值都在里面），再把这一格从地址栏抹掉 ——
  // 留着的话关了抽屉一刷新又弹出来。只对「我的」生效（别人的主页没有钱包）
  useEffect(() => {
    if (searchParams.get("wallet") !== "1") return;
    if (!routeAuthor && !routeUserId) setWalletOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete("wallet");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, routeAuthor, routeUserId]);
  const [followListOpen, setFollowListOpen] = useState(false);

  // /u/<我自己>、/user/<我自己的 id> 也走「我的」那套：同一个人不该因为从哪个入口
  // 进来就少半页功能。未登录时一律按"别人"处理，否则会把陌生人的主页顶成登录墙。
  const self =
    (!routeAuthor && !routeUserId) ||
    (!!user && ((!!routeUserId && routeUserId === user.id) || (!!routeAuthor && isMyAuthor(routeAuthor))));

  /**
   * 这个陌生人的 userId。
   * ★ 老路径 `/u/:展示名` 进来时先去登记处反查一次（列表映射时登记的）：查得到就
   *   升级成 id 那条路，于是老链接也能享受"真的去问服务端"。查不到只能按名字尽力而为
   *   —— 那种情况下页面必须说清楚"没能确认这是谁"，绝不假装作品是 0。
   */
  const strangerId = self ? null : (routeUserId ?? (routeAuthor ? authorIdOfName(routeAuthor) : null));
  /** 重试计数：远端失败时用户点「重试」，靠它重跑那个 effect */
  const [reloadKey, setReloadKey] = useState(0);
  const stranger = useStranger(strangerId, reloadKey);

  /** 链接里带过来的名字（profileHref 的 `?name=`）：只用来在问到服务端之前有个东西可显示 */
  const nameHint = searchParams.get("name") ?? routeAuthor ?? "";
  const display = self
    ? (user?.name ?? "")
    : stranger.profile
      ? userDisplayName(stranger.profile)
      : nameHint;
  /**
   * 画在屏幕上的那几个字（顶栏那一行大名、头像里的首字、分享出去的那句标题）。
   * **只翻**离线的「我」/「匿名」两个哨兵与三条演示作品的作者 —— 判据只有 videos.authorDisplayName 一处，
   * 远端模式（有 authorId）一律不翻。不接这一下的话，英文界面从首页点「Lightforge」进来，
   * 这一页顶上写的还是「光影铸造者」，同一个人两个名字。
   * ⚠ 身份一律仍用 `display` **原值**：筛作品（localWorks）、关注 / 取关、`/u/` 链接、Avatar 的取色、
   *   换头像都不许换成它 —— 换了就是照着一个库里不存在的名字去筛、去关注，而且零报错。
   * ⚠ 下面那行 `handle`（@ 那一行）**有意不接它**：@ 回答的是"别人要怎么 @ 我"，两边都问不到 username 时
   *   退回的是**链接里带过来的那个名字**（nameHint），与地址栏 `/u/…` 里那一串对得上。接成显示名的话，
   *   "有 profile、却没有 username"的远端陌生人，这一行会从链接里的名字悄悄变成服务端当前的昵称 ——
   *   那是与演示作品无关的一处**远端**行为变化（2026-09-17 复核退回）。
   */
  const shownName = self ? display : authorDisplayName(display, strangerId);
  const handle = self ? (user?.account ?? "") : (stranger.profile?.username ?? nameHint);
  /** 公开数字 UID。两边都可能没有：离线账号压根没有；老服务端/老缓存也不回 ——
   *  没有就整行不画（画 0 或画空是编的，铁律八），所以别给默认值 */
  const uidNum = (self ? user?.uid : stranger.profile?.uid) ?? null;
  /** UID 已复制的短暂反馈（1.5s 后自己退回；就算中途切去别人主页，1.5s 也把它冲干净了） */
  const copyUid = async () => {
    if (uidNum == null) return;
    try {
      await copyText(String(uidNum));
      showToast(t`UID 已复制`);
    } catch {
      /* 剪贴板都失败的话数字就在屏幕上，用户能看着抄，不值得为此弹错 */
    }
  };

  const videos = useMemo(() => listVideos(), [videoV]);
  /** 本地库里名字对得上的那些。远端问到了就不用它，问不到时它至少不是空白 */
  const localWorks = useMemo(
    () => videos.filter((v) => (self ? isMyAuthor(v.author) : !!display && v.author === display)),
    [videos, self, display],
  );
  /**
   * 自己那份作品，**也要真的去问服务端**（2026-08-31 修）。
   *
   * ★★ 为什么这条必须有：`self` 这一支原来只从 `listVideos()` 里筛，而远端模式下那份
   *   cache 的唯一来源是 `feed:"recommend", limit:30`（`videos.readyRemote`），
   *   `save()` 在远端模式还是 no-op、`feedCursor()` 至今零调用方 —— 所以"我的作品"
   *   实际等于**全站最新 30 条里恰好是我的那几条**。平台上（含我自己）再发 30 条，
   *   冷启动后我的作品墙就空了：上面那排可见性筛选芯片整排不画，页面斩钉截铁地写
   *   「还没有发布作品」，而服务端那份好好存着。公开作品还能从首页刷回来，
   *   **「仅自己可见」在 app 内再没有第二个入口** —— 那正是上面那段 ★ 里
   *   「藏起来 = 丢了」要防的事。全程零报错。
   * ★ 与别人那条走**同一处实现** `fetchAuthorWorks`（铁律六）：服务端 `readableFilter`
   *   的 `{author: user._id}` 分支本来就会把自己的 private/unlisted 一并返回。
   * ★ 上限 50 是服务端 listQuery 的硬顶（zod `max(50)`），不是我们挑的数。
   *   超过 50 条作品的人这里会看不全 —— 那要接 `nextCursor` 分页，不在这次改动里；
   *   **别把它悄悄截掉当没事**（下面 worksKnown 只在真拿到整页时才敢说"就这些"）。
   */
  const [myWorks, setMyWorks] = useState<AuthorWorks | null>(null);
  // ★★ `remoteOn()` 必须**进依赖**（实测踩到）：它答的是"配了 API_BASE **而且**服务端
  //   真的应答了"，而应答是 readyVideos() 之后的事 —— 挂载那一拍它还是 false。
  //   不进依赖的话这个 effect 只跑一次、当场早退，之后再没人重跑：页面永远停在
  //   「正在取你的作品…」。它在 videoV 变化引起的重渲染里翻成 true，effect 随之重跑。
  //   ⚠ 别改成直接依赖 videoV：那样点一次赞就重拉一遍作品列表。
  const remoteLive = remoteOn();
  useEffect(() => {
    if (!self || !remoteLive || !user?.id) {
      setMyWorks(null);
      return;
    }
    let alive = true;
    void fetchAuthorWorks(user.id, 50).then((w) => {
      if (alive) setMyWorks(w);
    });
    return () => {
      alive = false;
    };
  }, [self, remoteLive, user?.id, reloadKey]);
  /**
   * 自己的作品墙。★ 服务端那份**并上**本地那份，不是二选一：这一趟问完之后发布的
   *   作品（pushPublish 只写内存 cache）不在服务端回包里，二选一会让"刚发完就不见了"。
   *   失败方向是"多显示自己的东西"，而不是"把自己的东西藏起来"。
   */
  const myWall = useMemo(() => {
    const remote = myWorks?.status === "ok" ? myWorks.items : [];
    if (remote.length === 0) return localWorks;
    const seen = new Set(remote.map((v) => v.id));
    return [...remote, ...localWorks.filter((v) => !seen.has(v.id))].sort((a, b) => b.createdAt - a.createdAt);
  }, [myWorks, localWorks]);
  /** 远端那份到手了没（partial = 服务端没认 author 参数，只能算"刷到的那些"） */
  const remoteWorks =
    stranger.works && (stranger.works.status === "ok" || stranger.works.status === "partial")
      ? stranger.works.items
      : null;
  // ★ 服务端说了"这就是全部"（ok）时**以它为准**，哪怕是空的 —— 那才是事实。
  //   只有在没问到 / 问到的不完整（partial 且一条都没筛出来）时才退回本地那份，
  //   总比一片空白强，代价是页面必须说清楚"这不是全部"（见 StrangerWorks）。
  const works = self
    ? myWall
    : stranger.works?.status === "ok"
      ? stranger.works.items
      : remoteWorks && remoteWorks.length > 0
        ? remoteWorks
        : localWorks;
  /**
   * 这份作品列表**是不是权威的**。
   * ★ 只有它为真时，页面才敢说「TA 还没有发布作品」「获赞 0」这类话 ——
   *   否则那些数字是"我们没问到"，不是"他没有"。
   * ★ 离线模式也算权威：那时本地库就是这台设备的全部世界（也压根走不到一个
   *   "本地没有他任何作品"的陌生人主页——入口都是从本地那几条作品点进来的）。
   *   在那儿显示「—」只会把一个本来准确的数字变成问号。
   */
  //   ⚠ self 这一支原来是无条件 `true` —— 于是那份"全站最新 30 条里的我"被当成了
  //     权威列表，页面据此写「还没有发布作品」「作品 0」。判据必须是"服务端认账了吗"。
  const worksKnown = !remoteLive || (self ? myWorks?.status === "ok" : stranger.works?.status === "ok");
  /** 按可见性筛过的那份（只自己的墙用）。★ 判**否定**：老作品没有这个字段 = 公开 */
  const shownWorks = useMemo(
    () =>
      visFilter === "all" ? works : works.filter((v) => visibilityOf(v) === visFilter),
    [works, visFilter],
  );
  // accV 是必需的依赖，不是保险：collects 是原地 push/splice 的同一个数组，
  // 只写 user?.collects 的话取消收藏后这份 memo 永远不会重算
  const collectIds = useMemo(() => user?.collects ?? [], [user, accV]);
  /**
   * 收藏页：**按 id 逐条取回来**，不是在本机缓存里筛（2026-08-31 修）。
   *
   * ★★ 原来是 `videos.filter(...)`，而远端模式下 `videos` 只有推荐流前 30 条 ——
   *   于是收藏页显示的其实是「收藏 ∩ 首屏 30 条」，而页签上那个数用的是**同一个数组**，
   *   所以格子和数字**一致地缩水**：用户读到的不是"坏了"，是"我大概没收藏过那么多"，
   *   于是他不再把收藏当仓库用（这是作品墙那条坑的同族，同一天修）。
   * ★ 为什么按 id 而不是给服务端加一个 `feed=collected`：列表口径是
   *   `{visibility: {$ne:"private"}}`，**不认「凭链接可见」**；而按 id 那把尺认。
   *   走列表会让"别人发链接给我、我收藏了"的那些在收藏页永远看不到，且零报错。
   *   （服务端两把尺故意不一致，见 readableFilter 的 ★★。）
   */
  //
  // ★★ 结果**原样存四档**，不许压成"有 / 没有"（2026-08-31 当天补的教训）：
  //   `fetchVideoById` 回的是 ok / missing / failed / offline 四种，压成 null 之后
  //   "作者把它删了"与"我这会儿没网"就再也分不开 —— 弱网下打开收藏页，20 条全部超时，
  //   屏幕上会同时出现两句都不成立的话：「有 20 条收藏打不开了：作者可能把它删了」
  //   和「还没有收藏」。而服务端那 20 条好好活着。这正是本仓「编出来的空状态」那条铁律。
  const [collectMap, setCollectMap] = useState<Record<string, VideoLookup>>({});
  /** 手动重试用：网络回来之后依赖里没有任何值会变，不给这一颗就永远不重试 */
  const [collectTry, setCollectTry] = useState(0);
  useEffect(() => {
    // ★ 用 `tab` 不是 `activeTab`：后者要到下面几百行才声明（TDZ）。
    //   两者只在 tab 是非法值时不同，那时也不会等于 "collects"。
    if (!self || tab !== "collects" || collectIds.length === 0) return;
    let alive = true;
    void Promise.all(
      collectIds.map(async (id) => [id, await fetchVideoById(id)] as const),
    ).then((pairs) => {
      if (alive) setCollectMap(Object.fromEntries(pairs));
    });
    return () => {
      alive = false;
    };
  }, [self, tab, collectIds, collectTry]);
  const collects = useMemo(
    // 顺序跟着 collects 数组走（服务端给的是收藏时间倒序）；还没取到的先不画
    () =>
      collectIds
        .map((id) => collectMap[id])
        .filter((r): r is { status: "ok"; video: VideoItem } => r?.status === "ok")
        .map((r) => r.video),
    [collectIds, collectMap],
  );
  /** 服务端**明说没有**的那几条（作者删了 / 改成仅自己可见）—— 要说出来，别静默消失 */
  const collectGone = useMemo(
    () => collectIds.filter((id) => collectMap[id]?.status === "missing").length,
    [collectIds, collectMap],
  );
  /** 这一趟**没问出结果**的那几条（没网 / 超时 / 5xx）。与上面一条说的是完全不同的两件事 */
  const collectUnknown = useMemo(
    () => collectIds.filter((id) => { const st = collectMap[id]?.status; return st === "failed" || st === "offline"; }).length,
    [collectIds, collectMap],
  );
  // 别人的「卡组」页签：他发布的作品里随片带的素材卡组（VideoDeck 挂在作品上，
  // 不在账号库里，所以点开去的是那支作品——收卡的按钮在详情页）
  const workDecks = useMemo(
    () => works.filter((v) => v.deck && v.deck.cards.length > 0),
    [works],
  );

  // 换个人看时页签回到「作品」：停在上一个人的「卡组」上会让人以为这人只发过卡组。
  // ★ 依赖是**路由上的身份**而不是 display：display 会在资料到货那一拍从"链接里带的名字"
  //   变成"服务端的名字"，跟着它复位会把用户刚点开的页签又弹回去。
  useEffect(() => setTab("works"), [strangerId, routeAuthor, self]);

  // 铃铛上的红点。★ 不做 setInterval 轮询：后台/最小化的 WebView 会把定时器节流到
  //   几乎不跑，轮询既不生效又白耗电。改成"每次进这一页 + 每次 App 恢复"各问一次，
  //   而且 hidden 时直接不问（那一发看不见结果，还可能被推迟到恢复之后才真正发出）。
  const notif = useSyncExternalStore(subscribeNotifications, notificationsState);
  useEffect(() => {
    if (!self) return;
    const tick = () => {
      if (document.visibilityState === "hidden") return;
      void refreshUnreadCount();
    };
    // ★ 首次进页面**不看可见性**（与 NotificationsPage 同一条理由）：那一次不是轮询，
    //   是用户刚打开这一页。罩上 guard 的话，窗口恰好被判 hidden 时红点就不出现，
    //   而且要等到下一次 visibilitychange 才补 —— 用户看到的是"有人赞了我却没提示"。
    void refreshUnreadCount();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshUnreadCount();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", tick);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", tick);
    };
    // ★ 依赖写 user?.id 而不是 user：currentUser() 是**原地改**的同一个对象，
    //   但换个人登录时 id 会变，那时必须重问一次（否则红点还挂着上一个人的未读数）
  }, [self, user?.id]);
  const unread = self ? notif.unread : 0;

  // ★★★ enabled 必须是 `self && !!user`，与下面那个登录墙 return 的条件**互补**。
  //   坑在于：未登录访问 /me 时 `self` **就是 true**（没有路由参数即 self），
  //   而 hook 不能写在条件返回之后 —— 只写 `self` 的话，引导会**弹在登录墙上**：
  //   整屏变暗、锁死点击，五步讲一个界面上根本不存在的钱包和页签；走完还记成"看过了"，
  //   用户真正登录之后**再也不会自动看到**。登录墙挡得住 JSX，挡不住 hook。
  useAutoGuide("profile", self && !!user);

  /** 轻提示走全 app 唯一那份（data/toast）；留这个短名字只为少改调用点 */
  function flash(msg: string) {
    showToast(msg);
  }

  // ★ 会话还没水合完时**不要**摆"登录后可以…"那一屏：那句话是个结论（"你没登录"），
  //   而这一刻我们还不知道。用户刚冷启动就点进「我的」，看到的会是一次假登出。
  if (self && auth === "pending") {
    return <AuthPending className="safe-top min-h-[70vh]" />;
  }
  if (self && !user) {
    return (
      <EmptyState
        full
        icon="user"
        text={t`登录后可以创作视频、收藏卡片、管理卡组`}
        // 没登录也能换界面语言：设置页在 RequireAuth 后面，这一屏是未登录的人唯一找得到的入口之一
        hint={<LangChip />}
        cta={{ label: t`登录 / 注册`, to: "/login?next=/me", primary: true }}
      />
    );
  }

  const cards = self ? myCards() : [];
  const decks = self ? myDecks() : [];
  const wallet = self ? walletOf() : null;
  const planName = PLANS.find((p) => p.id === wallet?.planId)?.name ?? t`免费版`;
  const following = !self && isFollowing(display);
  const totalLikes = works.reduce((s, v) => s + v.likes, 0);
  const totalPlays = works.reduce((s, v) => s + v.plays, 0);

  // ★★ 数不出来的时候写「—」，**不写 0**。
  //   0 是一个结论（"这个人没有作品/没人赞过他"），而我们这一趟可能压根没问出结果 ——
  //   一个 48213 播放的创作者显示「获赞 0」不是克制，是骗人（铁律八）。
  const num = (n: number) => (worksKnown ? formatPlays(n) : "—");
  // ★ 「粉丝」这一栏原来是没有的：那时本地只能算出"我关注了没"这 0/1 两种值。
  //   现在 GET /api/users/:id 真的回了 followerCount，就照实显示；老服务端不返回时
  //   这一栏整个不出现（而不是显示 0）。
  const followers = stranger.profile?.followerCount;
  const stats: Array<{ label: string; value: string; onTap?: () => void }> = self
    ? [
        { label: t({ message: "关注", context: "主页统计栏：我关注了多少人（名词，点开是关注列表）" }), value: String(user!.following.length), onTap: () => setFollowListOpen(true) },
        { label: t`获赞`, value: formatPlays(totalLikes) },
        { label: t({ message: "播放", context: "主页统计栏：作品一共被播放了多少次（名词，不是播放键）" }), value: formatPlays(totalPlays) },
      ]
    : [
        ...(typeof followers === "number" ? [{ label: t`粉丝`, value: formatPlays(followers) }] : []),
        { label: t`作品`, value: worksKnown ? String(works.length) : "—" },
        { label: t`获赞`, value: num(totalLikes) },
        { label: t({ message: "播放", context: "主页统计栏：作品一共被播放了多少次（名词，不是播放键）" }), value: num(totalPlays) },
      ];

  const TAB_META: Record<TabKey, { icon: IconName; label: string; n: number }> = {
    works: { icon: "grid", label: t`作品`, n: works.length },
    // ★ 草稿用笔，不用锁（2026-10-21，调研第四节）：各家都把锁留给「只有你看得见」，草稿画成锁会让人以为是私密作品；
    //   锁仍是作品墙上「仅自己可见」那枚角标的图形
    drafts: { icon: "pen", label: t({ message: "草稿", context: "主页页签：我存下的那些草稿（名词，整个页签的名字；不是某一条的「草稿」状态角标）" }), n: drafts.length },
    cards: { icon: "card", label: t`卡片`, n: cards.length },
    decks: { icon: "cards", label: t`卡组`, n: self ? decks.length : workDecks.length },
    collects: { icon: "star", label: t({ message: "收藏", context: "主页页签：我收藏的作品（名词，不是收藏键）" }), n: collects.length },
  };
  // 我的页五个页签全列（空的那几个是创作入口，本身就有用）；
  // 别人的页只列真有东西的，否则点进去是个死胡同
  const tabKeys: TabKey[] = self
    ? ["works", "drafts", "cards", "decks", "collects"]
    : (["works", "decks"] as TabKey[]).filter((k) => k === "works" || TAB_META[k].n > 0);
  const activeTab = tabKeys.includes(tab) ? tab : "works";

  /**
   * 这一页**对外**的地址（分享 / 登录后回跳都用它）。
   * ★ 拿得到 userId 就发 id 那条：名字会改，改完之后老链接指向的是"一个叫这个名字的人"，
   *   而不是"这个人"。名字仍带在 `?name=` 里，只为让打开的人在问到服务端之前有东西可看。
   */
  const publicHref = (() => {
    const id = self ? user?.id : strangerId;
    if (id) return `/user/${encodeURIComponent(id)}${display ? `?name=${encodeURIComponent(display)}` : ""}`;
    return `/u/${encodeURIComponent(display)}`;
  })();

  function shareProfile() {
    const url = `${location.origin}${location.pathname}#${publicHref}`;
    if (navigator.share) {
      // ★ 标题用**显示名**：顶栏那行大名在英文界面下是 Lightforge，分享出去却写「光影铸造者」的话，
      //   同一个人在两处两个名字。链接不受影响 —— publicHref 上面已经按 display **原值**拼好了。
      // ⚠ 这个局部就叫 display 是**有意的**：msgid 里的占位符名字取自这个表达式，与首页头像键共用同一条
      //   「{display} 的主页」。换个名字等于白白多一条只有占位符不同的目录条目（同一句英文存两份）。
      const display = shownName;
      void navigator.share({ title: t`${display} 的主页`, url }).catch(() => {});
      return;
    }
    // 复制成功要给回执：没有提示的话"点了没反应"和"复制失败"在用户看来是同一件事
    void navigator.clipboard
      ?.writeText(url)
      .then(() => flash(t`已复制主页链接`))
      .catch(() => flash(t`复制失败，请手动分享`));
  }

  function onFollow() {
    // 还没水合完就先别把人送去登录页（见 hooks/useAccount 的 useAuthState）
    if (auth === "pending") {
      flash(t`正在确认登录状态…`);
      return;
    }
    if (!user) {
      // 回跳回**这一页**（含 ?name=），不是回一个按名字拼出来的地址
      navigate(`/login?next=${encodeURIComponent(`${loc.pathname}${loc.search}`)}`);
      return;
    }
    // 游客：关注是正式账号的能力（阶段 2 的统一提示卡 + 升级入口，见 data/guestGate）
    if (blockedForGuest("social", "follow")) return;
    toggleFollow(display);
    navigator.vibrate?.(10);
  }

  return (
    <div
      className={
        land
          ? // 横屏（阶段 2）：整页不滚，左资料栏 / 右页签内容各自滚。
            // 底栏收窄后按满屏 100dvh 排（原来减 --tabbar-h），底部安全区在两栏各自的 pb 上。
            "flex h-[100dvh] flex-col"
          : "min-h-full pb-[env(safe-area-inset-bottom,0px)]"
      }
    >
      {/* 顶栏：sticky 而不是随内容滚走——作品墙可以很长，返回和设置得一直够得着。
          ★ 自己的主页顶栏不写 @账号：底下的资料区已经把名字和 @账号都列了一遍，
            顶栏那一行等于把同一个信息说两遍。别人的主页保留 —— 作品墙一长就滚到看不见头像，
            那时候顶栏是唯一还能回答"这是谁的主页"的地方。
          ★ 分享出去的主页链接被人直接点开时 history 里没有"上一页"——退回首页而不是退出 App
            （判据只在 hooks/useBackOr 一处） */}
      <PageHeader
        sticky={!land}
        onBack={fromLobby ? backToLobby : self ? undefined : backOrHome}
        backLabel={fromLobby ? t`返回大厅` : undefined}
        title={self ? "" : `@${handle}`}
        titleClassName="text-base font-semibold text-slate-100"
        right={
          self ? (
            <div className="flex items-center">
              {/* 通知入口。★ 放这儿而不是底栏：2026-11-29 底栏收窄到只剩「首页 / 分区」，
                  这一页（/me）根本就没有底栏；铃铛 / 设置 / 客服都和它挤在顶栏这一排，
                  不为某一页单开一格（与 TabBar 同一段时间的判断：一件事只有一个入口）。 */}
              <HelpButton tour="profile" />
              {/* AI 客服入口：和铃铛、齿轮并排，同一 44px 热区规格 */}
              <Link to="/support" className="flex h-11 w-11 items-center justify-center text-slate-300" aria-label={t`AI 客服`}>
                <Icon name="headset" size={21} />
              </Link>
              <Link
                data-guide="profile-notify"
                to="/notifications"
                className="relative flex h-11 w-11 items-center justify-center text-slate-300"
                aria-label={unread > 0 ? t`消息（${unread} 条未读）` : t`消息`}
              >
                <Icon name="bell" size={21} filled={unread > 0} />
                {unread > 0 && (
                  // 只画一个点不写数字：未读上到两位数时数字会把 44px 热区撑破，
                  // 而"有几条"进了页面第一眼就看得到
                  <span className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-danger-500 ring-2 ring-ink" />
                )}
              </Link>
              <Link
                data-guide="profile-settings"
                to="/settings"
                /* 44px 是移动端热区下限，原来的 h-9 w-9（36px）在手机上要点两三次才中 */
                className="flex h-11 w-11 items-center justify-center text-slate-300"
                aria-label={t`设置`}
              >
                <Icon name="settings" size={21} />
              </Link>
            </div>
          ) : (
            <button
              onClick={shareProfile}
              aria-label={t`分享主页`}
              className="flex h-11 w-11 items-center justify-center text-slate-300"
            >
              <Icon name="share" size={21} />
            </button>
          )
        }
      />

      {/* ── 横屏两栏（阶段 2）：左资料 / 右内容；竖屏时这层不带任何布局类 ── */}
      <div className={land ? "flex min-h-0 flex-1" : ""}>
      {/* ── 资料区（居中竖排，TikTok 同构）────────────────────────────── */}
      {/* relative isolate：给 MagicBand 一个自己的层叠上下文，让它沉在头像与文字后面（它用 -z-10） */}
      <div
        className={
          land
            ? // ★ [&>*]:shrink-0 是必须的：横向两栏时左列是定高滚动容器（flex-col），
              //   子项默认 flex-shrink:1 —— 文字块会被压成 0 高（真机第一次验收就抓到名字/统计整段消失，
              //   只剩头像与游客横幅）。内容高 557 > 可视 234，本来就该滚。
              "relative isolate flex w-[320px] flex-none flex-col items-center overflow-y-auto border-r border-slate-700/50 px-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-1 [&>*]:shrink-0"
            : "relative isolate flex flex-col items-center px-5 pt-1"
        }
      >
        <MagicBand />
        <div className="relative">
          {self ? (
            // 点头像直接换：不用先钻进设置页。开的是选择器（官方看板娘 + 自定义），
            // 不再是直接弹系统相册 —— 新用户手里往往没有合适的图
            <button
              onClick={() => setAvatarOpen(true)}
              className="block rounded-full transition active:scale-95"
              aria-label={t`更换头像`}
            >
              <Avatar name={display} src={user!.avatar} size={land ? 64 : 92} />
              <span className="absolute bottom-0 right-0 flex h-7 w-7 items-center justify-center rounded-full border-2 border-ink bg-brand text-ink">
                <Icon name="plus" size={15} strokeWidth={2.5} />
              </span>
            </button>
          ) : (
            <>
              {/* ★ 用他**真的头像**。原来这里死写 `<Avatar name={display} />`（不传 src），
                  于是搜索结果里明明刚显示过他的头像，点进来却退回一个字母底 ——
                  头像在 Link 的那一跳里被丢掉了，用户会怀疑是不是进错了人。 */}
              <Avatar name={display} label={shownName} src={stranger.profile?.avatarUrl} size={land ? 64 : 92} />
              {/* 未关注时头像下挂一个 + —— 与首页右侧栏的关注反馈同款，
                  从头像点进来的人不用再去找按钮 */}
              {!following && (
                <button
                  onClick={onFollow}
                  aria-label={t({ message: "关注", context: "作者头像下那颗关注按钮（动作：关注这个人）" })}
                  className="absolute -bottom-2 left-1/2 flex h-7 w-7 -translate-x-1/2 items-center justify-center rounded-full border-2 border-ink bg-danger-500 text-white transition active:scale-90"
                >
                  <Icon name="plus" size={14} strokeWidth={3} />
                </button>
              )}
            </>
          )}
        </div>

        {/* ★ 名字还没问到时（老链接里连名字都没带）显示一个占位，别显示空白 —— 空白
            会让人以为页面坏了。真名到货后这一行会自己变成他的名字。 */}
        <div className="mt-3.5 max-w-full truncate text-lg font-bold text-slate-100">
          {shownName || (stranger.loading ? t`加载中…` : stranger.missing ? t`这个用户不存在` : t`未知用户`)}
        </div>
        {/* ★★ 这一行**一律是 username**（句柄），自己的主页和别人的主页同一条口径。
            上一版这里对自己人显示的是**昵称**、对别人显示的是 username —— 同一个位置
            两种含义，而且用户在别人主页上学到的"@ 他要打这一串"，回到自己主页就不成立了
            （仓库主人点名的那处不一致）。
            ⚠ 这里曾经反复过一轮：2026-08-11 有用户反馈"改完昵称，名字底下还挂着旧名字"，
            当时的结论是"这个 app 没有可公开展示的 handle 概念，摆着只会制造困惑"，
            于是换成了昵称。现在 handle 概念**真的有了**（@ 的令牌就是 username，
            见 utils/mention.ts），所以那句话的前提不再成立 —— 这一行现在回答的是
            "别人要怎么 @ 我"，不是"我叫什么"（我叫什么写在上面那一行，加粗那个）。
            ★ `handle` 自己的主页取 user.account（远端登录时它就是 username，
            见 data/account.toLocalUser），别人的取服务端那份 username；两边都问不到时
            才退回展示名 —— 不编。 */}
        <div className="mt-0.5 max-w-full truncate text-xs text-slate-500">@{handle || display}</div>

        {/* 游客身份横幅（2026-11-29，阶段 2）：主人点名"游客界面要有明确的升级入口"。
            ★ 只在自己主页、且身份确实是游客时出现（判据 isGuest() 一处）。
            ★ 文案说清两件事：现在能做什么、绑定之后多什么 —— 不写"游客受限"这种让人不知道少了什么的空话。 */}
        {self && guest && (
          <div
            data-guest-banner
            className={
              land
                ? "mt-2 flex w-full items-center gap-2 rounded-xl border border-brand/40 bg-brand/10 px-2.5 py-1.5 text-left"
                : "mt-3 w-full rounded-xl border border-brand/40 bg-brand/10 px-3 py-2.5 text-left"
            }
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-xs font-bold text-brand">
                <Icon name="user" size={13} />
                <Trans>游客身份</Trans>
              </div>
              <p className={`leading-relaxed text-slate-300 ${land ? "mt-0.5 text-[10px]" : "mt-1 text-[11px]"}`}>
                {land ? (
                  <Trans>只能浏览视频、存本机；开局 / 商店 / 券与 AI / 发布要正式账号。</Trans>
                ) : (
                  <Trans>只能浏览视频、把草稿和卡片存本机；开局游玩、生成内容、券与额度、发布作品、关注评论、充值购买都要正式账号。</Trans>
                )}
              </p>
            </div>
            <button
              onClick={goGuestUpgrade}
              className="flex-none rounded-lg bg-brand px-2.5 py-1.5 text-[11px] font-bold text-ink active:opacity-60"
            >
              <Trans>升级为正式账号</Trans>
            </button>
          </div>
        )}

        {/* 公开数字 UID：随机 9 位、与注册顺序无关（服务端 utils/uid.js 记着为什么不用顺序号）。
            回答的是"客服/搜索里怎么精确指到这个人"——搜索框输这串数字能直接命中。
            点按复制；没有 uid（离线账号、老服务端）就整行不出现，不画 0。 */}
        {uidNum != null && (
          <button
            onClick={copyUid}
            className="mt-1 flex items-center gap-1.5 text-[11px] tabular-nums text-slate-400 active:opacity-60"
          >
            <span>UID {uidNum}</span>
            {/* slate-400：11px 的小字（原来是 slate-700，对 ink 底约 1.6:1，比禁用的 slate-600 还暗；check-contrast 只查 600 所以漏了） */}
            <span className="text-slate-400"><Trans>点按复制</Trans></span>
          </button>
        )}

        {/* 统计：竖线分隔，数字大、标签小（TikTok 同款视觉层级）。
            ★ 别人的主页可能有四栏（多一个「粉丝」），每格得从 84px 收到 70px ——
              4×84=336 已经超过 375px 屏减去两侧 px-5 之后的 335px，会把最后一栏挤出屏幕。 */}
        <div data-guide="profile-stats" className="mt-3.5 flex items-stretch">
          {stats.map((s, i) => {
            const cell = stats.length > 3 ? "min-w-[70px]" : "min-w-[84px]";
            const body = (
              <>
                <span className="text-lg font-bold tabular-nums text-slate-100">{s.value}</span>
                <span className="mt-0.5 text-[11px] text-slate-500">{s.label}</span>
              </>
            );
            return (
              <div key={s.label} className="flex items-center">
                {i > 0 && <span className="h-6 w-px bg-slate-700/70" />}
                {s.onTap ? (
                  <button onClick={s.onTap} className={`flex ${cell} flex-col items-center px-2 active:opacity-60`}>
                    {body}
                  </button>
                ) : (
                  <span className={`flex ${cell} flex-col items-center px-2`}>{body}</span>
                )}
              </div>
            );
          })}
        </div>

        {/* 动作按钮。只放真能用的两个：TikTok 那颗「▾」在我们这没有任何可放的项，
            摆一个点了没反应的下拉比少一颗按钮更糟 */}
        <div className="mt-4 flex w-full max-w-[340px] gap-2">
          {self ? (
            <>
              <Link
                /* 直达编辑资料子页（设置页 2026-08-27 拆分后它不再住在 /settings 本页） */
                to="/settings/profile"
                className="flex h-10 flex-1 items-center justify-center rounded-xl bg-panel text-sm font-semibold text-slate-100 ring-1 ring-slate-700 active:scale-[.98]"
              >
                <Trans>编辑资料</Trans>
              </Link>
              <button
                onClick={shareProfile}
                className="flex h-10 flex-1 items-center justify-center rounded-xl bg-panel text-sm font-semibold text-slate-100 ring-1 ring-slate-700 active:scale-[.98]"
              >
                <Trans>分享主页</Trans>
              </button>
            </>
          ) : (
            <>
              <button
                onClick={onFollow}
                className={`flex h-10 flex-[1.4] items-center justify-center gap-1 rounded-xl text-sm font-bold transition active:scale-[.98] ${
                  following ? "bg-panel text-slate-300 ring-1 ring-slate-700" : "bg-brand text-ink"
                }`}
              >
                {following && <Icon name="check" size={15} strokeWidth={2.5} />}
                {following ? t`已关注` : t({ message: "关注", context: "作者头像下那颗关注按钮（动作：关注这个人）" })}
              </button>
              <button
                onClick={shareProfile}
                className="flex h-10 flex-1 items-center justify-center rounded-xl bg-panel text-sm font-semibold text-slate-100 ring-1 ring-slate-700 active:scale-[.98]"
              >
                <Trans>分享主页</Trans>
              </button>
            </>
          )}
        </div>
        {/* 别人的主页上能拉黑（2026-10-21）：原来拉黑只在作品详情页与评论里，从搜索点进一个人的主页反而找不到；
            上架 Google Play 也要求拉黑 / 举报在用户页上够得着。组件自己判登录与「是不是自己」，离线时也自己说清楚 */}
        {!self && strangerId && (
          <div className="mt-2 flex justify-center">
            <BlockButton userId={strangerId} userName={display} />
          </div>
        )}

        {/* 简介。★ 别人的 bio 现在**真的问得到**了（GET /api/users/:id 就带着它），
            不用再拿"从作品里算得出来的东西"去填那片空白。问不到（老服务端 / 没设过）
            时才退回那句从作品算出来的概览 —— 它是真的，只是没那么有用。 */}
        {self ? (
          <p className="mt-3.5 whitespace-pre-wrap text-center text-sm leading-relaxed text-slate-300">
            {/* 占位句是小字正文、不是装饰：slate-400（slate-600 对 ink 只有 2.50:1，2.63 发版后验证在 #/me 上量到；check-contrast 规则 B） */}
            {user!.bio || <span className="text-slate-400"><Trans>还没有简介——去设置里写一句吧</Trans></span>}
          </p>
        ) : stranger.profile?.bio ? (
          <p className="mt-3.5 whitespace-pre-wrap text-center text-sm leading-relaxed text-slate-300">
            {stranger.profile.bio}
          </p>
        ) : (
          works.length > 0 && (
            <p className="mt-3.5 text-center text-xs text-slate-500">
              <Trans>{[...new Set(works.map((w) => videoCategoryLabel(w.category)))].slice(0, 3).join(" · ")} · 最近更新 {relativeTime(works[0].createdAt)}</Trans>
            </p>
          )
        )}
        {/* IP 属地（2026-10-30，《互联网用户账号信息管理规定》第十二条：账号信息页面展示 IP 归属地；境内到省、境外到国家 / 地区是行业做法）。
            服务端算、这里只画；老服务端 / 没算过时字段没有，整行不画 —— 别编一个 */}
        {(() => {
          const r = self ? user?.ipRegion : stranger.profile?.ipRegion;
          return r ? (
            <p className="mt-1.5 text-center text-[11px] text-slate-500">
              <Trans>IP 属地：{ipRegionLabel(r, activeLang())}</Trans>
            </p>
          ) : null;
        })()}

        {/* token 钱包：生成视频/解锁付费内容的通货。套餐额度优先扣，add-on（直充 / 新人额度 / 创作收益）不过期。
            ★ 入口按 `self` 显示而**不是** `wallet &&`：远端模式下 walletOf() 在
              /api/me/wallet 那一发请求失败时就一直是 null（refreshRemoteWallet 把错误吞进
              无人监听的 emitApiError），于是弱网下冷启动一次失败 = 整个会话看不到余额、
              也点不到充值，界面上还看不出出过错。而唯一的重试入口恰恰在抽屉里，
              抽屉又因为 wallet 为 null 挂载不了——死锁。
              现在余额读不到时按钮照样在，点开就会重新拉一次（WalletSheet 的 effect）。 */}
        {self && (
          <button
            data-guide="profile-wallet"
            onClick={() => {
              // 游客（2026-11-29 主人：「不给券和 AI 额度」）：钱包里没有可看的东西 ——
              // 不给数字、也不开一个只有 0 的抽屉，点它给那张统一的升级卡（"升级后可用"）。
              // ★ 判据仍只有 blockedForGuest / guestAllows 一处。
              if (blockedForGuest("wallet")) return;
              setWalletOpen(true);
            }}
            className="mt-4 flex w-full items-center gap-3 rounded-xl border border-slate-700/70 bg-panel px-3.5 py-2.5 text-left"
          >
            <span className="text-xl">{guest ? "🔒" : "⚡"}</span>
            <div className="min-w-0 flex-1">
              {guest ? (
                /* 游客（2026-11-29 收紧）：没有额度、没有钱包 —— 摆一个 0 或"读取中"都是在许诺
                   不存在的东西。只说两句：你没有它、升级之后才有。 */
                <>
                  <div className="text-sm font-bold text-slate-100">
                    <Trans>游客没有 token 额度</Trans>
                  </div>
                  <div className="text-[11px] leading-relaxed text-slate-500">
                    <Trans>升级为正式账号后才有额度、充值与商店</Trans>
                  </div>
                </>
              ) : billingExempt() ? (
                /* ★★ 管理员不摆余额数字：服务端对 admin 不扣费（wallet.debit 放行），
                     镜像里的数字不会因为他用 AI 而动，摆出来等于暗示"这是一份会消耗的
                     真额度"。∞ 也不许是另一个方向的谎 —— 下面那行小字必须把
                     「免扣费 + 用量照记（admin_free 流水）」如实说全（铁律五、八）。
                     判据只用 data/account 的 billingExempt() 这一处（铁律六）；
                     它缺省为 false，老服务端/离线模式下这里就是普通用户那支，不崩（铁律七）。 */
                <>
                  <div className="text-sm font-bold text-slate-100">
                    ∞ <span className="text-xs font-normal text-slate-500">token</span>
                    {/* 套餐名的位置给「管理员」：他没有套餐档位，留着"免费版"三个字
                        反而是错的（他既不是免费版，也不受任何档位门禁约束） */}
                    <span className="ml-1.5 rounded bg-brand/20 px-1.5 py-0.5 text-[9px] font-normal text-brand">
                      <Trans>管理员</Trans>
                    </span>
                  </div>
                  {/* 「无需充值」写在这行，正好挨着右边那颗充值按钮 —— 入口照常保留
                      （测支付流程要用），但必须说清点它不是为了给自己续费 */}
                  <div className="text-[11px] leading-relaxed text-slate-500">
                    <Trans>AI 生成免扣费，无需充值；用量服务端照记</Trans>
                  </div>
                </>
              ) : (
                <>
                  <div className="text-sm font-bold tabular-nums text-slate-100">
                    {wallet ? (
                      <>
                        {fmtTokens(wallet.plan + wallet.addon)}{" "}
                        <span className="text-xs font-normal text-slate-500">token</span>
                      </>
                    ) : (
                      t`余额读取中…`
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {wallet ? (
                      <>
                        <Trans>套餐 {fmtTokens(wallet.plan)} · 直充 {fmtTokens(wallet.addon)} · {planName}</Trans>
                      </>
                    ) : (
                      t`点开重试`
                    )}
                  </div>
                </>
              )}
            </div>
            {/* 退成次级键（2026-10-30，UX 走查第 4 条）：个人页首屏唯一的实底键不该是「充值」，创作与草稿才是这一页的主事 */}
            <span className="rounded-full bg-panel px-3 py-1.5 text-xs font-semibold text-slate-100 ring-1 ring-slate-700"><Trans>充值 / 套餐</Trans></span>
          </button>
        )}
        {/* ★ token 是什么、一下大约花多少（2026-10-30，UX 走查第 18 条）：App 里从没解释过这个词。三个数都从 economy 现取
            （与真扣同一处），别抄字面量；可灵 / 即梦都有一页「积分怎么算」，我们先给一行 */}
        {self && !billingExempt() && (
          <p className="mt-1.5 px-1 text-[11px] leading-relaxed text-slate-500">
            <Trans>
              token 是 App 里唯一的计量单位：问一次 AI 客服 {priceTag(CHAT_TURN_TOKENS)}，画一张画面约 {priceTag(IMAGE_TOKENS)}，高清出 5 秒片约{" "}
              {priceTag(perSecTokensOf(tierOf("hd")) * 5)}。按钮上的 ⚡ 就是这一下要花的数。
            </Trans>
          </p>
        )}
      </div>

      {/* ── 右栏（横屏）：页签 + 内容自己滚 ── */}
      <div className={land ? "flex min-h-0 flex-1 flex-col" : ""}>
      {/* ── 页签：图标 + 计数，图标下面一行 10px 的名字，sticky 在顶栏正下方 ──────
          ★ 2026-10-14（CSCI 187 UX 课的「可扫视」）：原来只有图标（TikTok 同款），但五枚里草稿是把锁、卡片与卡组两枚长得几乎一样，
            新用户认不出哪格是哪格；名字写出来之后 aria-label 照留（读屏念的还是它） */}
      <div
        data-guide="profile-tabs"
        className={`${land ? "" : "sticky "}z-10 mt-4 flex border-b border-slate-700/60 bg-ink`}
        style={land ? undefined : { top: `calc(env(safe-area-inset-top, 0px) + ${HEADER_H})` }}
      >
        {tabKeys.map((k) => {
          const m = TAB_META[k];
          const on = k === activeTab;
          return (
            <button
              key={k}
              // ★ 锚点按 key 生成、**不按下标**：下标那种写法在页签数量变化时会指到别人身上
              //   （本人五格、别人两格）
              data-guide={`profile-tab-${k}`}
              onClick={() => setTab(k)}
              aria-label={m.label}
              title={m.label}
              className={`relative flex min-h-[48px] flex-1 flex-col items-center justify-center gap-0.5 py-1 transition ${
                on ? "text-slate-100" : "text-slate-500"
              }`}
            >
              <span className="flex items-center gap-1">
                <Icon name={m.icon} size={20} filled={on && k === "collects"} />
                {m.n > 0 && <span className="text-[11px] tabular-nums">{m.n}</span>}
              </span>
              <span className="text-[10px] leading-none">{m.label}</span>
              {on && <span className="absolute inset-x-[28%] bottom-0 h-0.5 rounded-full bg-slate-100" />}
            </button>
          );
        })}
      </div>

      <div className={land ? "min-h-0 flex-1 overflow-y-auto pb-[calc(1rem+env(safe-area-inset-bottom,0px))]" : "pb-6"}>
        {/* ★ 没传上去的作品必须在这儿露头。远端模式下 videos 的 save() 直接 return
            （作品只活在内存里），发布失败又只进了一个看不见的队列 —— 于是用户的表现是
            「辛苦几十分钟的作品过一会儿自己没了」。失败可以，但要响且局部（铁律八）。 */}
        {activeTab === "works" && self && <PendingBanner />}
        {activeTab === "works" && self && <CutSessionBanner />}
        {/* ★★ 「公开 / 仅自己可见」筛选（2026-08-30）。这不是锦上添花，是**另一处修复的前提**：
            作品编辑页那颗「改成仅自己可见就好」的软替代按钮（用来劝住"只是不想被人看见
            就把作品删了"的人）要成立，前提是他之后**找得回来**那些藏起来的作品。
            改完就从列表里消失、再也没有入口的话，用户只会得出"藏起来 = 丢了"，
            下次直接选删除 —— 那颗按钮就白做了。
            ★ 只在**自己**的主页出现：别人的墙上本来就看不到 private 的作品。
            ★ 一条 private 都没有时**不画**这一排：没有可筛的东西时，筛选器只是噪声。 */}
        {activeTab === "works" && self && works.some((v) => visibilityOf(v) !== "public") && (
          // px-3：页面根没有左右内边距（作品墙要贴边），这一排不补就贴着屏幕边缘（横幅那几条用的是 mx-3，同一个数）
          <div className="mb-2.5 flex flex-wrap gap-1.5 px-3">
            {([
              ["all", t`全部 ${works.length}`],
              ["public", t`公开 ${works.filter((v) => visibilityOf(v) === "public").length}`],
              ["unlisted", t`凭链接 ${works.filter((v) => visibilityOf(v) === "unlisted").length}`],
              ["private", t`仅自己可见 ${works.filter((v) => visibilityOf(v) === "private").length}`],
            ] as const)
              // 一档都没有的就不摆（三个 chip 里两个是 0 只是噪声）
              .filter(([k]) => k === "all" || works.some((v) => visibilityOf(v) === k))
              .map(([k, label]) => (
              <button
                key={k}
                onClick={() => setVisFilter(k)}
                className={`rounded-full px-3 py-1 text-[11px] ${
                  visFilter === k ? "bg-brand font-semibold text-ink" : "bg-panel text-slate-300"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {activeTab === "works" &&
          (self ? (
            shownWorks.length ? (
              <WorkGrid items={shownWorks} />
            ) : visFilter === "private" ? (
              <Empty text={t`没有仅自己可见的作品`} mascot="wonder" />
            ) : worksKnown ? (
              <Empty text={t`还没有发布作品`} cta={t`去创作`} to="/create" mascot="nap" />
            ) : (
              // ★ 没问到就**不许**说"还没有发布作品"（铁律八）：那句话会让人以为作品没了，
              //   而"仅自己可见"的那些在 app 里没有第二个入口
              <Empty
                loading={myWorks?.status !== "failed"}
                text={myWorks?.status === "failed" ? t`没能取到你的作品：${myWorks.error}` : t`正在取你的作品…`}
              />
            )
          ) : (
            <StrangerWorks
              stranger={stranger}
              works={works}
              worksKnown={worksKnown}
              hasId={!!strangerId}
              onRetry={() => setReloadKey((n) => n + 1)}
            />
          ))}

        {/* 草稿：还没发布的半成品。点一张先问用哪个模式打开——同一份内容，
            工坊是 3D 桌面上的节点树，工作流是逐段流水线，两个入口都能接着干。
            2026-08-29 加了独立草稿箱页（/drafts，主人点名）：这里保留缩略网格当快捷入口，
            大卡片、容量、重命名等完整管理在那一页 */}
        {/* ★ 草稿索引没读出来（drafts.loadIssue）：先说这件事，别对着一次读失败画「还没有草稿」 */}
        {activeTab === "drafts" && draftsLoad.issue && (
          <DraftsUnavailable retrying={draftsLoad.retrying} onRetry={draftsLoad.retry} />
        )}
        {activeTab === "drafts" && !draftsLoad.issue && drafts.length > 0 && (
          <Link to="/drafts" className="flex items-center justify-between px-3 py-2 text-xs text-slate-400">
            <span><Trans>共 {drafts.length} 条（上限 {MAX_DRAFTS}，超了会从最旧的清起）</Trans></span>
            <span className="text-brand"><Trans>草稿箱整页 ›</Trans></span>
          </Link>
        )}
        {activeTab === "drafts" &&
          !draftsLoad.issue &&
          (drafts.length ? (
            <div className="grid grid-cols-3 gap-[2px]">
              {drafts.map((d) => (
                <button key={d.id} onClick={() => setPickDraft(d)} className="relative block bg-panel text-left">
                  {d.thumb ? (
                    <img src={d.thumb} alt="" className="aspect-[3/4] w-full object-cover" loading="lazy" />
                  ) : (
                    <div className="flex aspect-[3/4] w-full items-center justify-center bg-slate-800 text-2xl">🎬</div>
                  )}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent px-1.5 pb-1 pt-5">
                    {/* 草稿必须带标题：它们常常共用同一批帧，只看封面分不出是哪条 */}
                    <div className="truncate text-[11px] font-medium text-white">{d.title}</div>
                    <div className="text-[10px] text-slate-300">
                      <Trans>已出片 {d.doneCount}/{d.segCount}</Trans>
                    </div>
                  </div>
                  {/* ★ 这里原来写的是「仅自己可见」——和已发布作品的可见性设置**是同一个词**，
                      于是用户以为自己有一条设成私密的作品，跑去找哪儿能改（真事，2026-08-10）。
                      草稿的"没人看得到"是它还没发布，不是一个可切换的选项，用词必须分开。
                      图形同理（2026-10-21）：这里也用笔、不用锁 —— 锁只留给作品墙上「仅自己可见」那枚角标，与页签那支笔一致 */}
                  <span className="absolute left-1 top-1 flex items-center gap-0.5 rounded bg-black/65 px-1 py-0.5 text-[9px] text-white">
                    <Icon name="pen" size={9} strokeWidth={2.5} />
                    <Trans>未发布</Trans>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <Empty text={t`还没有草稿——工坊和工作流里都能存`} cta={t`去创作`} to="/create" mascot="nap" />
          ))}

        {/* 卡片 / 卡组不贴边也不去圆角：它们本身是有边框的实体卡，
            套进作品墙那种 2px 无缝栅格会糊成一片 */}
        {activeTab === "cards" &&
          (cards.length ? (
            <div className="grid grid-cols-3 gap-2.5 px-3 pt-3">
              {cards.map((c) => (
                <Link
                  key={c.id}
                  to={`/card/${c.id}`}
                  className="relative block overflow-hidden rounded-xl border border-slate-700/70"
                >
                  {c.cover ? (
                    <img src={c.cover} alt={c.name} className="aspect-[3/4] w-full object-cover" loading="lazy" />
                  ) : (
                    <div className="flex aspect-[3/4] items-center justify-center bg-slate-800 text-2xl">🎴</div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent p-1.5">
                    <div className="truncate text-[10px] text-slate-100">{c.name}</div>
                    <span className="text-[9px]" style={{ color: CARD_TYPE_COLORS[c.type] }}>
                      {CARD_TYPE_LABELS[c.type]}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <Empty
              // ★ 同 WorkshopPage：分「没问到」与「问过是空的」两句话
              text={cardsLoadIssue() ? t`这会儿没能取到你的卡片——它们还在，联网后重开一次` : t`还没有卡片`}
              {...(cardsLoadIssue() ? {} : { cta: t`去创意工坊`, to: "/workshop/mine", mascot: "nap" as const })}
            />
          ))}

        {/* 卡组按"一叠牌"呈现（与 3D 工坊选卡组同一套视觉），不再是文件夹行。
            右侧留一点余量给卡背的错位偏移，免得贴着栅格边被裁掉 */}
        {activeTab === "decks" &&
          (self ? (
            decks.length ? (
              <div className="grid grid-cols-3 gap-x-3.5 gap-y-4 px-3 pr-4 pt-3">
                {decks.map((d) => (
                  <Link key={d.id} to={`/deck/${d.id}`} className="block">
                    <DeckCard name={d.name} count={d.cardIds.length} cover={deckCoverOf(d)?.cover ?? null} />
                  </Link>
                ))}
              </div>
            ) : (
              <Empty text={t`还没有卡组`} cta={t`去创意工坊`} to="/workshop/mine?tab=decks" mascot="nap" />
            )
          ) : (
            // 别人的卡组随作品走：点开去那支作品，收卡的按钮在详情页
            <div className="grid grid-cols-3 gap-x-3.5 gap-y-4 px-3 pr-4 pt-3">
              {workDecks.map((v) => (
                <Link key={v.id} to={`/video/${v.id}`} className="block">
                  <DeckCard
                    name={v.deck!.name || v.title}
                    count={v.deck!.cards.length}
                    cover={v.deck!.cards[0]?.cover ?? null}
                  />
                </Link>
              ))}
            </div>
          ))}

        {activeTab === "collects" && collectGone > 0 && (
          <p className="mx-3 mb-2 rounded-xl border border-slate-700/70 bg-panel px-3 py-2 text-[11px] leading-relaxed text-slate-400">
            <Trans>有 {collectGone} 条收藏打不开了：作者可能把它删了，或者改成了仅自己可见。</Trans>
          </p>
        )}
        {/* ★ 「没问到」与「确实没了」分开说，而且要给一条重试的路：这一页的 effect
            依赖里没有任何值会因为网络恢复而变（collectIds 是原地 mutate 的同一个数组），
            不给这颗按钮就只能离开页面再进来 */}
        {activeTab === "collects" && collectUnknown > 0 && (
          <p className="mx-3 mb-2 flex items-center gap-2 rounded-lg border border-warn-500/40 bg-warn-500/10 px-3 py-2 text-[11px] leading-relaxed text-warn-100">
            <span className="flex-1"><Trans>有 {collectUnknown} 条这会儿没取回来（网络没通）——它们还在，不是被删了。</Trans></span>
            <button
              onClick={() => setCollectTry((n) => n + 1)}
              className="flex-none rounded-full bg-warn-400/20 px-2.5 py-1 font-semibold text-warn-100"
            >
              <Trans>重试</Trans>
            </button>
          </p>
        )}
        {activeTab === "collects" &&
          (collects.length ? (
            <WorkGrid items={collects} />
          ) : collectIds.length > 0 ? (
            // ★ 有收藏、只是这一趟一条都没取到。三档要分开说 ——
            //   ⚠ 第一版只分了"没问到 / 其余"，于是"收藏的作品全被作者删了"这一档
            //   会落到「正在取你的收藏…」上：上面刚说完「有 N 条打不开了」，下面又说
            //   "正在取"，而这一趟其实已经取完、effect 不会再跑，那句话**永远停在那儿**。
            //   在一次专门消灭"编出来的空状态"的改动里，从另一头又造了一个。
            <Empty
              loading={collectUnknown === 0 && collectGone === 0}
              text={
                collectUnknown > 0
                  ? t`这会儿没取回来，网络通了再试一次`
                  : collectGone > 0
                    ? t`收藏的这几条都打不开了：作者删了，或者改成了仅自己可见`
                    : t`正在取你的收藏…`
              }
              {...(collectUnknown === 0 && collectGone > 0 ? { cta: t`去首页逛逛`, to: "/" } : {})}
            />
          ) : (
            <Empty text={t`还没有收藏——首页右侧的书签键收进来`} cta={t`去首页逛逛`} to="/" mascot="nap" />
          ))}
      </div>
      </div>
      </div>

      {avatarOpen && user && (
        <AvatarPicker name={display} current={user.avatar} onClose={() => setAvatarOpen(false)} onError={flash} />
      )}
      {pickDraft && <DraftSheet meta={pickDraft} onClose={() => setPickDraft(null)} />}
      {walletOpen && <WalletSheet onClose={() => setWalletOpen(false)} />}
      {followListOpen && user && (
        <FollowingSheet names={user.following} videos={videos} onClose={() => setFollowListOpen(false)} />
      )}
    </div>
  );
}

/**
 * 作品栅格（TikTok 同款：3 列、贴屏幕边、无圆角）。
 * 缝取 2px 而不是 0：种子作品里好几张是夜景封面，全黑挨着全黑看不出分界。
 * 不写标题只写播放量 —— 标题在这个尺寸下只能显示四五个字，
 * 反倒把封面压掉一条；要看标题点进去就有。
 */
/**
 * 「有作品没传上去」的横幅。
 *
 * ★ 为什么非要有它：发布走的是「同步返回乐观条目 + 后台打 API」，而远端模式下
 *   本地不落盘。后台那一步失败时，作品只剩内存里一份，重启就没了 —— 用户看到的是
 *   "作品自己消失"，没有任何提示可循。队列本来就存着，缺的只是一个入口。
 * ★ 必须给「不要了」这条出路：一条永远传不上去的作品（比如体积超了网关上限）
 *   会把这条横幅永久钉在这儿。
 */
/**
 * 「有一条剪到一半的成片」横幅 —— 落盘的剪辑稿的**唯一恢复入口**。
 *
 * ★★ 为什么不自动灌回剪辑页：冷启动时用户可能已经从草稿箱开了另一摊活，自动灌等于
 *   绕过「整表换掉 nodes 前先问一句」那道闸的同型风险；而且会让 CutPage 的守卫
 *   变成"永远进得去"，`publishedExit()` 那条死页逻辑跟着失效。所以摆一条横幅，
 *   由用户自己决定接着剪还是丢掉。
 * ★ 与「没传上去」那条同一位置、同一种语气：都是"你的东西还在，但需要你做点什么"。
 */
function CutSessionBanner() {
  useSyncExternalStore(subscribeCutSession, () => cutSession(), () => null);
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  // ★ 剪辑稿没读出来（cutSession.loadIssue）：这条横幅是它唯一的恢复入口，读不出来时照旧 return null
  //   就等于替用户把一条花过钱的稿子藏起来。说出来、给重试（进这一屏先自动试一次）
  const cutIssue = cutSessionLoadIssue();
  const cutRetry = useLocalRetry(cutIssue, readyCutSession);
  const cut = cutSession();
  if (!cut) {
    return cutIssue ? (
      <div className="mx-3 mt-3">
        <LocalStoreBanner store="cut" retrying={cutRetry.retrying} onRetry={cutRetry.retry} />
      </div>
    ) : null;
  }
  const segCount = cut.draft.segments.length;
  const deckCount = cut.draft.deck?.cards.length ?? 0;
  const when = relativeTime(cut.at || Date.now());

  return (
    <div className="mx-3 mt-3 rounded-xl border border-slate-700/70 border-l-2 border-l-cyan-400/80 bg-panel p-3">
      <div className="text-xs font-semibold text-slate-100"><Trans>有一条剪到一半的成片</Trans></div>
      <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
        {deckCount > 0 ? <Trans>{segCount} 段 · 卡组 {deckCount} 张已经做好 · {when}</Trans> : <Trans>{segCount} 段 · {when}</Trans>}
        {/* ★ 这句要说清"为什么值得回去"：里面是**已经花过钱**的东西 */}
        <br />
        <span className="text-slate-400"><Trans>这些是已经花过 token 生成的内容，丢掉就得重做一遍。</Trans></span>
      </p>
      <div className="mt-2 flex gap-2">
        <button
          onClick={() => {
            // ★ segEdit 一并清（同 finalizeInner 的 ★★）：这是一份**整条**剪辑稿，
            //   而 segEdit 说的是"当前打开的是流水线里的某一段"——两者同时成立时，
            //   剪辑页顶栏会渲染成「保存本段」，用户就没有合并发布的入口了
            // ★★ 音轨预置也要还原（2026-09-07 主人真机：「原本有声音的又没声音了」）：
            //   白模复刻段的成片文件本身无声，声音全靠这条预置在合并时混进去；而
            //   `draftAudioHint` 只在组稿那一拍算、只活在内存里 —— 这条路恰恰是
            //   **App 重启之后**才走的，不还原的话音频页签是空的，合出来整条没声音且零提示。
            // ★ 剪辑工程同一拍还原（时间轴 / 圈选 / 配乐 / 合并留底，见 cutSession.CutSession.project）。
            //   老稿子没有这一格 = null，剪辑页进页时按稿子现开一份（cutStore.ensure）
            useCut.getState().load(cut.project ?? null);
            useStudio.setState({
              draft: cut.draft,
              segEdit: null,
              draftAudioHint: cut.audioHint ?? null,
            });
            navigate("/cut");
          }}
          className="flex-1 rounded-xl bg-cyan-400/90 py-2.5 text-xs font-bold text-ink"
        >
          <Trans>接着剪</Trans>
        </button>
        {asking ? (
          <>
            <button
              onClick={() => void dropCutSession()}
              className="rounded-xl bg-danger-500/90 px-3 py-2.5 text-xs font-bold text-white"
            >
              <Trans>确认丢掉</Trans>
            </button>
            <button
              onClick={() => setAsking(false)}
              className="rounded-xl border border-slate-600 px-3 py-2.5 text-xs text-slate-300"
            >
              <Trans>取消</Trans>
            </button>
          </>
        ) : (
          <button
            onClick={() => setAsking(true)}
            className="rounded-xl border border-slate-600 px-3 py-2.5 text-xs text-slate-300"
          >
            <Trans>不要了</Trans>
          </button>
        )}
      </div>
    </div>
  );
}

function PendingBanner() {
  useVideosVersion();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const { t } = useLingui();
  const list = pendingPublishes();
  const up = publishUploadStatus();
  if (list.length === 0 && !up) return null;
  const first = list[0];

  // 正在传：只显示进度，别把失败原因和进度混在一起说
  if (up) {
    return (
      <div className="mx-3 mt-3 rounded-xl border border-slate-700/70 border-l-2 border-l-cyan-400/80 bg-panel p-3">
        <div className="text-xs font-semibold text-slate-100">
          <Trans>正在上传「{up.title}」 {up.done}/{up.total}</Trans>
        </div>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/25">
          <div
            className="h-full rounded-full bg-cyan-400 transition-all duration-300"
            style={{ width: `${Math.round((up.done / Math.max(1, up.total)) * 100)}%` }}
          />
        </div>
        <p className="mt-1 text-[10px] text-slate-400"><Trans>{up.label} · 成片和画面要逐个传上去，别人才看得到</Trans></p>
      </div>
    );
  }
  if (!first) return null;
  // ★ 原因按码现翻（videos.pendingErrorText）：队列里落盘的是码，老条目没有码就照原样显示存下的那句
  const title = first.draft.title;
  const why = pendingErrorText(first);
  return (
    <div className="mx-3 mt-3 rounded-xl border border-slate-700/70 border-l-2 border-l-warn-500/80 bg-panel p-3">
      <div className="flex items-center gap-2">
        <Icon name="alert" size={14} className="flex-none text-warn-300" />
        <span className="min-w-0 flex-1 text-xs font-semibold text-warn-200">
          <Trans>{list.length} 条作品还没传到服务器</Trans>
        </span>
      </div>
      <Warn className="mt-1">
        {/* ★ 原因为空（原话本身是空的、老条目没存原因）时整句换成只有标题那句：英文是「“标题”: 原因」，
            拿空串去拼会在句末剩一个孤零零的冒号。中文两句画出来与原来逐字相同 */}
        {why ? (
          <Trans comment="个人页「还没传到服务器」横幅：作品标题，后面紧跟上一次没传上去的原因（why 是一整句，可能是服务器原话）">「{title}」{why}</Trans>
        ) : (
          <Trans comment="个人页「还没传到服务器」横幅：只有作品标题（这一条没记下没传上去的原因）">「{title}」</Trans>
        )}
      </Warn>
      <p className="mt-1 text-[10px] leading-relaxed text-slate-400">
        <Trans>内容还在这台设备上，没有丢。修好网络或服务器后点重试即可。</Trans>
      </p>
      <div className="mt-2 flex gap-2">
        <button
          onClick={() => {
            setBusy(true);
            setNote("");
            void retryPendingPublishes()
              .then((left) => setNote(left === 0 ? t`全部上传成功` : t`还剩 ${left} 条没成功`))
              .finally(() => setBusy(false));
          }}
          disabled={busy}
          className="flex-1 rounded-xl bg-warn-400/90 py-2.5 text-sm font-bold text-ink disabled:opacity-40"
        >
          {busy ? t`重试中…` : t`立即重试`}
        </button>
        <button
          onClick={() => void dropPendingPublish(first.draft.clientId ?? "")}
          className="rounded-xl border border-slate-600 px-3 py-2.5 text-sm text-slate-300"
        >
          <Trans>不要了</Trans>
        </button>
      </div>
      {note && <div className="mt-1.5 text-center text-[11px] text-warn-200">{note}</div>}
    </div>
  );
}

/**
 * 别人主页的「作品」页签。
 *
 * ★★ 这里的每一支都对应一件**不同的事实**，一支都不能省着不画（铁律八）：
 *     正在问        → 转圈。还没问出结果之前不下任何结论。
 *     查无此人      → 说人话。别拿"没有作品"去暗示"这人不存在"。
 *     问不出结果    → 红字 + 重试。网络故障不是"他没发过作品"。
 *     这台服务器不支持按作者取 → 说明白只能显示"刷到的那些"，不是全部。
 *     链接里只有名字 → 说明白没能确认这是谁 —— 这条是老 `/u/:名字` 链接遇上
 *                      "这个人没在本次会话里出现过"时的实情。
 *     离线          → 说明白要连服务器。
 *     真的一条都没有 → 这时候才敢说「TA 还没有发布作品」。
 *   原来这一整块只有最后那一句，于是上面每一种情况都被显示成"这个创作者什么都没发过"。
 */
function StrangerWorks({
  stranger,
  works,
  worksKnown,
  hasId,
  onRetry,
}: {
  stranger: Stranger;
  works: VideoItem[];
  worksKnown: boolean;
  hasId: boolean;
  onRetry: () => void;
}) {
  const { t } = useLingui();
  if (stranger.loading) {
    return (
      <EmptyState loading text={t`正在打开 TA 的主页…`} />
    );
  }
  if (stranger.missing) {
    return <Empty text={t`找不到这个用户 —— 可能已经注销了`} />;
  }
  const worksErr = stranger.works?.status === "failed" ? stranger.works.error : "";
  const err = stranger.error || worksErr;
  if (err && works.length === 0) {
    return (
      <EmptyState
        error
        text={t`没打开 TA 的主页：${err}`}
        hint={t`这不代表 TA 没有作品，只是这次没取到`}
        cta={{ label: t`重试`, onClick: onRetry }}
      />
    );
  }
  // 拿到了一些、但不完整：先把有的摆出来，再在下面挑明"这不是全部"
  const note = worksKnown
    ? ""
    : stranger.unsupported
      ? t`完整资料还看不到 · 服务更新之后就有，App 不用重装`
      : stranger.works?.status === "partial"
        ? t`暂时只能看到本次刷到的这几条，不是 TA 的全部作品`
        : stranger.works?.status === "offline"
          ? t`TA 的作品需要连上服务器 · 当前是离线模式`
          : !hasId
            ? t`这个链接里只有名字，没法向服务器确认是谁 · 下面只是本次刷到的那些`
            : "";
  if (works.length === 0) {
    return <Empty text={worksKnown ? t`TA 还没有发布作品` : note || t`没能取到 TA 的作品`} mascot={worksKnown ? "nap" : undefined} />;
  }
  return (
    <>
      <WorkGrid items={works} />
      {note && <p className="px-4 pt-3 text-center text-[11px] leading-relaxed text-slate-500">{note}</p>}
    </>
  );
}

function WorkGrid({ items }: { items: VideoItem[] }) {
  const { t } = useLingui();
  return (
    <div className="grid grid-cols-3 gap-[2px]">
      {items.map((v) => {
        const paid = v.pricing?.mode === "paid" && v.pricing.partPrices.some((p) => p > 0);
        return (
          <Link key={v.id} to={`/video/${v.id}`} className="relative block bg-black">
            <img src={v.cover} alt={v.title} className="aspect-[3/4] w-full object-cover" loading="lazy" />
            {/* 底缘压暗：浅色封面上白字播放量本来读不出来 */}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/70 to-transparent" />
            <span className="absolute bottom-1 left-1.5 flex items-center gap-1 text-[11px] font-medium tabular-nums text-white [text-shadow:0_0_3px_rgba(0,0,0,.7)]">
              <Icon name="play" size={12} filled />
              {formatPlays(v.plays)}
            </span>
            {/* 「回炉过」的角标。★ 判据是 `revisedAt` **有没有值**（同详情页那一行，铁律六）：
                没回炉过的作品与老数据都没有这一格。三列网格里塞不下整句话，只留版次 ——
                完整那句「N 月 N 日重新剪辑过 · 第 N 版」在详情页上。
                ★ 版次口径走 types.revisionLabel 那**一处**（详情页那一行、这里、回炉成功
                  那句横幅共用；2026-09-07 合并前这里是第三份手写的 `?? 0` 再 +1）。
                ★ 报不出版次（老数据只有 revisedAt、没有 revision）时退成「回炉过」——
                  原来那份会印出「第 1 版」，那是把一条明明回炉过的作品标成"没改过"，
                  而且同一份数据在详情页上什么版次都不印，两处对不上。 */}
            {/* 右下角：「第 N 版」在上、「AI 生成」在下，竖着排在同一格里（2026-10-21 修：原来两枚都绝对定位在右下，
                回炉过的作品上 AI 标识把版次整个盖住了 —— 下面 AI 标识那段注释写的时候忘了这一枚） */}
            <span className="absolute bottom-1 right-1 flex flex-col items-end gap-0.5">
              {!!v.revisedAt && (
                <span className="rounded bg-black/60 px-1 py-0.5 text-[9px] tabular-nums text-slate-200">
                  {revisionLabel(v.revision) ?? t`回炉过`}
                </span>
              )}
              {/* 「AI 生成」标识（合规要求"内容周边"，见 components/AigcBadge 的 ★★）。
                  ★ 挂**右下**：左上那格已被 已下架/仅自己可见/互动 那条 if 链占满、右上是付费，
                    左下是播放量。⚠ 不许挤进那条 if —— 它是"三选一"，而 AI 标识是**恒有**的，
                    混进去会变成"是互动片就不标 AI"。
                  ★ 这是同一枚组件的第 3 次**渲染**，不是第 3 份**判据**（判据仍只有 isAigcWork）。 */}
              {isAigcWork(v) && <AigcBadge tone="overlay" />}
            </span>
            {/* 左上角这一排：「示例 · 离线」与「已下架 / 仅自己可见 / 凭链接 / 互动」那一枚并排，
                **flex-wrap** 兜住 —— 三列网格一格只有 ~118px（360 宽的屏），英文下两枚一行放不下，
                两个绝对定位各写各的必然叠在一起。
                ★ 真实作品上这一排里只有原来那一枚，左对齐、尺寸不变，位置与以前逐像素相同。
                ★ 「付费」仍在右上角自己那一格：演示作品从来没有 pricing（buildSeeds 不写这一格），两者不会同框。 */}
            <span className="absolute inset-x-1 top-1 flex flex-wrap items-start gap-1">
              {isSeedWork(v) && <SeedBadge tone="overlay" />}
              {/* 私密作品要在墙上一眼认得出来：否则作者只会看到"这条怎么没人看"，
                  而它压根就没出现在任何人的首页里。改回公开在作品编辑页 */}
              {/* ★★ 下架排在私密**前面**：两者可以同时成立，而"被平台下架"是作者更需要知道的
                  那一个 —— 私密是他自己设的，下架不是。只显示"仅自己可见"会让他以为是自己
                  手滑设错了，改回公开之后发现还是没人看，再也找不到原因。
                  这一栏只有作者自己看得到（别人的接口回包里根本没有这条作品）。 */}
              {v.takedown ? (
                <span
                  className="flex items-center gap-0.5 rounded bg-danger-600/90 px-1 py-0.5 text-[9px] font-semibold text-white"
                  title={v.takedown.reason ? t`下架原因：${takedownReasonText(v.takedown.reason)}` : undefined}
                >
                  <Trans>已下架</Trans>
                </span>
              ) : visibilityOf(v) === "private" ? (
                <span className="flex items-center gap-0.5 rounded bg-black/70 px-1 py-0.5 text-[9px] text-white">
                  <Icon name="lock" size={9} strokeWidth={2.5} />
                  <Trans>仅自己可见</Trans>
                </span>
              ) : visibilityOf(v) === "unlisted" ? (
                /* ★ 这一档也要一眼认得出：作者会拿"它怎么没人看"来判断内容好不好，
                   而它压根不在任何人的首页里 —— 与"仅自己可见"那条角标同一个理由 */
                <span className="flex items-center gap-0.5 rounded bg-black/70 px-1 py-0.5 text-[9px] text-white">
                  <Icon name="share" size={9} strokeWidth={2.5} />
                  <Trans>凭链接</Trans>
                </span>
              ) : v.branchTree ? (
                <span className="rounded bg-brand/90 px-1 py-0.5 text-[9px] font-semibold text-ink">
                  <Trans>互动</Trans>
                </span>
              ) : null}
            </span>
            {paid && (
              <span className="absolute right-1 top-1 rounded bg-gold/90 px-1 py-0.5 text-[9px] font-bold text-ink">
                <Trans>付费</Trans>
              </span>
            )}
          </Link>
        );
      })}
    </div>
  );
}

/**
 * 底部抽屉外壳，三个弹层共用。
 *
 * ★ 必须 createPortal 到 body（与 CommentSheet 同因）：TabBar 是 z-40，
 *   而抽屉留在页面里时和它是【兄弟节点】——DOM 顺序上 TabBar 在后面，
 *   同层级下后来者居上，抽屉底部那排按钮会被底栏盖住点不到。
 *   钱包抽屉之前就压在底栏下面（"取消/删除"那一行要滑一下才够得着）。
 */
// （Sheet 2026-08-29 抽去 components/Sheet.tsx 共享，本页只 import——注释与实现在那边）

/** 关注列表。原来是个页签，挪到「关注」这一栏数字上——TikTok 就是点数字进列表，
 *  页签的位置留给作品/卡片这些"内容"更值 */
function FollowingSheet({
  names,
  videos,
  onClose,
}: {
  names: string[];
  videos: VideoItem[];
  onClose: () => void;
}) {
  useAccountVersion(); // 就地取消关注后这一列要立刻变灰
  const { t } = useLingui();
  return (
    <Sheet onClose={onClose}>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-100"><Trans>关注 {names.length}</Trans></h3>
        <CloseButton chip="sm" size={13} align="end" onClick={onClose} />
      </div>
      {names.length === 0 && <EmptyState compact mascot="nap" text={t`还没有关注任何创作者`} cta={{ label: t`去首页逛逛`, to: "/" }} />}
      <div className="space-y-1">
        {names.map((a) => (
          <div key={a} className="flex items-center gap-3 rounded-xl p-2">
            {/* 关注列表里存的是**作者名**（本地模型的历史包袱）。能反查到 id 就按 id 跳，
                反查不到才退回名字 —— 规则仍然只有 profileHref 那一处 */}
            <Link
              to={profileHref({ id: authorIdOfName(a), name: a })}
              onClick={onClose}
              className="flex min-w-0 flex-1 items-center gap-3"
            >
              <Avatar name={a} size={36} />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-slate-100">{a}</span>
                <span className="block text-[11px] text-slate-500">
                  <Trans>{videos.filter((v) => v.author === a).length} 支作品</Trans>
                </span>
              </span>
            </Link>
            <button
              onClick={() => {
                // 游客：关注列表里的「已关注」按钮同样走那一道门（与主页那颗同一份提示）
                if (blockedForGuest("social", "follow")) return;
                toggleFollow(a);
              }}
              className={`flex-none rounded-full px-3.5 py-1.5 text-xs ${
                isFollowing(a) ? "bg-slate-700 text-slate-300" : "bg-brand font-bold text-ink"
              }`}
            >
              {isFollowing(a) ? t`已关注` : t({ message: "关注", context: "作者头像下那颗关注按钮（动作：关注这个人）" })}
            </button>
          </div>
        ))}
      </div>
    </Sheet>
  );
}

// （DraftSheet 2026-08-29 抽去 components/DraftSheet.tsx 共享——草稿箱整页也要用它，
//   两份迟早在"整表覆盖守卫"上分叉。本页只 import。）

/** 钱包抽屉：余额 + 套餐订阅 + 直充包。
 *
 *  ★ 余额的权威值在服务端（2026-08 把钱包从 IndexedDB 搬过去了）。打开抽屉时主动拉一次：
 *    平时靠每个 /api/ark 响应头顺带同步就够了，但"换台设备充了值"这种情况没有响应头
 *    可搭便车，不主动拉就会一直显示旧数字。
 *
 *  ★★ 买东西**不再是点一下就到账**。远端模式下按钮只负责下单，真正发币发生在
 *    支付渠道回调服务端之后。而且现在一个渠道都没接，所以正常路径就是
 *    「下单成功 + 没法付款」—— 这话必须原样说给用户，不能拿个 200 冒充充值成功。 */
function WalletSheet({ onClose }: { onClose: () => void }) {
  useAccountVersion();
  const [busy, setBusy] = useState(false);
  const [order, setOrder] = useState<{ text: string; orderNo?: string; tone: "ok" | "warn" | "bad" } | null>(
    null,
  );
  // 服务端有没有可用的支付渠道。null = 还没问到（离线模式问不到，按"能买"处理，
  // 因为离线模式的加数是本地行为，本来就立即生效）
  const [payable, setPayable] = useState<boolean | null>(null);
  /** 正在盯的订单号（下完单就开始轮询，结算/失败/超时都会停） */
  const [watching, setWatching] = useState<string | null>(null);
  /**
   * Google Play 结算可用时，这里是**合并好的商品表**：服务端的 sku/token 数 + Play 给的本地价格。
   * null = 不是 play 渠道、或服务端没配 Play、或商品表还没拿到 —— 三种都按「没有 Play」画界面。
   * ★ 价格只能来自 Play（按国家定价），token 数只能来自服务端（发币的依据），两边**按 sku 对齐**。
   */
  const [playItems, setPlayItems] = useState<Array<PlayCatalogItem & { price: string }> | null>(null);
  const { t } = useLingui();
  const navigate = useNavigate();

  useEffect(() => {
    void refreshRemoteWallet();
    if (!API_ON) return;
    void fetchPayConfig()
      .then(async (c) => {
        setPayable(c.payable);
        // ★ 三个条件缺一不可：服务端配了 Play、这个包是 play 渠道、Play 商店本身可用。
        //   任何一条不成立就照旧显示微信/支付宝那套（侧载包永远走这条）。
        if (!c.play?.enabled || !c.play.products.length) return;
        if (!(await playBillingAvailable())) return;
        const skus = c.play.products.filter((x) => x.kind === "recharge").map((x) => x.sku);
        if (!skus.length) return;
        try {
          const { products } = await PlayBilling.queryProducts({ skus });
          const bySku = new Map<string, PlayProduct>(products.map((x) => [x.sku, x]));
          // ★ Play 里查不到的 sku **直接不显示**：那说明 Console 里没建 / 打错了 id，
          //   摆出来只会得到一个点下去报"商品不存在"的按钮（服务端 config/play.js 的 ★★）。
          const merged = c.play.products
            .filter((x) => x.kind === "recharge" && bySku.has(x.sku))
            .map((x) => ({ ...x, price: bySku.get(x.sku)!.formattedPrice }));
          setPlayItems(merged.length ? merged : null);
        } catch {
          setPlayItems(null); // Play 连不上：别把充值入口整块弄没，下面还会说清"暂时不能买"
        }
      })
      .catch(() => setPayable(null)); // 问不到就不下结论，别误报成"不能买"
    // ★★ 开钱包就扫一遍 Play 那边还挂着的购买（兑那一发断网/进程被杀时唯一的出路）。
    //   静默失败可以，成功必须说出来 —— 用户正是因为"钱付了没到账"才打开这一页的。
    void sweepPlayPurchases().then((r) => {
      if (r.tokens > 0) setOrder({ text: t`已把上一笔购买取回，到账 ${fmtTokens(r.tokens)} token`, tone: "ok" });
      else if (r.stuck > 0) setOrder({ text: t`有一笔已付款的购买还没能取回，稍后会自动重试；若长时间没到账请联系客服`, tone: "bad" });
    });
  }, []);

  /**
   * 盯着订单等结算。
   *
   * ★ 为什么必须有：付款发生在**别的地方**（渠道的收银台、甚至另一台设备），
   *   回到 app 时没有任何东西会通知我们。不轮询的话余额要等到下次打开钱包
   *   （或下一次 /api/ark 响应捎回 X-Wallet-* 头）才更新 —— 用户付完钱回来一看
   *   余额没变，只会以为钱丢了。
   * ★ 4 秒一次、最多 2 分钟：再久就不是"刚付完"而是异步补单了，那种情况下次进
   *   钱包自然会看到。定时器在依赖变化和卸载时都清掉，抽屉关了不留后台轮询。
   */
  useEffect(() => {
    if (!watching) return;
    let stop = false;
    let n = 0;
    const timer = window.setInterval(() => {
      if (stop) return;
      n += 1;
      if (n > 30) {
        window.clearInterval(timer);
        return;
      }
      void fetchOrder(watching)
        .then(async (r) => {
          if (stop) return;
          if (r.order.status === "settled") {
            window.clearInterval(timer);
            setWatching(null);
            await refreshRemoteWallet();
            const got = fmtTokens(r.order.grantedTokens);
            setOrder({ text: t`已到账 ${got} token`, tone: "ok" });
          } else if (r.order.status === "failed" || r.order.status === "closed") {
            window.clearInterval(timer);
            setWatching(null);
            setOrder({
              text: r.order.status === "failed" ? t`支付未成功，额度未到账` : t`订单已关闭`,
              orderNo: r.order.orderNo,
              tone: "bad",
            });
          }
        })
        .catch(() => {
          /* 单次查单失败不结束轮询：网络抖一下不该让用户以为充值失败了 */
        });
    }, 4000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [watching]);

  /** 下单并把结果如实显示出来。到账了才刷新余额
   *  ★ 整句话都在这里说（多语言；D15 b 保留购买界面，中文逐字不变）：account 只回「是哪一种结局」（RechargeResult.kind）。
   *    以前是把 account 回的半句 `${said}` 拼进这边的句子，英文拼不成一句话。
   *    「没连上服务器」充值与订阅各是一整句：认 account 回来的 op（是哪个函数没下成单），不另收一个参数去配 ——
   *    配错了照样编译得过，这里会静默说成另一句。 */
  async function submit(run: () => Promise<RechargeResult>) {
    setBusy(true);
    setOrder(null);
    try {
      const r = await run();
      if (r.kind === "credited") {
        setOrder({ text: t`已到账`, tone: "ok" });
      } else if (r.kind === "created") {
        setOrder({
          text: r.payable
            ? t`订单已创建，请完成支付。付款完成后额度会自动到账，这里的余额也会跟着更新。`
            : t`订单已创建，但本服务还没接入支付渠道，暂时无法完成付款——额度不会到账。`,
          orderNo: r.orderNo,
          tone: r.payable ? "warn" : "bad",
        });
        if (r.payable === false) setPayable(false);
        // 能付的才值得盯：一个渠道都没接时轮询到天荒地老也不会变
        if (r.payable && r.orderNo) setWatching(r.orderNo);
      } else if (r.kind === "order-failed") {
        // 抛出来的原话照原样摆（服务端钱包的中文原话透传，D7 a）；抛的不是 Error 时才用这句兜底
        setOrder({ text: r.detail ?? t`下单失败`, tone: "bad" });
      } else if (r.kind === "offline") {
        setOrder({
          text:
            r.op === "plan"
              ? t`当前未连接服务器，暂时无法订阅，请联网后重试`
              : t`当前未连接服务器，暂时无法充值，请联网后重试`,
          tone: "bad",
        });
      } else {
        setOrder({ text: r.kind === "unknown-plan" ? t`未知套餐` : t`请先登录`, tone: "bad" });
      }
      await refreshRemoteWallet();
    } finally {
      setBusy(false);
    }
  }

  /** 用 Play 买一包。★ 与 submit() 分开：这条链路没有"待支付"中间态，也不需要轮询订单 */
  async function buyPlay(sku: string) {
    setBusy(true);
    setOrder(null);
    try {
      const r = await buyWithPlay(sku);
      if (r.kind === "granted") {
        setOrder({
          text: r.recovered
            ? t`已到账 ${fmtTokens(r.tokens)} token（含之前未取回的那一笔）`
            : t`已到账 ${fmtTokens(r.tokens)} token`,
          tone: "ok",
        });
      } else if (r.kind === "pending") {
        setOrder({ text: t`Google Play 还在等这笔付款完成，到账后余额会自动更新`, tone: "warn" });
      } else if (r.kind === "canceled") {
        setOrder({ text: t`已取消付款`, tone: "warn" });
      } else if (r.kind === "unavailable") {
        setOrder({ text: t`这台设备暂时不能用 Google Play 付款`, tone: "bad" });
      } else if (r.kind === "login") {
        setOrder({ text: t`请先登录`, tone: "bad" });
      } else if (r.kind === "redeem-failed") {
        // ★★ 这一档是**钱已经收了、币还没发**，不能说成"支付失败"。
        //   能重试的就说会自动重试（下次开钱包/启动都会扫），不能重试的要给出路。
        setOrder({
          text: r.retryable
            ? t`付款成功了，但额度还没能发到账上——重新打开这一页会自动再试一次`
            : t`付款成功了，但这笔额度发不出来：${r.detail ?? ""}。请把这句话发给客服`,
          tone: "bad",
        });
      } else {
        setOrder({ text: r.detail ?? t`付款没有完成`, tone: "bad" });
      }
      await refreshRemoteWallet();
    } finally {
      setBusy(false);
    }
  }

  const wallet = walletOf();
  /**
   * 游客钱包（2026-11-29，主人收紧权限：**不给券和 AI 额度**）。
   * ★ 游客没有 token 额度 —— 摆数字（哪怕是 0）就是在许诺一个不存在的东西，
   *   所以这一支**一个数都不画**：只说"升级之后才有"，并给升级入口。
   * ★ 充值 / 购买套餐本来也对游客 403 GUEST_FORBIDDEN（服务端那一半）。
   * ★ 判据 isGuest() 一处；与首页/大厅/发布的受限提示共用 data/guestGate 的同一张卡（这里直接给按钮，少一步）。
   * ★ 这一支正常情况下进不来（钱包卡点一下就弹统一升级卡），留着是给 `/me?wallet=1` 直达兜底。
   */
  if (isGuest()) {
    return (
      <Sheet onClose={onClose}>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-100"><Trans>⚡ Token 钱包</Trans></h3>
          <CloseButton chip="sm" size={13} align="end" onClick={onClose} />
        </div>
        <div className="rounded-xl border border-brand/40 bg-brand/10 px-3 py-2.5 text-[11px] leading-relaxed text-slate-300">
          <Trans>游客没有 token 额度，也没有充值与商店。升级为正式账号后额度、充值与套餐才会开通；绑定沿用这个账号，进度不用搬。</Trans>
        </div>
        <button
          onClick={() => {
            onClose();
            navigate(`/start?upgrade=1&next=${encodeURIComponent("/me")}`);
          }}
          className="mt-3 w-full rounded-xl bg-brand py-2.5 text-sm font-bold text-ink active:opacity-60"
        >
          <Trans>升级为正式账号</Trans>
        </button>
      </Sheet>
    );
  }
  /** ★ 推荐档只有一档（2026-10-23）：比当前套餐贵一级的那一档（当前是免费 → 最便宜的付费档）；只给它一颗主键，其余价签退成次级键 */
  const currentPlanPrice = PLANS.find((p) => p.id === wallet?.planId)?.price ?? 0;
  const recommendedPlanId = PLANS.filter((p) => p.price > currentPlanPrice).sort((a, b) => a.price - b.price)[0]?.id;
  // 远端模式下镜像可能还在路上。★ 不能 return null —— 那会表现成"点了钱包没反应"，
  // 而用户完全没法区分"在加载"和"坏了"
  if (!wallet)
    return (
      <Sheet onClose={onClose}>
        <EmptyState loading text={t`正在读取余额…`} />
      </Sheet>
    );
  return (
    <Sheet onClose={onClose}>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-100"><Trans>⚡ Token 钱包</Trans></h3>
        <CloseButton chip="sm" size={13} align="end" onClick={onClose} />
      </div>

      {/* ★ 管理员在「我的」页看到的是 ∞，这里却是镜像里的真实数字 —— 不把两边的关系
          说清楚，看起来就像其中一边坏了。数字照常显示（它是服务端的真值，不藏），
          下单按钮也照常能点：入口保留是为了测支付流程，不是给自己续费。 */}
      {billingExempt() && (
        <div className="mb-3 rounded-xl border border-brand/40 bg-brand/10 px-3 py-2.5 text-[11px] leading-relaxed text-slate-300">
          <Trans>管理员账号无需充值：AI 生成走免扣费通道，不从下面的余额里扣。余额与下单入口保留，仅用于测试支付流程。</Trans>
        </div>
      )}

      {/* ★★ 退款欠额横幅（方案 §15.4.4）：欠额一天不清，生成就一直被 403 挡着。
          不在这里说清楚「欠多少、怎么解冻」，用户会反复去点生成、反复吃同一个错误，
          而错误码本身完全解释不了发生了什么。 */}
      {(wallet.debt ?? 0) > 0 && (
        <div className="mb-3 rounded-xl border border-danger-500/40 bg-danger-500/10 px-3 py-2.5 text-[11px] leading-relaxed text-danger-200">
          <Trans>
            因一笔退款，已收回相应 token，尚欠 {fmtTokens(wallet.debt ?? 0)}。下次充值会自动抵扣，抵完即可继续生成；在那之前生成功能暂时不可用。
          </Trans>
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-slate-700/70 bg-panel p-3">
          <div className="text-lg font-bold tabular-nums text-slate-100">{fmtTokens(wallet.plan)}</div>
          <div className="text-[11px] text-slate-500"><Trans>套餐 token · 优先扣减</Trans></div>
        </div>
        <div className="rounded-xl border border-slate-700/70 bg-panel p-3">
          <div className="text-lg font-bold tabular-nums text-gold">{fmtTokens(wallet.addon)}</div>
          <div className="text-[11px] text-slate-500"><Trans>加购 token · 直充 / 新人额度 / 创作收益，不过期</Trans></div>
        </div>
      </div>

      {/* ★ 免费额度怎么来、能用哪几档（2026-10-07 主人拍板：新人一次 + 每天补，免费用户只能用免费档出片）。
          数字读服务端下发的规则（account.freeQuota），档名按能力现算（account.tierFreeOk 且还没停用的）——不写死「极速」「草稿」，11-24 极速停用后这句话自己少一档。
          只对「确定没付过钱」的人说（payingNow() === false）：还不知道的时候说了就可能是错的 */}
      {payingNow() === false && (() => {
        const q = freeQuota();
        const daily = fmtTokens(q.dailyTokens);
        const cap = fmtTokens(q.dailyCapTokens);
        // 摆得出来的档里一档免费档都没有（门禁开着的海外只剩「真人」这一档会员档，2026-10-26 终审）：不印「能用「」档出片」
        const names = tierNamesFor(tierFreeOk)?.usable ?? "";
        return (
          <div className="mb-4 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-[11px] leading-relaxed text-sky-100">
            {names ? (
              <Trans>
                免费版：每天自动补 {daily} 套餐 token（最多攒到 {cap}），能用「{names}」档出片。开通会员套餐或充值任意一笔，全部档位都能用。
              </Trans>
            ) : (
              // ★ 这一支 = 摆得出来的档里没有免费档（门禁开着的海外只剩「真人」）：付钱能开的只有那几档，别说成「全部档位」（2026-10-29 发版前复核）
              <Trans>免费版：每天自动补 {daily} 套餐 token（最多攒到 {cap}）。现在能用的出片档位都要开通会员套餐或充值任意一笔之后才能用。</Trans>
            )}
          </div>
        );
      })()}

      {/* ★ 下单结果必须如实显示。远端模式下点这些按钮**只是下单**，钱一分没付、
          余额一分没变；而且现在服务端一个支付渠道都没接，这单根本付不了。
          原来这里写的是"额度立即发放，演示模拟支付"、点完就刷新余额 ——
          接了真订单之后那句话就成了谎话（铁律八：宁可难看，不要骗人）。 */}
      {order && (
        <div
          className={`mb-3 rounded-xl border px-3 py-2.5 text-[11px] leading-relaxed ${
            order.tone === "warn"
              ? "border-warn-500/40 bg-warn-500/10 text-warn-200"
              : order.tone === "bad"
                ? "border-danger-500/40 bg-danger-500/10 text-danger-200"
                : "border-ok-500/40 bg-ok-500/10 text-ok-200"
          }`}
        >
          {order.text}
          {order.orderNo && <div className="mt-1 font-mono text-[10px] opacity-70"><Trans>订单号 {order.orderNo}</Trans></div>}
        </div>
      )}

      <div className="mb-1.5 text-sm font-semibold text-slate-300"><Trans>订阅套餐</Trans></div>
      <div className="mb-4 space-y-2">
        {/* 推荐哪一档只算一次（见下面 recommended 的 ★） */}
        {/* ★★ play 渠道只显示免费档：付费套餐在 Play Console 里还没有对应商品，
            而在 Play 的包里用微信/支付宝卖数字商品是**违反 Play 政策**的。
            免费档的「领取」不是付款，留着。 */}
        {PLANS.filter((p) => !playItems || p.price === 0).map((p) => {
          const current = wallet.planId === p.id;
          const freeTierNames = p.price === 0 ? (tierNamesFor(tierFreeOk)?.usable ?? "") : "";
          // ★ 一张抽屉只有一颗主键（《Refactoring UI》§2.8，2026-10-23）：「推荐」= 比现在这一档贵一级的那档（没有就是最便宜的付费档）；
          //   其余价签退成次级键。原来三行各一颗 bg-brand，看不出该点哪个
          const recommended = p.id === recommendedPlanId;
          return (
            <div key={p.id} className="flex items-center gap-3 rounded-xl border border-slate-700/70 bg-panel p-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-slate-100">
                  {p.name}
                  {current && <span className="ml-1.5 rounded bg-brand/20 px-1.5 py-0.5 text-[9px] text-brand"><Trans>当前</Trans></span>}
                  {recommended && <span className="ml-1.5 rounded bg-gold/20 px-1.5 py-0.5 text-[9px] text-gold"><Trans>推荐</Trans></span>}
                </div>
                <div className="text-[11px] text-slate-500">
                  {/* 免费版不按月发（monthlyTokens 0）：它的额度规则整句写在 desc 里，别印出一个「0 token/月」。
                      免费版能用哪几档在这里按 account.tierFreeOk 现拼（跟着服务端开关走，与上面那条免费版提示同一个判据）——economy 不认识服务端 */}
                  {p.monthlyTokens > 0 ? (
                    <Trans>{fmtTokens(p.monthlyTokens)} token/月 · {p.desc}</Trans>
                  ) : freeTierNames ? (
                    <Trans>{p.desc} · 能用「{freeTierNames}」档出片</Trans>
                  ) : (
                    p.desc
                  )}
                </div>
              </div>
              <button
                onClick={() => void submit(() => buyPlan(p.id))}
                disabled={busy || (p.price === 0 && current)}
                className={`rounded-full px-3 py-1.5 text-xs font-bold disabled:bg-slate-700 disabled:text-slate-400 ${
                  recommended ? "bg-brand text-ink" : "bg-panel text-slate-100 ring-1 ring-slate-700"
                }`}
              >
                {p.price === 0 ? (current ? t`已领取` : t`领取`) : t`¥${p.price}/月`}
              </button>
            </div>
          );
        })}
      </div>

      <div className="mb-1.5 text-xs font-semibold text-slate-300"><Trans>直充 add-on（永不过期，套餐扣完才用它）</Trans></div>
      <div className="grid grid-cols-3 gap-2">
        {/* ★ 两条路**互斥**：play 渠道走 Google Play（价格由 Play 按国家给，原样显示它给的串），
            其余渠道走服务端下单。同时摆出来就是 Play 政策里的违规项。 */}
        {playItems
          ? playItems.map((it) => (
              <button
                key={it.sku}
                onClick={() => void buyPlay(it.sku)}
                disabled={busy}
                className="rounded-xl border border-slate-700/70 bg-panel p-3 text-center disabled:opacity-40"
              >
                <div className="text-sm font-bold tabular-nums text-slate-100">
                  {fmtTokens(it.tokens)} <span className="text-[10px] font-normal text-slate-500">token</span>
                </div>
                <div className="mt-0.5 text-[11px] text-gold">{it.price}</div>
              </button>
            ))
          : RECHARGE_PACKS.map((pk) => (
              <button
                key={pk.tokens}
                onClick={() => void submit(() => rechargeAddon(pk.tokens))}
                disabled={busy}
                className="rounded-xl border border-slate-700/70 bg-panel p-3 text-center disabled:opacity-40"
              >
                <div className="text-sm font-bold tabular-nums text-slate-100">
                  {fmtTokens(pk.tokens)} <span className="text-[10px] font-normal text-slate-500">token</span>
                </div>
                <div className="mt-0.5 text-[11px] text-gold">¥{pk.price}</div>
              </button>
            ))}
      </div>
      <p className="mt-3 text-center text-[10px] leading-relaxed text-slate-400">
        {playItems
          ? t`通过 Google Play 付款，额度付完即到账；套餐订阅暂未在这个渠道开放`
          : payable === false
            ? t`本服务尚未接入支付渠道，下单后无法完成付款`
            : t`付款成功后额度自动到账；若长时间未到账请在订单里核对`}
      </p>
    </Sheet>
  );
}

/** `loading`：「正在取…」那几句要配加载圈 —— 没有圈的一行字分不出"在取"和"卡住了"（2026-10-14 UX 课走查） */
function Empty({ text, cta, to, loading, mascot }: { text: string; cta?: string; to?: string; loading?: boolean; mascot?: EmptyMascot }) {
  // ★ 看板娘由调用处给，只给「问过了、确实是空的」那几句（nap = 还没有东西、wonder = 筛空了）。
  //   没问到 / 取失败 / 用户注销了那几句**不给**：打盹的「这里还没有东西」配在「没能取到你的卡片」旁边，读出来就是「我花钱铸的卡没了」
  //   （铁律八「没问到 ≠ 没有」）；注销是 EmptyState 头上写明的禁区（2026-10-21 评审抓到：原来这里无条件给 nap）
  return <EmptyState text={text} loading={loading} mascot={mascot} cta={cta && to ? { label: cta, to } : undefined} />;
}
