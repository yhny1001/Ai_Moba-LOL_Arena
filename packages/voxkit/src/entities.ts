import type { MatchReplayPackage, MinionState, Side, StructureSite, TurretTier, WardState } from '@arena/protocol';
import type { Group } from 'three';
import { glow, VoxelMaterials } from './builder.js';
import type { VoxelMeshBuilder } from './builder.js';
import { createMonsterRig } from './monsters.js';
import { hoop, jewel, lock, Sculpture, SIDE_COLOR } from './sculpt.js';
export { createMonsterRig, MonsterRig } from './monsters.js';
export type { MonsterKind, MonsterOptions } from './monsters.js';
export type { DragonElement } from './dragons.js';

export type MinionKind = MinionState['kind'];
export type WardKind = WardState['kind'];
export type SummonKind = Extract<MatchReplayPackage['entities'][number], {kind: 'summon'}>['summonKind'];
const factions = {
  blue: { cloth: 0x416da8, dark: 0x374d6c, metal: 0xbbcbd9, trim: 0xe1edf0, energy: SIDE_COLOR.blue },
  red: { cloth: 0xb65262, dark: 0x6e3d50, metal: 0xd3ab79, trim: 0xf4d698, energy: SIDE_COLOR.red },
};
type Armor = typeof factions[Side];

function soldierHead(b: VoxelMeshBuilder, kind: MinionKind, p: Armor) {
  b.ellipsoid(0, 0, 0, 2.95, 2.7, 2.55, p.metal)
    .box(-2, -1, 2, 2, 0, 2, p.dark).set(-1, 0, 3, glow(p.energy)).set(1, 0, 3, glow(p.energy));
  if (kind === 'ranged') {
    b.disc(0, 1, 0, 3.65, p.trim).disc(0, 2, 0, 3.3, p.cloth);
    lock(b, [[0, 2, 0, 2.65], [0, 4, 0, 1.9], [-1, 5, -1, 1.25], [-2, 6, -1, 0.7]], p.cloth, p.energy);
  } else if (kind === 'super') {
    b.box(-2, 1, -2, 2, 2, 1, p.dark).box(-2, 1, 2, 2, 1, 2, p.trim).set(0, 2, 2, glow(p.energy));
  } else {
    b.stroke([[0, 2, 2], [0, 3, 0], [0, 3, -2], [0, 2, -3]], p.cloth, 1);
    b.stroke([[-2, 1, 2], [0, 1, 3], [2, 1, 2]], p.trim);
  }
}

export class MinionRig extends Sculpture {
  readonly body: Group; readonly head?: Group; readonly armL?: Group; readonly armR?: Group; readonly legL?: Group; readonly legR?: Group;
  readonly wheels: Group[] = [];
  private lastTimeSec?: number;
  private moveWeight = 1;
  private phase = 0;
  private wheelAngle = 0;

