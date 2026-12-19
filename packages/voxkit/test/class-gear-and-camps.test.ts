import { ChampionClassSchema, FAMILY_IDS, MonsterKindSchema, REPLAY_POSES } from '@arena/protocol';
import { Box3, Group, Mesh, Vector3 } from 'three';
import type { BufferGeometry } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createFamilyRig, createMonsterRig } from '../src/index.js';
import type { FamilyPose, MonsterKind } from '../src/index.js';
import { geometryHash, materialsOf } from './geometry.js';

const signatures = {
  Tank: ['tower-shield', 'left-pauldron', 'right-pauldron'],
  Fighter: ['split-mantle', 'left-pauldron'],
  Assassin: ['wind-scarf', 'crossed-sheaths'],
  Mage: ['floating-grimoire', 'runic-halo'],
  Marksman: ['arrow-quiver', 'precision-visor'],
  Support: ['spirit-lantern', 'crystal-winglets'],
} as const;

function boundsAndCost(root: Group) {
  let triangles = 0, calls = 0;
  root.traverseVisible(node => {
    if (!(node instanceof Mesh)) return;
    const g: BufferGeometry = node.geometry;
    const bounds = g.boundingBox!;
    expect(bounds.isEmpty(), node.name).toBe(false);
    expect([...bounds.min, ...bounds.max].every(Number.isFinite)).toBe(true);
    triangles += g.index!.count / 3;
    calls += g.groups.length;
  });
  return { triangles, calls };
}

const poses: FamilyPose[] = [...REPLAY_POSES, 'victory'];

describe('class silhouettes', () => {
  it('reduces small voxels at distance and restores the same face, joints and detailed meshes', () => {
    for (const family of FAMILY_IDS) {
      const rig = createFamilyRig(family);
      const full = boundsAndCost(rig.root);
      const dress = rig.root.getObjectByName('bodice-and-hem') as Mesh;
      const face = rig.root.getObjectByName('cheeks') as Mesh;
      const initial = dress.geometry, cheeks = face.geometry;
      let last = full.triangles;
      for (const level of [1, 2] as const) {
        rig.setDetailLevel(level);
        const cost = boundsAndCost(rig.root);
        expect(cost.triangles, family).toBeLessThan(last);
        expect(cost.calls).toBeLessThanOrEqual(full.calls);
        expect(face.geometry).toBe(cheeks);
        rig.root.traverseVisible(node => {
          if (node instanceof Mesh && Array.isArray(node.material))
            for (const group of node.geometry.groups) expect(node.material[group.materialIndex!]).toBeDefined();
        });
        last = cost.triangles;
      }
      rig.setDetailLevel(0);
      expect(dress.geometry).toBe(initial);
      expect(boundsAndCost(rig.root)).toEqual(full);
      rig.dispose();
    }
  });
  it('gives the same family six distinct profiles with bounded geometry and draw calls', () => {
    const plain = createFamilyRig('dpsk'), base = boundsAndCost(plain.root), hashes = new Set<number>();
    for (const championClass of ChampionClassSchema.options) {
      const rig = createFamilyRig('dpsk', { championClass });
      const cost = boundsAndCost(rig.root);
      expect(cost.triangles - base.triangles).toBeGreaterThan(0);
      expect(cost.triangles - base.triangles).toBeLessThan(3200);
      expect(cost.calls - base.calls).toBeLessThanOrEqual(6);
      for (const name of signatures[championClass]) {
        expect(rig.root.getObjectByName(name)?.children.length, name).toBeGreaterThan(0);
        expect(plain.root.getObjectByName(name)).toBeUndefined();
      }
      hashes.add(geometryHash(rig.root));
      rig.dispose();
    }
    expect(hashes.size).toBe(6);
    plain.armR.rotation.y = 1.1;
    plain.update(0.5);
    expect(plain.armR.rotation.y).toBe(1.1);
    plain.dispose();
  });

  it.each(ChampionClassSchema.options)('%s seeks every pose and its moving accessory from absolute replay time', championClass => {
    const rig = createFamilyRig('dpsk', { championClass });
    rig.root.position.set(2, 3, 4);
    const joint = rig.root.getObjectByName(signatures[championClass][0])!;
    joint.updateMatrix();
    const initial = joint.matrix.clone();
    const weapon = rig.equipWeapon('hook');
    for (const pose of poses) {
      rig.update(0.38, pose, { windup: 0.1, strike: 0.2 });
      rig.root.updateMatrixWorld();
      const expected = weapon.mainHand.matrixWorld.clone();
      expect(expected.elements.every(Number.isFinite)).toBe(true);
      expect(joint.matrix.equals(initial)).toBe(false);
      const size = new Box3().setFromObject(rig.root).getSize(new Vector3());
      expect([...size].every(n => n > 0 && n < 3)).toBe(true);
      rig.update(9.1, 'victory');
      rig.update(0.38, pose, { windup: 0.1, strike: 0.2 });
      rig.root.updateMatrixWorld();
      expect(weapon.mainHand.matrixWorld.equals(expected)).toBe(true);
    }
    expect(rig.root.position.toArray()).toEqual([2, 3, 4]);
    rig.dispose();
  });

  it('swings the weapon laterally, lifts the casting arm, pulses trim and lands the victory jump', () => {
    const rig = createFamilyRig('claude', { championClass: 'Mage', side: 'red' });
    const blue = createFamilyRig('claude', { championClass: 'Mage', side: 'blue' });
    const redTrim = rig.materials.get(0xff667e), blueTrim = blue.materials.get(0x52ddff);
    const redBook = rig.root.getObjectByName('floating-grimoire')!.children[0] as Mesh;
    const blueBook = blue.root.getObjectByName('floating-grimoire')!.children[0] as Mesh;
    expect(redBook.geometry.userData.emissions).toContain(0xff667e);
    expect(blueBook.geometry.userData.emissions).toContain(0x52ddff);

    const weapon = rig.equipWeapon('hook');
    const tip = new Vector3(0, 0.35, 0);
    rig.update(0.12, 'attack');
    const first = weapon.mainHand.localToWorld(tip.clone());
    rig.update(0.47, 'attack');
    expect(weapon.mainHand.localToWorld(tip.clone()).distanceTo(first)).toBeGreaterThan(0.1);
    rig.update(1.99, 'move', { windup: 0.99, stride: 0 });
    const drawn = weapon.mainHand.localToWorld(tip.clone());
    rig.update(2, 'attack', { strike: 1 });
    expect(weapon.mainHand.localToWorld(tip.clone()).distanceTo(drawn)).toBeLessThan(0.015);
    rig.update(2.08, 'attack', { strike: 0.5 });
    expect(weapon.mainHand.localToWorld(tip.clone()).distanceTo(drawn)).toBeGreaterThan(0.1);
    for (const pose of ['cast', 'channel'] as const) {
      rig.update(0, pose);
      expect(rig.armR.rotation.x).toBeLessThan(rig.restTransforms.armR.rotation.x);
      const peak = redTrim.emissiveIntensity;
      rig.update(0.31, pose);
      expect(redTrim.emissiveIntensity).toBeLessThan(peak);
      expect(blueTrim.emissiveIntensity).toBe(1);
    }
    rig.update(0.27, 'victory');
    expect(rig.body.position.y).toBeGreaterThan(rig.restTransforms.body.position.y + 0.1);
    expect(redTrim.emissiveIntensity).toBe(1);
    rig.update(0, 'idle');
    expect(rig.body.position.y).toBe(rig.restTransforms.body.position.y);
    expect(rig.armR.rotation.equals(rig.restTransforms.armR.rotation)).toBe(true);
    rig.dispose();
    blue.dispose();
  });

  it.each(ChampionClassSchema.options)('%s releases each shared buffer and instance material exactly once', championClass => {
    const a = createFamilyRig('seed', { championClass }), b = createFamilyRig('seed', { championClass });
    for (const rig of [a, b]) rig.equipWeapon('twin_arc_pistols');
    const scene = new Group().add(a.root, b.root);
    const geometry = new Set<BufferGeometry>();
    scene.traverse(node => { if (node instanceof Mesh) geometry.add(node.geometry); });
    const buffers = [...geometry].map(g => vi.spyOn(g, 'dispose'));
    const materials = materialsOf(scene).map(m => vi.spyOn(m, 'dispose'));
    a.dispose();
    expect(buffers.every(spy => spy.mock.calls.length === 0)).toBe(true);
    b.dispose();
    a.dispose();
    b.dispose();
    expect(scene.children).toHaveLength(0);
    for (const spy of [...buffers, ...materials]) expect(spy).toHaveBeenCalledOnce();
  });
});

