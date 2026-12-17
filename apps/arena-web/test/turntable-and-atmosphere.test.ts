import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LANES, pointInPolygon, projectPointToPolyline, RIFT_MAP_SPEC as map } from '@arena/protocol';
import { CylinderGeometry, InstancedMesh, Matrix4, Mesh, ShaderLib } from 'three';
import type { MeshStandardMaterial } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CATALOG } from '../src/data/catalog.js';
import { HeroTurntable3D, TurntableScene } from '../src/hud/HeroTurntable3D.js';
import { createDemoReplay } from '../src/data/demo-replay.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { dragonElementAt } from '../src/stage/effects.js';
import { RiftAtmosphere } from '../src/stage/battlefield.js';
import { atmosphereForElement, fromWorld, RiftIslandBuilder } from '../src/stage/island.js';

describe('hero turntable', () => {
  const mage = CATALOG.find(hero => hero.class === 'Mage')!;
  const tank = CATALOG.find(hero => hero.class === 'Tank')!;

  it('shows the equipped weapon artwork before a WebGL context is available', () => {
    const html = renderToStaticMarkup(createElement(HeroTurntable3D, { hero: mage }));
    expect(html).toContain('class="weapon-art"');
    expect(html).not.toContain('<canvas');
    expect(html).not.toContain('<button');
  });

  it('animates real gear and releases each rig, keeping the pedestal across switches', () => {
    const preview = new TurntableScene();
    const stone = preview.pedestal.children[0] as Mesh<CylinderGeometry, MeshStandardMaterial>;
    expect(stone.geometry.parameters.radialSegments).toBe(8);
    expect(stone.receiveShadow && preview.key.castShadow).toBe(true);
    const releaseStone = vi.spyOn(stone.geometry, 'dispose');
    const releaseMaterial = vi.spyOn(stone.material, 'dispose');
    const releaseShadow = vi.spyOn(preview.key.shadow, 'dispose');
    preview.setHero(mage, 'claude');
    const first = preview.rig!;
    const grimoire = first.root.getObjectByName('floating-grimoire')!;
    const mainHand = first.weaponSocket.getObjectByName('mainHand')!;
    expect(mainHand.children.length).toBeGreaterThan(0);
    preview.update(0, 'idle');
    const rest = grimoire.position.y;
    preview.update(0.5, 'cast');
    expect(grimoire.position.y).not.toBe(rest);
    const cast = first.armR.rotation.x;
    preview.update(0.5, 'attack');
    expect(first.armR.rotation.x).not.toBe(cast);
    preview.update(0.5, 'victory');
    expect(first.body.position.y).toBeGreaterThan(first.restTransforms.body.position.y);
    expect(first.faces.happy.visible).toBe(true);
    const releaseMage = vi.spyOn(first.materials, 'dispose');
    preview.setHero(mage, 'gpt');
    expect(preview.rig!.familyId).toBe('gpt');
    expect(releaseMage).toHaveBeenCalledOnce();
    expect(first.root.parent).toBeNull();
    expect(mainHand.parent).toBeNull();
    const second = preview.rig!;
    preview.setHero(tank, 'gpt');
    expect(second.root.parent).toBeNull();
    expect(preview.rig!.root.getObjectByName('tower-shield')).toBeDefined();
    expect(preview.rig!.root.getObjectByName('runic-halo')).toBeUndefined();
    expect(releaseStone).not.toHaveBeenCalled();
    const releaseTank = vi.spyOn(preview.rig!.materials, 'dispose');
    preview.dispose();
    expect(preview.scene.children).toHaveLength(0);
    for (const release of [releaseTank, releaseStone, releaseMaterial, releaseShadow]) expect(release).toHaveBeenCalledOnce();
  });
});

