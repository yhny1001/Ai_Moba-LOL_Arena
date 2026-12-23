import type { ChampionProfile } from '../data/champion-profile.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ITEM_CATALOG, SIDES, sideOf } from '@arena/protocol';
import type { SeatId } from '@arena/protocol';
import { clock, familyName } from '../data/catalog.js';
import type { ReplayIndex } from '../services/replayIndex.js';
import { Icon, itemArt, Portrait } from './art.js';
import { matchReport, monsterNames, serializeMatchReportJson } from './matchReport.js';
import { computeSeriesSquadScore, winningSquadOfGame } from '../data/teams.js';
import type { GameResult, teamsFor } from '../data/teams.js';

type Squads = ReturnType<typeof teamsFor>;
export type FinaleStage = 'victory' | 'report' | 'minimized';

export function GameWinnerTag({ game, squads }: { game: GameResult; squads: Squads }) {
  const team = squads[winningSquadOfGame(game)];
  return <em className={'win-tag ' + game.winner}
    title={'第 ' + game.gameNumber + ' 局胜方 · ' + team.name + '（' + (game.winner === 'blue' ? '蓝方' : '红方') + '）'}>
    {team.tag}
  </em>;
}

export function SeriesScore({ games, squads, isBo1 = false }: { games: readonly GameResult[]; squads: Squads; isBo1?: boolean }) {
  const score = computeSeriesSquadScore(games);
  return <span className="series-score" title={isBo1 ? 'BO1 比分' : 'BO5 总比分'}>
    {squads.blue.tag} <b>{score.blue}:{score.red}</b> {squads.red.tag}
  </span>;
}

