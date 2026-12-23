import type { ChampionProfile } from '../data/champion-profile.js';
import * as T from 'three';
import { replayCinematics } from './timeline.js';
import type { ChampionClass, CombatProcEvent, DragonElement, ReplayFrameState, SeatId, Side, SkillPrimitiveSpecV2, Vec2, VfxTheme } from '@arena/protocol';
import { HERO_STATUS_BITS as B, MAP_SIZE, RIFT_MAP_SPEC, RUNE_VALUES, SEAT_IDS, sideOf, SKILL_SLOTS } from '@arena/protocol';
import { bySeat, championKey, clamp } from '../data/catalog.js';
import { damageLedgers, upper, type Entity } from '../data/demo-replay.js';
import { waveMinions } from '../data/demo-lanes.js';
import { isEpicMonster, latest, type ReplayIndex } from '../services/replayIndex.js';
import { alignedTurretDistance2, CombatCues, fieldCue, inTurretRange, isBurst, resolveSummoner, summonerSpell, turretTargetSide,
  type SummonerCue, type TurretShot } from './combatCues.js';
import { elementThemes } from './elementThemes.js';
import { drawSignature, signatureForCast, signatureLife, type FxBrush, type SignatureId } from './signatureVfx.js';
import { blastAreas, castAnchor, castMaterial, castOrigin, condemnAt, hasControlPrimitive, missileBindings, placement, rangedAttack, skillSlot, stageOfCast, type ActiveSkill, type Cast } from './skillPresentation.js';
import { projectileImpact } from './starUltimates.js';
import { markKind, type WorldMarks } from './worldLabels.js';
import { disposeTree, walkingSurfaceAt, world } from './island.js';
import { snowballAt, snowballGeometry } from './snowball.js';

const TAU = Math.PI * 2;
const projectileSignatures = new Set<SignatureId>(['ezreal_barrage', 'ashe_arrow', 'jinx_rocket',
  'blitz_grab', 'thresh_hook', 'yasuo_tornado', 'vayne_condemn', 'ornn_ram']);
// These point casts have a landing area but no travelling missile in the replay.
// Keep ordinary ground spells, summons and extra effects on line shots out of this list.
const throws = new Set([
  'namiQ', 'ziggsQ', 'ziggsW', 'ziggsE', 'ziggsR', 'heimerdingerE', 'gragasR', 'gravesW',
  'jinxE', 'jhinQ', 'jhinE', 'maokaiE', 'teemoR', 'twitchW', 'singedW', 'zileanQ',
  'corkiQ', 'urgotQ', 'yorickE', 'kogmawR', 'bardR', 'seraphineQ', 'velkozE', 'varusE', 'syndraW', 'vexE',
]);
const vec = (p: Vec2, h = 0, out = new T.Vector3()) => {
  world(p, out);
  out.y = walkingSurfaceAt(p) + 0.055 + h;
  return out;
};
const factions = {
  blue: { rim: 0x1e5fa8, edge: 0x38bdf8 },
  red: { rim: 0xa32642, edge: 0xfb7185 },
};
const classColors: Record<ChampionClass, readonly [number, number]> = {
  Mage: [0xb983ff, 0x7ae6ff], Assassin: [0xff6b9a, 0xff9e57], Fighter: [0xffb84d, 0xffdc83],
  Marksman: [0x5cf2ff, 0xffe27a], Tank: [0xe6c97a, 0x8dd4ff], Support: [0x5af5b8, 0x9ef7ff],
};
const palettes = bySeat(seat => {
  const variation = (Number(seat[1]) - 1) * .035;
  return new Map((Object.keys(classColors) as ChampionClass[]).map(role => {
    const [first, second] = classColors[role], a = new T.Color(first), b = new T.Color(second);
    return [role, { ...factions[sideOf(seat)], core: a.clone().lerp(b, variation).getHex(),
      accent: b.lerp(a, variation).getHex() }];
  }));
});
export const skillPalette = (role: ChampionClass, seat: SeatId) => palettes[seat].get(role)!;
type Palette = ReturnType<typeof skillPalette>;
type Tint = T.ColorRepresentation;
type States = readonly (ReplayFrameState | undefined)[];
const castTick = (cast: Cast) => cast.tick;
const epicReachSquared = 950 ** 2;
const markPreviousTarget = (_target: number, epic: number, targets: Map<number, number>) => targets.set(epic, -1);
const dropInactiveTarget = (target: number, epic: number, targets: Map<number, number>) => {
  if (target < 0) targets.delete(epic);
};
type ScorchMark = { position: Vec2; tick: number; life: number; radius: number };
const sites = new Map(RIFT_MAP_SPEC.structures.map(site => [site.id, site]));
const elementColors: Record<DragonElement, number> = { infernal: 0xff793e, mountain: 0xeab65d, ocean: 0x59e1c9, cloud: 0xafe9ff, hextech: 0x5deaff, chemtech: 0xbced48 };
const poolSize = 640;
const spellLife = { flash: 12, smite: 12, ignite: 22, heal: 20, barrier: 34, exhaust: 22, cleanse: 16, teleport: 64, ghost: 20 };
const procLookahead = Math.max(RUNE_VALUES.arcane_comet.landDelayTicks,
  RUNE_VALUES.summon_aery.pounceTimeTicks, RUNE_VALUES.summon_aery.allyTravelTimeTicks);

function procTravelTicks(e: CombatProcEvent) {
  if (!e.origin) return 0;
  if (e.proc === 'arcane_comet') return RUNE_VALUES.arcane_comet.landDelayTicks;
  if (e.proc === 'summon_aery') return e.damageType === 'shield'
    ? RUNE_VALUES.summon_aery.allyTravelTimeTicks : RUNE_VALUES.summon_aery.pounceTimeTicks;
  return 0;
}
// The exhibition spaces its ranks farther apart than live simulations.
const exhibitionReach = (kind: 'ranged' | 'siege') => waveMinions.find(m => m.kind === kind)!.back +
  waveMinions.find(m => m.kind === 'melee')!.back + 2;
const waveReach = { ranged: exhibitionReach('ranged'), siege: exhibitionReach('siege') };
const targetRadius: Partial<Record<Entity['kind'], number>> = { hero: 43, minion: 27, structure: 100, summon: 36 };
export function epicAttackTarget(index: ReplayIndex, t: number, frame: States, i: number, cues: CombatCues) {
  const s = frame[i]!, e = index.replay.entities[i]!;
  const explicit = s.pose === 'attack' || s.pose === 'cast';
  const range = explicit ? 1400 ** 2 : epicReachSquared;
  let j = -1, best = Infinity, engaged = explicit;
  for (const seat of SEAT_IDS) {
    const hero = index.heroes[seat], h = frame[hero];
    if (!h?.hp || h.pose === 'dead') continue;
    const distance = (h.x - s.x) ** 2 + (h.y - s.y) ** 2;
    if (distance > range) continue;
    let score = distance;
    if (explicit) {
      const cast = latest(index.casts[seat], t);
      if (cast?.targetId === e.id && t - cast.tick <= 15) score -= range;
    } else if (!engaged) {
      engaged = h.pose === 'attack' || h.pose === 'cast';
      const casts = index.casts[seat];
      for (let k = upper(casts, t, castTick) - 1; !engaged && k >= 0; k--) {
        const cast = casts[k]!;
        if (t - cast.tick > 20) break;
        engaged = cast.slot !== 'WARD' && (cast.position.x - s.x) ** 2 + (cast.position.y - s.y) ** 2 <= range;
      }
    }
    if (score < best) { j = hero; best = score; }
  }
  if (j < 0) return -1;
  if (!engaged && s.hp >= cues.objectiveMaxHp(i, t, s.hp)) return -1;
  return j;
}

export function dragonElementAt(index: ReplayIndex, tick: number) {
  return index.dragonElementAt(tick);
}

// The endpoints set the flight path. Taper only the width, never displace the centerline.
function ribbonGeometry(halfWidth: number, rim = false) {
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  const segments = 12;
  for (let i = 0; i <= segments; i++) {
    const u = i / segments, width = Math.sin(Math.PI * u) ** .65 * (.45 + .75 * u);
    for (let j = 0; j < 5; j++) {
      const across = (j - 2) / 2;
      positions.push(across * width * halfWidth, 0, u);
      const opacity = 1 - Math.abs(across) * (rim ? .22 : .88);
      colors.push(1, 1, 1, opacity * Math.min(1, u * 3));
      if (i < segments && j < 4) {
        const k = i * 5 + j;
        indices.push(k, k + 5, k + 1, k + 1, k + 5, k + 6);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.name = 'tapered-ribbon';
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 4));
  g.setIndex(indices);
  return g;
}
function scorchGeometry() {
  const g = new T.RingGeometry(.04, 1, 40, 8), pos = g.getAttribute('position'), colors: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getY(i));
    const ring = Math.max(0, 1 - Math.abs(r - .72) / .28);
    colors.push(1, 1, 1, .28 * (1 - r) + .72 * ring);
  }
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 4));
  return g;
}
function breathGeometry() {
  const g = new T.ConeGeometry(1, 1, 9, 5, true), positions = g.getAttribute('position'), colors: number[] = [];
  for (let i = 0; i < positions.count; i++) {
    const length = .5 - positions.getY(i);
    colors.push(1, 1, 1, .18 * (1 - length) + .82 * Math.sin(Math.PI * length) ** .75);
  }
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 4));
  return g;
}
export interface LivingView {
  visible(x: number, z: number): boolean;
  frame: States;
  crystals: ReadonlyMap<number, T.Object3D>;
  cues?: CombatCues;
  vitals?: Readonly<Record<SeatId,{marks?: WorldMarks}>>;
  transitions?: readonly import('./combatCues.js').CombatTransition[];
  turretShots?: ReadonlyMap<number, TurretShot>;
  combatHeat?: number;
  pressureAt?: (x: number, z: number, kind?: 'decoration') => number;
  projection?: T.Matrix4;
}
export interface VfxHeatDucking {
  duck: number;
  minionOpacityScale: number;
  aaOpacityScale: number;
  scorchOpacityScale: number;
  ultCastScale: number;
  minorCastScale: number;
  suppressCommsLines: boolean;
  readonly signatureScale: number;
  readonly volumetricOpacityScale: number;
}

