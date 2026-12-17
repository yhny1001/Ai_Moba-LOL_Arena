import type {CSSProperties, ReactNode} from 'react';
import {AbsoluteFill, useCurrentFrame} from 'remotion';
import {Art, clock, ease, linear, RoleMark} from './graphics';
import {roster, teams, type Side} from './roster';
import './pregame.css';

type Metric = {label: string; blue: number; red: number; digits?: number; percent?: boolean};
type TeamMetric = Metric & {en: string};
type DuelMetric = Metric & {
  kd?: Record<Side, [number, number]>;
  note?: 'difference' | 'ratio' | '十人第一' | '全图最高';
};

// Each model-vs-model scrim contributes one result after restoring team identity across side swaps.
const wins = {blue: 109, red: 251};
const games = wins.blue + wins.red;
const winRate = (side: Side) => Math.round(1000 * wins[side] / games) / 10;
const meanGameSeconds = 30 * 60 + 20;

const teamMetrics: TeamMetric[] = [
  {label: '场均团队击杀', en: 'AVG TEAM KILLS', blue: 22.4, red: 31.1, digits: 1},
  {label: '团队分均伤害', en: 'TEAM DPM', blue: 2430, red: 3022},
  {label: '团队分均经济', en: 'TEAM GPM', blue: 1569, red: 1707},
  {label: '场均视野得分', en: 'TEAM VISION SCORE', blue: 132.1, red: 119.1, digits: 1},
  {label: 'AI 团队通讯响应率', en: 'COMMS ACK RATE', blue: 65.7, red: 59.9, digits: 1, percent: true},
];

const duelMetrics: DuelMetric[] = [
  // The ratios use the reported aggregate K/D, which has more precision than the rounded averages.
  {label: '场均击杀 / 阵亡', blue: .79, red: 1.17, kd: {blue: [4.0, 5.1], red: [4.4, 3.8]}},
  {label: '分均经济', blue: 402, red: 372, note: '十人第一'},
  {label: '分均伤害', blue: 447, red: 319, note: 'difference'},
  {label: '场均控野数', blue: 56.8, red: 45.5, digits: 1, note: 'difference'},
  {label: '场均视野得分', blue: 23.3, red: 10.2, digits: 1, note: 'ratio'},
  {label: '大招 R 命中率', blue: 47.9, red: 75.3, digits: 1, percent: true, note: 'difference'},
  {label: 'AI 团队协同响应率', blue: 92.6, red: 77.4, digits: 1, percent: true, note: '全图最高'},
];

const formats = [0, 1, 2].map(digits => new Intl.NumberFormat('en-US', {
  minimumFractionDigits: digits, maximumFractionDigits: digits,
}));
const counted = (value: number, progress: number, digits = 0) => formats[digits].format(value * progress);
const reading = (row: Metric, side: Side, progress: number) =>
  counted(row[side], progress, row.digits) + (row.percent ? '%' : '');
const leads = (row: Metric, side: Side) => (side === 'blue' ? row.blue > row.red : row.red > row.blue);

function settle(frame: number, start: number, duration = 38, distance = 14): CSSProperties {
  const p = ease(frame, start, start + duration);
  return {opacity: p, transform: 'translateY(' + (1 - p) * distance + 'px)'};
}

function StatsPage({title, strap, children}: {title: string; strap: [string, string, string]; children: ReactNode}) {
  const frame = useCurrentFrame();
  return <AbsoluteFill className="g2-pregame">
    <div className="g2-pg-wings" style={{opacity: .94 + .06 * Math.sin(frame / 115)}}/>
    <div className="g2-pg-header"><h1 style={settle(frame, 0, 26, 6)}>{title}</h1></div>
    <div className="g2-pg-strap">
      <i aria-hidden="true" style={{transform: 'translateX(' + (-440 + 2400 * linear(frame, 18, 248)) + 'px) skewX(-24deg)'}}/>
      <span>{strap[0]}</span><b>|</b><strong>{strap[1]}</strong><b>|</b><span>{strap[2]}</span>
    </div>
    {children}
  </AbsoluteFill>;
}

