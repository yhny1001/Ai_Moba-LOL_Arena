import {AbsoluteFill, Easing, interpolate, Sequence, useCurrentFrame} from 'remotion';
import {clamp} from './motion';

function Blades() {
  const frame = useCurrentFrame();
  const x = interpolate(frame, [0, 7, 8, 15], [-120, -3, 4, 130], {
    ...clamp, easing: Easing.bezier(0.7, 0, 0.3, 1),
  });
  return (
    <AbsoluteFill style={{overflow: 'hidden', pointerEvents: 'none'}}>
      <div style={{position: 'absolute', left: '-33%', width: '166%', top: '-8%', height: '116%',
        transform: `translateX(${x}%) skewX(-22deg)`, background: '#001AFF'}}>
        <div style={{position: 'absolute', inset: '0 72% 0 3%', background: '#002BFF'}}/>
        <div style={{position: 'absolute', inset: '0 18% 0 58%', background: '#00E5FF'}}/>
        <div style={{position: 'absolute', inset: '0 13% 0 80%', background: '#FFFFFF'}}/>
        <div style={{position: 'absolute', inset: '0 0 0 94%', background: 'linear-gradient(90deg,#001AFF,#00E5FF 80%,white)'}}/>
      </div>
    </AbsoluteFill>
  );
}

export function WorldsStinger({atFrame}: {atFrame: number}) {
  return <Sequence from={atFrame} durationInFrames={16} name="Worlds wipe"><Blades/></Sequence>;
}