export function PostGameReport({
  index,
  teams,
  champions,
  mvpVersion,
  stage,
  setStage,
}: {
  index: ReplayIndex;
  mvpVersion?: 1 | 2;
  teams: Squads;
  champions: Record<SeatId, ChampionProfile>;
  stage: FinaleStage;
  setStage: (stage: FinaleStage) => void;
}) {
  const [exported, setExported] = useState(false);
  const feedbackTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(feedbackTimer.current), []);
  const report = useMemo(() => matchReport(index, mvpVersion), [index, mvpVersion]);
  const { score, mvp } = report,
    { winner, draft, roster, durationTicks } = index.replay.header;
  function exportReport() {
    const blob = new Blob([serializeMatchReportJson(report, index.replay)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = index.replay.header.matchId + '-report.json';
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setExported(true);
    window.clearTimeout(feedbackTimer.current);
    feedbackTimer.current = window.setTimeout(() => setExported(false), 1800);
  }
  if (stage === 'victory')
    return (
      <section className="victory-ceremony" aria-labelledby="victory-title">
        <img className="victory-crest" src="/assets/ui/victory_crest.png" alt="" draggable={false} />
        <h2 id="victory-title" lang="en">VICTORY</h2>
        <p className="victory-squad">
          <Icon name={teams[winner].crest} size={40} />{teams[winner].name} · 胜利
        </p>
        <p className="victory-summary">
          <b>{score.kills.blue} : {score.kills.red}</b> · <time>{clock(durationTicks)}</time> ·{' '}
          <span>本局 MVP {familyName(roster[mvp.id].family)} ({mvp.kda.join('/')})</span>
        </p>
        <div className="victory-actions">
          <button className="victory-primary" onClick={() => setStage('report')}>查看赛后战报</button>
          <button onClick={() => setStage('minimized')}>继续观看战场</button>
        </div>
      </section>
    );
  if (stage === 'minimized')
    return (
      <button className="report-reopen metal" onClick={() => setStage('report')}>
        展开赛后战报
      </button>
    );
  return (
    <section className="report-sheet" aria-label="赛后战报">
      <header className="report-heading">
        <img className="report-victory-crest" src="/assets/ui/victory_crest.png" alt="" aria-hidden="true" draggable={false} />
        <div>
          <small>GAME {String(draft.gameNumber).padStart(2, '0')} / FINAL</small>
          <h2>赛后战报</h2>
        </div>
        <div className="report-verdict">
          <Icon name={teams[winner].crest} size={32} />
          <strong>{teams[winner].name}获胜</strong>
          <time>{clock(durationTicks)}</time>
        </div>
        <div className="report-actions">
          <button className="report-export" onClick={exportReport}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
              <path d="M8 2v8m-3-3 3 3 3-3M2.5 10.5v3h11v-3" />
            </svg>
            <strong aria-live="polite">{exported ? '已导出' : '导出战报 JSON'}</strong>
          </button>
          <button onClick={() => setStage('minimized')}>
            收起看战场 <span aria-hidden="true">↗</span>
          </button>
        </div>
      </header>
      <div className="report-feature">
        <Portrait family={roster[mvp.id].family} expression="smug" />
        <div className="report-player">
          <small>本局 MVP · {(mvp.mvpScore * 100).toFixed(2)} 分</small>
          <h3>{familyName(roster[mvp.id].family)}</h3>
          <p>
            {teams[winner].tag} / {champions[mvp.id].name}
          </p>
        </div>
        <dl>
          {[
            ['K / D / A', mvp.kda.join(' / ')],
            ['参团率', Math.round(mvp.participation * 100) + '%'],
            ['英雄伤害', mvp.damage.toLocaleString()],
            ['总经济', mvp.gold.toLocaleString()],
            ['目标参与', mvp.objectives],
          ].map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="report-squads">
        {SIDES.map((side) => (
          <section key={side} className={'report-squad ' + side}>
            <header>
              <Icon name={teams[side].crest} size={30} />
              <div>
                <small>
                  {side === 'blue' ? '蓝方' : '红方'} / {teams[side].tag}
                </small>
                <h3>{teams[side].name}</h3>
              </div>
              <div className="report-team-score">
                <span>
                  {score.gold[side].toLocaleString()} 金 · {score.towers[side]} 塔
                </span>
                <strong>
                  {score.kills[side]} <small>击杀</small>
                </strong>
              </div>
            </header>
            <div className="report-columns">
              <span>席位 / 终局出装</span>
              <span>K / D / A</span>
              <span>补刀 / 野怪 / 视野</span>
              <span>英雄伤害</span>
            </div>
            {report.rows
              .filter((r) => sideOf(r.id) === side)
              .map((r) => (
                <div className="report-row" key={r.id}>
                  <div className="report-seat" title={champions[r.id].name}>
                    <Portrait family={roster[r.id].family} />
                    <div>
                      <b>
                        {familyName(roster[r.id].family)} <small>{r.id}</small>
                      </b>
                      <div className="report-items">
                        {Array.from({ length: 6 }, (_, i) => {
                          const slot = r.stats?.inventory[i];
                          return (
                            <span key={i} title={slot ? ITEM_CATALOG[slot.itemId].name : '空装备槽'}>
                              {slot && <Icon name={itemArt(slot.itemId)} size={16} />}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  <b>{r.kda.join(' / ')}</b>
                  <span>
                    {r.stats?.cs ?? '—'} / {r.stats?.jungleCs ?? '—'} / {r.stats?.visionScore ?? '—'}
                  </span>
                  <div className="report-damage">
                    <b>{r.damage.toLocaleString()}</b>
                    <i>
                      <em style={{ width: (100 * r.damage) / report.maxDamage + '%' }} />
                    </i>
                  </div>
                </div>
              ))}
            <footer>
              <b>史诗目标</b>
              {(Object.keys(monsterNames) as (keyof typeof monsterNames)[]).map((kind) => (
                <span key={kind}>
                  {{ elemental_dragon: '小龙', baron: '男爵', elder_dragon: '远古龙', herald: '先锋', voidgrubs: '巢虫' }[kind]}{' '}
                  <strong>
                    {report.epics[side][kind]}
                  </strong>
                </span>
              ))}
            </footer>
          </section>
        ))}
      </div>
      {report.version === 1 ? (
        <p className="report-mvp">本局沿用原评分规则，按胜方五人的 KDA、英雄伤害、经济、参团率及目标参与评选。</p>
      ) : <details className="report-mvp">
        <summary>查看胜方五人评分明细 · 含首杀、首塔、破水晶和拆主堡</summary>
        <table>
          <thead><tr>
            {['英雄', '塔 / 水晶 / 主堡', '伤害 / 25', '参团 / 20', '生存 / 10', '经济 / 10', '视野 / 5', '目标 / 20', '关键事件 / 10', '总分'].map(label =>
              <th key={label} scope="col">{label}</th>)}
          </tr></thead>
          <tbody>{report.ranking.map(({ id, structures, mvpPoints, mvpScore }) => (
            <tr key={id}>
              <th scope="row">{champions[id].name}</th>
              <td>{structures.turret} / {structures.inhibitor} / {structures.nexus}</td>
              {Object.entries(mvpPoints).map(([key, value]) => <td key={key}>{value.toFixed(2)}</td>)}
              <td><b>{(mvpScore * 100).toFixed(2)}</b></td>
            </tr>
          ))}</tbody>
        </table>
        <p>首杀参与 2 分，首塔参与 1 分，终结赏金每 200 金 1 分（上限 2），抢夺史诗目标上限 2 分，推平主堡前 45 秒每次参与击杀 1 分（上限 3）。</p>
        <p>防御塔、水晶和主堡每次拆毁各计 1 个目标。参与者每人计一次，水晶重生后重新计算。巢虫每只计 ⅓，大龙和远古龙各计 2。</p>
        <p>击杀和助攻同计参团。生存分随参团次数增加、死亡次数减少而提高。目标分按队内最高值折算，单个普通目标最多 4 分。</p>
      </details>}
      <p className="report-note">
        {report.estimated && ' 旧版回放的英雄伤害为观测估算。'}
        {report.rows.some((r) => r.stats?.jungleCs === undefined || r.stats?.visionScore === undefined) &&
          ' — 表示回放未记录。'}
      </p>
    </section>
  );
}
