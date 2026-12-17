import { CHAMPION_CLASS_COUNTS, CHAMPION_POOL_SIZE, ChampionClassSchema, FAMILY_IDS } from '@arena/protocol';
import { Color, Mesh } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CATALOG_WEAPONS, createFamilyRig, createWeaponModel, getWeaponSpec, WEAPON_CATALOG, WEAPON_IDS } from '../src/index.js';
import { CHAMPION_CATALOG } from '../../hero-catalog/src/index.js';
import { geometryHash, inspectMeshes, materialsOf, sizeOf } from './geometry.js';

describe('articulated portrait families', () => {
  it.each(FAMILY_IDS)('%s has grounded proportions, five distinct faces and poseable local pivots', id => {
    const rig = createFamilyRig(id, {side:'red',showBaseRing:false});
    expect(rig.body.parent).toBe(rig.root); expect(rig.baseRing.visible).toBe(false);
    for (const name of ['head','hairBack','tailL','tailR','armL','armR','legL','legR'] as const) {
      expect(rig[name].parent).toBe(rig.body);
      rig[name].position.x += 0.4; rig[name].rotation.y += 1;
    }
    expect(rig.weaponSocket.parent).toBe(rig.armR); expect(rig.weaponSocketL.parent).toBe(rig.armL);
    rig.root.position.x = 12; rig.resetPose();
    expect(rig.root.position.x).toBe(12);
    for (const [key, rest] of Object.entries(rig.restTransforms)) {
      const joint = rig.root.getObjectByName(key)!;
      expect(joint.position.equals(rest.position)).toBe(true); expect(joint.rotation.equals(rest.rotation)).toBe(true);
    }
    expect(inspectMeshes(rig.root)).toBeGreaterThan(5000);
    expect(sizeOf(rig.root).y).toBeGreaterThanOrEqual(0.95); expect(sizeOf(rig.root).y).toBeLessThanOrEqual(1.08);
    for (const state of ['happy','tight','open','fierce','dizzy'] as const) {
      rig.setFace(state);
      expect(rig.faces[state].parent).toBe(rig.head);
      expect(Object.entries(rig.faces).filter(([,face])=>face.visible).map(([name])=>name)).toEqual([state]);
    }
    expect(new Set(Object.values(rig.faces).map(geometryHash)).size).toBe(5);
    rig.setBaseRingVisible(true); expect(rig.baseRing.visible).toBe(true); rig.dispose();
  });

  it('has ten different sculpts and keeps Gemini’s pink right iris and gold left iris', () => {
    const hashes = FAMILY_IDS.map(id => { const rig=createFamilyRig(id); const hash=geometryHash(rig.root);rig.dispose();return hash; });
    expect(new Set(hashes).size).toBe(10);
    const rig=createFamilyRig('gemini');
    const mesh=rig.faces.open.children[0] as Mesh;
    const pos=mesh.geometry.getAttribute('position'), norm=mesh.geometry.getAttribute('normal'), color=mesh.geometry.getAttribute('color');
    for(const [side,hex] of [[-1,0xcb68b4],[1,0xe0a041]] as const) {
      const target=new Color(hex);
      let match=false;
      for(let i=0;i<pos.count;i++) {
        if(Math.sign(pos.getX(i))===side && norm.getZ(i)===1 && Math.abs(color.getX(i)/color.getY(i)-target.r/target.g)<.0001 &&
           Math.abs(color.getZ(i)/color.getY(i)-target.b/target.g)<.0001) match=true;
      }
      expect(match).toBe(true);
    }
    rig.dispose();
  });

  it('updates equipped materials, shoulders and off-hands without leaking state or stale attachments', () => {
    const a=createFamilyRig('seed'), b=createFamilyRig('seed');
    a.triggerHitFlash(2); a.update(2.04); a.setStealthOpacity(.65);
    const dual=a.equipWeapon('twin_arc_pistols');
    expect(dual.mainHand.parent).toBe(a.weaponSocket); expect(dual.offHand!.parent).toBe(a.weaponSocketL);
    for(const mat of materialsOf(dual.offHand!)) {
      expect(mat.opacity).toBe(.65); expect(mat.emissive.r).toBeGreaterThanOrEqual(.49);
    }
    const normalOfB=materialsOf(b.root).find(m=>m.emissive.r===0)!;
    expect(normalOfB.opacity).toBe(1);
    const wrench=a.equipWeapon('mech_wrench');
    expect(dual.mainHand.parent).toBeNull(); expect(dual.offHand!.parent).toBeNull(); expect(wrench.shoulder!.parent).toBe(a.armR);
    a.equipWeapon('gilded_codex'); expect(wrench.shoulder!.parent).toBeNull();
    a.update(2.09); a.setStealthOpacity(1); a.setHitFlash(1);
    expect(materialsOf(a.root).every(m=>m.emissive.getHex()===0xffffff && m.opacity===1)).toBe(true);
    expect(normalOfB.emissive.getHex()).toBe(0);
    a.dispose(); b.dispose();
  });
});