  constructor(readonly side: Side, readonly kind: MinionKind) {
    super(side + '-' + kind, kind === 'super' ? 0.086 : kind === 'siege' ? 0.071 : 0.061, 'minion/' + side + '/' + kind);
    const p = factions[side];
    this.body = this.joint(this.root, 'body');
    if (kind === 'siege') {
      this.part(this.body, 'ironbound-carriage', b => {
        b.box(-3, 2, -4, 3, 4, 4, 0x986b4e).box(-3, 4, -4, 3, 4, 4, p.dark)
          .box(-2, 5, -3, 2, 5, 2, p.cloth);
        for (const z of [-2,2]) b.box(-3, 2, z, 3, 4, z, p.metal);
        for (const x of [-3,3]) b.box(x, 4, -4, x, 5, -3, p.trim).set(x,5,2,p.energy);
      });
      const gun = this.joint(this.body, 'barrel', 0, 5.4, -0.6); gun.rotation.x = -0.17;
      this.part(gun, 'banded-cannon', b => {
        b.ellipsoid(0, 0, 0, 2.7, 2.45, 2.9, p.cloth).box(-1,-1,1,1,1,7,p.dark);
        for (const z of [2,6,7]) hoop(b,[0,0,z],2,2,'xy',z === 7 ? p.metal : p.trim);
        b.set(0,0,7,glow(p.energy));
      });
      for (const s of [-1,1]) for (const z of [-2.7,2.7]) {
        const wheel = this.joint(this.body,'wheel-' + s + '-' + z,s*3.6,2.4,z);
        const mesh = this.part(wheel,'spoked-wheel',b => {
          b.cylinder(0,-1,1,0,2.25,p.dark).disc(0,1,0,1.7,0xb28862);
          b.box(-1,1,0,1,1,0,p.trim).box(0,1,-1,0,1,1,p.trim).set(0,2,0,p.metal);
        });
        mesh.rotation.z = -s * Math.PI / 2; this.wheels.push(wheel);
      }
    } else {
      const heavy = kind === 'super', shoulder = heavy ? 3.5 : 2.25;
      this.part(this.body, 'tabard', b => {
        b.ellipsoid(0, 4, 0, heavy ? 3.65 : 2.6, 2.8, heavy ? 2.8 : 2.0, p.cloth)
          .box(-2, 3, 1, 2, 5, 2, p.dark);
        jewel(b,0,4,2,heavy ? 2 : 1,2,1,p.metal,glow(p.energy));
        b.box(-2,2,-1,2,2,1,p.trim).box(-1,1,2,1,2,2,p.cloth);
      });
      const head = this.joint(this.body, 'head', 0, heavy ? 8 : 7, 0);
      this.head = head;
      this.part(head,'helmet',b => soldierHead(b,kind,p));
      const limb = (s: number, arm: boolean) => {
        const name = (arm ? 'arm' : 'leg') + (s === 1 ? 'L' : 'R');
        const joint = this.joint(this.body,name,s*(arm ? shoulder : 1.3),arm ? 5.6 : 2.5,0);
        this.part(joint,name + '-armour',b => {
          if (!arm) {
            b.box(-1,-2,-1,1,0,1,p.dark).box(-1,-2,0,1,-2,2,p.metal);
          } else if (heavy) {
            b.ellipsoid(0,0,0,2.45,2.2,2.4,p.metal).ellipsoid(s,-2,1,2.15,2.45,2.3,p.dark);
            jewel(b,0,1,0,2,2,2,p.cloth,glow(p.energy));
            b.box(s-1,-3,2,s+1,-2,3,p.trim);
          } else {
            b.ellipsoid(0,0,0,1.65,1.8,1.6,p.metal).box(-1,-2,0,1,-1,1,p.dark);
            if (s === 1 && kind === 'melee') {
              b.box(-1,-3,2,2,1,3,p.trim).box(0,-2,3,1,0,4,p.cloth).set(1,-1,4,p.energy);
            } else if (s === -1 && kind === 'melee') {
              b.box(-2,-2,1,-2,2,2,p.metal).set(-2,3,2,p.trim).box(-3,-1,2,-1,-1,2,p.trim);
            } else if (s === -1) {
              b.box(-2,-3,1,-2,3,1,0x947356); jewel(b,-2,4,1,1,2,1,p.trim,glow(p.energy));
            }
          }
        });
        return joint;
      };
      this.armL = limb(1,true); this.armR = limb(-1,true); this.legL = limb(1,false); this.legR = limb(-1,false);
    }
  }

  override update(timeSec: number, moving = true) {
    super.update(timeSec);
    const cadence = this.kind === 'super' ? 6.8 : 8.2;
    const dt = this.lastTimeSec === undefined ? -1 : timeSec - this.lastTimeSec;
    this.lastTimeSec = timeSec;
    if (dt < 0 || dt > 0.5) {
      this.moveWeight = moving ? 1 : 0;
      this.phase = (timeSec * cadence) % (Math.PI * 200);
      this.wheelAngle = moving ? (timeSec * 4.2) % (Math.PI * 200) : 0;
    } else {
      const blend = -Math.expm1(-14 * dt);
      this.moveWeight += ((moving ? 1 : 0) - this.moveWeight) * blend;
      this.phase = (this.phase + dt * cadence * (0.25 + 0.75 * this.moveWeight)) % (Math.PI * 200);
      this.wheelAngle = (this.wheelAngle + dt * 4.2 * this.moveWeight) % (Math.PI * 200);
    }
    if (this.armL && this.armR && this.legL && this.legR) {
      const stride = Math.sin(this.phase);
      const swing = stride * (this.kind === 'super' ? 0.5 : 0.46) * this.moveWeight;
      const breath = Math.sin(timeSec * 2.8) * (1 - this.moveWeight);
      this.armL.rotation.x = this.legR.rotation.x = swing;
      this.armR.rotation.x = this.legL.rotation.x = -swing;
      const splay = 0.055 + 0.04 * Math.abs(stride) * this.moveWeight + 0.015 * breath;
      this.armL.rotation.z = splay;
      this.armR.rotation.z = -splay;
      this.body.position.y = Math.abs(Math.cos(this.phase)) * 0.026 * this.moveWeight + 0.008 * breath;
      this.body.rotation.x = 0.07 * this.moveWeight + 0.015 * breath;
      this.body.rotation.y = -stride * 0.075 * this.moveWeight;
      if (this.head) {
        this.head.rotation.y = stride * 0.05 * this.moveWeight;
        this.head.rotation.x = -0.04 * this.moveWeight;
      }
    } else {
      this.body.position.y = Math.abs(Math.sin(this.wheelAngle * 2)) * 0.014 * this.moveWeight;
      this.body.rotation.z = Math.sin(this.wheelAngle) * 0.016 * this.moveWeight;
      for (const wheel of this.wheels) wheel.rotation.x = this.wheelAngle;
    }
  }
}
export const createMinionRig = (side: Side, minionKind: MinionKind) => new MinionRig(side,minionKind);

