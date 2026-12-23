import type { ChampionProfile } from '../data/champion-profile.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { MAP_SIZE, seatsForSide, SIDES } from '@arena/protocol';
import type { Lane, MatchReplayPackage, SeatId, Side, Vec2 } from '@arena/protocol';
import { bySeat, clamp, resolveChampion } from '../data/catalog.js';
import { isBo1Series, sidesForReplay, teamsForMapSides } from '../data/teams.js';
import { upper } from '../data/demo-replay.js';
import { CodeCausalDrawer, readSeatCode, resolveSeatCode } from '../hud/CodeCausalDrawer.js';
import type { SeatSnapshot } from '../data/scrim-campaign.js';
import { latest, ReplayIndex } from '../services/replayIndex.js';
import type { ArenaClient, Campaign, Game } from '../services/arenaClient.js';
import { Battlefield, type RenderQuality, type UltCallout } from '../stage/battlefield.js';
import { createExportBridge, exportSettings, prepareExportAssets, type ArenaExportBridge } from '../stage/exportBridge.js';
import { BroadcastClock, replayCinematics } from '../stage/timeline.js';
import type { CameraMode } from '../stage/timeline.js';
import { BroadcastAudioTrack, type ArenaAudio } from '../stage/audio.js';
import { StageAudioBridge } from '../stage/stageAudioBridge.js';
import { AnalyticsDrawer, buildStreakTrack, GlobalAnnouncements, LiveCombatFeed, Scoreboard, SeatCard, Timeline, WorldOverlay, type WorldOverlayHandle, type BroadcastPanel } from '../hud/BroadcastHud.js';
import { highlightDirectory } from '../hud/tacticalStats.js';
import { Icon } from '../hud/art.js';
import { Minimap } from '../hud/Minimap.js';
import { PostGameReport, type FinaleStage } from '../hud/SeriesResult.js';

import { announcementTrack } from '../hud/announcer.js';
import { BottomScoreboard, readHudSeat, type BoardMode } from '../hud/BottomScoreboard.js';
import { resolveBoard, shouldAutoCollapseHud } from '../hud/autoBoard.js';
import { ExportVideoModal } from '../hud/ExportVideoModal.js';
import { computeTeamfightRecaps, TeamfightRecap } from '../hud/TeamfightRecap.js';

const shortcuts = new Map(Object.entries({
  ' ': 'play', arrowleft: 'rewind', arrowright: 'forward', '[': 'previous', ']': 'next',
  '1': 0.5, '2': 1, '3': 2, '4': 4,
  tab: 'dock', o: 'dock', u: 'hud', f: 'fullscreen',
  c: 'code', t: 'analysis', h: 'directory', m: 'mute', '?': 'guide', escape: 'close',
} as const));

export function broadcastShortcut(
  event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'isComposing' | 'defaultPrevented'>,
  focused: Pick<Element, 'closest'> | null,
  dialogOpen: boolean,
  panelOpen = false,
) {
  if (dialogOpen || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
      focused?.closest('input, textarea, select, [contenteditable]')) return;
  const key = event.key.toLowerCase();
  if (key === 'tab' && (event.shiftKey || panelOpen)) return;
  if (key === ' ' && focused?.closest('button, a[href], summary, [role="button"]')) return;
  return shortcuts.get(key);
}

async function toggleFullscreen() {
  if (!document.fullscreenEnabled) return;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    // The browser may deny the request. fullscreenchange owns the displayed state.
  }
}

export function shortcutSeekTick(
  action: 'rewind' | 'forward' | 'previous' | 'next', tick: number, duration: number,
  curated: MatchReplayPackage['highlights'],
) {
  if (action === 'rewind' || action === 'forward') return clamp(tick + (action === 'rewind' ? -200 : 200), 0, duration);
  // Replay markers have integer ticks. Skip every marker at the current instant in either direction.
  const i = action === 'next' ? upper(curated, tick, h => h.tick) : upper(curated, Math.ceil(tick) - 1, h => h.tick) - 1;
  return curated[i]?.tick;
}

