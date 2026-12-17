import type {CSSProperties} from 'react';
import {AbsoluteFill, Img, staticFile, useCurrentFrame} from 'remotion';
import {SPOTLIGHT_PLAYER as player} from '../data/game5Data';
import {PlayerCutout} from '../components/PlayerCutout';
import {WorldsCrest} from '../components/WorldsLogos';
import {counter, enter} from '../components/motion';

const trimWords = ['WORLDS 2026', 'BEIJING', 'SHANGHAI', 'CHENGDU', 'OCTOBER — NOVEMBER', 'THIS IS OUR MOMENT'];

function TrackingTrim() {
  const horizontal: CSSProperties = {position: 'absolute', left: 38, right: 38, display: 'flex', justifyContent: 'space-between'};
  const side: CSSProperties = {position: 'absolute', top: 125, bottom: 125, display: 'flex',
    writingMode: 'vertical-rl', alignItems: 'center', justifyContent: 'space-between'};
  const words = trimWords.map((word) => <span key={word}>{word}</span>);
  return (
    <AbsoluteFill style={{fontSize: 13, fontWeight: 700, letterSpacing: 1.5, color: '#001AFF'}}>
      <div style={{...horizontal, top: 9}}>{words}</div>
      <div style={{...horizontal, bottom: 9}}>{words}</div>
      <div style={{...side, left: 8, transform: 'rotate(180deg)'}}><span>LOL ESPORTS</span><span>WORLDS 2026</span><span>GAME 5</span></div>
      <div style={{...side, right: 8}}><span>WORLDS 2026</span><span>THIS IS OUR MOMENT</span><span>LOL ESPORTS</span></div>
    </AbsoluteFill>
  );
}

function SecondaryStat({english, chinese, value, start}: {english: string; chinese: string; value: string; start: number}) {
  const frame = useCurrentFrame();
  const show = enter(frame, start, 30);
  const number = counter(Number(value), frame, start, start + 44);
  return (
    <div style={{display: 'flex', alignItems: 'flex-end', gap: 6, opacity: show, transform: `translateY(${(1 - show) * 14}px)`}}>
      <div style={{textAlign: 'right', paddingBottom: 7, color: '#001AFF'}}>
        <div style={{fontSize: 18, fontWeight: 700, marginBottom: 5}}>{english}</div>
        <div className="han" style={{fontSize: 38, letterSpacing: -1.5}}>{chinese}</div>
      </div>
      <div className="display" style={{fontSize: 112, color: '#06080F', letterSpacing: -2}}>
        {value.startsWith('+') ? '+' : ''}{number}
      </div>
    </div>
  );
}

export function Seq05PlayerData() {
  const frame = useCurrentFrame();
  const title = enter(frame, 0, 27);
  const figure = enter(frame, 4, 35);
  const hero = enter(frame, 8, 32);
  const rule = enter(frame, 15, 32);
  return (
    <AbsoluteFill style={{color: '#06080F', background: '#DCE0E7'}}>
      <Img src={staticFile('art/white-folds.png')} alt="" style={{width: '100%', height: '100%', objectFit: 'cover'}}/>
      <TrackingTrim/>
      <div style={{position: 'absolute', top: 95, left: 0, right: 0, height: 108, display: 'flex',
        gap: 37, alignItems: 'center', justifyContent: 'center', opacity: title,
        transform: `translateY(${-13 * (1 - title)}px)`}}>
        <div style={{width: 235, height: 108, background: '#001AFF', color: 'white', display: 'grid', placeItems: 'center'}}>
          <WorldsCrest width={93} height={93}/>
        </div>
        <div className="han" style={{fontSize: 102, letterSpacing: -5}}>选手数据</div>
      </div>
      <div style={{position: 'absolute', left: 98, top: 278, width: 456, height: 660, background: '#F4F6FA',
        border: '2px solid #001AFF', opacity: figure, transform: `translateX(${(1 - figure) * -18}px)`}}>
        <div style={{position: 'absolute', top: -128, left: -97, right: 0, bottom: 110, overflow: 'hidden'}}>
          <PlayerCutout src={player.portrait} name={player.id} offset={[-14, -6]}
            style={{width: 888, top: 3, left: -166, transform: `translateY(${(1 - figure) * 18}px)`}}/>
        </div>
        <div style={{position: 'absolute', left: -2, right: -2, bottom: -2, height: 112, background: '#001AFF'}}/>
      </div>
      <div style={{position: 'absolute', left: 680, top: 289, width: 1080}}>
        <div style={{display: 'flex', alignItems: 'flex-end', gap: 23, opacity: hero,
          transform: `translateY(${(1 - hero) * 17}px)`}}>
          <div style={{width: 322, textAlign: 'right', color: '#001AFF', paddingBottom: 19}}>
            <div style={{fontSize: 20, marginBottom: 6}}>{player.heroLabelEn}</div>
            <div className="han" style={{fontSize: 52, letterSpacing: -2}}>{player.heroLabelCn}</div>
          </div>
          <div className="display" style={{width: 488, height: 256, background: '#001AFF', color: '#FFFFFF',
            fontSize: 228, letterSpacing: -3, display: 'grid', placeItems: 'center'}}>
            <span style={{transform: 'scale(1.32,1.07)'}}>{counter(player.heroValue, frame, 10, 66)}</span>
          </div>
        </div>
        <div style={{position: 'absolute', top: 284, width: 1080, height: 2, background: '#06080F',
          transformOrigin: 'left', transform: `scaleX(${rule})`}}/>
        <div style={{position: 'absolute', top: 320, width: '100%', height: 139, display: 'grid',
          alignItems: 'end', gridTemplateColumns: '55% 45%'}}>
          <SecondaryStat start={17} english={player.subLeftEn} chinese={player.subLeftCn} value={player.subLeftValue}/>
          <SecondaryStat start={20} english={player.subRightEn} chinese={player.subRightCn} value={player.subRightValue}/>
        </div>
        <div style={{position: 'absolute', top: 475, width: 1080, height: 2, background: '#06080F',
          transformOrigin: 'left', transform: `scaleX(${enter(frame, 20, 32)})`}}/>
      </div>
    </AbsoluteFill>
  );
}
