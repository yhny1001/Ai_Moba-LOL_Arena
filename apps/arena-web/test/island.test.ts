import { ELEMENTAL_ZONES, LANES, pointInPolygon, projectPointToPolyline, RIFT_MAP_SPEC as map } from '@arena/protocol';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { BoxGeometry, Group, BufferAttribute, InstancedMesh, Mesh, MeshStandardMaterial, RingGeometry, Raycaster, Vector3 } from 'three';
import { disposeTree, gateSites, RiftIslandBuilder, world } from '../src/stage/island.js';

describe('aerial shore and clouds', () => {
  const island = new RiftIslandBuilder();
  island.root.updateMatrixWorld(true);
  afterAll(() => island.dispose());

  it('places electrical rings on field radii and toxic pools on the protocol polygons', () => {
    const rings = island.root.getObjectByName('rift-hextech')!.children.filter(
      (node): node is Mesh<RingGeometry> => node instanceof Mesh && node.geometry.type === 'RingGeometry');
    expect(rings).toHaveLength(ELEMENTAL_ZONES.hextech.length);
    for (const [i, field] of ELEMENTAL_ZONES.hextech.entries()) {
      const ring = rings[i]!, origin = world(field.center);
      expect([ring.position.x, ring.position.z]).toEqual([origin.x, origin.z]);
      expect(ring.geometry.parameters.outerRadius).toBe(field.radius / map.unitsPerMeter);
    }
    const pools = island.root.getObjectByName('rift-chemtech')!.children;
    expect(pools).toHaveLength(ELEMENTAL_ZONES.chemtech.length);
    for (const [i, zone] of ELEMENTAL_ZONES.chemtech.entries()) {
      const pos = (pools[i] as Mesh).geometry.getAttribute('position');
      expect(pos.count).toBe(zone.polygon.length);
      for (const [j, p] of zone.polygon.entries()) {
        const v = world(p);
        expect(pos.getX(j)).toBeCloseTo(v.x);
        expect(pos.getZ(j)).toBeCloseTo(v.z);
      }
    }
  });

  it('keeps both river mouths over the rendered turf with a bank on every side', () => {
    const water = island.root.getObjectByName('river-surface');
    const turf = island.root.getObjectByName('island-turf');
    if (!(water instanceof Mesh) || !(turf instanceof Mesh)) throw new Error('Missing island surfaces');
    const positions = water.geometry.getAttribute('position');
    const ray = new Raycaster();
    const down = new Vector3(0, -1, 0);
    const mouth = new Vector3();
    let northWest = false,
      southEast = false;
    for (let i = 0; i < positions.count; i++) {
      water.localToWorld(mouth.fromBufferAttribute(positions, i));
      northWest ||= mouth.x < -6 && mouth.z < -6;
      southEast ||= mouth.x > 6 && mouth.z > 6;
      for (const [dx, dz] of [
        [0.09, 0],
        [-0.09, 0],
        [0, 0.09],
        [0, -0.09],
      ] as const) {
        ray.set(new Vector3(mouth.x + dx, 1, mouth.z + dz), down);
        expect(ray.intersectObject(turf, false).length).toBeGreaterThan(0);
      }
    }
    expect(northWest && southEast).toBe(true);
  });

  it('frames all six lane exits with clearance for the full pillar footprint and hero silhouette', () => {
    const gates = gateSites();
    expect(gates).toHaveLength(12);
    for (const site of gates) {
      expect(pointInPolygon(site.p, map.lowland.polygon)).toBe(true);
      for (const l of LANES) {
        const lane = map.lanes[l];
        expect(Math.sqrt(projectPointToPolyline(site.p, lane.waypoints).distanceSquared))
          .toBeGreaterThan(lane.width / 2 + 375);
      }
    }
    for (const [name, count] of [['highland-pillars', 12], ['faction-banners', 12], ['path-lanterns', 6]] as const) {
      const batch = island.root.getObjectByName(name);
      expect(batch).toBeInstanceOf(InstancedMesh);
      expect((batch as InstancedMesh).count).toBe(count);
    }
  });

  it('renders both cloud layers with opaque depth-tested puffs and shaded undersides', () => {
    const clouds = island.root.getObjectsByProperty('name', 'cloud-bank');
    expect(clouds).toHaveLength(2);
    for (const bank of clouds) {
      if (!(bank instanceof InstancedMesh) || !(bank.material instanceof MeshStandardMaterial))
        throw new Error('Missing cloud mesh');
      expect(bank.material).toMatchObject({
        transparent: false,
        opacity: 1,
        depthWrite: true,
        depthTest: true,
        vertexColors: true,
      });
      const colors = bank.geometry.getAttribute('color');
      expect(colors).toBeInstanceOf(BufferAttribute);
      expect(colors.getX(0)).toBeGreaterThan(colors.getX(colors.count - 1));
    }
  });

  it('places both fountain arches on the northern (-Z) backdrop arc so neither blocks the +Z camera', () => {
    const scratch = new Vector3();
    for (const side of ['blue', 'red'] as const) {
      const arch = island.root.getObjectByName(`${side}-fountain-arch`);
      expect(arch).toBeInstanceOf(InstancedMesh);
      const mesh = arch as InstancedMesh<BoxGeometry, MeshStandardMaterial>;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, mesh.matrix);
        scratch.setFromMatrixPosition(mesh.matrix);
        expect(scratch.z).toBeLessThan(0);
      }
      island.setFountainOpacity(side, 0.3);
      expect(mesh.material.opacity).toBeCloseTo(0.3);
      expect(mesh.material.transparent).toBe(true);
      expect(mesh.material.depthWrite).toBe(false);
      island.setFountainOpacity(side, 1);
      expect(mesh.material.opacity).toBe(1);
      expect(mesh.material.transparent).toBe(false);
      expect(mesh.material.depthWrite).toBe(true);
    }
  });
});

it('selects one elemental layer at a time and restores the original brush on rewind', () => {
  const island = new RiftIslandBuilder();
  const layers = ['infernal', 'ocean', 'mountain', 'cloud', 'hextech', 'chemtech'] as const;
  const site = map.elementalSites[0]!;
  const midpoint = (polygon: readonly { x: number; y: number }[]) => ({
    x: polygon.reduce((sum, p) => sum + p.x, 0) / polygon.length,
    y: polygon.reduce((sum, p) => sum + p.y, 0) / polygon.length,
  });
  const burned = midpoint(map.brushes.find((b) => b.id === site.burnedBrush)!.polygon);
  for (const element of [...layers, undefined]) {
    island.update(12, new Set(), element);
    expect(layers.filter((k) => island.root.getObjectByName('rift-' + k)?.visible)).toEqual(element ? [element] : []);
    expect(island.brushAt(burned, element) >= 0).toBe(element !== 'infernal');
    expect(island.brushAt(midpoint(site.brush), element) >= map.brushes.length).toBe(element === 'ocean' || element === 'chemtech');
  }
  island.dispose();
});

it('releases shared geometry, material and per-instance buffers exactly once', () => {
  const root = new Group(), geometry = new BoxGeometry(), material = new MeshStandardMaterial();
  const a = new InstancedMesh(geometry, material, 12), b = new InstancedMesh(geometry, material, 6);
  root.add(a, b); const scene = new Group().add(root);
  const released = [vi.spyOn(geometry, 'dispose'), vi.spyOn(material, 'dispose'),
    vi.spyOn(a, 'dispose'), vi.spyOn(b, 'dispose')];
  disposeTree(root);
  expect(scene.children).toHaveLength(0);
  for (const spy of released) expect(spy).toHaveBeenCalledOnce();
});
