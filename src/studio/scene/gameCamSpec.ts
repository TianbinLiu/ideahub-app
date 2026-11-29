// 对局三机位的**纯参数 + 纯位姿数学**（2026-11-28，相机与流程机这一轮）。
//
// 为什么把这一半单独拆出来：
//   ① 三机位的数（过渡时长 / 距离上下限 / 环视角度上限 / 点 NPC 拉近距离）是主人要验收的**事实**，
//      它们必须能被 `scripts/check-game-matchflow.mjs` 在 Node 里直接读 —— 而 scene/gameCam.ts 依赖
//      three 与 layout（Vite 的 import.meta.env），Node 里 import 不动；
//   ② 位姿是从头骨 + 面朝方向算出来的（换模型 / 挪站位都自动成立），这一段是纯函数，
//      可以直接拿一组假头骨跑正反例，不必起 WebGL。
// ★ 运行时那一半（模块单例状态 / 过渡缓动 / 照相机赋值）在 scene/gameCam.ts，它 import 这一份。
// ★ 单位：米 / 弧度（位姿里的角与距离都是世界单位；度只出现在常量与验收读数里）。
//
// ★★ 2026-11-28（`feat/game-overhead-table`，主人第 2 条「相机要真正的俯视桌面」）：
//    `tableTop` 不再借工坊的正面设计机位（GS_CAM：俯角 33°、看得见 NPC）——那一台是"走到桌前
//    看对方"的构图。这一节新开**桌面俯视机位**：俯角 80°，相机在玩家这一侧上方，看向点比桌面
//    高一点点（把整张桌子压进 HUD 之间那条有效带）。位姿**不是写死的坐标**，而是从三件事解出来的：
//      ① 桌面 AABB（`TABLE_AABB`，跟着 `GS_TABLE_SHIFT` 平移的 2.15×1.17 玩法面）；
//      ② 5 个卡位在深度方向（世界 x）的**最远/最近沿**（场景位远沿 → 角色位近沿）；
//      ③ HUD 顶栏下沿 / 底带上沿（CSS px，GameLayer 实测后喂进来，见 `setGameCamSafeBand`）。
//    为什么要解而不是拍脑袋写死：本仓真机有 852×348 与 788×351.43 两种画布，HUD 又是**固定 CSS px**，
//    写死一台机位在另一种画布上不是卡位钻进顶栏就是桌面缩水。纯数学这一段在 Node 里可跑
//    （`check-game-matchflow.mjs` 拿模拟器 + 真机两套有效带实算并核对卡位/桌面/占比），
//    改 HUD 高度或桌面尺寸只改输入。
// ★★ 2026-11-28 第 3 版（`feat/game-overhead-device-fit`）：真机 `3C15CJ00C8V00000`（800×363 dp、
//    画布 788×351.43、40 px 状态栏）量到有效带只有 144.43 px（模拟器 181），玩法面只有 80.5%。
//    相机这一半把"贴两头解"换成"卡位排在带里居中 + 画布装不下时在带里居中"（见 tableTopPose 的 ★★），
//    同时 HUD 顶栏 / 底带各让 6 px、卡位排再收 1 cm —— 真机 92.34%（有效带 157.43 px）、5 卡位 inSafe。数在文档 §9.7。
import { GS_LOOK } from "./gsLook.ts";
import { GS_CARD, GS_DECK_POS, GS_PAD, GS_SLOTS, GS_TABLE, GS_TABLE_SHIFT } from "./layout.ts";


/** 机位种类：三机位里的 NPC 正面机位按距离分"基准 / 拉近"两个读数，但走的是同一段代码。 */
export type GameCamPos = readonly [number, number, number];

