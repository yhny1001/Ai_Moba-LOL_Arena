import { Vector3 } from 'three';
import type { VfxTheme } from '@arena/protocol';
import type { Tone } from './elementThemes.js';
import type { ActiveSkill } from './skillPresentation.js';

/** All primitives are submitted to the existing instance pools; no signature owns GPU objects. */
export interface FxBrush {
  line(a: Vector3, b: Vector3, width: number, color: number): void;
  ring(center: Vector3, radius: number, color: number, shape?: string, yaw?: number, sweep?: number): void;
  chip(shape: string, center: Vector3, x: number, y: number, z: number, color: number, yaw?: number): void;
}
export interface Stroke {
  brush: FxBrush;
  from: Vector3;
  to: Vector3;
  age: number;
  life: number;
  radius: number;
  stage: number;
  heading: number;
  skill?: ActiveSkill;
  missileHead?: Vector3;
}
export const tau = Math.PI * 2;
export const point = (p: Vector3, x: number, y: number, z: number) => new Vector3(p.x + x, p.y + y, p.z + z);
export const polar = (p: Vector3, angle: number, r: number, y = 0) => point(p, Math.cos(angle) * r, y, Math.sin(angle) * r);
export function axes(s: Stroke) {
  const d = s.to.clone().sub(s.from).setY(0);
  if (!d.lengthSq()) d.set(Math.sin(s.heading), 0, Math.cos(s.heading));
  d.normalize();
  return { d, cross: new Vector3(-d.z, 0, d.x) };
}
export function cracks(b: FxBrush, p: Vector3, size: number, color: number, branches = 7) {
  for (let i = 0; i < branches; i++) {
    const a = (i * tau) / branches,
      elbow = polar(p, a + 0.15, size * 0.52);
    b.line(p, elbow, 0.026, color);
    b.line(elbow, polar(p, a - 0.08, size), 0.012, color);
  }
}
type Painter = (s: Stroke) => void;
export function signature(theme: VfxTheme, tone: Tone, life: number, draw: Painter) {
  return { theme, tone, life, draw };
}
