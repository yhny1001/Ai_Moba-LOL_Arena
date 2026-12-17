import { ChampionClassSchema } from '@arena/protocol';
import type { ChampionClass } from '@arena/protocol';
import { Color, Euler, Quaternion, Vector3 } from 'three';
import type { Group, Mesh } from 'three';
import { glow } from './builder.js';
import type { Point3, VoxelMeshBuilder, VoxelPaint } from './builder.js';
import { hoop, jewel, Sculpture } from './sculpt.js';
import { CATALOG_WEAPONS, LOL_WEAPON_CATALOG } from './catalog-weapons.js';
import { CATALOG_PATTERNS, METALS, PATTERNS } from './weapon-patterns.js';
import type { Form, Metal, Mount } from './weapon-patterns.js';

export interface WeaponSpec {
  readonly weaponId: string; readonly class: ChampionClass; readonly form: Form;
  readonly metal: Metal; readonly mount: Mount; readonly pattern: string;
}
export const WEAPON_CATALOG: readonly WeaponSpec[] = Object.freeze(ChampionClassSchema.options.flatMap(role =>
  PATTERNS[role].map(([weaponId, form, metal, pattern, mount]) =>
    Object.freeze({ weaponId, class: role, form, metal, pattern, mount: mount ?? 'single' }))));
const known = new Map(WEAPON_CATALOG.map(spec => [spec.weaponId, spec]));
const signatures = new Map<string, typeof LOL_WEAPON_CATALOG[number]>(LOL_WEAPON_CATALOG.map(spec => [spec.weaponId, spec]));
// The carved rifle points along +X. In a stance +Y is the blade / muzzle axis, -Z its top.
const gunGripBasis = new Quaternion().setFromEuler(new Euler(-Math.PI/2, -Math.PI/2, 0));
type Shape = Omit<WeaponSpec, 'class'>;
const patterns = new Map<string, Shape>(known);
for (const [weaponId, form, metal, pattern] of CATALOG_PATTERNS)
  patterns.set(weaponId, { weaponId, form, metal, pattern, mount: 'single' });
export const WEAPON_IDS: readonly string[] = Object.freeze(WEAPON_CATALOG.map(spec => spec.weaponId));

