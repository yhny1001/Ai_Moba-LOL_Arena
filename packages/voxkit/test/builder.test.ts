import { describe, expect, it } from 'vitest';
import { Color, Vector3 } from 'three';
import { createVoxelMaterial, glow, HERO_VOXEL_SIZE, VoxelMaterials, VoxelMeshBuilder } from '../src/index.js';

describe('voxel geometry', () => {
  it('emits 24 outer quads for a solid 2³, consistently wound along the recorded normals', () => {
    const geometry = new VoxelMeshBuilder().box(0,0,0,1,1,1,0xffffff).buildGeometry();
    const position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal');
    expect(geometry.index!.count).toBe(24 * 6);
    expect(position.count).toBe(24 * 4);
    expect(geometry.getAttribute('color').array).toBeInstanceOf(Float32Array);
    const a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3();
    for (let i = 0; i < geometry.index!.count; i += 3) {
      const [ia,ib,ic] = [0,1,2].map(k => geometry.index!.getX(i+k)) as [number,number,number];
      a.fromBufferAttribute(position,ia); b.fromBufferAttribute(position,ib); c.fromBufferAttribute(position,ic);
      expect(b.sub(a).cross(c.sub(a)).normalize().dot(n.fromBufferAttribute(normal,ia))).toBeCloseTo(1);
    }
  });

  it('bakes linear sRGB pigment, directional tints and all four exterior-corner AO levels', () => {
    const rgb = new Color(0xbed4dc);
    const neighbors = [[1,1,0],[0,1,1],[1,1,1]] as const;
    for (const [count, ao] of [1,0.91,0.83,0.75].entries()) {
      const b = new VoxelMeshBuilder({voxelSize:1}).set(0,0,0,0xbed4dc);
      for (const [x,y,z] of neighbors.slice(0,count)) b.set(x,y,z,0xffffff);
      const g = b.buildGeometry(), pos = g.getAttribute('position'), norm = g.getAttribute('normal'), color = g.getAttribute('color');
      let hits = 0;
      for (let i = 0; i < pos.count; i++) {
        if (pos.getX(i)===0.5 && pos.getY(i)===0.5 && pos.getZ(i)===0.5 && norm.getY(i)===1) {
          hits++; expect(color.getX(i)).toBeCloseTo(rgb.r*1.06*ao,6); expect(color.getZ(i)).toBeCloseTo(rgb.b*1.06*ao,6);
        }
        if (count===0) {
          const shade = norm.getY(i)===1 ? 1.06 : norm.getY(i)===-1 ? .78 : norm.getZ(i)===1 ? .96 : norm.getZ(i)===-1 ? .91 : .93;
          expect(color.getY(i)).toBeCloseTo(rgb.g*shade,6);
        }
      }
      expect(hits).toBe(1);
    }
  });

  it('supports inclusive primitives, mirror, carving and cell-space pivots', () => {
    const b = new VoxelMeshBuilder({voxelSize:.1,pivot:[.5,0,0]});
    b.set(2,0,0,1).mirrorX().clearBox(2,0,0,2,0,0);
    const box = b.buildGeometry().boundingBox!;
    expect(box.min.x).toBeCloseTo(-.3); expect(box.max.x).toBeCloseTo(-.2);
    const shapes = [
      new VoxelMeshBuilder().disc(0,0,0,2,1), new VoxelMeshBuilder().cylinder(0,0,3,0,2,1),
      new VoxelMeshBuilder().sphere(0,0,0,2,1), new VoxelMeshBuilder().ellipsoid(0,0,0,2,1,3,1),
    ];
    const counts = shapes.map(shape => shape.buildGeometry().index!.count);
    expect(new Set(counts).size).toBe(4);
    expect(shapes[0]!.voxelSize).toBe(HERO_VOXEL_SIZE);
    expect(() => b.set(.5,0,0,1)).toThrow(RangeError);
    expect(b.clearBox(-10,-10,-10,10,10,10).buildGeometry().index!.count).toBe(0);
  });

  it('culls across emissive seams and restores the original emission after an 80 ms local hit', () => {
    const b = new VoxelMeshBuilder().set(0,0,0,0x557799).set(1,0,0,glow(0x66bbff));
    const a = new VoxelMaterials(), other = new VoxelMaterials();
    const mesh = b.buildMesh(a), twin = b.buildMesh(other);
    expect(mesh.geometry.index!.count).toBe(60); expect(mesh.geometry.groups).toHaveLength(2);
    const normal = a.get(), light = a.get(0x66bbff), saved = light.emissive.clone();
    expect(createVoxelMaterial()).toMatchObject({vertexColors:true,roughness:.56,metalness:.06});
    expect(normal).not.toBe(other.get()); expect(twin.material).not.toBe(mesh.material);
    a.triggerHitFlash(5); expect(normal.emissive.getHex()).toBe(0xffffff);
    expect(other.get().emissive.getHex()).toBe(0);
    a.update(5.04); expect(normal.emissive.r).toBeCloseTo(.5);
    a.update(5.081); expect(light.emissive.equals(saved)).toBe(true);
    a.setStealthOpacity(.65); expect(light).toMatchObject({opacity:.65,transparent:true,depthWrite:false});
    expect(other.get().opacity).toBe(1);
    a.setStealthOpacity(1); expect(light).toMatchObject({transparent:false,depthWrite:true});
  });
});