/** 三机位的全部可验收参数（读数走 `__gameCam.snapshot()`；改这里就是改相机行为，别在别处写死）。 */
export const GAME_CAM = {
  /** 任何一次机位切换的过渡时长（ms）。主人要求 ≤0.6 s，这里就取上限。 */
  transitionMs: 600,
  /** NPC 正面机位的基准距离（m）：站在她正前方、看得见脸与上半身。 */
  npcFrontDistance: 1.6,
  /** 点 NPC 拉近到的距离（m）。 */
  npcCloseDistance: 0.8,
  /** 距离上下限（m）：双指捏合 / 滚轮只能在这一段里走。 */
  distanceMin: 0.8,
  distanceMax: 1.6,
  /** 自由环视上限（度）：与工坊米制档那套「小幅环视」同一个数（沿用旧 handler 的限幅）。 */
  freeLookMaxYawDeg: GS_LOOK.yawMaxDeg,
  freeLookMaxPitchDeg: GS_LOOK.pitchMaxDeg,
  /** 灵敏度（弧度/px）也与 gsLook 同一个数：一指拖满约 75 px = 6°。 */
  freeLookYawPerPx: GS_LOOK.yawPerPx,
  freeLookPitchPerPx: GS_LOOK.pitchPerPx,
  /** 捏合 / 滚轮的距离灵敏度（m/px）：手指横向挪 200 px = 0.8 m（0.8 ↔ 1.6 的整段）。 */
  zoomPerPx: 0.004,
  /**
   * 商店里一指起手，多少 px 之内算**点击**（点 NPC 拉近到 0.8 m），超过才算**自由环视**。
   * ★ 2026-11-28 真机 P4：起手落在 NPC 脸上时旧写法直接不接手势 ⇒ 横拖 180 px 没有环视，
   *   松手却被 R3F 补发的那一发 click 判成"点 NPC"。8 px = 手指点按的抖动上限
   *   （与 GameLayer「点栏外收起」、TableCatcher 的 click 护栏同一个数）。
   */
  lookDragClickPx: 8,
  /** 距离跟随的平滑时间常数（1/s）：点 NPC 不是瞬移到脸上，约 0.2 s 贴过去。 */
  distanceEasePerSec: 12,
} as const;

/** 环视上限（弧度） */
export const FREE_LOOK_YAW_MAX = (GAME_CAM.freeLookMaxYawDeg * Math.PI) / 180;
/** 环视俯仰上限（弧度） */
export const FREE_LOOK_PITCH_MAX = (GAME_CAM.freeLookMaxPitchDeg * Math.PI) / 180;

/** 把环视偏移夹进 ±6°/±3°（正 = 视线左 / 上，与 gsLook 同向）。 */
export function clampFreeLook(yaw: number, pitch: number): { yaw: number; pitch: number } {
  return {
    yaw: Math.min(FREE_LOOK_YAW_MAX, Math.max(-FREE_LOOK_YAW_MAX, yaw)),
    pitch: Math.min(FREE_LOOK_PITCH_MAX, Math.max(-FREE_LOOK_PITCH_MAX, pitch)),
  };
}

/** 把到 NPC 的距离夹进 0.8~1.6 m。坏值（NaN）按基准距离算，绝不把 NaN 送进相机。 */
export function clampNpcDistance(distance: number): number {
  if (!Number.isFinite(distance)) return GAME_CAM.npcFrontDistance;
  return Math.min(GAME_CAM.distanceMax, Math.max(GAME_CAM.distanceMin, distance));
}

/** 叉积（纯数组；与 three 的 Vector3.cross 同一条右手规则） */
function cross(a: GameCamPos, b: GameCamPos): GameCamPos {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(v: GameCamPos): GameCamPos {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!(len > 1e-8)) return [0, 0, -1];
  return [v[0] / len, v[1] / len, v[2] / len];
}

/** 罗德里格斯：向量绕单位轴旋转 rad（与 three 的 applyAxisAngle 同一个方向）。 */
function rotate(v: GameCamPos, axis: GameCamPos, rad: number): GameCamPos {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const k = cross(axis, v);
  const d = axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2];
  return [
    v[0] * c + k[0] * s + axis[0] * d * (1 - c),
    v[1] * c + k[1] * s + axis[1] * d * (1 - c),
    v[2] * c + k[2] * s + axis[2] * d * (1 - c),
  ];
}

/**
 * NPC 正面机位的位姿：站在她**正前方** distance 米、与头同高，看向她的头。
 * ★ 用头骨世界坐标 + 面朝方向现算，不写死世界坐标：换模型 / 挪站位 / 老场景与米制房两套布局都成立。
 * ★ 自由环视是**转视线**（位置不动）：右拖看左、下拖看上；只 ±6°/±3°，离她 0.8 m 时也不会把她转出画。
 */
export function npcFrontPose(
  head: GameCamPos,
  forward: GameCamPos,
  distance: number,
  yaw: number,
  pitch: number,
): { pos: [number, number, number]; look: [number, number, number] } {
  const d = clampNpcDistance(distance);
  const f = normalize(forward);
  const pos: GameCamPos = [head[0] + f[0] * d, head[1] + f[1] * d, head[2] + f[2] * d];
  let dir = normalize([head[0] - pos[0], head[1] - pos[1], head[2] - pos[2]]);
  dir = rotate(dir, [0, 1, 0], yaw);
  const right = normalize(cross(dir, [0, 1, 0]));
  dir = rotate(dir, right, pitch);
  const look: GameCamPos = [pos[0] + dir[0] * Math.max(0.2, d), pos[1] + dir[1] * Math.max(0.2, d), pos[2] + dir[2] * Math.max(0.2, d)];
  return { pos: [pos[0], pos[1], pos[2]], look: [look[0], look[1], look[2]] };
}