export type StructureModelSpec = { side: Side; id?: string; hp?: number } & (
  { kind: 'turret'; tier: TurretTier; platesRemaining?: number } | { kind: 'inhibitor' | 'nexus' }
);

function octagon(b: VoxelMeshBuilder, radius: number, y0: number, y1: number, color: number) {
  for (let x = -radius; x <= radius; x++) for (let z = -radius; z <= radius; z++)
    if (Math.abs(x) + Math.abs(z) <= radius + Math.floor(radius * 0.48)) b.box(x,y0,z,x,y1,z,color);
}

export class StructureRig extends Sculpture {
  readonly upperMaterials = new VoxelMaterials();
  readonly crystalMaterials = new VoxelMaterials();
  readonly intact: Group; readonly ruins: Group; readonly crystal: Group;
  readonly plates: Group[] = [];
  readonly rings: Group[] = [];
  private readonly crystalHeight: number;

  constructor(readonly spec: StructureModelSpec) {
    const tier = spec.kind === 'turret' ? spec.tier : spec.kind;
    super(spec.id ?? spec.side + '-' + tier, 0.083, 'structure/' + spec.side + '/' + spec.kind + '/' + tier);
    const p = factions[spec.side], stone = spec.side === 'blue' ? 0xc2cbd1 : 0xd7c3b9, shadow = 0x908d92;
    const radius = spec.kind === 'nexus' ? 9 : spec.kind === 'inhibitor' ? 6 : 5;
    // Keep only the ground-flush plinth (y = 0) permanently opaque so heroes walking inside
    // the fountain/Nexus footprint never clip waist-deep into opaque stone steps.
    this.part(this.root,'sandstone-foundation',b => {
      octagon(b,radius,0,0,shadow);
      octagon(b,radius-1,0,0,stone);
      for (const sign of [-1, 1]) {
        for (const offset of [-2, 0, 2]) {
          b.set(sign * radius, 0, offset, p.dark).set(offset, 0, sign * radius, p.dark);
        }
        b.box(-1, 0, sign * (radius - 1), 1, 0, sign * (radius - 1), p.trim);
      }
    });
    this.intact = this.joint(this.root,'intact'); this.ruins = this.joint(this.root,'ruins');
    this.part(this.intact,'raised-plinth',b => {
      octagon(b,radius,1,1,stone); octagon(b,radius-1,2,2,p.metal);
      for (const sign of [-1, 1]) {
        b.box(-1, 2, sign * (radius - 1), 1, 2, sign * (radius - 1), p.trim);
      }
      if (spec.kind === 'nexus') { octagon(b,radius-2,3,3,stone); octagon(b,radius-3,4,4,p.dark); }
      else { octagon(b,radius-2,3,3,stone); }
    }, this.unit, this.upperMaterials);
    let height: number;
    if (spec.kind === 'turret') {
      const rank = { outer: 0, inner: 1, inhibitor: 2, nexus: 3 }[spec.tier], top = 10 + rank * 2;
      this.part(this.intact,'buttressed-spire',b => {
        octagon(b,3,3,top-2,stone); octagon(b,4,top-2,top-1,shadow); octagon(b,4,top,top,p.metal);
        for (const s of [-1,1]) for (const d of [-1,1]) {
          b.box(s*3,3,d*3,s*3,6+rank,d*3,shadow);
          lock(b, [[s*2,top, d*2,1.5], [s*3,top+2,d*3,1.1], [s*3,top+3+rank,d*3,0.6]], p.metal, p.trim);
        }
        for (let y = 4; y <= top-2; y++) {
          const x = y % 4 === 0 ? 1 : 0;
          b.set(x,y,3,p.cloth).set(-x,y,-3,p.cloth).set(3,y,-x,p.cloth).set(-3,y,x,p.cloth);
        }
        for (let i = 0; i < rank; i++) hoop(b,[0,5+i*2,0],3.3,3.3,'xz',p.trim);
      }, this.unit, this.upperMaterials);
      if (spec.tier !== 'nexus' && (spec.tier === 'outer' || (spec.platesRemaining ?? 0) > 0)) for (let i = 0; i < 5; i++) {
        const angle = i * Math.PI * 2 / 5;
        const socket = this.joint(this.intact,'plate-mount-' + (i+1),4.4*Math.sin(angle),top-3,4.4*Math.cos(angle));
        socket.rotation.y = angle;
        this.part(socket,'empty-bronze-socket',b => b.box(-1,-1,-1,1,1,0,0x907555).set(0,0,1,0x695d58), this.unit, this.upperMaterials);
        const plate = this.joint(socket,'plate-' + (i+1));
        this.part(plate,'enamelled-energy-segment',b => b.box(-1,0,1,1,1,1,0xe3b870)
          .box(-1,1,2,1,1,2,glow(p.energy)).set(0,0,2,p.energy), this.unit, this.crystalMaterials);
        this.plates.push(plate);
      }
      height = top + 5 + rank;
    } else if (spec.kind === 'inhibitor') {
      this.part(this.intact,'octagonal-altar',b => {
        octagon(b,4,3,4,p.dark); hoop(b,[0,4,0],4.2,4.2,'xz',p.trim);
        for (const s of [-1,1]) for (const d of [-1,1])
          jewel(b,s*3,5,d*3,1,2,1,p.metal,p.energy);
      }, this.unit, this.upperMaterials);
      height = 8.5;
    } else {
      this.part(this.intact,'four-guardian-pillars',b => {
        for (const s of [-1,1]) for (const d of [-1,1]) {
          const x = s*5, z = d*5;
          b.box(x-1,3,z-1,x+1,7,z+1,stone).box(x-1,6,z-1,x+1,7,z+1,p.trim);
          b.set(x,5,z+d,p.energy); jewel(b,x,9,z,1,2,1,p.metal,glow(p.energy));
        }
        octagon(b,4,5,5,p.metal);
      }, this.unit, this.upperMaterials);
      height = 11;
    }
    this.crystal = this.joint(this.intact,'crystal',0,height,0); this.crystalHeight = this.crystal.position.y;
    this.part(this.crystal,'faceted-core',b => {
      const w = spec.kind === 'nexus' ? 4 : spec.kind === 'inhibitor' ? 3 : 2;
      const coreH = spec.kind === 'turret' ? w + 2 : w + 1;
      jewel(b,0,0,0,w,coreH,w,p.cloth,glow(p.energy));
      b.stroke([[0,coreH-1,1],[-1,1,w-1],[0,-1,w]],p.trim);
    }, this.unit, this.crystalMaterials);
    if (spec.kind === 'nexus') for (let i = 0; i < 2; i++) {
      const ring = this.joint(this.crystal,'orbital-ring-' + i);
      this.part(ring,'orbit-' + i,b => hoop(b,[0,0,0],5+i,5+i,'xz',i ? glow(p.energy) : p.trim), this.unit, this.crystalMaterials);
      ring.rotation.z = i === 0 ? 0.53 : -0.73; this.rings.push(ring);
    }
    // Keep collapsed ruins ankle-low so fallen gate turrets never form foreground rubble walls.
    this.part(this.ruins,'broken-masonry',b => {
      octagon(b, radius - 1, 1, 1, 0x45434c);
      for (let i = 0; i < 8; i++) {
        const angle = i * 2.39996, r = radius - 1 - (i % 2) * 0.8;
        const x = Math.round(Math.cos(angle) * r), z = Math.round(Math.sin(angle) * r);
        b.box(x - 1, 1, z, x, 1 + (i % 2), z + 1, i % 3 ? stone : p.dark);
        if (!(i % 3)) b.set(x, 2, z, p.trim);
      }
      b.stroke([[-2,1,-1],[0,1,0],[2,1,1]], 0x35323b);
    }, this.unit, this.upperMaterials);
    this.setPlates(spec.kind === 'turret' ? spec.platesRemaining ?? 5 : 0);
    this.setDestroyed(spec.hp === 0);
  }

