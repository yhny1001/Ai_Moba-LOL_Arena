import {AbsoluteFill, interpolate, useCurrentFrame} from 'remotion';
import {SHOT_SLOTS} from '../data/game5Data';
import {BroadcastShot} from '../components/BroadcastShot';
import {BroadcastTrim} from '../components/BroadcastGraphics';
import {clamp, enter, progress} from '../components/motion';
import {AML, CNL} from '../components/WorldsLogos';

const extrusion = Array.from({length: 12}, (_, i) =>
  `${.62 * (i + 1)}px ${i + 1}px 0 ${i < 2 ? '#A5C3D8' : i < 6 ? '#476288' : '#192B52'}`,
).join(', ');

function Slam({text, start, end, size}: {text: string; start: number; end: number; size: number}) {
  const frame = useCurrentFrame();
  if (frame < start || frame >= end) return null;
  const reveal = enter(frame, start, 24);
  const leave = progress(frame, end - 13, end);
  return (
    <AbsoluteFill style={{alignItems: 'center', justifyContent: 'center', perspective: 1100}}>
      <div className="display" style={{fontSize: size, letterSpacing: -3.5, textShadow: extrusion,
        opacity: Math.min(1 - leave, reveal * 3),
        transform: `translateY(${26 * (1 - reveal) - 32 * leave}px) rotateX(${10 * (1 - reveal)}deg) scale(${1.19 - .19 * reveal + .035 * leave})`}}>
        {text}
      </div>
    </AbsoluteFill>
  );
}

export function Seq01ColdOpen() {
  const frame = useCurrentFrame();
  const bar = enter(frame, 3, 32);
  return (
    <AbsoluteFill>
      <BroadcastShot slot={SHOT_SLOTS.arenaWide}/>
      <AbsoluteFill style={{background: 'linear-gradient(0deg,rgba(0,4,24,.42),transparent 39%,rgba(0,4,24,.1))'}}/>
      <BroadcastTrim/>
      <Slam text="THIS IS OUR MOMENT" start={4} end={105} size={162}/>
      <Slam text="GAME 5 // 2 : 2" start={100} end={218} size={180}/>
      <div style={{position: 'absolute', bottom: 0, width: '100%', height: 78, padding: '0 49px',
        transform: `translateY(${interpolate(bar, [0, 1], [78, 0], clamp)}px)`,
        borderTop: '2px solid #365AFB', background: 'linear-gradient(95deg,#07164F,#0D29A3 48%,#050D38)',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 31, fontWeight: 700}}>
        <div style={{display: 'flex', alignItems: 'center', gap: 15}}><AML width={49} height={49}/>AML</div>
        <span>WORLDS 2026 · GRAND FINAL</span>
        <div style={{display: 'flex', alignItems: 'center', gap: 15}}>CNL<CNL width={49} height={49}/></div>
      </div>
    </AbsoluteFill>
  );
}
