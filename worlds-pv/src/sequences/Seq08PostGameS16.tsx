import {useId, type CSSProperties} from 'react';
import {AbsoluteFill, Img, staticFile, useCurrentFrame} from 'remotion';
import {BP_BANS, POST_GAME_DATA as data} from '../data/game5Data';
import {BanMarks} from '../components/BanMarks';
import {S16Backdrop} from '../components/S16Backdrop';
import {TeamMark, Worlds26Mark} from '../components/WorldsLogos';
import {counter, enter, progress} from '../components/motion';

const cyan = '#00E5FF';
const plane = 'rgba(0,2,20,.51)';
const hairline = '1px solid rgba(255,255,255,.45)';
const heading: CSSProperties = {fontFamily: 'Arial, sans-serif', fontWeight: 700, fontSize: 25, lineHeight: 1, textAlign: 'center'};
const maxDamage = Math.max(...data.damageByLane.flatMap((lane) => [lane.blueDmg, lane.redDmg]));

function TeamSummary({side}: {side: 'blue' | 'red'}) {
  const frame = useCurrentFrame();
  const team = data[side];
  const right = side === 'red';
  const color = team.isWinner ? cyan : '#FFFFFF';
  return (
    <div style={{display: 'flex', flexDirection: right ? 'row-reverse' : 'row', alignItems: 'center',
      justifyContent: 'space-between', padding: '0 32px'}}>
      <div style={{width: 166, textAlign: right ? 'right' : 'left'}}>
        <div style={{fontSize: 26, marginBottom: 3}}>{team.seed}</div>
        <div className="display" style={{fontSize: 81, color}}>{team.code}</div>
      </div>
      <TeamMark team={team.code} width={146} height={146} style={{color: '#FFFFFF'}}/>
      <div style={{fontFamily: 'Arial, sans-serif', fontSize: 29, fontWeight: 700, color}}>{team.outcome}</div>
      <div className="display" style={{minWidth: 112, textAlign: 'center', fontSize: 108, color}}>
        {counter(team.kills, frame, right ? 7 : 4, right ? 46 : 43)}
      </div>
    </div>
  );
}

function SummaryHeader() {
  const show = enter(useCurrentFrame(), 0, 24);
  return (
    <div style={{position: 'absolute', left: 27, right: 27, top: 24, height: 191, background: plane,
      borderTop: '1px solid #536A99', display: 'grid', gridTemplateColumns: '1fr 340px 1fr',
      opacity: show, transform: `translateY(${-12 * (1 - show)}px)`}}>
      <TeamSummary side="blue"/>
      <div style={{margin: '9px 0', borderInline: '2px solid rgba(255,255,255,.78)', display: 'flex',
        flexDirection: 'column', justifyContent: 'space-around', alignItems: 'center'}}>
        <div className="display" style={{fontSize: 106}}>{data.gametime}</div>
        <div style={{fontFamily: 'Arial, sans-serif', fontSize: 28, fontWeight: 600}}>GAMETIME</div>
      </div>
      <TeamSummary side="red"/>
    </div>
  );
}

function TeamStats() {
  const frame = useCurrentFrame();
  return (
    <div style={{position: 'absolute', left: 27, top: 277, width: 903, height: 772, padding: '10px 20px 0',
      background: plane, display: 'grid', gridTemplateRows: 'repeat(8, 1fr) 92px'}}>
      {data.rows.map((row, i) => {
        const show = enter(frame, 5 + i * 3, 31);
        return <div key={row.label} style={{display: 'grid', gridTemplateColumns: '32% 36% 32%',
          alignItems: 'center', textAlign: 'center', borderBottom: hairline, opacity: show,
          transform: `translateY(${(1 - show) * 11}px)`}}>
          <div className="display" style={{fontSize: 44, color: cyan}}>{row.blue}</div>
          <div style={{fontFamily: 'Arial, sans-serif', fontSize: 29, fontWeight: 600}}>{row.label}</div>
          <div className="display" style={{fontSize: 44}}>{row.red}</div>
        </div>;
      })}
      <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 7px',
        opacity: enter(frame, 29, 30)}}>
        <BanMarks models={BP_BANS.blue} size={46} color={cyan}/>
        <span style={{fontSize: 31, fontWeight: 700}}>BAN</span>
        <BanMarks models={BP_BANS.red} size={46}/>
      </div>
    </div>
  );
}

