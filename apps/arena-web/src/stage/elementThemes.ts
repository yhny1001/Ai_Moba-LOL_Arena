import type { VfxTheme } from '@arena/protocol';

export type Tone = readonly [startHz: number, endHz: number, duration: number, noise: number, overtone: number];
export type Particle = 'arc' | 'spark' | 'pixel' | 'crystal' | 'chain' | 'star' | 'voidSpit' | 'dragonBreath';
interface ElementTheme {
  core: number;
  accent: number;
  particle: Particle;
  count: number;
  spread: number;
  rise: number;
  headScale: number;
  tone: Tone;
}
function theme(
  core: number,
  accent: number,
  particle: Particle,
  count: number,
  spread: number,
  rise: number,
  headScale: number,
  tone: Tone,
): ElementTheme {
  return { core, accent, particle, count, spread, rise, headScale, tone };
}
export const elementThemes: Record<VfxTheme, ElementTheme> = {
  wind_steel: theme(0x60cfbe, 0xe4fff7, 'arc', 7, 0.54, 0.14, 0.15, [870, 270, 0.31, 0.32, 3.1]),
  heavy_blood: theme(0xc1173e, 0xff7355, 'spark', 10, 0.5, 0.22, 0.16, [156, 48, 0.46, 0.28, 1.53]),
  stone_quake: theme(0x966a4f, 0xffcb83, 'pixel', 9, 0.6, 0.28, 0.165, [114, 39, 0.55, 0.72, 1.42]),
  shadow_blade: theme(0x573897, 0xdc96ff, 'crystal', 8, 0.5, 0.2, 0.145, [430, 86, 0.34, 0.13, 1.47]),
  deep_hook: theme(0x197f77, 0x7dffcd, 'chain', 7, 0.42, 0.2, 0.17, [240, 92, 0.54, 0.17, 4.35]),
  arcane_beam: theme(0xf1ae56, 0xfff7db, 'star', 8, 0.56, 0.18, 0.155, [620, 1050, 0.43, 0.025, 2.02]),
  clockwork_tech: theme(0x3aa4be, 0xffcc69, 'chain', 8, 0.44, 0.15, 0.15, [580, 225, 0.28, 0.09, 3.76]),
  frost_shard: theme(0x58beff, 0xe4ffff, 'crystal', 10, 0.52, 0.26, 0.16, [1370, 640, 0.4, 0.055, 2.63]),
  flame_burst: theme(0xfb582c, 0xffda61, 'dragonBreath', 11, 0.52, 0.38, 0.165, [190, 61, 0.49, 0.9, 1.85]),
  lightning_arc: theme(0x8a8cff, 0xdaffff, 'spark', 12, 0.62, 0.18, 0.145, [1720, 105, 0.22, 0.53, 5.31]),
  void_venom: theme(0x8e3e9b, 0xb7fb73, 'voidSpit', 8, 0.42, 0.27, 0.15, [267, 73, 0.52, 0.24, 1.08]),
  holy_bloom: theme(0xe6bd55, 0xfffdd5, 'star', 7, 0.46, 0.4, 0.145, [420, 815, 0.68, 0.018, 1.5]),
  gunpowder_shot: theme(0xc87946, 0xffe7a5, 'pixel', 12, 0.62, 0.13, 0.14, [960, 52, 0.23, 0.94, 2.73]),
  spirit_flame: theme(0x7870ef, 0xffb3e5, 'voidSpit', 8, 0.5, 0.42, 0.15, [391, 720, 0.59, 0.06, 1.34]),
  martial_ki: theme(0xe19748, 0xffeac0, 'arc', 6, 0.62, 0.14, 0.145, [315, 62, 0.32, 0.37, 1.8]),
};
