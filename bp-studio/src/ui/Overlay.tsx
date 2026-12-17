import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import { catalog, lanes, sides, splash, square, type Side } from '../core/catalog';
import { sessionSchema, type Session } from '../core/session';
import {
  cueTimes,
  currentTime,
  exportDuration,
  exportMode,
  frameAt,
  pulseWave,
  visualBanIndex,
  type Frame,
  type Cell,
} from '../core/timeline';
import { drawStageAtmosphereCanvas, resolveAuraMode, STAGE_FX_H, STAGE_W } from '../core/stage-fx';
import { mediaUrl } from '../core/media';
import { loadVoiceTimeline, voiceDeskAt, voiceTimelineSchema, type VoiceTimeline } from '../core/voice-timeline';
import { VoiceRoomStage } from './VoiceRoomStage';
import { enableAudio, playChange } from './audio';
import { Logo, RoleIcon, useFeed, useWallTime } from './shared';
import './overlay.css';

declare global {
  interface Window {
    __BP_RENDER_DRIVER__?: {
      setSession: (s: unknown) => Promise<number>;
      setVoiceTimeline: (timeline: unknown) => Promise<void>;
      seek: (
        timeMs: number,
        suppressDynamic?: boolean,
        hoverOverride?: string | null,
        countdownOverride?: number,
        waveOverride?: number,
      ) => Promise<void>;
      duration: () => number;
      cues: () => { at: number; kind: 'ban' | 'pick' | 'final'; slug: string | null }[];
      inspectFrames: (
        entries: { t: number; hover?: string | null; countdownSec?: number }[],
      ) => {
        plateKey: string;
        isStaticHold: boolean;
        hasBreathing: boolean;
        trackMode: 'gold' | 'blue' | 'red';
        trackWidth: number;
        progress: number;
        prepProgress: number;
        prepRemainingMs: number;
        auraMode: 'blue' | 'red' | 'gold';
        fadeOut: number;
      }[];
    };
    __BP_ENABLE_AUDIO__?: typeof enableAudio;
  }
}
const qs = new URLSearchParams(location.search);
const controlled = qs.get('render') === '1';
const forceDesk = qs.get('desk') === '1';
const fit = qs.get('fit') === '1';
const voiceSrc = qs.get('voiceTimeline');

