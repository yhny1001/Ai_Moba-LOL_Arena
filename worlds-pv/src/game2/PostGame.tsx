import {AbsoluteFill, useCurrentFrame} from 'remotion';
import {S16Backdrop} from '../components/S16Backdrop';
import {Art, clock, ease, kilo, number, RoleMark} from './graphics';
import {GoldChart, traceFrame} from './GoldChart';
import {roster, teams, type Player, type Side, type Seat} from './roster';
import type {Match, ReplayDetails, Report} from './results';
import './postgame.css';

const sides = ['blue', 'red'] as const;
function ScoreHead({report}: {report: Report}) {
  const frame = useCurrentFrame();
  return <div className="g2-scorehead">
    {sides.map(side => <div className={'g2-score-side ' + side} key={side}>
      <Art file={teams[side].emblem}/><strong>{teams[side].code}</strong>
      <span>{side === 'blue' ? 'WIN' : 'LOSS'}</span>
      <b>{number(report[side].kills * ease(frame, 4, 64))}</b>
    </div>)}
    <div className="g2-gametime"><b>{report.durationStr}</b><span>GAMETIME</span></div>
  </div>;
}

const teamFields = [
  ['K / D / A', 'kda'], ['GOLD', 'gold'], ['DAMAGE', 'dmg'], ['CS', 'cs'], ['TURRETS', 'turrets'],
  ['DRAKES', 'dragons'], ['BARONS', 'baron'], ['HERALDS', 'herald'], ['INHIBITORS', 'inhibs'],
  ['PLATES', 'plates'], ['VISION', 'vision'],
] as const;

function TeamTotals({report}: {report: Report}) {
  const frame = useCurrentFrame();
  const progress = ease(frame, 9, 78);
  return <div className="g2-team-totals">
    <div className="g2-total-side"><small>TEAM</small><b>CNL</b><b>AML</b></div>
    {teamFields.map(([label, field]) => <div key={field}><small>{label}</small>
      {sides.map(side => {
        let value: string;
        if (field === 'kda') {
          value = (['k', 'd', 'a'] as const).map(k =>
            number(roster[side].reduce((sum, p) => sum + report.seats[p.seat][k], 0) * progress)).join(' / ');
        } else {
          const n = report[side][field] * progress;
          value = field === 'dmg' ? kilo(n) : number(n);
        }
        return <b key={side}>{value}</b>;
      })}</div>)}
  </div>;
}

export function Equipment({replay, seat, large = false}: {replay: ReplayDetails; seat: Seat; large?: boolean}) {
  const frame = useCurrentFrame();
  return <div className={'g2-equipment' + (large ? ' large' : '')}>{replay.inventory[seat].map((id, i) => {
    const item = id ? replay.items[id] : null;
    const a = large ? ease(frame, 28 + i * 3, 48 + i * 3) : 1;
    return <div key={i} className="g2-item" style={{opacity: a, transform: 'translateY(' + (1 - a) * 9 + 'px)'}}>
      <div className={'g2-item-icon' + (item ? '' : ' empty')}>{item && <Art file={'icons/' + item.icon + '.png'} alt={item.name}/>}</div>
      {large && <span>{item?.name}</span>}
    </div>;
  })}</div>;
}

function ScoreRow({player, index, side, report, replay}: Match & {player: Player; index: number; side: Side}) {
  const frame = useCurrentFrame();
  const start = 6 + index * 4;
  const a = ease(frame, start, start + 27);
  const score = report.seats[player.seat];
  return <div className={'g2-score-row ' + side} style={{opacity: a, transform: 'translateX(' + (1 - a) * -32 + 'px)'}}>
    <div className="g2-score-player"><RoleMark role={player.role} size={24}/>
      <div className="g2-score-face"><Art file={player.portrait}/></div>
      <div><b>{player.name}</b><small>{teams[side].code} · {player.hero.split(' · ')[0]}</small></div></div>
    <b>{score.k} / {score.d} / {score.a}</b><b>{score.cs}</b>
    <b>{number(score.earned * ease(frame, start, start + 59))}</b>
    <Equipment replay={replay} seat={player.seat}/>
  </div>;
}

