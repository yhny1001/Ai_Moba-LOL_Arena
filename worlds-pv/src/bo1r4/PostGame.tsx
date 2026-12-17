import {useMemo} from 'react';
import {AbsoluteFill, useCurrentFrame} from 'remotion';
import {S16Backdrop} from '../components/S16Backdrop';
import {Art, clock, ease, kilo, linear, number, RoleMark} from '../game2/graphics';
import {traceFrame} from '../game2/GoldChart';
import type {Seat, Side} from '../game2/roster';
import {bo1Roster, bo1Teams, type Bo1Player} from './roster';
import type {Bo1Match, Bo1ReplayDetails, Bo1Report} from './results';
import '../game2/postgame.css';

const sides = ['blue', 'red'] as const;

function ScoreHead({report}: {report: Bo1Report}) {
  const frame = useCurrentFrame();
  return (
    <div className="g2-scorehead">
      {sides.map((side) => (
        <div className={'g2-score-side ' + side} key={side}>
          <Art file={bo1Teams[side].emblem} />
          <strong>{bo1Teams[side].code}</strong>
          <span>{side === report.winnerSide ? 'WIN' : 'LOSS'}</span>
          <b>{number(report[side].kills * ease(frame, 4, 64))}</b>
        </div>
      ))}
      <div className="g2-gametime">
        <b>{report.durationStr}</b>
        <span>GAMETIME</span>
      </div>
    </div>
  );
}

const teamFields = [
  ['K / D / A', 'kda'],
  ['GOLD', 'gold'],
  ['DAMAGE', 'dmg'],
  ['CS', 'cs'],
  ['TURRETS', 'turrets'],
  ['DRAKES', 'dragons'],
  ['BARONS', 'baron'],
  ['HERALDS', 'herald'],
  ['INHIBITORS', 'inhibs'],
  ['PLATES', 'plates'],
  ['VISION', 'vision'],
] as const;

function TeamTotals({report}: {report: Bo1Report}) {
  const frame = useCurrentFrame();
  const progress = ease(frame, 9, 78);
  return (
    <div className="g2-team-totals">
      <div className="g2-total-side">
        <small>TEAM</small>
        <b>AML</b>
        <b>CNL</b>
      </div>
      {teamFields.map(([label, field]) => (
        <div key={field}>
          <small>{label}</small>
          {sides.map((side) => {
            let value: string;
            if (field === 'kda') {
              value = (['k', 'd', 'a'] as const)
                .map((k) =>
                  number(bo1Roster[side].reduce((sum, p) => sum + report.seats[p.seat][k], 0) * progress),
                )
                .join(' / ');
            } else {
              const n = report[side][field] * progress;
              value = field === 'dmg' ? kilo(n) : number(n);
            }
            return <b key={side}>{value}</b>;
          })}
        </div>
      ))}
    </div>
  );
}

export function Bo1Equipment({
  replay,
  seat,
  large = false,
}: {
  replay: Bo1ReplayDetails;
  seat: Seat;
  large?: boolean;
}) {
  const frame = useCurrentFrame();
  return (
    <div className={'g2-equipment' + (large ? ' large' : '')}>
      {replay.inventory[seat].map((id, i) => {
        const item = id ? replay.items[id] : null;
        const a = large ? ease(frame, 28 + i * 3, 48 + i * 3) : 1;
        return (
          <div key={i} className="g2-item" style={{opacity: a, transform: 'translateY(' + (1 - a) * 9 + 'px)'}}>
            <div className={'g2-item-icon' + (item ? '' : ' empty')}>
              {item && <Art file={'icons/' + item.icon + '.png'} alt={item.name} />}
            </div>
            {large && <span>{item?.name}</span>}
          </div>
        );
      })}
    </div>
  );
}

function ScoreRow({player, index, side, report, replay}: Bo1Match & {player: Bo1Player; index: number; side: Side}) {
  const frame = useCurrentFrame();
  const start = 6 + index * 4;
  const a = ease(frame, start, start + 27);
  const score = report.seats[player.seat];
  return (
    <div className={'g2-score-row ' + side} style={{opacity: a, transform: 'translateX(' + (1 - a) * -32 + 'px)'}}>
      <div className="g2-score-player">
        <RoleMark role={player.role} size={24} />
        <div className="g2-score-face">
          <Art file={player.portrait} />
        </div>
        <div>
          <b>{player.name}</b>
          <small>
            {bo1Teams[side].code} · {player.hero.split(' · ')[0]}
          </small>
        </div>
      </div>
      <b>
        {score.k} / {score.d} / {score.a}
      </b>
      <b>{score.cs}</b>
      <b>{number(score.earned * ease(frame, start, start + 59))}</b>
      <Bo1Equipment replay={replay} seat={player.seat} />
    </div>
  );
}

function Scoreboard(match: Bo1Match) {
  return (
    <div className="g2-scoreboard">
      <div className="g2-score-columns">
        <strong>PLAYER SCOREBOARD</strong>
        <span>K / D / A</span>
        <span>CS</span>
        <span>GOLD</span>
        <span>FINAL INVENTORY</span>
      </div>
      {sides.map((side, n) =>
        bo1Roster[side].map((player, i) => (
          <ScoreRow {...match} side={side} player={player} index={5 * n + i} key={player.seat} />
        )),
      )}
    </div>
  );
}

