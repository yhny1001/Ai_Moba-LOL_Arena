import { RIFT_MAP_SPEC as map } from '@arena/protocol';
import * as T from 'three';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { fromWorld, RiftIslandBuilder } from '../src/stage/island.js';
import { createRiftEnvironment } from '../src/stage/skyIbl.js';

const climates = ['infernal', 'ocean', 'mountain', 'cloud', 'hextech', 'chemtech'] as const;

function surface(island: RiftIslandBuilder, name: string) {
  const mesh = island.root.getObjectByName(name);
  if (!(mesh instanceof T.Mesh) || !(mesh.material instanceof T.MeshStandardMaterial))
    throw new Error('Missing standard surface ' + name);
  return mesh as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
}

function shaderFor(material: T.MeshStandardMaterial) {
  const standard = T.ShaderLib.standard;
  const shader = { ...standard, uniforms: { ...standard.uniforms } };
  material.onBeforeCompile(shader as Parameters<typeof material.onBeforeCompile>[0], {} as T.WebGLRenderer);
  return shader;
}

describe('painted island surfaces', () => {
  const island = new RiftIslandBuilder();
  afterAll(() => island.dispose());

  it('maps every turf, riverbed sample and raised platform to the same north-up atlas', () => {
    const turf = surface(island, 'island-turf');
    const platforms = island.root.getObjectsByProperty('name', 'stone-platform') as T.Mesh[];
    expect(platforms).toHaveLength(4);
    island.root.updateMatrixWorld(true);
    const uvBox = new T.Box2(), uvPoint = new T.Vector2(), position = new T.Vector3();
    for (const mesh of [turf, surface(island, 'river-surface'), ...platforms]) {
      const xyz = mesh.geometry.getAttribute('position'), uv = mesh.geometry.getAttribute('uv');
      expect(uv.count).toBe(xyz.count);
      let maxError = 0;
      for (let i = 0; i < xyz.count; i++) {
        mesh.localToWorld(position.fromBufferAttribute(xyz, i));
        const p = fromWorld(position.x, position.z);
        maxError = Math.max(maxError, Math.abs(uv.getX(i) - p.x / map.width), Math.abs(uv.getY(i) - p.y / map.height));
        if (mesh === turf) uvBox.expandByPoint(uvPoint.set(uv.getX(i), uv.getY(i)));
      }
      expect(maxError).toBeLessThan(1e-7);
    }
    expect(uvBox.min.toArray()).toEqual([0, 0]);
    expect(uvBox.max.toArray()).toEqual([1, 1]);
    expect(turf.material).toMatchObject({ map: null, vertexColors: true });
  });

  it('grades painted meadow light after albedo sampling and rewinds water and foam together', () => {
    const turf = surface(island, 'island-turf'), water = surface(island, 'river-surface');
    const land = shaderFor(turf.material), stream = shaderFor(water.material);
    const foam = shaderFor(surface(island, 'riverbank-foam').material);
    expect(land.fragmentShader.indexOf('float paintLight')).toBeGreaterThan(land.fragmentShader.indexOf('#include <map_fragment>'));
    expect(land.fragmentShader).toContain('climate*meadowWeight');
    const mask = turf.geometry.getAttribute('meadowMask').array;
    expect(Math.min(...mask)).toBe(0);
    expect(Math.max(...mask)).toBe(1);
    expect(stream.uniforms.climate).toBe(land.uniforms.climate);
    expect(stream.uniforms.uTide).toBe(foam.uniforms.uTide);
    for (const [i, element] of [...climates, undefined].entries()) {
      const t = element ? 30 + i : 0;
      island.update(t, new Set(), element);
      expect([...land.uniforms.climate!.value.toArray(), ...land.uniforms.techClimate!.value.toArray()]).toEqual(climates.map(c => Number(c === element)));
      expect(stream.uniforms.uTide!.value).toBe(t);
    }
    expect(water.material).toMatchObject({ transparent: true, depthWrite: false });
    expect(T.ShaderChunk.roughnessmap_fragment).toContain('vec4 texelRoughness');
    for (const token of ['channelDepth = texelRoughness.r', 'caustic', 'fresnel', 'diffuseColor.a *= mix'])
      expect(stream.fragmentShader).toContain(token);
  });

  it('has upward ledges and downward overhangs, with stratified colour and height-dependent haze', () => {
    const cliff = surface(island, 'cliff');
    const shader = shaderFor(cliff.material);
    expect(cliff.material.flatShading).toBe(true);
    const pos = cliff.geometry.getAttribute('position'), indices = cliff.geometry.index!;
    const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
    let minY = 1, maxY = -1;
    for (let i = 0; i < indices.count; i += 3) {
      a.fromBufferAttribute(pos, indices.getX(i));
      b.fromBufferAttribute(pos, indices.getX(i + 1));
      c.fromBufferAttribute(pos, indices.getX(i + 2));
      const normalY = b.sub(a).cross(c.sub(a)).normalize().y;
      minY = Math.min(minY, normalY);
      maxY = Math.max(maxY, normalY);
    }
    expect(minY).toBeLessThan(-.15);
    expect(maxY).toBeGreaterThan(.3);
    const color = cliff.geometry.getAttribute('color');
    expect(color.getZ(0) / color.getX(0)).toBeLessThan(color.getZ(color.count - 1) / color.getX(color.count - 1));
    expect(shader.vertexShader).toContain('rockPoint = position');
    for (const token of ['sediment', 'facet.y', 'altitudeHaze', 'fogColor']) expect(shader.fragmentShader).toContain(token);
  });

  it('keeps matte stone and gold fittings in one batch and combines the banner finish with wind', () => {
    for (const name of ['highland-pillars', 'faction-banners', 'path-lanterns']) {
      const mesh = surface(island, name), polish = mesh.geometry.getAttribute('voxelPolish');
      expect(mesh.geometry.groups).toHaveLength(1);
      expect(polish.count).toBe(mesh.geometry.getAttribute('position').count);
      expect(polish.normalized).toBe(true);
      expect(Math.min(...polish.array)).toBeLessThan(26);
      expect(Math.max(...polish.array)).toBeGreaterThan(200);
      const shader = shaderFor(mesh.material);
      expect(shader.fragmentShader).toContain('roughnessFactor = mix');
      expect(shader.fragmentShader).toContain('metalnessFactor +=');
      if (name === 'faction-banners') expect(shader.uniforms.windTime).toBeDefined();
    }
  });
});