// ─────────────────────────────────────────────────────────────────────────────
// 桌面俯视机位（`tableTop`）：位姿从"桌面 AABB + 5 个卡位 + HUD 有效带"解出来
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 桌面玩法面在世界坐标里的 AABB（米制）。**"桌面多大"只有这一处**：
 * 相机取景、卡位命中、拖拽落点换算（`scene/slotScreen`）全读它。
 *
 *  · x 是世界 x（房间的 s 轴）：`GS_TABLE.w` = 1.17；
 *  · z 是世界 z（房间纵深、桌面长轴）：`GS_TABLE.d` = 2.15，**整体被 `GS_TABLE_SHIFT.z` 挪过 −0.20**；
 *  · y = 0 是桌面顶面（表体往下包）。
 *  ⚠ 木框/桌沿在玩法面之外（`splatLen` 2.50 那两截 + 四周护栏），**不算可放置区域**：
 *    可放卡的地方就是这张 2.15×1.17 的毡面（规则也只认 5 个卡位）。
 */
export const TABLE_AABB = {
  x0: -GS_TABLE.w / 2,
  x1: GS_TABLE.w / 2,
  z0: GS_TABLE_SHIFT.z - GS_TABLE.d / 2,
  z1: GS_TABLE_SHIFT.z + GS_TABLE.d / 2,
  y: 0,
} as const;

/**
 * **整张桌面**（玩法面 + 木框/桌沿）的世界轮廓 —— 主人第 1 条把木框也算桌面区域。
 * 长边木沿外沿 x = ±(w/2 + 0.03 + 0.015) = ±0.63；两端按 splat 里那张 2.50 m 桌面 ±1.25
 * 再各让 0.03（短边木沿）⇒ z ∈ [−1.28, +1.28]。
 * ★ 用途两处：① 相机取景的"整桌不出画"以它为准（比玩法面大一圈）；
 *   ② 验收的"整张桌面占画面比"以它为准（与 `TableScene.AcceptProbe.tableLeftPct/RightPct` 同量）。
 */
export const TABLE_WHOLE_AABB = { x0: -0.63, x1: 0.63, z0: -1.28, z1: 1.28, y: 0 } as const;

/**
 * 俯视机位的全部可验收参数。改相机行为只改这里。
 *
 * ★ 为什么俯角取 80°：主人给的区间是 70°~90°、建议 80°±5。取 80° 有两个量出来的原因：
 *   ① 70° 以下桌面的"深"被压扁（俯视感不足）；90° 正上方时 lookAt 的 up 退化（画面会绕视线轴
 *      任意转，见 2026-11-28 的直拍：相机正上方那一帧桌面竖过来了），h/tanθ 也发散；
 *   ② 80° 时相机离桌心水平只有 0.26 m，整张桌子在画面里是"几乎正俯视 + 一点点透视"。
 * ★ `safeTop` / `safeBottom` 是**兜底值**：GameLayer 会量真实 DOM（顶栏下沿 / 底带上沿，
 *   相对画布 CSS px）喂给 `setGameCamSafeBand`，量不到（还没挂 / 商店阶段整条收起）时用这两个数。
 *   852×348 实测：顶栏 60~106（下沿 106）、底带 287~342（上沿离画布下沿 61）。
 */
export const TABLE_TOP_CAM = {
  /** 与 Canvas 的 camera fov 同一个数（StudioPage 写着 fov: 50） */
  fov: 50,
  /** 俯角：相机 → 桌心（度）。80° = 主人给的 80±5 的中心。 */
  depressionDeg: 80,
  /**
   * HUD 顶栏下沿（从画布上沿量的 CSS px）兜底。
   * ★ 2026-11-29（`feat/ui-topbar-leaderboard`）：顶栏与右上角那排圆键并成一行（行首 = 安全区 + 8、
   *   行高 44）⇒ 下沿 = env(safe-area-inset-top) + 52。浏览器 / 模拟器 env=0 → **52**；
   *   真机 788×351.43 画布是 41 + 52 = **93**（上一版是 141，让出来的 48 px 全给了玩法面）。
   *   真机绝不能读这个兜底数：GameLayer 在 table/shop 每次换阶段都重量，量到就覆盖；
   *   量不到（HUD 还没挂）时相机先用兜底值，等 ResizeObserver 把顶栏/底带挂上后再重解
   *   （poseCache 按 band 失效）。
   */
  safeTop: 52,
  /** HUD 底带上沿到底画布下沿的距离（CSS px）兜底（同上，真机 53） */
  safeBottom: 61,
  /** 卡位与 HUD 带之间至少留的像素（卡位不许被顶栏/底带压住） */
  margin: 1,
  /** 桌面四条边在画面里至少留的像素（整张桌子都要在画面内） */
  edgePad: 4,
} as const;

