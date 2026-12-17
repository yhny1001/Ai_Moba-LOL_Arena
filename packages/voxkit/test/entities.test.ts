import { DragonElementSchema, MinionKindSchema, MonsterKindSchema, RIFT_MAP_SPEC, SIDES } from '@arena/protocol';
import { Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { createMinionRig, createMonsterRig, createStructureRig, createSummonRig, createWardRig } from '../src/index.js';
import { geometryHash, inspectMeshes, materialsOf, sizeOf } from './geometry.js';

describe('lane units', () => {
  it.each(SIDES)('%s fields four distinct, articulated lane silhouettes', side => {
    const hashes=new Set<number>();
    for (const kind of MinionKindSchema.options) {
      const unit=createMinionRig(side,kind); unit.update(.12);
      inspectMeshes(unit.root); hashes.add(geometryHash(unit.root));
      if(kind==='siege') {
        expect(unit.wheels).toHaveLength(4); expect(unit.wheels[0]!.rotation.x).not.toBe(0);
      } else {
        expect(unit.armR!.rotation.x).toBe(unit.legL!.rotation.x);
        expect(unit.armL!.rotation.x).toBe(-unit.armR!.rotation.x);
      }
      unit.dispose();
    }
    expect(hashes.size).toBe(4);
  });
  it('reuses the geometry of repeated lane units and isolates team paint and hit state', () => {
    const a=createMinionRig('blue','melee'), b=createMinionRig('blue','melee'), red=createMinionRig('red','melee');
    const tabard=(unit: typeof a)=>(unit.body.getObjectByName('tabard') as Mesh);
    expect(tabard(a).geometry).toBe(tabard(b).geometry);
    expect(tabard(a).geometry.getAttribute('color').array).not.toEqual(tabard(red).geometry.getAttribute('color').array);
    a.setHitFlash(1);expect(materialsOf(b.root).every(m=>m.emissive.getHex()!==0xffffff)).toBe(true);
    a.dispose();b.dispose();red.dispose();
  });
  it('smoothly decelerates soldier stride and siege wheel spin at 60fps instead of snapping on stop', () => {
    const melee = createMinionRig('blue', 'melee');
    const siege = createMinionRig('red', 'siege');
    try {
      const dt = 1 / 60;
      let t = 240.1;
      melee.update(t, true);
      siege.update(t, true);
      const wheelBeforeStop = siege.wheels[0]!.rotation.x;
      const swingBeforeStop = melee.armL!.rotation.x;
      expect(Math.abs(swingBeforeStop)).toBeGreaterThan(0.1);
      expect(wheelBeforeStop).toBeGreaterThan(1);

      t += dt;
      melee.update(t, false);
      siege.update(t, false);
      // Neither soldier limbs nor siege wheels snap back to 0 in a single 60fps frame
      expect(Math.abs(melee.armL!.rotation.x)).toBeGreaterThan(0.05);
      expect(Math.abs(siege.wheels[0]!.rotation.x - wheelBeforeStop)).toBeLessThan(0.2);
    } finally {
      melee.dispose();
      siege.dispose();
    }
  });
});

describe('map structures', () => {
  it('accepts every authoritative map site, with four tower silhouettes and plating only on outer turrets', () => {
    const tiers=new Map<string,number>();
    for(const site of RIFT_MAP_SPEC.structures) {
      const rig=createStructureRig(site); inspectMeshes(rig.root);
      expect(rig.root.name).toBe(site.id);
      expect(rig.plates).toHaveLength(site.kind==='turret' && site.tier==='outer' ? 5 : 0);
      if(site.kind==='turret') tiers.set(site.tier,sizeOf(rig.root).y);
      rig.dispose();
    }
    const heights=['outer','inner','inhibitor','nexus'].map(t=>tiers.get(t)!);
    expect(new Set(heights).size).toBe(4); expect(heights).toEqual([...heights].sort((a,b)=>a-b));
  });
  it('switches all five segments separately, retaining the dark sockets and supporting rewind', () => {
    const a=createStructureRig({kind:'turret',tier:'outer',side:'blue',platesRemaining:3});
    const b=createStructureRig({kind:'turret',tier:'outer',side:'blue'});
    expect(a.plates.filter(p=>p.visible)).toHaveLength(3);
    for(const count of [5,4,3,2,1,0,3,5]) {
      a.setPlates(count);
      expect(a.plates.map(p=>p.visible)).toEqual(Array.from({length:5},(_,i)=>i<count));
      expect(a.plates.every(p=>p.parent?.getObjectByName('empty-bronze-socket')?.visible)).toBe(true);
    }
    a.setDestroyed(true); expect(a.ruins.visible).toBe(true); expect(a.intact.visible).toBe(false);
    a.setDestroyed(false); expect(a.intact.visible).toBe(true);
    a.setHitFlash(1);expect(materialsOf(b.root).every(m=>m.emissive.getHex()!==0xffffff)).toBe(true);
    a.dispose();b.dispose();
  });
  it('creates plate sockets for revised inner and inhibitor turrets only when the recording requests them', () => {
    for (const tier of ['inner','inhibitor','nexus'] as const) {
      const legacy = createStructureRig({ kind: 'turret', side: 'red', tier });
      const revised = createStructureRig({ kind: 'turret', side: 'red', tier, platesRemaining: 5 });
      expect(legacy.plates).toHaveLength(0);
      expect(revised.plates).toHaveLength(tier === 'nexus' ? 0 : 5);
      legacy.dispose(); revised.dispose();
    }
  });
  it('restores inhibitor crystals and seeks nexus spin and float by absolute time', () => {
    const inhib=createStructureRig({kind:'inhibitor',side:'red',hp:0});
    expect(inhib.ruins.visible).toBe(true);expect(inhib.intact.visible).toBe(false);
    inhib.setDestroyed(false);expect(inhib.intact.visible).toBe(true);expect(inhib.ruins.visible).toBe(false);
    const nexus=createStructureRig({kind:'nexus',side:'blue'});
    expect(nexus.root.getObjectByName('sandstone-foundation')).toBeDefined();
    expect(nexus.intact.getObjectByName('raised-plinth')).toBeDefined();
    expect(nexus.intact.getObjectByName('four-guardian-pillars')).toBeDefined();
    expect(nexus.crystal.getObjectByName('faceted-core')).toBeDefined();
    expect(sizeOf(nexus.root).y).toBeLessThan(1.5);
    expect(sizeOf(nexus.root.getObjectByName('sandstone-foundation')!).y).toBeLessThan(0.1);
    expect(sizeOf(nexus.ruins).y).toBeLessThan(0.25);
    const y=nexus.crystal.position.y; nexus.update(.6);
    expect(nexus.rings).toHaveLength(2);expect(nexus.rings[0]!.rotation.x).toBe(-nexus.rings[1]!.rotation.x);
    expect(nexus.crystal.position.y).not.toBe(y);expect(nexus.crystal.rotation.y).not.toBe(0);
    nexus.update(0);expect(nexus.crystal.position.y).toBe(y);expect(nexus.crystal.rotation.y).toBe(0);
    nexus.setOcclusionOpacity(0.14);
    const foundationMats = materialsOf(nexus.root.getObjectByName('sandstone-foundation')!);
    const stoneMats = materialsOf(nexus.intact.getObjectByName('four-guardian-pillars')!);
    const crystalMats = materialsOf(nexus.crystal);
    expect(foundationMats.every(m => Math.abs(m.opacity - 0.14) < 1e-6 && m.transparent && !m.depthWrite)).toBe(true);
    expect(stoneMats.every(m => Math.abs(m.opacity - 0.14) < 1e-6 && m.transparent && !m.depthWrite && m.envMapIntensity === 0.55)).toBe(true);
    expect(crystalMats.every(m => Math.abs(m.opacity - 0.14) < 1e-6 && m.transparent && !m.depthWrite && m.emissiveIntensity >= 0.38)).toBe(true);
    nexus.setOcclusionOpacity(1);
    expect(foundationMats.every(m => m.opacity === 1 && !m.transparent && m.depthWrite)).toBe(true);
    expect(stoneMats.every(m => m.opacity === 1 && !m.transparent && m.depthWrite && m.envMapIntensity === 1)).toBe(true);
    expect(crystalMats.every(m => m.opacity === 1 && !m.transparent && m.depthWrite && m.emissiveIntensity === 1)).toBe(true);
    inhib.dispose();nexus.dispose();
  });
});

describe('jungle, summons and vision', () => {
  it.each(MonsterKindSchema.options)('sculpts finite, nonempty %s geometry', kind => {
    const rig=createMonsterRig(kind);expect(inspectMeshes(rig.root)).toBeGreaterThan(500);
    if(kind==='wolves')expect(rig.root.getObjectByName('secondHead')).toBeDefined();
    if(kind==='krugs')expect(rig.root.getObjectByName('hatchling')).toBeDefined();
    if(kind==='herald')expect(rig.root.getObjectByName('clawR')).toBeDefined();
    if(kind==='baron')expect(sizeOf(rig.root).y).toBeGreaterThan(1.6);
    rig.dispose();
  });
  it('centers a single armored grub for an independent replay entity', () => {
    const rig = createMonsterRig('voidgrubs', { single: true });
    const larvae = rig.body.children.filter(child => child.name.startsWith('voidgrub-'));
    expect(larvae).toHaveLength(1);
    expect([larvae[0]!.position.x, larvae[0]!.position.z]).toEqual([0, 0]);
    expect(larvae[0]!.getObjectByName('segmented-carapace')).toBeDefined();
    rig.dispose();
  });
  it('animates three armored voidgrubs independently and reproduces the same pose on seek', () => {
    const rig = createMonsterRig('voidgrubs');
    const larvae = rig.body.children.filter(child => child.name.startsWith('voidgrub-'));
    expect(larvae).toHaveLength(3);
    expect(larvae.every(grub => grub.getObjectByName('segmented-carapace'))).toBe(true);
    const poses = () => larvae.map(grub => [grub.rotation.y, grub.scale.y, grub.position.y]);
    const start = poses();
    rig.update(.6);
    expect(poses()).not.toEqual(start);
    expect(new Set(larvae.map(grub => grub.scale.y)).size).toBe(3);
    rig.update(0);
    expect(poses()).toEqual(start);
    rig.dispose();
  });
  it('sculpts six distinct elemental wing and crown profiles; the elder has two animated wing pairs', () => {
    const wings=new Set<number>(), heads=new Set<number>(), spans:number[]=[];
    for(const element of DragonElementSchema.options) {
      const rig=createMonsterRig('elemental_dragon',{element});
      inspectMeshes(rig.root); wings.add(geometryHash(rig.wingL!)); heads.add(geometryHash(rig.head));
      spans.push(sizeOf(rig.root).x);
      rig.update(.4);expect(rig.wingR!.rotation.z).toBe(-rig.wingL!.rotation.z);
      const pitch=rig.head.rotation.x;rig.setRoar(1);expect(rig.head.rotation.x).toBeLessThan(pitch);expect(rig.jaw!.rotation.x).toBeGreaterThan(.5);
      rig.dispose();
    }
    expect(wings.size).toBe(6);expect(heads.size).toBe(6);
    const elder=createMonsterRig('elder_dragon');elder.update(.5);
    expect(sizeOf(elder.root).x).toBeGreaterThan(Math.max(...spans));
    expect(elder.wingRearR!.rotation.z).toBe(-elder.wingRearL!.rotation.z);
    expect(elder.wingRearL!.rotation.z).not.toBe(elder.wingL!.rotation.z);
    elder.dispose();
  });
  it.each(SIDES)('builds all wards and summons for %s',side=>{
    for(const kind of ['stealth','control','beacon'] as const) {
      const rig=createWardRig(side,kind);inspectMeshes(rig.root);rig.dispose();
    }
    for(const kind of ['turret','beacon','herald'] as const) {
      const rig=createSummonRig(side,kind);inspectMeshes(rig.root);rig.dispose();
    }
  });
});