function Scoreboard(match: Match) {
  return <div className="g2-scoreboard">
    <div className="g2-score-columns"><strong>PLAYER SCOREBOARD</strong><span>K / D / A</span><span>CS</span><span>GOLD</span><span>FINAL INVENTORY</span></div>
    {sides.map((side, n) => roster[side].map((player, i) =>
      <ScoreRow {...match} side={side} player={player} index={5 * n + i} key={player.seat}/>))}
  </div>;
}

function Damage({report}: {report: Report}) {
  const frame = useCurrentFrame();
  const damages = Object.values(report.seats).map(s => s.dmg);
  const max = Math.max(...damages), min = Math.min(...damages);
  return <div className="g2-damage">
    <div className="g2-chart-heading"><strong>DAMAGE DEALT TO CHAMPIONS</strong><span>英雄伤害 / 本队占比</span></div>
    {roster.blue.map((lane, i) => <div className="g2-damage-lane" key={lane.role}>
      {sides.map(side => {
        const player = roster[side][i], damage = report.seats[player.seat].dmg;
        const a = ease(frame, 15 + i * 6, 96 + i * 6);
        return <div key={side} className={'g2-damage-side ' + side}>
          <div className="g2-damage-meta"><b>{kilo(damage * a)}</b><strong>{player.name}</strong>
            {(damage === max || damage === min) && <small style={{opacity: ease(frame, 94, 118)}}>{damage === max ? '全场最高' : '全场最低'}</small>}
            <span>{(damage / report[side].dmg * 100).toFixed(1)}%</span></div>
          <div className="g2-bar-track"><div style={{width: damage / max * 100 + '%', transform: 'scaleX(' + a + ')'}}/></div>
        </div>;
      })}
      <div className="g2-duel-role"><RoleMark role={lane.role} size={23}/></div>
    </div>)}
  </div>;
}

function DraftAndSoul({report, replay}: Match) {
  const frame = useCurrentFrame();
  const points = report.economyTimeline;
  const seconds = points[points.length - 1].min * 60;
  return <div className="g2-results-foot">
    {sides.map(side => <div key={side} className={'g2-ban-group ' + side}><div className="g2-foot-label">
      <strong>{teams[side].code}</strong><span>BANS</span></div>
      {report[side].bans.map((id, index) => <div key={id} className="g2-ban" style={{opacity: ease(frame, 26 + index * 4, 60 + index * 4)}}>
        <div><Art file={'icons/ban_' + id + '.png'} alt={replay.banNames[id]}/><i/></div><span>{replay.banNames[id]}</span>
      </div>)}
    </div>)}
    <div className="g2-ocean"><div className="g2-foot-label"><strong>OCEAN SOUL</strong><span>CNL · 海洋龙魂</span></div>
      {replay.oceanTicks.map(tick => {
        const t = tick / replay.tickRateHz;
        const start = traceFrame(t, seconds);
        const light = ease(frame, start - 3, start + 11);
        return <div className="g2-drake" key={tick} style={{opacity: .21 + light * .79}}>
          <Art file="icons/dragon_ocean.png" style={{filter: 'saturate(' + light + ')', boxShadow: '0 0 ' + 12 * light + 'px #197de77a'}}/>
          <span>{clock(t)}</span>
        </div>;
      })}
    </div>
  </div>;
}

export function PostGame(match: Match) {
  const frame = useCurrentFrame();
  const a = ease(frame, 0, 24);
  return <AbsoluteFill className="g2-postgame" style={{opacity: a}}>
    <S16Backdrop breakdown/>
    <div className="g2-report-shade"/>
    <div className="g2-meta"><span>AI MOBA ESPORTS</span><strong>S2 GRAND FINALS · GAME 02</strong><span>POST-GAME BREAKDOWN</span></div>
    <ScoreHead report={match.report}/>
    <TeamTotals report={match.report}/>
    <Scoreboard {...match}/><Damage report={match.report}/><GoldChart {...match}/><DraftAndSoul {...match}/>
  </AbsoluteFill>;
}
