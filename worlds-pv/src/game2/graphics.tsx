import type {CSSProperties} from 'react';
import {AbsoluteFill, Easing, Img, interpolate, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import type {Role} from './roster';
import mastering from './mastering.json';

export const asset = (path: string) => staticFile('game2/' + path);
export const masterVolume = (track: keyof typeof mastering.gainDb) => Math.pow(10, mastering.gainDb[track] / 20);
const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
export const linear = (frame: number, start: number, end: number) =>
  interpolate(frame, [start, end], [0, 1], clamp);
export const ease = (frame: number, start: number, end: number) =>
  interpolate(frame, [start, end], [0, 1], {...clamp, easing: Easing.inOut(Easing.cubic)});
export const number = (value: number) => Math.round(value).toLocaleString('en-US');
export const kilo = (value: number) => (value / 1000).toFixed(1) + 'K';
export const clock = (seconds: number) =>
  String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');

export function useLanding(delay: number, duration: number) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  return spring({frame: frame - delay, fps, durationInFrames: duration,
    config: {mass: 0.86, stiffness: 192, damping: 20}});
}

export function Art({file, style, alt = '', className}: {
  file: string; style?: CSSProperties; alt?: string; className?: string;
}) {
  return <Img src={asset(file)} alt={alt} style={style} className={className}/>;
}

const rolePaths = {
  TOP: <><path d="M4 4h15l-3.2 3.2H7.2v8.6L4 19V4z"/><path d="M20 20H9l3.2-3.2h4.6V12.2L20 9v11z" opacity=".32"/><rect x="9.5" y="9.5" width="5" height="5" opacity=".45"/></>,
  JUNGLE: <path d="M12 3c1.8 3.6 2.8 7.2 2.2 11.4 1.6-2.1 3.3-3.7 5.3-4.6-1.2 3.8-3.1 7.1-6.2 9.7L12 21l-1.3-1.5C7.6 16.9 5.7 13.6 4.5 9.8c2 .9 3.7 2.5 5.3 4.6C9.2 10.2 10.2 6.6 12 3z"/>,
  MID: <><path d="M4 4h9L9.8 7.2H7.2v2.6L4 13V4zm16 16h-9l3.2-3.2h2.6v-2.6L20 11v9z" opacity=".34"/><path d="M17.2 4H20v2.8L6.8 20H4v-2.8L17.2 4z"/></>,
  ADC: <><path d="M20 20H5l3.2-3.2h8.6V8.2L20 5v15z"/><path d="M4 4h11l-3.2 3.2H7.2v4.6L4 15V4z" opacity=".32"/><rect x="9.5" y="9.5" width="5" height="5" opacity=".45"/></>,
  SUPPORT: <path d="M12 4l2.4 3.2L12 10.4 9.6 7.2 12 4zm-8 4.5h5.2l2 2.8-3.2 1.8L4 8.5zm16 0l-4 4.6-3.2-1.8 2-2.8H20zM10.3 13h3.4l.9 7h-5.2l.9-7z"/>,
};

export function RoleMark({role, size = 24}: {role: Role; size?: number}) {
  return <svg aria-label={role} width={size} height={size} viewBox="0 0 24 24" fill="currentColor">{rolePaths[role]}</svg>;
}

// A full-height travelling blade hides the edit at 'cut'. Its glint and trailing
// edge have separate timing, so the musical accent can precede the reveal.
type WipeTiming = {start: number; cut: number; beat: number; end: number; reveal?: boolean};
function CobaltBlades({cut, beat, end, reveal}: Omit<WipeTiming, 'start'>) {
  const frame = useCurrentFrame();
  const front = -370 + 2760 * ease(frame, 0, cut);
  const tail = reveal
    ? interpolate(frame, [cut, beat, end], [-410, 1500, 2350], clamp)
    : -410 + 2760 * ease(frame, beat, end);
  const shine = Math.max(0, 1 - Math.abs(frame - beat) / 9);
  const glint = interpolate(frame, [0, beat, end], [-1250, 940, 2950], clamp);
  return <AbsoluteFill style={{overflow: 'hidden', pointerEvents: 'none'}}>
    <div style={{position: 'absolute', left: tail, top: -32, height: 1144, width: Math.max(0, front - tail),
      transform: 'skewX(-21deg)', overflow: 'hidden',
      background: 'linear-gradient(105deg,#060e40 0%,#153ccc 24%,#244ff4 53%,#1034c1 83%,#468aff 99%,#c0eaff 100%)'}}>
      <div style={{position: 'absolute', inset: '0 0 0 81%', borderLeft: '2px solid #75a5ff',
        background: 'linear-gradient(90deg,#14349b,#1537a5 65%,#378bff)'}}/>
      <div style={{position: 'absolute', left: glint - tail - 370, width: 740, insetBlock: 0,
        background: 'linear-gradient(90deg,transparent,#81b8ff66 44%,#dcf4ff 50%,#89c6ff55 53%,transparent)',
        opacity: 0.38 + shine * 0.6}}/>
      <div style={{position: 'absolute', inset: '0 auto 0 0', width: 20,
        background: 'linear-gradient(90deg,#e7f8ff,#4e9bff 18%,#244bd5 65%,transparent)'}}/>
    </div>
  </AbsoluteFill>;
}

export function RoyalStinger({start, cut, beat, end, reveal = false}: WipeTiming) {
  return <Sequence from={start} durationInFrames={end - start + 1} name="Royal cobalt stinger">
    <CobaltBlades cut={cut - start} beat={beat - start} end={end - start} reveal={reveal}/>
  </Sequence>;
}