  setPlates(platesRemaining: number) {
    const remaining = Math.min(5, Math.max(0, Math.floor(platesRemaining)));
    this.plates.forEach((plate,index) => { plate.visible = index < remaining; });
  }
  setDestroyed(destroyed: boolean, ageSeconds = Infinity) {
    this.intact.visible = !destroyed;
    this.ruins.visible = destroyed;
    const phase = Math.min(1, Math.max(0, ageSeconds / 0.42));
    this.ruins.position.y = destroyed ? Math.sin(phase * Math.PI) * (1 - phase) * 0.16 : 0;
  }
  override setHitFlash(i: number) {
    super.setHitFlash(i);
    this.upperMaterials.setHitFlash(i);
    this.crystalMaterials.setHitFlash(i);
  }
  override triggerHitFlash(t: number) {
    super.triggerHitFlash(t);
    this.upperMaterials.triggerHitFlash(t);
    this.crystalMaterials.triggerHitFlash(t);
  }
  override setStealthOpacity(o: number) {
    super.setStealthOpacity(o);
    this.upperMaterials.setStealthOpacity(o);
    this.crystalMaterials.setStealthOpacity(o);
  }
  setOcclusionOpacity(opacity: number) {
    this.setStealthOpacity(opacity);
  }
  override update(timeSec: number) {
    super.update(timeSec);
    this.upperMaterials.update(timeSec);
    this.crystalMaterials.update(timeSec);
    this.crystal.position.y = this.crystalHeight + 0.045 * Math.sin(timeSec * 2.2);
    this.crystal.rotation.y = timeSec * 0.85;
    this.rings.forEach((ring,i) => { ring.rotation.x = (i ? -1 : 1) * timeSec * 1.27; });
  }
  override dispose() {
    this.upperMaterials.dispose();
    this.crystalMaterials.dispose();
    super.dispose();
  }
}
export const createStructureRig = (spec: StructureModelSpec | StructureSite) => new StructureRig(spec);

