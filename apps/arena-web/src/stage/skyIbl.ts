import * as T from 'three';
import type { DragonElement } from '@arena/protocol';

const atmospheres = {
  neutral:  { sun: 0xfff2d6, sky: 0x5c96bd, ground: 0x2c4634, fog: 0x6b8fa3, backdrop: 0x3b5d75, intensity: 2.32 },
  infernal: { sun: 0xffe48e, sky: 0x6294b8, ground: 0x364234, fog: 0x708fa0, backdrop: 0x3f5b72, intensity: 2.40 },
  ocean:    { sun: 0xf0f6ff, sky: 0x5498c2, ground: 0x25493b, fog: 0x6592a8, backdrop: 0x365e79, intensity: 2.24 },
  mountain: { sun: 0xfff0c8, sky: 0x6095b6, ground: 0x344632, fog: 0x6f909e, backdrop: 0x3d5c71, intensity: 2.38 },
  hextech:  { sun: 0xebf5ff, sky: 0x5697c4, ground: 0x28433c, fog: 0x6790a9, backdrop: 0x375c7a, intensity: 2.35 },
  chemtech: { sun: 0xf7f6dc, sky: 0x5a97b7, ground: 0x2b4933, fog: 0x6a929e, backdrop: 0x395e71, intensity: 2.28 },
  cloud:    { sun: 0xf5f9ff, sky: 0x649cc4, ground: 0x304a3b, fog: 0x7295aa, backdrop: 0x40627b, intensity: 2.42 },
} as const;

export function atmosphereForElement(element?: DragonElement) {
  return atmospheres[element ?? 'neutral'];
}

// Lat-long radiance in linear light. The small HDR sun sits on the same side as the stage key light.
function daylightPanorama(element?: DragonElement) {
  const palette = atmosphereForElement(element);
  const sun = new T.Color(palette.sun), horizon = new T.Color(palette.fog);
  const sky = new T.Color(palette.sky).lerp(sun, .14), ground = new T.Color(palette.ground);
  const cloud = horizon.clone().lerp(sun, .48).multiplyScalar(1.32);
  const light = new T.Vector3(-5, 9, 4).normalize(), color = new T.Color();
  const width = 256, height = 128, pixels = new Uint16Array(width * height * 4);
  for (let x = 0; x < width; x++) {
    const longitude = ((x + .5) / width - .5) * Math.PI * 2;
    const dx = Math.cos(longitude), dz = Math.sin(longitude);
    const cloudTop = .12 + .038 * Math.cos(longitude * 8) + .025 * Math.sin(longitude * 17);
    for (let y = 0; y < height; y++) {
      const latitude = ((y + .5) / height - .5) * Math.PI;
      const up = Math.sin(latitude), radius = Math.cos(latitude);
      const cosSun = Math.max(0, radius * (dx * light.x + dz * light.z) + up * light.y);
      color.copy(horizon).lerp(up >= 0 ? sky : ground, T.MathUtils.smoothstep(Math.abs(up), 0, up >= 0 ? .85 : .62));
      const cloudBand = T.MathUtils.smoothstep(up, -.045, .045) * (1 - T.MathUtils.smoothstep(up, cloudTop, cloudTop + .028));
      color.lerp(cloud, .85 * cloudBand);
      const sunRadiance = .34 * cosSun ** 14 + 6 * T.MathUtils.smoothstep(cosSun, .996, .9993);
      const i = (y * width + x) * 4;
      pixels[i] = T.DataUtils.toHalfFloat(color.r + sunRadiance * sun.r);
      pixels[i + 1] = T.DataUtils.toHalfFloat(color.g + sunRadiance * sun.g);
      pixels[i + 2] = T.DataUtils.toHalfFloat(color.b + sunRadiance * sun.b);
      pixels[i + 3] = 0x3c00; // Half-float 1.0.
    }
  }
  const texture = new T.DataTexture(pixels, width, height, T.RGBAFormat, T.HalfFloatType);
  texture.name = 'rift-sky-' + (element ?? 'neutral');
  texture.mapping = T.EquirectangularReflectionMapping;
  texture.colorSpace = T.LinearSRGBColorSpace;
  texture.wrapS = T.RepeatWrapping;
  texture.minFilter = texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function prefilterSky(renderer: T.WebGLRenderer, panorama: T.Texture) {
  const target = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
  const xr = renderer.xr.enabled;
  const clear = { autoClear: renderer.autoClear, autoClearColor: renderer.autoClearColor,
    autoClearDepth: renderer.autoClearDepth, autoClearStencil: renderer.autoClearStencil };
  const scene = new T.Scene();
  const dome = new T.Mesh(new T.SphereGeometry(2, 24, 12),
    new T.MeshBasicMaterial({ map: panorama, side: T.BackSide, toneMapped: false }));
  dome.scale.z = -1; // Match SphereGeometry's seam and winding to Three's equirectUV(direction).
  scene.add(dome);
  const generator = new T.PMREMGenerator(renderer);
  try {
    return generator.fromScene(scene, 0, .1, 4);
  } finally {
    generator.dispose();
    dome.geometry.dispose();
    dome.material.dispose();
    Object.assign(renderer, clear);
    renderer.xr.enabled = xr;
    renderer.setRenderTarget(target, face, mip);
  }
}

/** The caller owns one environment, including its PMREM render target when WebGL is available. */
export function createRiftEnvironment(renderer: T.WebGLRenderer, element?: DragonElement): { texture: T.Texture; dispose: () => void } {
  const panorama = daylightPanorama(element);
  let target: T.WebGLCubeRenderTarget | undefined;
  try {
    const gl = renderer?.getContext?.();
    if (gl && !gl.isContextLost() && renderer.extensions.has('EXT_color_buffer_float'))
      target = prefilterSky(renderer, panorama);
  } catch {
    // A lost or incomplete context can still use the CPU panorama after context restoration.
  }
  if (target) panorama.dispose();
  let owner: T.Texture | T.WebGLCubeRenderTarget | undefined = target ?? panorama;
  return { texture: target?.texture ?? panorama, dispose() { owner?.dispose(); owner = undefined; } };
}
