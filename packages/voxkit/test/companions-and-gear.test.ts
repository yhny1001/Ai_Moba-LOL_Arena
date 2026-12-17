import { CompanionVariantSchema } from '@arena/protocol';
import { Group, Mesh, Vector3 } from 'three';
import type { BufferGeometry, Object3D } from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  AfterimageGhostPool, attachHeroGear, COMPANION_KINDS, createCompanionRig, createFamilyRig, createWeaponModel,
  getWeaponIconSpec, getWeaponSpec, HERO_GEAR_KINDS, LOL_WEAPON_CATALOG, LOL_WEAPON_IDS, Sculpture,
  ShadowCompanionRig, WEAPON_IDS, WeaponTrailRibbon,
} from '../src/index.js';
import type { LayeredAnimInput } from '../src/index.js';
import { geometryHash, inspectMeshes, materialsOf } from './geometry.js';

const input: LayeredAnimInput = {timeSec:.4,dtSec:1/60,gait:'run_normal',stance:'dual_agile',
  binding:{style:'cross_x_slash',upperBodyOnly:true},progress:.52,upperAimYawOffset:.64};

function geometries(root: Object3D) {
  const set = new Set<BufferGeometry>();
  root.traverse(node => { if (node instanceof Mesh) set.add(node.geometry); });
  return [...set];
}

describe('signature weapons', () => {
  it('mounts unique carved profiles for the League roster and derives HUD colors and contours from each blueprint', () => {
    expect(WEAPON_IDS).toHaveLength(64);
    expect(new Set(LOL_WEAPON_IDS).size).toBeGreaterThanOrEqual(42);
    const rig = createFamilyRig('gpt');
    const hashes = new Set<number>(), tip = new Vector3(), base = new Vector3();
    for (const spec of LOL_WEAPON_CATALOG) {
      const model = rig.equipWeapon(spec.weaponId);
      expect(model.spec).toBe(spec);
      const icon = getWeaponIconSpec(spec.weaponId);
      expect(icon).toMatchObject({form:spec.form, mount:spec.mount, name:spec.name, pattern:spec.pattern});
      expect(icon.pattern.match(/@/g)).toHaveLength(1);
      expect(Object.values(icon.palette).every(c => Number.isInteger(c) && c >= 0 && c <= 0xffffff)).toBe(true);
      expect(model.mainHand.parent).toBe(rig.weaponSocket);
      expect(model.mainHand.children[0]!.name).toBe('profile-' + spec.weaponId);
      expect(inspectMeshes(model.mainHand)).toBeGreaterThan(100);
      expect(model.getBladeEdge(base,tip)).toBe(true);
      expect(base.distanceTo(tip)).toBeGreaterThan(.055);
      expect(model.getBladeEdge(base,tip,'L')).toBe(spec.mount==='paired');
      if (model.offHand) expect(model.offHand.parent).toBe(rig.weaponSocketL);
      hashes.add(geometryHash(model.mainHand));
    }
    expect(hashes.size).toBe(LOL_WEAPON_IDS.length);
    const leona = rig.equipWeapon('leona_sunblade');
    expect(geometryHash(leona.mainHand)).not.toBe(geometryHash(leona.offHand!));
    expect(getWeaponIconSpec('leona_sunblade').offHandPattern).toContain('@');
    for (const id of ['darius_axe','malphite_gauntlets','aatrox_greatsword','lee_sin_wraps','pyke_harpoon',
      'yasuo_katana','orianna_scepter','zed_armblades','vayne_crossbow','caitlyn_rifle','thresh_chain_scythe','lux_staff'])
      expect(LOL_WEAPON_IDS).toContain(id);
    for (const id of ['mag_claw','custom_blade','pocket_lantern_buckler'])
      expect(getWeaponIconSpec(id).pattern).toBe(getWeaponSpec(id).pattern);
    rig.dispose();
  });
});