export function createWardRig(side: Side, kind: WardKind) {
  const p = factions[side], rig = new Sculpture(side + '-' + kind, 0.049, 'ward/' + side + '/' + kind);
  rig.part(rig.root,'ward-housing',b => {
    b.disc(0,0,0,2.7,p.dark).cylinder(0,1,3,0,1.2,p.metal);
    if (kind === 'beacon') {
      for (const s of [-1,1]) b.stroke([[s,1,0],[s*2,4,0],[s*2,6,0]],p.trim,1);
      jewel(b,0,6,0,1,2,1,p.cloth,glow(p.energy));
      hoop(b,[0,7,0],3,3,'xz',glow(p.energy));
    } else {
      const iris = kind === 'control' ? 0xf78fa5 : 0xa6ec9c;
      b.ellipsoid(0,4,0,3,1.9,2,p.cloth);
      hoop(b,[0,4,1],2.7,1.6,'xy',p.trim); jewel(b,0,4,2,2,1,1,p.dark,glow(iris));
      b.set(0,4,4,p.dark);
      if (kind === 'control') for (const s of [-1,1]) b.stroke([[s*2,5,0],[s*3,7,0],[s*2,8,0]],p.metal);
    }
  });
  return rig;
}

export function createSummonRig(side: Side, kind: SummonKind) {
  if (kind === 'beacon') return createWardRig(side,kind);
  const p = factions[side];
  if (kind === 'herald') {
    const herald = createMonsterRig('herald');
    herald.root.name = side + '-summoned-herald'; herald.root.scale.setScalar(0.72);
    herald.part(herald.body,'summoners-seal-' + side,b => hoop(b,[0,6,1],5.2,4.5,'xz',glow(p.energy)));
    return herald;
  }
  const rig = new Sculpture(side + '-sentry',0.055,'sentry/' + side);
  rig.part(rig.root,'sentry-tripod',b => {
    for (let i = 0; i < 3; i++) {
      const a = i * 2 * Math.PI / 3; b.stroke([[0,3,0],[3*Math.cos(a),0,3*Math.sin(a)]],p.dark,1);
    }
    b.disc(0,3,0,2.65,p.metal).ellipsoid(0,5,0,2.7,2.1,2.3,p.cloth)
      .box(-1,4,1,1,5,5,p.dark).box(-1,5,4,1,6,5,p.metal).set(0,5,6,glow(p.energy));
  });
  return rig;
}
