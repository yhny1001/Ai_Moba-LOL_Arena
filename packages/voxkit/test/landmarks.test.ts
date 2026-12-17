import { describe, expect, it, vi } from 'vitest';
import { createBannerGeometry, createGatePillarGeometry, createLanternGeometry, createStructureRig } from '../src/index.js';

describe('instanced landmark geometry', () => {
  it('bakes masonry, cloth and lantern cages into individual vertex-colour meshes with usable pivots', () => {
    const [pillar, flag, lamp] = [createGatePillarGeometry(), createBannerGeometry(), createLanternGeometry()] as const;
    for (const g of [pillar, flag, lamp]) {
      expect(g.groups.length).toBe(1);
      expect(g.getAttribute('color').count).toBe(g.getAttribute('position').count);
      expect(g.index!.count).toBeGreaterThan(36);
    }
    expect(pillar.boundingBox!.max.y).toBeGreaterThan(.92);
    expect(flag.boundingBox!.min.x).toBeGreaterThan(0);
    expect(flag.boundingBox!.min.y).toBeLessThan(-.15);
    expect(lamp.boundingBox!.max.y).toBeLessThan(.5);
    for (const g of [pillar, flag, lamp]) g.dispose();
  });

  it('resamples the rubble settling pose on respawn and replay', () => {
    const rig = createStructureRig({ side: 'red', kind: 'inhibitor' });
    const broken = rig.ruins.children[0]!;
    const release = vi.fn();
    if (!('geometry' in broken)) throw Error('Missing masonry mesh');
    (broken.geometry as import('three').BufferGeometry).addEventListener('dispose', release);
    rig.setDestroyed(true, .1);
    const lift = rig.ruins.position.y;
    expect(lift).toBeGreaterThan(0);
    rig.setDestroyed(true, 5);
    expect(rig.ruins.position.y).toBe(0);
    rig.setDestroyed(false);
    expect(rig.intact.visible && !rig.ruins.visible).toBe(true);
    rig.setDestroyed(true, .1);
    expect(rig.ruins.position.y).toBe(lift);
    rig.dispose();
    expect(release).toHaveBeenCalledOnce();
  });
});
