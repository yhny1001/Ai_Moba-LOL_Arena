import {useMemo} from 'react';
import {useCurrentFrame} from 'remotion';
import {clock, ease, linear, number} from './graphics';
import type {Match} from './results';

const left = 61, right = 743, top = 13, bottom = 152;
const traceStart = 34, traceEnd = 314;
export function traceFrame(seconds: number, totalSeconds: number) {
  return traceStart + seconds / totalSeconds * (traceEnd - traceStart);
}

export function GoldChart({report, replay}: Match) {
  const frame = useCurrentFrame();
  const points = report.economyTimeline;
  const duration = points[points.length - 1].min;
  const x = (minute: number) => left + minute / duration * (right - left);
  const high = Math.ceil(report.ecoMax / 1000) * 1000;
  const low = Math.floor(report.ecoMin / 1000) * 1000;
  const y = (diff: number) => top + (high - diff) / (high - low) * (bottom - top);
  const zero = y(0);
  const trace = useMemo(() => {
    let length = 0;
    return points.map((p, i) => {
      const prev = points[Math.max(0, i - 1)];
      length += Math.hypot(x(p.min) - x(prev.min), y(p.diff) - y(prev.diff));
      return {x: x(p.min), y: y(p.diff), length, min: p.min};
    });
  }, [points, duration, high, low]);
  const path = trace.map((p, i) => (i ? 'L' : 'M') + p.x.toFixed(2) + ' ' + p.y.toFixed(2)).join(' ');
  // Match the dash head to the time clip using the polyline's cumulative arc length.
  const at = (minute: number) => {
    const index = trace.findIndex(p => p.min >= minute);
    if (index <= 0) return index === 0 ? trace[0] : trace[trace.length - 1];
    const a = trace[index - 1], b = trace[index], t = (minute - a.min) / (b.min - a.min);
    return {x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), length: a.length + t * (b.length - a.length)};
  };
  const show = linear(frame, traceStart, traceEnd);
  const head = at(duration * show);
  const total = trace[trace.length - 1].length;
  const lowest = points.reduce((a, b) => a.diff < b.diff ? a : b);
  const markers = [
    {minute: lowest.min, text: '−' + number(-lowest.diff), color: '#f1bea8', labelY: 83, dx: 5},
    {minute: replay.quadTicks[3] / replay.tickRateHz / 60, text: '四连斩', color: '#dce9ff', labelY: 36, dx: 5},
    {minute: replay.oceanTicks[3] / replay.tickRateHz / 60, text: '海洋龙魂', color: '#8fe1ff', labelY: 17, dx: -8},
  ];
  return <div className="g2-gold-panel">
    <div className="g2-chart-heading"><strong>GOLD DIFFERENCE OVER TIME</strong>
      <span>CNL 经济差 <b>+{number(report.ecoFinal * show)}</b></span></div>
    <svg width="100%" height="186" viewBox="0 0 758 186" aria-label="CNL 减 AML 的经济差">
      <defs>
        <linearGradient id="g2-gold-fill" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={top} y2={bottom}>
          <stop stopColor="#4794ff" stopOpacity=".8"/><stop offset={(zero - top) / (bottom - top)} stopColor="#5fa9ff" stopOpacity=".1"/>
          <stop offset={(zero - top) / (bottom - top)} stopColor="#e4a58f" stopOpacity=".17"/><stop offset="1" stopColor="#d78173" stopOpacity=".75"/>
        </linearGradient>
        <linearGradient id="g2-gold-line" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={zero - 1} y2={zero + 1}>
          <stop stopColor="#86dbff"/><stop offset="1" stopColor="#f1b29d"/>
        </linearGradient>
        <clipPath id="g2-gold-reveal"><rect x={left} y="0" width={Math.max(0, head.x - left)} height="160"/></clipPath>
      </defs>
      {[high, 0, low].map(tick => <g key={tick}>
        <path d={'M' + left + ' ' + y(tick) + 'H' + right} stroke={tick === 0 ? '#657fa8' : '#2c426a'} strokeDasharray={tick === 0 ? undefined : '3 5'}/>
        <text x={left - 10} y={y(tick) + 5} textAnchor="end" fill="#abbcd7" fontSize="16">
          {tick === 0 ? '0' : (tick > 0 ? '+' : '−') + Math.abs(tick / 1000) + 'K'}</text>
      </g>)}
      {[0, 10, 20, 30, duration].map(min => <g key={min}>
        <path d={'M' + x(min) + ' ' + top + 'V' + bottom} stroke="#2c426a" strokeDasharray="3 5"/>
        <text x={x(min)} y="178" textAnchor={min === 0 ? 'start' : min === duration ? 'end' : 'middle'} fontSize="17" fill="#d1dff4">{clock(min * 60)}</text>
      </g>)}
      <path d={path + 'V' + zero + 'H' + left + 'Z'} fill="url(#g2-gold-fill)" clipPath="url(#g2-gold-reveal)"/>
      <path d={path} fill="none" stroke="url(#g2-gold-line)" strokeWidth="2.8" strokeLinejoin="round"
        pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - head.length / total}/>
      {markers.map((m, i) => {
        const p = at(m.minute);
        const start = traceFrame(m.minute * 60, duration * 60);
        const a = ease(frame, start, start + 13);
        const anchor = i === 2 ? 'end' : 'start';
        return <g key={m.text} opacity={a}>
          <path d={'M' + p.x + ' ' + (m.labelY + 4) + 'V' + p.y} stroke={m.color} strokeDasharray="2 4" opacity=".62"/>
          <circle cx={p.x} cy={p.y} r={4} fill="#132344" stroke={m.color} strokeWidth="2"/>
          <text x={p.x + m.dx} y={m.labelY} fill={m.color} fontSize="14" textAnchor={anchor}>{i ? clock(m.minute * 60) + ' · ' : ''}{m.text}</text>
        </g>;
      })}
      {show > 0 && <circle cx={head.x} cy={head.y} r="3.5" fill="#eff9ff"/>}
    </svg>
  </div>;
}
