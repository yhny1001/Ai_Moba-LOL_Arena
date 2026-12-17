import {Easing, interpolate, spring} from 'remotion';
import {FPS} from '../data/game5Data';

export const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;

export function enter(frame: number, start = 0, duration = 32) {
  return spring({
    frame: frame - start, fps: FPS, durationInFrames: duration,
    config: {damping: 200, stiffness: 260},
  });
}

export function progress(frame: number, start: number, end: number) {
  return interpolate(frame, [start, end], [0, 1], {
    ...clamp, easing: Easing.inOut(Easing.cubic),
  });
}

export function counter(value: number, frame: number, start: number, end: number) {
  return Math.round(value * progress(frame, start, end));
}