export interface TableTopPose {
  pos: [number, number, number];
  look: [number, number, number];
  /** 相机 → 桌心的俯角（度）：由构造保证 = TABLE_TOP_CAM.depressionDeg */
  depressionDeg: number;
  /** 相机到桌心的距离（m） */
  distance: number;
}

/** 画布上的一个矩形（CSS px，左上原点） */
export interface CanvasRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 俯视机位的验收读数（`__gameCam.snapshot().tableTopProbe`）：全部是画布 CSS px */
export interface TableTopProbe {
  pose: TableTopPose;
  /** HUD 顶栏下沿 / 底带上沿（画布 CSS px，含 margin 之前的值） */
  safe: { top: number; bottom: number; height: number };
  /** 桌面玩法面四角（顺序：远左、远右、近左、近右；远 = NPC 那一侧） */
  tableCorners: [number, number][];
  table: {
    aabb: { x0: number; x1: number; z0: number; z1: number };
    /** 投影包围盒（CSS px） */
    rect: CanvasRect;
    /** 桌面投影面积 / 整块画布 */
    areaPct: number;
    /** 桌面投影面积 / 有效可视区（画布扣掉顶栏与底带）—— 主人第 2 条"9 成"的口径 */
    areaPctOfSafe: number;
    /** 宽 / 高 占画布的比例 */
    widthPct: number;
    heightPct: number;
    /** 四角都在这块画布内（含 edgePad） */
    insideCanvas: boolean;
  };
  /** 5 个卡位（含卡面尺寸）的投影矩形；`inSafe` = 整块落在顶栏与底带之间 */
  slots: Array<{ name: string; rect: CanvasRect; inSafe: boolean }>;
  /** 卡组堆 / 合成铭牌：这两样不在"卡位"里，但也要在画面内（铭牌可能被底带压住一半，如实报） */
  props: {
    deck: CanvasRect;
    pad: CanvasRect;
    deckInside: boolean;
    padInside: boolean;
  };
  /** NPC 头骨投影（不在画面内 = y < 0 或超左右；俯视机位取景就是要她整颗出画） */
  npcHead: [number, number];
  npcHeadOutOfFrame: boolean;
  /** 桌面投影面积（CSS px²）/ 有效可视区面积（CSS px²） */
  areas: { table: number; canvas: number; safe: number };
  /** **整张桌面**（玩法面 + 木框/桌沿）的投影：主人第 1 条把木框也算桌面区域，单独给一行 */
  whole: {
    corners: [number, number][];
    rect: CanvasRect;
    areaPct: number;
    areaPctOfSafe: number;
    insideCanvas: boolean;
  };
  /** 桌面左边缘内侧 5 cm 那一点（世界 → 画布）：验收"左边缘 5cm 内也能放卡"的换算样本 */
  leftEdge5cm: { world: [number, number, number]; screen: [number, number] };
}

/** 相机基（与 three 的 `lookAt(up = (0,1,0))` 同一套）：right / up / forward（视线方向） */
function camBasis(pos: GameCamPos, look: GameCamPos): { r: GameCamPos; u: GameCamPos; f: GameCamPos } {
  const f = normalize([look[0] - pos[0], look[1] - pos[1], look[2] - pos[2]]);
  // right = f × 世界上（与 three 的 Matrix4.lookAt 同一条：x = up × z，这里 z = -f）
  const r = normalize(cross([0, 1, 0], [-f[0], -f[1], -f[2]]));
  const u = cross([-f[0], -f[1], -f[2]], r);
  return { r, u, f };
}

/**
 * 世界点 → 画布 CSS px（左上原点）。`null` = 在相机背后。
 * ★ 相机没有 viewOffset（俯视机位**不再用**取景右移，见 docs/game-camera-phases.md §9.3）：
 *   这里是 NDC → 画布的直换，画布尺寸一变取景跟着按比例变。
 */