describe('hero weapon catalog', () => {
  it('assigns a named model to every live hero, including distinct shield and polearm meshes', () => {
    expect(new Set(CATALOG_WEAPONS.keys())).toEqual(new Set(CHAMPION_CATALOG.map(h => h.weaponId)));
    for (const h of CHAMPION_CATALOG) {
      const design = CATALOG_WEAPONS.get(h.weaponId)!;
      expect(design.name).toMatch(/^\p{Script=Han}+$/u);
      const rig = createWeaponModel(h.weaponId);
      expect(rig.spec.class).toBe(h.class);
      expect(rig.mainHand.getObjectByName('profile-' + design.model)).toBeDefined();
      if (design.offHand) expect(rig.offHand?.getObjectByName('profile-' + design.offHand)).toBeDefined();
      if (h.weaponId === 'amethyst_tower_shield_halberd') {
        expect(design.name).toBe('紫晶塔盾战戟');
        expect(geometryHash(rig.mainHand)).not.toBe(geometryHash(rig.offHand!));
      }
      rig.dispose();
    }
  });
  it('matches the protocol quotas and supplies a distinct three-dimensional profile for each weapon', () => {
    expect(new Set(WEAPON_IDS).size).toBe(CHAMPION_POOL_SIZE);
    for(const role of ChampionClassSchema.options)
      expect(WEAPON_CATALOG.filter(w=>w.class===role)).toHaveLength(CHAMPION_CLASS_COUNTS[role]);
    const hashes=new Set<number>();
    const rig=createFamilyRig('grok');
    for(const id of WEAPON_IDS) {
      const model=rig.equipWeapon(id), spec=getWeaponSpec(id);
      expect(model.spec.weaponId).toBe(id); expect(model.mainHand.parent).toBe(rig.weaponSocket);
      expect(Boolean(model.offHand)).toBe(spec.mount==='paired');
      if(model.offHand) { expect(model.offHand.parent).toBe(rig.weaponSocketL); inspectMeshes(model.offHand); }
      expect(inspectMeshes(model.mainHand)).toBeGreaterThan(80);
      const size=sizeOf(model.mainHand);
      expect(Math.max(...size)).toBeLessThan(1.35); expect(Math.min(...size)).toBeGreaterThan(.025);
      hashes.add(geometryHash(model.mainHand));
    }
    expect(hashes.size).toBe(CHAMPION_POOL_SIZE);
    rig.dispose();
  });

  it('keeps hook aliases and derives reproducible keyword and class fallbacks for arbitrary IDs', () => {
    const hook=createWeaponModel('hook'), alias=createWeaponModel('mag_claw');
    expect(geometryHash(alias.mainHand)).toBe(geometryHash(hook.mainHand));
    expect(getWeaponSpec('mod:new_arc_pistols').mount).toBe('paired');
    expect(getWeaponSpec('other-world-42','Tank').class).toBe('Tank');
    for(const role of ChampionClassSchema.options) {
      const a=createWeaponModel('自定义/42',role), b=createWeaponModel('自定义/42',role);
      expect(a.spec).toEqual(b.spec); expect(geometryHash(a.mainHand)).toBe(geometryHash(b.mainHand));
      inspectMeshes(a.root); a.dispose(); b.dispose();
    }
    const a=createWeaponModel('alpha_hook'), b=createWeaponModel('omega_hook');
    expect(a.spec.weaponId).toBe('alpha_hook'); expect(geometryHash(a.mainHand)).not.toBe(geometryHash(b.mainHand));
    hook.dispose(); alias.dispose(); a.dispose(); b.dispose();
  });

  it('releases shared geometry once, when its last live user leaves', () => {
    const a=createWeaponModel('twin_arc_pistols'), b=createWeaponModel('twin_arc_pistols');
    const mesh=a.mainHand.children[0] as Mesh, twin=b.mainHand.children[0] as Mesh;
    expect(mesh.geometry).toBe(twin.geometry);
    const dispose=vi.spyOn(mesh.geometry,'dispose');
    a.dispose(); expect(dispose).not.toHaveBeenCalled();
    b.dispose(); b.dispose(); expect(dispose).toHaveBeenCalledTimes(1);
  });
});
