// 投票 / 点赞全屏页（2026-11-28 主人规格）—— 单机对局进投票阶段时**整屏盖住**那一屏。
//
// ★ 为什么是整屏而不是原来那块底部面板：主人点名"屏幕渐黑切到专用全屏页，轮流播放每人的段"。
//   这里从桌上那层（z-30）升到 z-40，画面先**渐黑**（黑色幕 0→1，400 ms），黑稳了再挂内容；
//   内容的入场沿用 `ingame-rise`（本仓对局内那一套 160 ms 淡入），不新造一套动效。
// ★ 一个数都不在这里算：
//   · 谁的片子 / 能不能赞 / 能不能投 / 还差几个人表态 —— 全是 `view.scoringViewOf`（它去问 scoring + rules）；
//   · 段分预览 —— `scoring.segmentScoreOf`（与结算写账本同一份公式）；
//   · 投票合法性（不能投自己、一人一票）—— 按钮的 enabled / reason 来自 scoring 的 likeStateOf / voteStateOf，
//     与 rules.likeEntry / voteEntry 的真回执同源。界面**只**把 reason 说成人话。
// ★ 点赞 / 投票两个动作摆在同一屏：展映阶段能点赞；`◆` 要等"进入投票"（AI 的票在 enterVoting 那一拍投完）。
//   自己那条两个键都是禁用态，并且写明"不能赞/投自己"（截图验收点名的禁用态）。
// ★ 阶段推进只有两颗键：展映 → 投票（enterVoting）、投票 → 看排行榜（finishScoring → settle）。
//   不在组件里直接调 rules / 改 state。
import { useEffect, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { gameCardArt, placeholderColors, placeholderHue } from "../art";
import { duelSegmentOf, isDuel } from "../duel/duelGame";
import { gameCardName, playerName } from "../labels";
import { MATCH_PHASES, SEGMENT_SECONDS, segmentScoreOf } from "../scoring";
import { segmentNoOf } from "../rules";
import { useGame } from "../store";
import { scoringViewOf } from "../view";
import type { ScoringEntryView } from "../view";

const TICK_MS = 100;
/** 渐黑幕的时长（ms）：与下面 transition-[opacity] 的 duration 同一个数 */
const CURTAIN_MS = 400;

export default function ScoringVoteStage() {
  const { t } = useLingui();
  const state = useGame((s) => s.state);
  const meId = useGame((s) => s.meId);
  const rejection = useGame((s) => s.rejection);
  const view = state ? scoringViewOf(state, meId) : null;
  const playlist = view?.playlist ?? [];
  const round = state?.round ?? 1;

  /**
   * 渐黑转场：先只画一层黑幕（0 → 1，400 ms），黑稳之后再挂内容（内容自己带 ingame-rise）。
   * ★ 不能"一上来就是黑底 + 内容"：那样切屏是瞬时的，主人要的是"渐黑切过去"。
   */
  const [ready, setReady] = useState(false);
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setCovered(true));
    const timer = setTimeout(() => setReady(true), CURTAIN_MS);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, []);

  const [index, setIndex] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [playing, setPlaying] = useState(true);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // 换一期 / 换片单长度时回到第一条（票 / 赞都只活在"本期"）
  useEffect(() => {
    setIndex(0);
    setElapsedMs(0);
    setPlaying(true);
  }, [round]);

  const current: ScoringEntryView | undefined = playlist[Math.min(index, Math.max(0, playlist.length - 1))];
  const seconds = SEGMENT_SECONDS;
  const goTo = (next: number) => {
    setIndex(Math.max(0, Math.min(playlist.length - 1, next)));
    setElapsedMs(0);
    setPlaying(true);
  };

  // 占位片：每 100 ms 走一格，10 秒到点自动切下一条（轮流播放）。
  // ★ 真出片（entry.videoUrl）交给 <video> 自己的 onEnded / timeupdate，不用计时器硬切。
  useEffect(() => {
    if (!playing || !current || current.entry.videoUrl) return;
    const timer = setInterval(() => {
      setElapsedMs((previous) => Math.min(seconds * 1000, previous + TICK_MS));
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [playing, current, seconds]);
  useEffect(() => {
    if (!current || current.entry.videoUrl) return;
    if (elapsedMs < seconds * 1000) return;
    if (index < playlist.length - 1) goTo(index + 1);
    else setPlaying(false);
  }, [elapsedMs, current, index, playlist.length, seconds]);

  if (!state || !view) return null;

  /**
   * 页头念的段号：
   *   · 经典 = rules.segmentNoOf(round)（账本 / round 是回合号 3~8）；
   *   · 对对碰 = duelSegmentOf(state)（回合号就是段号，没有事件回合）—— 判据只在 duelGame 一处。
   */
  const segmentNo = isDuel(state) ? duelSegmentOf(state) : segmentNoOf(round) || MATCH_PHASES;

  // 一屏里"我这一条"的段分预览（数与结算同一份公式）
  const scoreOf = (entry: ScoringEntryView) => {
    const roles = entry.entry.cards.filter((card) => card.type === "role").length;
    const items = entry.entry.cards.filter((card) => card.type === "item").length;
    return { roles, items, score: segmentScoreOf({ roles, items, likes: entry.likes, votes: entry.votes }) };
  };

  const likeLabel = (entry: ScoringEntryView) => {
    if (entry.like.reason === "self") return t`不能赞自己`;
    if (entry.like.reason === "liked") return t`已点赞 ♥`;
    if (entry.like.reason === "closed") return t`展映结束后才能点赞`;
    return t`♥ 点赞这一条`;
  };
  const voteLabel = (entry: ScoringEntryView) => {
    if (entry.vote.reason === "self") return t`不能投自己`;
    if (entry.vote.reason === "voted") return t`已投这一条 ◆`;
    if (entry.vote.reason === "spoken") return t`已投过（一人一票）`;
    if (entry.vote.reason === "closed") return t`进入投票后才能投`;
    return t`◆ 投这一条`;
  };
  const mine = current && current.mine ? current : null;
  const score = current ? scoreOf(current) : null;
  const canFinish = view.spoken && view.pending === 0;

  return (
    <div
      data-scoring-stage
      data-scoring-phase={view.phase}
      className={`absolute inset-0 z-40 ${ready ? "pointer-events-auto" : "pointer-events-none"}`}
    >
      {/* 渐黑幕：一开始透明（上一屏还看得见），400 ms 内黑下去；黑稳之后挂内容 */}
      <div
        aria-hidden
        className="absolute inset-0 bg-black transition-opacity duration-[400ms] ease-out motion-reduce:transition-none"
        style={{ opacity: covered ? 1 : 0 }}
      />
      {ready && (
        <div className="ingame-rise absolute inset-0 flex flex-col bg-ink text-[#f2e7d2]">
          {/* ── 抬头：A 案 HUD 语言（衬线标题 + 1px 铜线 + 6.5px 小标签 + 窄号数字）── */}
          <div className="flex flex-none items-baseline gap-3 px-3 pt-2" style={{ borderBottom: "1px solid rgb(216 178 106 / 0.3)" }}>
            <span className="lobby-serif text-[13px] font-bold tracking-[0.16em] text-[#f0e2c6]">
              <Trans>投票 / 点赞</Trans>
            </span>
            <span className="game-num text-[10px] text-[#d8b26a]">
              {/* ★ 2026-11-28（事件回合）：段号只看 segmentNo / duelSegmentOf 这一处（别拿 round 直接印） */}
              <Trans>
                第 {segmentNo} / {MATCH_PHASES} 段
              </Trans>
            </span>
            <span className="text-[8px] tracking-[0.26em] text-[#a08a66]">
              <Trans>每段 10 秒 · 6 段共 60 秒</Trans>
            </span>
            <span className="game-num ml-auto text-[10px] text-[#f7e3ae]" data-scoring-progress>
              {index + 1} / {playlist.length}
            </span>
          </div>

          {current ? (
            <div className="flex min-h-0 flex-1 gap-2 p-2">
              {/* ── 左：这一条片子（真出片放视频，没出片放占位色块）── */}
              <div className="flex min-w-0 flex-1 flex-col">
                <div
                  data-scoring-entry={current.entry.id}
                  className="relative flex min-h-0 flex-1 flex-col justify-between overflow-hidden rounded p-2"
                  style={{ background: placeholderColors(placeholderHue(current.entry.id)).background, boxShadow: "inset 0 0 0 1px rgb(216 178 106 / 0.28)" }}
                >
                  <div className="flex items-baseline gap-2 text-[10px]">
                    <span className="font-semibold text-[#f7ecd8]">{playerName(current.playerId)}</span>
                    {current.mine && (
                      <span className="rounded bg-[#d8b26a] px-1 text-[8px] font-bold tracking-[0.16em] text-ink">
                        <Trans>我的</Trans>
                      </span>
                    )}
                    <span className="game-num ml-auto text-[9px] text-[#f7e3ae]">
                      ♥ {current.likes} · ◆ {current.votes}
                    </span>
                  </div>
                  <div className="flex min-h-0 flex-1 items-center justify-center gap-2 py-1">
                    {current.entry.videoUrl ? (
                      <video
                        ref={videoRef}
                        src={current.entry.videoUrl}
                        controls
                        autoPlay
                        muted
                        playsInline
                        className="max-h-full w-auto max-w-full rounded ring-1 ring-[#d8b26a]/40"
                        onEnded={() => (index < playlist.length - 1 ? goTo(index + 1) : setPlaying(false))}
                        onTimeUpdate={(event) => {
                          const video = event.currentTarget;
                          if (Number.isFinite(video.currentTime)) setElapsedMs(video.currentTime * 1000);
                        }}
                      />
                    ) : (
                      <>
                        {current.entry.cards.slice(0, 5).map((card) => (
                          <img
                            key={card.id}
                            src={gameCardArt(card)}
                            alt={gameCardName(card)}
                            title={gameCardName(card)}
                            className="h-[clamp(2.4rem,10vw,4.4rem)] w-[clamp(1.7rem,7vw,3.1rem)] rounded object-cover ring-1 ring-[#d8b26a]/40"
                          />
                        ))}
                        {current.entry.cards.length === 0 && (
                          <span className="text-[9px] text-[#cbbfa8]">
                            <Trans>空镜（这一期没放卡）</Trans>
                          </span>
                        )}
                      </>
                    )}
                  </div>
                  <div className="text-[9px] leading-snug text-[#f2e7d2]" style={{ textShadow: "0 1px 2px rgb(0 0 0 / 0.7)" }}>
                    {current.entry.prompt}
                  </div>
                  {/* 10 秒进度条（占位片与真出片共用一条；真出片按 timeupdate 走） */}
                  <div className="mt-1 h-[2px] overflow-hidden rounded-full bg-black/50">
                    <div
                      className="h-full bg-[#f7e3ae] transition-[width] duration-100"
                      style={{ width: `${Math.min(100, (elapsedMs / (seconds * 1000)) * 100)}%` }}
                    />
                  </div>
                </div>

                {/* ── 段分预览：公式的五项摆出来（主人给的"为什么这个分"）── */}
                {score && (
                  <div className="game-num mt-1 flex flex-wrap items-baseline gap-x-2 text-[8.5px] text-[#a08a66]" data-scoring-breakdown>
                    <span className="text-[#f7e3ae]">100</span>
                    <span>+ {score.roles}×20</span>
                    <span>+ {score.items}×6</span>
                    <span>+ {current.likes}×4</span>
                    <span>+ {current.votes}×12</span>
                    <span className="text-[#f0e2c6]">
                      = <b className="text-[11px] text-[#f7e3ae]">{score.score.total}</b>
                    </span>
                    <span className="ml-auto text-[8px] tracking-[0.16em]">
                      <Trans>段分（基础 100 · 人物 20 · 道具 6 · 赞 4 · 投 12）</Trans>
                    </span>
                  </div>
                )}
              </div>

              {/* ── 右：两个动作 + 投片单 + 阶段推进 ── */}
              <div className="flex w-[clamp(9rem,23vw,13rem)] flex-none flex-col gap-1">
                {/* 排片点：看得出这一期几条、现在第几条；点一下换片 */}
                <div className="flex items-center gap-1">
                  {playlist.map((entry, dot) => (
                    <button
                      key={entry.entry.id}
                      type="button"
                      data-scoring-dot={entry.entry.id}
                      onClick={() => goTo(dot)}
                      aria-label={t`看第 ${dot + 1} 条`}
                      className={`h-1.5 flex-1 rounded-full ${dot === index ? "bg-[#f7e3ae]" : entry.likedByMe ? "bg-[#d8b26a]/70" : "bg-white/20"}`}
                    />
                  ))}
                </div>
                <div className="flex gap-1">
                  <button type="button" className="game-chip h-7 flex-1 text-[9px]" onClick={() => goTo(index - 1)} disabled={index === 0}>
                    <Trans>◀ 上一条</Trans>
                  </button>
                  <button type="button" className="game-chip h-7 flex-1 text-[9px]" onClick={() => setPlaying((value) => !value)}>
                    {playing ? <Trans>⏸</Trans> : <Trans>▶</Trans>}
                  </button>
                  <button type="button" data-scoring-next className="game-chip h-7 flex-1 text-[9px]" onClick={() => goTo(index + 1)} disabled={index >= playlist.length - 1}>
                    <Trans>下一条 ▶</Trans>
                  </button>
                </div>

                {/* ★ 点赞 / 投票：两个操作态并排。自己那条两个键都是禁用态（主人点名的"不可投自己"）。 */}
                <div data-guide="game-like" className="mt-1 flex gap-1">
                  <button
                    type="button"
                    data-scoring-like
                    data-scoring-self={mine ? "1" : undefined}
                    onClick={() => useGame.getState().like(current.entry.id)}
                    disabled={!current.like.enabled}
                    className={`game-chip h-9 flex-1 flex-col gap-[1px] text-[9px] disabled:opacity-45 ${
                      current.likedByMe ? "border-[#f7e3ae]/70" : ""
                    }`}
                  >
                    <span className="text-[11px] leading-none">♥</span>
                    <span className="leading-none">{likeLabel(current)}</span>
                  </button>
                  <button
                    type="button"
                    data-guide="game-vote"
                    data-scoring-vote
                    onClick={() => useGame.getState().vote(current.entry.id)}
                    disabled={!current.vote.enabled}
                    className={`game-chip h-9 flex-1 flex-col gap-[1px] text-[9px] disabled:opacity-45 ${
                      current.votedByMe ? "border-[#f7e3ae]/70" : ""
                    }`}
                  >
                    <span className="text-[11px] leading-none">◆</span>
                    <span className="leading-none">{voteLabel(current)}</span>
                  </button>
                </div>
                {mine && (
                  <div data-scoring-self-lock className="rounded border border-[#d8b26a]/30 px-1.5 py-1 text-[8px] leading-snug text-[#a08a66]">
                    <Trans>这是你自己的段：可以看，不能赞、不能投——选别人的一条。</Trans>
                  </div>
                )}
                {!mine && current.vote.reason === "closed" && (
                  <div className="text-[8px] leading-snug text-[#a08a66]">
                    <Trans>展映中先点赞；点下面「进入投票」之后 ◆ 才会亮。</Trans>
                  </div>
                )}

                {/* 结果条：我投给了谁 / 弃权 / 还差几个人 */}
                <div className="mt-auto text-[8px] leading-snug text-[#cbbfa8]" data-scoring-status>
                  {view.phase === "screening" ? (
                    <Trans>展映中：每一条都能点一次 ♥；票在「进入投票」之后投。</Trans>
                  ) : view.spoken ? (
                    view.pending > 0 ? (
                      <Trans>还差 {view.pending} 个人表态。</Trans>
                    ) : (
                      <Trans>全员表态完毕——可以看排行榜了。</Trans>
                    )
                  ) : (
                    <Trans>投票阶段：给别人的一条投 ◆，或者弃权。</Trans>
                  )}
                </div>

                {/* 阶段推进：一颗实心主键（全页唯一一处） */}
                {view.phase === "screening" ? (
                  <button type="button" data-scoring-enter-vote className="game-primary w-full flex-none" onClick={() => useGame.getState().enterVoting()}>
                    <Trans>◆ 进入投票</Trans>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-scoring-finish
                    className="game-primary w-full flex-none disabled:opacity-40"
                    onClick={() => useGame.getState().finishScoring()}
                    disabled={!canFinish}
                  >
                    <Trans>📊 看排行榜</Trans>
                  </button>
                )}
                {view.phase === "voting" && !view.spoken && (
                  <button type="button" data-scoring-abstain className="game-chip h-7 w-full flex-none text-[8.5px]" onClick={() => useGame.getState().abstain()}>
                    <Trans>弃权（也算表态）</Trans>
                  </button>
                )}
                {rejection && (
                  <div role="alert" className="rounded border border-danger/40 bg-danger/15 px-1.5 py-1 text-[8px] leading-snug text-danger-100">
                    {t`这一步没成功：${String(rejection.failure.reason)}`}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center px-4 text-[11px] text-[#cbbfa8]">
              <Trans>这一期没有片子可放（数据不对）——回桌面结束这一局再开一局。</Trans>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
