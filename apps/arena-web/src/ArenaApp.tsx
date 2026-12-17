import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DraftSelection, LockedDraft, MatchReplayPackage } from '@arena/protocol';
import { fullDraft, historyFor } from './data/draft.js';
import type { DraftArchive, DraftCursor } from './data/draft.js';
import { CATALOG, S16_CATALOG, resolveChampion, seasonPool } from './data/catalog.js';
import { createDemoReplay } from './data/demo-replay.js';
import { computePastMatchPoints, isBo1Series, sidesForReplay, tournamentName } from './data/teams.js';
import { ArenaClient, DEFAULT_SERVER, initialEndpoint, summarizeSeries } from './services/arenaClient.js';
import type { HotfixMode, LiveData, TournamentChoice } from './services/arenaClient.js';
import { ArenaAudio } from './stage/audio.js';
import { exportSettings } from './stage/exportBridge.js';
import { AudioMixer } from './hud/AudioMixer.js';
import { Icon } from './hud/art.js';
import { weaponTiles } from './data/weapon-icons.js';
import { DraftStudioView } from './views/DraftStudioView.js';
import { ScrimEvolutionLabView } from './views/ScrimEvolutionLabView.js';
import { MatchBroadcastView } from './views/MatchBroadcastView.js';
import { ArenaConfiguratorModal } from './hud/ArenaConfiguratorModal.js';
const CodexEncyclopediaView = lazy(async () => ({ default: (await import('./views/CodexEncyclopediaView.js')).CodexEncyclopediaView }));
type View = 'broadcast' | 'draft' | 'scrim' | 'codex';
const names: Record<View, string> = { broadcast: '正赛演播', draft: '征召舞台', scrim: '训练营', codex: '图鉴百科' };
function requestedView(): View {
  const q = new URLSearchParams(location.search).get('view');
  return q === 'draft' || q === 'scrim' || q === 'codex' ? q : 'broadcast';
}
function tournamentQuery(): TournamentChoice {
  const query = new URLSearchParams(location.search);
  return { series: query.get('series'), campaign: query.get('campaign') };
}
function saveLocation(view: View, selection?: TournamentChoice | 'offline', replace = false, clearTick = false) {
  const url = new URL(location.href);
  url.searchParams.set('view', view);
  if (clearTick) url.searchParams.delete('tick');
  if (selection) {
    for (const key of ['series', 'campaign'] as const) {
      const value = selection !== 'offline' && selection[key];
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (selection === 'offline') url.searchParams.set('live', '0');
    else url.searchParams.delete('live');
  }
  if (url.href !== location.href) history[replace ? 'replaceState' : 'pushState'](null, '', url);
}
const openingDraft = fullDraft(5, [], historyFor(5, {}, S16_CATALOG), S16_CATALOG);
let offline: MatchReplayPackage | undefined;
const demo = () => (offline ??= createDemoReplay());
export function ArenaApp() {
  const [initialUrl] = useState(() => initialEndpoint(import.meta.env.VITE_ARENA_API_URL, location.search));
  const [capture] = useState(() => exportSettings(new URLSearchParams(location.search)));
  const [starting, setStarting] = useState(!!initialUrl || !!capture);
  const [archive, setArchive] = useState<DraftArchive>({});
  const cursor = useRef<DraftCursor>({ game: 5, selections: openingDraft.selections.slice(0, 12) });
  const remember = useCallback((game: number, selections: readonly DraftSelection[]) => {
    cursor.current = { game, selections };
  }, []);
  const [cinematic, enableCinematic] = useState(true);
  const [generation, setGeneration] = useState(12);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [view, setView] = useState<View>(() => capture ? 'broadcast' : requestedView()),
    [panel, showPanel] = useState(false),
    [endpoint, setEndpoint] = useState(initialUrl ?? DEFAULT_SERVER),
    [notice, report] = useState(''),
    [busy, setBusy] = useState(false);
  const [live, setLive] = useState<LiveData>(),
    [local, setLocal] = useState<MatchReplayPackage>(),
    active = useRef<ArenaClient | undefined>(undefined),
    lastEndpoint = useRef(initialUrl ?? DEFAULT_SERVER),
    dropAtlas = useRef<(() => void) | undefined>(undefined);
  const sound = useMemo(() => new ArenaAudio(), []),
    version = useRef(0), replayRequest = useRef(0);
  const navigate = useCallback((v: View) => {
    setView(v);
    saveLocation(v);
    showPanel(false);
  }, []);
  const disconnect = useCallback((msg = '') => {
    version.current++;
    dropAtlas.current?.();
    dropAtlas.current = undefined;
    active.current?.dispose();
    active.current = undefined;
    setLive(undefined);
    setStarting(false);
    report(msg);
    setBusy(false);
  }, []);
  const connect = useCallback(
    async (url: string, automatic = false) => {
      disconnect();
      const id = version.current;
      setStarting(automatic);
      setBusy(true);
      try {
        const c = new ArenaClient(url);
        active.current = c;
        if (!(await c.discover())) throw Error('本地赛事服务未就绪');
        if (id !== version.current) return;
        const data = await c.connect(tournamentQuery());
        if (id !== version.current) return;
        if (data.catalog.some(h => !weaponTiles.has(h.weaponId))) {
          const { liveAtlas } = await import('./stage/weaponAtlas.js');
          if (id !== version.current) return;
          dropAtlas.current = liveAtlas(data.catalog);
        }
        setLive(data);
        lastEndpoint.current = c.base;
        saveLocation(requestedView(), { campaign: data.campaign?.id, series: data.series?.id }, automatic);
        c.watch(
          (type, resourceId) => {
            if (type === 'series_completed' || type === 'series_failed') {
              void c.directory().then(directory => {
                if (id === version.current) setLive(v => v && { ...v, ...directory });
              }).catch(() => { if (id === version.current) report('赛事列表刷新失败'); });
            } else if (['generation_completed', 'campaign_completed', 'campaign_failed'].includes(type)) {
              void c.campaign(resourceId).then(camp => {
                if (id === version.current) setLive(v => v && {
                  ...v, campaigns: [...v.campaigns.filter(item => item.id !== camp.id), camp],
                  campaign: v.campaign?.id === camp.id ? camp : v.campaign,
                });
              }).catch(() => { if (id === version.current) report('训练营状态刷新失败'); });
            }
          },
          () => {
            if (id === version.current) disconnect('实时连接已中断，已恢复内置赛事包');
          },
        );
      } catch {
        if (id === version.current) disconnect(automatic ? '' : '无法连接本地服务，已恢复内置高光包。请检查服务地址。');
      } finally {
        if (id === version.current) {
          setBusy(false);
          setStarting(false);
        }
      }
    },
    [disconnect],
  );
  useEffect(() => {
    if (capture) {
      const c = new ArenaClient(initialUrl ?? DEFAULT_SERVER);
      active.current = c;
      let current = true;
      const load = async () => {
        const builtIn = capture.replay === 'demo';
        const [replay, catalog, series, campaign] = await Promise.all([
          builtIn ? demo() : c.replay(capture.replay), builtIn ? CATALOG : c.catalog(),
          capture.seriesId ? c.series(capture.seriesId) : undefined,
          capture.campaignId ? c.campaign(capture.campaignId) : undefined,
        ]);
        if (!current) return;
        if (Object.values(replay.header.roster).some(seat => !resolveChampion(seat.championId, catalog)))
          throw Error('回放英雄与图鉴版本不匹配');
        if (catalog.some(h => !weaponTiles.has(h.weaponId))) {
          const { liveAtlas } = await import('./stage/weaponAtlas.js');
          if (!current) return;
          dropAtlas.current = liveAtlas(catalog);
        }
        setLive({ replay, catalog, series, campaign, campaigns: campaign ? [campaign] : [], competitions: [] });
      };
      void load().catch(error => { if (current) report(error instanceof Error ? error.message : String(error)); })
        .finally(() => { if (current) setStarting(false); });
      return () => {
        current = false;
        c.dispose();
        dropAtlas.current?.();
        sound.dispose();
      };
    }
    if (initialUrl) void connect(initialUrl, true);
    const back = () => {
      setView(requestedView());
      setConsoleOpen(false);
      showPanel(false);
      if (new URLSearchParams(location.search).get('live') === '0') {
        disconnect();
        setLocal(undefined);
      } else void connect(lastEndpoint.current, true);
    };
    window.addEventListener('popstate', back);
    return () => {
      version.current++;
      dropAtlas.current?.();
      dropAtlas.current = undefined;
      active.current?.dispose();
      sound.dispose();
      window.removeEventListener('popstate', back);
    };
  }, [capture, connect, disconnect, initialUrl, sound]);
  const client = live ? active.current : undefined,
    catalog = live?.catalog ?? CATALOG,
    replay = live ? live.replay : (local ?? (!capture && !starting && view === 'broadcast' ? demo() : undefined));
  const draftPool = useMemo(() => live ? seasonPool(live.catalog) : S16_CATALOG, [live]);
  const selectedSeries = live?.series;
  useEffect(() => {
    if (capture || !client || !selectedSeries?.running) return;
    const cancel = new AbortController();
    void client.seriesResult(selectedSeries.id, cancel.signal).then(async series => {
      const replay = await client.replay(series.games[0]!.matchId);
      if (!cancel.signal.aborted) setLive(v => v?.series?.id === series.id ? {
        ...v, series, replay, competitions: v.competitions.map(s => s.id === series.id ? summarizeSeries(series) : s),
      } : v);
    }).catch(() => {
      if (!cancel.signal.aborted) {
        setLive(v => v?.series?.id === selectedSeries.id ? { ...v, series: undefined, replay: undefined } : v);
        report('系列赛生成或回放读取失败，请重新选择赛事');
        showPanel(true);
      }
    });
    return () => cancel.abort();
  }, [capture, client, selectedSeries]);
  async function operation(fn: (c: ArenaClient) => Promise<void>) {
    const c = active.current;
    const id = version.current;
    if (!c || busy) return;
    setBusy(true);
    report('');
    try {
      await fn(c);
    } catch (e) {
      if (id === version.current) {
        report(e instanceof Error ? e.message : '赛事服务操作失败');
        showPanel(true);
      }
    } finally {
      if (id === version.current) setBusy(false);
    }
  }
  function switchTournament(choice: TournamentChoice, target: View) {
    if (!live) return;
    void operation(async c => {
      const next = await c.select(live, choice, live);
      if (active.current !== c) return;
      ++replayRequest.current;
      setLive(v => v && { ...v, series: next.series, campaign: next.campaign, replay: next.replay });
      saveLocation(target, { series: next.series?.id, campaign: next.campaign?.id }, false, true);
      setView(target);
      showPanel(false);
    });
  }
  function openSwitcher() {
    showPanel(!panel);
    if (!panel && client) void client.directory().then(directory => {
      if (active.current === client) setLive(v => v && { ...v, ...directory });
    }).catch(() => { if (active.current === client) report('赛事列表刷新失败'); });
  }
  async function watchGame(matchId: string, openBroadcast = false) {
    if (!client) return;
    const request = ++replayRequest.current;
    saveLocation(openBroadcast ? 'broadcast' : view, undefined, true, matchId !== live?.replay?.header.matchId);
    if (openBroadcast) setView('broadcast');
    if (matchId === live?.replay?.header.matchId) {
      setBusy(false);
      return;
    }
    const current = () => active.current === client && request === replayRequest.current;
    setBusy(true);
    try {
      const next = await client.replay(matchId);
      if (current()) setLive(v => v && { ...v, replay: next });
    } catch {
      if (current()) {
        report('本局回放读取失败，请重新选择局数。');
        showPanel(true);
      }
    } finally {
      if (current()) setBusy(false);
    }
  }
  function launch(d: LockedDraft, matchId?: string) {
    if (client && matchId) void watchGame(matchId, true);
    else if (!client) {
      setArchive((old) => ({
        ...Object.fromEntries(Object.entries(old).filter(([n]) => Number(n) < d.gameNumber)),
        [d.gameNumber]: d,
      }));
      setLocal(createDemoReplay(d, generation));
      navigate('broadcast');
    }
  }
  function train() {
    void operation(async (c) => {
      const campaign = await c.train(live?.campaign?.id);
      if (active.current === c) {
        setLive(v => v && { ...v, campaign, campaigns: [...v.campaigns.filter(item => item.id !== campaign.id), campaign] });
        saveLocation('scrim', { campaign: campaign.id, series: live?.series?.id }, true);
      }
    });
  }
  function bo5(g: number, mode: HotfixMode) {
    if (client)
      void operation(async (c) => {
        const result = await c.bo5(live?.campaign?.id, g, mode);
        if (active.current !== c) return;
        setLive(v => v && { ...v, ...result, competitions: [...v.competitions.filter(s => s.id !== result.series.id), summarizeSeries(result.series)] });
        saveLocation('draft', { series: result.series.id, campaign: live?.campaign?.id });
        setView('draft');
      });
    else {
      setGeneration(g);
      setArchive({});
      cursor.current = { game: 1, selections: [] };
      setLocal(undefined);
      navigate('draft');
    }
  }
  const currentGame = live?.series?.games.find(g =>
    g.matchId === replay?.header.matchId);
  const currentSides = useMemo(() => replay && sidesForReplay(replay, currentGame), [replay, currentGame]);
  const campaignIds = useMemo(() => live?.campaigns.map(camp => camp.id), [live?.campaigns]);
  return (
    <div className={'arena-client v-' + view} data-export={capture ? 'true' : undefined}>
      <header className="app-nav">
        <button className="brand" onClick={() => navigate('broadcast')} aria-label="返回正赛演播厅">
          <span className="brand-mark">
            <i />
            <i />
            <i />
          </span>
          <span>
            RIFT<span>ARENA</span>
          </span>
        </button>
        <nav>
          {(Object.keys(names) as View[]).map((v) => (
            <button key={v} className={view === v ? 'current' : ''} onClick={() => navigate(v)}>
              {names[v]}
            </button>
          ))}
        </nav>
      </header>
      <div className="system-nav">
        <button className="console-trigger" aria-haspopup="dialog" onClick={() => { showPanel(false); setConsoleOpen(true); }}>控制台</button>
        <button className="source" aria-label="赛季与赛事切换" aria-expanded={panel} onClick={openSwitcher}>
          <i className={live ? 'online' : ''} />
          {busy ? '载入中' : live ? '赛季 / 赛事' : '内置高光'} <small>⌄</small>
        </button>
        {!capture && <AudioMixer sound={sound} />}
      </div>
      {consoleOpen && <ArenaConfiguratorModal client={client} live={live} onClose={() => setConsoleOpen(false)}
        onAccepted={(owner, kind, id, campaignId) => {
          if (owner !== active.current) return;
          setLive(v => {
            if (!v) return v;
            if (kind === 'campaign') return v.campaigns.some(c => c.id === id) ? v :
              { ...v, campaigns: [...v.campaigns, { id, currentGeneration: 0 }] };
            return v.competitions.some(s => s.id === id) ? v :
              { ...v, competitions: [...v.competitions, { id, campaignId, running: true }] };
          });
        }} />}
      {panel && (
        <aside className="source-panel metal">
          <div className="panel-title">
            <b>赛季与赛事</b>
            <button aria-label="关闭数据源" onClick={() => showPanel(false)}>
              ×
            </button>
          </div>
          <div className="source-options" role="group" aria-label="选择赛事包">
            {live && <>
              <h3>正赛回放</h3>
              {[...live.competitions]
                .sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0) || b.id.localeCompare(a.id))
                .map(series => {
                const score = series.score ?? { blue: 0, red: 0 };
                const fixes = series.hotfixEnabled;
                const formatTag = isBo1Series(series) ? 'BO1' : 'BO5';
                return <button key={series.id} disabled={busy} aria-pressed={live.series?.id === series.id}
                  onClick={() => switchTournament({ series: series.id }, view === 'draft' ? 'draft' : 'broadcast')}>
                  <b title={series.id}>{tournamentName(series.id)}</b><small>{series.running && '生成中 · '}{formatTag} · {score.blue}:{score.red} · {fixes ? '含局间热修' : '无局间热修'}</small>
                </button>;
              })}
              <h3>Scrim 训练营</h3>
              {[...live.campaigns]
                .sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0) || b.id.localeCompare(a.id))
                .map(camp => <button key={camp.id} disabled={busy} aria-pressed={live.campaign?.id === camp.id}
                onClick={() => switchTournament({ campaign: camp.id }, 'scrim')}>
                <b title={camp.id}>{tournamentName(camp.id)}</b><small>Gen {String(camp.currentGeneration).padStart(2, '0')}</small>
              </button>)}
              <h3>离线回放</h3>
            </>}
            {!live && <button disabled={busy} onClick={() => void connect(endpoint)}>连接本地赛事服务</button>}
            <button aria-pressed={!live && !busy} onClick={() => {
              saveLocation(view, 'offline');
              disconnect();
              setLocal(undefined);
              showPanel(false);
            }}>
              内置高光 · 决胜抢龙演示局
            </button>
          </div>
          <details className="source-address">
            <summary>本地服务地址</summary>
            <input id="server-url" aria-label="本地服务地址" value={endpoint} onChange={(e) => setEndpoint(e.target.value)} />
            {live && <button className="outline" onClick={() => void connect(endpoint)}>连接服务</button>}
          </details>
          {view === 'broadcast' && (
            <button
              className="play-setting"
              role="switch"
              aria-checked={cinematic}
              onClick={() => enableCinematic(!cinematic)}
            >
              高光慢放 <b>{cinematic ? '已开启' : '匀速播放'}</b>
            </button>
          )}
          {notice && <p role="status">{notice}</p>}
        </aside>
      )}
      {!capture && !panel && notice && (!live || busy) && (
        <button className="connection-notice" onClick={() => showPanel(true)}>
          {notice}
        </button>
      )}
      {starting ? (
        <main className={view === 'broadcast' ? 'broadcast' : 'studio'}>
          <span className="stage-loading metal" role="status">正在连接赛事存档…</span>
        </main>
      ) : view === 'broadcast' ? (
        replay && currentSides ? (
          <MatchBroadcastView
            key={[replay.header.matchId, replay.header.roster.B3.championId, replay.header.roster.B1.family].join('/')}
            replay={replay}
            catalog={catalog}
            sound={sound}
            cinematic={cinematic}
            client={client}
            campaign={live?.campaign}
            campaignIds={campaignIds}
            seriesId={currentGame && live?.series?.id}
            bestOf={currentGame && live?.series?.bestOf}
            sides={currentSides}
            past={computePastMatchPoints({
              currentGameNumber: replay.header.draft.gameNumber, currentSides, games: currentGame && live?.series?.games,
              live: !!live && (capture?.replay !== 'demo' || !!currentGame),
            })}
            games={currentGame && live?.series?.games}
            watchGame={watchGame}
            dismissSourcePanel={panel ? () => showPanel(false) : undefined}
          />
        ) : capture ? <main className="broadcast" data-export="true"><p className="stage-loading metal" role="alert">导出回放载入失败 · {notice}</p></main> : (
          <div className="no-series">
            <Icon name="trophy_championship" size={80} />
            <h1>{live?.series?.running ? '正赛生成中，归档后自动播放' : '等待首场回放'}</h1>
            <button className="primary" onClick={() => navigate('scrim')}>
              进入训练营
            </button>
          </div>
        )
      ) : view === 'codex' ? (
        <Suspense fallback={<main className="studio" role="status">正在打开图鉴…</main>}>
          <CodexEncyclopediaView live={live} client={client} />
        </Suspense>
      ) : view === 'draft' ? (
        <DraftStudioView
          key={[live?.series?.id ?? 'offline', live?.series?.games.length].join('/')}
          catalog={draftPool}
          tournamentCatalog={live?.catalog}
          generation={generation}
          archive={archive}
          cursor={cursor.current}
          remember={remember}
          series={live?.series}
          replayGame={currentGame?.gameNumber}
          telemetry={live?.campaign?.generations.at(-1)?.evaluation}
          live={!!live}
          launch={launch}
          books={currentGame?.playbooks}
        />
      ) : (
        <ScrimEvolutionLabView
          key={live?.campaign?.id ?? (live ? 'live' : 'offline')}
          catalog={catalog}
          client={client}
          campaign={live?.campaign}
          busy={busy}
          train={train}
          bo5={bo5}
          watchReplay={id => void watchGame(id, true)}
        />
      )}
    </div>
  );
}