describe('companions and transformations', () => {
  it.each(COMPANION_KINDS)('constructs, animates and releases both sides of the %s rig', kind => {
    const scene = new Group();
    for (const side of ['blue','red'] as const) {
      const a = createCompanionRig(kind,side), b = createCompanionRig(kind,side);
      expect(a).toBeInstanceOf(Sculpture);
      scene.add(a.root,b.root);
      expect(inspectMeshes(a.root)).toBeGreaterThan(100);
      const buffers = geometries(a.root).map(g => vi.spyOn(g,'dispose'));
      const materials = materialsOf(a.root).map(m => vi.spyOn(m,'dispose'));
      const at = (t: number) => {
        if (a instanceof ShadowCompanionRig) a.snapPose({...input,timeSec:t});
        else a.update(t);
        a.root.updateMatrixWorld(true);
        return a.root.getObjectsByProperty('type','Mesh').flatMap(m => m.matrixWorld.toArray());
      };
      const first = at(.31);
      expect(at(.95)).not.toEqual(first);
      expect(at(.31)).toEqual(first);
      a.dispose(); a.dispose();
      expect(buffers.every(spy => spy.mock.calls.length === 0)).toBe(true);
      expect(materials.every(spy => spy.mock.calls.length === 1)).toBe(true);
      b.dispose();
      expect(buffers.every(spy => spy.mock.calls.length === 1)).toBe(true);
    }
    expect(scene.children).toHaveLength(0);
    if (kind === 'pillar') {
      const ice = createCompanionRig(kind,'blue'), stone = createCompanionRig(kind,'blue',{pillarMaterial:'stone'});
      expect(geometries(ice.root)[0]).not.toBe(geometries(stone.root)[0]);
      ice.dispose(); stone.dispose();
    }
  });

  it('builds distinct animated companion variants and releases each shared geometry after its last owner', () => {
    const hashes=new Set<number>();
    for (const variant of CompanionVariantSchema.options) {
      const kind=variant==='sand_soldier'?'shadow':'pet';
      const a=createCompanionRig(kind,'blue',{variant}), b=createCompanionRig(kind,'blue',{variant});
      expect(a).not.toBeInstanceOf(ShadowCompanionRig);
      expect(inspectMeshes(a.root)).toBeGreaterThan(100);
      hashes.add(geometryHash(a.root));
      const buffers=geometries(a.root);
      expect(geometries(b.root)).toEqual(buffers);
      const disposals=buffers.map(g=>vi.spyOn(g,'dispose'));
      const at=(t:number)=>{
        a.update(t);
        a.root.updateMatrixWorld(true);
        return a.root.getObjectsByProperty('type','Mesh').flatMap(m=>m.matrixWorld.toArray());
      };
      const first=at(.15);
      expect(at(.9)).not.toEqual(first);
      expect(at(.15)).toEqual(first);
      a.dispose();
      expect(disposals.every(spy=>spy.mock.calls.length===0)).toBe(true);
      b.dispose();
      expect(disposals.every(spy=>spy.mock.calls.length===1)).toBe(true);
    }
    expect(hashes.size).toBe(CompanionVariantSchema.options.length);
  });

  it('spawns an independently placed purple shadow mid-swing and follows the owner through re-equips and legacy poses', () => {
    const owner = createFamilyRig('dpsk',{championClass:'Assassin'});
    owner.root.position.set(7,1,-3);
    owner.root.rotation.y = .65;
    owner.equipWeapon('zed_armblades');
    owner.snapPose(input);
    owner.updateLayered({...input, progress:.72});
    const shadow = createCompanionRig('shadow','blue',{owner});
    shadow.root.position.set(-2,1,5);
    expect(shadow.familyId).toBe('dpsk');
    expect(shadow.root.getObjectByName('wind-scarf')).toBeDefined();
    expect(shadow.baseRing.visible).toBe(false);
    for (const style of ['card_flick','spin_360','cross_x_slash'] as const) {
      owner.updateLayered({...input,binding:{style},progress:.46});
      shadow.update(input.timeSec);
      owner.root.updateMatrixWorld(true); shadow.root.updateMatrixWorld(true);
      for (const name of ['legR','armL','tailL','weaponSocket'] as const) {
        const delta = shadow[name].getWorldPosition(new Vector3()).sub(owner[name].getWorldPosition(new Vector3()));
        expect(delta.distanceTo(new Vector3(-9,0,8))).toBeLessThan(1e-8);
      }
      expect(shadow.weaponSocket.quaternion.angleTo(owner.weaponSocket.quaternion)).toBeLessThan(1e-6);
    }
    owner.equipWeapon('shen_blade');
    owner.update(.8,'victory');
    shadow.update(.8);
    expect(shadow.legR.parent).toBe(shadow.body);
    expect(shadow.equippedWeapon!.spec.weaponId).toBe('shen_blade');
    expect(shadow.root.position.toArray()).toEqual([-2,1,5]);
    for (const material of materialsOf(shadow.root)) {
      expect(material.opacity).toBeCloseTo(.46);
      expect(material.color.b).toBeGreaterThan(material.color.g);
      expect(material.transparent && !material.depthWrite).toBe(true);
    }
    expect(materialsOf(owner.root).every(m => m.opacity === 1)).toBe(true);
    owner.update(1, 'dead', { collapse: 1 });
    shadow.update(1);
    expect(shadow.body.rotation.x).toBeCloseTo(shadow.restTransforms.body.rotation.x);
    const later = createCompanionRig('shadow', 'blue', { owner });
    expect(later.body.rotation.x).toBeCloseTo(later.restTransforms.body.rotation.x);
    later.update(1.1, 'cast');
    expect(later.armR.rotation.x).not.toBeCloseTo(shadow.armR.rotation.x);
    later.dispose();
    owner.snapPose(input);
    shadow.update(input.timeSec);
    expect(shadow.weaponSocket.quaternion.angleTo(owner.weaponSocket.quaternion)).toBeLessThan(1e-6);
    shadow.dispose(); owner.dispose();
  });

  it('animates every mount, composes the two enlargement factors and restores an external root scale', () => {
    const rig = createFamilyRig('qwen');
    rig.root.scale.set(1.2,1.4,1.1);
    const mounts = HERO_GEAR_KINDS.map(kind => attachHeroGear(rig,kind));
    for (const gear of mounts) {
      expect(gear.root.visible).toBe(false);
      expect(rig.attachHeroGear(gear.kind)).toBe(gear);
      expect(inspectMeshes(gear.root)).toBeGreaterThan(80);
      gear.setActive(true,1);
    }
    rig.updateLayered({...input,timeSec:1.06});
    expect(rig.root.scale.y).toBeCloseTo(1.4*1.125);
    rig.updateLayered({...input,timeSec:1.2});
    expect(rig.root.scale.y).toBeCloseTo(1.4*1.25);
    expect(rig.faces.fierce.visible).toBe(true);
    const snapshots = mounts.map(gear => { gear.root.updateMatrixWorld(true); return gear.root.getObjectsByProperty('type','Mesh')[0]!.matrixWorld.clone(); });
    rig.update(1.35);
    for (const [i,gear] of mounts.entries()) {
      gear.root.updateMatrixWorld(true);
      expect(gear.root.getObjectsByProperty('type','Mesh')[0]!.matrixWorld.equals(snapshots[i]!)).toBe(false);
    }
    const wings = mounts[0]!, titan = mounts[1]!;
    titan.setActive(false,1.35); rig.update(1.5);
    expect(titan.root.visible).toBe(false);
    expect(rig.root.scale.y).toBeCloseTo(1.4*1.22);
    rig.snapPose({...input,timeSec:.95});
    expect(wings.root.visible || titan.root.visible).toBe(false);
    expect(rig.root.scale.toArray()).toEqual([1.2,1.4,1.1]);
    rig.snapPose({...input,timeSec:1.06});
    expect(rig.root.scale.y).toBeCloseTo(1.4*1.125);
    rig.snapPose({...input,timeSec:1.5});
    wings.dispose();
    expect(rig.root.scale.toArray()).toEqual([1.2,1.4,1.1]);
    rig.setStealthOpacity(.5);
    expect(materialsOf(mounts[3]!.root).every(m => m.opacity===.5)).toBe(true);
    const resources = mounts.slice(1).flatMap(g => [...geometries(g.root), ...materialsOf(g.root)]).map(r => vi.spyOn(r,'dispose'));
    rig.dispose(); rig.dispose();
    for (const gear of mounts) expect(gear.root.parent).toBeNull();
    expect(resources.every(s => s.mock.calls.length===1)).toBe(true);
  });

  it('pulses the actor and a newly equipped weapon while preserving hit flashes and other actors', () => {
    const a = createFamilyRig('claude'), b = createFamilyRig('claude');
    const rage = a.attachHeroGear('blood_rage');
    const weapon = a.equipWeapon('darius_axe');
    rage.setActive(true,0);
    a.update(.2);
    const red = a.materials.get().emissive.clone();
    expect(red.r).toBeGreaterThan(.4);
    expect(weapon.materials.get().emissive.equals(red)).toBe(true);
    const next = a.equipWeapon('garen_greatsword');
    expect(next.materials.get().emissive.equals(red)).toBe(true);
    a.update(.38);
    expect(a.materials.get().emissive.equals(red)).toBe(false);
    a.triggerHitFlash(.39);
    expect(a.materials.get().emissive.getHex()).toBe(0xffffff);
    a.update(.5);
    expect(a.materials.get().emissive.r).toBeGreaterThan(.3);
    rage.setActive(false,.5);
    a.update(.7);
    expect(next.materials.get().emissive.getHex()).toBe(0);
    expect(b.materials.get().emissive.getHex()).toBe(0);
    a.dispose(); b.dispose();
  });
});