function ComparisonBar({side, row, width, progress}: {side: Side; row: Metric; width: number; progress: number}) {
  return <div className={'g2-pg-track ' + side}>
    <div className={leads(row, side) ? 'leader' : ''} style={{width: width + '%', transform: 'scaleX(' + progress + ')'}}/>
  </div>;
}

function WinRateTeam({side, progress}: {side: Side; progress: number}) {
  const team = teams[side];
  return <div className={'g2-pg-wr-team ' + side}>
    <Art file={team.emblem} alt={team.code}/>
    <div className="g2-pg-team-id"><strong>{team.code}</strong><span>{team.league}</span></div>
    <div className="g2-pg-team-rate"><strong>{counted(winRate(side), progress, 1)}%</strong>
      <span>{counted(wins[side], progress)} 胜 · {counted(games - wins[side], progress)} 负</span></div>
  </div>;
}

function WinRates() {
  const frame = useCurrentFrame();
  const p = ease(frame, 10, 91);
  return <div className="g2-pg-wr-card" style={settle(frame, 1)}>
    <div className="g2-pg-wr-top">
      <WinRateTeam side="blue" progress={p}/>
      <div className="g2-pg-wr-center"><span>SCRIM WIN RATE</span><strong>训练赛总胜率</strong>
        <small>场均对局时长 {clock(Math.round(meanGameSeconds * p))}</small></div>
      <WinRateTeam side="red" progress={p}/>
    </div>
    <div className="g2-pg-win-gauge" style={{gridTemplateColumns: winRate('blue') + 'fr ' + winRate('red') + 'fr',
      transform: 'scaleX(' + ease(frame, 16, 98) + ')'}}><i/><i/></div>
  </div>;
}

function TeamStatRow({row, index}: {row: TeamMetric; index: number}) {
  const frame = useCurrentFrame();
  const start = 15 + index * 6;
  const p = ease(frame, start + 4, start + 73);
  const width = (side: Side) => 145 * row[side] / (row.blue + row.red);
  return <div className="g2-pg-team-row" style={settle(frame, start, 32, 8)}>
    <strong className={'g2-pg-val blue' + (leads(row, 'blue') ? ' leader' : '')}>{reading(row, 'blue', p)}</strong>
    <ComparisonBar side="blue" row={row} width={width('blue')} progress={p}/>
    <div className="g2-pg-team-label"><b>{row.label}</b><span>{row.en}</span></div>
    <ComparisonBar side="red" row={row} width={width('red')} progress={p}/>
    <strong className={'g2-pg-val red' + (leads(row, 'red') ? ' leader' : '')}>{reading(row, 'red', p)}</strong>
  </div>;
}

export function ScrimTeamComparison() {
  const frame = useCurrentFrame();
  return <StatsPage title="PRE-MATCH SCRIM COMPARISON" strap={['赛前训练赛全量战队对比', '样本量：360 场十模型真实对抗（90 代算法迭代）', 'CNL VS AML']}>
    <div className="g2-pg-team-main">
      <WinRates/>
      <div className="g2-pg-team-table" style={settle(frame, 6)}>{teamMetrics.map((row, index) =>
        <TeamStatRow key={row.en} row={row} index={index}/>)}</div>
      <div className="g2-pg-team-note" style={settle(frame, 38, 42, 7)}>
        <span><b>赛前看点：</b>AML 凭借高强度正面输出在训练赛中掌握近七成胜率统治力；CNL 则在视野布置与 AI 团队通讯协同上占据优势。</span>
        <small>已剔除 Baseline 陪练局 · 仅统计十家大模型全员对抗</small>
      </div>
    </div>
  </StatsPage>;
}