const keywords: readonly [RegExp, string][] = [
  [/hook|claw|grapple/i, 'hook'], [/gatling|minigun/i, 'rune_gatling'], [/pistol|revolver/i, 'twin_arc_pistols'],
  [/crossbow/i, 'comet_crossbow'], [/bow/i, 'refract_railbow'], [/rifle|carbine|blaster|cannon/i, 'pulse_rifle'],
  [/shield|aegis|bulwark/i, 'aegis_towershield'], [/hammer|maul/i, 'magma_warhammer'], [/wrench|turret/i, 'mech_wrench'],
  [/codex|book|tome|grimoire/i, 'gilded_codex'], [/shuriken/i, 'tri_shuriken'], [/katana/i, 'crimson_katana'],
  [/twin.*blade|rapier|dagger/i, 'void_twin_rapiers'], [/sword|blade/i, 'frost_greatsword'],
  [/spear|lance/i, 'dragonbone_spear'], [/scythe|sickle/i, 'reaper_scythe'], [/staff|scepter|wand/i, 'crescent_kagura_staff'],
  [/orb|sphere/i, 'astral_orb'], [/lantern/i, 'holy_lantern'], [/harp|lyre/i, 'lyre_of_echoes'], [/flute|fan/i, 'jade_flute_fan'],
];
function hashId(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

function blueprint(id: string, role?: ChampionClass) {
  const signature = signatures.get(id);
  if (signature) return signature;
  const design = CATALOG_WEAPONS.get(id);
  if (design) return { ...patterns.get(design.model)!, class: design.role };
  const standard = known.get(id) ?? (id === 'mag_claw' ? known.get('hook') : undefined);
  if (standard) return standard;
  const keyword = keywords.find(([re]) => re.test(id));
  if (keyword) return known.get(keyword[1])!;
  const pool = role ? WEAPON_CATALOG.filter(spec => spec.class === role) : WEAPON_CATALOG;
  return pool[hashId(id) % pool.length]!;
}

export function getWeaponSpec(weaponId: string, championClass?: ChampionClass): WeaponSpec {
  const template = blueprint(weaponId, championClass);
  if (weaponId === template.weaponId) return template;
  const design = CATALOG_WEAPONS.get(weaponId);
  if (design) return { ...template, weaponId, class: design.role, metal: design.metal ?? template.metal,
    mount: design.offHand ? 'paired' : template.mount };
  return { ...template, weaponId, class: championClass ?? template.class };
}

export interface WeaponIconSpec {
  weaponId: string;
  name: string;
  form: Form;
  mount: Mount;
  /** Top row first, / separates rows and @ locates the grip. */
  pattern: string;
  offHandPattern?: string;
  palette: { shadow: number; metal: number; edge: number; energy: number; gilding: number; leather: number };
}

function customSeed(id: string) {
  return known.has(id) || signatures.has(id) || CATALOG_WEAPONS.has(id) || id === 'mag_claw' ? undefined : hashId(id);
}

function paletteFor(metalId: Metal, seed?: number) {
  const [shadow, metal, edge, light] = METALS[metalId];
  const energy = seed === undefined ? light : new Color().setHSL((seed % 360) / 360, .76, .65).getHex();
  const gilding = [0xdca85c, 0xdbc595, 0xdfab84][(seed ?? 0) % 3]!;
  return { shadow, metal, edge, energy, gilding, leather: 0x805743 };
}

export function getWeaponIconSpec(weaponId: string, championClass?: ChampionClass): WeaponIconSpec {
  const spec = getWeaponSpec(weaponId, championClass);
  const design = signatures.get(weaponId) ?? CATALOG_WEAPONS.get(weaponId);
  const offHandPattern = design?.offHand ? patterns.get(design.offHand)!.pattern : undefined;
  return { weaponId, name: design?.name ?? weaponId, form: spec.form, mount: spec.mount,
    pattern: spec.pattern, offHandPattern, palette: paletteFor(spec.metal, customSeed(weaponId)) };
}

function carve(b: VoxelMeshBuilder, spec: Shape, templateId: string, seed?: number) {
  const { shadow, metal, edge: bevel, energy: accent, gilding: gild, leather } = paletteFor(spec.metal, seed);
  const lit = glow(accent), rows = spec.pattern.split('/');
  const top = rows.findIndex(row => row.includes('@')), grip = rows[top]!.indexOf('@');
  const inks: Record<string, VoxelPaint> = { s: shadow, m: metal, h: bevel, e: lit, g: gild, w: leather, '@': 0x63483f };
  if (templateId === 'gilded_codex') { inks.h = 0xfff0ce; inks.m = 0xb69573; inks.s = 0x4b4862; }
  const depth = { blade: 1, pole: 1, hammer: 3, shield: 2, bow: 1, gun: 2, relic: 2, wheel: 1, gauntlet: 2 }[spec.form];
  for (const [j, row] of rows.entries()) for (const [i, glyph] of [...row].entries()) {
    const paint = inks[glyph];
    if (paint === undefined) continue;
    const x = i - grip, y = top - j;
    const edge = [row[i - 1], row[i + 1], rows[j - 1]?.[i], rows[j + 1]?.[i]].some(c => !c || c === ' ');
    const thickness = Math.max(0, depth - Number(edge) - Number(glyph === 'w' && depth > 1));
    let surface = 0;
    if (spec.form === 'shield') surface = Math.max(-2, 1 - Math.floor(Math.abs(x) / 2));
    if (templateId === 'gilded_codex') surface = Math.round(Math.sin(Math.abs(x) / 2) * 1.35);
    b.box(x, y, surface - thickness, x, y, surface + thickness, glyph === 'e' ? metal : paint);
    b.set(x, y, surface + thickness, paint).set(x, y, surface - thickness, paint);
  }

  if (spec.form === 'gun') {
    const muzzle = Math.max(...rows.map(row => row.trimEnd().length)) - grip;
    const y = top - rows.findIndex(row => row.trimEnd().length === muzzle + grip);
    const barrels = templateId === 'jinx_powpow' ? [[-2,-2],[-2,2],[1,-3],[1,3],[3,0]]
      : templateId === 'graves_shotgun' ? [[0,-2],[0,2]]
      : templateId === 'rune_gatling' ? [[-1, -2], [-1, 2], [2, 0], [0, 0]]
      : templateId === 'pulse_rifle' ? [[0, -1], [0, 2]] : [[0, 0]];
    for (const [dy = 0, dz = 0] of barrels) {
      b.box(muzzle - 3, y + dy - 1, dz - 1, muzzle, y + dy + 1, dz + 1, metal);
      hoop(b, [muzzle + 1, y + dy, dz], 1.2, 1.2, 'yz', bevel);
      b.set(muzzle + 1, y + dy, dz, lit);
    }
  }
  if (['refract_railbow', 'crane_longbow', 'ashe_frostbow', 'varus_darkbow'].includes(templateId)) {
    const end = rows[0]!.trimEnd().length - 1 - grip;
    b.stroke([[end, top, 0], [end + 1, 0, 0], [end, top - rows.length + 1, 0]], lit);
    if (templateId === 'refract_railbow') {
      b.box(-2, 0, -1, end + 3, 0, -1, metal).set(end + 4, 0, -1, lit);
      b.box(-2, 1, 1, end + 2, 1, 1, bevel);
    }
  }
  if (templateId === 'hook') {
    for (const s of [-1, 1]) {
      b.stroke([[s * 2, 2, 1], [s * 4, 4, 3], [s * 4, 7, 4], [s * 2, 8, 5]], metal, 1);
      b.stroke([[s * 4, 7, 5], [s * 2, 8, 5], [s, 7, 6]], lit);
    }
    hoop(b, [0, 0, -1], 2.7, 2.7, 'xz', gild);
  }
  if (templateId === 'tri_shuriken') {
    b.clearBox(-20, -20, -20, 20, 20, 20);
    for (let i = 0; i < 3; i++) {
      const t = 2 * Math.PI * i / 3, point = (u: number, v: number, z: number): Point3 =>
        [u * Math.cos(t) - v * Math.sin(t), u * Math.sin(t) + v * Math.cos(t), z];
      for (let r = 2; r <= 9; r++) {
        const sweep = Math.round((r - 2) ** 2 / 17), width = Math.max(0, Math.round((9 - r) / 3));
        b.stroke([point(r, sweep - width, 0), point(r, sweep + width, 0)], metal, 1);
        b.stroke([point(r, sweep + width, 1), point(r, sweep + width + 1, 0)], bevel);
        b.stroke([point(r, sweep, 1)], lit);
      }
    }
    hoop(b, [0, 0, 0], 2.4, 2.4, 'xy', gild, 0, 2 * Math.PI, 1);
  }
  if (templateId === 'astral_orb' || templateId === 'meteor_orrery') {
    b.sphere(0, 6, 0, 3.45, metal);
    jewel(b, -1, 7, 2, 2, 2, 1, lit, bevel);
    hoop(b, [0, 6, 0], 5.6, 3.0, 'xz', gild);
  }
  if (templateId === 'jade_flute_fan') {
    b.stroke([[-3, -2, 2], [5, 7, 2]], 0x79ab88, 1);
    for (const n of [0, 2, 4]) b.set(n, n + 2, 3, shadow);
  }
  if (templateId === 'gilded_codex') {
    for (const s of [-1,1]) {
      b.stroke([[s,0,-2],[s*4,0,-1],[s*6,1,-2],[s*6,top,-2]],0x554761);
      b.stroke([[s*2,1,3],[s*3,2,3],[s*4,2,3]],0xb68c65);
    }
    b.box(-1,-1,-2,1,top-1,-2,gild);
    b.stroke([[0,-1,1],[1,-3,1],[2,-4,2]],0xbc5863);
  }
  if (templateId === 'crescent_kagura_staff') {
    for (const s of [-1,1]) {
      b.stroke([[s*3,top-4,0],[s*3,top-6,1]],gild);
      b.sphere(s*3,top-7,1,1.4,gild).set(s*3,top-8,1,shadow);
      b.stroke([[s*2,top-8,0],[s*3,top-10,1],[s*2,top-11,1]],0xe7d7e9);
    }
  }
  if (templateId === 'magma_warhammer') {
    for (const z of [-3,3]) {
      b.stroke([[-4,top-1,z],[-2,top-2,z],[-1,top-1,z],[1,top-3,z],[3,top-2,z]],lit);
      b.set(0,top-1,z,bevel);
    }
  }
  if (templateId === 'holy_lantern') {
    b.clearBox(-9,-20,-8,9,20,8);
    hoop(b,[0,1,0],2.5,2.4,'xy',gild);
    b.disc(0,-1,0,1.5,shadow).disc(0,-2,0,2.2,gild).disc(0,-3,0,3.3,metal);
    for (const x of [-2,2]) for (const z of [-2,2]) {
      b.stroke([[x,-3,z],[x,-6,z],[x*0.7,-9,z*0.7]],gild);
    }
    b.ellipsoid(0,-6,0,1.5,2.4,1.5,lit).set(0,-4,0,0xfff2cb);
    b.disc(0,-9,0,2.6,gild).set(0,-10,0,lit);
  }
  if (templateId === 'gragas_cask') {
    b.cylinder(0,-4,4,0,4.6,leather);
    for (const y of [-4,0,4]) hoop(b,[0,y,0],4.8,4.8,'xz',metal,0,Math.PI*2,1);
    b.disc(0,5,0,3.8,leather).set(1,6,1,gild);
  }
  if (templateId === 'caitlyn_rifle') {
    b.box(0,4,-1,5,5,1,shadow);
    for (const x of [0,5]) hoop(b,[x,5,0],1.6,1.6,'yz',gild);
    b.set(6,5,0,lit);
  }
  if (templateId === 'thresh_chain_scythe') {
    for (let i=0;i<5;i++) hoop(b,[0,-i*2,0],1.2,1.6,i%2 ? 'xy' : 'yz',i%2 ? metal : lit);
  }
  if (templateId === 'ahri_orb') {
    b.sphere(0,5,0,3.5,lit);
    hoop(b,[0,5,0],4.6,3.6,'xz',bevel,.3,5.6);
  }
  if (templateId === 'twisted_cards') {
    for (const [x,y,color] of [[-2,2,0xe04d57],[1,4,0x6daafb],[4,6,0xffce44]] as const) {
      b.box(x-1,y-2,2,x+1,y+2,2,gild);
      jewel(b,x,y,3,1,2,1,glow(color),bevel);
    }
  }
  if (seed !== undefined) {
    const x = (seed >>> 9) % 3 - 1;
    jewel(b, x, 1, depth, 1, 1 + ((seed >>> 5) % 3), 1, gild, lit);
  }
}

export class WeaponAttachment extends Sculpture {
  readonly mainHand: Group;
  readonly offHand?: Group;
  readonly shoulder?: Group;
  private readonly floats: boolean;
  private readonly edges = new Map<Group, { mesh: Mesh; base: Vector3; tip: Vector3 }>();
  readonly gripCorrection = { R: new Quaternion(), L: new Quaternion() };

  constructor(readonly spec: WeaponSpec, template: WeaponSpec) {
    const design = CATALOG_WEAPONS.get(spec.weaponId);
    const signature = signatures.get(spec.weaponId);
    const seed = customSeed(spec.weaponId);
    const scale = seed === undefined ? 1 : 0.90 + ((seed >>> 18) % 20) / 100;
    const size = (spec.form === 'gun' || spec.form === 'gauntlet' ? 0.037 : 0.042) * scale;
    super(spec.weaponId, size, seed !== undefined ? undefined : 'weapon/' + (design ? spec.weaponId : template.weaponId));
    this.mainHand = this.joint(this.root, 'mainHand');
    this.floats = ['gilded_codex', 'astral_orb', 'meteor_orrery', 'runic_obelisk', 'ahri_orb', 'xerath_arc', 'syndra_crown'].includes(template.weaponId);
    const makeHand = (hand: Group, sign: number, model: Shape) => {
      this.part(hand, 'profile-' + model.weaponId, b => carve(b, { ...model, metal: spec.metal }, model.weaponId, seed));
      hand.rotation.order = 'YXZ';
      hand.rotation.set(-0.23, sign * (spec.form === 'gun' ? -0.48 : 0.12), sign * 0.16);
      if (spec.mount === 'paired') hand.position.x = -sign * size * 4;
    };
    makeHand(this.mainHand, 1, template);
    if (this.floats) this.mainHand.position.y = 0.10;
    if (spec.mount === 'paired') {
      this.offHand = this.joint(this.root, 'offHand');
      const offHand = signature?.offHand ?? design?.offHand;
      makeHand(this.offHand, -1, offHand ? patterns.get(offHand)! : template);
    }
    if (spec.mount === 'shoulder') {
      this.shoulder = this.joint(this.root, 'shoulder', -4.8, 0.8, -0.7);
      this.part(this.shoulder, 'clockwork-sentry', b => {
        b.disc(0, 0, 0, 2.5, 0x58687d).box(-2, 1, -1, 2, 3, 1, 0xb6c5d4)
          .box(-2, 2, 2, -1, 3, 5, 0x465671).box(1, 2, 2, 2, 3, 5, 0x465671)
          .set(-1, 3, 5, glow(0x80ddff)).set(1, 3, 5, glow(0x80ddff)).set(0, 4, 0, 0xe2b265);
      });
    }
  }

  /** Present the profiles to the high broadcast camera; both grips stay in their palms. */
  attach(right: Group, left: Group, shoulder: Group) {
    const carry = (hand: Group, socket: Group, sign: number, gripForm: Form) => {
      socket.add(hand);
      hand.position.set(0,0,0);
      const form = this.spec.form;
      // The arm already leans forward. A lateral cant carries long blades clear of the hair.
      hand.rotation.set(form === 'gun' ? 0.13 : 0.02,
        form === 'gun' ? (sign === 1 ? -2.42 : -0.76) : -sign * 0.18,
        sign * (form === 'gun' ? 0.06 : form === 'shield' ? 0.62 : 1.03), 'YXZ');
      if (form === 'gun' && signatures.has(this.spec.weaponId)) hand.rotation.set(0, -Math.PI/2, 0, 'YXZ');
      if (this.floats) { hand.position.set(-sign * 0.12,0.10,0.18); hand.rotation.x = -0.39; }
      const correction = this.gripCorrection[sign === 1 ? 'R' : 'L'];
      correction.copy(hand.quaternion).invert();
      if (gripForm === 'gun') correction.premultiply(gunGripBasis);
    };
    carry(this.mainHand,right,1,this.spec.form);
    if (this.offHand) {
      const offHand = signatures.get(this.spec.weaponId)?.offHand ?? CATALOG_WEAPONS.get(this.spec.weaponId)?.offHand;
      carry(this.offHand,left,-1,offHand ? patterns.get(offHand)!.form : this.spec.form);
    }
    if (this.shoulder) shoulder.add(this.shoulder);
  }

  /** Two actual vertices on the blade, in world coordinates after both wrist and weapon animation. */
  getBladeEdge(base: Vector3, tip: Vector3, hand: 'R' | 'L' = 'R'): boolean {
    const grip = hand === 'R' ? this.mainHand : this.offHand;
    if (!grip) return false;
    let edge = this.edges.get(grip);
    if (!edge) {
      const mesh = grip.children[0] as Mesh;
      const vertices = mesh.geometry.getAttribute('position');
      const point = new Vector3(), end = new Vector3(), start = new Vector3();
      for (let i=0;i<vertices.count;i++) {
        point.fromBufferAttribute(vertices,i);
        if (point.lengthSq() > end.lengthSq()) end.copy(point);
      }
      const inner = end.clone().multiplyScalar(.4);
      let distance = Infinity;
      for (let i=0;i<vertices.count;i++) {
        point.fromBufferAttribute(vertices,i);
        const d = point.distanceToSquared(inner);
        if (d < distance) { distance = d; start.copy(point); }
      }
      edge = { mesh, base: start, tip: end };
      this.edges.set(grip, edge);
    }
    edge.mesh.updateWorldMatrix(true, false);
    base.copy(edge.base).applyMatrix4(edge.mesh.matrixWorld);
    tip.copy(edge.tip).applyMatrix4(edge.mesh.matrixWorld);
    return true;
  }

  override update(t: number) {
    super.update(t);
    if (this.floats) {
      this.mainHand.position.y = 0.10 + 0.025 * Math.sin(t * 2.8);
      this.mainHand.rotation.y = -0.21 + 0.18 * Math.sin(t * 1.4);
    }
  }
  override dispose() {
    this.edges.clear();
    this.mainHand.removeFromParent(); this.offHand?.removeFromParent(); this.shoulder?.removeFromParent();
    super.dispose();
  }
}

export function createWeaponModel(weaponId: string, championClass?: ChampionClass) {
  return new WeaponAttachment(getWeaponSpec(weaponId, championClass), blueprint(weaponId, championClass));
}
