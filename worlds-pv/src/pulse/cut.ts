import {FAMILIES} from '../../../packages/protocol/src/families';
import spectrum from './sound.json';

export const FPS = 60,
  duration = FPS * 150,
  PI = Math.PI,
  TAU = 2 * PI;
export const clamp = (n: number) => Math.max(0, Math.min(n, 1));
export const range = (n: number, a: number, b: number) => clamp((n - a) / (b - a));
export const smooth = (p: number) => clamp(p) ** 2 * (3 - 2 * clamp(p));
export const start = (x: number) => 1 - Math.pow(1 - clamp(x), 4);
export const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
export const rand = (n: number) => {
  const v = Math.sin(n * 377.42 + 3.93) * 56992;
  return v - Math.floor(v);
};
export const blue = '#62d8ff',
  red = '#ff6150',
  gold = '#ffdc88',
  white = '#fffaf0';
export const ids = ['glm', 'qwen', 'dpsk', 'kimi', 'seed', 'gemini', 'grok', 'claude', 'gpt', 'muse'] as const;
const roster = ids.map((id) => FAMILIES[id].displayName);
export const names = [roster.slice(0, 5), roster.slice(5)];
export const lanes = ['上单', '打野', '中单', '射手', '辅助'];
export const marks = ['TOP', 'JUNGLE', 'MID', 'ADC', 'SUPPORT'];
export const cuts = [
  [0, 'face'],
  [2.77, 'ten'],
  [5.51, 'cn'],
  [10.995, 'us'],
  [16.47, 'question'],
  [19.22, 'pro'],
  [22, 'blackout'],
  [24.6, 'source'],
  [28.6, 'draft'],
  [34.6, 'lock'],
  [37.59, 'role'],
  [40.79, 'role'],
  [43.99, 'role'],
  [47.19, 'role'],
  [50.39, 'role'],
  [53.59, 'drop'],
  [56, 'bait'],
  [61.55, 'choice'],
  [64, 'ambush'],
  [69.48, 'fail'],
  [72, 'rewind'],
  [77.48, 'patch'],
  [84.54, 'replay'],
  [89.99, 'vision'],
  [95.76, 'rally'],
  [101.25, 'empty'],
  [106.74, 'flank'],
  [112.23, 'home'],
  [117.65, 'other'],
  [120.36, 'also'],
  [123.16, 'return'],
  [128.65, 'contact'],
  [134.14, 'forge'],
  [139.62, 'vote'],
  [145.1, 'brand'],
  [150, 'end'],
] as const;
export type Clip = (typeof cuts)[number][1];
export const isMap = (name: Clip) =>
  [
    'drop',
    'bait',
    'choice',
    'ambush',
    'rewind',
    'replay',
    'vision',
    'rally',
    'empty',
    'flank',
    'home',
    'return',
    'contact',
  ].includes(name);
export function state(f: number) {
  const t = f / FPS,
    i = cuts.findIndex((c) => c[0] > t) - 1,
    [at, name] = cuts[i],
    len = cuts[i + 1][0] - at;
  const s = t - at,
    u = s / len,
    pulse = spectrum[3 * f] / 99,
    bass = spectrum[3 * f + 1] / 99,
    amp = spectrum[3 * f + 2] / 99;
  const hit = Math.max(pulse, bass * 0.78);
  const role = i - 10;
  return {t, s, u, f, name, len, i, role, pulse, bass, amp, hit, map: isMap(name)};
}
export type Frame = ReturnType<typeof state>;