function DamageSide({portrait, player, damage, right = false, show}: {
  portrait: string; player: string; damage: number; right?: boolean; show: number;
}) {
  return (
    <div style={{flex: 1, display: 'flex', flexDirection: right ? 'row-reverse' : 'row',
      alignItems: 'center', gap: 9, minWidth: 0}}>
      <div style={{position: 'relative', width: 51, height: 51, flexShrink: 0, overflow: 'hidden',
        border: '2px solid #06080F', background: '#253458'}}>
        <Img src={staticFile(portrait)} alt={player} style={{position: 'absolute', width: 140, height: 210,
          left: '50%', top: player === 'CLAUDE' ? -16 : -7, transform: 'translateX(-50%)'}}/>
      </div>
      <div style={{flex: 1, display: 'flex', flexDirection: 'column', gap: 4, alignItems: right ? 'flex-end' : 'flex-start'}}>
        <div className="display" style={{fontSize: 27}}>{damage.toFixed(1)}K</div>
        <div style={{width: `${damage / maxDamage * 100}%`, height: 15, background: right ? '#FFFFFF' : cyan,
          transformOrigin: right ? 'right' : 'left', transform: `scaleX(${show})`}}/>
      </div>
    </div>
  );
}

function DamageTable() {
  const frame = useCurrentFrame();
  return (
    <div style={{position: 'absolute', left: 941, right: 27, top: 277, height: 337, background: plane, padding: '8px 19px'}}>
      <div style={heading}>DAMAGE DEALT TO CHAMPIONS</div>
      <div style={{display: 'grid', gridTemplateRows: 'repeat(5, 57px)', marginTop: 5}}>
        {data.damageByLane.map((lane, i) => {
          const show = enter(frame, 13 + i * 3, 44);
          return <div key={lane.role} aria-label={lane.role} style={{display: 'flex', alignItems: 'center', gap: 30,
            opacity: enter(frame, 6 + i * 3, 25)}}>
            <DamageSide portrait={lane.bluePortrait} player={lane.bluePlayer} damage={lane.blueDmg} show={show}/>
            <DamageSide portrait={lane.redPortrait} player={lane.redPlayer} damage={lane.redDmg} right show={show}/>
          </div>;
        })}
      </div>
    </div>
  );
}

const plot = {left: 87, right: 936, top: 16, bottom: 171};
const minGold = Math.min(...data.goldTimeline.map((point) => point.diff));
const maxGold = Math.max(...data.goldTimeline.map((point) => point.diff));
const finalMinute = data.goldTimeline[data.goldTimeline.length - 1].min;
const chartX = (minute: number) => plot.left + minute / finalMinute * (plot.right - plot.left);
const chartY = (diff: number) => plot.top + (maxGold - diff) / (maxGold - minGold) * (plot.bottom - plot.top);
const zero = chartY(0);
const line = data.goldTimeline.map(({min, diff}, i) => `${i ? 'L' : 'M'}${chartX(min)} ${chartY(diff)}`).join(' ');
const area = `${line} L${plot.right} ${zero} H${plot.left} Z`;