export function MatchBroadcastView({
  replay,
  catalog,
  sound,
  cinematic,
  client,
  campaign,
  campaignIds,
  seriesId,
  bestOf,
  past,
  games,
  sides,
  watchGame,
  dismissSourcePanel,
}: {
  replay: MatchReplayPackage;
  catalog: readonly ChampionProfile[];
  sound: ArenaAudio;
  cinematic: boolean;
  client?: ArenaClient;
  campaign?: Campaign;
  campaignIds?: readonly string[];
  seriesId?: string;
  bestOf?: number;
  past: Record<Side, number>;
  games?: readonly Game[];
  sides?: Record<Side, Side>;
  watchGame: (id: string) => void;
  dismissSourcePanel?: () => void;
}) {
  const mapSides = useMemo(() => sides ?? sidesForReplay(replay, games?.find(g => g.matchId === replay.header.matchId)), [sides, replay, games]);
  const teams = teamsForMapSides(replay.header.seriesId, mapSides);
  const scrim = campaign?.generations.find(g => g.representativeReplayId === replay.header.matchId);
  const isBo1 = isBo1Series({ id: seriesId ?? replay.header.seriesId, bestOf }, replay.header.matchId);
  const index = useMemo(() => new ReplayIndex(replay), [replay]),
    champions = useMemo(
      () => bySeat((id) => resolveChampion(replay.header.roster[id].championId, catalog)!),
      [replay, catalog],
    );
  const announcements = useMemo(() => announcementTrack(replay), [replay]);
  const marks = useMemo(() => replayCinematics(index, announcements, champions).marks, [index, announcements, champions]);
  const query = useMemo(() => new URLSearchParams(location.search), []),
    capture = useMemo(() => exportSettings(query), [query]),
    clock = useMemo(() => {
      const raw = query.get('tick'),
        start = raw !== null && Number.isFinite(+raw) ? +raw : 0;
      return new BroadcastClock(replay.header.durationTicks, marks, start);
    }, [replay, marks, query]);
  useEffect(() => clock.setCinematic(cinematic), [clock, cinematic]);
  const [tick, setTick] = useState(clock.tick),
    [gameMenuOpen, setGameMenuOpen] = useState(false),
    [exportOpen, setExportOpen] = useState(false),
    [selected, select] = useState<SeatId>(capture?.seat ?? 'B3'),
    [boardMode, setBoardMode] = useState<BoardMode>(capture?.board ?? 'auto'),
    [collapsed, setCollapsed] = useState(false),
    [manualDockWake, setManualDockWake] = useState(false),
    [hudHidden, setHudHidden] = useState(capture?.clean ?? false),
    [isFullscreen, setIsFullscreen] = useState(() => !!document.fullscreenElement),
    [mode, changeMode] = useState<CameraMode>(() => {
      if (capture) return capture.camera;
      const m = query.get('camera');
      return m === 'aerial' || m === 'follow' ? m : 'auto';
    });
  const streakTrack = useMemo(() => buildStreakTrack(index), [index]);
  const recaps = useMemo(() => computeTeamfightRecaps(index, champions), [index, champions]);
  const audioTrack = useMemo(() => new BroadcastAudioTrack(index, announcements), [index, announcements]);
  const [finaleReady, setFinaleReady] = useState(false), [finaleStage, setFinaleStage] = useState<FinaleStage>('victory');
  const showFinale = !capture && finaleReady && tick >= replay.header.durationTicks;
  const finaleCoversDock = showFinale && finaleStage !== 'minimized';
  const [running, setRunning] = useState(true),
    [speed, setSpeed] = useState(1),
    [panel, setPanel] = useState<BroadcastPanel | null>(null),
    [err, setErr] = useState(''),
    [ready, setReady] = useState(false);
  const [snap, setSnap] = useState<SeatSnapshot>(),
    [loading, setLoading] = useState(false), [readError, setReadError] = useState(''),
    [frustum, setFrustum] = useState<Vec2[]>([]),
    canvas = useRef<HTMLCanvasElement>(null),
    scrubbing = useRef(false),
    stage = useRef<Battlefield | null>(null);
  const quality = useRef<RenderQuality>('auto');
  const overlay = useRef<WorldOverlayHandle>(null),
    edition = useRef<HTMLDivElement>(null),
    control = useRef({ selected, mode, boardMode });
  control.current = { selected, mode, boardMode };
  const drawer = panel === 'analysis' || panel === 'code' ? panel : null;
  const cameraGroundFocus = frustum.length === 4
    ? {
        x: ((frustum[0]!.x + frustum[1]!.x + frustum[2]!.x + frustum[3]!.x) / 4) * MAP_SIZE,
        y: (1 - (frustum[0]!.y + frustum[1]!.y + frustum[2]!.y + frustum[3]!.y) / 4) * MAP_SIZE,
      }
    : undefined;
  const inGatherWindow = !capture && mode === 'auto' && boardMode === 'auto' &&
    shouldAutoCollapseHud(index, tick, cameraGroundFocus);
  useEffect(() => {
    if (!inGatherWindow && manualDockWake) setManualDockWake(false);
  }, [inGatherWindow, manualDockWake]);
  const autoCinemaEligible = inGatherWindow && !hudHidden && drawer === null && !showFinale;
  const teamfightCinema = autoCinemaEligible && !manualDockWake;
  const groups = useMemo(() => highlightDirectory(replay.highlights), [replay]);
  const togglePanel = useCallback((next: BroadcastPanel) => setPanel(open => open === next ? null : next), []);
  const closePanel = useCallback(() => setPanel(null), []);
  const closeExport = useCallback(() => setExportOpen(false), []);
  useEffect(() => {
    if (!gameMenuOpen) return;
    edition.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    const outside = (e: Event) => {
      if (e.target instanceof Node && !edition.current?.contains(e.target)) setGameMenuOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('click', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('click', outside);
    };
  }, [gameMenuOpen]);
  const toggleHud = useCallback(() => {
    closePanel();
    setGameMenuOpen(false);
    dismissSourcePanel?.();
    setHudHidden(hidden => !hidden);
  }, [closePanel, dismissSourcePanel]);
  const toggleDock = useCallback(() => {
    if (hudHidden || finaleCoversDock) {
      if (finaleCoversDock) setFinaleStage('minimized');
      setBoardMode('equipment');
      setHudHidden(false);
      setCollapsed(false);
    } else if (autoCinemaEligible) {
      if (!manualDockWake || collapsed) {
        setManualDockWake(true);
        setCollapsed(false);
      } else {
        setManualDockWake(false);
      }
    } else setCollapsed(value => !value);
  }, [hudHidden, finaleCoversDock, autoCinemaEligible, manualDockWake, collapsed]);
  useEffect(() => {
    const syncFullscreen = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);
  const seek = useCallback((v: number) => {
    audioTrack.seek(performance.now());
    sound.onSeek();
    clock.seek(v);
    stage.current?.resetPresentation();
    overlay.current?.reset();
    setFinaleReady(false);
    if (clock.tick < clock.duration) setFinaleStage('victory');
    setTick(clock.tick);
  }, [clock, sound, audioTrack]);
  const toggle = useCallback(() => {
    if (clock.tick >= clock.duration) seek(0);
    clock.playing = !clock.playing;
    sound.setPlaybackState(clock.speed, scrubbing.current, clock.playing);
    setRunning(clock.playing);
  }, [clock, seek, sound]);
  const changeSpeed = useCallback((value: number) => {
    clock.speed = value;
    sound.setPlaybackState(clock.speed, scrubbing.current, clock.playing);
    setSpeed(value);
  }, [clock, sound]);
  const setScrubbing = (active: boolean) => {
    scrubbing.current = active;
    sound.setPlaybackState(clock.speed, active, clock.playing);
  };
  const camera = (m: CameraMode) => {
    stage.current?.resetZoom();
    if (m === 'auto') setManualDockWake(false);
    changeMode(m);
  };
  const pan = (p: Vec2) => {
    stage.current?.pan(p);
    changeMode('free');
  };
  const focusLane = (lane: Lane) => {
    if (!stage.current) return;
    stage.current.focusLane(lane, clock.tick);
    changeMode('free');
  };
  const context = useMemo(() => resolveSeatCode(selected, replay.header.roster, mapSides, games ?? [],
    replay.header.matchId, campaign, campaignIds), [selected, replay, mapSides, games, campaign, campaignIds]);
  useEffect(() => {
    if (!drawer) return;
    let valid = true;
    setSnap(undefined);
    setLoading(true);
    setReadError('');
    void readSeatCode(client, context, replay.header.roster[selected].workspaceVersion, selected)
      .then(value => {
        if (!valid) return;
        setSnap(value);
        if (!value) setReadError('此席位没有关联的训练快照');
      }).catch(() => { if (valid) setReadError('训练快照读取失败'); })
      .finally(() => { if (valid) setLoading(false); });
    return () => { valid = false; };
  }, [drawer, selected, client, context, replay]);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    if (capture) {
      let active = true, field: Battlefield | undefined, bridge: ArenaExportBridge | undefined;
      sound.silence();
      const stop = () => {
        if (!active) return;
        active = false;
        if (window.__ARENA_EXPORT__ === bridge) delete window.__ARENA_EXPORT__;
        bridge?.terminate();
        field?.dispose();
        stage.current = null;
      };
      const onPageHide = (event: PageTransitionEvent) => { if (!event.persisted) stop(); };
      window.addEventListener('pagehide', onPageHide);
      const prepare = async () => {
        field = new Battlefield(el, index, champions, () => {}, true);
        stage.current = field;
        await prepareExportAssets(field, champions);
        if (!active) return;
        bridge = createExportBridge(index, champions, field, capture, el.parentElement!, () => overlay.current?.reset(),
          (view, t, dt, strength) => {
            flushSync(() => {
              setTick(t);
              setFrustum(view.frustum);
              setFinaleReady(view.reportReady);
              setReady(true);
            });
            overlay.current?.paint(view, t, dt, strength);
          });
        await bridge.stepTo(clock.tick, 0, { resetCamera: true });
        if (active) window.__ARENA_EXPORT__ = bridge;
      };
      void prepare().catch(error => {
        if (active) {
          setErr(error instanceof Error ? error.message : String(error));
          stop();
        }
      });
      return () => {
        window.removeEventListener('pagehide', onPageHide);
        stop();
      };
    }
    const audio = new StageAudioBridge(index, champions, sound, audioTrack);
    sound.setPlaybackState(clock.speed, scrubbing.current, clock.playing);
    let frame = 0,
      previous = 0,
      lastUi = 0;
    let field: Battlefield | undefined;
    let previousUlts: readonly UltCallout[] = [];
    function loop(now: number) {
      const delta = previous ? now - previous : 0;
      previous = now;
      const wasPlaying = clock.playing;
      const old = clock.tick,
        t = scrubbing.current ? old : clock.advance(delta);
      const c = control.current,
        seat = resolveBoard(c.boardMode, index, t, c.selected).seat,
        view = field?.draw(t, delta / 1000, c.mode, seat, index.frame(t), clock);
      if (view) {
        const calls = view.ultCallouts;
        // Commit only the flash/callout edges before measuring labels for this very frame.
        if (calls.length !== previousUlts.length || calls.some((call, i) =>
          call.seat !== previousUlts[i]!.seat || (call.age < 24) !== (previousUlts[i]!.age < 24))) {
          flushSync(() => setTick(t));
        }
        previousUlts = calls;
        overlay.current?.paint(view, t, delta / 1000, clock.cinematicStrength);
      }
      audio.advance(old, t, view, clock, scrubbing.current, now);
      if (wasPlaying && !clock.playing) {
        if (old < t && t === clock.duration) sound.finishPlayback();
        else sound.setPlaybackState(clock.speed, scrubbing.current, false);
      }
      if (now - lastUi >= 95 || (old !== t && !clock.playing)) {
        setTick(t);
        if (view) setFrustum(view.frustum);
        setRunning(clock.playing);
        setFinaleReady(view?.reportReady ?? t >= clock.duration);
        lastUi = now;
      }
      frame = requestAnimationFrame(loop);
    }
    frame = requestAnimationFrame(async (now) => {
      try {
        field = new Battlefield(el, index, champions, () => changeMode('free'));
        if (quality.current !== 'auto') field.setQuality(quality.current);
        stage.current = field;
        // Prefer the textured terrain on the very first frame, but keep the
        // vertex-painted fallback playable over a slow connection.
        await Promise.race([field.texturesReady, new Promise(resolve => setTimeout(resolve, 1000))]);
        if (stage.current !== field) return;
        loop(now);
        previous = 0; // Shader compilation and texture uploads are not elapsed match time.
        setReady(true);
      } catch (e) {
        field?.dispose();
        field = undefined;
        stage.current = null;
        setErr(e instanceof Error ? e.message : String(e));
        loop(now);
      }
    });
    const hidden = () => {
      previous = 0;
    };
    document.addEventListener('visibilitychange', hidden);
    return () => {
      cancelAnimationFrame(frame);
      sound.silence();
      field?.dispose();
      stage.current = null;
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [index, champions, clock, sound, audioTrack, capture]);
  useEffect(() => {
    if (capture) return;
    const key = (e: KeyboardEvent) => {
      if (gameMenuOpen && e.key === 'Escape') {
        e.preventDefault();
        setGameMenuOpen(false);
        edition.current?.querySelector<HTMLButtonElement>('.edition-picker')?.focus();
        return;
      }
      const action = broadcastShortcut(e, document.activeElement, !!document.querySelector('dialog[open], [role="dialog"]'),
        panel !== null || gameMenuOpen || !!dismissSourcePanel);
      if (action === undefined || action === 'mute') return; // The app-wide mixer owns M.
      e.preventDefault();
      if (e.repeat && action !== 'rewind' && action !== 'forward') return;
      if (typeof action === 'number') changeSpeed(action);
      else switch (action) {
        case 'play': toggle(); break;
        case 'rewind': case 'forward': case 'previous': case 'next': {
          const target = shortcutSeekTick(action, clock.tick, clock.duration, groups.精选);
          if (target !== undefined) seek(target);
          break;
        }
        case 'dock': toggleDock(); break;
        case 'hud': toggleHud(); break;
        case 'fullscreen': void toggleFullscreen(); break;
        case 'close':
          if (hudHidden) setHudHidden(false);
          else if (dismissSourcePanel) dismissSourcePanel();
          else if (panel) closePanel();
          else if (finaleCoversDock) setFinaleStage('minimized');
          else {
            setManualDockWake(false);
            changeMode('auto');
          }
          break;
        default: if (!hudHidden) togglePanel(action);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [capture, clock, groups, panel, seek, toggle, togglePanel, changeSpeed, closePanel, hudHidden, toggleHud, toggleDock, dismissSourcePanel, finaleCoversDock, gameMenuOpen]);
  const selection = resolveBoard(boardMode, index, tick, selected, capture?.camera),
    states = index.frame(tick),
    score = index.score(tick);
  const seats = bySeat(id => {
    const signal = latest(streakTrack[id], tick);
    return {
      ...readHudSeat(index, id, champions[id], states[index.heroes[id]], score.kda[id], tick),
      streak: signal?.streak ?? 0, bounty: signal && tick - signal.tick < 52 ? signal.bounty : 0,
    };
  });
  const chooseSeat = (id: SeatId) => {
    select(id);
    setBoardMode('detail');
    setCollapsed(false);
    camera('follow');
  };
  const canPickGame = !scrim && !isBo1 && !!games?.length && !capture;
  const heading = <>
    {!scrim && <Icon name="trophy_championship" size={17}/>}
    <b>{scrim ? '训练赛回放' : isBo1 ? '单场正赛' : '决赛回放'}</b>
    <span>{scrim ? `Gen ${scrim.generation}` : isBo1 ? 'BO1' : `GAME 0${replay.header.draft.gameNumber} / BO5`}</span>
  </>;
  return (
    <main className="broadcast" data-export={capture ? 'true' : undefined} data-match-id={replay.header.matchId} data-hud-hidden={hudHidden ? 'true' : undefined} data-teamfight-cinema={teamfightCinema ? 'true' : undefined} aria-busy={!ready}>
      <canvas ref={canvas} className="battle-canvas" aria-label="云海浮岛三维战场" aria-description="滚轮缩放，双击恢复默认缩放" />
      {(!ready || err) && (
        <div className="stage-loading metal">{err ? '战场渲染未就绪 · ' + err : '正在组装峡谷与十席选手…'}</div>
      )}
      <Scoreboard t={tick} index={index} score={score} past={scrim || isBo1 ? undefined : past} sides={mapSides} />
      <WorldOverlay ref={overlay} index={index} seats={seats} tick={tick}/>
      {SIDES.map((side) => (
        <div key={side} className={'seat-stack ' + side}>
          <div className="stack-label">
            <i />
            {teams[side].tag} <b>ROSTER</b>
          </div>
          {seatsForSide(side).map((id) => (
            <SeatCard key={id} seat={seats[id]} t={tick} chosen={id === selection.seat} choose={() => chooseSeat(id)}/>
          ))}
        </div>
      ))}
      <div className="broadcast-stories">
        <GlobalAnnouncements index={index} t={tick} track={announcements} teams={teams}/>
        <TeamfightRecap index={index} t={tick} recaps={recaps}/>
      </div>
      <div className="broadcast-edition" ref={edition}>
        {canPickGame ? <button type="button" className="edition-heading edition-picker" aria-expanded={gameMenuOpen}
          aria-haspopup="menu" aria-label="切换 BO5 回放局数" onClick={() => setGameMenuOpen(open => !open)}>
          {heading}<i className="edition-caret" aria-hidden="true">⌄</i>
        </button> : <div className="edition-heading">{heading}</div>}
        {canPickGame && gameMenuOpen && (
          <div className="replay-games" role="menu" aria-label="BO5 回放选局" onKeyDown={e => {
            const delta = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
            if (!delta) return;
            e.preventDefault();
            const items = Array.from(e.currentTarget.querySelectorAll('button'));
            items[(items.indexOf(document.activeElement as HTMLButtonElement) + delta + items.length) % items.length]?.focus();
          }}>
            {games.map((game) => (
              <button
                key={game.matchId}
                type="button" role="menuitemradio" aria-checked={game.matchId === replay.header.matchId}
                onClick={() => { setGameMenuOpen(false); watchGame(game.matchId); }}
              >
                Game {game.gameNumber}
              </button>
            ))}
          </div>
        )}
      </div>
      <LiveCombatFeed index={index} champions={champions} t={tick} />
      <div className="map-desk">
        <div className="drawer-actions">
          <button className="drawer-toggle metal" aria-expanded={drawer === 'code'} onClick={() => togglePanel('code')}>演进代码</button>
          <button className="drawer-toggle metal" aria-expanded={drawer === 'analysis'} onClick={() => togglePanel('analysis')}>战术分析</button>
        </div>
        <Minimap index={index} states={states} t={tick} focus={pan} frustum={frustum} selected={selection.seat}/>
      </div>
      <BottomScoreboard seats={seats} tags={{ blue: teams.blue.tag, red: teams.red.tag }} selection={selection}
        choose={chooseSeat} mode={boardMode} setMode={next => {
          if (next === 'detail') select(selection.seat);
          if (next === 'auto') setManualDockWake(false);
          setBoardMode(next);
        }} collapsed={collapsed || teamfightCinema} toggleCollapse={toggleDock}>
        {!capture && <Timeline t={tick} index={index} seek={seek} groups={groups} panel={panel} togglePanel={togglePanel} closePanel={closePanel}
          openExport={hudHidden ? undefined : () => { closePanel(); setGameMenuOpen(false); setExportOpen(true); }}
          toggleHud={toggleHud} isFullscreen={isFullscreen} toggleFullscreen={toggleFullscreen}
          playing={running} setScrubbing={setScrubbing} toggle={toggle} speed={speed} setSpeed={changeSpeed} mode={mode} setMode={camera}
          quality={quality.current} setQuality={next => { quality.current = next; stage.current?.setQuality(next); }}
          focusLane={focusLane}/>}
      </BottomScoreboard>
      {exportOpen && <ExportVideoModal replay={replay} hitstopTicks={marks.map(m => m.tick)} client={client} seriesId={canPickGame ? seriesId ?? replay.header.seriesId : undefined}
        campaignId={campaign?.id} camera={mode === 'aerial' ? 'aerial' : 'auto'} onClose={closeExport}/>}
      {hudHidden && <button className="hud-restore-pill" onClick={() => setHudHidden(false)}>纯净观赛 · U / Esc 恢复</button>}
      {showFinale && (
        <PostGameReport key={replay.header.matchId} index={index} teams={teams} champions={champions}
          mvpVersion={games?.find(g => g.matchId === replay.header.matchId)?.mvpVersion}
          stage={finaleStage} setStage={setFinaleStage}/>
      )}
      {drawer === 'code' && <CodeCausalDrawer seat={selected} entry={replay.header.roster[selected]} champion={champions[selected]}
        context={context} snapshot={snap} loading={loading} error={readError} close={closePanel}/>}
      {drawer === 'analysis' && (
        <AnalyticsDrawer
          index={index}
          t={tick}
          selected={selected}
          seek={seek}
          sides={mapSides}
          snap={context.activeFix ? { ...context.activeFix, previousVersion: null } : snap}
          close={closePanel}
        />
      )}
    </main>
  );
}