export function projectToCanvas(
  pose: { pos: GameCamPos; look: GameCamPos },
  viewW: number,
  viewH: number,
  p: GameCamPos,
  fovDeg: number = TABLE_TOP_CAM.fov,
): [number, number] | null {
  const { r, u, f } = camBasis(pose.pos, pose.look);
  const d: GameCamPos = [p[0] - pose.pos[0], p[1] - pose.pos[1], p[2] - pose.pos[2]];
  const depth = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
  if (depth <= 1e-6) return null;
  const tanV = Math.tan((fovDeg * Math.PI) / 360);
  const tanH = tanV * (viewW / viewH);
  const sx = (d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / (depth * tanH);
  const sy = (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / (depth * tanV);
  return [((sx + 1) / 2) * viewW, ((1 - sy) / 2) * viewH];
}

/**
 * 俯视机位的**位姿求解**：给定画布宽高比与 HUD 有效带，解出"5 个卡位刚好占满有效带、
 * 玩法面四角都在画面内"的那一台相机。
 *
 * 未知量只有两个：相机高 `h` 与视线目标高 `ly`（位姿 = 相机在 (h/tanθ, h, 桌心 z)、看向
 * (0, ly, 桌心 z)，俯角对桌心恒 80°）。
 *
 * ★★ 2026-11-28 第 3 版（`feat/game-overhead-device-fit`，真机 80.5% → 92.4%）：
 *   第 2 版有两处只在模拟器上才对的假设，40 px 状态栏的真机上（有效带只有 144.43 px）踩到：
 *   ① **贴两头解**：把角色位近沿钉在带下沿、场景位远沿钉在上沿。带一窄就只能把相机拉远，
 *      玩法面只剩 80.5%；更糟的是旧代码的"拉远"是 1.06 倍一步的粗搜，一旦触发，
 *      还会把整桌在**画布**里重新居中 —— 卡位当场离开有效带（真机读数：场景位 y=107 px，
 *      带上沿 141 px）。**"拉远之后卡位比带矮"时该在带里居中，不是在画布里居中**。
 *   ② 拉远量粗搜最后停在"多拉 6%"那一档，白丢一截占比。
 *   ⇒ 现在把约束写成两条各自单调的线，各自二分到底、取更严的一条：
 *      · `hBand`：卡位排的深度跨度刚好等于有效带高（再近就压 HUD）；
 *      · `hCanvas`：玩法面四角都在画布内（再近桌沿出画）。
 *      `h = max(hBand, hCanvas)`；`ly` 不"贴下沿"，而是把**卡位排在有效带里居中**
 *      （hBand 那档与旧的贴两头等价；hCanvas 那档卡位比带矮，居中自然不会跑出带）。
 *   真机（画布 788×351.43、有效带 141/53 ⇒ 157.43 px、卡位排 ±0.23 m）实测：玩法面 **92.34%**
 *   有效带（画布 41.4%）、5 卡位全部 inSafe、玩法面四角在画布内（y 99.1~347.4）；
 *   模拟器 852×348 那组读数逐字节不变（94.2% / pos (0.270, 1.529, 0) / look (0, 0.282, 0)）。
 *
 * ★ 设备无关：有效带由 GameLayer 用 DOM 实测（顶栏下沿 / 底带上沿，相对画布 CSS px）后
 *   `setGameCamSafeBand` 喂进来；状态栏 / 刘海只体现在"顶栏下沿更靠下"这一件事上，
 *   相机这边一个机型常量都不读。量不到时用 TABLE_TOP_CAM.safeTop/safeBottom 兜底。
 * ★ 有效带越窄，玩法面占比的几何上限越低（投影面积 ∝ 带高²，分母 ∝ 带高）；
 *   所以"≥90%"不是相机这一侧单独能保的，构建期 `check-game-matchflow` 拿真机有效带实算断言，
 *   HUD 再长高 / 底带再变厚会当场红。
 */
export function tableTopPose(
  aspect: number,
  viewH: number,
  bandTop: number = TABLE_TOP_CAM.safeTop,
  bandBottom: number = TABLE_TOP_CAM.safeBottom,
): TableTopPose {
  const A = Number.isFinite(aspect) && aspect > 0.1 ? aspect : 852 / 348;
  const H = Number.isFinite(viewH) && viewH > 1 ? viewH : 348;
  const W = A * H;
  const dep = (TABLE_TOP_CAM.depressionDeg * Math.PI) / 180;
  const tanDep = Math.tan(dep);
  // ★ 横向居中按**整张桌子**（含木框）的中心：玩法面是刻意偏 −z 0.20 m 的（GS_TABLE_SHIFT），
  //   拿玩法面中心当构图中心会让整桌在画面里偏左半个木端板（方窗实测左沿 −6.8 px）。
  const zc = (TABLE_WHOLE_AABB.z0 + TABLE_WHOLE_AABB.z1) / 2;
  // 有效带（画布 CSS px）：顶栏下沿 / 底带上沿，各留 margin
  const topTarget = Math.min(Math.max(bandTop, 0), H * 0.5) + TABLE_TOP_CAM.margin;
  const botTarget = Math.min(Math.max(H - bandBottom, H * 0.5), H) - TABLE_TOP_CAM.margin;
  const bandMid = (topTarget + botTarget) / 2;
  // 卡位在深度方向的两个极端沿（牌在桌上转 90°：世界 x 方向占的是卡高 GS_CARD.h）
  const roleNear = GS_SLOTS.roleAlong + (GS_CARD.h / 2) * GS_SLOTS.roleScale;
  const sceneFar = GS_SLOTS.sceneX - (GS_CARD.h / 2) * GS_SLOTS.sceneScale;
  /** 给定相机高 h 与视线目标高 ly：世界点 (x, 0, zc) 投到画布上的 y */
  const screenY = (x: number, h: number, ly: number): number => {
    const pos: GameCamPos = [h / tanDep, h, zc];
    const p = projectToCanvas({ pos, look: [0, ly, zc] }, W, H, [x, 0, zc]);
    return p ? p[1] : Number.POSITIVE_INFINITY;
  };
  /**
   * 给定 h，解 ly 把**两排卡位的中线**压在有效带中线上。
   * · 卡位跨度 == 带高时，等价于旧的"近沿贴下沿 / 远沿贴上沿"；
   * · 拉远之后（h = hCanvas > hBand）跨度 < 带高，卡位在带里居中 —— 这是修 ① 的那一下。
   * 单调：ly 越大内容整体越往下（screenY 越大），二分 60 次。
   */
  const fitLy = (h: number): number => {
    let lo = -8;
    let hi = 8;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if ((screenY(roleNear, h, mid) + screenY(sceneFar, h, mid)) / 2 > bandMid) hi = mid;
      else lo = mid;
    }
    return (lo + hi) / 2;
  };
  /** 给定 h 时两排卡位在画布上占多高（h 越大越小 ⇒ 单调） */
  const slotSpan = (h: number): number => {
    const ly = fitLy(h);
    return screenY(roleNear, h, ly) - screenY(sceneFar, h, ly);
  };
  /** hBand：卡位跨度刚好等于有效带高（再近就压 HUD）。带太窄时跨度封顶在带高。 */
  let lo = 0.2;
  let hi = 80;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (slotSpan(mid) > botTarget - topTarget) lo = mid;
    else hi = mid;
  }
  const hBand = (lo + hi) / 2;
  /**
   * hCanvas：玩法面四角都在画布内（横竖各留 edgePad）。
   * 横屏电话上深/宽都够，永远在 hBand 那一档；方窗 / 竖屏（浏览器 dev、ROM 拒绝转屏）
   * 与"真机带窄到必须贴近桌面"时才由它说话 —— 相机往后拉，直到四角进画。
   */
  const tableCornersWorld: GameCamPos[] = [
    [TABLE_AABB.x0, 0, TABLE_AABB.z0],
    [TABLE_AABB.x1, 0, TABLE_AABB.z0],
    [TABLE_AABB.x0, 0, TABLE_AABB.z1],
    [TABLE_AABB.x1, 0, TABLE_AABB.z1],
  ];
  const cornersInside = (h: number): boolean => {
    const ly = fitLy(h);
    const pos: GameCamPos = [h / tanDep, h, zc];
    // 1e-6 容差：二分出来的 h 是"刚好贴住 edgePad"的那一档，两次投影的浮点误差
    // 会让同一台相机在验收读数里差出 1e-9 px、被判成出画（方窗实测踩到过）。
    return tableCornersWorld.every((p) => {
      const q = projectToCanvas({ pos, look: [0, ly, zc] }, W, H, p);
      return (
        !!q &&
        q[0] >= TABLE_TOP_CAM.edgePad - 1e-6 &&
        q[0] <= W - TABLE_TOP_CAM.edgePad + 1e-6 &&
        q[1] >= TABLE_TOP_CAM.edgePad - 1e-6 &&
        q[1] <= H - TABLE_TOP_CAM.edgePad + 1e-6
      );
    });
  };
  let hCanvas = 0.2;
  if (!cornersInside(hCanvas)) {
    let a = 0.2;
    let b = 80;
    for (let i = 0; i < 60; i++) {
      const mid = (a + b) / 2;
      if (cornersInside(mid)) b = mid;
      else a = mid;
    }
    hCanvas = (a + b) / 2;
  }
  const h = Math.max(hBand, hCanvas);
  const ly = fitLy(h);
  const pos: GameCamPos = [h / tanDep, h, zc];
  const look: GameCamPos = [0, ly, zc];
  return {
    pos: [pos[0], pos[1], pos[2]],
    look: [look[0], look[1], look[2]],
    depressionDeg: (Math.atan2(pos[1], pos[0] - 0) * 180) / Math.PI,
    distance: Math.hypot(pos[1], pos[0]),
  };
}