function GoldDifference() {
  const id = useId().replace(/:/g, '');
  const url = (suffix: string) => `url(#${id}-${suffix})`;
  const show = progress(useCurrentFrame(), 30, 246);
  return (
    <div style={{position: 'absolute', left: 941, right: 27, top: 623, height: 267, paddingTop: 12, background: plane}}>
      <div style={heading}>GOLD DIFFERENCE OVER TIME</div>
      <svg viewBox="0 0 952 216" width="100%" height="216" aria-label="Gold difference over time, AML positive, CNL negative">
        <defs>
          <linearGradient id={id + '-cyan'} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={plot.top} y2={zero}>
            <stop stopColor={cyan} stopOpacity=".94"/><stop offset="1" stopColor={cyan} stopOpacity=".17"/>
          </linearGradient>
          <linearGradient id={id + '-white'} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={zero} y2={plot.bottom}>
            <stop stopColor="white" stopOpacity=".22"/><stop offset="1" stopColor="white" stopOpacity=".92"/>
          </linearGradient>
          <clipPath id={id + '-positive'}><rect x={plot.left} y={plot.top - 2} width={plot.right - plot.left + 2} height={zero - plot.top + 2}/></clipPath>
          <clipPath id={id + '-negative'}><rect x={plot.left} y={zero} width={plot.right - plot.left + 2} height={plot.bottom - zero + 2}/></clipPath>
          <clipPath id={id + '-time'}><rect x={plot.left} y="0" width={(plot.right - plot.left) * show + (show === 1 ? 2 : 0)} height="200"/></clipPath>
        </defs>
        <rect x={plot.left} y={plot.top} width={plot.right - plot.left} height={plot.bottom - plot.top}
          fill="none" stroke="rgba(255,255,255,.48)" strokeWidth="1"/>
        {[5, 10, 15, 20, 25, 30, 35].map((t) => <path key={t} d={`M${chartX(t)} ${plot.top} V${plot.bottom}`}
          fill="none" stroke="rgba(255,255,255,.22)"/>)}
        <path d={`M${plot.left} ${zero} H${plot.right}`} stroke="rgba(255,255,255,.55)"/>
        <g clipPath={url('time')}>
          {(['positive', 'negative'] as const).map((sign) =>
            <g key={sign} clipPath={url(sign)}>
              <path d={area} fill={url(sign === 'positive' ? 'cyan' : 'white')}/>
              <path d={line} fill="none" stroke={sign === 'positive' ? cyan : '#FFFFFF'} strokeLinejoin="round" strokeWidth="3.6"/>
            </g>,
          )}
        </g>
        <g fill="white" fontSize="22" fontWeight="700" textAnchor="end">
          <text x={plot.left - 13} y={plot.top + 10} fill={cyan}>+{maxGold.toLocaleString('en-US')}</text>
          <text x={plot.left - 13} y={plot.bottom}>−{Math.abs(minGold).toLocaleString('en-US')}</text>
        </g>
        <g fill="white" fontSize="21" fontWeight="700">
          {[0, 10, 20, 30, finalMinute].map((t) => <text key={t} x={chartX(t)} y="202"
            textAnchor={t === finalMinute ? 'end' : 'middle'}>{t === finalMinute ? data.gametime : t}</text>)}
        </g>
      </svg>
    </div>
  );
}

export function Seq08PostGameS16() {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill>
      <S16Backdrop breakdown/>
      <SummaryHeader/>
      <div style={{position: 'absolute', left: 27, right: 27, top: 225, height: 43, display: 'grid', placeItems: 'center',
        background: 'linear-gradient(90deg,#091868,#103CC0 57%,#00E5FF)', fontFamily: 'Arial, sans-serif', fontSize: 29, fontWeight: 600,
        opacity: enter(frame, 2, 24)}}>{data.slogan}</div>
      <TeamStats/>
      <DamageTable/>
      <GoldDifference/>
      <div style={{position: 'absolute', left: 941, right: 27, top: 900, height: 149, background: plane,
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 66, opacity: enter(frame, 18, 32)}}>
        <Worlds26Mark width={187} height={108}/>
        <div style={{width: 2, height: 96, background: 'rgba(255,255,255,.72)'}}/>
        <span className="display" style={{fontSize: 51}}>WORLDS 26</span>
      </div>
    </AbsoluteFill>
  );
}