it('activates decoded maps independently, shares them across surfaces and releases late loads', () => {
  vi.stubGlobal('document', { createElementNS: vi.fn() });
  vi.stubGlobal('Image', class {});
  const pending = new Map<string, { texture: T.Texture; ready: () => void }>();
  const load = vi.spyOn(T.TextureLoader.prototype, 'load').mockImplementation(function (this: T.TextureLoader, url, onLoad) {
    const texture = new T.Texture<HTMLImageElement>();
    pending.set(this.path + url, { texture, ready: () => onLoad?.(texture) });
    return texture;
  });
  let island: RiftIslandBuilder | undefined;
  try {
    island = new RiftIslandBuilder();
    const turf = surface(island, 'island-turf').material, water = surface(island, 'river-surface').material;
    const albedo = pending.get('/assets/map/ground_albedo.webp')!, detail = pending.get('/assets/map/ground_roughness.webp')!;
    detail.ready();
    expect(turf).toMatchObject({ map: null, vertexColors: true });
    expect(water.roughnessMap).toBe(detail.texture);
    expect(detail.texture.colorSpace).toBe(T.NoColorSpace);
    albedo.ready();
    expect(turf.map).toBe(albedo.texture);
    expect(turf.vertexColors).toBe(false);
    expect(albedo.texture).toMatchObject({ colorSpace: T.SRGBColorSpace, flipY: true,
      minFilter: T.LinearMipmapLinearFilter, generateMipmaps: true });
    for (const platform of island.root.getObjectsByProperty('name', 'stone-platform') as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial[]>[]) {
      expect(platform.material[1]!.map).toBe(turf.map);
      expect(platform.material[1]!.roughnessMap).toBe(turf.roughnessMap);
    }
    const released = [albedo, detail].map(asset => vi.spyOn(asset.texture, 'dispose'));
    island.dispose();
    const version = turf.version;
    albedo.ready();
    detail.ready();
    expect(turf.version).toBe(version);
    for (const release of released) expect(release).toHaveBeenCalledOnce();
  } finally {
    island?.dispose();
    load.mockRestore();
    vi.unstubAllGlobals();
  }
});