function JunglerCard({side}: {side: Side}) {
  const frame = useCurrentFrame();
  const player = roster[side][1];
  const push = linear(frame, 0, 564);
  return <div className={'g2-pg-player-card ' + side} style={settle(frame, side === 'blue' ? 2 : 6, 45)}>
    <div className="g2-pg-studio">
      <Art className="g2-pg-portrait" alt={player.name} file={player.portrait}
        style={{transform: 'scale(' + (1 + push * .024) + ')'}}/>
      <div className="g2-pg-role"><RoleMark role={player.role} size={26}/><span>{player.role}</span></div>
      <Art className="g2-pg-crest" file={teams[side].emblem} alt={teams[side].code}/>
    </div>
    <div className="g2-pg-pedestal"><div><span>{teams[side].code}</span><strong>{player.name.toUpperCase()}</strong></div>
      <b>本局选用：{player.hero}</b><small>{player.tag} · {side === 'blue' ? '逆风野核刷钱王' : '高命中先手节奏手'}</small>
    </div>
  </div>;
}

function duelNote(row: DuelMetric, side: Side, p: number) {
  if (row.kd) return 'K/D ' + counted(row[side], p, 2);
  if (!leads(row, side)) return null;
  if (row.note === 'difference') return '+' + counted(Math.abs(row.blue - row.red), p, row.digits) + (row.percent ? '%' : '');
  if (row.note === 'ratio') return counted(Math.max(row.blue, row.red) / Math.min(row.blue, row.red), p, 1) + '×';
  return row.note;
}

function DuelValue({row, side, progress}: {row: DuelMetric; side: Side; progress: number}) {
  const value = row.kd ? row.kd[side].map(val => counted(val, progress, 1)).join(' / ') : reading(row, side, progress);
  const badge = duelNote(row, side, progress);
  return <div className={'g2-pg-duel-value ' + side}>
    <strong className={'g2-pg-val ' + side + (leads(row, side) ? ' leader' : '')}>{value}</strong>
    {badge && <small style={{opacity: linear(progress, .15, .8)}}>{badge}</small>}
  </div>;
}

function DuelRow({row, index}: {row: DuelMetric; index: number}) {
  const frame = useCurrentFrame();
  const start = 12 + index * 5;
  const p = ease(frame, start + 5, start + 70);
  const max = Math.max(row.blue, row.red);
  return <div className="g2-pg-duel-row" style={settle(frame, start, 30, 7)}>
    <div className="g2-pg-duel-values"><DuelValue row={row} side="blue" progress={p}/>
      <b>{row.label}</b><DuelValue row={row} side="red" progress={p}/></div>
    <div className="g2-pg-duel-bars">{(['blue', 'red'] as const).map(side =>
      <ComparisonBar key={side} side={side} row={row} width={88 * row[side] / max} progress={p}/>)}</div>
  </div>;
}

export function JungleKeyMatchup() {
  const frame = useCurrentFrame();
  return <StatsPage title="KEY MATCHUP · JUNGLE DUEL" strap={['本场焦点对位 · 野区核心博弈', '赛前 360 场十模型训练赛场均数据', 'CNL QWEN VS AML GROK']}>
    <div className="g2-pg-duel-stage"><JunglerCard side="blue"/>
      <div className="g2-pg-duel-panel" style={settle(frame, 4, 37, 10)}>
        <div className="g2-pg-duel-head"><span>360 SCRIM MATCHES · HEAD-TO-HEAD</span><h2>野区七维核心数据对比</h2></div>
        <div className="g2-pg-duel-rows">{duelMetrics.map((row, index) => <DuelRow key={row.label} row={row} index={index}/>)}</div>
        <div className="g2-pg-duel-note" style={{opacity: ease(frame, 45, 90)}}>
          <b>绝境野核 vs 顺风开团：</b>全队 30.3% 胜率下 Qwen 仍刷出十人第一经济，Grok 则手握 75.3% 超准大招先手。
        </div>
      </div><JunglerCard side="red"/>
    </div>
  </StatsPage>;
}