/** 卡位（含卡面尺寸）在世界坐标里的名字 + 中心 + 半宽/半深。5 个卡位与 `layout.GS_SLOTS` 同一份。 */
function slotFootprints(): Array<{ name: string; x: number; z: number; hx: number; hz: number; kind: "role" | "scene" }> {
  const roleHx = (GS_CARD.h / 2) * GS_SLOTS.roleScale;
  const roleHz = (GS_CARD.w / 2) * GS_SLOTS.roleScale;
  const out: Array<{ name: string; x: number; z: number; hx: number; hz: number; kind: "role" | "scene" }> = [];
  for (let i = 0; i < 4; i++) {
    const along = (i - 1.5) * GS_SLOTS.roleDx;
    out.push({
      name: `role${i}`,
      x: GS_SLOTS.roleAlong,
      z: along + (GS_SLOTS.roleShift ?? 0),
      hx: roleHx,
      hz: roleHz,
      kind: "role",
    });
  }
  out.push({
    name: "scene",
    x: GS_SLOTS.sceneX,
    z: GS_SLOTS.sceneZ,
    hx: (GS_CARD.h / 2) * GS_SLOTS.sceneScale,
    hz: (GS_CARD.w / 2) * GS_SLOTS.sceneScale,
    kind: "scene",
  });
  return out;
}