describe('sunlit sky environment', () => {
  it('provides directional HDR daylight and five distinct palettes without a GPU', () => {
    const zeniths = new Set<string>();
    for (const element of [undefined, ...climates]) {
      const env = createRiftEnvironment({} as T.WebGLRenderer, element);
      expect(env.texture).toBeInstanceOf(T.DataTexture);
      const texture = env.texture as T.DataTexture;
      expect(texture.mapping).toBe(T.EquirectangularReflectionMapping);
      const { data, width, height } = texture.image;
      const sample = (x: number, y: number) => [0, 1, 2].map(i => T.DataUtils.fromHalfFloat(data![(y * width + x) * 4 + i]!));
      const zenith = sample(0, height - 1), ground = sample(0, 0);
      zeniths.add(zenith.join(','));
      expect(zenith[1]).toBeGreaterThan(ground[1]!);
      expect(sample(0, Math.round(height * .52))[1]).toBeGreaterThan(zenith[1]!);
      if (!element) expect(ground[1]).toBeGreaterThan(ground[0]!);
      expect((data as Uint16Array).some((v, i) => i % 4 === 0 && T.DataUtils.fromHalfFloat(v) > 3)).toBe(true);
      const dispose = vi.spyOn(texture, 'dispose');
      env.dispose(); env.dispose();
      expect(dispose).toHaveBeenCalledOnce();
    }
    expect(zeniths.size).toBe(7);
  });

  it('captures the dome, disposes capture resources and returns ownership of the filtered target', () => {
    const target = new T.WebGLCubeRenderTarget(16), releaseTarget = vi.spyOn(target, 'dispose');
    const renderer = { getContext: () => ({ isContextLost: () => false }), extensions: { has: () => true },
      getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
      xr: { enabled: true }, setRenderTarget: vi.fn(), autoClear: false };
    const released = vi.fn();
    const capture = vi.spyOn(T.PMREMGenerator.prototype, 'fromScene').mockImplementationOnce(scene => {
      const dome = scene.children[0] as T.Mesh<T.SphereGeometry, T.MeshBasicMaterial>;
      expect(dome.material.side).toBe(T.BackSide);
      for (const resource of [dome.geometry, dome.material, dome.material.map!]) resource.addEventListener('dispose', released);
      return target;
    }).mockImplementationOnce(() => {
      renderer.autoClear = true; renderer.xr.enabled = false;
      throw new Error('WebGL context lost during capture');
    });
    const generatorDispose = vi.spyOn(T.PMREMGenerator.prototype, 'dispose');
    try {
      const env = createRiftEnvironment(renderer as unknown as T.WebGLRenderer, 'ocean');
      expect(env.texture).toBe(target.texture);
      expect(released).toHaveBeenCalledTimes(3);
      expect(releaseTarget).not.toHaveBeenCalled();
      env.dispose(); env.dispose();
      expect(releaseTarget).toHaveBeenCalledOnce();
      const fallback = createRiftEnvironment(renderer as unknown as T.WebGLRenderer);
      expect(fallback.texture).toBeInstanceOf(T.DataTexture);
      expect(renderer).toMatchObject({ autoClear: false, xr: { enabled: true } });
      expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(null, 0, 0);
      expect(generatorDispose).toHaveBeenCalledTimes(2);
      fallback.dispose();
    } finally {
      capture.mockRestore();
      generatorDispose.mockRestore();
    }
  });
});
