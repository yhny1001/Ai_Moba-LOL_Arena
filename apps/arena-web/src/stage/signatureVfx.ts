import type { Vector3 } from 'three';
import type { ChampionProfile } from '../data/champion-profile.js';
import type { SkillSlot } from '@arena/protocol';
import { championKey, clamp } from '../data/catalog.js';
import { axes, cracks, point, polar, signature, tau, type Stroke } from './signatureBrush.js';
import { starUltimates } from './starUltimates.js';
export type { FxBrush } from './signatureBrush.js';
import { hasChampionPresentation } from './skillPresentation.js';

function crossCut(s: Stroke, core: number, edge: number) {
  const f = Math.min(1, (s.age + 1) / 5),
    width = 0.048 * (1 - s.age / s.life) + 0.008;
  for (const a of [Math.PI / 4, -Math.PI / 4]) {
    const left = polar(s.to, a, -s.radius * f),
      right = polar(s.to, a, s.radius * f);
    s.brush.line(left, right, width * 2.3, core);
    s.brush.line(point(left, 0, 0.025, 0), point(right, 0, 0.025, 0), width * 0.55, edge);
    s.brush.line(right, polar(s.to, a + 0.16, s.radius * f * 1.24), width * 0.55, core);
  }
}
function spiral(s: Stroke, p: Vector3, inward: boolean) {
  const f = s.age / s.life,
    size = s.radius * (inward ? 1 - 0.72 * f : 0.52 + 0.48 * f);
  for (let arm = 0; arm < 3; arm++)
    for (let j = 0; j < 10; j++) {
      const at = (n: number) => {
        const u = n / 10,
          a = (arm * tau) / 3 + u * 3.4 + f * (inward ? -6 : 6);
        return polar(p, a, size * (inward ? 1 - 0.84 * u : 0.22 + 0.78 * u), inward ? 0.03 + 0.065 * u : u * 0.46);
      };
      s.brush.line(at(j), at(j + 1), 0.014 + 0.01 * (1 - j / 10), arm === 0 ? 0xffda83 : 0x73ebe0);
    }
}
function sweetSpot(s: Stroke) {
  const { brush: b, stage, from, skill } = s,
    { d, cross } = axes(s),
    f = clamp(s.age / Math.max(1, s.life), 0, 1);
  const shape = skill?.primitives.find((p) => p.id === 'P24')?.stages[stage]?.sweetSpot?.geometry;
  const r = shape && 'radius' in shape ? shape.radius / 1000 : s.radius;
  const center = from
    .clone()
    .addScaledVector(d, shape?.shape === 'circle' ? (shape.forwardOffset ?? 0) / 1000 : stage === 2 ? 0.2 : 0.6);
  const c = 0xff3047;
  if (shape?.shape === 'circle' || (!shape && stage === 2)) {
    b.ring(center, r * (0.65 + 0.35 * f), 0xff6b57, 'shockwave');
    b.ring(center, r, c, 'disc');
    b.ring(center, r, 0xffb199);
    for (let i = 0; i < 6; i++) {
      const p = polar(center, (i * tau) / 6 + f * 0.8, r * (0.45 + 0.5 * f), 0.12 + 0.36 * Math.sin(f * Math.PI));
      b.chip('crystal', p, 0.048, 0.13, 0.048, i % 2 ? 0xff9b7d : c, (i * tau) / 6);
    }
  } else if (stage === 1 || shape?.shape === 'cone') {
    const a = Math.atan2(d.z, d.x),
      half = ((shape?.shape === 'cone' ? shape.angleDeg : 98) * Math.PI) / 360;
    const reach = shape?.shape === 'cone' ? shape.range / 1000 : shape && 'radius' in shape ? shape.radius / 1000 : 0.78;
    b.ring(from, reach, 0x9b1b32, 'cone', -a, 2 * half);
    for (let i = 0; i < 12; i++) {
      const a0 = a - half + (2 * half * i) / 12,
        a1 = a - half + (2 * half * (i + 1)) / 12;
      b.line(polar(from, a0, reach, 0.08), polar(from, a1, reach, 0.08), 0.014, c);
    }
    for (const end of [-half, half]) b.line(point(from, 0, 0.08, 0), polar(from, a + end, reach, 0.08), 0.022, 0xffb39e);
  } else {
    const reach = shape?.shape === 'line' ? shape.range / 1000 : shape && 'radius' in shape ? shape.radius / 1000 : 0.65;
    const half = shape?.shape === 'line' ? shape.width / 2000 : 0.19;
    const end = from.clone().addScaledVector(d, reach),
      start = end.clone().addScaledVector(d, -0.28);
    b.line(point(from, 0, 0.18, 0), point(end, 0, 0.18, 0), half * 0.72, 0x9e1b34);
    b.line(point(from, 0, 0.21, 0), point(end, 0, 0.21, 0), 0.032, 0xffa08a);
    const corners = [
      start.clone().addScaledVector(cross, half),
      end.clone().addScaledVector(cross, half),
      end.clone().addScaledVector(cross, -half),
      start.clone().addScaledVector(cross, -half),
    ];
    corners.forEach((p, i) => b.line(point(p, 0, 0.06, 0), point(corners[(i + 1) % 4]!, 0, 0.06, 0), 0.044, c));
    b.chip('crystal', point(end, 0, 0.22, 0), 0.065, 0.15, 0.065, 0xffc8b5, Math.atan2(d.x, d.z));
  }
}
export const signatureStyles = {
  ...starUltimates,
  pyke_cross: signature('deep_hook', [83, 54, 0.96, 0.035, 2.71], 17, (s) => {
    crossCut(s, 0x15ad9d, 0xff4564);
    if (s.age > 3) cracks(s.brush, s.to, s.radius * 0.68, 0x911e39, 4);
  }),
  lux_laser: signature('arcane_beam', [475, 1450, 0.75, 0.04, 2.02], 22, (s) => {
    const t = s.skill?.primitives[0]?.castDelayTicks || 7,
      age = s.age;
    const start = point(s.from, 0, 0.3, 0),
      end = point(s.to, 0, 0.3, 0);
    if (age < t) s.brush.line(start, end, 0.012, 0xff343c);
    else {
      const w = 0.15 * Math.max(0.05, 1 - (age - t) / Math.max(1, s.life - t));
      s.brush.line(start, end, w, 0xffc35c);
      s.brush.line(start, end, w * 0.63, 0xffffed);
      s.brush.ring(end, w * 1.8, 0xffda85);
    }
  }),
  yasuo_wall: signature('wind_steel', [730, 215, 0.54, 0.55, 1.81], 22, (s) => {
    const { cross } = axes(s),
      center = s.to;
    for (let i = 0; i < 5; i++) {
      const y = 0.05 + i * 0.052,
        shift = 0.1 * Math.sin(s.age * 0.43 + i);
      const a = point(center, 0, y, 0).addScaledVector(cross, -s.radius + shift);
      s.brush.line(
        a,
        point(center, 0, y + 0.03, 0).addScaledVector(cross, s.radius + shift),
        0.012 + i * 0.002,
        i % 2 ? 0x9ff8da : 0xcfeeff,
      );
    }
  }),
  yasuo_tornado: signature('wind_steel', [250, 830, 0.53, 0.51, 2.3], 18, (s) =>
    spiral(s, s.missileHead ?? s.from.clone().lerp(s.to, s.age / s.life), false),
  ),
  darius_sweep: signature('heavy_blood', [216, 74, 0.44, 0.44, 2.65], 15, (s) => {
    const inner = s.skill?.primitives.find((p) => p.id === 'P05')?.innerRadius;
    s.brush.ring(s.from, inner ? inner / 1000 : s.radius * 0.61, 0x7d243e);
    s.brush.ring(s.from, s.radius, 0xf73c57);
    for (let i = 0; i < 3; i++) s.brush.ring(s.from, s.radius * 0.98, 0xffaa87, 'arc', (i * tau) / 3 + s.age * 0.32);
  }),
  darius_guillotine: signature('heavy_blood', [146, 35, 0.7, 0.53, 2.12], 17, (s) => {
    const f = s.age / s.life;
    s.brush.line(point(s.to, -0.22, 0.92 * (1 - f), 0), s.to, 0.065 * (1 - f) + 0.008, 0xff4760);
    cracks(s.brush, s.to, s.radius * (0.35 + .65 * f), 0xf25e4c);
    s.brush.ring(s.to, s.radius * (0.22 + .78 * f), 0xffad83, 'shockwave');
  }),
  orianna_vortex: signature('clockwork_tech', [620, 71, 0.78, 0.07, 3.77], 18, (s) => {
    spiral(s, s.to, true);
    s.brush.chip('voidSpit', s.to, 0.12, 0.065, 0.12, 0x24346b);
    s.brush.ring(s.to, s.radius * (1 - (0.88 * s.age) / s.life), 0xeac572);
  }),
  malphite_meteor: signature('stone_quake', [210, 37, 0.77, 0.85, 1.51], 18, (s) => {
    const f = Math.min(1, s.age / Math.max(1, s.skill?.primitives.find((p) => p.id === 'P20')?.dashTicks ?? 8));
    const head = s.from.clone().lerp(s.to, f);
    for (let i = 0; i < 5; i++) {
      const p = s.from.clone().lerp(head, 1 - i * 0.16);
      p.y += 0.09 + i * 0.02;
      s.brush.chip('dragonBreath', p, 0.11 - i * 0.015, 0.14 - i * 0.015, 0.11 - i * 0.015, i % 2 ? 0xffc353 : 0xe95331);
    }
    if (f === 1) {
      cracks(s.brush, s.to, s.radius, 0xc45139);
      s.brush.ring(s.to, s.radius, 0xffc072);
    }
  }),
  aatrox_sweetspot: signature('heavy_blood', [290, 61, 0.46, 0.42, 1.73], 15, sweetSpot),
  aatrox_worldender: signature('heavy_blood', [102, 57, 0.82, 0.37, 2.98], 20, (s) => {
    const f = s.age / s.life;
    s.brush.ring(s.from, 0.24 + f, 0xf82c55, 'shockwave');
    for (const side of [-1, 1])
      for (let i = 0; i < 3; i++) {
        const root = point(s.from, side * 0.09, 0.28, 0),
          elbow = point(root, side * (0.34 + 0.11 * i), 0.47 + 0.08 * i, -0.11);
        s.brush.line(root, elbow, 0.036, 0xcc2545);
        s.brush.line(elbow, point(elbow, side * 0.26, -0.24 - 0.08 * i, -0.1), 0.018, 0xff6b68);
      }
  }),
  lee_kick: signature('martial_ki', [328, 55, 0.46, 0.43, 1.48], 13, (s) => {
    const { d, cross } = axes(s),
      f = s.age / s.life,
      p = s.from.clone().lerp(s.to, f);
    for (let i = 0; i < 3; i++) {
      const peak = p.clone().addScaledVector(d, 0.25 - i * 0.15);
      for (const side of [-1, 1])
        s.brush.line(
          peak,
          peak
            .clone()
            .addScaledVector(d, -0.3)
            .addScaledVector(cross, side * (0.25 + 0.2 * f)),
          0.025,
          i ? 0xf5b770 : 0xffffdc,
        );
    }
  }),
  zed_cross: signature('shadow_blade', [402, 96, 0.39, 0.23, 1.47], 13, (s) => crossCut(s, 0x492958, 0xd28cf7)),
  zed_detonate: signature('shadow_blade', [187, 37, 0.65, 0.56, 3.06], 11, (s) => {
    crossCut(s, 0xaa2858, 0xf1c1ff);
    cracks(s.brush, s.to, s.radius, 0x9352cc, 6);
  }),
  vayne_silver: signature('holy_bloom', [946, 1690, 0.48, 0.065, 2.48], 11, (s) => {
    for (let i = 0; i < 3; i++) s.brush.ring(s.to, 0.19 + i * 0.085 + s.age * 0.022, i % 2 ? 0xecfbff : 0x88c9ff);
    cracks(s.brush, s.to, 0.4 + s.age * 0.024, 0xb5dcff, 9);
  }),
  vayne_condemn: signature('gunpowder_shot', [620, 133, 0.24, 0.73, 3.15], 9, (s) => {
    const { d, cross } = axes(s);
    const head = point(s.missileHead ?? s.from.clone().lerp(s.to, Math.min(1, s.age / 6)), 0, 0.24, 0);
    const tail = head.clone().addScaledVector(d, -0.44);
    s.brush.line(tail, head, 0.046, 0xb896ff);
    s.brush.line(tail.clone().lerp(head, 0.25), head, 0.021, 0xf5ecff);
    for (const sign of [-1, 1]) {
      const barb = head.clone().addScaledVector(d, -0.16).addScaledVector(cross, sign * 0.11);
      s.brush.line(head, barb, 0.032, 0xe8dcff);
    }
    s.brush.chip('crystal', head, 0.06, 0.13, 0.06, 0xffffff, Math.atan2(d.x, d.z));
  }),
  vayne_wall: signature('gunpowder_shot', [1020, 118, 0.36, 0.83, 4.1], 9, (s) => {
    for (let i = 0; i < 8; i++)
      s.brush.line(
        s.to,
        polar(s.to, i * 2.4, 0.16 + s.age * 0.037, 0.08 + (i % 3) * 0.1),
        0.013,
        i % 2 ? 0xffd48b : 0xffffff,
      );
  }),
  caitlyn_sight: signature('gunpowder_shot', [1130, 982, 0.58, 0.04, 1.99], 24, (s) => {
    const a = point(s.from, 0, 0.3, 0),
      b = point(s.to, 0, 0.23, 0);
    s.brush.line(a, b, 0.014, 0xff2436);
    s.brush.ring(b, 0.12 + 0.03 * Math.cos(s.age * 0.5), 0xff383e);
    for (let i = 0; i < 4; i++)
      s.brush.line(polar(b, (i * tau) / 4, 0.09), polar(b, (i * tau) / 4, 0.21), 0.014, 0xff6873);
  }),
  thresh_hook: signature('deep_hook', [520, 138, 0.45, 0.13, 4.52], 18, (s) => {
    const end = s.missileHead ?? s.to;
    const n = Math.max(2, Math.ceil(s.from.distanceTo(end) / 0.095));
    const tip = s.missileHead ? 1 : Math.min(1, (s.age + 1) / 6);
    for (let i = 0; i <= n * tip; i++) {
      const p = s.from.clone().lerp(end, i / n);
      p.y += 0.21;
      s.brush.chip('chain', p, 0.052, 0.036, 0.052, i % 2 ? 0x77ffc3 : 0x298c78, (i * Math.PI) / 2);
    }
  }),
  thresh_lantern: signature('deep_hook', [290, 552, 0.61, 0.035, 2.36], 18, (s) => {
    const arc = (f: number) => {
      const p = s.from.clone().lerp(s.to, f);
      p.y += 0.13 + 2.4 * f * (1 - f);
      return p;
    };
    const f = s.age / s.life;
    for (let i = 1; i <= 12; i++) s.brush.line(arc((f * (i - 1)) / 12), arc((f * i) / 12), 0.017, 0x63f2a8);
    s.brush.chip('crystal', arc(f), 0.078, 0.14, 0.078, 0xb9ffd0);
  }),
  thresh_prison: signature('deep_hook', [165, 68, 0.92, 0.17, 3.55], 32, (s) => {
    const r = s.radius,
      h = 0.26 * Math.min(1, (s.age + 1) / 5);
    for (let i = 0; i < 5; i++) {
      const a = polar(s.from, (i * tau) / 5, r),
        b = polar(s.from, ((i + 1) * tau) / 5, r);
      s.brush.line(a, point(a, 0, h + 0.05, 0), 0.025, 0x80ffc0);
      for (const y of [0.05, h]) s.brush.line(point(a, 0, y, 0), point(b, 0, y, 0), 0.016, 0x55d5a6);
      s.brush.line(a, point(b, 0, h, 0), 0.008, 0x3a926f);
    }
  }),
} as const;
export type SignatureId = keyof typeof signatureStyles;
export const signatureRegistry: Readonly<Record<string, Partial<Record<SkillSlot, SignatureId>>>> = {
  karthus: { R: 'karthus_requiem' },
  azir: { R: 'azir_phalanx' },
  aurelionsol: { R: 'asol_falling_star' },
  gangplank: { R: 'gangplank_barrage' },
  fiddlesticks: { R: 'fiddle_crowstorm' },
  malzahar: { R: 'malzahar_grasp' },
  zilean: { R: 'zilean_chronoshift' },
  taric: { R: 'taric_radiance' },
  kayle: { R: 'kayle_judgment' },
  ksante: { R: 'ksante_all_out' },
  qiyana: { R: 'qiyana_supreme' },
  kalista: { R: 'kalista_fate' },
  mel: { R: 'mel_golden_eclipse' },
  zaahen: { R: 'zaahen_absolution' },
  yunara: { R: 'yunara_transcend' },
  locke: { R: 'locke_purgatory' },
  garen: { R: 'garen_justice' },
  ornn: { R: 'ornn_ram' },
  renekton: { R: 'renekton_dominus' },
  nasus: { R: 'nasus_fury' },
  riven: { R: 'riven_windslash' },
  jarvaniv: { R: 'jarvan_cataclysm' },
  amumu: { R: 'amumu_curse' },
  ahri: { R: 'ahri_spirit' },
  annie: { R: 'annie_tibbers' },
  xerath: { R: 'xerath_barrage' },
  galio: { R: 'galio_arrival' },
  ezreal: { R: 'ezreal_barrage' },
  ashe: { R: 'ashe_arrow' },
  jinx: { R: 'jinx_rocket' },
  lucian: { R: 'lucian_culling' },
  jhin: { R: 'jhin_curtain' },
  braum: { R: 'braum_fissure' },
  leona: { R: 'leona_solar' },
  katarina: { R: 'katarina_lotus' },
  yone: { R: 'yone_fate' },
  missfortune: { R: 'mf_bullet_time' },
  blitzcrank: { Q: 'blitz_grab', R: 'blitz_static_field' },
  pyke: { R: 'pyke_cross' },
  lux: { R: 'lux_laser' },
  yasuo: { W: 'yasuo_wall', Q: 'yasuo_tornado', R: 'yasuo_last_breath' },
  darius: { Q: 'darius_sweep', R: 'darius_guillotine' },
  orianna: { R: 'orianna_vortex' },
  malphite: { R: 'malphite_meteor' },
  aatrox: { Q: 'aatrox_sweetspot', R: 'aatrox_worldender' },
  leesin: { R: 'lee_kick' },
  zed: { R: 'zed_cross' },
  vayne: { W: 'vayne_silver', E: 'vayne_condemn', R: 'vayne_final_hour' },
  caitlyn: { R: 'caitlyn_sight' },
  thresh: { Q: 'thresh_hook', W: 'thresh_lantern', R: 'thresh_prison' },
};
// Formal M1 specs retain their Riot spell or hook names. Some recordings only carry the override.
const overrideAliases: Readonly<Record<string, SignatureId>> = {
  DariusCleave: 'darius_sweep', noxian_guillotine: 'darius_guillotine', unstoppable_force: 'malphite_meteor',
  AatroxQ: 'aatrox_sweetspot', world_ender: 'aatrox_worldender', dragons_rage: 'lee_kick',
  death_from_below: 'pyke_cross', YasuoQ1Wrapper: 'yasuo_tornado', YasuoW: 'yasuo_wall', last_breath: 'yasuo_last_breath',
  command_shockwave: 'orianna_vortex', death_mark: 'zed_cross', VayneSilveredBolts: 'vayne_silver',
  VayneCondemn: 'vayne_condemn', final_hour: 'vayne_final_hour', ace_in_the_hole: 'caitlyn_sight',
  ThreshW: 'thresh_lantern', the_box: 'thresh_prison', final_spark: 'lux_laser', nasus: 'nasus_fury',
};
export function signatureForCast(hero: ChampionProfile, slot: SkillSlot, stage: number): SignatureId | undefined {
  const override = hero.kit[slot].vfxOverride;
  const key = championKey(hero);
  const explicit = override && (Object.hasOwn(signatureStyles, override) ? override as SignatureId : overrideAliases[override]);
  const id = explicit || (hasChampionPresentation(hero) ? signatureRegistry[key]?.[slot] : undefined);
  if (id === 'yasuo_tornado' && stage !== 2) return;
  return id;
}
export function signatureLife(id: SignatureId, skill?: Stroke['skill']) {
  const first = skill?.primitives[0];
  if (!first) return signatureStyles[id].life;
  const impact = first.castDelayTicks + (first.id === 'P04' ? first.detonationTicks : first.id === 'P20' ? first.dashTicks : 0);
  const life = signatureStyles[id].life;
  // A telegraph must survive the release. Fade acute bursts soon after the hit.
  if (first.id === 'P04' && first.radius < 4000 && skill?.primitives.length === 1) return impact + 10;
  if (id === 'mf_bullet_time' || id === 'lucian_culling')
    return skill!.primitives.reduce((end, p) => end + p.castDelayTicks, 6);
  return Math.max(life, impact + 8);
}
export function drawSignature(id: SignatureId, s: Omit<Stroke, 'life'>) {
  const def = signatureStyles[id];
  const life = s.missileHead ? Math.max(s.age + 1, def.life) : signatureLife(id, s.skill);
  if (s.age < 0 || s.age >= life) return;
  def.draw({ ...s, life, radius: clamp(s.radius || .44, .04, 4) });
}
