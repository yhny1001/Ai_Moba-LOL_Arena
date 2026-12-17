import {useId} from 'react';
import {useCurrentFrame} from 'remotion';
import {enter} from './motion';
import {TeamMark} from './WorldsLogos';

export function BroadcastTrim({bottom = false}: {bottom?: boolean}) {
  return (
    <div className="trim" style={{position: 'absolute', inset: 0, pointerEvents: 'none'}}>
      <div style={{position: 'absolute', left: 17, top: 14}}>WORLDS<br/>2026</div>
      <div style={{position: 'absolute', right: 17, top: 14}}>OCTOBER — NOVEMBER</div>
      {bottom && <>
        <div style={{position: 'absolute', left: 17, bottom: 14}}>LOL<br/>ESPORTS</div>
        <div style={{position: 'absolute', right: 17, bottom: 14, textAlign: 'right'}}>THIS IS<br/>OUR MOMENT</div>
      </>}
    </div>
  );
}

export function PlinthSurface() {
  const id = useId().replace(/:/g, '');
  const frame = useCurrentFrame();
  const url = (name: string) => `url(#${id}-${name})`;
  const rim = 'M-6 58 240 37 294 42 580 24 960 15 1340 24 1626 42 1680 37 1926 58';
  return (
    <svg viewBox="0 0 1920 310" width="100%" height="100%" preserveAspectRatio="none"
      aria-hidden="true" style={{position: 'absolute', inset: 0, overflow: 'visible'}}>
      <defs>
        <linearGradient id={id + '-face'} x2="0" y2="1">
          <stop stopColor="#133FF7"/><stop offset=".12" stopColor="#081D9C"/>
          <stop offset=".33" stopColor="#020735"/><stop offset=".67" stopColor="#030927"/>
          <stop offset="1" stopColor="#010318"/>
        </linearGradient>
        <linearGradient id={id + '-facet'}>
          <stop stopColor="#02062F"/><stop offset=".35" stopColor="#1034CA"/>
          <stop offset=".55" stopColor="#173FD6"/><stop offset=".74" stopColor="#040E56"/>
          <stop offset="1" stopColor="#010528"/>
        </linearGradient>
        <radialGradient id={id + '-flare'}>
          <stop stopColor="white"/><stop offset=".14" stopColor="#D8FFFF" stopOpacity=".98"/>
          <stop offset=".45" stopColor="#67B6FF" stopOpacity=".72"/><stop offset="1" stopColor="#1654FF" stopOpacity="0"/>
        </radialGradient>
        <linearGradient id={id + '-rim'}>
          <stop stopColor="#1438B6"/><stop offset=".32" stopColor="#4D84FF"/>
          <stop offset=".46" stopColor="#7CEEFF"/><stop offset=".5" stopColor="white"/>
          <stop offset=".55" stopColor="#A6EDFF"/><stop offset="1" stopColor="#1C39C2"/>
        </linearGradient>
      </defs>
      <path d={rim + 'V310H-6Z'} fill={url('face')}/>
      <path d="m0 60 580-36-18 18-562 44Zm1920 0-580-36 18 18 562 44Z" fill={url('facet')}/>
      <path d="M0 100 508 59 960 113 1412 59 1920 100 1412 66 960 121 508 66Z" fill="#0A1967" opacity=".56"/>
      <path d="M72 310Q720 101 1002 158t804 152Z" fill="#02051A" opacity=".65"/>
      <path d="M72 310Q720 101 1002 158t804 152" fill="none" stroke={url('rim')} strokeWidth="1.2" opacity=".65"/>
      <path d={rim} fill="none" stroke={url('rim')} strokeWidth="2"/>
      <ellipse cx="960" cy="16" rx="594" ry="43" fill={url('flare')} opacity=".68"/>
      <ellipse cx={960 + 24 * Math.sin(frame / 100)} cy="17" rx="506" ry="16" fill={url('flare')}/>
      <ellipse cx="960" cy="16" rx="199" ry="3" fill={url('flare')}/>
    </svg>
  );
}

export function QuotePlinth({team, kicker, name, quote}: {
  team: 'AML' | 'CNL'; kicker: string; name: string; quote: string;
}) {
  const frame = useCurrentFrame();
  const arrival = enter(frame, 3, 30);
  const copy = enter(frame, 9, 30);
  return (
    <div style={{position: 'absolute', bottom: 0, width: '100%', height: 204,
      transform: `translateY(${(1 - arrival) * 210}px)`}}>
      <PlinthSurface/>
      <div style={{position: 'absolute', left: 48, right: 52, top: 51, bottom: 18, display: 'flex',
        alignItems: 'center', gap: 27, opacity: copy}}>
        <TeamMark team={team} width={80} height={80}/>
        <div style={{width: 320, flexShrink: 0}}>
          <div style={{fontSize: 22, fontWeight: 700, color: '#A5EEFF', marginBottom: 7}}>{kicker}</div>
          <div className="display" style={{fontSize: name.length > 12 ? 40 : 48}}>{name}</div>
        </div>
        <div style={{height: 78, width: 2, background: 'rgba(255,255,255,.65)', flexShrink: 0}}/>
        <div className="han" style={{fontSize: quote.length > 38 ? 35 : 38, lineHeight: 1.34, letterSpacing: -1.2,
          transform: `translateX(${14 * (1 - copy)}px)`}}>{quote}</div>
      </div>
    </div>
  );
}
