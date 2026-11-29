// 大厅首屏的两张主卡（2026-11-29，阶段 3A：创意对对碰的门面）。
//
// 首屏原来就是 `MatchLobbyB`（三张模式卡 + 铜主键 + 票根）。现在把它**原样**收进「经典对局」子屏，
// 首屏只回答一个问题：**玩哪一个**——
//   · 创意对对碰（新玩法）：先预选卡组，再 4/8 匹配，6 段逐段出片竞争；
//   · 经典对局（原经济玩法）：4/8 人匹配、自定义房间、凭码加入、公开房 —— 一个字段都没改。
// ★ 「点卡片只选中」的心智在这一屏变成「点卡片 = 进那个玩法的下一屏」：两个玩法是并列入口，
//   各自下一秒要的东西不一样（一个要卡组、一个是模式 + 主键），没有共同的"主键"可摆。
// ★ 视觉沿用 B 案（铜线 + 织物）：厚卡是同一套渐变 / 内描边 / 衬线标题；图标**零新图** ——
//   创意对对碰用现有的 `public/cards/tarot-back.jpg` 叠成三张卡背，经典对局是纯 CSS 的黄铜徽记。
// ★ 热区：整张卡就是按钮（288×76 起），≥44×44。
import { Trans, useLingui } from "@lingui/react/macro";
import { useLobby } from "../lobbyStore";

interface ModeCard {
  key: "duel" | "classic";
  title: string;
  line: string;
  badge: string;
  /** 点这一下是"进下一屏"，不是开局 */
  action: () => void;
}

export default function LobbyModeSelect({ guest }: { guest: boolean }) {
  const { t } = useLingui();
  const openClassic = useLobby((s) => s.openClassic);
  const openDuelDeck = useLobby((s) => s.openDuelDeck);

  /**
   * 游客（2026-11-29 主人收紧）：两个玩法都**进得去** —— 预选页 / 经典子屏都是只读的样板间，
   * 与改动之前"游客能在大厅里选模式、只是开不了局"一致；真正要"游玩"的那两下
   * （经典铜主键、对对碰的「开始匹配」）才由各自那一屏弹升级卡（`blockedForGuest("play")` 一处）。
   */
  const cards: ModeCard[] = [
    {
      key: "duel",
      title: t`创意对对碰`,
      line: t`用自己的卡组，6 段逐段出片竞争`,
      badge: t`新玩法 · 选卡组`,
      action: openDuelDeck,
    },
    {
      key: "classic",
      title: t`经典对局`,
      line: t`4 / 8 人匹配、自定义房间、凭码加入`,
      badge: t`原经济玩法`,
      action: openClassic,
    },
  ];

  return (
    <div className="absolute inset-0" data-lobby-screen="home-mode-select">
      {/* 左列：手写标题 + 两张主卡（与 B 案原左列同一个位置；中间留给 3D 的窗与月亮）。
          ★ 三扇门（视频流 / 创意工坊 / 我的）仍在底部正中，由 ui/LobbyPortals 画 —— 这里不碰。 */}
      <div className="absolute bottom-3 left-3 z-[2] flex w-[min(19.5rem,36vw)] flex-col">
        <span className="lobby-eyebrow">
          <Trans>窗下 · 两张桌子</Trans>
        </span>
        <div className="lobby-hand mt-0.5 leading-none">
          <Trans>玩哪一桌？</Trans>
        </div>
        <div data-guide="lobby-mode-cards" className="mt-1.5 flex w-full flex-col gap-1.5" role="group" aria-label={t`选一个玩法`}>
          {/* ★ 两颗字面量分开写（不走 map）：`data-guide` 的名字是 check-guides / check-game-ingame
              按字面量找的，塞进对象字段里就读不到（那一步会默默退成居中卡片）。 */}
          <ModeCardButton card={cards[0]} guide="lobby-duel-card" />
          <ModeCardButton card={cards[1]} guide="lobby-classic-card" />
        </div>
        <p className="lobby-note mt-1.5">
          {guest ? (
            <Trans>游客可以进去看；开局与匹配要正式账号（点主键时会给升级入口）。</Trans>
          ) : (
            <Trans>创意对对碰要先选卡组；经典对局的四样入口一个没动。</Trans>
          )}
        </p>
      </div>
    </div>
  );
}

/** 一张主卡（两颗共用同一个长相；`data-guide` 由调用方以字面量给，见上面的 ★）。 */
function ModeCardButton({ card, guide }: { card: ModeCard; guide: "lobby-duel-card" | "lobby-classic-card" }) {
  const { t } = useLingui();
  return (
    <button
      type="button"
      data-guide={guide}
      data-lobby-mode-card={card.key}
      onClick={card.action}
      aria-label={t`${card.title}（${card.line}）`}
      className={`lobby-mode-card ${card.key === "duel" ? "is-duel" : "is-classic"}`}
    >
      <span aria-hidden className="lobby-mode-art">
        {card.key === "duel" ? (
          <span className="lobby-mode-stack">
            <i />
            <i />
            <i />
          </span>
        ) : (
          <span className="lobby-mode-emblem">
            <b>4</b>
            <em>8</em>
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <b className="block truncate">{card.title}</b>
        <em className="block truncate">{card.line}</em>
      </span>
      <span className="lobby-mode-badge">{card.badge}</span>
    </button>
  );
}