export function vfxHeatDucking(combatHeat: number): VfxHeatDucking {
  const heat = clamp(Number.isFinite(combatHeat) ? combatHeat : 0, 0, 1);
  const duck = T.MathUtils.smoothstep(heat, 0.35, 0.82);
  return {
    duck,
    minionOpacityScale: 1 - 0.68 * duck,
    aaOpacityScale: 1 - 0.52 * duck,
    scorchOpacityScale: 1 - 0.42 * duck,
    ultCastScale: T.MathUtils.lerp(1, .86, duck),
    minorCastScale: T.MathUtils.lerp(.9, .74, duck),
    suppressCommsLines: heat >= 0.52,
    signatureScale: T.MathUtils.lerp(1, 0.85, duck),
    volumetricOpacityScale: 1 - 0.36 * duck,
  };
}
const coreOpacity = .78;
// Independent reservations per screen cell. A rain of minion bolts or hit
// particles can never spend the capacity for control zones or ultimates.
const cellLimits = [4, 7, 13, 19, 26] as const;
const enum Layer { Ambient, Attack, Skill, Control, Ultimate }
const columns = 12, rows = 7;
// Only the transient stroke is timed here. Recorded missiles, walls, fields and
// status badges own their actual lifetime, including early cancellation.
function strokeTicks(p: SkillPrimitiveSpecV2, ultimate: boolean, distance: number) {
  switch (p.id) {
    case 'P01': case 'P02': case 'P03':
      return clamp(Math.ceil(distance / Math.max(1, p.projectileSpeed)), 3, 60);
    case 'P07': return Math.max(2, p.dashTicks);
    case 'P08': return p.vaultTicks;
    case 'P11': return p.minChargeTicks + 6;
    case 'P12': return Math.max(4, p.tetherTicks);
    case 'P20': return p.dashTicks + 7;
    case 'P21': return p.pullTicks + 5;
    case 'P25': return p.knockbackTicks;
    case 'P26': return p.suspendTicks;
    case 'P05': case 'P06': case 'P24': case 'P29': return ultimate ? 10 : 7;
    default: return ultimate ? 16 : 11;
  }
}
const decals = { blade: .97, ice: .94, flame: .85, smoke: .53, sigil: .78 };
type Decal = keyof typeof decals;
const crowdFade: Record<string, number> = {
  shockwave: .87, arc: .74, rimArc: .78, ring: .6, rimRing: .62, pixel: .72, spark: .58, crystal: .46,
  disc: .58, cone: .4, slamArc: .65, dome: .5, hexDome: .5, afterimage: .68, aaBeam: .42, minionBolt: .68,
  sigil: .42, smoke: .65, flame: .42, blade: .25, ice: .32, factionRing: .56, ribbonSpine: .35,
};
export class TacticalCommsFx {
  readonly root = new T.Scene();
  readonly texturesReady: Promise<boolean>;
  private pressureAt?: LivingView['pressureAt'];
  private projection?: T.Matrix4;
  private layer = Layer.Ambient;
  private readonly counts = new Uint8Array(columns * rows * cellLimits.length);
  private readonly sharedRings = new Set<string>();
  private readonly screen = new T.Vector3();
  private readonly mesh: Record<string, T.InstancedMesh> = {};
  private readonly baseOpacity: Record<string, number> = {};
  private readonly batches: T.InstancedMesh[] = [];
  private readonly obj = new T.Object3D();
  private readonly up = new T.Vector3(0, 1, 0);
  // Status and proc primitives consume their input points immediately on instancing.
  private readonly fxPoints = Array.from({ length: 32 }, () => new T.Vector3());
  private nextFxPoint = 0;
  private readonly tint = new T.Color();
  private readonly identity = new T.Quaternion();
  private readonly forward = new T.Vector3();
  private readonly right = new T.Vector3();
  private readonly normal = new T.Vector3();
  private readonly transform = new T.Matrix4();
  private readonly start = new T.Vector3();
  private readonly end = new T.Vector3();
  private readonly caster = new T.Vector3();
  private readonly point = new T.Vector3();
  private readonly size = new T.Vector3();
  private readonly rotation = new T.Quaternion();
  private readonly euler = new T.Euler();
  private readonly castDelta = new T.Vector3();
  private readonly castPoint = new T.Vector3();
  private readonly lift = new T.Vector3(0, .4, 0);
  private readonly castMid = new T.Vector3();
  private readonly scratchA = new T.Vector3();
  private readonly scratchB = new T.Vector3();
  private readonly scratchC = new T.Vector3();
  private readonly scratchDir = new T.Vector3();
  private readonly scratchPerp = new T.Vector3();
  private readonly ash = new T.Color(0x30242e);
  private readonly paper = new T.Color(0xffffff);
  private readonly ashTint = new T.Color();
  private readonly units: Record<Side, number[]> = { blue: [], red: [] };
  private readonly attackers: number[] = [];
  private readonly monsterTargets = new Map<number, number>();
  private readonly marks = new WeakMap<Cast, { skill: ActiveSkill; marks: ScorchMark[] }>();
  private contacts?: { index: ReplayIndex; cues: CombatCues };
  private faction?: Side;
  private castScale = 1;
  private castFade = 1;
  constructor() {
    // When rendered on its own this scene supplies only the luminous effects to bloom.
    this.root.background = new T.Color(0);
    const star = new T.Shape();
    for (let i = 0; i < 10; i++) {
      const angle = i * Math.PI / 5 + Math.PI / 2, r = i % 2 ? .43 : 1;
      if (i === 0) star.moveTo(r * Math.cos(angle), r * Math.sin(angle));
      else star.lineTo(r * Math.cos(angle), r * Math.sin(angle));
    }
    star.closePath();
    const heart = new T.Shape();
    heart.moveTo(0, -.92);
    heart.bezierCurveTo(-1.74, .27, -.65, 1.53, 0, .57);
    heart.bezierCurveTo(.65, 1.53, 1.74, .27, 0, -.92);
    const shapes: Record<string, T.BufferGeometry> = {
      heart: new T.ExtrudeGeometry(heart, { depth: .19, bevelEnabled: false, curveSegments: 8 }),
      pixel: new T.BoxGeometry(),
      snowball: snowballGeometry(),
      dome: new T.SphereGeometry(1, 18, 8, 0, TAU, 0, Math.PI / 2),
      ring: new T.TorusGeometry(1, .013, 5, 80),
      shaft: new T.CylinderGeometry(1, 1, 1, 6),
      spark: new T.OctahedronGeometry(1),
      wall: new T.BoxGeometry(1, 1, 1),
      terrain: new T.BoxGeometry(),
      disc: new T.CircleGeometry(1, 40),
      cone: new T.CircleGeometry(1, 48, -.5, 1),
      arc: new T.TorusGeometry(1, 0.052, 5, 24, 1.7),
      chain: new T.TorusGeometry(1, 0.25, 4, 9),
      crystal: new T.OctahedronGeometry(1),
      star: new T.ShapeGeometry(star),
      hexDome: new T.SphereGeometry(1, 6, 3, 0, TAU, 0, Math.PI / 2).toNonIndexed(),
      afterimage: new T.IcosahedronGeometry(1),
      aaBolt: new T.SphereGeometry(1, 10, 6),
      aaBeam: new T.CylinderGeometry(1, 1, 1, 5),
      aaSpark: new T.OctahedronGeometry(1),
      rimRing: new T.TorusGeometry(1, .023, 5, 80),
      rimArc: new T.TorusGeometry(1, .088, 5, 24, 1.7),
      rimBeam: new T.CylinderGeometry(1, 1, 1, 6),
      shockwave: new T.TorusGeometry(1, 0.013, 5, 80),
      beam: ribbonGeometry(1),
      ribbonSpine: ribbonGeometry(.27),
      rimRibbon: ribbonGeometry(1.38, true),
      factionRing: new T.TorusGeometry(1, .019, 4, 72),
      minionBolt: new T.OctahedronGeometry(1),
      dragonBreath: new T.OctahedronGeometry(1),
      breathPlume: breathGeometry(),
      voidSpit: new T.IcosahedronGeometry(1),
      corruptionPool: new T.RingGeometry(.62, 1, 36),
      slamArc: new T.TorusGeometry(1, .035, 5, 28, 2.55),
      turretLaser: new T.CylinderGeometry(1, 1, 1, 5),
      scorch: scorchGeometry(),
    };
    const loading: Promise<boolean>[] = [];
    const loader = typeof Image === 'function' && typeof document !== 'undefined'
      ? new T.TextureLoader().setPath('/assets/vfx/') : undefined;
    for (const id of Object.keys(decals)) shapes[id] = new T.PlaneGeometry(2, 2);
    for (const [id, g] of Object.entries(shapes)) {
      const faceted = id === 'crystal' || id === 'hexDome' || id === 'terrain';
      if (faceted) {
        if (id === 'hexDome') g.computeVertexNormals();
        // Bake distinct lit faces so rotating shards remain legible above the bright island.
        const normals = g.getAttribute('normal'), facets: number[] = [];
        for (let i = 0; i < normals.count; i++) {
          const light = .75 + normals.getY(i) * .38 - normals.getX(i) * .25 + normals.getZ(i) * .13;
          facets.push(light * .89, light, light * 1.06);
        }
        g.setAttribute('color', new T.Float32BufferAttribute(facets, 3));
      }
      if (id === 'disc' || id === 'cone') {
        // Leave the middle clear under the heroes, with color strongest at the actual edge.
        const colors: number[] = [];
        for (let i = 0; i < g.getAttribute('position').count; i++) colors.push(1, 1, 1, i ? 1 : .12);
        g.setAttribute('color', new T.Float32BufferAttribute(colors, 4));
      }
      const rim = id.startsWith('rim'), aa = id.startsWith('aa');
      const ambient = id === 'minionBolt' || id === 'turretLaser' || id === 'corruptionPool' || id === 'factionRing';
      const scorch = id === 'scorch', ribbon = g.name === 'tapered-ribbon';
      const decal = Object.hasOwn(decals, id);
      const translucent = decal || ambient || scorch || id === 'breathPlume' || ['dome', 'hexDome', 'afterimage', 'disc', 'wall', 'cone'].includes(id);
      const core = !rim && !aa && !translucent && id !== 'terrain' && id !== 'snowball';
      const luminous = core;
      const additive = luminous || id === 'minionBolt';
      const initialOpacity = id === 'snowball' ? 1 : decal ? decals[id as Decal] : rim ? .76 : scorch ? .62 : ambient ? .55 : aa ? .6 : id === 'breathPlume' ? .66 :
        translucent ? (id === 'disc' || id === 'cone' ? .16 : id === 'dome' || id === 'hexDome' || id === 'wall' ? .14 : .23) :
        id === 'ring' || id === 'arc' ? .44 : coreOpacity;
      const m = new T.InstancedMesh(
        g,
        new T.MeshBasicMaterial({
          vertexColors: g.hasAttribute('color'),
          transparent: true,
          opacity: initialOpacity,
          blending: scorch ? T.MultiplyBlending : additive ? T.AdditiveBlending : T.NormalBlending,
          premultipliedAlpha: scorch,
          color: new T.Color().setScalar(luminous ? (id === 'crystal' || id === 'spark' ? 1.65 : 1.38) : 1),
          depthWrite: false,
          side: translucent || ribbon ? T.DoubleSide : T.FrontSide,
          forceSinglePass: true,
          toneMapped: false,
          stencilWrite: id !== 'star' && id !== 'heart',
          stencilRef: 1,
          stencilFuncMask: 0x01,
          stencilWriteMask: 0x00,
          stencilFunc: T.NotEqualStencilFunc,
          stencilFail: T.KeepStencilOp,
          stencilZFail: T.KeepStencilOp,
          stencilZPass: T.KeepStencilOp,
        }),
        decal ? 96 : poolSize,
      );
      if (decal) {
        m.visible = false;
        if (loader) loading.push(new Promise<boolean>(resolve => {
          const texture = loader.load(id + '.png', () => { m.visible = true; resolve(true); }, undefined, () => resolve(false));
          texture.colorSpace = T.SRGBColorSpace;
          m.material.map = texture;
          m.material.addEventListener('dispose', () => texture.dispose());
        }));
      }
      if (!scorch) {
        // Opacity belongs to this impact, not the entire batch of spells across the map.
        g.setAttribute('fxFade', new T.InstancedBufferAttribute(new Float32Array(m.instanceMatrix.count), 1).setUsage(T.DynamicDrawUsage));
        m.material.onBeforeCompile = shader => {
          shader.vertexShader = 'attribute float fxFade; varying float vFade;\n' +
            shader.vertexShader.replace('#include <color_vertex>', '#include <color_vertex>\n vFade = fxFade;');
          shader.fragmentShader = 'varying float vFade;\n' +
            shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.a *= vFade;');
        };
      }
      if (id === 'cone') {
        // Stretch the unit-radian sector to the replay's opening angle, leaving radius fixed.
        g.setAttribute('sweep', new T.InstancedBufferAttribute(new Float32Array(poolSize), 1).setUsage(T.DynamicDrawUsage));
        const fade = m.material.onBeforeCompile;
        m.material.onBeforeCompile = (shader, renderer) => {
          fade(shader, renderer);
          shader.vertexShader = 'attribute float sweep;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
            float angle = position.x > 0. ? atan(position.y, position.x) * sweep : 0.;
            vec3 transformed = vec3(vec2(cos(angle), sin(angle)) * length(position.xy), 0.);`);
        };
      }
      m.name = id;
      m.count = 0;
      m.frustumCulled = false;
      m.renderOrder = scorch ? 1 : decal || rim ? 4 : translucent ? 3 : id === 'ribbonSpine' ? 6 : 5;
      if (luminous) m.layers.enable(1);
      m.instanceMatrix.setUsage(T.DynamicDrawUsage);
      m.setColorAt(0, this.tint);
      m.instanceColor!.setUsage(T.DynamicDrawUsage);
      this.mesh[id] = m;
      this.baseOpacity[id] = initialOpacity;
      this.batches.push(m);
      this.root.add(m);
    }
    this.texturesReady = Promise.all(loading).then(loaded => loaded.every(Boolean));
  }
  private write(type: string, matrix: T.Matrix4, color: Tint, fade = 1, paired = false) {
    const m = this.mesh[type]!, i = m.count;
    if (i >= m.instanceMatrix.count) return false;
    const x = matrix.elements[12], z = matrix.elements[14];
    const pressure = this.pressureAt?.(x, z) ?? 0;
    // A filled cell may drop particles, never part of a spell boundary or a wall.
    const boundary = this.layer >= Layer.Skill && (type === 'snowball' || type === 'ring' || type === 'rimRing' || type === 'factionRing'
      || type === 'cone' || type === 'wall' || type === 'terrain' || (type === 'rimBeam' && !paired));
    if (this.projection && !paired && !boundary) {
      const p = this.screen.setFromMatrixPosition(matrix).applyMatrix4(this.projection);
      const col = Math.floor((p.x + 1) * columns / 2), row = Math.floor((p.y + 1) * rows / 2);
      // Long beams can cross the viewport even if their midpoint is off screen.
      if (col >= 0 && col < columns && row >= 0 && row < rows) {
        const layer = type === 'scorch' ? Layer.Ambient : this.layer;
        const cell = (row * columns + col) * cellLimits.length + layer;
        const used = this.counts[cell]!, limit = Math.round(cellLimits[layer] * (2 - pressure));
        if (used >= limit) return false;
        this.counts[cell] = used + 1;
        // Lower the energy of later decorations before the hard limit is reached.
        fade *= 1 - .58 * pressure * used / limit;
      }
    }
    const attr = m.geometry.getAttribute('fxFade');
    if (attr) attr.setX(i, fade * this.castFade * (1 - pressure * (boundary ? .24 : crowdFade[type] ?? .18)));
    m.setMatrixAt(i, matrix);
    m.setColorAt(i, this.tint.set(color));
    m.count++;
    return true;
  }
  private decal(id: Decal, p: T.Vector3, r: number, yaw: number, fade: number, color: Tint = 0xffffff) {
    if (fade <= 0) return;
    const upright = id === 'flame' || id === 'smoke';
    this.obj.position.copy(p);
    if (upright) this.obj.position.y += r * .38;
    this.obj.rotation.set(upright ? -.79 : -Math.PI / 2, 0, yaw);
    this.obj.scale.set(r, r, 1);
    this.obj.updateMatrix();
    this.write(id, this.obj.matrix, color, fade);
  }
  private put(type: string, pos: T.Vector3, scale: T.Vector3, color: Tint, rotation?: T.Quaternion, fade = 1) {
    this.obj.position.copy(pos);
    this.obj.scale.copy(scale);
    this.obj.quaternion.copy(rotation ?? this.identity);
    if (type !== 'cone' && type !== 'ring' && type !== 'disc' && type !== 'wall' && type !== 'factionRing') {
      this.obj.scale.x *= this.castScale;
      this.obj.scale.y *= type === 'shaft' ? 1 : this.castScale;
      this.obj.scale.z *= this.castScale;
    }
    this.obj.updateMatrix();
    if (!this.write(type, this.obj.matrix, color, fade)) return;
    const rim = type === 'ring' ? 'rimRing' : type === 'arc' ? 'rimArc' : type === 'shaft' ? 'rimBeam' : undefined;
    if (rim) {
      this.obj.position.y -= .012;
      if (type === 'shaft') { this.obj.scale.x *= 1.85; this.obj.scale.z *= 1.85; }
      this.obj.updateMatrix();
      this.write(rim, this.obj.matrix, this.faction ? factions[this.faction][type === 'arc' ? 'edge' : 'rim'] : 0x493848, fade, true);
    }
  }
  get hasGlow() {
    return this.root.children.some(o => o.layers.isEnabled(1) && (o as T.InstancedMesh).count > 0);
  }
  private line(a: T.Vector3, b: T.Vector3, w: number, c: Tint, shape = 'shaft') {
    const diff = this.forward.subVectors(b, a);
    this.put(shape, this.point.lerpVectors(a, b, .5), this.size.set(w, diff.length(), w), c,
      this.rotation.setFromUnitVectors(this.up, diff.normalize()));
  }
  private circle(p: T.Vector3, r: number, c: Tint, shape = 'ring', angle = 0, sweep = 1.24) {
    if (this.projection && (shape === 'ring' || shape === 'disc' || shape === 'shockwave')) {
      const key = [this.layer, this.faction, shape, p.x, p.y, p.z, r].join('/');
      if (this.sharedRings.has(key)) return;
      this.sharedRings.add(key);
    }
    if (shape === 'cone') {
      const cone = this.mesh.cone!;
      cone.geometry.getAttribute('sweep').setX(cone.count, sweep);
    }
    this.put(shape, p, this.size.setScalar(r), c, this.rotation.setFromEuler(this.euler.set(-Math.PI / 2, 0, angle)));
  }
  private crowd(p: T.Vector3) {
    return this.pressureAt?.(p.x, p.z, 'decoration') ?? 0;
  }
  // Non-spatial feedback only. Never claim a shared range or hide a nearby skill behind it.
  private accent(p: T.Vector3, r: number, color: Tint, shape = 'ring', angle = 0) {
    const fade = 1 - T.MathUtils.smoothstep(this.crowd(p), 0, .5);
    if (fade > 0) this.put(shape, p, this.size.setScalar(r), color,
      this.rotation.setFromEuler(this.euler.set(-Math.PI / 2, 0, angle)), fade);
  }
  private ribbon(a: T.Vector3, b: T.Vector3, from: number, to: number, lift: number, width: number, palette: Palette) {
    this.forward.subVectors(b, a);
    const length = this.forward.length() * (to - from);
    if (length < .0001) return;
    this.point.copy(a).addScaledVector(this.forward, from);
    this.point.y += lift;
    this.forward.normalize();
    this.right.set(this.forward.z, 0, -this.forward.x);
    if (this.right.lengthSq() < .000001) this.right.set(1, 0, 0);
    this.right.normalize();
    this.normal.crossVectors(this.forward, this.right);
    const w = width * this.castScale;
    this.transform.makeBasis(this.right.multiplyScalar(w), this.normal.multiplyScalar(w), this.forward.multiplyScalar(length))
      .setPosition(this.point);
    if (!this.write('beam', this.transform, palette.core)) return;
    this.write('rimRibbon', this.transform, palette.edge, 1, true);
    this.write('ribbonSpine', this.transform, 0xffffff, 1, true);
  }
  private lob(a: T.Vector3, b: T.Vector3, elapsed: number, duration: number, palette: Palette) {
    if (elapsed < 0 || elapsed >= duration + 4) return;
    const distance = Math.hypot(b.x - a.x, b.z - a.z);
    if (distance < .02) return;
    const height = clamp(distance * .48, .24, 1.2);
    // An instant placement only leaves a receding trail. Never show a late projectile.
    const head = duration ? Math.min(1, elapsed / duration) : 1;
    const tail = Math.max(0, head - .75 / distance, (elapsed - duration) / 4);
    const prev = this.scratchB, point = this.scratchC;
    for (let i = 0; i <= 6; i++) {
      const u = tail + (head - tail) * i / 6;
      point.lerpVectors(a, b, u);
      point.y += .24 * (1 - u) + 4 * height * u * (1 - u);
      if (i && head > tail) this.line(prev, point, .004 * i, palette.core, 'aaBeam');
      prev.copy(point);
    }
    if (head < 1) this.put('crystal', point, this.size.setScalar(.085), palette.accent);
  }
  private empower(p: T.Vector3, t: number, radius: number, palette: Palette) {
    // P18 follows the owner. It has no damage radius.
    const r = Math.min(.23, radius), pressure = this.crowd(p);
    this.accent(this.offset(p, 0, .15, 0), r, palette.core);
    const count = Math.round(4 - 3 * pressure);
    for (let i = 0; i < count; i++) {
      const angle = t * .08 + i * TAU / count;
      this.chip('spark', this.orbit(p, angle, r, .32 + .07 * Math.sin(angle)), .024, .053, .024, palette.accent);
    }
  }
  private activeItem(e: Cast, actor: ReplayFrameState | undefined, target: ReplayFrameState | undefined, age: number) {
    const item = e.itemId;
    if (!item || age < 0) return;
    const anchor = vec(actor ?? e.position, 0, this.start);
    const aimVec = vec(target ?? e.targetPos ?? actor ?? e.position, 0, this.end);
    if (item === 'redemption') {
      if (age >= 68) return;
      const p = vec(e.targetPos ?? actor ?? e.position, 0, this.castPoint);
      if (age < 50) {
        const u = age / 50;
        this.circle(p, 0.58, '#4BF2A1', 'disc');
        this.circle(p, 0.58, '#6BFFB5');
        this.accent(p, 0.14 + 0.44 * u, '#E4FF9E');
        this.accent(p, 0.46, '#9EFFC8', 'arc', u * TAU * 1.5);
        this.accent(p, 0.46, '#FFE88A', 'arc', u * TAU * 1.5 + Math.PI);
      } else {
        const b = (age - 50) / 18;
        this.line(p, this.scratchA.copy(p).addScaledVector(this.up, 3.2 * (1 - b * 0.2)), 0.24 * (1 - b * 0.75), '#6BFFB5');
        this.line(p, this.scratchB.copy(p).addScaledVector(this.up, 3.4 * (1 - b * 0.2)), 0.10 * (1 - b * 0.8), '#FFF8CF');
        this.accent(p, 0.58 + b * 0.52, '#7CFFC0', 'shockwave');
        this.accent(p, 0.42 + b * 0.36, '#FFE993');
        for (let i = 0; i < 10; i++) {
          const a = i * TAU / 10 + b * 1.1, r = 0.22 + 0.36 * (i % 3) / 2;
          const q = this.point.set(p.x + Math.cos(a) * r, p.y + 0.12 + b * (0.95 + 0.25 * (i % 3)), p.z + Math.sin(a) * r);
          this.put('spark', q, this.size.setScalar(0.065 * (1 - b * 0.7)), i % 2 ? '#FFF4B5' : '#6BFFB5');
        }
      }
      return;
    }
    if (item === 'locket' || item === 'gargoyle_plate') {
      if (age >= 28) return;
      const u = age / 28, gargoyle = item === 'gargoyle_plate';
      const domeR = gargoyle ? 0.45 + 0.08 * Math.sin(u * Math.PI) : 0.40 + u * 0.34;
      this.put('hexDome', anchor, this.size.set(domeR, domeR * (gargoyle ? 0.46 : 0.38), domeR), gargoyle ? '#E8B85A' : '#FFD166');
      this.accent(anchor, gargoyle ? 0.48 : 0.34 + u * 0.64, gargoyle ? '#FFF0B8' : '#FFE48C', 'shockwave');
      this.accent(anchor, domeR, gargoyle ? '#C98F3A' : '#FFCA58', 'arc', u * TAU);
      if (u < 0.45) {
        for (let i = 0; i < 6; i++) {
          const a = i * TAU / 6 + u * 2.2, r = domeR * 0.92;
          const q = this.point.set(anchor.x + Math.cos(a) * r, anchor.y + 0.08 + u * 0.24, anchor.z + Math.sin(a) * r);
          this.put('spark', q, this.size.setScalar(0.055 * (1 - u)), '#FFF4C2');
        }
      }
      return;
    }
    if (item === 'hextech_rocketbelt') {
      if (age >= 18) return;
      const u = age / 18;
      const origin = vec(e.position, 0.22, this.castPoint);
      const dir = this.scratchDir.subVectors(aimVec, origin).setY(0);
      if (dir.lengthSq() < 0.0001) {
        const yaw = ((actor?.headingDeg ?? 0) * Math.PI) / 180;
        dir.set(Math.sin(yaw), 0, Math.cos(yaw));
      } else dir.normalize();
      const baseAngle = Math.atan2(dir.x, dir.z);
      if (u < 0.45) this.circle(vec(e.position, 0.04, this.scratchA), 0.18 + u * 0.45, '#52E8FF');
      for (let i = -3; i <= 3; i++) {
        const ang = baseAngle + i * 0.17;
        const dx = Math.sin(ang), dz = Math.cos(ang);
        const travel = 0.16 + u * 0.88;
        const head = this.scratchA.set(origin.x + dx * travel, origin.y + 0.05, origin.z + dz * travel);
        const tail = this.scratchB.set(origin.x + dx * Math.max(0.04, travel - 0.26), origin.y + 0.05, origin.z + dz * Math.max(0.04, travel - 0.26));
        this.line(tail, head, 0.022 * (1 - u * 0.45), '#FFD36B', 'aaBeam');
        this.put('crystal', head, this.size.set(0.045, 0.11, 0.045), '#7DF3FF',
          this.rotation.setFromUnitVectors(this.up, this.scratchC.set(dx, 0, dz)));
      }
      return;
    }
    if (item === 'hextech_gunblade') {
      if (age >= 14) return;
      const u = age / 14;
      const from = this.scratchA.copy(anchor).addScaledVector(this.up, 0.28);
      const to = this.scratchB.copy(aimVec).addScaledVector(this.up, 0.28);
      this.line(from, to, 0.036 * (1 - u * 0.65), '#59E8FF');
      this.line(from, to, 0.016 * (1 - u * 0.75), '#FFF3A8');
      this.circle(aimVec, 0.14 + u * 0.34, '#6CEBFF');
      this.put('spark', to, this.size.setScalar(0.11 * (1 - u * 0.6)), '#FFF5BE');
      return;
    }
    if (item === 'stridebreaker' || item === 'ravenous_hydra' || item === 'titanic_hydra' || item === 'profane_hydra') {
      if (age >= 16) return;
      const u = age / 16;
      const [core, edge] =
        item === 'stridebreaker' ? ['#4EEAFF', '#B8F7FF'] :
        item === 'ravenous_hydra' ? ['#FF4866', '#FF9EB0'] :
        item === 'titanic_hydra' ? ['#FFBA47', '#FFE8A3'] :
        ['#B45AFF', '#E6B8FF'];
      const r = 0.28 + u * 0.38;
      this.circle(anchor, r, core, 'slamArc', u * TAU * 0.85);
      this.circle(anchor, r * 0.92, edge, 'slamArc', u * TAU * 0.85 + Math.PI);
      this.circle(anchor, 0.22 + u * 0.46, core, 'shockwave');
      if (item === 'stridebreaker') this.circle(anchor, 0.32 + u * 0.44, '#8CF2FF', 'disc');
      for (let i = 0; i < 8; i++) {
        const a = i * TAU / 8 + u * 1.4, dist = 0.24 + u * 0.42;
        const q = this.point.set(anchor.x + Math.cos(a) * dist, anchor.y + 0.14, anchor.z + Math.sin(a) * dist);
        this.put('spark', q, this.size.setScalar(0.055 * (1 - u * 0.7)), i % 2 ? edge : core);
      }
      return;
    }
    if (item === 'quicksilver_sash' || item === 'mercurial_scimitar' || item === 'mikaels_blessing') {
      if (age >= 18) return;
      const u = age / 18, mikael = item === 'mikaels_blessing';
      const center = mikael ? aimVec : anchor;
      this.accent(center, 0.20 + u * 0.50, mikael ? '#FFE896' : '#7EF6FF', 'shockwave');
      this.accent(center, 0.16 + u * 0.36, '#FFFFFF');
      this.shards(center, u, mikael ? '#FFF0A8' : '#A8FAFF', 8);
      if (u < 0.4) {
        this.line(center, this.scratchA.copy(center).addScaledVector(this.up, 1.35 * (1 - u)), 0.065 * (1 - u), mikael ? '#FFF4BD' : '#C8FCFF');
      }
      return;
    }
    if (item === 'shurelyas_battlesong' || item === 'ghostblade') {
      if (age >= 22) return;
      const u = age / 22, gold = item === 'shurelyas_battlesong';
      const [core, accent] = gold ? ['#FFD866', '#FFF6C4'] : ['#C452FF', '#FF8CE6'];
      this.accent(anchor, 0.28 + u * (gold ? 0.72 : 0.42), core, 'shockwave');
      this.accent(anchor, 0.26 + u * 0.30, accent, 'arc', u * TAU * 1.4);
      this.accent(anchor, 0.26 + u * 0.30, core, 'arc', u * TAU * 1.4 + Math.PI);
      for (let i = 0; i < 6; i++) {
        const a = i * TAU / 6 - u * 2.4, r = 0.24 + u * (gold ? 0.55 : 0.30);
        const q = this.point.set(anchor.x + Math.cos(a) * r, anchor.y + 0.16 + u * 0.42, anchor.z + Math.sin(a) * r);
        this.put('spark', q, this.size.setScalar(0.055 * (1 - u * 0.65)), accent);
      }
      return;
    }
    if (item === 'actualizer') {
      if (age >= 20) return;
      const u = age / 20;
      this.accent(anchor, 0.24 + u * 0.48, '#8CE7FF', 'shockwave');
      this.accent(anchor, 0.20 + u * 0.30, '#D98AFF', 'arc', u * TAU * 1.6);
      for (let i = 0; i < 6; i++) {
        const a = i * TAU / 6 + u * 2.0, r = 0.28;
        const q = this.point.set(anchor.x + Math.cos(a) * r, anchor.y + 0.10 + u * 0.78, anchor.z + Math.sin(a) * r);
        this.put('crystal', q, this.size.set(0.045, 0.11, 0.045), i % 2 ? '#8CE7FF' : '#E3A8FF');
      }
      return;
    }
    if (item === 'zhonya_hourglass' && age < 12) {
      const u = age / 12;
      this.accent(anchor, 0.24 + u * 0.52, '#FFE078', 'shockwave');
      this.line(anchor, this.scratchA.copy(anchor).addScaledVector(this.up, 1.8 * (1 - u * 0.6)), 0.09 * (1 - u * 0.8), '#FFF2B2');
    }
  }
  private controlField(p: T.Vector3, radius: number, palette: Palette) {
    this.circle(p, radius, palette.edge, 'factionRing');
    this.circle(p, radius, palette.core, 'disc');
  }
  private attackBolt(p: T.Vector3, seat: SeatId) {
    p.y += .23;
    this.put('aaBolt', p, this.size.setScalar(.034), sideOf(seat) === 'blue' ? 0x92eeff : 0xffaa91);
  }
  private attackSpark(p: T.Vector3, progress: number) {
    this.put('aaSpark', p, this.size.set(.038, .064, .038).multiplyScalar(1 - progress), 0xffebaa);
  }
  private shards(p: T.Vector3, f: number, color: string, count: number, direction?: number, scale = 1) {
    const crowd = this.crowd(p);
    count = Math.max(1, Math.round(count * (1 - .7 * crowd)));
    scale *= 1 - .42 * crowd;
    for (let i = 0; i < count; i++) {
      const angle = direction === undefined ? i * TAU / count : direction + (i / Math.max(1, count - 1) - .5) * 1.9;
      const reach = (.075 + f * (.27 + .045 * (i % 3))) * scale;
      const q = this.point.set(Math.cos(angle) * reach, .1 + f * (.47 + .12 * (i % 2)) * scale, Math.sin(angle) * reach).add(p);
      const size = .037 * (1 - .72 * f) * scale;
      this.put('crystal', q, this.size.set(size, size * 2.7, size), color,
        this.rotation.setFromEuler(this.euler.set(.48 * Math.sin(angle), 0, -.48 * Math.cos(angle))));
    }
  }
  private offset(p: T.Vector3, x: number, y: number, z: number) {
    const point = this.fxPoints[this.nextFxPoint]!;
    this.nextFxPoint = (this.nextFxPoint + 1) % this.fxPoints.length;
    return point.set(p.x + x, p.y + y, p.z + z);
  }

  private orbit(p: T.Vector3, angle: number, radius: number, height: number) {
    return this.offset(p, Math.cos(angle) * radius, height, Math.sin(angle) * radius);
  }

  private chip(shape: string, p: T.Vector3, x: number, y: number, z: number, color: Tint, tilt = 0) {
    this.put(shape, p, this.size.set(x, y, z), color, this.rotation.setFromEuler(this.euler.set(-.58, 0, tilt)));
  }

  private rollingSnowball(ball: NonNullable<ReturnType<typeof snowballAt>>) {
    const p = vec(ball.center, -.035, this.caster);
    const { radius, yaw, spin, burst } = ball;
    if (burst >= 0) {
      this.accent(p, radius + burst * .038, '#BDEFFF', 'shockwave');
      this.shards(p, burst / 8, '#DCF9FF', 9, yaw, .8);
      return;
    }
    const dx = Math.sin(yaw), dz = Math.cos(yaw);
    this.circle(p, radius, 0x79ceef);
    this.rotation.setFromEuler(this.euler.set(spin, yaw, 0, 'YXZ'));
    this.euler.order = 'XYZ';
    this.put('snowball', this.point.copy(p).addScaledVector(this.up, radius), this.size.setScalar(radius), 0xffffff, this.rotation);
    for (let i = 0; i < 6; i++) {
      const f = (ball.age / 11 + i / 6) % 1;
      const lateral = (i % 2 ? 1 : -1) * radius * (.56 + f);
      const trail = radius * (.45 + 1.8 * f);
      this.point.set(p.x - dx * trail + dz * lateral, p.y + .12 * Math.sin(f * Math.PI), p.z - dz * trail - dx * lateral);
      this.put('spark', this.point, this.size.setScalar((1 - f) * .027), 0xa4e8ff);
    }
  }
  private heroStatus(index: ReplayIndex, states: States, seat: SeatId, actor: ReplayFrameState,
    bits: number, p: T.Vector3, t: number, stasis: boolean) {
    const turn = t * .12, beat = (t % 20) / 20;
    const entity = index.replay.entities[index.heroes[seat]];
    const air = bits & B.AIRBORNE && entity ? latest(index.airborne.get(entity.id) ?? [], t) : undefined;
    const u = air ? (t - air.tick) / air.durationTicks : 0;
    const lift = air && u < 1 ? .72 * air.heightBps / 10000 * 4 * u * (1 - u) : 0;
    const body = lift ? p.clone().addScaledVector(this.up, lift) : p;
    if (bits & B.IGNITED) {
      for (let j = 0; j < 3; j++) {
        const phase = (t / 15 + j / 3) % 1, a = turn + j * TAU / 3;
        this.decal('flame', this.orbit(body, a, .24, .04), .18 + .07 * Math.sin(Math.PI * phase), .14 * Math.cos(a), .9);
        const height = .15 + .16 * (1 - phase) + .13 * (1 - beat) ** 4;
        this.chip('crystal', this.orbit(body, a, .19, height * .6), .048, height, .047, '#FF3B1F', .22);
        this.chip('crystal', this.orbit(body, a + .24, .17, height * 1.26), .029, height * .63, .03, '#FFB833', -.3);
        this.chip('spark', this.orbit(body, a + phase, .23, .34 + .37 * phase), .018, .028, .018, '#FFAC43');
      }
    }
    if (bits & B.EXHAUSTED) {
      this.accent(p, .36, '#745582');
      for (let j = 0; j < 3; j++) this.accent(this.offset(body, 0, .15 + j * .07, 0), .26,
        j % 2 ? '#9262AC' : '#BF9949', 'arc', -turn + j * TAU / 3);
    }
    if (bits & B.GHOSTED) {
      const yaw = actor.headingDeg * Math.PI / 180, dx = -Math.sin(yaw), dz = -Math.cos(yaw);
      for (let j = -1; j <= 1; j++) {
        const q = this.offset(body, dz * .10 * j, .2 + .06 * j, -dx * .10 * j);
        const length = .38 + .10 * Math.cos(turn + j);
        this.line(q, this.offset(q, dx * length, -.12, dz * length), .018, j ? '#2CB7E8' : '#5EF2FF');
      }
      this.accent(p, .29, '#5EF2FF', 'slamArc', turn * 2);
    }
    if (bits & B.TELEPORTING) {
      const casts = index.casts[seat];
      for (let i = upper(casts, t, castTick) - 1; i >= 0; i--) {
        const cast = casts[i]!;
        if (summonerSpell(index, cast) !== 'teleport') continue;
        const target = cast.targetId ? states[index.ids.get(cast.targetId) ?? -1] : undefined;
        if (cast.targetId && !target?.hp) break;
        const dest = vec(target ?? cast.targetPos ?? cast.position);
        const tint = seat[0] === 'B' ? '#6CEAFF' : '#FF91BB';
        this.circle(p, .38, tint);
        this.circle(p, .32, '#FFF3D1', 'arc', turn);
        this.line(p, this.offset(p, 0, 1.38, 0), .027, tint);
        for (let j = 0; j < 3; j++) this.chip('crystal', this.orbit(p, turn + j * TAU / 3, .32, .08), .03, .064, .03, tint);
        this.circle(dest, .46, tint, 'rimRing');
        this.line(dest, this.offset(dest, 0, 2.6, 0), .057, tint);
        this.line(dest, this.offset(dest, 0, 2.6, 0), .018, '#FCFBFF');
        this.circle(this.offset(dest, 0, 2.4 * (1 - beat), 0), .32, tint, 'arc', turn);
        break;
      }
    }
    for (const bit of [B.RED_BUFF, B.BLUE_BUFF]) {
      if (!(bits & bit)) continue;
      const red = bit === B.RED_BUFF;
      const tip = this.offset(p, red ? -.175 : .175, .29 + .025 * Math.sin(turn), .08);
      this.chip(red ? 'spark' : 'crystal', tip, .026, .052, .026, red ? '#FF833B' : '#71CFFF');
    }
    if (bits & B.CONQUEROR_MAX) {
      for (let j = 0; j < 2; j++) this.accent(p, .35, j ? '#FFD86A' : '#FF6534', 'slamArc', turn + j * Math.PI);
    }
    if (bits & B.BONE_PLATING) {
      const scale = .72 - .36 * this.crowd(p);
      for (let j = 0; j < 3; j++) this.chip('crystal', this.orbit(body, turn + j * TAU / 3, .20, .24),
        .08 * scale, .13 * scale, .045 * scale, '#94DCAF');
    }
    if (!stasis) this.controlStatus(bits, p, body, turn, beat);
  }

  private controlStatus(bits: number, p: T.Vector3, body: T.Vector3, turn: number, beat: number) {
    const head = body.clone().addScaledVector(this.up, .56);
    if (bits & B.ROOTED) {
      const ankle = this.offset(p, 0, .06 - .055, 0);
      this.accent(ankle, .22, '#A3E635');
      for (let i = 0; i < 4; i++) this.line(this.orbit(ankle, i * TAU / 4, .32, 0),
        this.orbit(ankle, i * TAU / 4, .17, .17), .025, '#D4CD70');
    }
    if (bits & B.SILENCED) {
      for (const side of [-1, 1]) this.line(this.offset(head, -.09, -.03 * side, .16),
        this.offset(head, .09, .15 * side, .16), .025, side < 0 ? '#BB85EF' : '#EEDDFF');
    }
    if (bits & (B.BLINDED | B.NEARSIGHTED)) {
      for (let i = 0; i < 4; i++) this.chip('afterimage', this.orbit(body, turn + i * 1.6, .14, .4), .16, .09, .12, '#333044');
    }
    if (bits & B.SUPPRESSED) {
      for (const sign of [-1, 1]) for (let i = 0; i < 5; i++)
        this.chip('chain', this.offset(body, sign * (i - 2) * .085, .12 + i * .09, .16), .068, .056, .06, i % 2 ? '#502B70' : '#B5179E', sign * .6);
    } else if (bits & B.CHARMED) {
      for (let i = 0; i < 2; i++) {
        const f = (beat + i / 2) % 1;
        const q = this.orbit(head, turn + i * Math.PI, .15, f * .2);
        this.chip('heart', q, .09, .1, .08, i ? '#FFC2DF' : '#FF5CA8', .16 * Math.sin(turn));
        this.chip('afterimage', this.offset(q, 0, -.1, 0), .09, .12, .08, '#F89FC9');
      }
    } else if (bits & B.FEARED) {
      for (let j = 0; j < 2; j++) {
        const a = this.offset(head, (j ? 1 : -1) * .18, -.07, 0);
        const b = this.offset(a, .07, .12, -.04);
        this.line(a, b, .023, '#9D4EDD');
        this.line(b, this.offset(b, -.11, .1, .04), .021, '#B279CB');
      }
    } else if (bits & B.BERSERK) {
      for (let j = 0; j < 5; j++) this.chip('crystal', this.orbit(head, turn + j * TAU / 5, .18, .02),
        .034, .13, .04, '#EF233C', Math.sin(j) * .6);
    } else if (bits & B.TAUNTED) {
      for (let j = 0; j < 2; j++) this.accent(head, .24, '#FF4D5E', 'slamArc', turn + j * Math.PI);
    } else if (bits & B.SLEEPING) {
      for (let j = 0; j < 3; j++) {
        const f = (beat + j / 3) % 1, r = .045 + f * .04;
        this.chip('dome', this.orbit(head, j + turn, .12, f * .3), r, r, r, '#998AFA');
      }
    } else if (bits & (B.POLYMORPHED | B.AIRBORNE | B.STUNNED)) {
      const color = bits & B.POLYMORPHED ? '#D493FF' : '#FDE047';
      this.accent(head, .20, color);
      for (let j = 0; j < 3; j++) {
        const angle = turn * 1.75 + j * TAU / 3;
        this.chip('star', this.orbit(head, angle, .20, .026 * Math.sin(angle)), .072, .072, .072, color, angle);
      }
    }
  }

  private procEffects(index: ReplayIndex, t: number, states: States) {
    const recent = index.window(index.combatProcs, t - 18, t + procLookahead);
    if (!recent.length) return;
    const areas = new Map<string, CombatProcEvent>();
    for (const e of recent) {
      if (e.proc === 'aftershock_burst' || e.proc === 'arcane_comet') {
        const key = e.tick + e.sourceSeat + e.proc;
        if (!areas.has(key) || !e.targetId) areas.set(key, e);
      } else this.drawProc(index, states, e, t - e.tick);
    }
    for (const event of areas.values()) this.drawProc(index, states, event, t - event.tick);
  }

  private drawProc(index: ReplayIndex, states: States, e: CombatProcEvent, age: number) {
    // The replay records the arrival tick. Render the approach from the recorded origin
    // before arrival, reserving the rest of the visual lifetime for the impact.
    const travel = procTravelTicks(e);
    if (age < -travel) return;
    const projectile = e.proc === 'arcane_comet' || e.proc === 'summon_aery';
    const life = e.proc === 'arcane_comet' ? 18 : e.proc === 'electrocute' ? 14 : 16;
    const impactLife = projectile && !travel ? 6 : life - travel;
    if (age >= impactLife) return;
    const f = Math.max(0, age) / impactLife, fade = 1 - f;
    const p = vec(e.position);
    const source = states[index.heroes[e.sourceSeat]];
    const start = vec(e.origin ?? source ?? e.position, .24);
    const q = p.clone().addScaledVector(this.up, .22);
    this.faction = sideOf(e.sourceSeat);
    switch (e.proc) {
      case 'teleport_arrive': {
        const color = this.faction === 'blue' ? '#71DEFF' : '#FF95AE';
        this.accent(p, .24 + f * .7, color, 'shockwave');
        this.accent(p, .13 + f * .54, '#FFE8B0');
        this.shards(p, f, color, 8, undefined, 1.4);
        break;
      }
      case 'electrocute': {
        const points = [this.offset(p, .14, 2.5, -.12), this.offset(p, -.17, 1.38, .07),
          this.offset(p, .16, .84, -.04), p];
        for (let i = 1; i < points.length; i++) {
          this.line(points[i - 1]!, points[i]!, .048 * fade, '#FF2A4B');
          this.line(points[i - 1]!, points[i]!, .019 * fade, '#FFF0F3');
        }
        for (let i = 0; i < 3; i++) this.accent(p, .22 + f * .33, '#FF5261', 'arc', i * TAU / 3 + f);
        break;
      }
      case 'arcane_comet': {
        const flight = (u: number) => {
          const v = start.clone().lerp(p, u);
          v.y += 1.65 * 4 * u * (1 - u);
          return v;
        };
        if (age < 0) {
          const u = 1 + age / travel, head = flight(u);
          this.chip('crystal', head, .095, .13, .095, '#B19AFF');
          for (let i = 0; i < 3; i++) this.line(flight(Math.max(0, u - (i + 1) * .09)),
            flight(Math.max(0, u - i * .09)), .041 - i * .009, i ? '#7269ED' : '#9BEAFF');
        } else {
          this.accent(p, .18 + f * .55, '#B89FFF', 'shockwave');
          this.chip('star', q, .19, .19, .12, '#D4E4FF', age * .1);
        }
        break;
      }
      case 'summon_aery': {
        const u = age < 0 ? 1 + age / travel : 1;
        const body = start.clone().lerp(q, u);
        body.y += .38 * Math.sin(u * Math.PI);
        for (const sign of [-1, 1]) this.chip('crystal', this.offset(body, sign * .075, .036, 0),
          .068 * fade, .105 * fade, .035 * fade, sign < 0 ? '#5DE4FF' : '#A7CFFF', sign * (.48 + .29 * Math.cos(age)));
        this.chip('spark', body, .032 * fade, .062 * fade, .032 * fade, '#DDFFFF');
        break;
      }
      case 'aftershock_arm':
        for (let j = 0; j < 3; j++) this.accent(this.offset(p, 0, .06 + f * .23, 0),
          .47 - f * .22, '#85E99A', 'arc', j * TAU / 3 + f * 3);
        break;
      case 'aftershock_burst':
        this.accent(p, .32 + f * .92, '#51D989', 'shockwave');
        this.accent(p, .18 + f * .63, '#ACFFC0');
        this.shards(p, f, '#84A78C', 8, undefined, 1.65);
        break;
      case 'grasp_of_the_undying':
        for (let j = 0; j < 3; j++) {
          this.line(this.offset(q, (j - 1) * .08, .18, -.06), this.offset(q, (j - 1) * .10 - .05, -.13, .07), .021 * fade, '#4CE998');
          const u = Math.min(1, Math.max(0, f * 1.5 - j * .14)), end = source ? vec(source, .24) : start;
          const mote = q.clone().lerp(end, u);
          mote.y += .25 * Math.sin(u * Math.PI);
          this.chip('spark', mote, .039, .055, .039, '#9EFFB1');
        }
        break;
      case 'press_the_attack':
        this.chip('spark', q, .04 * fade, .09 * fade, .04 * fade, '#FFDA64');
        for (let j = 0; j < 3; j++) this.accent(this.offset(p, 0, j * .06, 0), .12 + j * .10 + f * .22, '#FFDA64');
        break;
      case 'lethal_tempo':
        this.chip('spark', q, .04 * fade, .09 * fade, .04 * fade, '#FFD24B');
        for (let j = 0; j < 3; j++) this.accent(q, .28 + .05 * Math.sin(age), '#FFD24B', 'arc', age * .4 + j * TAU / 3);
        break;
      case 'first_strike':
        this.chip('star', q, .24 * fade, .28 * fade, .16, '#FFDA68', f);
        this.shards(p, f, '#67EBDD', 6);
        break;
      case 'dark_harvest': {
        const soul = q.clone().lerp(source ? vec(source, .36) : start, f);
        soul.y += .27 * Math.sin(f * Math.PI);
        this.chip('slamArc', soul, .20, .25, .12, '#CE3459', -f * 2);
        this.line(soul, this.offset(soul, -.13, -.2, .04), .017, '#85233E');
        break;
      }
      case 'glacial_augment':
        for (let j = 0; j < 3; j++) {
          const end = this.orbit(p, j * TAU / 3, .22 + f * .68, .02);
          this.line(p, end, .028 * fade, '#A8EDFF');
          this.chip('crystal', end, .05, .13, .05, '#79BEFF');
        }
        break;
      case 'ignite_tick':
      case 'red_burn':
      case 'elder_burn':
      case 'scorch':
        this.shards(p, f, e.proc === 'elder_burn' ? '#8FA6FF' : e.proc === 'red_burn' ? '#FD6245' : '#FFB438', e.proc === 'scorch' ? 5 : 3);
        if (e.proc === 'ignite_tick') this.accent(p, .31 + f * .34, '#FF6F30', 'shockwave');
        break;
      case 'elder_execute':
        for (const sign of [-1, 1]) this.line(this.offset(p, sign * .35, .94, 0),
          this.offset(p, -sign * .25, .06, 0), .055 * fade, '#A0ADFF');
        this.shards(p, f, '#D4D5FF', 7);
        break;
      case 'hail_of_blades':
      case 'sudden_impact':
      case 'cheap_shot': {
        const n = e.proc === 'hail_of_blades' ? 3 : e.proc === 'cheap_shot' ? 1 : 2;
        for (let i = 0; i < n; i++) {
          const shift = (i - (n - 1) / 2) * .12;
          this.line(this.offset(p, -.22 + shift, .03, -.12), this.offset(p, .21 + shift, .56, .12),
            .036 * fade, i % 2 ? '#FFD4D2' : '#FF496E');
        }
        break;
      }
      case 'shield_bash':
        this.accent(q, .13 + f * .49, '#FFE3A3', 'shockwave');
        this.shards(p, f, '#FFFAE2', 4);
        break;
      case 'demolish':
        this.accent(p, .42 + f * .77, '#D8B681', 'shockwave');
        this.shards(p, f, '#E5BC8B', 9, undefined, 1.9);
        break;
      case 'bone_plating':
      case 'guardian':
        this.put('hexDome', p, this.size.set(.29, .4, .29).multiplyScalar(1 + .24 * f),
          e.proc === 'guardian' ? '#8FE7BF' : '#7FD58F');
        this.shards(p, f, e.proc === 'guardian' ? '#DBFFE6' : '#8CECAD', e.proc === 'guardian' ? 6 : 3);
        break;
      case 'fleet_footwork':
      case 'phase_rush':
        this.chip('spark', q, .04 * fade, .09 * fade, .04 * fade, e.proc === 'phase_rush' ? '#86C6FF' : '#FCDE74');
        for (let j = 0; j < 3; j++) this.accent(this.offset(p, 0, j * .07, 0), .29 + f * .19,
          e.proc === 'phase_rush' ? '#86C6FF' : '#FCDE74', 'arc', f * 4 + j * TAU / 3);
        break;
      case 'triumph':
        this.shards(this.offset(p, 0, .3 * f, 0), f, '#B7F380', 6);
        this.accent(this.offset(p, 0, .52 * f, 0), .30 * (1 - .6 * f), '#FFE39C');
        break;
    }
    this.faction = undefined;
  }

  private summoner(cue: SummonerCue, age: number, states: States, index: ReplayIndex, palette: Palette) {
    const { spell } = cue;
    if (age < 0) return;
    this.faction = sideOf(cue.caster);
    // Impact decals outlive the cast flash and remain at the hit location.
    if (spell === 'smite' || spell === 'ignite')
      this.scorch(cue.destination, age, spell === 'smite' ? 38 : 44, spell === 'smite' ? .37 : .23);
    const life = spellLife[spell];
    if (age >= life) return;
    const f = age / life, a = vec(cue.origin, 0, this.start), caster = vec(states[index.heroes[cue.caster]] ?? cue.origin, 0, this.caster);
    const target = cue.target !== undefined ? states[cue.target] : undefined;
    const targetEntity = cue.target !== undefined ? index.replay.entities[cue.target] : undefined;
    if ((spell === 'ignite' || spell === 'exhaust') && targetEntity?.kind === 'hero' &&
      !(index.heroStatusAt(targetEntity.seatId, cue.tick + age, target) & (spell === 'ignite' ? B.IGNITED : B.EXHAUSTED))) return;
    if (spell === 'ghost' && states[index.heroes[cue.caster]]?.hp === 0) return;
    const b = vec((spell === 'flash' || spell === 'smite' ? undefined : target) ?? cue.destination, 0, this.end);
    switch (spell) {
      case 'flash': {
        for (let j = 0; j < 6; j++) {
          const theta = j * TAU / 6;
          const r = .28 * (1 - .65 * f);
          this.line(this.offset(a, Math.cos(theta) * r, .03, Math.sin(theta) * r),
            this.offset(a, Math.cos(theta + TAU / 3) * r, .03, Math.sin(theta + TAU / 3) * r), .014, '#FFE066');
        }
        this.shards(a, f, '#FFD563', 8);
        const trail = this.point.lerpVectors(a, b, .48).addScaledVector(this.up, .22);
        this.put('afterimage', trail, this.size.set(.14, .26, .11).multiplyScalar(1 - .65 * f), palette.accent);
        this.ribbon(a, b, f * .44, 1, .21, .087 * (1 - .75 * f), palette);
        this.accent(b, .12 + .31 * f, '#FFE066');
        this.shards(b, f, '#AEFFFF', 4);
        break;
      }
      case 'ghost': {
        for (let i = 1; i <= 3; i++) {
          const trail = this.point.lerpVectors(caster, a, i / 4);
          trail.y += .16 + .025 * Math.sin(age * .45 - i);
          const size = (1 - f) * (1 - i * .15);
          this.put('afterimage', trail, this.size.set(.17, .32, .13).multiplyScalar(size), i === 1 ? '#A4F7FF' : '#49BFE8');
        }
        this.shards(caster, f, '#67EAF4', 4);
        break;
      }
      case 'smite': {
        const top = b.clone().add(new T.Vector3(.17, 2.4, -.12));
        const kink = b.clone().add(new T.Vector3(-.09, .78, .04));
        this.line(top, kink, .05 * (1 - f), '#FFCB57');
        this.line(kink, b, .053 * (1 - f), '#FFFCDF');
        this.accent(b, .13 + .6 * f, '#FFE48D');
        this.shards(b, f, '#FFF7DE', 7);
        break;
      }
      case 'ignite':
        this.line(this.offset(a, 0, .35, 0), this.offset(b, 0, .20, 0), .024 * (1 - f), '#FF8439');
        this.shards(b, f, '#FF9D43', 4);
        break;
      case 'heal':
        for (const p of cue.target === undefined || cue.target === index.heroes[cue.caster] ? [caster] : [caster, b]) {
          this.accent(p, .12 + .53 * f, '#44E895');
          for (let i = 0; i < 3; i++) {
            const angle = i * TAU / 3;
            const q = p.clone().add(new T.Vector3(.22 * Math.cos(angle), .12 + .55 * f, .22 * Math.sin(angle)));
            this.put('pixel', q, new T.Vector3(.13, .043, .043), '#80FFB4');
            this.put('pixel', q, new T.Vector3(.043, .15, .043), '#80FFB4');
          }
        }
        break;
      case 'barrier':
        this.put('hexDome', caster, new T.Vector3(.34, .22, .34), '#FFA942');
        this.accent(caster, .34, '#FFD47A');
        this.accent(caster.clone().addScaledVector(this.up, .06 + f * .14), .32 - f * .13, '#FFF0AD', 'arc', f * TAU * 2);
        break;
      case 'exhaust':
        this.line(caster.clone().addScaledVector(this.up, .22), b.clone().addScaledVector(this.up, .19), .016, '#A575B8');
        this.accent(b, .49 - .28 * f, '#9863C2');

        break;
      case 'cleanse':
        this.accent(caster, .17 + .62 * f, '#6DECF0');
        this.shards(caster, f, '#EAFFFF', 8);
        break;
      case 'teleport': {
        const tick = cue.tick + age;
        const casterIndex = index.heroes[cue.caster];
        if (casterIndex >= 0) {
          if (index.heroStatusAt(cue.caster, tick, states[casterIndex]) & B.TELEPORTING)
            this.shards(caster, f, '#FFF3D1', 4);
          break;
        }
        // Early cast-only replays omit the caster entity and any sampled channel pose.
        if (age >= 60 || SEAT_IDS.some(seat => index.statuses[seat].length > 0)) break;
        const ended = index.window(index.replay.events, cue.tick, tick).some(e =>
          (e.kind === 'channel_interrupted' && e.seatId === cue.caster && e.startedTick === cue.tick) ||
          (e.kind === 'kill' && e.victim === cue.caster) ||
          (e.kind === 'combat_proc' && e.proc === 'teleport_arrive' && e.sourceSeat === cue.caster));
        if (ended || (cue.target !== undefined && !target?.hp)) break;
        const tint = sideOf(cue.caster) === 'blue' ? '#6CEAFF' : '#FF91BB';
        this.line(b, this.offset(b, 0, 2.6, 0), .047, tint);
        this.circle(b, .48, tint);
        this.circle(b, .43, '#FFF3D1', 'arc', age * .15);
        break;
      }
    }
  }

  private cast(
    pid: string,
    a: T.Vector3,
    b: T.Vector3,
    f: number,
    palette: Palette,
    shield = false,
    radius = 0.66,
    stage = 0,
    headingYaw = 0,
    prim?: SkillPrimitiveSpecV2,
  ) {
    const { core: c, accent: light } = palette,
      above = this.lift;
    const d = this.castDelta.subVectors(b, a),
      q = this.castPoint.lerpVectors(a, b, f),
      mid = this.castMid.copy(b).add(above);
    const flatLen = Math.hypot(d.x, d.z);
    const dir = flatLen > 0.02
      ? this.scratchDir.set(d.x / flatLen, 0, d.z / flatLen)
      : this.scratchDir.set(Math.sin(headingYaw) || 1, 0, -Math.cos(headingYaw)).normalize();
    const perp = this.scratchPerp.set(-dir.z, 0, dir.x);
    const yaw = Math.atan2(-dir.z, dir.x);
    switch (pid) {
      case 'P01':
      case 'P02':
      case 'P03': {
        const trailWidth = clamp((prim?.width || 100) / 1000, .032, .115);
        const trail = Math.min(pid === 'P03' ? .72 : .46, .36 / Math.max(.01, flatLen));
        this.ribbon(a, b, Math.max(0, f - trail), f, 0.28, trailWidth, palette);
        const trackA = this.scratchA.lerpVectors(a, b, Math.max(0, f - trail));
        trackA.y += .02;
        const trackB = this.scratchB.set(q.x, q.y + 0.02, q.z);
        if (trackA.distanceToSquared(trackB) > 0.0004) {
          this.line(trackA, trackB, 0.016, palette.edge, 'aaBeam');
        }
        if (pid === 'P01') this.circle(q, 0.115, palette.edge, 'factionRing');
        const headLen = pid === 'P03' ? 0.17 : pid === 'P02' ? 0.15 : 0.135;
        const headPos = this.scratchC.set(q.x, q.y + 0.28, q.z);
        const spearRot = this.rotation.setFromUnitVectors(this.up, dir);
        this.put('crystal', headPos, this.size.set(headLen * 0.56, headLen, headLen * 0.56), light, spearRot);
        this.put('spark', headPos, this.size.setScalar(headLen * 0.5), 0xffffff);
        this.circle(headPos, headLen * 0.92, pid === 'P03' ? light : c, 'arc', yaw - 0.85);
        if (pid === 'P03') this.circle(headPos, headLen * 0.78, c, 'arc', yaw - 0.85 + Math.PI);
        break;
      }
      case 'P04':
        this.circle(b, radius, c);
        if (f < .72) this.circle(b, radius * .96 * f, c, 'disc');
        if (f > 0.72) {
          const burst = (f - 0.72) / 0.28;
          if (prim?.id === 'P04' && prim.knockupTicks) {
            this.decal('smoke', b, radius * (.7 + burst * .3), yaw, 1 - burst);
          }
          const count = Math.round(6 - 4 * (this.pressureAt?.(b.x, b.z) ?? 0));
          for (let j = 0; j < count; j++) {
            const p = b.clone(), angle = (j * TAU) / count;
            p.x += Math.cos(angle) * burst * radius;
            p.z += Math.sin(angle) * burst * radius;
            p.y += 0.09 + Math.sin(burst * Math.PI) * 0.32;
            this.put('pixel', p, this.size.set(.065, .13, .065), light);
          }
        }
        break;
      case 'P05':
        this.circle(a, radius, light);
        if (prim?.id === 'P05') this.circle(a, prim.innerRadius / 1000, c, 'factionRing');
        this.decal('blade', a, radius, yaw + f * TAU, Math.sin(f * Math.PI), light);
        break;
      case 'P06': {
        const sweep = prim?.id === 'P06' ? T.MathUtils.degToRad(prim.angleDeg) : 1.24;
        if (sweep >= TAU - .001) this.circle(a, radius, c, 'factionRing');
        else this.circle(a, radius, c, 'cone', yaw, sweep);
        if (sweep > 1.8 && sweep < Math.PI) this.decal('blade', a, radius * .85, yaw, (1 - f ** 2) * (1 - .5 * this.crowd(a)), light);
        break;
      }
      case 'P08': {
        q.copy(a).addScaledVector(dir, -radius);
        this.ribbon(a, q, Math.max(0, f - .75), f, .23, .095, palette);
        q.lerpVectors(a, q, f);
        this.circle(q, .18 + f * .11, light, 'arc', Math.atan2(dir.z, -dir.x));
        break;
      }
      case 'P07':
        mid.lerpVectors(a, flatLen > 0.02 ? b : this.scratchA.copy(a).addScaledVector(dir, radius), Math.min(1, radius / (flatLen || radius || 1)));
        this.ribbon(a, mid, Math.max(0, f - .75), f, .23, .105, palette);
        q.lerpVectors(a, mid, f);
        this.circle(q, 0.28, light, 'arc', f * TAU);
        this.circle(mid, 0.12 + 0.23 * f, c);
        break;
      case 'P09':
        this.put(
          'wall',
          this.scratchA.copy(a).addScaledVector(dir, .065).addScaledVector(this.up, 0.12),
          new T.Vector3(prim?.width ? prim.width / 1000 : .95, .24, .07),
          c,
          new T.Quaternion().setFromAxisAngle(this.up, Math.atan2(dir.x, dir.z)),
        );
        break;
      case 'P17':
        if (shield) {
          const trayHeight = Math.min(0.16, radius * 0.32);
          this.put('dome', a, this.size.set(radius, trayHeight, radius), c);
        } else {
          const count = Math.round(4 - 2 * this.crowd(a));
          for (let i = 0; i < count; i++) {
            const p = a.clone(),
              angle = (i * TAU) / count + 0.4;
            p.x += Math.cos(angle) * radius * 0.63;
            p.z += Math.sin(angle) * radius * 0.63;
            p.y += 0.13 + f * 0.38;
            this.put('pixel', p, this.size.set(.093, .033, .033), '#6BFFAB');
            this.put('pixel', p, this.size.set(.033, .104, .033), '#6BFFAB');
          }
        }
        break;
      case 'P10': {
        this.circle(b, 0.25, c);
        this.circle(b, 0.22, light, 'arc', f * TAU);
        for (let j = 0; j < 3; j++) {
          const angle = (j * TAU) / 3,
            p = b.clone().add(new T.Vector3(0.2 * Math.cos(angle), 0, 0.2 * Math.sin(angle)));
          this.line(p, p.clone().add(new T.Vector3(0, 0.31 * (1 - f), 0)), 0.018, light);
        }
        break;
      }
      case 'P11':
        this.ribbon(a, b, f < .72 ? 0 : (f - .72) * 1.9, 1, .36, f < .72 ? .018 + .025 * f : .115, palette);
        this.circle(b, 0.31 - 0.14 * f, c, 'arc', f * TAU);
        this.circle(b, 0.31 - 0.14 * f, c, 'arc', f * TAU + Math.PI);
        this.put('spark', q.copy(a).add(above), this.size.setScalar(f < .72 ? .04 + f * .15 : .04), light);
        break;
      case 'P12': {
        let prev = a.clone().add(above);
        for (let i = 1; i <= 8; i++) {
          const p = a
            .clone()
            .lerp(b, i / 8)
            .add(above);
          p.y += Math.sin(i * 5 + f * TAU) * .046;
          this.line(prev, p, .013, c);
          const link = new T.Quaternion().setFromUnitVectors(new T.Vector3(1, 0, 0), p.clone().sub(prev).normalize());
          link.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), i % 2 ? 0.45 : 1.7));
          this.put(
            'chain',
            prev.clone().lerp(p, 0.5),
            new T.Vector3(prev.distanceTo(p) * 0.53, 0.046, 0.042),
            i % 2 ? c : light,
            link,
          );
          prev = p;
        }
        break;
      }
      case 'P13': {
        const length = prim?.id === 'P13' ? prim.length / 1000 : .85;
        if (prim?.id === 'P13' && prim.ringOnLanding) {
          this.circle(b, length / 2, palette.edge, 'factionRing');
          break;
        }
        for (let i = 0; i < 5; i++) {
          const p = b.clone().addScaledVector(perp, (i - 2) * length / 5);
          p.y += 0.09 * f;
          this.put('pixel', p, this.size.set(length / 5, .13 + .14 * f, (prim?.width || 90) / 1000), c,
            this.rotation.setFromAxisAngle(this.up, Math.atan2(dir.x, dir.z)));
        }
        break;
      }
      case 'P14':
        this.decal('smoke', a, .21 + .12 * f, f, 1 - f, c);
        this.chip('afterimage', this.offset(a, 0, .21 + f * .16, 0), .14 * (1 - f), .23, .11 * (1 - f), c);
        for (let i = 0; i < 3; i++) {
          const phase = (f + i / 3) % 1;
          this.accent(a, 0.49 - phase * 0.32, c, 'arc', (i * TAU) / 3 - f * TAU);
        }
        break;
      case 'P15': {
        const length = 0.17 + 0.4 * Math.sin(f * Math.PI),
          width = 0.012 + 0.045 * (1 - f);
        for (const sign of [-1, 1]) {
          const axis = new T.Vector3(sign * length, length * 0.8, length * 0.48);
          const start = mid.clone().sub(axis),
            end = mid.clone().add(axis);
          this.line(start, end, width, c);
          this.line(start, end, width * 0.42, light);
        }
        this.circle(b, 0.18 + f * 0.38, c, 'arc', f * TAU);
        break;
      }
      case 'P16': {
        if (prim?.id === 'P16' && prim.effect.kind === 'beam') {
          const end = this.scratchA.copy(a).addScaledVector(dir, prim.range / 1000);
          this.ribbon(a, end, 0, 1, .22, Math.min(.18, prim.width / 1000), palette);
          break;
        }
        const reach = prim?.radius && prim.radius > 1 ? prim.radius / 1000 : .23;
        const fall = Math.max(0, 1 - f / 0.57);
        const star = b.clone().add(new T.Vector3(fall * 0.46, fall * 3.5, 0));
        this.line(b, b.clone().add(new T.Vector3(0, 3.5, 0)), .018 + .038 * fall, c);
        this.put('spark', star, this.size.set(.13, .29, .13), light);
        this.circle(b, reach, c, 'arc', f * TAU);
        if (!fall) {
          this.circle(b, reach * (f - .55) / .45, light);
          this.circle(b, reach * (f - .55) / .6, c, 'disc');
        }
        break;
      }
      case 'P18':
        this.accent(a, .21 + .14 * f, c, 'arc', f * TAU);
        this.accent(a, .21 + .14 * f, light, 'arc', f * TAU + Math.PI);
        this.chip('spark', this.offset(a, 0, .28 + f * .12, 0), .035, .08, .035, light);
        break;
      case 'P19':
        this.circle(b, radius, palette.edge, 'factionRing');
        this.circle(b, radius, c, 'disc');
        break;
      case 'P20': {
        const rushReach = prim?.id === 'P20' ? prim.range / 1000 : 0.78;
        const endB = flatLen > 0.04 ? this.scratchA.copy(b) : this.scratchA.copy(a).addScaledVector(dir, rushReach);
        const r = radius;
        const travel = prim?.id === 'P20' ? prim.dashTicks / (prim.dashTicks + 7) : .42;
        const rush = Math.min(1, f / travel);
        this.ribbon(a, endB, Math.max(0, rush - 0.85), Math.max(0.08, rush), 0.24, 0.16, palette);
        const head = this.scratchB.lerpVectors(a, endB, rush);
        this.circle(head, r * 0.62, light, 'slamArc', yaw - 1.275);
        for (const side of [-1, 1]) {
          const wakeStart = this.scratchC.copy(head).addScaledVector(dir, 0.1).addScaledVector(this.up, 0.12);
          const wakeWing = wakeStart.clone().addScaledVector(dir, -0.34).addScaledVector(perp, side * r * 0.68);
          this.line(wakeStart, wakeWing, 0.026 * (1 - 0.45 * f), side > 0 ? light : c, 'aaBeam');
        }
        this.circle(endB, r, c);
        if (f < travel) break;
        const slamF = (f - travel) / (1 - travel);
        this.circle(endB, r * (.34 + .66 * slamF), light, 'shockwave');
        this.circle(endB, r * 0.58 * (1 - 0.35 * f), c, 'disc');
        for (let i = 0; i < 7; i++) {
          const ang = (i * TAU) / 7 + 0.25;
          const spread = r * (0.28 + 0.58 * slamF);
          const shard = this.scratchC.set(
            endB.x + Math.cos(ang) * spread,
            endB.y + 0.08 + Math.sin(Math.min(1, slamF) * Math.PI) * (0.38 + 0.12 * (i % 2)),
            endB.z + Math.sin(ang) * spread,
          );
          const sz = (0.048 + 0.015 * (i % 3)) * (1 - 0.55 * f);
          this.put(i % 2 ? 'crystal' : 'pixel', shard, this.size.set(sz, sz * 2.4, sz), i % 2 ? light : c,
            this.rotation.setFromEuler(this.euler.set(0.42 * Math.sin(ang), ang, -0.42 * Math.cos(ang))));
        }
        break;
      }
      case 'P21': {
        const r = radius;
        this.circle(b, r, palette.edge, 'factionRing');
        this.circle(b, r * (0.24 + 0.1 * Math.sin(f * Math.PI)), c, 'disc');
        for (let i = 0; i < 3; i++) {
          const phase = (f * 1.55 + i / 3) % 1;
          const ringPos = this.scratchA.set(b.x, b.y + 0.03 + phase * 0.14, b.z);
          this.circle(ringPos, r * (1 - 0.78 * phase), i % 2 ? light : c);
        }
        for (let arm = 0; arm < 6; arm++) {
          for (let seg = 0; seg < 3; seg++) {
            const u0 = (seg + f * 0.85) / 3.85,
              u1 = (seg + 1 + f * 0.85) / 3.85;
            const a0 = (arm * TAU) / 6 + u0 * 1.35 - f * 2.4,
              a1 = (arm * TAU) / 6 + u1 * 1.35 - f * 2.4;
            const r0 = r * (1 - 0.84 * u0),
              r1 = r * (1 - 0.84 * u1);
            const p0 = this.scratchA.set(b.x + Math.cos(a0) * r0, b.y + 0.05 + u0 * 0.14, b.z + Math.sin(a0) * r0);
            const p1 = this.scratchB.set(b.x + Math.cos(a1) * r1, b.y + 0.05 + u1 * 0.14, b.z + Math.sin(a1) * r1);
            this.line(p0, p1, 0.022 * (1 - 0.3 * u0), arm % 2 ? light : c, 'aaBeam');
          }
          const moteAngle = (arm * TAU) / 6 - f * 2.8;
          const moteR = r * (1 - 0.82 * f);
          this.put('spark', this.scratchC.set(b.x + Math.cos(moteAngle) * moteR, b.y + 0.14, b.z + Math.sin(moteAngle) * moteR),
            this.size.setScalar(0.048), light);
        }
        break;
      }
      case 'P22': {
        for (let ring = 0; ring < 3; ring++) {
          const r = 0.2 + ring * 0.085;
          this.accent(b, r, ring % 2 ? light : c);
          this.accent(this.scratchA.set(b.x, b.y + 0.02 + ring * 0.02, b.z), r * 0.96, light, 'arc', f * TAU + (ring * TAU) / 3);
          const boltAngle = (ring * TAU) / 3 + f * 1.8;
          const boltPos = this.scratchB.set(b.x + Math.cos(boltAngle) * 0.26, b.y + 0.16 + 0.08 * Math.sin(f * Math.PI), b.z + Math.sin(boltAngle) * 0.26);
          this.put('crystal', boltPos, this.size.set(0.042, 0.14, 0.042), ring === 2 ? 0xffffff : light);
        }
        const burstF = f > 0.45 ? (f - 0.45) / 0.55 : f * 0.5;
        this.accent(b, 0.18 + 0.46 * burstF, light, 'shockwave');
        for (let j = 0; j < 6; j++) {
          const ang = (j * TAU) / 6 + burstF;
          const sparkPos = this.scratchC.set(b.x + Math.cos(ang) * (0.14 + 0.3 * burstF), b.y + 0.12 + 0.24 * Math.sin(burstF * Math.PI), b.z + Math.sin(ang) * (0.14 + 0.3 * burstF));
          this.put('spark', sparkPos, this.size.setScalar(0.045 * (1 - 0.5 * f)), j % 2 ? 0xffffff : c);
        }
        break;
      }
      case 'P23': {
        if (prim?.id === 'P23' && prim.followup.kind === 'detonate') {
          const detCenter = this.scratchA.copy(b);
          const detR = prim.followup.radius / 1000;
          if (flatLen > 0.08) {
            this.line(
              this.scratchB.set(a.x, a.y + 0.22, a.z),
              this.scratchC.set(detCenter.x, detCenter.y + 0.18, detCenter.z),
              0.018 * (1 - 0.55 * f),
              light,
              'aaBeam',
            );
          }
          this.circle(detCenter, detR * (0.35 + 0.65 * f), light, 'shockwave');
          this.circle(detCenter, detR * (0.28 + 0.68 * f), c);
          this.circle(detCenter, detR * 0.72 * (1 - 0.45 * f), c, 'disc');
          for (let i = 0; i < 6; i++) {
            const ang = (i * TAU) / 6 + f * 1.2;
            const sp = this.scratchB.set(
              detCenter.x + Math.cos(ang) * detR * (0.22 + 0.65 * f),
              detCenter.y + 0.14 + 0.26 * Math.sin(f * Math.PI),
              detCenter.z + Math.sin(ang) * detR * (0.22 + 0.65 * f),
            );
            this.put(i % 2 ? 'crystal' : 'spark', sp, this.size.setScalar(0.052 * (1 - 0.5 * f)), i % 2 ? 0xffffff : light);
          }
          break;
        }
        const endB = flatLen > 0.04 ? this.scratchA.copy(b) : this.scratchA.copy(a).addScaledVector(dir, 0.72);
        const tail = clamp(f - 0.58, 0, 0.84);
        const head = Math.min(1, Math.max(0.14, f * 1.48));
        this.ribbon(a, endB, tail, head, 0.25, 0.09, palette);
        for (const side of [-1, 1]) {
          const s0 = this.scratchB.lerpVectors(a, endB, tail).addScaledVector(perp, side * 0.085).addScaledVector(this.up, 0.26);
          const s1 = this.scratchC.lerpVectors(a, endB, head).addScaledVector(perp, side * 0.085).addScaledVector(this.up, 0.26);
          this.line(s0, s1, 0.024, side > 0 ? light : c);
        }
        this.circle(endB, 0.19 + 0.42 * f, light);
        this.circle(endB, 0.15 + 0.35 * f, c, 'shockwave');
        for (let i = 0; i < 4; i++) {
          const ang = (i * TAU) / 4 + 0.4;
          const sp = this.scratchB.set(endB.x + Math.cos(ang) * (0.12 + 0.2 * f), endB.y + 0.18, endB.z + Math.sin(ang) * (0.12 + 0.2 * f));
          this.put('spark', sp, this.size.setScalar(0.052 * (1 - 0.55 * f)), light);
        }
        break;
      }
      case 'P24': {
        const cycle = prim?.id === 'P24' ? prim : undefined;
        const st = cycle?.stages[stage % cycle.stages.length];
        const geom = st?.geometry;
        const baseReach = geom
          ? 'range' in geom ? geom.range / 1000 : geom.radius / 1000
          : Math.max(0.55, radius);
        if (geom?.shape === 'line' || (!geom && stage === 0)) {
          const halfW = geom?.shape === 'line' ? geom.width / 2000 : 0.12;
          const tip = this.scratchA.copy(a).addScaledVector(dir, baseReach);
          this.ribbon(a, tip, 0, Math.min(1, Math.max(0.2, f * 1.45)), 0.24, Math.max(0.095, halfW * 0.92), palette);
          const arcCenter = this.scratchB.copy(a).addScaledVector(dir, baseReach * 0.48).addScaledVector(this.up, 0.16);
          this.circle(arcCenter, Math.max(0.26, baseReach * 0.42), c, 'arc', yaw - 0.85);
          this.circle(tip, Math.max(0.17, halfW * 1.25), light);
          this.circle(tip, Math.max(0.14, halfW * 1.05), 0xff5468, 'disc');
          this.put('crystal', this.scratchC.set(tip.x, tip.y + 0.24, tip.z), this.size.set(0.058, 0.15, 0.058), 0xffffff,
            this.rotation.setFromUnitVectors(this.up, dir));
        } else if (geom?.shape === 'ring') {
          this.circle(a, baseReach, c);
          this.circle(a, geom.innerRadius / 1000, light, 'factionRing');
        } else if (geom?.shape === 'cone' || (!geom && stage === 1)) {
          const sweep = T.MathUtils.degToRad(geom?.shape === 'cone' ? geom.angleDeg : 95);
          this.circle(a, baseReach, c, 'cone', yaw, sweep);
          this.decal('blade', a, baseReach, yaw, 1 - f, light);
        } else {
          const offset = geom?.shape === 'circle' ? (geom.forwardOffset ?? 0) / 1000 : 0.28;
          const slamPos = flatLen > 0.08 && !geom
            ? this.scratchA.lerpVectors(a, b, 0.55)
            : this.scratchA.copy(a).addScaledVector(dir, offset);
          const slamR = baseReach;
          this.circle(slamPos, slamR * 0.86, c, 'disc');
          this.circle(slamPos, slamR, light);
          this.circle(slamPos, slamR * f, 0xff4d64, 'shockwave');
          this.line(slamPos, this.scratchC.set(slamPos.x, slamPos.y + 0.72 * (1 - 0.45 * f), slamPos.z), 0.044 * (1 - 0.5 * f), light);
          for (let i = 0; i < 8; i++) {
            const ang = (i * TAU) / 8 + f * 0.9;
            const sh = this.scratchC.set(
              slamPos.x + Math.cos(ang) * slamR * (0.32 + 0.58 * f),
              slamPos.y + 0.1 + Math.sin(f * Math.PI) * (0.42 + 0.12 * (i % 2)),
              slamPos.z + Math.sin(ang) * slamR * (0.32 + 0.58 * f),
            );
            const sz = 0.052 * (1 - 0.55 * f);
            this.put(i % 2 ? 'crystal' : 'spark', sh, this.size.set(sz, sz * 2.5, sz), i % 2 ? light : 0xff6b7a);
          }
        }
        break;
      }
      case 'P25': {
        const kb = prim?.id === 'P25' ? prim.knockbackDistance / 1000 : .475;
        const hit = this.scratchA.copy(a).addScaledVector(dir, Math.min(flatLen, radius || (prim?.range ?? 0) / 1000));
        const end = this.scratchB.copy(hit).addScaledVector(dir, kb);
        this.ribbon(hit, end, Math.max(0, f - .55), Math.min(1, .18 + f), .16, .065, palette);
        const head = this.scratchC.lerpVectors(hit, end, f).addScaledVector(this.up, .16);
        this.put('crystal', head, this.size.set(.042, .084, .042), light, this.rotation.setFromUnitVectors(this.up, dir));
        this.decal('blade', hit, Math.min(.42, kb), yaw, 1 - f, light);
        break;
      }
      case 'P26': {
        const targetPos = flatLen > 0.04 ? this.scratchA.copy(b) : this.scratchA.copy(a).addScaledVector(dir, 0.65);
        const airCenter = this.scratchB.set(targetPos.x, targetPos.y + 0.55, targetPos.z);
        this.circle(a, 0.22 + 0.18 * f, palette.edge, 'factionRing');
        this.line(
          this.scratchC.set(a.x, a.y + 0.24, a.z),
          airCenter,
          0.03 * Math.max(0.22, 1 - f * 0.78),
          light,
        );
        this.ribbon(a, targetPos, Math.min(0.68, f * 0.82), 1, 0.42, 0.085 * (1 - 0.45 * f), palette);
        this.circle(targetPos, 0.34, palette.edge, 'factionRing');
        const span = 0.42 + 0.15 * Math.sin(f * Math.PI);
        for (let i = 0; i < 3; i++) {
          const ang = (i * Math.PI) / 3 + f * 2.2;
          const tilt = (i - 1) * 0.16;
          const s0 = this.scratchC.set(airCenter.x - Math.cos(ang) * span, airCenter.y - tilt, airCenter.z - Math.sin(ang) * span);
          const s1 = this.point.set(airCenter.x + Math.cos(ang) * span, airCenter.y + tilt, airCenter.z + Math.sin(ang) * span);
          this.line(s0, s1, 0.032 * (1 - 0.35 * f), c);
          this.line(s0, s1, 0.014, 0xffffff);
        }
        this.circle(airCenter, 0.38, light, 'arc', f * TAU * 2);
        this.circle(this.scratchC.set(airCenter.x, airCenter.y + 0.09, airCenter.z), 0.33, c, 'arc', -f * TAU * 2 + Math.PI);
        break;
      }
      case 'P27': {
        // Movement is already carried by the recorded companion or its line shot.
        const depPos = b;
        this.circle(depPos, 0.35, palette.edge, 'factionRing');
        this.circle(depPos, 0.27 + 0.04 * Math.sin(f * TAU), c);
        this.circle(depPos, 0.24, c, 'disc');
        this.circle(depPos, 0.29, light, 'arc', f * TAU);
        this.circle(depPos, 0.29, light, 'arc', f * TAU + Math.PI);
        for (let i = 0; i < 4; i++) {
          const ang = (i * TAU) / 4 + f * 0.8;
          const beacon = this.scratchC.set(depPos.x + Math.cos(ang) * 0.27, depPos.y + 0.12, depPos.z + Math.sin(ang) * 0.27);
          this.put('spark', beacon, this.size.setScalar(0.042), light);
        }
        break;
      }
      case 'P28': {
        this.decal('sigil', a, .46 + .055 * Math.sin(f * Math.PI), f * .65, 1 - f ** 2, light);
        this.put('hexDome', a, this.size.set(.32, .49 * (1 - f), .32), c);
        for (let j = 0; j < 3; j++) {
          const rise = (f * 1.8 + j / 3) % 1;
          const ang = (j * TAU) / 3 + rise * 2.6;
          const mote = this.scratchC.set(a.x + Math.cos(ang) * 0.32 * (1 - 0.3 * rise), a.y + 0.1 + rise * 0.9, a.z + Math.sin(ang) * 0.32 * (1 - 0.3 * rise));
          this.put(j % 2 ? 'crystal' : 'spark', mote, this.size.set(0.044, 0.11, 0.044), j % 2 ? light : 0xffffff);
        }
        break;
      }
      case 'P29': {
        // An on-hit enhancement is not a cleave. Keep its cue on the wielder.
        for (let i = 0; i < 3; i++) {
          const ang = (i * TAU) / 3 + f;
          const sp = this.scratchC.set(a.x + Math.cos(ang) * .19, a.y + .16 + f * .21, a.z + Math.sin(ang) * .19);
          this.put('spark', sp, this.size.set(.026, .058, .026), light);
        }
        break;
      }
      case 'P30': {
        const brandB = flatLen > 0.04 ? this.scratchA.copy(b) : this.scratchA.copy(a).addScaledVector(dir, 0.58);
        const pulse = (.35 + .045 * Math.sin(f * TAU * 3)) * (1 - .42 * this.crowd(brandB));
        this.accent(brandB, pulse, c);
        this.accent(brandB, pulse * 0.86, c, 'disc');
        for (let i = 0; i < 6; i++) {
          const a0 = (i * TAU) / 6 + f * 0.6,
            a1 = ((i + 1) * TAU) / 6 + f * 0.6;
          const h0 = this.scratchB.set(brandB.x + Math.cos(a0) * pulse * 1.04, brandB.y + 0.02, brandB.z + Math.sin(a0) * pulse * 1.04);
          const h1 = this.scratchC.set(brandB.x + Math.cos(a1) * pulse * 1.04, brandB.y + 0.02, brandB.z + Math.sin(a1) * pulse * 1.04);
          this.line(h0, h1, 0.018, i % 2 ? light : c, 'aaBeam');
        }
        const slashSpan = 0.3 + 0.24 * Math.sin(f * Math.PI);
        for (const ang of [Math.PI / 4, -Math.PI / 4]) {
          const g0 = this.scratchB.set(brandB.x - Math.cos(ang) * pulse * 0.92, brandB.y + 0.025, brandB.z - Math.sin(ang) * pulse * 0.92);
          const g1 = this.scratchC.set(brandB.x + Math.cos(ang) * pulse * 0.92, brandB.y + 0.025, brandB.z + Math.sin(ang) * pulse * 0.92);
          this.line(g0, g1, 0.022, c, 'aaBeam');
          const x0 = this.scratchB.set(brandB.x - Math.cos(ang) * slashSpan, brandB.y + 0.24, brandB.z - Math.sin(ang) * slashSpan);
          const x1 = this.scratchC.set(brandB.x + Math.cos(ang) * slashSpan, brandB.y + 0.24, brandB.z + Math.sin(ang) * slashSpan);
          this.line(x0, x1, 0.036 * (1 - 0.35 * f), c);
          this.line(x0, x1, 0.015, light);
        }
        const popF = f > 0.5 ? (f - 0.5) / 0.5 : f * 0.4;
        this.accent(brandB, 0.2 + 0.42 * popF, light, 'shockwave');
        for (let j = 0; j < 6; j++) {
          const ang = (j * TAU) / 6 + 0.52;
          const sh = this.scratchC.set(brandB.x + Math.cos(ang) * (0.14 + 0.28 * popF), brandB.y + 0.14 + 0.22 * popF, brandB.z + Math.sin(ang) * (0.14 + 0.28 * popF));
          this.put('crystal', sh, this.size.set(0.042, 0.12, 0.042), j % 2 ? light : c);
        }
        break;
      }
    }
  }
  private readonly brush: FxBrush = {
    line: (a, b, w, c) => this.line(a, b, w, c),
    ring: (p, r, c, shape, yaw, sweep) => this.circle(p, r, c, shape, yaw, sweep),
    chip: (shape, p, x, y, z, c, yaw = 0) =>
      this.put(shape, p, this.size.set(x, y, z), c, this.rotation.setFromEuler(this.euler.set(-0.65, yaw, 0.25))),
  };
  private materialBurst(
    p: T.Vector3,
    f: number,
    theme: VfxTheme,
    blocked = false,
    scale = 1,
    direction?: number,
  ) {
    const def = elementThemes[theme],
      color = blocked ? 0xc9fcff : def.accent;
    const pressure = blocked ? 0 : this.pressureAt?.(p.x, p.z) ?? 0;
    f *= 1 + pressure;
    if (f >= 1) return;
    const r = (.22 + .27 * f) * scale;
    if (theme === 'frost_shard' && !blocked) {
      this.decal('ice', this.scratchC.set(p.x, p.y - .14, p.z), r * 1.42, direction ?? 0, 1 - f ** 2);
    } else if ((theme === 'flame_burst' || theme === 'spirit_flame') && !blocked) {
      this.decal('flame', p, r, .15 * Math.sin(f * TAU), 1 - f, theme === 'spirit_flame' ? 0xffbfed : 0xffffff);
    } else if ((theme === 'stone_quake' || theme === 'gunpowder_shot') && !blocked) {
      this.decal('smoke', p, r, direction ?? 0, 1 - f);
    } else if (pressure < .55 || blocked) {
      this.circle(p, (0.07 + f * def.spread) * scale, color, 'shockwave');
    }
    if (direction !== undefined && !blocked) {
      if (theme === 'wind_steel' || theme === 'shadow_blade' || theme === 'heavy_blood')
        this.decal('blade', p, r, direction + (f - .5) * .8, 1 - f, color);
      for (const offset of [-0.42, 0, 0.42]) {
        const ang = direction + offset;
        const s0 = this.scratchA.set(p.x + Math.cos(ang) * 0.05, p.y + 0.04, p.z - Math.sin(ang) * 0.05);
        const s1 = this.scratchB.set(
          p.x + Math.cos(ang) * (0.16 + 0.28 * f) * scale,
          p.y + 0.06 + 0.1 * (1 - f),
          p.z - Math.sin(ang) * (0.16 + 0.28 * f) * scale,
        );
        this.line(s0, s1, 0.02 * (1 - 0.65 * f) * scale, offset === 0 ? 0xffffff : color, 'aaBeam');
      }
    }
    const count = blocked ? 11 : Math.max(2, Math.round(def.count * (.78 - .58 * pressure)));
    for (let j = 0; j < count; j++) {
      const angle = direction !== undefined && !blocked
        ? -direction + ((j / Math.max(1, count - 1)) - 0.5) * 2.15
        : j * 2.39996;
      const r = (0.06 + f * def.spread) * (1 + 0.17 * (j % 3)) * scale;
      const q = this.castPoint.set(
        p.x + Math.cos(angle) * r,
        p.y + 0.02 + 4 * f * (1 - f) * (def.rise + 0.04 * (j % 3)) * scale,
        p.z + Math.sin(angle) * r,
      );
      const size = (0.035 + 0.016 * (j % 3)) * (1 - 0.84 * f) * scale;
      this.brush.chip(
        blocked ? 'crystal' : def.particle,
        q,
        size,
        size * (blocked ? 2.8 : 1.6),
        size * 0.65,
        j % 2 ? color : def.core,
        angle + f * 3,
      );
    }
  }
  private scorch(position: Vec2, age: number, life: number, radius: number) {
    if (age < 0 || age >= life) return;
    // A white multiplier restores the original terrain independently under each fading mark.
    this.ashTint.lerpColors(this.ash, this.paper, T.MathUtils.smoothstep(age, 0, life));
    this.circle(vec(position, -.035, this.point), radius, this.ashTint, 'scorch');
  }
  private combatCues(index: ReplayIndex) {
    if (this.contacts?.index !== index) this.contacts = { index, cues: new CombatCues(index) };
    return this.contacts.cues;
  }
  private castMarks(index: ReplayIndex, cast: Cast, skill: ActiveSkill, spell: string, cues?: CombatCues) {
    const cached = this.marks.get(cast);
    if (cached?.skill === skill) return cached.marks;
    const marks: ScorchMark[] = blastAreas(index, cast, skill, spell).map(({ position, tick, radius }) =>
      ({ position, tick, life: 40, radius: radius / RIFT_MAP_SPEC.unitsPerMeter }));
    if (cast.slot === 'R' && !marks.length) {
      // CombatCues attributes hero contact to casts in the preceding nine ticks.
      // Resolve the complete window once, so seeking straight into the aftermath gives the same craters.
      if (index.heroes[cast.seatId] >= 0) {
        for (const hit of (cues ?? this.combatCues(index)).recent(Math.min(cast.tick + 9, index.replay.header.durationTicks))) {
          if (hit.ultimate && hit.source === cast.position && hit.tick >= cast.tick)
            marks.push({ position: hit.position, tick: hit.tick, life: 46, radius: .49 });
        }
      }
    }
    this.marks.set(cast, { skill, marks });
    return marks;
  }
  private nearest(frame: States, source: ReplayFrameState, candidates: readonly number[], range: number, bodies: readonly Entity[]) {
    let nearest = -1, best = Infinity;
    for (const i of candidates) {
      const s = frame[i]!, dx = s.x - source.x, dy = s.y - source.y, d2 = dx * dx + dy * dy;
      const reach = range + (targetRadius[bodies[i]!.kind] ?? 0);
      if (d2 > reach * reach || d2 >= best) continue;
      nearest = i; best = d2;
    }
    return nearest;
  }
  private minionBolt(a: T.Vector3, b: T.Vector3, phase: number, siege: boolean, side: Side) {
    const arc = siege ? .16 : .07;
    this.point.lerpVectors(a, b, phase);
    this.point.y += 4 * arc * phase * (1 - phase);
    this.forward.subVectors(b, a);
    this.forward.y += 4 * arc * (1 - 2 * phase);
    this.rotation.setFromUnitVectors(this.up, this.forward.normalize());
    const width = siege ? .032 : .016;
    this.put('minionBolt', this.point, this.size.set(width, siege ? .10 : .062, width), factions[side].edge, this.rotation);
  }
  private monsterAttack(kind: Extract<Entity, { kind: 'monster' }>['monsterKind'], a: T.Vector3, b: T.Vector3,
    phase: number, element?: DragonElement) {
    const dx = b.x - a.x, dz = b.z - a.z, distance = Math.hypot(dx, dz);
    const angle = Math.atan2(-dz, dx);
    if (kind === 'voidgrubs') {
      const radius = .12 + .10 * phase;
      this.circle(b, radius, 0xe4a9ff, 'slamArc', angle - .8);
      this.circle(b, radius * .8, 0x955cce, 'slamArc', angle + Math.PI - .8);
    } else if (kind === 'herald') {
      this.circle(a, .20 + phase * Math.max(.65, distance), 0xe8ad8a, 'slamArc', angle - 1.275);
      this.circle(a, .14 + phase * Math.max(.48, distance * .78), 0xbc8ad4, 'slamArc', angle - 1.275);
    } else if (kind === 'baron') {
      this.circle(b, .20 + phase * .20, 0x813dd3, 'corruptionPool');
      this.circle(b, .12 + ((phase + .5) % 1) * .23, 0xc978ff, 'corruptionPool');
      a.y += 1.02;
      this.point.lerpVectors(a, b, phase);
      this.point.y += Math.sin(Math.PI * phase) * .32;
      this.put('voidSpit', this.point, this.size.set(.075, .10, .075), 0xb55df5);
    } else {
      const color = kind === 'elder_dragon' ? 0xc8dfff : elementColors[element ?? 'infernal'];
      this.circle(a, Math.max(.38, distance), color, 'cone', angle);
      this.circle(b, .18 + phase * .18, color, 'ring');
      this.circle(b, .28 + .06 * phase, this.ashTint.lerpColors(this.ash, this.paper, phase * .65), 'scorch');
      const inverse = distance ? 1 / distance : 0;
      const ux = distance ? dx * inverse : Math.sin(angle), uz = distance ? dz * inverse : Math.cos(angle);
      // Start at the jaw. Against a melee target the plume follows through past the footprint,
      // while the impact ring and scorch above stay on the actual target.
      a.x += ux * .64; a.z += uz * .64; a.y += kind === 'elder_dragon' ? .91 : .84;
      const reach = Math.max(.68, distance - .44);
      b.set(a.x + ux * reach, b.y + .10, a.z + uz * reach);
      this.forward.subVectors(a, b);
      const length = this.forward.length(), width = .15 + .055 * Math.sin(phase * Math.PI);
      this.put('breathPlume', this.point.lerpVectors(a, b, .5), this.size.set(width, length, width), color,
        this.rotation.setFromUnitVectors(this.up, this.forward.normalize()));
      for (let i = 0; i < 9; i++) {
        const f = (phase + i * .37) % 1, spread = (i % 3 - 1) * .20 * f;
        this.point.lerpVectors(a, b, f);
        this.point.x -= uz * spread;
        this.point.z += ux * spread;
        this.point.y += .09 * Math.sin(f * Math.PI);
        this.put('dragonBreath', this.point, this.size.setScalar(.033 + f * .037), i % 3 ? color : 0xffedc6);
      }
    }
  }
  private living(index: ReplayIndex, t: number, drawn: States, boons: ReplayIndex['boons'], view?: LivingView) {
    const frame = view?.frame ?? drawn, entities = index.replay.entities;
    let turretShots = view?.turretShots;
    this.units.blue.length = this.units.red.length = this.attackers.length = 0;
    this.monsterTargets.forEach(markPreviousTarget);
    for (const i of index.entitiesInFrame(frame)) {
      const s = frame[i], e = entities[i];
      if (!s?.hp || s.pose === 'dead' || !e) continue;
      const site = e.kind === 'structure' ? sites.get(e.id) : undefined;
      const side = e.kind === 'hero' ? sideOf(e.seatId) : e.kind === 'minion' ? e.side :
        e.kind === 'summon' ? sideOf(e.owner) : site?.side;
      if (side) this.units[side].push(i);
      if (site?.kind === 'turret' || (e.kind === 'minion' && s.pose === 'attack' && (e.minionKind === 'siege' || e.minionKind === 'ranged')) ||
        (e.kind === 'monster' && isEpicMonster(e.monsterKind))) this.attackers.push(i);
    }
    for (const i of this.attackers) {
      const e = entities[i]!, s = frame[i]!, source = drawn[i] ?? s, p = world(source, this.start);
      if (view && !view.visible(p.x, p.z)) continue;
      if (e.kind === 'minion' && (e.minionKind === 'ranged' || e.minionKind === 'siege')) {
        const siege = e.minionKind === 'siege', side = e.side === 'blue' ? 'red' : 'blue';
        const empowered = boons.some(boon => {
          if (boon.kind !== 'baron' || sideOf(boon.seat) !== e.side || t < boon.start || t >= boon.end) return false;
          const h = frame[index.heroes[boon.seat]];
          return h?.hp && (h.x - s.x) ** 2 + (h.y - s.y) ** 2 < 1350 ** 2;
        });
        const reach = damageLedgers.has(index.replay) ? waveReach[e.minionKind] : (siege ? 490 : 440) + (empowered ? 75 : 0);
        const j = this.nearest(frame, s, this.units[side], reach, entities);
        if (j < 0) continue;
        this.minionBolt(vec(source, .12, this.start), vec(drawn[j] ?? frame[j]!, .14, this.end),
          ((t + i * 3) % 10) / 10, siege, e.side);
      } else if (e.kind === 'structure') {
        turretShots ??= (view?.cues ?? this.combatCues(index)).sample(t).turretShots;
        const shot = turretShots.get(i), side = sites.get(e.id)!.side;
        let j = shot?.target ?? -1;
        if (!shot && s.pose === 'attack') {
          let best = Infinity;
          for (const id of this.units[side === 'blue' ? 'red' : 'blue']) {
            if (!turretTargetSide(entities[id]!)) continue;
            const distance = alignedTurretDistance2(s, frame[id]!);
            if (distance < best) { j = id; best = distance; }
          }
        }
        const target = frame[j];
        if (!target?.hp || target.pose === 'dead' || !inTurretRange(s, target) ||
            (shot && (t >= shot.endTick || (shot.attackPose && s.pose !== 'attack')))) continue;
        const crystal = view?.crystals.get(i);
        if (crystal) crystal.getWorldPosition(this.start);
        else vec(source, .78, this.start);
        const hero = entities[j]!.kind === 'hero', aim = drawn[j] ?? target;
        vec(aim, hero ? .22 : .13, this.end);
        this.line(this.start, this.end, hero ? .018 : .006, hero ? 0xff4757 : 0xffb85c, 'turretLaser');
        if (shot && t - shot.tick < 6) {
          const age = t - shot.tick, phase = Math.min(1, (age + 1) / 6);
          this.faction = side;
          this.line(this.caster.lerpVectors(this.start, this.end, Math.max(0, phase - .38)),
            this.castPoint.lerpVectors(this.start, this.end, phase), hero ? .042 : .016, hero ? 0xffe5a6 : factions[side].edge);
          if (hero) this.accent(vec(aim), .3 + age * .006, age % 5 < 3 ? 0xff364e : 0xffa28e);
          this.faction = undefined;
        }
      } else if (e.kind === 'monster') {
        const j = epicAttackTarget(index, t, frame, i, view?.cues ?? this.combatCues(index));
        if (j < 0) continue;
        const explicit = s.pose === 'attack' || s.pose === 'cast', cycle = (t + i * 3) % 24;
        this.monsterTargets.set(i, j);
        if (!explicit && cycle < 8) continue;
        this.monsterAttack(e.monsterKind, vec(source, 0, this.start), vec(drawn[j] ?? frame[j]!, 0, this.end),
          explicit ? ((t + i * 3) % 20) / 20 : (cycle - 8) / 16,
          e.monsterKind === 'elemental_dragon' ? dragonElementAt(index, t) : undefined);
      }
    }
    this.monsterTargets.forEach(dropInactiveTarget);
  }
  private nexusBurst(origin: Vec2, faction: Side, seconds: number) {
    const f = seconds / 1.85;
    if (f < 0 || f >= 1) return;
    const base = vec(origin, 0, this.start), color = faction === 'blue' ? '#76DAFF' : '#FF789F';
    const spread = 1 - (1 - f) ** 2;
    const mat = this.mesh.shockwave!.material as T.MeshBasicMaterial;
    mat.opacity = Math.max(0, 1 - f * f);
    this.circle(base, 0.32 + 2.65 * spread, '#FFDE85', 'shockwave');
    this.circle(base, 0.21 + 2.35 * spread, color, 'shockwave');
    for (let i = 0; i < 42; i++) {
      const angle = i * 2.39996, reach = spread * (0.85 + (i % 7) * 0.28);
      const pos = this.point.set(base.x + Math.cos(angle) * reach,
        base.y + .08 + .78 * (1 - f) + 4 * f * (1 - f) * (.70 + (i % 5) * .23),
        base.z + Math.sin(angle) * reach);
      const size = (0.061 + (i % 4) * 0.025) * (1 - f * f);
      const turn = this.rotation.setFromEuler(this.euler.set(angle + f * 5, angle, f * 4));
      this.put(i % 5 ? 'crystal' : 'pixel', pos, this.size.set(size, size * 1.94, size * .72),
        i % 4 ? color : '#FFF1AA', turn);
    }
  }
  update(
    index: ReplayIndex,
    t: number,
    states: (ReplayFrameState | undefined)[],
    champions: Record<SeatId, ChampionProfile>,
    hits: ReturnType<CombatCues['recent']>,
    boons: ReplayIndex['boons'],
    finale?: { position: Vec2; side: Side; seconds: number },
    summoners?: readonly SummonerCue[],
    view?: LivingView,
  ) {
    for (const mesh of this.batches) mesh.count = 0;
    const heat = clamp(view?.combatHeat ?? 0, 0, 1);
    this.pressureAt = finale ? undefined : view?.pressureAt;
    this.projection = finale ? undefined : view?.projection;
    this.counts.fill(0);
    this.sharedRings.clear();
    this.layer = Layer.Ambient;
    this.castFade = this.castScale = 1;
    const ducking = vfxHeatDucking(heat);
    (this.mesh.minionBolt!.material as T.MeshBasicMaterial).opacity =
      this.baseOpacity.minionBolt! * ducking.minionOpacityScale;
    (this.mesh.aaBolt!.material as T.MeshBasicMaterial).opacity = .96 - .18 * ducking.duck;
    for (const aaId of ['aaBeam', 'aaSpark'] as const) {
      (this.mesh[aaId]!.material as T.MeshBasicMaterial).opacity =
        this.baseOpacity[aaId]! * ducking.aaOpacityScale;
    }
    (this.mesh.scorch!.material as T.MeshBasicMaterial).opacity =
      this.baseOpacity.scorch! * ducking.scorchOpacityScale;
    for (const id of [
      'disc', 'cone', 'dome', 'hexDome', 'wall',
      'beam', 'rimRibbon', 'ribbonSpine', 'crystal', 'pixel', 'voidSpit', 'afterimage',
    ] as const) {
      const base = this.baseOpacity[id]!;
      (this.mesh[id]!.material as T.MeshBasicMaterial).opacity =
        heat > 0 ? base * ducking.volumetricOpacityScale : base;
    }
    (this.mesh.shockwave!.material as T.MeshBasicMaterial).opacity =
      this.baseOpacity.shockwave ?? coreOpacity;
    this.faction = undefined;
    if (finale) this.nexusBurst(finale.position, finale.side, finale.seconds);
    if (finale && finale.seconds >= .42) {
      this.monsterTargets.clear();
      return this.flush();
    }
    this.procEffects(index, t, states);
    this.living(index, t, states, boons, view);
    for (const i of index.entitiesInFrame(states)) {
      const companion = index.companions.get(i), pos = states[i];
      if (!pos?.hp || pos.pose === 'dead' || (companion?.variant !== 'brush' && companion?.variant !== 'spell_shard')) continue;
      const center = vec(pos);
      if (view?.visible && !view.visible(center.x, center.z)) continue;
      if (companion.variant === 'brush') {
        const radius = (companion.radius ?? 190) / 1000;
        for (let blade = 0; blade < 22; blade++) {
          const angle = blade * 2.39996, spread = radius * Math.sqrt((blade + .5) / 22);
          const base = this.scratchA.set(center.x + Math.cos(angle) * spread, center.y, center.z + Math.sin(angle) * spread);
          const tip = this.scratchB.copy(base);
          tip.y += .065 + .06 * (blade % 3);
          tip.x += .025 * Math.sin(t * .09 + angle);
          this.line(base, tip, .019, blade % 2 ? 0x4eae67 : 0x8fca72);
        }
      } else {
        const height = .27 + .035 * Math.sin(t * .12);
        const scale = 1 - .48 * this.crowd(center);
        this.brush.chip('crystal', this.scratchA.copy(center).addScaledVector(this.up, height),
          .084 * scale, .14 * scale, .084 * scale, 0xd0abff, t * .08);
        this.accent(center, .14, '#9dc4ff');
      }
    }
    for (const seat of SEAT_IDS) {
      const carried = index.activeForm(seat, 'swallowed', t) ?? index.activeForm(seat, 'fate_call', t);
      const host = carried?.hostId && states[index.heroes[carried.hostId]];
      if (host) {
        const p = vec(host, .22), radius = .3 + .035 * Math.sin(t * .24);
        this.circle(p, radius, carried.formId === 'fate_call' ? '#70ffe0' : '#a6daba');
        this.circle(p.clone().addScaledVector(this.up,.18), radius*.83, '#caefec');
      }
    }
    this.layer = Layer.Control;
    for (const cue of summoners ?? []) this.summoner(cue, t - cue.tick, states, index, skillPalette(champions[cue.caster].class, cue.caster));
    const bindings = missileBindings(index, champions);
    const contacts = index.window(index.impacts, t - 11, t);
    for (const e of contacts) {
      this.layer = Layer.Skill;
      const age = t - e.tick;
      if (age >= 11) continue;
      if (e.kind === 'mark_proc') {
        const hero = champions[e.sourceSeat],
          kind = markKind(hero, e.markId);
        this.faction = sideOf(e.sourceSeat);
        const procPalette = skillPalette(hero.class, e.sourceSeat);
        const p = vec(e.position, kind === 'death' ? 0.49 : 0.035);
        const procF = age / 11;
        const stacks = Math.min(3, Math.max(1, e.stacks));
        const groundP = vec(e.position, 0.03, this.scratchA);
        for (let ring = 0; ring < stacks; ring++) {
          this.accent(groundP, 0.2 + ring * 0.08 + procF * 0.14, ring % 2 ? procPalette.accent : procPalette.core);
        }
        this.accent(groundP, 0.22 + procF * 0.52, procPalette.accent, 'shockwave');
        if (kind === 'death' || (kind === 'silver' && e.stacks >= 3 && this.crowd(p) < .5)) {
          this.castScale = heat > 0 ? ducking.signatureScale : 1;
          try {
            drawSignature(kind === 'death' ? 'zed_detonate' : 'vayne_silver', {
              brush: this.brush,
              from: p,
              to: p,
              age,
              radius: 0.48,
              stage: 0,
              heading: 0,
            });
          } finally {
            this.castScale = 1;
          }
        } else this.materialBurst(p, procF, hero.vfxTheme ?? (kind === 'blood' ? 'heavy_blood' : 'arcane_beam'), false, 1.2);
      } else {
        const shot = bindings.missiles.get(e.missileId);
        if (shot?.basic) {
          this.layer = Layer.Attack;
          if (age < 2) this.attackSpark(vec(e.position, .19, this.point), age / 2);
          continue;
        }
        this.faction = shot && sideOf(shot.seat);
        const theme = shot?.skill?.vfxTheme ?? (shot && champions[shot.seat].vfxTheme);
        const slot = shot?.cast && SKILL_SLOTS.find(slot => slot === shot.cast!.slot);
        if (slot === 'R') this.layer = Layer.Ultimate;
        const id = shot && slot && signatureForCast(champions[shot.seat], slot, 0);
        if (id && e.kind === 'missile_hit') {
          const p = vec(e.position);
          this.castScale = heat > 0 ? ducking.signatureScale : 1;
          try {
            projectileImpact(id, { brush: this.brush, from: p, to: p, age, life: 11, radius: .6, heading: 0, stage: 0 });
          } finally {
            this.castScale = 1;
          }
        }
        const matchedHit = e.kind === 'missile_hit'
          ? hits.find(h => Math.abs(h.tick - e.tick) <= 1 && index.replay.entities[h.entity]?.id === e.targetId)
          : undefined;
        const rawDmgScale = matchedHit
          ? clamp(0.92 + matchedHit.damage / Math.max(220, matchedHit.maxHp * 0.22), 0.92, 1.8)
          : 1.12;
        const minorImpact = (!matchedHit || matchedHit.hpAfter > 0) && slot !== 'R' && !matchedHit?.ultimate;
        const dmgScale = minorImpact ? rawDmgScale * (1 - 0.25 * ducking.duck) : rawDmgScale;
        const impactDir = shot?.cast && (shot.cast.position.x !== e.position.x || shot.cast.position.y !== e.position.y)
          ? Math.atan2(e.position.y - shot.cast.position.y, e.position.x - shot.cast.position.x)
          : undefined;
        this.materialBurst(
          vec(e.position, 0.19),
          age / 11,
          theme ?? (e.kind === 'missile_blocked' ? 'frost_shard' : 'arcane_beam'),
          e.kind === 'missile_blocked',
          e.kind === 'missile_blocked' ? 1 : dmgScale,
          impactDir,
        );
      }
    }
    this.layer = Layer.Control;
    for (const change of view?.transitions ?? []) {
      if (change.kind !== 'stun' || t - change.tick >= 9 || !condemnAt(index, champions, change.tick, change.position))
        continue;
      const p = vec(change.position, 0.2);
      this.castScale = heat > 0 ? ducking.signatureScale : 1;
      try {
        drawSignature('vayne_wall', {
          brush: this.brush,
          from: p,
          to: p,
          age: t - change.tick,
          radius: 0.4,
          stage: 0,
          heading: 0,
        });
      } finally {
        this.castScale = 1;
      }
    }
    for (const hit of hits) {
      if (hit.cast?.slot === 'AA') continue;
      this.layer = hit.ultimate || !hit.hpAfter ? Layer.Ultimate : Layer.Skill;
      this.faction = hit.tower && hit.seat ? (sideOf(hit.seat) === 'blue' ? 'red' : 'blue') : undefined;
      const elapsed = t - hit.tick,
        target = states[hit.entity] ?? hit.position;
      if (
        contacts.some(
          (e) => e.kind === 'missile_hit' && e.tick === hit.tick && e.targetId === index.replay.entities[hit.entity]?.id,
        )
      )
        continue;
      const material = castMaterial(champions, hit.cast);
      const rawDmgScale = clamp(0.85 + hit.damage / Math.max(220, hit.maxHp * 0.22), 0.85, 1.75);
      const dmgScale = hit.hpAfter > 0 && !hit.ultimate ? rawDmgScale * (1 - 0.25 * ducking.duck) : rawDmgScale;
      const direction = hit.source ? Math.atan2(target.y - hit.source.y, target.x - hit.source.x) : undefined;
      if (material && hit.damage > 0 && elapsed < 9) {
        this.materialBurst(vec(hit.position, 0.16), elapsed / 9, material, false, dmgScale, direction);
      } else if (hit.damage > 0 && elapsed < 5 && (hit.skillHit || isBurst(hit.damage, hit.maxHp))) {
        const shardDir = hit.source ? Math.atan2(hit.source.y - target.y, target.x - hit.source.x) : undefined;
        this.shards(vec(target, 0.16), elapsed / 5, hit.smite ? '#FFE18B' : '#FFF2C6', isBurst(hit.damage, hit.maxHp) ? 6 : 4, shardDir, dmgScale);
        this.accent(vec(target, 0.12, this.scratchA), (0.1 + 0.22 * (elapsed / 5)) * dmgScale, hit.smite ? '#FFE18B' : '#FFD89B', 'shockwave');
      }
    }
    this.layer = Layer.Ambient;
    for (const id of SEAT_IDS) {
      const actor = states[index.heroes[id]];
      if (!actor?.hp) continue;
      this.faction = sideOf(id);
      const p = vec(actor);
      const statMarks = latest(index.stats[id], t)?.marks;
      const marks = latest(index.statuses[id], t)?.markStacks;
      if (marks) {
        if (marks.essence_flux) {
          this.circle(this.offset(p,0,.11,0),.21,0xffce51);
          this.circle(this.offset(p,0,.11,0),.22,0xfff7cd,'arc',t * .14);
        }
        if (marks.frost_armor || marks.icebreaker)
          this.accent(p, .22, marks.icebreaker ? 0xf2ffff : 0x78d3ff, 'hexDome');
        if (marks.explosive_charge !== undefined)
          this.circle(p,.18,0xff7935,'arc',t * .09);
        const own = marks.mortal_will ?? marks.pyromania ?? marks.clean_cuts;
        if (own) {
          const tint = marks.mortal_will ? (own === 5 ? 0xff4b29 : 0xffc154)
            : marks.pyromania ? (own === 4 ? 0xff6233 : 0xffb269) : 0xdba4ff;
          for (let i = 0; i < own; i++)
            this.put('crystal',this.offset(p,(i-(own-1)/2)*.066,.09,-.19),this.size.set(.027,.038,.027),tint);
        }
        let row = 0;
        for (const key of ['blight','taste','denting_blows'] as const) {
          const count = marks[key];
          if (!count) continue;
          const color = key === 'blight' ? 0xcf63ff : key === 'taste' ? 0x67fbb8 : 0xff739c;
          for (let i = 0; i < count; i++)
            this.put('crystal',this.offset(p,(i-(count-1)/2)*.077,.10,.18+row*.072),this.size.set(.03,.045,.03),color);
          row++;
        }
        for (const key of ['explosive_charge','concussive_blows','sejuani_frost'] as const) {
          const count = Math.min(4, marks[key] ?? 0);
          const color = key === 'explosive_charge' ? 0xff883e : key === 'concussive_blows' ? 0x57defe : 0xc9b8ff;
          const z = key === 'sejuani_frost' && marks.concussive_blows ? .26 : .18;
          for (let i=0;i<count;i++)
            this.put('crystal', this.offset(p,(i-(count-1)/2)*.072,.08,z), this.size.set(.031,.048,.031),color);
        }
      }
      const entityId = index.replay.entities[index.heroes[id]]?.id;
      let silver = view?.vitals?.[id].marks?.silver ?? 0;
      let blood = view?.vitals?.[id].marks?.blood ?? 0;
      let genericStacks = 0;
      let genericSeat: SeatId | undefined;
      if (statMarks) {
        for (const [name, m] of Object.entries(statMarks)) {
          if (t >= m.expiresTick || m.stacks <= 0 || name === 'blight' || name === 'denting_blows' || name.startsWith('taste_')) continue;
          const k = markKind(champions[m.sourceSeat], name);
          if (k === 'silver') silver = Math.max(silver, Math.min(3, m.stacks));
          else if (k === 'blood') blood = Math.max(blood, Math.min(5, m.stacks));
          else if (m.stacks > genericStacks) {
            genericStacks = Math.min(4, m.stacks);
            genericSeat = m.sourceSeat;
          }
        }
      }
      if (!silver && !blood && !genericStacks && entityId) {
        const recentProc = index.window(index.procs, t - 18, t).reverse().find(pr => pr.targetId === entityId);
        if (recentProc && !['essence_flux','explosive_charge','sejuani_frost','concussive_blows','icebreaker','blight','denting_blows'].includes(recentProc.markId)) {
          genericStacks = Math.min(3, Math.max(1, recentProc.stacks));
          genericSeat = recentProc.sourceSeat;
        }
      }
      for (let ring = 0; ring < silver; ring++) {
        const r = 0.19 + ring * 0.075;
        this.accent(p, r, ring % 2 ? 0xc2dbff : 0xeefbff);
        const pipAng = t * 0.14 + (ring * TAU) / Math.max(1, silver);
        this.put('crystal', this.scratchA.set(p.x + Math.cos(pipAng) * 0.25, p.y + 0.12, p.z + Math.sin(pipAng) * 0.25),
          this.size.set(0.034, 0.1, 0.034), 0xeefbff);
      }
      if (blood > 0) {
        for (let ring = 0; ring < Math.min(3, blood); ring++) {
          this.accent(p, 0.22 + ring * 0.065, blood >= 5 ? 0xff455e : 0xc91d3e, 'arc', -t * 0.1 + (ring * TAU) / 3);
        }
        for (let pip = 0; pip < blood; pip++) {
          const ang = -t * 0.11 + (pip * TAU) / blood;
          this.put('spark', this.scratchA.set(p.x + Math.cos(ang) * 0.3, p.y + 0.14, p.z + Math.sin(ang) * 0.3),
            this.size.setScalar(blood >= 5 ? 0.048 : 0.036), blood >= 5 ? 0xff8a6b : 0xff3b56);
        }
      }
      if (genericStacks > 0) {
        const markPal = genericSeat ? skillPalette(champions[genericSeat].class, genericSeat) : skillPalette(champions[id].class, id);
        for (let i = 0; i < genericStacks; i++) {
          const pos = this.offset(p, (i - (genericStacks - 1) / 2) * .055, .26, .19);
          this.chip('spark', pos, .02, .04, .02, i % 2 ? markPal.accent : markPal.core);
        }
      }
      if ((view?.vitals?.[id].marks?.deathSeconds ?? 0) > 0) {
        for (const ang of [Math.PI / 4, -Math.PI / 4]) {
          this.line(
            this.scratchA.set(p.x - Math.cos(ang) * 0.28, p.y + 0.025, p.z - Math.sin(ang) * 0.28),
            this.scratchB.set(p.x + Math.cos(ang) * 0.28, p.y + 0.025, p.z + Math.sin(ang) * 0.28),
            0.022,
            0xff3b69,
            'aaBeam',
          );
        }
      }
      const egg = index.activeForm(id, 'eggnivia', t);
      const zacSplit = index.activeForm(id, 'zac_rebirth', t);
      const stasis = !zacSplit ? index.activeForm(id, 'zhonya_stasis', t) : undefined;
      if (egg) {
        const prevFaction = this.faction;
        this.faction = undefined;
        const age = t - egg.tick;
        const bob = 0.03 * Math.sin(age * 0.22);
        const eggCore = this.point.set(p.x, p.y + 0.24 + bob, p.z);
        this.put('dome', eggCore, this.size.set(0.24, 0.36, 0.24), '#8CE5FF');
        this.put('crystal', this.point.set(p.x, p.y + 0.28 + bob, p.z), this.size.set(0.14, 0.26, 0.14), '#ECFBFF');
        this.circle(p, 0.34, '#67D8FF');
        this.circle(p, 0.41, '#DDF9FF', 'arc', age * 0.11);
        this.circle(p, 0.41, '#7BE0FF', 'arc', age * 0.11 + Math.PI);
        for (let j = 0; j < 4; j++) {
          const ang = age * 0.14 + (j * TAU) / 4;
          const q = this.point.set(p.x + Math.cos(ang) * 0.31, p.y + 0.16 + 0.08 * Math.sin(age * 0.18 + j), p.z + Math.sin(ang) * 0.31);
          this.put('crystal', q, this.size.set(0.045, 0.105, 0.045), j % 2 ? '#E8FCFF' : '#73DCFF');
        }
        this.faction = prevFaction;
      } else {
        const hatched = index.transforms[id].find((tr) => tr.formId === 'eggnivia' && !tr.active && t >= tr.tick && t - tr.tick < 12);
        if (hatched && actor.hp > 0) {
          const f = (t - hatched.tick) / 12;
          this.circle(p, 0.28 + f * 0.65, '#9CEBFF', 'shockwave');
          this.shards(p, f, '#E2FAFF', 10);
        }
      }
      if (zacSplit) {
        const prevFaction = this.faction;
        this.faction = undefined;
        const age = t - zacSplit.tick;
        const shrink = Math.max(0.18, 0.62 * (1 - Math.min(1, age / 120)));
        this.circle(p, shrink, '#5DE065', 'shockwave');
        this.circle(p, 0.24, '#A8F79E', 'arc', age * 0.15);
        this.put('dome', this.point.set(p.x, p.y + 0.12, p.z), this.size.set(0.18, 0.16, 0.18), '#68E36E');
        this.faction = prevFaction;
      }
      const statsNow = latest(index.stats[id], t);
      const brittleActive = (statsNow?.marks?.ornn_brittle?.expiresTick ?? 0) > t;
      if (brittleActive) {
        this.accent(p, 0.35, '#FF7A2F', 'arc', t * 0.16);
        this.accent(p, 0.35, '#FFD166', 'arc', t * 0.16 + Math.PI);
        for (let j = 0; j < 3; j++) {
          const ang = t * 0.18 + (j * TAU) / 3;
          const ember = this.point.set(p.x + Math.cos(ang) * 0.29, p.y + 0.24 + 0.06 * Math.sin(t * 0.25 + j), p.z + Math.sin(ang) * 0.29);
          this.put('spark', ember, this.size.set(0.044, 0.075, 0.044), j % 2 ? '#FFE082' : '#FF6B2B');
        }
      }
      const heroEntityId = index.replay.entities[index.heroes[id]]?.id;
      const brittlePop = heroEntityId
        ? index.window(index.procs, t - 10, t).find((pr) => pr.markId === 'ornn_brittle' && pr.targetId === heroEntityId)
        : undefined;
      if (brittlePop) {
        const f = clamp((t - brittlePop.tick) / 10, 0, 1);
        this.accent(p, 0.24 + f * 0.58, '#FF7A2F', 'shockwave');
        this.shards(p, f, '#FFD56B', 8);
      }
      if (stasis) {
        const prevFaction = this.faction;
        this.faction = undefined;
        const age = t - stasis.tick;
        this.accent(p, 0.38, '#FFD25A');
        this.accent(p, 0.44, '#FFE996', 'arc', age * 0.14);
        this.accent(p, 0.44, '#FFC84A', 'arc', age * 0.14 + Math.PI);
        for (let j = 0; j < 6; j++) {
          const phase = ((age * 0.055 + j / 6) % 1);
          const ang = age * 0.12 + j * TAU / 6;
          const r = 0.30 + 0.08 * Math.sin(phase * Math.PI);
          const q = this.point.set(p.x + Math.cos(ang) * r, p.y + 0.08 + phase * 0.72, p.z + Math.sin(ang) * r);
          this.put(j % 2 ? 'crystal' : 'spark', q, this.size.set(0.042, 0.088, 0.042), j % 2 ? '#FFF3BA' : '#FFD35E');
        }
        if (age < 10) {
          const f = age / 10;
          this.accent(p, 0.22 + f * 0.55, '#FFF1AD', 'shockwave');
          this.line(p, this.scratchA.copy(p).addScaledVector(this.up, 1.75 * (1 - f * 0.4)), 0.11 * (1 - f * 0.85), '#FFE27A');
        }
        this.faction = prevFaction;
      } else {
        const shatter = index.transforms[id].find(tr => tr.formId === 'zhonya_stasis' && !tr.active && t >= tr.tick && t - tr.tick < 10);
        if (shatter) {
          const f = (t - shatter.tick) / 10;
          this.accent(p, 0.26 + f * 0.56, '#FFE078', 'shockwave');
          this.shards(p, f, '#FFE88A', 8);
        }
      }
      const bits = index.heroStatusAt(id, t, actor);
      if (bits) {
        this.layer = Layer.Control;
        this.heroStatus(index, states, id, actor, bits, p, t, !!stasis);
        this.layer = Layer.Ambient;
      }
      if (actor.pose === 'recall') {
        this.circle(p, 0.37, '#72CFFF');
        for (let j = 0; j < 3; j++) this.circle(p, 0.3, '#F0FEFF', 'arc', t * 0.11 + (j * TAU) / 3);
        p.y += ((t % 22) / 22) * 0.72;
        this.circle(p, 0.24, '#8DDCFF', 'arc', -t * 0.12);
      }
      // Shield strength is already on the health bar. Team boons tint the rig.
      const maxHp = latest(index.stats[id], t)?.maxHp ?? champions[id].baseStats.health;
      if (actor.hp < maxHp * .25) this.accent(p, .32, '#F75358', 'arc', t * .055);
    }
    for (const e of index.window(index.structures, t - 50, t))
      if (e.kind === 'structure_destroyed' && sites.get(e.structureId)?.kind === 'turret') this.scorch(e.position, t - e.tick, 50, .71);
    this.layer = Layer.Ultimate;
    for (const kill of index.window(index.kills, t - 40, t)) {
      const age = t - kill.tick;
      this.scorch(kill.position, age, 40, .36);
      if (age >= 28) continue;
      this.faction = sideOf(kill.victim);
      const gold = replayCinematics(index,undefined,champions).goldKills.has(kill);
      const tint = gold ? '#FFD16D' : this.faction === 'red' ? '#FF7898' : '#77DAFF';
      const p = vec(kill.position, .055, this.start), f = age / 28;
      this.accent(p, .22 + f * .78, tint);
      if (gold) this.accent(p, .35 + f * 1.15, '#FFE596');
      if (f < .24) {
        const flash = 1 - f / .24;
        this.put('spark', this.point.copy(p).addScaledVector(this.up, .21), this.size.setScalar(.15 + .17 * flash), '#FFF8DE');
        this.shards(p, 1 - flash, '#FFF9E9', 8);
        const width = .32 + .46 * flash;
        for (const angle of [0, Math.PI / 2]) {
          this.right.set(Math.cos(angle) * width, 0, Math.sin(angle) * width);
          const a = this.caster.copy(p).sub(this.right).addScaledVector(this.up, .22);
          const b = this.end.copy(p).add(this.right).addScaledVector(this.up, .22);
          this.line(a, b, .015 + .023 * flash, '#FFFBDF');
        }
      }
      const height = (gold ? 3.2 : 2.2) * (1 - f * .35);
      const radius = (gold ? .11 : .075) * (1 - f * .85) * (1 - 0.3 * ducking.duck);
      this.line(p, this.end.copy(p).addScaledVector(this.up, height), radius, tint);
      this.line(p, this.end.copy(p).addScaledVector(this.up, height * 1.04), radius * .45, '#FFFFFF');
      const crystalDuck = 1 - 0.35 * ducking.duck;
      const fragments = Math.round(26 - 20 * this.crowd(p));
      for (let j = 0; j < fragments; j++) {
        const angle = j * 2.39996, spread = .18 + f * (.48 + .09 * (j % 6));
        const q = this.point.set(Math.cos(angle) * spread, .10 + .09 * (j % 4) + f * (.55 + .21 * (j % 6)),
          Math.sin(angle) * spread).add(p);
        const size = (.05 + .012 * (j % 4)) * (1 - .87 * f) * crystalDuck;
        this.put(j % 2 ? 'crystal' : 'spark', q, this.size.set(size, size * 2.3, size),
          j % 3 === 0 ? '#FFFDF3' : j % 3 === 1 ? '#FFE596' : tint);
      }
    }
    const fields = new Set<string>();
    for (const i of index.entitiesInFrame(view?.frame ?? states)) {
      const e = index.replay.entities[i]!;
      if (states[i] && e.kind === 'skillshot' && (e.geometry.shape === 'circle' || e.geometry.shape === 'wall'))
        fields.add(e.owner + e.primitiveId);
    }
    for (const id of SEAT_IDS) {
      if (!index.snowballs[id].length) continue;
      const ball = snowballAt(index, id, t);
      if (!ball) continue;
      this.layer = Layer.Control;
      this.faction = sideOf(id);
      this.rollingSnowball(ball);
    }
    for (const e of index.window(index.actions, t - 120, t)) {
      if (e.kind !== 'cast') continue;
      if (e.slot === 'W' && index.snowballs[e.seatId].length) continue;
      const age = t - e.tick;
      const actor = states[index.heroes[e.seatId]];
      const targetIdx = e.targetId !== undefined ? index.ids.get(e.targetId) : undefined;
      const liveTarget = targetIdx !== undefined ? states[targetIdx] : undefined;
      const spell = summonerSpell(index, e);
      this.layer = Layer.Control;
      this.faction = sideOf(e.seatId);
      const hero=champions[e.seatId];
      let palette = skillPalette(hero.class,e.seatId);
      if (spell) {
        if (!summoners && age < spellLife[spell]) this.summoner(resolveSummoner(index, e, spell, index.frame(Math.max(0, e.tick - 1)), index.frame(e.tick)), age, states, index, palette);
        continue;
      }
      if (e.slot === 'ITEM_ACTIVE') {
        const prevFaction = this.faction;
        this.faction = undefined;
        this.activeItem(e, actor, liveTarget, age);
        this.faction = prevFaction;
        continue;
      }
      if (e.slot === 'AA') {
        this.layer = Layer.Attack;
        // Recorded missiles supply their own position, stop point and contact.
        if (age >= 7 || bindings.launches.has(e)) continue;
        const melee = !rangedAttack(index, e.seatId, hero, e.tick);
        const to = liveTarget ?? e.targetPos;
        if (!to) continue;
        const a = vec(e.position, 0, this.start), b = vec(to, 0, this.end);
        if (melee) {
          if (age >= 2 && age < 5) this.attackSpark(a.lerp(b, .72).addScaledVector(this.up, .21), (age - 2) / 3);
        } else {
          // Exhibition and legacy replays may only contain the attack order.
          const blocked = index.window(index.impacts, e.tick, Math.min(t, e.tick + 7)).some(imp =>
            imp.kind === 'missile_blocked' && !index.ids.has(imp.missileId) &&
            Math.hypot(imp.position.x - e.position.x, imp.position.y - e.position.y) <= hero.baseStats.attackRange + 240);
          if (!blocked && age < 6) this.attackBolt(a.lerp(b, age / 6), e.seatId);
        }
        continue;
      }
      const slot = SKILL_SLOTS.find((s) => s === e.slot);
      if (!slot) continue;
      const skill = champions[e.seatId].kit[slot];
      const stage = skill.primitives.some((p) => p.id === 'P24' || p.id === 'P23') ? stageOfCast(index, e, skill) : 0;
      this.layer = slot === 'R' ? Layer.Ultimate : hasControlPrimitive(skill, stage) ? Layer.Control : Layer.Skill;
      const rawSig = signatureForCast(hero, slot, stage);
      const signature = rawSig === 'thresh_hook' && stage === 1 ? undefined : rawSig;
      // Once the real terrain arrives it replaces the temporary landing animation.
      if (signature === 'jarvan_cataclysm' && fields.has(e.seatId + 'P13')) continue;
      const theme = skill.vfxTheme ?? hero.vfxTheme;
      if (theme) palette = { ...palette, core: elementThemes[theme].core, accent: elementThemes[theme].accent };
      const contacts = bindings.casts.get(e);
      if (signature) {
        if (signature === 'galio_arrival' && index.window(index.replay.events, e.tick, t).some(event =>
          event.kind === 'channel_interrupted' && event.seatId === e.seatId && event.startedTick === e.tick)) continue;
        if (signature === 'ezreal_barrage') {
          // Cast records only wind up the bow. Only a recorded missile can draw a travelling wave.
          if (age >= signatureLife(signature, skill) || actor?.hp === 0) continue;
          if (!bindings.launches.has(e) && index.window(index.replay.events, e.tick, t).some(event =>
            event.kind === 'channel_interrupted' && event.seatId === e.seatId && event.startedTick === e.tick)) continue;
          const from = vec(e.position);
          drawSignature(signature, { brush: this.brush, from, to: from, age, stage, skill, heading: 0, radius: .44 });
          continue;
        }
        const globalShot = signature === 'ashe_arrow' || signature === 'jinx_rocket';
        const projectile = projectileSignatures.has(signature);
        if (bindings.launches.has(e) && (projectile || signature === 'lucian_culling' || signature === 'jhin_curtain')) continue;
        const terminal = projectile ? contacts?.at(-1) : undefined;
        if (terminal && t >= terminal.tick) continue;
        const life = signatureLife(signature, skill);
        if (age < life || terminal) {
          const first = skill.primitives[0]!, delay = first.castDelayTicks;
          const origin = age >= delay ? castOrigin(index, e, delay) : actor ?? e.position;
          const from = vec(origin), aim = castAnchor(index, e, signature === 'orianna_vortex');
          const anchored = first.range > 0 && skill.targeting !== 'unit' ? placement(origin, aim, first.range) : aim;
          const to = vec((signature === 'caitlyn_sight' || signature === 'malzahar_grasp' || signature === 'kayle_judgment' || signature === 'zilean_chronoshift') && liveTarget ? liveTarget : anchored);
          const head = terminal && states[index.ids.get(terminal.missileId) ?? -1];
          const missileHead = head ? vec(head) : undefined;
          if (missileHead && terminal && terminal.tick - t < 1)
            missileHead.lerp(vec(terminal.position), 1 - (terminal.tick - t));
          const heading = (actor?.headingDeg ?? 0) * Math.PI / 180;
          if ((globalShot && !terminal) || signature === 'lux_laser' || signature === 'caitlyn_sight' && to.distanceToSquared(from) < .0001) {
            const dir = to.clone().sub(from).setY(0);
            if (!dir.lengthSq()) dir.set(Math.sin(heading), 0, Math.cos(heading));
            to.copy(from).addScaledVector(dir.normalize(), Math.max(.5, (skill.primitives[0]?.range || (globalShot ? 24000 : 3000)) / 1000));
          }
          this.castScale = heat > 0 ? ducking.signatureScale : 1;
          this.castFade = terminal ? 1 : 1 - T.MathUtils.smoothstep(age, life - Math.min(7, life * .35), life);
          try {
            if (signature === 'karthus_requiem' || signature === 'mel_golden_eclipse') {
              const eclipse = signature === 'mel_golden_eclipse'
                ? index.window(index.procs, e.tick, Math.min(t, e.tick + 16)).filter(p => p.sourceSeat === e.seatId && p.markId === 'mel_golden_eclipse')
                : [];
              for (const seat of SEAT_IDS) {
                if (sideOf(seat) === sideOf(e.seatId)) continue;
                const target = states[index.heroes[seat]];
                const entity = index.replay.entities[index.heroes[seat]];
                const contact = eclipse.find(p => p.targetId === entity?.id);
                if (!target?.hp && !contact) continue;
                if (signature === 'mel_golden_eclipse' && !contact) {
                  const stats = latest(index.stats[seat], e.tick);
                  const mark = stats?.marks?.['overwhelm_' + e.seatId];
                  if ((!mark || mark.expiresTick < e.tick) && e.targetId !== entity?.id) continue;
                }
                drawSignature(signature, { brush: this.brush, from, to: vec(contact?.position ?? target!), age, stage, heading, skill, radius: .48 });
              }
              continue;
            }
            const selfAura = signature === 'fiddle_crowstorm' || signature === 'yunara_transcend' || signature === 'nasus_fury' || signature === 'renekton_dominus' || signature === 'katarina_lotus';
            const area = skill.primitives.find(p => p.radius > 1 && p.radius < 4000);
            const radius = area?.radius ?? (first.id === 'P06' ? first.range :
              first.id === 'P07' ? (skill.primitives.find(p => p.id === 'P13')?.length ?? 0) / 2 : 0);
            drawSignature(signature, { brush: this.brush, from: selfAura && actor ? vec(actor) : from, to, age, stage, heading, skill, missileHead,
              radius: (radius || 440) / 1000 });
          } finally {
            this.castScale = this.castFade = 1;
          }
        }
        continue;
      }
      const hasMissile = !!(contacts?.length || bindings.launches.has(e)) && stage === 0;
      // The authoritative missile supplies both the travelling head and the impact.
      let targetVec = liveTarget ?? e.targetPos;
      const p23 = skill.primitives.find((p): p is Extract<SkillPrimitiveSpecV2, { id: 'P23' }> => p.id === 'P23');
      const isRecastDetonate = stage > 0 && p23?.followup.kind === 'detonate';
      const hasDistinctAim = !!(
        liveTarget ||
        (e.targetPos && Math.hypot(e.targetPos.x - e.position.x, e.targetPos.y - e.position.y) >= 5)
      );
      if ((stage > 0 || p23?.followup.kind === 'detonate') && !hasDistinctAim) {
        const recastWin = skill.recastWindowTicks ?? p23?.windowTicks ?? 120;
        const priorCast = index
          .window(index.casts[e.seatId], e.tick - recastWin, e.tick - 0.001)
          .reverse()
          .find((c) => c.slot === slot);
        if (priorCast) {
          const priorAim = castAnchor(index, priorCast);
          const zonePrim = skill.primitives.find(
            (p) => (p.id === 'P04' || p.id === 'P19' || p.id === 'P27') && p.range > 0,
          );
          if (zonePrim) {
            const dx = priorAim.x - priorCast.position.x,
              dy = priorAim.y - priorCast.position.y,
              dist = Math.hypot(dx, dy);
            targetVec =
              dist > zonePrim.range
                ? {
                    x: priorCast.position.x + (dx / dist) * zonePrim.range,
                    y: priorCast.position.y + (dy / dist) * zonePrim.range,
                  }
                : priorAim;
          } else {
            targetVec = priorAim;
          }
        }
      }
      if (!targetVec && skill.primitives.some((p) => p.id === 'P29') && actor) {
        const foeIdx = this.nearest(view?.frame ?? states, actor, this.units[this.faction === 'blue' ? 'red' : 'blue'], 480, index.replay.entities);
        if (foeIdx >= 0) targetVec = states[foeIdx];
      }
      if (isRecastDetonate && p23?.followup.kind === 'detonate') {
        this.scorch(targetVec ?? e.position, age, 40, p23.followup.radius / RIFT_MAP_SPEC.unitsPerMeter);
      }
      const earlyDetonateTick =
        stage === 0 && p23?.followup.kind === 'detonate'
          ? index
              .window(index.casts[e.seatId], e.tick + 0.001, e.tick + (skill.recastWindowTicks ?? p23.windowTicks))
              .find((c) => c.slot === slot)?.tick
          : undefined;
      const blast = !isRecastDetonate && skill.primitives.some((p) => p.id === 'P04');
      const spellId = championKey(hero) + slot;
      const marks = blast || slot === 'R' && skill.primitives.some(p => 'damage' in p)
        ? this.castMarks(index, e, skill, spellId, view?.cues) : undefined;
      if (blast && !marks?.length) {
        if (spellId === 'syndraW' && age < 5) {
          this.circle(vec(castAnchor(index, e), .08 + .06 * age, this.scratchA), .15, palette.accent, 'arc', age);
        }
        continue;
      }
      if (marks && !(earlyDetonateTick !== undefined && t >= earlyDetonateTick)) {
        for (const mark of marks) this.scorch(mark.position, t - mark.tick, mark.life, mark.radius);
      }
      const first = skill.primitives[0];
      if (first && !hasMissile && !stage && throws.has(spellId)) {
        const mark = first.id === 'P04' ? marks?.[0] : undefined;
        const delay = mark ? first.castDelayTicks : 0;
        const origin = castOrigin(index, e, delay);
        const aim = castAnchor(index, e);
        const end = mark?.position ?? (first.range ? placement(origin, aim, first.range) : aim);
        const duration = mark ? mark.tick - e.tick - delay : first.castDelayTicks;
        this.lob(vec(origin, 0, this.start), vec(end, 0, this.end), age - delay, duration, palette);
      }
      const a = vec(e.position, 0, this.start);
      const headingYaw = ((actor?.headingDeg ?? 90) * Math.PI) / 180;
      if (slot === 'R') {
        this.castScale = ducking.ultCastScale;
        if (age < 12 && !skill.primitives.some(p => p.id === 'P28')) {
          this.decal('sigil', a, .44 + .08 * Math.sin(age * Math.PI / 12), age * .04, 1 - (age / 12) ** 2, 0xffdf98);
        }
      } else if (!hasControlPrimitive(skill, stage)) {
        this.castScale = ducking.minorCastScale;
      }
      const multiWithRecast = skill.primitives.length > 1 && skill.primitives.some((p) => p.id === 'P23');
      let blastIndex = 0, windup = 0;
      for (const p of skill.primitives) {
        if (multiWithRecast && (stage > 0 ? p.id !== 'P23' : p.id === 'P23')) continue;
        windup += p.castDelayTicks;
        if (hasMissile && (p.id === 'P01' || p.id === 'P02' || p.id === 'P03' || p.id === 'P11' ||
          p.id === 'P16' && p.effect.kind === 'beam')) continue;
        if (spellId === 'galioQ' && p.id === 'P19') continue;
        if ((spellId === 'xayahE' || spellId === 'varusR') && p.id === 'P12') continue;
        if (spellId === 'tahmkenchW' && p.id === 'P07') continue;
        if (spellId === 'pantheonR' && p.id === 'P20') continue;
        if ((p.id === 'P18' || p.id === 'P19' || p.id === 'P09' || p.id === 'P13') && fields.has(e.seatId + p.id)) continue;
        if (p.id === 'P04') {
          if (earlyDetonateTick !== undefined && t >= earlyDetonateTick) continue;
          const mark = marks![blastIndex++]!;
          const burstAge = t - mark.tick;
          const travel = mark.tick - e.tick - windup;
          const progress = burstAge < 0 ? .72 * (1 + burstAge / travel) : .72 + .28 * clamp(burstAge / 8, 0, 1);
          if (progress >= 0 && burstAge >= -8 && burstAge < 0 && (spellId === 'veigarW' || spellId === 'sorakaQ')) {
            // A meteor comes down over its own mark, not from the caster.
            const head = vec(mark.position, -burstAge * .14, this.scratchA);
            this.line(head, this.scratchB.copy(head).addScaledVector(this.up, .32), .025, palette.core, 'aaBeam');
            this.put('crystal', head, this.size.set(.085, .13, .085), palette.accent);
          }
          if (burstAge < 0 && fields.has(e.seatId + p.id)) continue;
          if (progress >= 0 && burstAge < 8 && mark.radius < 4) {
            this.castFade = 1 - T.MathUtils.smoothstep(burstAge, 2, 8);
            this.cast(p.id, a, vec(mark.position), progress, palette, false, mark.radius, stage, headingYaw, p);
            this.castFade = 1;
          }
        } else {
          const tether = p.id === 'P12' && hasMissile;
          const contact = tether && contacts?.find(c => c.kind === 'missile_hit' && c.tick <= t);
          if (tether && !contact) continue;
          const elapsed = age - (contact ? contact.tick - e.tick : windup);
          const preview = p.id === 'P05' || p.id === 'P06' || p.id === 'P24' ? p.castDelayTicks : 0;
          if (elapsed < -preview) continue;
          const aim = skill.targeting === 'unit' || isRecastDetonate || p.id === 'P29' ? targetVec ?? e.position : castAnchor(index, e);
          const distance = Math.min(p.range, Math.hypot(aim.x - e.position.x, aim.y - e.position.y));
          const life = strokeTicks(p, slot === 'R', distance);
          if (elapsed >= life) continue;
          const origin = (p.id === 'P28' || p.id === 'P29' || p.id === 'P12' || elapsed < 0) && actor
            ? actor : castOrigin(index, e, windup);
          const fromPos = vec(origin, 0, this.start);
          const dest = contact && contact.kind === 'missile_hit' ? states[index.ids.get(contact.targetId) ?? -1] ?? contact.position :
            p.id === 'P19' && p.followCaster && actor ? actor : p.id === 'P21' && p.center === 'self' ? origin :
            p.id === 'P21' && p.center === 'companion' ? castAnchor(index, e, true) :
            p.range > 0 && p.id !== 'P16' && skill.targeting !== 'unit' ? placement(origin, aim, p.range) : aim;
          const toPos = vec(dest, 0, this.end);
          const f = (elapsed + preview) / (life + preview);
          this.castFade = elapsed < 0 ? .45 + .55 * (1 + elapsed / preview) : 1 - T.MathUtils.smoothstep(elapsed / life, .56, 1);
          if (p.id === 'P17') {
            // Unit and global heals carry sentinel radii of 1 and 25000. Only
            // mark recipients, never draw an arena-sized disc or an invisible dot.
            if (skill.targeting === 'unit' || p.radius <= 1 || p.radius >= 4000) {
              for (const seat of SEAT_IDS) {
                if (sideOf(seat) !== this.faction) continue;
                const i = index.heroes[seat], ally = states[i];
                if (!ally?.hp || (p.radius < 4000 && i !== (targetIdx ?? index.heroes[e.seatId]))) continue;
                this.cast('P17', vec(ally), toPos, f, palette, p.mode === 'shield', .235, stage, headingYaw, p);
              }
              this.castFade = 1;
              continue;
            }
            this.circle(fromPos, p.radius / 1000, p.mode === 'shield' ? palette.accent : '#6BFFAB');
          }
          const primRadius =
            p.id === 'P06' ? p.range / 1000 :
            p.id === 'P05' || p.id === 'P17' || p.id === 'P19' || p.id === 'P20' || p.id === 'P21' || p.id === 'P25'
              ? p.radius / 1000
              : p.id === 'P08'
                ? p.vaultDistance / 1000
                : p.id === 'P07'
                  ? p.dashDistance / 1000
                  : p.id === 'P27' && p.range > 0
                    ? Math.min(0.9, p.range / 1000)
                    : undefined;
          this.cast(p.id, fromPos, toPos, f, palette, p.id === 'P17' && p.mode === 'shield', primRadius, stage, headingYaw, p);
          this.castFade = 1;
        }
      }
      this.castScale = 1;
    }
    for (const i of index.entitiesInFrame(view?.frame ?? states)) {
      const s = states[i], e = index.replay.entities[i]!;
      if (!s || e.kind !== 'skillshot') continue;
      if (e.primitiveId === 'P20' && index.snowballs[e.owner].length) continue;
      this.faction = sideOf(e.owner);
      const shot=bindings.missiles.get(e.id), last=shot?.contacts.at(-1);
      this.layer = shot?.basic ? Layer.Attack : shot?.cast?.slot === 'R' ? Layer.Ultimate :
        !shot?.skill || hasControlPrimitive(shot.skill) ? Layer.Control : Layer.Skill;
      // A contact may precede the removal delta. A piercing shot still advances after impact.
      const contact = last && t > last.tick - 1 ? last : undefined;
      const after = contact && index.frame(contact.tick + 1)[i];
      const at = contact && index.frame(contact.tick)[i];
      const terminal = contact && (contact.kind === 'missile_blocked' || !after || (at?.x === after.x && at.y === after.y));
      if (terminal && t >= contact.tick) continue;
      const theme=shot?.skill?.vfxTheme ?? champions[e.owner].vfxTheme;
      const base=skillPalette(champions[e.owner].class,e.owner);
      const palette=theme ? {...base,core:elementThemes[theme].core,accent:elementThemes[theme].accent} : base;
      const g=e.geometry, tint=palette.core;
      const cue = fieldCue(e.primitiveId);
      if (g.shape === 'circle' && e.sourceCast?.slot === 'R' && (e.primitiveId === 'P12' || e.primitiveId === 'P20')) {
        this.controlField(vec(g.center),g.radius / 1000,palette);
      } else if (cue && g.shape === 'circle') {
        if (cue === 'empower') this.empower(vec(states[index.heroes[e.owner]] ?? s), t, g.radius / 1000, palette);
        else {
          const kit = champions[e.owner].kit;
          const moving = (e.sourceCast?.slot === 'Q' && championKey(champions[e.owner]) === 'galio') ||
            SKILL_SLOTS.some(k => kit[k].primitives.some(p => p.id === 'P19' && p.followCaster));
          this.controlField(vec(moving ? s : g.center), g.radius / 1000, palette);
        }
      } else if (g.shape === 'wall') {
        const a = vec(g.from),
          b = vec(g.to),
          edge = b.clone().sub(a);
        const mid = a.clone().lerp(b, 0.5);
        if (e.primitiveId === 'P09') {
          const turn = new T.Quaternion().setFromAxisAngle(this.up, -Math.atan2(edge.z, edge.x));
          mid.y += 0.12;
          this.put('wall', mid, new T.Vector3(edge.length(), 0.24, Math.min(0.08, g.width / 1000)), tint, turn);
          a.y += 0.24;
          b.y += 0.24;
          this.line(a, b, .014, palette.accent);
        } else {
          // One P13 record is one edge. Follow both ground heights with upright sides
          // so adjacent segments meet even where the river bank changes elevation.
          mid.y += .055;
          this.right.crossVectors(edge, this.up).setLength(g.width / 1000);
          this.transform.makeBasis(edge, this.size.set(0, .11, 0), this.right).setPosition(mid);
          this.write('terrain', this.transform, this.faction === 'blue' ? 0x66758a : 0x896352);
          a.y += .112;
          b.y += .112;
          this.line(a, b, .009, palette.edge, 'rimBeam');
        }
      } else if (g.shape === 'line') {
        const head = vec(s);
        if (terminal) head.lerp(vec(contact.position), 1 - (contact.tick - t));
        if (shot?.basic) {
          this.attackBolt(head, e.owner);
          continue;
        }
        // Replay coordinates clamp each axis. Don't turn a missed shot along the
        // map edge. Keep any remaining recorded contacts and inward returns.
        if ((!last || t > last.tick) && (
          s.x <= 0 && g.direction.x < 0 || s.x >= MAP_SIZE && g.direction.x > 0 ||
          s.y <= 0 && g.direction.y < 0 || s.y >= MAP_SIZE && g.direction.y > 0
        )) continue;
        // Launch geometry is immutable, but return and homing shots can turn.
        const yaw = s.pose === 'move' ? s.headingDeg * Math.PI / 180 : Math.atan2(g.direction.x, -g.direction.y);
        const heading = this.castDelta.set(Math.sin(yaw), 0, Math.cos(yaw));
        const cast = shot?.cast, slot = cast && skillSlot(cast.slot);
        if (cast && slot && shot.skill) {
          const hero = champions[e.owner], stage = stageOfCast(index, cast, shot.skill);
          const id = signatureForCast(hero, slot, stage);
          if (id && projectileSignatures.has(id)) {
            const from = vec(g.origin), to = from.clone().add(heading);
            this.castScale = heat > 0 ? ducking.signatureScale : 1;
            try {
              drawSignature(id, { brush: this.brush, from, to, age: t - cast.tick, stage, skill: shot.skill,
                missileHead: head, radius: g.width / 1000, heading: yaw });
            } finally {
              this.castScale = 1;
            }
            continue;
          }
        }
        const origin = world(g.origin, this.scratchA);
        const distance = Math.hypot(head.x - origin.x, head.z - origin.z);
        const seed = cast && slot === 'E' && championKey(champions[e.owner]) === 'lillia';
        if (seed) {
          // E's short cast range ends the toss. The same recorded missile rolls on.
          const aim = castAnchor(index, cast), hit = shot.contacts[0]?.position;
          const landing = Math.min(shot.skill?.castRangeByRank?.[0] ?? g.range,
            Math.hypot(aim.x - g.origin.x, aim.y - g.origin.y),
            hit ? Math.hypot(hit.x - g.origin.x, hit.y - g.origin.y) : Infinity) / RIFT_MAP_SPEC.unitsPerMeter;
          if (distance < landing) {
            const start = vec(g.origin, 0, this.start);
            const end = this.end.copy(start).lerp(head, distance ? landing / distance : 0);
            this.lob(start, end, distance, landing, palette);
            continue;
          }
        }
        const p = this.end.copy(head);
        if (!seed) p.y += .28;
        const width = clamp(g.width / 1000, .032, .115);
        const length = Math.min(.36, distance);
        this.ribbon(this.start.copy(p).addScaledVector(heading, -length), p, 0, 1, 0, width, palette);
        const size = clamp(width * .92, .04, .105);
        this.put('crystal', p, this.size.set(size * .55, size, size * .55), palette.accent,
          this.rotation.setFromUnitVectors(this.up, heading));
      } else if (g.shape === 'circle' || g.shape === 'ring') {
        if (g.radius >= 4000) continue;
        const p = vec(g.center);
        this.circle(p, g.radius / 1000, tint);
        if (g.shape === 'ring') this.circle(p, g.innerRadius / 1000, tint);
      } else {
        const p = vec(g.origin), angle = Math.atan2(g.direction.y, g.direction.x);
        this.circle(p, g.radius / 1000, tint, 'cone', angle, T.MathUtils.degToRad(g.angleDeg));
      }
    }
    this.layer = Layer.Ambient;
    const recent = index.window(index.tactics, t - 80, t);
    for (const e of recent) {
      if (e.kind !== 'comms' || e.message.operation.kind !== 'PROPOSE') continue;
      const { from, operation, proposalId } = e.message,
        to = operation.invitedSeats[0]!,
        actor = states[index.heroes[from]],
        ally = states[index.heroes[to]];
      if (!actor || !ally) continue;
      this.faction = sideOf(from);
      const a = vec(actor, 0.07),
        b = vec(ally, 0.07);
      const reply = recent.find((r) =>
        r.kind === 'contract_locked'
          ? r.contract.proposalId === proposalId
          : r.kind === 'contract_aborted' && r.proposalId === proposalId,
      );
      if (reply?.kind === 'contract_aborted') {
        const age = t - reply.tick;
        if (age > 24) continue;
        const p = b.clone();
        p.y += 0.42;
        this.cast('P15', a, p, age / 24, skillPalette(champions[from].class, from));
        for (let j = 0; j < 5; j++) {
          const q = p.clone();
          q.x += Math.cos(j * 1.25) * age * 0.012;
          q.y += Math.sin(j * 1.25) * age * 0.012;
          this.put('spark', q, new T.Vector3(0.04, 0.05, 0.045), '#F43F5E');
        }
        continue;
      }
      if (reply?.kind === 'contract_locked') {
        const age = t - reply.tick;
        if (age >= 20) continue;
        // Long-range coordination is readable at the endpoints without crossing the battlefield.
        if (!ducking.suppressCommsLines && a.distanceToSquared(b) < 2.2 ** 2) this.line(a, b, .012, '#E0BA73', 'aaBeam');
        const radius = (.19 + .12 * age / 20) * (ducking.suppressCommsLines ? .72 : 1);
        this.circle(a, radius, '#E0BA73', 'factionRing');
        this.circle(b, radius, '#E0BA73', 'factionRing');
        const target = !ducking.suppressCommsLines ? states[index.ids.get(operation.targetId ?? '') ?? -1] : undefined;
        if (target) {
          const p = vec(target, 1.12);
          this.circle(p, 0.2, '#FFCF69');
          for (let j = 0; j < 4; j++) {
            const d = new T.Vector3(Math.cos((j * Math.PI) / 2), 0, Math.sin((j * Math.PI) / 2));
            this.line(p.clone().addScaledVector(d, 0.12), p.clone().addScaledVector(d, 0.24), 0.016, '#FFF1B0');
          }
        }
      } else if (t - e.tick <= 20) {
        this.circle(b, ducking.suppressCommsLines ? .13 : .18, '#E0BA73', 'factionRing');
        if (ducking.suppressCommsLines || a.distanceToSquared(b) >= 2.2 ** 2) continue;
        for (let j = 0; j < 6; j++) {
          const start = (j + (t % 10) / 10) / 6;
          this.line(this.start.lerpVectors(a, b, start), this.end.lerpVectors(a, b, Math.min(1, start + .08)),
            .010, '#E0BA73', 'aaBeam');
        }
      }
    }
    return this.flush();
  }
  private flush() {
    for (const m of this.batches) {
      if (!m.count) continue;
      const fade = m.geometry.getAttribute('fxFade');
      if (fade instanceof T.InstancedBufferAttribute) {
        fade.clearUpdateRanges();
        fade.addUpdateRange(0, m.count);
        fade.needsUpdate = true;
      }
      if (m.name === 'cone') m.geometry.getAttribute('sweep').needsUpdate = true;
      m.instanceMatrix.clearUpdateRanges();
      m.instanceMatrix.addUpdateRange(0, m.count * 16);
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) {
        m.instanceColor.clearUpdateRanges();
        m.instanceColor.addUpdateRange(0, m.count * 3);
        m.instanceColor.needsUpdate = true;
      }
    }
    return this.monsterTargets;
  }
  dispose() {
    disposeTree(this.root);
  }
}
