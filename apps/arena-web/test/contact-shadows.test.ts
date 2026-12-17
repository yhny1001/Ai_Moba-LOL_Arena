import { Matrix4, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { ContactShadows } from '../src/stage/contactShadows.js';

it('grounds the visible footprints and fades and narrows an airborne hero in the same batch', () => {
  const shadows = new ContactShadows(8);
  try {
    shadows.begin(new Matrix4());
    shadows.hero(.2, .3, .4, 0, 1);
    shadows.hero(.2, .3, .4, .65, 1);
    shadows.minion(0, 0, .1, 'melee');
    shadows.minion(0, 0, .1, 'super');
    shadows.monster(0, 0, 0, 'gromp', .44);
    shadows.monster(0, 0, 0, 'baron', .54);
    shadows.minion(4, 0, 0, 'siege');
    shadows.end();
    const mesh = shadows.mesh, matrices = Array.from({ length: mesh.count }, (_, i) => {
      const m = new Matrix4();
      mesh.getMatrixAt(i, m);
      return m;
    });
    expect(mesh.count).toBe(6);
    expect(mesh.material).toMatchObject({ depthWrite: false, depthTest: true, transparent: true });
    expect(mesh.renderOrder).toBe(1);
    expect(new Vector3().setFromMatrixPosition(matrices[1]!)).toEqual(new Vector3().setFromMatrixPosition(matrices[0]!));
    expect(matrices[0]!.elements[13]).toBeCloseTo(.405);
    const radii = matrices.map(m => m.elements[0]);
    expect(radii[1]).toBeLessThan(radii[0]!);
    const colors = mesh.geometry.getAttribute('color');
    expect(colors.getW(1)).toBeLessThan(colors.getW(0));
    expect(radii[2]).toBeLessThan(radii[3]!);
    expect(radii[3]).toBeLessThan(radii[0]!);
    expect(radii[4]).toBeLessThan(radii[5]!);
    shadows.begin(new Matrix4());
    shadows.end();
    expect(mesh.count).toBe(0);
    expect(mesh.visible).toBe(false);
  } finally {
    shadows.dispose();
  }
});
