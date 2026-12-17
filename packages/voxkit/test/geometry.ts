import { expect } from 'vitest';
import { Box3, Mesh, Vector3 } from 'three';
import type { BufferGeometry, Group, MeshStandardMaterial } from 'three';

export function inspectMeshes(root: Group) {
  let count = 0, vertices = 0;
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    const geometry: BufferGeometry = node.geometry;
    const position = geometry.getAttribute('position');
    expect(position.count, node.name).toBeGreaterThan(0);
    for (const name of ['position','normal','color']) {
      const attr = geometry.getAttribute(name);
      expect(attr.count).toBe(position.count);
      expect(attr.itemSize).toBe(3);
      expect(attr.array.every(Number.isFinite), node.name + ' ' + name).toBe(true);
    }
    expect(geometry.index!.array.every(i => i < position.count)).toBe(true);
    expect(geometry.groups.reduce((n,g) => n + g.count, 0)).toBe(geometry.index!.count);
    count++; vertices += position.count;
  });
  expect(count).toBeGreaterThan(0);
  return vertices;
}

export function geometryHash(root: Group) {
  let hash = 2166136261;
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    const g: BufferGeometry = node.geometry;
    for (const coordinate of g.getAttribute('position').array)
      hash = Math.imul(hash ^ Math.round(coordinate * 100000), 16777619);
  });
  return hash >>> 0;
}

export const sizeOf = (root: Group) => new Box3().setFromObject(root,true).getSize(new Vector3());

export function materialsOf(root: Group) {
  const set = new Set<MeshStandardMaterial>();
  root.traverse(node => {
    if (node instanceof Mesh) for (const material of [node.material].flat()) set.add(material);
  });
  return [...set];
}
