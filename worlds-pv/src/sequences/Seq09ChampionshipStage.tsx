import {AbsoluteFill, random, useCurrentFrame} from 'remotion';
import {SHOT_SLOTS} from '../data/game5Data';
import {BroadcastShot} from '../components/BroadcastShot';
import {PlinthSurface} from '../components/BroadcastGraphics';
import {AML, CNL, Worlds26Mark} from '../components/WorldsLogos';
import {enter} from '../components/motion';

const flakes = Array.from({length: 86}, (_, i) => {
  const sample = (key: string) => random(`worlds-foil-${i}-${key}`);
  return {
    x: sample('x') * 2110 - 95, y: sample('y') * 1310, z: sample('depth') * 150 - 75,
    w: 3 + sample('width') * 7, h: 7 + sample('height') * 11,
    fall: 2.7 + sample('fall') * 4.3, sway: .016 + sample('sway') * .025,
    phase: sample('phase') * Math.PI * 2, spin: 1.6 + sample('spin') * 4.9,
  };
});

function GoldFoil() {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill aria-hidden="true" style={{perspective: 1050, overflow: 'hidden', pointerEvents: 'none'}}>
      {flakes.map((f, i) => {
        const t = f.phase + f.sway * frame;
        const x = f.x + Math.sin(t) * 35 + Math.sin(t * .43) * 29;
        const y = (f.y + frame * f.fall) % 1310 - 124;
        const theta = f.phase * 180 / Math.PI + frame * f.spin;
        const light = (1 + Math.sin(theta * Math.PI / 180)) / 2;
        return <div key={i} style={{position: 'absolute', top: 0, left: 0, width: f.w, height: f.h,
          transform: `translate3d(${x}px,${y}px,${f.z}px) rotateZ(${28 * Math.sin(t)}deg) rotateY(${theta}deg) rotateX(${theta * .63}deg)`,
          background: `linear-gradient(128deg,hsl(39,89%,${37 + light * 38}%),hsl(48,100%,${58 + light * 35}%) 54%,#A06414)`,
          opacity: .72 + .23 * light}}/>;
      })}
    </AbsoluteFill>
  );
}

export function Seq09ChampionshipStage() {
  const frame = useCurrentFrame();
  const dock = enter(frame, 3, 33);
  const headline = enter(frame, 10, 32);
  const score = enter(frame, 13, 32);
  return (
    <AbsoluteFill>
      <BroadcastShot slot={SHOT_SLOTS.victoryCup}/>
      <GoldFoil/>
      <div style={{position: 'absolute', left: 32, top: 23, display: 'flex', alignItems: 'center', gap: 5}}>
        <span className="han" style={{fontSize: 52, letterSpacing: -3}}>全球总决赛</span>
        <Worlds26Mark width={102} height={61}/>
      </div>
      <div style={{position: 'absolute', left: 0, bottom: 0, width: 1920, height: 310,
        transform: `translateY(${(1 - dock) * 310}px)`}}>
        <PlinthSurface/>
        <div style={{position: 'absolute', left: 25, top: 74, opacity: headline,
          transform: `translateY(${(1 - headline) * 21}px)`}}>
          <div className="han" style={{display: 'flex', alignItems: 'baseline', gap: 15, fontSize: 110, letterSpacing: -4}}>
            <span>恭喜</span><span className="display" style={{fontSize: 117, letterSpacing: -2}}>AML</span>
            <span>夺得全球总决赛冠军</span>
          </div>
          <div style={{fontSize: 33, fontWeight: 700, marginTop: 13}}>GAME 5 FMVP · CLAUDE</div>
        </div>
        <div aria-label="AML 3 - 2 CNL" style={{position: 'absolute', right: 35, top: 114, display: 'flex',
          alignItems: 'center', gap: 17, opacity: score, transform: `translateX(${(1 - score) * 19}px)`}}>
          <AML width={94} height={94}/><span className="display" style={{fontSize: 88}}>3 - 2</span><CNL width={94} height={94}/>
        </div>
        <div className="trim" style={{position: 'absolute', bottom: 14, left: 17, right: 17, display: 'flex',
          alignItems: 'flex-end', justifyContent: 'space-between'}}>
          <span>LOL<br/>ESPORTS</span><span>OCTOBER — NOVEMBER</span><span>WORLDS 2026</span>
          <span style={{textAlign: 'right'}}>THIS IS<br/>OUR MOMENT</span>
        </div>
      </div>
    </AbsoluteFill>
  );
}