describe('world-space transient geometry', () => {
  it('forms a bounded edge ribbon from moving vertices, ages by replay time and drops history on seek', () => {
    const rig = createFamilyRig('seed'), weapon = rig.equipWeapon('draven_axes');
    const fx = new Group(), ribbon = new WeaponTrailRibbon(3,.2);
    fx.position.set(4,0,-2); fx.add(ribbon.root);
    for (let i=0;i<5;i++) {
      rig.snapPose({...input,progress:.35+i*.04});
      rig.root.position.z = i*.1;
      ribbon.sampleWeapon(i*.02,weapon,{liftY:0,trailAlpha:.9,trailPreset:'heavy_blood'},'L');
    }
    const geometry = ribbon.root.geometry, colors = geometry.getAttribute('color'), pos = geometry.getAttribute('position');
    expect(geometry.drawRange.count).toBe(12);
    expect(colors.getW(5)).toBeCloseTo(.9);
    expect(colors.getW(1)).toBeLessThan(colors.getW(5));
    const tip = new Vector3();
    weapon.getBladeEdge(new Vector3(),tip,'L');
    const end = ribbon.root.localToWorld(new Vector3().fromBufferAttribute(pos,5));
    expect(end.distanceTo(tip)).toBeLessThan(1e-5);
    ribbon.sampleWeapon(.08,weapon,{liftY:0,trailAlpha:.4});
    expect(colors.getW(5)).toBeCloseTo(.4);
    const seek = rig.snapPose({...input, timeSec:.1, progress:.5});
    ribbon.sampleWeapon(.1,weapon,seek);
    expect(geometry.drawRange.count).toBe(0);
    ribbon.sampleWeapon(.12,weapon,{liftY:0,trailAlpha:.5});
    expect(geometry.drawRange.count).toBe(6);
    ribbon.sampleWeapon(.03,weapon,{liftY:0,trailAlpha:1});
    expect(geometry.drawRange.count).toBe(0);
    ribbon.sampleWeapon(.50,weapon,{liftY:0,trailAlpha:0});
    expect(ribbon.root.visible).toBe(false);
    const buffers = [geometry,ribbon.root.material].map(r => vi.spyOn(r,'dispose'));
    ribbon.dispose(); ribbon.dispose(); rig.dispose();
    expect(fx.children).toHaveLength(0);
    expect(buffers.every(spy => spy.mock.calls.length===1)).toBe(true);
  });

  it('freezes visible posed meshes, recycles slots, survives owner disposal and frees only owned buffers', () => {
    const rig = createFamilyRig('qwen'), scene = new Group(), pool = new AfterimageGhostPool(3,.15);
    scene.add(rig.root,pool.root);
    rig.equipWeapon('zed_armblades');
    rig.snapPose(input);
    pool.capture(rig.root,1);
    const ghost = pool.root.children[0]!;
    const before = ghost.children.map(m => m.matrix.clone());
    const source = new Set(geometries(rig.root));
    expect(geometries(ghost).every(g => !source.has(g))).toBe(true);
    expect(ghost.children).toHaveLength(rig.root.getObjectsByProperty('type','Mesh').length-5); // Four hidden faces and the base ring.
    rig.root.position.x = 2;
    rig.snapPose({...input,progress:.76});
    pool.capture(rig.root,1.04);
    expect(ghost.children.every((m,i) => m.matrix.equals(before[i]!))).toBe(true);
    expect(materialsOf(ghost as Group)[0]!.opacity).toBeLessThan(.42);
    rig.equipWeapon('caitlyn_rifle');
    for (const t of [1.08,1.12,1.14]) pool.capture(rig.root,t);
    expect(pool.root.children.filter(s => s.visible)).toHaveLength(3);
    pool.update(1.15,rig.snapPose(input));
    expect(pool.root.children.some(s => s.visible)).toBe(false);
    pool.capture(rig.root,1.16);
    const copies = geometries(pool.root).map(g => vi.spyOn(g,'dispose'));
    const materials = materialsOf(pool.root).map(m => vi.spyOn(m,'dispose'));
    rig.dispose();
    expect(copies.every(spy => !spy.mock.calls.length)).toBe(true);
    pool.update(1.4);
    expect(pool.root.children.some(s => s.visible)).toBe(false);
    pool.update(.99);
    expect(pool.root.children.some(s => s.visible)).toBe(false);
    pool.dispose(); pool.dispose();
    expect(scene.children).toHaveLength(0);
    expect([...copies,...materials].every(spy => spy.mock.calls.length===1)).toBe(true);
  });

  it('uses independent resources for weapon previews and live attachments', () => {
    const a = createWeaponModel('aatrox_greatsword'), b = createWeaponModel('aatrox_greatsword');
    const geometry = geometries(a.root)[0]!;
    expect(geometries(b.root)[0]).toBe(geometry);
    const dispose = vi.spyOn(geometry,'dispose');
    a.dispose(); expect(dispose).not.toHaveBeenCalled();
    b.dispose(); expect(dispose).toHaveBeenCalledOnce();
  });
});