function withPreview(s: Session, tl: VoiceTimeline | null | undefined, time: number,
  hover?: string | null, countdown?: number): Session {
  const preview = tl && voiceDeskAt(tl, time);
  if (!preview && hover === undefined && countdown === undefined) return s;
  return {
    ...s,
    countdownSeconds: countdown ?? preview?.countdownSec ?? s.countdownSeconds,
    desk: { ...s.desk, hover: hover !== undefined ? hover : preview ? preview.hover : s.desk.hover },
  };
}
function resolveStageAsset(rawSrc: string, blueTeamName: string): string {
  if (blueTeamName === 'AML') {
    if (rawSrc === '/assets/s16_blue_silk_roster_stage.png') return '/assets/s16_blue_silk_roster_stage_aml_blue.png';
    if (rawSrc === '/assets/s16_blue_silk_crest_stage.png') return '/assets/s16_blue_silk_crest_stage_aml_blue.png';
  }
  return rawSrc;
}
function resolveSummonerPair(s: Session, side: Side, index: number, slug: string | null | undefined) {
  return (
    (slug ? s.assignments[side].find((v) => v.champion === slug)?.spells : undefined) ?? [
      'flash',
      ['teleport', 'smite', 'teleport', 'heal', 'ignite'][index]!,
    ]
  );
}
function Background({ s, f, cleanPlate }: { s: Session; f: Frame; cleanPlate?: boolean }) {
  const t = f.t;
  const b = s.stageBackdrop,
    shot = b.mode === 'shots' ? b.shots.findLast((v) => v.atMs <= t) : undefined;
  const video = useRef<HTMLVideoElement>(null);
  const fxCanvas = useRef<HTMLCanvasElement>(null);
  const kind = shot?.kind ?? b.mode,
    src = mediaUrl(resolveStageAsset(shot?.src ?? b.src, s.teams.blue.name));
  const elapsed = t - (shot?.atMs ?? 0);
  const auraMode = resolveAuraMode(f.phase, f.next?.side);
  useEffect(() => {
    const v = video.current;
    if (!v || controlled) return;
    const sync = () => {
      if (!v.duration || !Number.isFinite(v.duration)) return;
      const target = (elapsed / 1000) % v.duration;
      if (Math.abs(v.currentTime - target) > 0.18) v.currentTime = target;
      v.playbackRate = s.speed;
      if (s.transport.running) void v.play().catch(() => {});
      else v.pause();
    };
    sync();
    v.addEventListener('loadeddata', sync);
    return () => v.removeEventListener('loadeddata', sync);
  }, [elapsed, src, s.speed, s.transport.running]);
  useLayoutEffect(() => {
    const cvs = fxCanvas.current;
    if (!cvs || kind !== 'image' || cleanPlate || s.scene !== 'bp') return;
    const ctx = cvs.getContext('2d');
    if (!ctx) return;
    drawStageAtmosphereCanvas(ctx, t, auraMode);
  }, [t, auraMode, cleanPlate, kind, s.scene]);
  const style: CSSProperties = {
    filter: 'blur(' + b.blurPx + 'px)',
    transform:
      'scale(' + (1 + b.blurPx / 360 + (b.kenBurns ? 0.075 * Math.min(1, elapsed / 16000) : 0)) + ')',
  };
  return (
    <>
      {kind === 'chroma' && <div className="backdrop" style={{ background: b.chroma }} />}
      {(kind === 'image' || kind === 'video') && (
        <div className="backdrop">
          {kind === 'image' ? (
            <img key={src} src={src} alt="" style={style} />
          ) : (
            <video
              ref={video}
              key={src}
              src={src}
              data-shot-start={shot?.atMs ?? 0}
              muted
              playsInline
              preload="auto"
              style={style}
            />
          )}
          {kind === 'image' && !cleanPlate && s.scene === 'bp' && (
            <canvas ref={fxCanvas} className="stage-fx" width={STAGE_W} height={STAGE_FX_H} />
          )}
          <div className="dim" style={{ opacity: b.dimOpacity }} />
        </div>
      )}
      {b.showTopHeader && <div className="event-header">{s.eventTitle}</div>}
    </>
  );
}
function BanWing({
  s,
  f,
  side,
  wave,
}: {
  s: Session;
  f: Frame;
  side: Side;
  wave: number;
}) {
  return (
    <div className={'ban-wing ' + side}>
      {s.teams[side].coach && (
        <div className="coach">
          <span title={'COACH: ' + s.teams[side].coach}>COACH: {s.teams[side].coach}</span>
        </div>
      )}
      <div className="ban-row">
        {Array.from({ length: 5 }, (_, x) => {
          const i = visualBanIndex(side, x),
            b = f.bans[side][i]!;
          const isHover = b.hover && !b.done;
          const isThinkingEmpty = b.active && !b.hover && !b.done;
          const hoverBright = 0.7 + 0.48 * wave;
          return (
            <div
              data-ban={side + '-' + i}
              key={x}
              className={
                'ban-cell' +
                (b.done && !b.champion ? ' empty' : '') +
                (isHover ? ' hovering' : '') +
                (isThinkingEmpty ? ' thinking' : '')
              }
            >
              {b.champion && (
                <img
                  src={square(b.champion)}
                  alt=""
                  style={isHover ? { filter: 'brightness(' + hoverBright.toFixed(4) + ')' } : undefined}
                />
              )}
              {isHover && (
                <span className="ban-hover-ring" style={{ opacity: (0.34 + 0.66 * wave).toFixed(4) }} />
              )}
              {isThinkingEmpty && (
                <span className="ban-breath" style={{ opacity: (0.24 + 0.68 * wave).toFixed(4) }} />
              )}
              {!b.hover && <i />}
            </div>
          );
        })}
      </div>
    </div>
  );
}
function SeriesBans({ s }: { s: Session }) {
  if (s.gameNumber === 1 || !lanes.some((l) => s.seriesBans[l].length)) return null;
  return (
    <div className="series-ban">
      <div>SERIES BAN</div>
      <div className="series-groups">
        {lanes.map((l) => (
          <div className="series-group" key={l} data-role={l}>
            <RoleIcon lane={l} size={24} />
            <div className="series-faces">
              {s.seriesBans[l].map((slug) => (
                <img src={square(slug)} key={slug} alt={catalog.get(slug)?.name} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
function Hub({ s, f }: { s: Session; f: Frame }) {
  const wins = Math.ceil(s.bestOf / 2);
  return (
    <div className="hub">
      <div className="hub-inner">
        {sides.map((side) => (
          <div className={'hub-team ' + side} key={side}>
            <div className="win-boxes">
              {s.bestOf !== 1 &&
                Array.from({ length: wins }, (_, i) => (
                  <i className={i < s.teams[side].score ? 'won' : ''} key={i} />
                ))}
            </div>
            <strong className="side-order">
              {side === 'blue' ? 'BLUE SIDE' : s.firstPick === 'red' ? '1ST PICK' : '2ND PICK'}
            </strong>
            <div className="crest">
              <Logo team={s.teams[side]} />
            </div>
            <b className="team-abbr">{s.teams[side].name}</b>
          </div>
        ))}
        {f.phase === 'draft' && <span className={'turn-arrow ' + f.next?.side} />}
        {s.bestOf !== 1 && <span className="game-label">GAME {s.gameNumber}</span>}
      </div>
    </div>
  );
}
function PickSlot({
  s,
  f,
  side,
  index,
  c,
  wave,
}: {
  s: Session;
  f: Frame;
  side: Side;
  index: number;
  c: Cell;
  wave: number;
}) {
  const h = c.champion ? catalog.get(c.champion) : undefined;
  const team = s.teams[side],
    stat = h ? s.championStats[h.slug] : null,
    record = h ? s.playerStats[team.players[index] + ':' + h.slug] : null;
  const pair = resolveSummonerPair(s, side, index, c.champion);
  const e = c.emphasis;
  const isHover = c.hover && !c.done;
  const isThinkingEmpty = c.active && !c.hover && !c.done;
  const sw = f.activeSwap?.side === side ? f.activeSwap : null;
  const isSwapSlot = Boolean(sw && (index === sw.from || index === sw.to));
  const isSlidingAway = Boolean(isSwapSlot && sw?.stage === 'slide');
  const landingFlash =
    f.swapFlash?.side === side && f.swapFlash.slots.includes(index) ? f.swapFlash.intensity : 0;

  const artBrightness = isHover
    ? 0.66 + 0.5 * wave
    : isSwapSlot && sw?.stage === 'highlight'
      ? 1.04
      : f.phase === 'final'
        ? 0.95
        : f.phase === 'swap'
          ? 0.9
          : 0.79 + 0.21 * e;

  const swapPulse =
    isSwapSlot && sw
      ? sw.stage === 'highlight'
        ? 0.52 + 0.48 * Math.sin(sw.highlightProgress * Math.PI * 3)
        : 0.88
      : 0;

  const showSpellsInSlot =
    Boolean(h) && s.showSummonerSpells && (f.phase === 'swap' || f.phase === 'final');

  return (
    <div
      className={
        'pick-slot ' +
        side +
        (c.active ? ' active' : '') +
        (isHover ? ' hovering' : '') +
        (f.phase === 'final' ? ' revealed' : '') +
        (isSwapSlot ? ' swapping' : '')
      }
      data-slot={side + '-' + index}
      data-champion={h?.slug}
      style={{ flexGrow: c.grow }}
    >
      {h && !isSlidingAway && (
        <>
          <img
            className="art"
            src={splash(h.slug)}
            alt={h.name}
            style={{ filter: 'brightness(' + artBrightness.toFixed(4) + ')' }}
          />
          <div className="portrait-shade" />
        </>
      )}
      {isHover && (
        <div className="hover-pulse-glow" style={{ opacity: (0.28 + 0.72 * wave).toFixed(4) }} />
      )}
      {isThinkingEmpty && (
        <div className="active-glow" style={{ opacity: (0.28 + 0.72 * wave).toFixed(4) }} />
      )}
      {isSwapSlot && <div className="swap-slot-frame" style={{ opacity: swapPulse.toFixed(4) }} />}
      {isSwapSlot && (
        <div className="swap-badge">
          <span>⇄</span>
          <small>SWAP</small>
        </div>
      )}
      {landingFlash > 0.005 && (
        <div className="swap-landing-flash" style={{ opacity: (landingFlash * 0.62).toFixed(4) }} />
      )}
      {h && e > 0.015 && (
        <div className="lock-caption" style={{ opacity: Math.min(1, e * 1.35) }}>
          <b>{h.name}</b>
          <span>{h.title}</span>
          {s.showChampionStats && stat && (
            <small>
              WIN{' '}
              {stat.winRate !== undefined
                ? stat.winRate + '%'
                : stat.games
                  ? Math.round((100 * stat.wins) / stat.games) + '%'
                  : '—'}{' '}
              · PICK {stat.games} · BAN {stat.bans}
              {record ? ' · ' + record.wins + 'W-' + (record.games - record.wins) + 'L' : ''}
            </small>
          )}
        </div>
      )}
      {f.reveal >= 0 && f.reveal < 1 && (
        <div
          className="reveal-sweep"
          style={{
            backgroundPosition: 130 - 260 * f.reveal + '% 0',
            opacity: Math.sin(Math.PI * f.reveal) * 0.68,
          }}
        />
      )}
      <div className="identity">
        <b>{team.players[index]}</b>
        <RoleIcon lane={lanes[index]!} size={32} />
      </div>
      {showSpellsInSlot && (
        <div className="summoners">
          {pair.map((v, i) => (
            <img key={i} src={'/cdragon/spells/' + v + '.png'} alt={v} />
          ))}
        </div>
      )}
    </div>
  );
}
function SwapTravelLayer({ f, side }: { f: Frame; side: Side }) {
  const sw = f.activeSwap;
  if (!sw || sw.side !== side || sw.stage !== 'slide') return null;
  const p = sw.slideProgress;
  const cards = [
    { slug: sw.fromChampion, startSlot: sw.from, endSlot: sw.to },
    { slug: sw.toChampion, startSlot: sw.to, endSlot: sw.from },
  ];
  return (
    <>
      {cards.map((card, idx) => {
        if (!card.slug) return null;
        const hero = catalog.get(card.slug);
        if (!hero) return null;
        const leftPx = card.startSlot * 160 + (card.endSlot - card.startSlot) * 160 * p;
        return (
          <div
            key={idx}
            className={'swap-travel-card ' + side}
            style={{ transform: 'translateX(' + leftPx.toFixed(2) + 'px)' }}
          >
            <img
              className="art"
              src={splash(hero.slug)}
              alt={hero.name}
              style={{ filter: 'brightness(1.03)' }}
            />
            <div className="portrait-shade" />
          </div>
        );
      })}
    </>
  );
}
// Keep the two swap margins equal to the pixel in both Chrome and the RGB renderer.
function trackLayout(f: Frame) {
  const trackMode: Side | 'gold' = f.phase === 'swap' || f.phase === 'final' ? 'gold' : f.next?.side ?? 'blue';
  const trackWidth = f.phase === 'final' ? STAGE_W
    : f.phase === 'swap' ? 2 * Math.round(STAGE_W * f.prepProgress / 2)
    : Math.round(STAGE_W * f.progress);
  return { trackMode, trackWidth };
}
function DraftHud({
  s,
  f,
  cleanPlate,
  wave,
}: {
  s: Session;
  f: Frame;
  cleanPlate?: boolean;
  wave: number;
}) {
  const { trackMode, trackWidth } = trackLayout(f);
  const gold = trackMode === 'gold';
  return (
    <div className="draft-hud">
      <div className="trays">
        <BanWing s={s} f={f} side="blue" wave={wave} />
        <SeriesBans s={s} />
        <BanWing s={s} f={f} side="red" wave={wave} />
      </div>
      <div className="track">
        {!cleanPlate && (
          <div
            style={{
              width: trackWidth,
              background: gold ? '#E2C18E' : trackMode === 'red' ? '#D92B1E' : '#0070FF',
              marginLeft: gold || trackMode === 'red' ? 'auto' : 0,
              marginRight: gold ? 'auto' : 0,
            }}
          />
        )}
      </div>
      <div className="pick-row">
        {sides.map((side) => (
          <div key={side} className={'pick-team ' + side}>
            {f.picks[side].map((c, i) => (
              <PickSlot key={i} {...{ s, f, side, c, index: i, wave }} />
            ))}
            <SwapTravelLayer f={f} side={side} />
          </div>
        ))}
        <Hub s={s} f={f} />
      </div>
    </div>
  );
}
function Recap({ s, f }: { s: Session; f: Frame }) {
  return (
    <div className="recap">
      <div className="recap-bans">
        <b>BAN:</b>
        {sides.map((side) => (
          <div key={side}>
            {f.bans[side].map((c, i) =>
              c.champion ? <img key={i} src={square(c.champion)} alt="" /> : <i key={i} />,
            )}
          </div>
        ))}
      </div>
      <div className="recap-main">
        <strong className="recap-event">{s.eventTitle}</strong>
        <span className="recap-logo">
          <Logo team={s.teams.blue} />
        </span>
        {sides.map((side) => (
          <div className={'recap-team ' + side} key={side}>
            {f.arranged[side].map((c, i) => (
              <div key={i}>
                {c.champion && <img src={splash(c.champion)} alt={catalog.get(c.champion)?.name} />}
              </div>
            ))}
          </div>
        ))}
        <span className="recap-logo">
          <Logo team={s.teams.red} />
        </span>
        <strong>{s.bestOf === 1 ? 'BP' : 'GAME ' + s.gameNumber + ' BP'}</strong>
      </div>
    </div>
  );
}
async function readyMedia(time: number) {
  await document.fonts.ready;
  await Promise.all(
    Array.from(document.images).map(async (img) => {
      if (!img.complete || !img.naturalWidth) await img.decode();
    }),
  );
  for (const v of document.querySelectorAll('video')) {
    const wait = (name: string) =>
      new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => done(new Error('视频帧加载超时')), 12000);
        const ok = () => done(),
          bad = () => done(new Error('视频无法解码'));
        function done(e?: Error) {
          clearTimeout(timer);
          v.removeEventListener(name, ok);
          v.removeEventListener('error', bad);
          if (e) reject(e);
          else resolve();
        }
        v.addEventListener(name, ok, { once: true });
        v.addEventListener('error', bad, { once: true });
      });
    if (v.error) throw Error('视频无法解码');
    if (v.readyState < 2) await wait('loadeddata');
    const wanted = ((time - Number(v.dataset.shotStart)) / 1000) % v.duration;
    if (Math.abs(v.currentTime - wanted) > 0.0001) {
      const settled = wait('seeked');
      v.currentTime = wanted;
      await settled;
    }
  }
}
export function Overlay() {
  const { env, offset } = useFeed(!controlled);
  const [voice, setVoice] = useState<VoiceTimeline | null | undefined>(voiceSrc ? undefined : null);
  const [preview, setPreview] = useState<{hover?: string | null; countdown?: number}>({});
  useEffect(() => {
    if (!voiceSrc) return;
    let stopped = false;
    loadVoiceTimeline(voiceSrc).then(tl => {
      if (!stopped) setVoice(tl);
    }).catch(err => {
      if (!stopped) { console.error(err); setVoice(null); }
    });
    return () => { stopped = true; };
  }, []);
  const [fixed, setFixed] = useState<Session | null>(null),
    [t, setT] = useState(0),
    [cleanPlate, setCleanPlate] = useState(false),
    [waveOverride, setWaveOverride] = useState<number | undefined>(undefined);
  const s = fixed ?? (voice && (controlled || voice.session.source?.id !== env?.session.source?.id)
    ? voice.session : env?.session);
  const now = useWallTime(!controlled && !!s?.transport.running);
  const [scale, setScale] = useState(() => Math.min(innerWidth / 1920, innerHeight / 1080));
  useLayoutEffect(() => {
    const resize = () => setScale(Math.min(innerWidth / 1920, innerHeight / 1080));
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  useEffect(() => {
    if (!controlled || !env || voice === undefined) return;
    let loaded = fixed ?? voice?.session ?? env.session;
    window.__BP_RENDER_DRIVER__ = {
      setVoiceTimeline: async (input) => {
        const tl = input === null ? null : voiceTimelineSchema.parse(input);
        flushSync(() => { setVoice(tl); setPreview({}); });
        await readyMedia(0);
      },
      setSession: async (input) => {
        loaded = sessionSchema.parse(input);
        flushSync(() => {
          setFixed(loaded);
          setPreview({});
          setT(0);
          setCleanPlate(false);
          setWaveOverride(undefined);
        });
        await readyMedia(0);
        return exportDuration(loaded);
      },
      seek: async (
        time,
        suppressDynamic = false,
        hoverOverride = undefined,
        countdownOverride = undefined,
        explicitWave = undefined,
      ) => {
        if (!Number.isFinite(time) || time < 0) throw Error('无效的帧时间');
        flushSync(() => {
          setPreview({ hover: hoverOverride, countdown: countdownOverride });
          setT(time);
          setCleanPlate(suppressDynamic);
          setWaveOverride(explicitWave);
        });
        await readyMedia(time);
      },
      duration: () => exportDuration(loaded),
      cues: () => {
        const scripted = (forceDesk ? 'desk' : exportMode(loaded)) === 'script',
          timeline = cueTimes(loaded);
        const locks = scripted ? timeline.locks : loaded.desk.locks;
        const reveal = scripted ? (locks.length === 20 ? timeline.final : null) : loaded.desk.revealAt;
        return [
          ...locks.map((at, i) => ({ at, kind: loaded.steps[i]!.action, slug: loaded.steps[i]!.champion })),
          ...(reveal === null ? [] : [{ at: reveal, kind: 'final' as const, slug: null }]),
        ];
      },
      inspectFrames: (entries) => {
        const mode = forceDesk ? 'desk' : exportMode(loaded);
        return entries.map((ent) => {
          const tm = ent.t;
          const sess = withPreview(loaded, voice, tm, ent.hover, ent.countdownSec);
          const f = frameAt(sess, tm, mode);
          const allPicks = [...f.picks.blue, ...f.picks.red];
          const allBans = [...f.bans.blue, ...f.bans.red];
          const movingPick = allPicks.some(
            (c) => (c.grow > 1.0001 && c.grow < 2.9999) || (c.emphasis > 0.0001 && c.emphasis < 0.9999),
          );
          const sweeping = f.reveal >= 0 && f.reveal < 1;
          const swapping = Boolean(f.activeSwap) || Boolean(f.swapFlash && f.swapFlash.intensity > 0.002);
          const isStaticHold = !movingPick && !sweeping && !swapping;
          const hasBreathing =
            allPicks.some((c) => (c.hover || c.active) && !c.done) ||
            allBans.some((b) => (b.hover || b.active) && !b.done);
          const bansSig = allBans
            .map((b) => `${b.champion ?? '-'}:${b.done ? 1 : 0}:${b.hover ? 1 : 0}:${b.active ? 1 : 0}`)
            .join(',');
          const picksSig = allPicks
            .map(
              (c) =>
                `${c.champion ?? '-'}:${c.done ? 1 : 0}:${c.hover ? 1 : 0}:${c.active ? 1 : 0}:${c.grow.toFixed(4)}:${c.emphasis.toFixed(4)}`,
            )
            .join(',');
          const revSig = sweeping ? f.reveal.toFixed(4) : f.reveal >= 1 ? 'done' : 'off';
          const plateKey = isStaticHold
            ? `HOLD|${f.phase}|${f.cursor}|${f.next?.side ?? '-'}|${bansSig}|${picksSig}|${revSig}`
            : `MOVE|${tm.toFixed(3)}`;
          const auraMode = resolveAuraMode(f.phase, f.next?.side);
          return {
            plateKey,
            isStaticHold,
            hasBreathing,
            ...trackLayout(f),
            progress: f.progress,
            prepProgress: f.prepProgress,
            prepRemainingMs: f.prepRemainingMs,
            auraMode,
            fadeOut: f.fadeOut,
          };
        });
      },
    };
    return () => {
      delete window.__BP_RENDER_DRIVER__;
    };
  }, [env, voice]);
  const time = s && !controlled ? currentTime(s, s.transport.running ? now + offset : s.transport.anchorMs) : t;
  const frame = s
    ? frameAt(
        withPreview(s, voice, time, preview.hover, preview.countdown),
        time,
        controlled ? (forceDesk ? 'desk' : exportMode(s)) : s.transport.mode,
      )
    : null;
  const last = useRef<Frame | null>(null);
  useEffect(() => {
    if (!controlled && s && frame) playChange(last.current, frame, s);
    last.current = frame;
  }, [s, frame?.cursor, frame?.phase, frame?.activeSwap?.stage]);
  useEffect(() => {
    if (controlled) return;
    window.__BP_ENABLE_AUDIO__ = enableAudio;
    window.addEventListener('pointerdown', enableAudio);
    return () => window.removeEventListener('pointerdown', enableAudio);
  }, []);
  if (!s || !frame) return null;
  const wave = waveOverride !== undefined ? waveOverride : pulseWave(frame.t);
  return (
    <div className={'overlay-viewport' + (fit ? ' fitted' : '')}>
      <main className="stage" style={fit ? { transform: 'scale(' + scale + ')' } : undefined}>
        <Background s={s} f={frame} cleanPlate={cleanPlate} />
        {voice && s.scene === 'bp' && <VoiceRoomStage timeline={voice} tMs={frame.t} cleanPlate={cleanPlate} />}
        {s.scene === 'bp' ? (
          <DraftHud s={s} f={frame} cleanPlate={cleanPlate} wave={wave} />
        ) : (
          <Recap s={s} f={frame} />
        )}
        {!cleanPlate && frame.fadeOut > 0.001 && (
          <div className="fade-out-curtain" style={{ opacity: frame.fadeOut.toFixed(4) }} />
        )}
      </main>
    </div>
  );
}
