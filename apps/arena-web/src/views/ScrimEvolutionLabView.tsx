import type { ChampionProfile } from '../data/champion-profile.js';
import { useEffect, useState } from 'react';
import { EXPRESSIONS, FAMILIES, roleOf, SEAT_IDS } from '@arena/protocol';
import type { Expression, SeatId } from '@arena/protocol';
import { clock, laneNames, seatFamily } from '../data/catalog.js';
import { batches, chapters, generations, snapshot } from '../data/scrim-campaign.js';
import type { SeatSnapshot } from '../data/scrim-campaign.js';
import type { ArenaClient, Campaign, HotfixMode } from '../services/arenaClient.js';
import { CodeReader } from '../hud/CodeReader.js';
import { Portrait, WeaponArt } from '../hud/art.js';

const moods: Record<Expression, string> = {
  normal: '平静',
  think: '推演',
  smug: '得意',
  shock: '震惊',
  angry: '不甘',
  cry: '落泪',
};
export function ScrimEvolutionLabView({
  catalog,
  client,
  campaign,
  train,
  bo5,
  busy,
  watchReplay,
}: {
  catalog: readonly ChampionProfile[];
  client?: ArenaClient;
  campaign?: Campaign;
  train: () => void;
  bo5: (g: number, mode: HotfixMode) => void;
  busy: boolean;
  watchReplay?: (matchId: string) => void;
}) {
  const [g, setG] = useState(client ? (campaign?.currentGeneration ?? 0) : 7),
    [seat, choose] = useState<SeatId>('B2'),
    [override, setMood] = useState<Expression>(),
    [serverSnap, setServerSnap] = useState<SeatSnapshot>(),
    [readError, setReadError] = useState('');
  const [hotfixMode, setHotfixMode] = useState<HotfixMode>(campaign?.provider && campaign.provider !== 'stub' ? 'off' : 'loser');
  const available = client ? campaign?.generations.map(r => r.generation) ?? [] : generations.map(r => r.generation);
  useEffect(() => {
    if (client) setG(campaign?.currentGeneration ?? 0);
  }, [client, campaign?.currentGeneration]);
  useEffect(() => {
    setMood(undefined);
    setReadError('');
    let valid = true;
    if (client && campaign && campaign.generations.some(r => r.generation === g)) {
      setServerSnap(undefined);
      void client
        .seat(campaign.id, g, seat)
        .then((s) => {
          if (valid) setServerSnap(s);
        })
        .catch((e) => {
          if (valid) setReadError(String(e));
        });
    }
    return () => {
      valid = false;
    };
  }, [client, campaign, g, seat]);
  const saved = (n: number) => campaign?.generations.find(r => r.generation === n);
  const record = client ? saved(g) : generations[g],
    snap = client ? serverSnap : snapshot(g, seat);
  const specialists = record && Object.values(record.seats).map(s => s.specialistChampions);
  // A live generation contains the preceding evaluation. Label that exact batch on the metrics.
  const batch = client ? (saved(g + 1)?.evaluation ?? record?.evaluation) : batches[g],
    replayGeneration = record?.representativeReplayId ? record : batch && saved(batch.generation),
    replayId = replayGeneration?.representativeReplayId,
    stat = batch?.seats[seat],
    family = seatFamily[seat],
    name = FAMILIES[family].displayName;
  const mood = override ?? snap?.expression ?? 'normal',
    peak = stat?.cpu.peakMs ?? 0,
    timedOut = (stat?.cpu.timeoutCount ?? 0) > 0,
    wins = stat?.wins ?? 0,
    losses = stat?.losses ?? 0,
    total = wins + losses;
  const past = client
    ? (campaign?.generations.flatMap(r => r.generation <= g + 1 && r.evaluation ? [r.evaluation] : []) ?? [])
    : batches.slice(0, g + 1);
  const pts = past
    .flatMap((b, i) => {
      const cs = b.seats[seat].csAt10Min;
      if (!cs.samples) return [];
      return (
        4 + (i / Math.max(1, past.length - 1)) * 199 + ',' + (63 - Math.min(100, cs.total / cs.samples) * 0.52)
      );
    })
    .join(' ');
  const proficiency = [...(stat?.heroProficiency ?? [])].sort((a, b) => b.wins / b.games - a.wins / a.games);
  const file = client ? snap?.changedFiles.find(f => f.kind !== 'delete')?.path :
    g === 6 || g === 7
      ? Object.keys(snap?.files ?? {}).find((k) => k.startsWith('heroes/'))
      : g === 9
        ? 'comms.js'
        : g === 3
          ? 'matchups/index.js'
          : 'base.js';
  return (
    <main className="studio scrim-work">
      <div className="studio-heading">
        <div>
          <span className="kicker">
            <i /> SCRIM LAB / EVOLUTION ARCHIVE
          </span>
          <h1>
            训练营进化室<span>赛前对练</span>
          </h1>
        </div>
        <div className="heading-actions">
          <span className="match-rule">
            {campaign?.maxTicks && campaign.maxTicks > 0 ? clock(campaign.maxTicks) + ' 限时' : '推平水晶终局'}
          </span>
          <span className="provider" title="Stub / Codex CLI / External API">
            {{ stub: 'Stub', codex_cli: 'Codex CLI', external_api: 'External API' }[campaign?.provider ?? 'stub']} <i />{' '}
            驱动
          </span>
          <button
            className="outline"
            disabled={busy || campaign?.run?.status === 'running' || (!client && g === 12)}
            onClick={() => (client ? train() : setG(g + 1))}
          >
            {campaign?.run?.status === 'running' ? '训练进行中…' : '推进下一轮演化模拟'}
          </button>
          <label className="hotfix-mode">局间热修
            <select value={hotfixMode} disabled={!client || busy} title={client ? undefined : '连接本地赛事服务后可用'}
              onChange={e => setHotfixMode(e.target.value as HotfixMode)}>
              <option value="loser">败方热修</option><option value="both">双方热修</option><option value="off">关闭</option>
            </select>
          </label>
          <button className="primary" disabled={busy} onClick={() => bo5(g, hotfixMode)}>
            启动正赛 BO5 ↗
          </button>
        </div>
      </div>
      {campaign?.run?.status === 'failed' && (
        <p role="status" className="job-failed">
          {campaign.run.error ?? '本次训练未完成'}
        </p>
      )}
      <div className="gen-track">
        <div className="track-word">
          GENERATION <b>{String(g).padStart(2, '0')}</b>
        </div>
        <div className="gen-points">
          {available.map(n => (
            <button
              key={n}
              className={(n === g ? 'selected ' : '') + (!client && n === 6 ? 'accident' : '')}
              onClick={() => setG(n)}
              aria-label={'Gen ' + n}
              title={client ? 'Gen ' + n : chapters[n]}
            >
              <i />
              <b>Gen {n}</b>
              {!client && [3, 6, 7, 9, 12].includes(n) && (
                <small>
                  {({ 3: '防钩', 6: '超时', 7: '剪枝', 9: '联动', 12: '定版' } as Record<number, string>)[n]}
                </small>
              )}
            </button>
          ))}
        </div>
      </div>
      <div className="lab-body">
        <aside className="lab-roster lab-pane">
          <div className="pane-heading">
            <span className="kicker">ROSTER
              {specialists?.every(list => list !== undefined) &&
                ` · ${specialists.filter(list => list.length > 0).length}/${specialists.length} 席有英雄专精`}
            </span>
            <h2>十席战力矩阵</h2>
          </div>
          <div>
            {SEAT_IDS.map((id) => (
              <button
                key={id}
                className={'lab-seat ' + (id === seat ? 'chosen ' : '') + (id[0] === 'B' ? 'blue' : 'red')}
                onClick={() => choose(id)}
              >
                <Portrait family={seatFamily[id]} expression={record?.seats[id].expression ?? 'normal'} />
                <span>
                  <b>{FAMILIES[seatFamily[id]].displayName}
                    {record?.seats[id].activeModuleCount !== undefined && <i className="roster-specialist">
                      {record.seats[id].specialistChampions?.length ? '专精' : '通用'}
                    </i>}
                  </b>
                  <small>
                    {id} {laneNames[roleOf(id)]}
                    {record?.seats[id].activeModuleCount !== undefined && (
                      <> · {record.seats[id].activeModuleCount} 模块</>
                    )}
                  </small>
                </span>
                <em>{batch ? Math.round((batch.seats[id].wins / ((batch.seats[id].wins + batch.seats[id].losses) || batch.matchIds.length || 1)) * 100) + '%' : '—'}</em>
              </button>
            ))}
          </div>
        </aside>
        <section className="lab-metrics lab-pane">
          <div className="pane-heading">
            <span className="kicker">BATCH TELEMETRY</span>
            <h2>
              {batch && batch.generation < g ? '前代实战样本' : '实战评测'} <em>{batch ? 'GEN ' + String(batch.generation).padStart(2, '0') : '待评估'}</em>
            </h2>
          </div>
          {watchReplay && replayId && (
            <button className="outline replay-link" disabled={busy} onClick={() => watchReplay(replayId)}>
              观看{replayGeneration.generation === g ? '本代' : ' Gen ' + replayGeneration.generation + ' '}训练赛回放 ↗
            </button>
          )}
          <div className="win-panel">
            <small>
              {name} / {total} 局样本
            </small>
            <div className="win-numbers">
              <strong>{wins}</strong>
              <b>胜</b>
              <i>/</i>
              <strong>{losses}</strong>
              <b>负</b>
            </div>
            <div className="win-squares" aria-label={wins + ' 胜 ' + losses + ' 负'}>
              {Array.from({ length: Math.min(total, 64) }, (_, i) => (
                <i className={i < Math.round((wins / (total || 1)) * Math.min(total, 64)) ? 'win' : 'loss'} key={i} />
              ))}
            </div>
          </div>
          <div className={'cpu-panel ' + (timedOut ? 'fault' : '')}>
            <div className="panel-title">
              <b>单步 CPU 峰值</b>
              <span>{timedOut ? 'TIMEOUT' : 'CPU TICK'}</span>
            </div>
            <div className="cpu-data">
              <b>{stat ? peak.toFixed(1) : '—'}</b> ms <small>{stat?.cpu.timeoutCount ?? 0} 次超时</small>
            </div>
            {client ? (
              <div className="meter-labels">
                <span>平均 {stat ? stat.cpu.averageMs.toFixed(2) + ' ms' : '—'}</span>
                <span>{stat ? stat.cpu.steps.toLocaleString('zh-CN') + ' 次采样' : '待评估'}</span>
              </div>
            ) : (
              <>
                <div className="cpu-meter">
                  <i style={{ width: Math.min(100, (peak / 16) * 100) + '%' }} />
                  <b />
                </div>
                <div className="meter-labels"><span>0</span><b>8.0 ms 红线</b><span>16</span></div>
              </>
            )}
          </div>
          <div className="cs-panel">
            <div className="panel-title">
              <b>10 min 补刀</b>
              <span>CS @ 10</span>
            </div>
            <div>
              <strong>{stat?.csAt10Min.samples ? Math.round(stat.csAt10Min.total / stat.csAt10Min.samples) : '—'}</strong>
              <svg viewBox="0 0 208 65">
                <path d="M0 16H208 M0 37H208 M0 59H208" stroke="#293840" />
                <polygon fill="#1C514D" opacity=".62" points={'4,62 ' + pts + ' 203,62'} />
                <polyline points={pts} stroke="#6DE1B3" strokeWidth="2.5" fill="none" />
              </svg>
            </div>
          </div>
          <div className="heat-panel">
            <div className="panel-title">
              <b>席位绝活英雄</b>
              <span>MASTERY</span>
            </div>
            {proficiency.slice(0, 3).map((p) => {
              const h = catalog.find((c) => c.slug === p.championId);
              return (
                <div className="heat-row" key={p.championId}>
                  {h && <WeaponArt id={h.weaponId} />}
                  <b>{h?.name ?? p.championId}</b>
                  <i>
                    <em style={{ width: (p.wins / p.games) * 100 + '%' }} />
                  </i>
                  <small>
                    {p.wins}/{p.games}
                  </small>
                </div>
              );
            })}
          </div>
        </section>
        <section className="lab-review">
          <div className="review-card">
            <div className="review-figure">
              <Portrait family={family} expression={mood} />
            </div>
            <div className="review-text">
              <div className="kicker">AFTER ACTION / GEN {String(g).padStart(2, '0')}</div>
              <h2>
                {name} <em>{!client ? chapters[g] : '席位复盘'}</em>
              </h2>
              {snap?.activeModuleCount !== undefined && (
                <p className="module-health">{snap.activeModuleCount} 个活跃模块 · {
                  snap.specialistChampions?.length
                    ? '专精英雄：' + snap.specialistChampions.map(slug => catalog.find(h => h.slug === slug)?.name ?? slug).join('、')
                    : '暂无英雄专精模块'}
                </p>
              )}
              <blockquote>
                {(client ? snap?.summary : snap?.summary.replace(/^[^：]*：/, '')) ?? (readError || '等待训练营快照')}
              </blockquote>
              <div className="mood-strip">
                {EXPRESSIONS.map((e) => (
                  <button
                    key={e}
                    className={mood === e ? 'active' : ''}
                    onClick={() => setMood(e)}
                    aria-label={name + ' ' + moods[e]}
                    title={moods[e]}
                  >
                    <Portrait family={family} expression={e} />
                  </button>
                ))}
              </div>
            </div>
          </div>
          {snap ? (
            <CodeReader key={seat + '-' + g} snapshot={snap} diff initial={file} />
          ) : (
            <div className="reader empty">{readError || '尚无版本快照'}</div>
          )}
        </section>
      </div>
    </main>
  );
}