/**
 * 俯视机位的**验收读数**（`__gameCam.snapshot().tableTopProbe`，也供 `check-game-matchflow` 在 Node 里跑）。
 * 全部是画布 CSS px；占比按**画布**与**有效可视区**两个口径都给（主人第 2 条要的是后者）。
 */
export function tableTopProbe(
  aspect: number,
  viewH: number,
  bandTop: number = TABLE_TOP_CAM.safeTop,
  bandBottom: number = TABLE_TOP_CAM.safeBottom,
): TableTopProbe {
  const A = Number.isFinite(aspect) && aspect > 0.1 ? aspect : 852 / 348;
  const H = Number.isFinite(viewH) && viewH > 1 ? viewH : 348;
  const W = A * H;
  const pose = tableTopPose(A, H, bandTop, bandBottom);
  const cam = { pos: pose.pos as GameCamPos, look: pose.look as GameCamPos };
  const safeTop = Math.min(Math.max(bandTop, 0), H * 0.5);
  const safeBot = Math.min(Math.max(bandBottom, 0), H * 0.5);
  const safeH = Math.max(1, H - safeTop - safeBot);
  const project = (x: number, y: number, z: number) => projectToCanvas(cam, W, H, [x, y, z]);
  const corners: [number, number][] = [
    [TABLE_AABB.x0, 0, TABLE_AABB.z0],
    [TABLE_AABB.x1, 0, TABLE_AABB.z0],
    [TABLE_AABB.x0, 0, TABLE_AABB.z1],
    [TABLE_AABB.x1, 0, TABLE_AABB.z1],
  ].map(([x, y, z]) => project(x, y, z) ?? ([0, 0] as [number, number]));
  const order: [number, number][] = [corners[0], corners[1], corners[3], corners[2]];
  // 桌面投影 = 四边形（透视下是梯形）：鞋带公式
  const shoe = (pts: [number, number][]) =>
    Math.abs(
      pts.reduce((acc, p, i) => {
        const q = pts[(i + 1) % pts.length];
        return acc + p[0] * q[1] - q[0] * p[1];
      }, 0),
    ) / 2;
  const tableArea = shoe(order);
  /**
   * **整张桌面**（玩法面 + 木框/桌沿）：主人第 1 条把木框也算桌面区域。外沿取
   * 长边木沿 x = ±(w/2 + 0.03 + 0.015) = ±0.63、两端按 splat 那张 2.50 m 桌面 ±1.25
   * 再各让 0.03（短边木沿）—— 与 `TableScene.AcceptProbe.tableLeftPct/tableRightPct` 同一组量。
   * 它比玩法面大 1.5 cm 一圈 + 两端各 17.5 cm，是"整张桌子"在画面里的真实轮廓。
   */
  const wholeCorners: [number, number][] = [
    [-0.63, 0, -1.28],
    [0.63, 0, -1.28],
    [0.63, 0, 1.28],
    [-0.63, 0, 1.28],
  ].map(([x, y, z]) => project(x, y, z) ?? ([0, 0] as [number, number]));
  const wholeArea = shoe(wholeCorners);
  const xs = order.map((p) => p[0]);
  const ys = order.map((p) => p[1]);
  const rect: CanvasRect = {
    x: Math.min(...xs),
    y: Math.min(...ys),
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
  };
  const toRect = (pts: [number, number][]): CanvasRect => {
    const px = pts.map((p) => p[0]);
    const py = pts.map((p) => p[1]);
    return { x: Math.min(...px), y: Math.min(...py), w: Math.max(...px) - Math.min(...px), h: Math.max(...py) - Math.min(...py) };
  };
  const slots = slotFootprints().map((s) => {
    const pts: [number, number][] = [];
    for (const dx of [-s.hx, s.hx]) {
      for (const dz of [-s.hz, s.hz]) {
        const p = project(s.x + dx, 0, s.z + dz);
        if (p) pts.push(p);
      }
    }
    const r = toRect(pts);
    const inSafe = r.y >= safeTop - 0.01 && r.y + r.h <= H - safeBot + 0.01;
    return { name: s.name, rect: r, inSafe };
  });
  const deckPts: [number, number][] = [];
  for (const dx of [-0.09, 0.09]) for (const dz of [-0.07, 0.07]) {
    const p = project(GS_DECK_POS[0] + dx, 0, GS_DECK_POS[2] + dz);
    if (p) deckPts.push(p);
  }
  const deck = toRect(deckPts);
  // 铭牌热区四角：姿态公式与 `TableScene.AcceptProbe` 同一套（法线 (cos tilt, sin tilt, 0)、
  // 高度方向 (−sin tilt, cos tilt, 0)、宽度沿世界 z）—— 那一份是运行时读数，这一份是取景读数。
  const padPts: [number, number][] = [];
  const tilt = GS_PAD.tilt;
  const padCx = GS_PAD.x + 0.03 + (GS_PAD.hitH / 2) * Math.sin(tilt);
  const padCy = GS_PAD.baseH + 0.03 + (GS_PAD.hitH / 2) * Math.cos(tilt);
  for (const dz of [-GS_PAD.hitW / 2, GS_PAD.hitW / 2]) {
    for (const dy of [-GS_PAD.hitH / 2, GS_PAD.hitH / 2]) {
      const p = project(padCx - dy * Math.sin(tilt), padCy + dy * Math.cos(tilt), GS_PAD.z + dz);
      if (p) padPts.push(p);
    }
  }
  const pad = toRect(padPts);
  const insideRect = (r: CanvasRect) => r.x >= TABLE_TOP_CAM.edgePad && r.x + r.w <= W - TABLE_TOP_CAM.edgePad && r.y >= 0 && r.y + r.h <= H;
  const npcHead = project(-0.834, 0.597, -0.23) ?? ([-1, -1] as [number, number]);
  const npcHeadOutOfFrame = npcHead[1] < 0 || npcHead[0] < 0 || npcHead[0] > W || npcHead[1] > H;
  const wholeRect = toRect(wholeCorners);
  const wholeInside =
    wholeRect.x >= 0 && wholeRect.x + wholeRect.w <= W && wholeRect.y >= 0 && wholeRect.y + wholeRect.h <= H;
  // 左边缘内侧 5 cm：世界 +z 那一端（屏幕上 = 左边），角色排所在的那条深度线上取一点
  const leftWorld: [number, number, number] = [GS_SLOTS.roleAlong, 0, TABLE_AABB.z1 - 0.05];
  const leftScreen = project(leftWorld[0], leftWorld[1], leftWorld[2]) ?? ([-1, -1] as [number, number]);
  return {
    pose,
    safe: { top: safeTop, bottom: safeBot, height: safeH },
    tableCorners: order,
    table: {
      aabb: { x0: TABLE_AABB.x0, x1: TABLE_AABB.x1, z0: TABLE_AABB.z0, z1: TABLE_AABB.z1 },
      rect,
      areaPct: (tableArea / (W * H)) * 100,
      areaPctOfSafe: (tableArea / (W * safeH)) * 100,
      widthPct: (rect.w / W) * 100,
      heightPct: (rect.h / H) * 100,
      insideCanvas:
        rect.x >= TABLE_TOP_CAM.edgePad - 1e-3 &&
        rect.x + rect.w <= W - TABLE_TOP_CAM.edgePad + 1e-3 &&
        rect.y >= -1e-3 &&
        rect.y + rect.h <= H + 1e-3,
    },
    slots,
    props: { deck, pad, deckInside: insideRect(deck), padInside: insideRect(pad) },
    npcHead,
    npcHeadOutOfFrame,
    areas: { table: tableArea, canvas: W * H, safe: W * safeH },
    whole: {
      corners: wholeCorners,
      rect: wholeRect,
      areaPct: (wholeArea / (W * H)) * 100,
      areaPctOfSafe: (wholeArea / (W * safeH)) * 100,
      insideCanvas: wholeInside,
    },
    leftEdge5cm: { world: leftWorld, screen: leftScreen },
  };
}