function Damage({report}: {report: Bo1Report}) {
  const frame = useCurrentFrame();
  const damages = Object.values(report.seats).map((s) => s.dmg);
  const max = Math.max(...damages),
    min = Math.min(...damages);
  return (
    <div className="g2-damage">
      <div className="g2-chart-heading">
        <strong>DAMAGE DEALT TO CHAMPIONS</strong>
        <span>英雄伤害 / 本队占比</span>
      </div>
      {bo1Roster.blue.map((lane, i) => (
        <div className="g2-damage-lane" key={lane.role}>
          {sides.map((side) => {
            const player = bo1Roster[side][i]!,
              damage = report.seats[player.seat].dmg;
            const a = ease(frame, 15 + i * 6, 96 + i * 6);
            return (
              <div key={side} className={'g2-damage-side ' + side}>
                <div className="g2-damage-meta">
                  <b>{kilo(damage * a)}</b>
                  <strong>{player.name}</strong>
                  {(damage === max || damage === min) && (
                    <small style={{opacity: ease(frame, 94, 118)}}>{damage === max ? '全场最高' : '全场最低'}</small>
                  )}
                  <span>{((damage / report[side].dmg) * 100).toFixed(1)}%</span>
                </div>
                <div className="g2-bar-track">
                  <div style={{width: (damage / max) * 100 + '%', transform: 'scaleX(' + a + ')'}} />
                </div>
              </div>
            );
          })}
          <div className="g2-duel-role">
            <RoleMark role={lane.role} size={23} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Bo1GoldChart({report, replay}: Bo1Match) {
  const frame = useCurrentFrame();
  const points = report.economyTimeline;
  const duration = points[points.length - 1]!.min;
  const left = 61,
    right = 743,
    top = 13,
    bottom = 152;
  const traceStart = 34,
    traceEnd = 314;
  const x = (minute: number) => left + (minute / duration) * (right - left);
  const high = Math.max(3000, Math.ceil(report.ecoMax / 1000) * 1000);
  const low = Math.floor(report.ecoMin / 1000) * 1000;
  const y = (diff: number) => top + ((high - diff) / (high - low)) * (bottom - top);
  const zero = y(0);
  const trace = useMemo(() => {
    let length = 0;
    return points.map((p, i) => {
      const prev = points[Math.max(0, i - 1)]!;
      length += Math.hypot(x(p.min) - x(prev.min), y(p.diff) - y(prev.diff));
      return {x: x(p.min), y: y(p.diff), length, min: p.min};
    });
  }, [points, duration, high, low]);
  const path = trace.map((p, i) => (i ? 'L' : 'M') + p.x.toFixed(2) + ' ' + p.y.toFixed(2)).join(' ');
  const at = (minute: number) => {
    const index = trace.findIndex((p) => p.min >= minute);
    if (index <= 0) return index === 0 ? trace[0]! : trace[trace.length - 1]!;
    const a = trace[index - 1]!,
      b = trace[index]!,
      t = (minute - a.min) / (b.min - a.min);
    return {x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), length: a.length + t * (b.length - a.length)};
  };
  const show = linear(frame, traceStart, traceEnd);
  const head = at(duration * show);
  const total = trace[trace.length - 1]!.length;
  const lowest = points.reduce((a, b) => (a.diff < b.diff ? a : b));
  const soulMin = replay.soulTicks[3]! / replay.tickRateHz / 60;
  const clutchMin = replay.clutchTicks[replay.clutchTicks.length - 2]! / replay.tickRateHz / 60;
  const markers = [
    {minute: lowest.min, text: '−' + number(-lowest.diff), color: '#f1bea8', labelY: 98, dx: 6},
    {minute: soulMin, text: '山脉龙魂', color: '#f5d08a', labelY: 34, dx: -6},
    {minute: clutchMin, text: '高地双杀翻盘', color: '#8fe1ff', labelY: 16, dx: -6},
  ];
  return (
    <div className="g2-gold-panel">
      <div className="g2-chart-heading">
        <strong>GOLD DIFFERENCE OVER TIME</strong>
        <span>
          胜方 CNL 经济逆转曲线 <b>+{number(report.ecoFinal * show)}</b>
        </span>
      </div>
      <svg width="100%" height="186" viewBox="0 0 758 186" aria-label="CNL 减 AML 的经济差">
        <defs>
          <linearGradient id="bo1-gold-fill" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={top} y2={bottom}>
            <stop stopColor="#4794ff" stopOpacity=".8" />
            <stop offset={(zero - top) / (bottom - top)} stopColor="#5fa9ff" stopOpacity=".12" />
            <stop offset={(zero - top) / (bottom - top)} stopColor="#e4a58f" stopOpacity=".17" />
            <stop offset="1" stopColor="#d78173" stopOpacity=".75" />
          </linearGradient>
          <linearGradient id="bo1-gold-line" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={zero - 1} y2={zero + 1}>
            <stop stopColor="#86dbff" />
            <stop offset="1" stopColor="#f1b29d" />
          </linearGradient>
          <clipPath id="bo1-gold-reveal">
            <rect x={left} y="0" width={Math.max(0, head.x - left)} height="160" />
          </clipPath>
        </defs>
        {[high, 0, low].map((tick) => (
          <g key={tick}>
            <path
              d={'M' + left + ' ' + y(tick) + 'H' + right}
              stroke={tick === 0 ? '#657fa8' : '#2c426a'}
              strokeDasharray={tick === 0 ? undefined : '3 5'}
            />
            <text x={left - 10} y={y(tick) + 5} textAnchor="end" fill="#abbcd7" fontSize="16">
              {tick === 0 ? '0' : (tick > 0 ? '+' : '−') + Math.abs(tick / 1000) + 'K'}
            </text>
          </g>
        ))}
        {[0, 12, 24, 36, duration].map((min) => (
          <g key={min}>
            <path d={'M' + x(min) + ' ' + top + 'V' + bottom} stroke="#2c426a" strokeDasharray="3 5" />
            <text
              x={x(min)}
              y="178"
              textAnchor={min === 0 ? 'start' : min === duration ? 'end' : 'middle'}
              fontSize="17"
              fill="#d1dff4"
            >
              {clock(min * 60)}
            </text>
          </g>
        ))}
        <path d={path + 'V' + zero + 'H' + left + 'Z'} fill="url(#bo1-gold-fill)" clipPath="url(#bo1-gold-reveal)" />
        <path
          d={path}
          fill="none"
          stroke="url(#bo1-gold-line)"
          strokeWidth="2.8"
          strokeLinejoin="round"
          pathLength={1}
          strokeDasharray="1 1"
          strokeDashoffset={1 - head.length / total}
        />
        {markers.map((m, i) => {
          const p = at(m.minute);
          const start = traceFrame(m.minute * 60, duration * 60);
          const a = ease(frame, start, start + 13);
          const anchor = i >= 1 ? 'end' : 'start';
          return (
            <g key={m.text} opacity={a}>
              <path d={'M' + p.x + ' ' + (m.labelY + 4) + 'V' + p.y} stroke={m.color} strokeDasharray="2 4" opacity=".62" />
              <circle cx={p.x} cy={p.y} r={4} fill="#132344" stroke={m.color} strokeWidth="2" />
              <text x={p.x + m.dx} y={m.labelY} fill={m.color} fontSize="14" textAnchor={anchor}>
                {i ? clock(m.minute * 60) + ' · ' : ''}
                {m.text}
              </text>
            </g>
          );
        })}
        {show > 0 && <circle cx={head.x} cy={head.y} r="3.5" fill="#eff9ff" />}
      </svg>
    </div>
  );
}

function DraftAndSoul({report, replay}: Bo1Match) {
  const frame = useCurrentFrame();
  const points = report.economyTimeline;
  const seconds = points[points.length - 1]!.min * 60;
  return (
    <div className="g2-results-foot">
      {sides.map((side) => (
        <div key={side} className={'g2-ban-group ' + side}>
          <div className="g2-foot-label">
            <strong>{bo1Teams[side].code}</strong>
            <span>BANS</span>
          </div>
          {report[side].bans.map((id, index) => (
            <div key={id} className="g2-ban" style={{opacity: ease(frame, 26 + index * 4, 60 + index * 4)}}>
              <div>
                <Art file={'icons/ban_' + id + '.png'} alt={replay.banNames[id]} />
                <i />
              </div>
              <span>{replay.banNames[id]}</span>
            </div>
          ))}
        </div>
      ))}
      <div className="g2-ocean">
        <div className="g2-foot-label">
          <strong>MOUNTAIN SOUL</strong>
          <span>CNL · 山脉龙魂</span>
        </div>
        {replay.soulTicks.map((tick) => {
          const t = tick / replay.tickRateHz;
          const start = traceFrame(t, seconds);
          const light = ease(frame, start - 3, start + 11);
          return (
            <div className="g2-drake" key={tick} style={{opacity: 0.21 + light * 0.79}}>
              <Art
                file="icons/dragon_mountain.png"
                style={{filter: 'saturate(' + light + ')', boxShadow: '0 0 ' + 12 * light + 'px #e2a8567a'}}
              />
              <span>{clock(t)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function Bo1R4PostGame(match: Bo1Match) {
  const frame = useCurrentFrame();
  const a = ease(frame, 0, 24);
  return (
    <AbsoluteFill className="g2-postgame" style={{opacity: a}}>
      <S16Backdrop breakdown />
      <div className="g2-report-shade" />
      <div className="g2-meta">
        <span>AI MOBA ESPORTS</span>
        <strong>WORLDS SHOWCASE · BO1 FEATURE MATCH</strong>
        <span>POST-GAME BREAKDOWN</span>
      </div>
      <ScoreHead report={match.report} />
      <TeamTotals report={match.report} />
      <Scoreboard {...match} />
      <Damage report={match.report} />
      <Bo1GoldChart {...match} />
      <DraftAndSoul {...match} />
    </AbsoluteFill>
  );
}
