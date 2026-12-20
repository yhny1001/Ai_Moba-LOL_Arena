import type { ChampionProfile } from '../data/champion-profile.js';
import { memo, useMemo } from 'react';
import type { MatchReplayPackage, SeatId, Side } from '@arena/protocol';
import { seatsForSide, sideOf } from '@arena/protocol';
import { familyName } from '../data/catalog.js';
import { resolveCampaignWorkspaceSeat, resolveOfflineWorkspaceSnapshot } from '../data/scrim-campaign.js';
import type { SeatSnapshot } from '../data/scrim-campaign.js';
import type { Campaign, Game, ArenaClient } from '../services/arenaClient.js';
import { CodeReader } from './CodeReader.js';
import { Portrait } from './art.js';

type Roster = MatchReplayPackage['header']['roster'];

export function resolveSeatCode(seat: SeatId, roster: Roster, sides: Record<Side, Side>, games: readonly Game[],
  matchId: string, campaign?: Campaign, campaignIds: readonly string[] = []) {
  const game = games.find(g => g.matchId === matchId);
  const trainingSeat = game?.source?.trainingSeats[seat] ?? seatsForSide(sides[sideOf(seat)])[Number(seat[1]) - 1]!;
  const version = roster[seat].workspaceVersion;
  const hotfix = game?.hotfixes?.[trainingSeat];
  // A squad can keep a previous game's patch when only its opponent gets another hotfix.
  const activeFix = hotfix ?? games.filter(g => game && g.gameNumber < game.gameNumber)
    .map(g => g.hotfixes?.[trainingSeat]).find(fix => fix?.version === version);
  const source = game?.source;
  let base: { campaignId: string; generation: number; seat: SeatId } | undefined;
  if (source && (source.campaignId === campaign?.id || campaignIds.includes(source.campaignId))) {
    base = { campaignId: source.campaignId, generation: source.generation, seat: trainingSeat };
  } else if (campaign) {
    const match = resolveCampaignWorkspaceSeat(campaign, version, trainingSeat);
    if (match) base = { campaignId: campaign.id, ...match };
  }
  return { trainingSeat, gameNumber: game?.gameNumber, hotfix, activeFix, base,
    archiveSeries: activeFix ? undefined : game?.archiveSeries };
}

export async function readSeatCode(client: ArenaClient | undefined, context: ReturnType<typeof resolveSeatCode>,
  version: string, seat: SeatId) {
  if (!client) return resolveOfflineWorkspaceSnapshot(version, seat);
  if (context.archiveSeries && context.gameNumber) {
    const snapshot = await client.archivedSeat(context.archiveSeries, context.gameNumber, context.trainingSeat);
    if (snapshot.version !== version) throw Error('回放与工作区版本不一致');
    return snapshot;
  }
  const { base } = context;
  if (base) return client.seat(base.campaignId, base.generation, base.seat);
}

// Older hotfix archives contain files but omit the module diagnostics.
function reachableModules(files: SeatSnapshot['files']) {
  const paths = Object.keys(files), seen = new Set<string>(), pending = ['index.js'];
  while (pending.length) {
    const path = pending.pop()!;
    if (!Object.hasOwn(files, path) || seen.has(path)) continue;
    seen.add(path);
    const directory = path.slice(0, path.lastIndexOf('/') + 1);
    const imports = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\brequire\b(?:\s*\(\s*(?:(['"])(\.\/[^'"\\]+)\1\s*\))?)?/g;
    for (const call of files[path]!.matchAll(imports)) {
      if (!call[0].startsWith('require') && !(call[0].startsWith('`') && call[0].includes('${') && /\brequire\b/.test(call[0]))) continue;
      if (call[2]) {
        const target = directory + call[2].slice(2);
        const resolved = [target, target + '.js', target + '/index.js'].find(p => Object.hasOwn(files, p));
        if (resolved) pending.push(resolved);
      } else pending.push(...paths.filter(p => p.startsWith(directory) && !seen.has(p)));
    }
  }
  return seen;
}

export function moduleBadges(snapshot: Pick<SeatSnapshot, 'activeModuleCount' | 'specialistChampions' | 'files'>, slug: string) {
  const paths = snapshot.activeModuleCount === undefined || snapshot.specialistChampions === undefined
    ? reachableModules(snapshot.files) : undefined;
  const specialist = 'heroes/' + slug + '.js';
  return {
    count: snapshot.activeModuleCount ?? paths!.size,
    strategy: (snapshot.specialistChampions?.includes(slug) ?? paths!.has(specialist)) ? specialist : '通用策略',
  };
}

export const CodeCausalDrawer = memo(function CodeCausalDrawer({ seat, entry, champion, context, snapshot, loading, error, close }: {
  seat: SeatId; entry: Roster[SeatId]; champion: ChampionProfile; context: ReturnType<typeof resolveSeatCode>;
  snapshot?: SeatSnapshot; loading: boolean; error: string; close: () => void;
}) {
  const { activeFix, trainingSeat, gameNumber, archiveSeries } = context;
  const hotfix = context.hotfix ?? (archiveSeries && snapshot?.previousVersion ? snapshot : undefined);
  const workspace: SeatSnapshot | undefined = activeFix ? { ...activeFix, previousVersion: null } : snapshot;
  const source = activeFix ?? snapshot;
  const badges = useMemo(() => source && moduleBadges(source, champion.slug), [source, champion.slug]);
  return <aside className="drawer causal-drawer metal" aria-label="演进代码">
    <header><h2>演进代码</h2><button aria-label="关闭演进代码" onClick={close}>×</button></header>
    <div className="causal-identity"><Portrait family={entry.family} expression={activeFix?.expression ?? snapshot?.expression}/>
      <div><small>{seat} · {familyName(entry.family)} · {entry.modelId}</small><h3>{champion.name}</h3>
        <small>训练席 {trainingSeat} · {entry.workspaceVersion}</small></div></div>
    {badges && <div className="causal-badges"><b>{badges.count} 个活跃模块</b><span>{badges.strategy}</span></div>}
    {hotfix && gameNumber && <section className="hotfix-note"><h3>{gameNumber >= 2 ? `局间热修 · G${gameNumber - 1} → G${gameNumber}` : '赛前专项算法热修'}</h3><p>{hotfix.summary}</p>
      {hotfix.changedFiles.length > 0 && <details><summary>统一差异 · {hotfix.changedFiles.length} 个文件</summary>
        <div className="hotfix-changes">{hotfix.changedFiles.map(file => <pre key={file.path} aria-label={file.path}>
          {file.unifiedDiff.split('\n').map((line, i) => <span key={i}
            className={line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : undefined}>{line}{'\n'}</span>)}
        </pre>)}</div>
      </details>}</section>}
    {snapshot && !(archiveSeries && hotfix) && <section className="generation-note">
      <h3>{archiveSeries ? gameNumber === 1 ? '赛前封盘 → G1' : '比赛存档' : '训练代际'} · {snapshot.version}</h3>
      <p>{snapshot.summary}</p></section>}
    {loading && <small role="status">读取训练快照…</small>}
    {error && <small role="status">{error}</small>}
    {workspace && <CodeReader key={workspace.version + ':' + champion.slug} snapshot={workspace} initial="base.js"
      diff={!!archiveSeries && !!hotfix?.changedFiles.length}
      featuredFile={(!archiveSeries || !hotfix?.changedFiles.length) && badges?.strategy.endsWith('.js') ? badges.strategy : undefined}/>}
  </aside>;
});