describe('elemental daylight', () => {
  const elements = ['infernal', 'ocean', 'mountain', 'cloud', 'hextech', 'chemtech'] as const;
  const read = (a: RiftAtmosphere) => ({
    sun: a.sun.color.getHex(), sky: a.hemisphere.color.getHex(), ground: a.hemisphere.groundColor.getHex(),
    fog: a.fog.color.getHex(), backdrop: a.backdrop.getHex(), intensity: a.sun.intensity,
  });
  it('gives each climate a distinct palette, including neutral daylight', () => {
    const palettes = [atmosphereForElement(), ...elements.map(atmosphereForElement)];
    for (const key of ['sun', 'sky', 'ground', 'fog', 'backdrop', 'intensity'] as const)
      expect(new Set(palettes.map(p => p[key])).size).toBe(7);
    expect(atmosphereForElement('infernal').sun & 0xff).toBeLessThan(0x90);
    expect(atmosphereForElement('ocean').sky & 0xff).toBeGreaterThan(atmosphereForElement('ocean').sky >> 16);
  });

  it.each(elements)('interpolates %s on the replay clock and restores daylight on a single-tick rewind', element => {
    const a = new RiftAtmosphere(), change = { tick: 200, riftElement: element };
    const neutral = atmosphereForElement(), target = atmosphereForElement(element);
    expect(read(a)).toEqual(neutral);
    expect(a.update(220, change)).toBe(element);
    const halfway = read(a);
    expect(halfway.intensity).toBeCloseTo((neutral.intensity + target.intensity) / 2);
    expect(halfway.fog).not.toBe(target.fog);
    a.update(800, change);
    expect(read(a)).toEqual(target);
    a.update(220, change);
    expect(read(a)).toEqual(halfway);
    a.update(200, change);
    expect(a.update(199, change)).toBeUndefined();
    expect(read(a)).toEqual(neutral);
  });
});

it('batches river foam at the banks and crossings, rewinds its shader clock and releases its buffers', () => {
  const island = new RiftIslandBuilder();
  const batches = island.root.getObjectsByProperty('name', 'riverbank-foam');
  expect(batches).toHaveLength(1);
  const foam = batches[0] as InstancedMesh;
  expect(foam).toBeInstanceOf(InstancedMesh);
  expect(foam.count).toBeGreaterThan(20);
  const matrix = new Matrix4();
  const centers = Array.from({ length: foam.count }, (_, i) => {
    foam.getMatrixAt(i, matrix);
    return fromWorld(matrix.elements[12], matrix.elements[14]);
  });
  expect(centers.every(p => pointInPolygon(p, map.river.polygon))).toBe(true);
  for (const lane of LANES) expect(centers.some(p =>
    projectPointToPolyline(p, map.lanes[lane].waypoints).distanceSquared < map.lanes[lane].width ** 2)).toBe(true);
  const shader = { ...ShaderLib.standard, uniforms: { ...ShaderLib.standard.uniforms } };
  const material = foam.material as MeshStandardMaterial;
  // The injection only needs the shader source and uniforms, just as in the renderer.
  material.onBeforeCompile(shader as Parameters<typeof material.onBeforeCompile>[0], {} as Parameters<typeof material.onBeforeCompile>[1]);
  const tide = shader.uniforms.uTide!;
  island.update(125, new Set(), 'infernal');
  expect(tide.value).toBe(125);
  island.update(2, new Set());
  expect(tide.value).toBe(2);
  expect(island.root.getObjectByName('rift-infernal')!.visible).toBe(false);
  const released = [vi.spyOn(foam, 'dispose'), vi.spyOn(foam.geometry, 'dispose'), vi.spyOn(material, 'dispose')];
  island.dispose();
  for (const release of released) expect(release).toHaveBeenCalledOnce();
});

it('resolves both tech dragons from indexed objective events when seeking in either direction', () => {
  const replay = createDemoReplay();
  const epic = { kind: 'epic_objective', monster: 'elemental_dragon', slayer: 'B2',
    creditedSide: 'blue', stolen: false, position: map.pits.dragon.center } as const;
  const index = new ReplayIndex({ ...replay, events: [
    { ...epic, tick: 6000, element: 'hextech' },
    { ...epic, tick: 13000, element: 'chemtech', riftElement: 'ocean' },
  ] });
  expect(dragonElementAt(index, 13001)).toBe('ocean');
  expect(dragonElementAt(index, 12000)).toBe('chemtech');
  expect(dragonElementAt(index, 5999)).toBe('hextech');
  expect(dragonElementAt(index, 13000)).toBe('ocean');
});