// Name a visible feature, the joint carrying its idle motion and the per-model triangle cap.
const camps: Record<MonsterKind, [string, string, number]> = {
  blue_buff: ['sapphire-rune-ring', 'orbiting-runes', 2600], red_buff: ['bark-mask', 'head', 3000],
  gromp: ['wide-frog-grin', 'body', 2100], wolves: ['ash-head', 'secondHead', 2100],
  raptors: ['hooked-beak', 'head', 1900], krugs: ['ancient-shell', 'hatchling', 2500],
  voidgrubs: ['segmented-carapace', 'voidgrub-0', 2500],
  scuttle: ['river-carapace', 'clawR', 1800], herald: ['slit-iris', 'pincer-thumb-1', 3900],
  baron: ['six-eyed-crown', 'head', 5600], elemental_dragon: ['crowned-skull', 'wingL', 6700],
  elder_dragon: ['dragon-jaw', 'wingRearR', 11000],
};
it.each(MonsterKindSchema.options)('%s has a bounded sculpt and repeatable, articulated idle', kind => {
  const [feature, name, cap] = camps[kind], rig = createMonsterRig(kind);
  expect(rig.root.getObjectByName(feature)).toBeInstanceOf(Mesh);
  const cost = boundsAndCost(rig.root);
  expect(cost.triangles).toBeLessThanOrEqual(cap);
  expect(cost.calls).toBeLessThanOrEqual(12);
  const joint = rig.root.getObjectByName(name)!;
  rig.setRoar(0.7);
  rig.update(0.21);
  joint.updateMatrix();
  const first = joint.matrix.clone();
  rig.update(1.9);
  joint.updateMatrix();
  expect(joint.matrix.equals(first)).toBe(false);
  rig.update(0.21);
  joint.updateMatrix();
  expect(joint.matrix.equals(first)).toBe(true);
  rig.dispose();
});
