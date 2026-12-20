import type { ChampionProfile } from '../data/champion-profile.js';
import * as T from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import {
  createCompanionRig,
  createFamilyRig,
  createMinionRig,
  createMonsterRig,
  createStructureRig,
  createSummonRig,
  createWardRig,
  ShadowCompanionRig,
} from '@arena/voxkit';
import type { FamilyRig, ModelRig, MonsterRig, StructureRig } from '@arena/voxkit';
import { RIFT_MAP_SPEC as map, SEAT_IDS, sideOf, TICK_RATE_HZ } from '@arena/protocol';
import type { DragonElement, Lane, ReplayFrameState, SeatId, StructureSite, Vec2 } from '@arena/protocol';
import { clamp } from '../data/catalog.js';
import { type Entity } from '../data/demo-replay.js';
import { isEpicMonster, type ReplayIndex } from '../services/replayIndex.js';
import { CombatCues, isBurst, type Impact } from './combatCues.js';
import { ContactShadows } from './contactShadows.js';
import { dragonElementAt, TacticalCommsFx } from './effects.js';
import { atmosphereForElement, fromWorld, heightAt, mini, RiftIslandBuilder, walkingSurfaceAt, world } from './island.js';
import { createRiftEnvironment } from './skyIbl.js';
import { HeroPerformance } from './heroPerformance.js';
import { MinionBars } from './minionBars.js';
import type { CameraMode } from './timeline.js';

import { BroadcastFraming, type PresentationClock } from './broadcastFraming.js';
export { computeDirectorZoomOffset, nexusOrbit, StageSpacingSolver, viewportCombatHeat, viewportProjector } from './broadcastFraming.js';

function disableShadows(root: T.Object3D) {
  root.traverse((node) => {
    node.castShadow = false;
    node.receiveShadow = false;
  });
}

type Minion = Extract<Entity, { kind: 'minion' }>;
type StageActor = Extract<Entity, { kind: 'monster' | 'ward' | 'summon' }>;
class MinionBatch {
  private source: ReturnType<typeof createMinionRig>;
  private meshes: { part: T.Mesh; batch: T.InstancedMesh }[] = [];
  private dummy = new T.Object3D();
  private partMatrix = new T.Matrix4();
  private point = { x: 0, z: 0 };
  constructor(
    private readonly spec: Minion,
    private readonly indices: number[],
    scene: T.Scene,
  ) {
    this.dummy.rotation.order = 'YXZ';
    this.dummy.scale.setScalar(0.14);
    this.source = createMinionRig(spec.side, spec.minionKind);
    try {
      disableShadows(this.source.root);
      this.source.root.traverse((part) => {
        if (!(part instanceof T.Mesh)) return;
        const batch = new T.InstancedMesh(part.geometry, part.material, indices.length);
        batch.castShadow = false;
        batch.receiveShadow = false;
        batch.frustumCulled = false;
        batch.count = 0;
        this.meshes.push({ part, batch });
        scene.add(batch);
      });
    } catch (error) {
      this.dispose();
      throw error;
    }
  }
  update(t: number, states: (ReplayFrameState | undefined)[], near: (x: number, z: number) => boolean,
    shadows: ContactShadows, bars: MinionBars) {
    this.source.update(t / 20, true);
    this.source.root.updateMatrixWorld(true);
    let count = 0;
    for (const i of this.indices) {
      const s = states[i];
      if (!s || s.pose === 'dead' || s.hp <= 0) continue;
      const p = world(s, this.point);
      if (!near(p.x, p.z)) continue;
      const yaw = (s.headingDeg * Math.PI) / 180;
      const wave = s.pose === 'attack' ? Math.sin((t + i * 3) * 0.85) : 0;
      const hop = Math.max(0, wave) * 0.028;
      const surface = walkingSurfaceAt(s);
      this.dummy.position.set(p.x + Math.sin(yaw) * hop, surface + 0.003 + hop * 0.35, p.z + Math.cos(yaw) * hop);
      const { x, z } = this.dummy.position;
      shadows.minion(x, z, surface, this.spec.minionKind);
      bars.add(i, this.spec.side, this.spec.minionKind, s.hp, this.dummy.position);
      this.dummy.rotation.set(wave * 0.32, yaw, 0, 'YXZ');
      this.dummy.updateMatrix();
      for (const { part, batch } of this.meshes)
        batch.setMatrixAt(count, this.partMatrix.multiplyMatrices(this.dummy.matrix, part.matrixWorld));
      count++;
    }
    for (const { batch } of this.meshes) {
      batch.count = count;
      if (count) {
        batch.instanceMatrix.clearUpdateRanges();
        batch.instanceMatrix.addUpdateRange(0, count * 16);
        batch.instanceMatrix.needsUpdate = true;
      }
    }
  }
  dispose() {
    for (const { batch } of this.meshes) {
      batch.removeFromParent();
      batch.dispose();
    }
    this.source.dispose();
  }
}
export { heroVitals, objectiveNames, recentTradeCast, TRADE_CAST_TICKS, ultimateReadouts, worldObjectiveKind } from './stagePresentation.js';
export type { Projection, SkillCastCallout, StageFrame, TradeCastSlot, UltCallout, WorldBar } from './stagePresentation.js';
import { StagePresentation, type StageFrame } from './stagePresentation.js';
const sites = new Map(map.structures.map(site => [site.id as string, site]));
const heroGroundOffset = .018;
export const SILHOUETTE_COLORS = { blue: 0xbae6fd, red: 0xfecdd3 } as const;
export const SILHOUETTE_OPACITY = 0.45;

export function heroHitFlash(envelope: number, hit?: Pick<Impact, 'damage' | 'maxHp'>) {
  if (!envelope) return 0;
  if (!hit || isBurst(hit.damage, hit.maxHp)) return .72 * envelope;
  const severity = T.MathUtils.smoothstep(hit.damage / hit.maxHp, 0, .08);
  return envelope * T.MathUtils.lerp(.025, .72, severity);
}

export function heroStageScale(cameraDist: number): number {
  const boost = T.MathUtils.smoothstep(cameraDist, 7.2, 15.0);
  return 0.28 * (1 + 0.24 * boost);
}

export function wardStageStyle(id: string): {
  wardKind: 'control' | 'beacon' | 'stealth';
  scale: number;
  groundOffset: number;
  opacity: number;
} {
  if (/control/.test(id)) return { wardKind: 'control', scale: 0.26, groundOffset: 0.005, opacity: 1 };
  if (/beacon/.test(id)) return { wardKind: 'beacon', scale: 0.25, groundOffset: 0.005, opacity: 0.88 };
  return { wardKind: 'stealth', scale: 0.21, groundOffset: 0.004, opacity: 0.56 };
}

export function summonStageStyle(summonKind: Extract<Entity, { kind: 'summon' }>['summonKind']): {
  scale?: number;
  groundOffset: number;
  opacity?: number;
} {
  if (summonKind === 'beacon') return { scale: 0.25, groundOffset: 0.005, opacity: 0.88 };
  if (summonKind === 'turret') return { scale: 0.32, groundOffset: 0.006, opacity: 1 };
  return { groundOffset: 0.03 };
}

function structureOcclusionTarget(
  site: StructureSite,
  destroyed: boolean,
  heroes: Partial<Record<SeatId, { dead: boolean; opacity: number; position: Vec2 }>>,
  states: (ReplayFrameState | undefined)[],
  heroIndices: Record<SeatId, number>,
): number {
  if (destroyed && site.kind !== 'nexus') return 1;
  const minOpacity = site.kind === 'nexus' ? 0.14 : site.kind === 'inhibitor' ? 0.18 : 0.24;
  const innerR = site.kind === 'nexus' ? 920 : site.kind === 'inhibitor' ? 520 : 280;
  const outerR = site.kind === 'nexus' ? 1420 : site.kind === 'inhibitor' ? 880 : 520;
  const coneHalfX = site.kind === 'nexus' ? 760 : site.kind === 'inhibitor' ? 380 : 260;
  const coneOuterX = site.kind === 'nexus' ? 1120 : site.kind === 'inhibitor' ? 620 : 440;
  const coneFrontY = site.kind === 'nexus' ? 140 : site.kind === 'inhibitor' ? 60 : 35;
  const coneFrontOuterY = site.kind === 'nexus' ? 360 : site.kind === 'inhibitor' ? 200 : 140;
  const coneBackY = site.kind === 'nexus' ? 1150 : site.kind === 'inhibitor' ? 620 : 520;
  const coneBackOuterY = site.kind === 'nexus' ? 1520 : site.kind === 'inhibitor' ? 920 : 760;
  let clear = 1;
  for (const seat of SEAT_IDS) {
    const h = heroes[seat];
    let pos: Vec2 | undefined;
    if (h) {
      if (!h.dead && h.opacity > 0.05) pos = h.position;
    } else {
      const st = states[heroIndices[seat]];
      if (st && st.hp > 0 && st.pose !== 'dead') pos = st;
    }
    if (!pos) continue;
    const dx = Math.abs(pos.x - site.position.x);
    const dy = pos.y - site.position.y;
    const gap = Math.hypot(dx, dy);
    const radial = T.MathUtils.smoothstep(gap, innerR, outerR);
    const coneX = T.MathUtils.smoothstep(dx, coneHalfX, coneOuterX);
    const coneY = dy < 0
      ? T.MathUtils.smoothstep(-dy, coneFrontY, coneFrontOuterY)
      : T.MathUtils.smoothstep(dy, coneBackY, coneBackOuterY);
    clear = Math.min(clear, radial, Math.max(coneX, coneY));
    if (clear <= 0) return minOpacity;
  }
  return minOpacity + (1 - minOpacity) * clear;
}

function markHeroStencilMaterial(mat: T.Material, tag: T.Uniform<number>) {
  if (mat.stencilWrite && mat.stencilRef === 1 && mat.stencilWriteMask === 0x01) return;
  mat.stencilWrite = true;
  mat.stencilRef = 1;
  mat.stencilFuncMask = 0x01;
  mat.stencilWriteMask = 0x01;
  mat.stencilFunc = T.AlwaysStencilFunc;
  mat.stencilZPass = T.ReplaceStencilOp;
  if (!(mat instanceof T.MeshStandardMaterial)) return;
  mat.onBeforeCompile = shader => {
    shader.uniforms.seatTag = tag;
    shader.fragmentShader = 'uniform float seatTag;\n' + shader.fragmentShader.replace('#include <opaque_fragment>', `
      vec3 upNormal = inverseTransformDirection(normal, viewMatrix);
      float rim = pow(1. - clamp(dot(normal, normalize(vViewPosition)), 0., 1.), 3.);
      vec3 team = seatTag < 0. ? vec3(.98,.12,.23) : vec3(.08,.56,.95);
      outgoingLight *= .90 + .22 * max(upNormal.y, 0.);
      outgoingLight += team * (.035 + .21 * rim) + vec3(.045,.043,.039) * max(upNormal.y, 0.);
      #include <opaque_fragment>
      #ifdef OPAQUE
        // The arena target is opaque. Pack each visible rig's ID into its spare alpha channel.
        if (abs(seatTag) < 1.) gl_FragColor.a = abs(seatTag);
      #endif
    `);
  };
  mat.needsUpdate = true;
}

class HeroOcclusionSilhouette {
  readonly root = new T.Group();
  readonly material: T.MeshBasicMaterial;
  private readonly parts: T.Mesh[] = [];
  private readonly tag = new T.Uniform(1);
  private readonly identity: number;
  constructor(seat: SeatId) {
    const side = sideOf(seat);
    this.identity = (SEAT_IDS.indexOf(seat) + 1) / 16 * (side === 'red' ? -1 : 1);
    this.root.name = 'hero-silhouette-' + seat;
    this.root.visible = false;
    this.root.matrixAutoUpdate = false;
    this.material = new T.MeshBasicMaterial({
      color: SILHOUETTE_COLORS[side],
      transparent: true,
      opacity: SILHOUETTE_OPACITY,
      depthTest: true,
      depthFunc: T.GreaterDepth,
      depthWrite: false,
      toneMapped: false,
      stencilWrite: true,
      stencilRef: 1,
      stencilFuncMask: 0x01,
      stencilWriteMask: 0x01,
      stencilFunc: T.NotEqualStencilFunc,
      stencilZPass: T.ReplaceStencilOp,
    });
  }
  setCompositing(enabled: boolean) {
    this.tag.value = enabled ? this.identity : Math.sign(this.identity);
  }
  prepare(node: T.Mesh) {
    node.renderOrder = 2;
    if (node.parent?.name === 'baseRing' || node.name.startsWith('expression-')) return false;
    if (Array.isArray(node.material)) node.material.forEach(mat => markHeroStencilMaterial(mat, this.tag));
    else if (node.material) markHeroStencilMaterial(node.material, this.tag);
    return true;
  }
  sync(rig: FamilyRig, active: boolean, stealthOpacity: number, shadows = false) {
    if (!active || stealthOpacity <= 0) {
      this.root.visible = false;
      return;
    }
    rig.root.updateWorldMatrix(true, true);
    let used = 0;
    rig.root.traverseVisible((node) => {
      if (!(node instanceof T.Mesh) || !this.prepare(node)) return;
      node.castShadow = shadows && stealthOpacity > .65 && !node.name.includes('halo');
      node.receiveShadow = shadows;
      const idx = used++;
      let part = this.parts[idx];
      if (!part) {
        part = new T.Mesh(node.geometry, this.material);
        part.name = 'silhouette-part';
        part.matrixAutoUpdate = false;
        part.frustumCulled = false;
        part.castShadow = false;
        part.receiveShadow = false;
        part.renderOrder = 12;
        this.root.add(part);
        this.parts.push(part);
      } else if (part.geometry !== node.geometry) {
        part.geometry = node.geometry;
      }
      part.visible = true;
      part.matrix.copy(node.matrixWorld);
      part.matrixWorldNeedsUpdate = true;
    });
    for (let i = used; i < this.parts.length; i++) this.parts[i]!.visible = false;
    this.material.opacity = SILHOUETTE_OPACITY * stealthOpacity;
    this.root.visible = used > 0;
  }
  dispose() {
    this.root.removeFromParent();
    this.root.clear();
    this.parts.length = 0;
    this.material.dispose();
  }
}

export type RenderQuality = 'auto' | 'smooth' | 'high' | 'ultra';

// Render only the pooled luminous instances into the bloom source.
// Ground, sky and contrast rims never enter the bright-pass texture.
class EffectBloom {
  private readonly source = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType });
  private readonly bloom: UnrealBloomPass;
  private readonly contours: ShaderPass;
  private smaa?: SMAAPass;
  private prepared = false;
  private readonly composer: EffectComposer;
  constructor(private renderer: T.WebGLRenderer, scene: T.Scene, private camera: T.PerspectiveCamera,
    private fx: TacticalCommsFx, private readonly sourceScale: number, offline: boolean) {
    try {
      this.bloom = new UnrealBloomPass(new T.Vector2(1, 1), .35, .35, .88);
      this.composer = new EffectComposer(renderer);
      // Supersample live geometry and detect edges once. Resolving every full-screen
      // intermediate target with MSAA costs more than drawing the match itself.
      if (offline) this.composer.renderTarget1.samples = this.composer.renderTarget2.samples = Math.min(4, renderer.capabilities.maxSamples);
      this.composer.renderTarget1.stencilBuffer = this.composer.renderTarget2.stencilBuffer = true;
      this.composer.addPass(new RenderPass(scene, camera));
      this.contours = new ShaderPass({
        uniforms: { tDiffuse: { value: null }, glow: { value: null }, pixel: { value: new T.Vector2() },
          heat: { value: 0 }, strength: { value: 0 }, smoothEdges: { value: false } },
        vertexShader: `varying vec2 vUv;
          void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
        fragmentShader: `uniform sampler2D tDiffuse, glow;
          uniform vec2 pixel;
          uniform float heat, strength;
          uniform bool smoothEdges;
          varying vec2 vUv;
          void main() {
            vec4 center = texture2D(tDiffuse, vUv);
            vec2 stepUV = pixel * (1. + .45 * heat);
            vec4 a = texture2D(tDiffuse, vUv + vec2(stepUV.x, 0.));
            vec4 b = texture2D(tDiffuse, vUv - vec2(stepUV.x, 0.));
            vec4 c = texture2D(tDiffuse, vUv + vec2(0., stepUV.y));
            vec4 d = texture2D(tDiffuse, vUv - vec2(0., stepUV.y));
            vec4 ids = min(vec4(a.a, b.a, c.a, d.a), vec4(1.));
            float id = min(center.a, 1.);
            float nearID = min(min(ids.x, ids.y), min(ids.z, ids.w));
            float farID = max(max(ids.x, ids.y), max(ids.z, ids.w));
            float outside = smoothstep(.67, .94, id);
            float edge = outside * (1. - smoothstep(.65, .96, nearID));
            float separate = (1. - outside) * smoothstep(.025, .061, id - nearID);
            vec3 rim = id > .34 ? vec3(.94, .085, .13) : vec3(.042, .52, .95);
            vec3 mid = .25 * (a.rgb + b.rgb + c.rgb + d.rgb);
            vec3 rgb = center.rgb + .12 * clamp(center.rgb - mid, -.08, .08) * (1. - outside);
            if (smoothEdges) {
              // The low-cost mode reuses the four edge taps. Leave flat details intact.
              float contrast = abs(dot(center.rgb - mid, vec3(.2126,.7152,.0722)));
              rgb = mix(rgb, mid, .29 * smoothstep(.045, .24, contrast));
            }
            // Luminous instances use additive blending, which also adds their alpha.
            // Compress only overlapping highlights. A bright costume keeps its own exposure.
            vec3 light = min(texture2D(glow, vUv).rgb * strength, vec3(.21 - .13 * heat)) * outside;
            float peak = max(rgb.r, max(rgb.g, rgb.b));
            float limit = mix(2.6, 1.12, heat);
            if (center.a > 1.01 && peak > limit) rgb *= limit / peak;
            rgb += light + rim * (.08 + heat * .13) * (1. - outside) * smoothstep(.68, .96, farID);
            gl_FragColor = vec4(mix(rgb, vec3(.007,.014,.025), max(edge, separate) * (.57 + .21 * heat)), 1.);
          }`,
      });
      this.contours.uniforms.glow!.value = this.bloom.renderTargetsHorizontal[0]!.texture;
      this.composer.addPass(this.contours);
      this.composer.addPass(new OutputPass());
      if (!offline && typeof Image === 'function') this.quality('auto');
    } catch (error) {
      this.dispose();
      throw error;
    }
  }
  prepare(scene: T.Scene) {
    // Include hidden transform gear and spell batches. The first appearance
    // during combat should not synchronously compile a new shader variant.
    if (this.prepared || !this.renderer.compile) return;
    const previous = this.renderer.getRenderTarget();
    try {
      this.renderer.setRenderTarget(this.composer.readBuffer);
      this.renderer.compile(scene, this.camera);
      this.prepared = true;
    } finally {
      this.renderer.setRenderTarget(previous);
    }
  }
  quality(mode: RenderQuality) {
    this.contours.uniforms.smoothEdges!.value = mode === 'smooth';
    if (mode !== 'smooth' && !this.smaa) {
      this.smaa = new SMAAPass();
      this.composer.insertPass(this.smaa, this.composer.passes.length - 1);
    } else if (mode === 'smooth' && this.smaa) {
      this.composer.removePass(this.smaa);
      this.smaa.dispose();
      this.smaa = undefined;
    }
  }
  resize(w: number, h: number) {
    this.contours.uniforms.pixel!.value.set(1 / w, 1 / h);
    const pixelRatio = this.renderer.getPixelRatio();
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
    const scale = pixelRatio * this.sourceScale;
    const width = Math.max(32, Math.round(w * scale)), height = Math.max(32, Math.round(h * scale));
    this.source.setSize(width, height);
    this.bloom.setSize(width, height);
  }
  render(dt: number, combatHeat = 0) {
    this.contours.uniforms.heat!.value = T.MathUtils.smoothstep(combatHeat, .35, .85);
    const glow = this.fx.hasGlow;
    this.contours.uniforms.strength!.value = glow ? T.MathUtils.lerp(.30, .105, this.contours.uniforms.heat!.value) : 0;
    if (!glow) return this.composer.render(dt);
    const mask = this.camera.layers.mask;
    try {
      this.camera.layers.set(1);
      this.renderer.setRenderTarget(this.source);
      this.renderer.render(this.fx.root, this.camera);
      this.bloom.render(this.renderer, this.source, this.source, dt, false);
    } finally {
      this.camera.layers.mask = mask;
      this.renderer.setRenderTarget(null);
      this.renderer.autoClear = true;
    }
    this.composer.render(dt);
  }
  dispose() {
    this.source.dispose();
    this.bloom?.dispose();
    if (this.composer) {
      for (const pass of this.composer.passes) pass.dispose();
      this.composer.dispose();
    }
  }
}
const daylight = atmosphereForElement();

export class RiftAtmosphere {
  readonly sun = new T.DirectionalLight(daylight.sun, daylight.intensity);
  readonly hemisphere = new T.HemisphereLight(daylight.sky, daylight.ground, 0.46);
  readonly fog = new T.Fog(daylight.fog, 32, 92);
  readonly backdrop = new T.Color(daylight.backdrop);
  private target = new T.Color();
  private lastMix = 0;
  private lastElement?: DragonElement;

  update(tick: number, change?: { tick: number; riftElement?: DragonElement }) {
    const element = change && tick >= change.tick ? change.riftElement : undefined;
    const mix = element && change ? T.MathUtils.smoothstep(tick - change.tick, 0, 2 * TICK_RATE_HZ) : 0;
    if (element !== this.lastElement || mix !== this.lastMix) {
      const next = atmosphereForElement(element);
      this.sun.color.setHex(daylight.sun).lerp(this.target.setHex(next.sun), mix);
      this.hemisphere.color.setHex(daylight.sky).lerp(this.target.setHex(next.sky), mix);
      this.hemisphere.groundColor.setHex(daylight.ground).lerp(this.target.setHex(next.ground), mix);
      this.fog.color.setHex(daylight.fog).lerp(this.target.setHex(next.fog), mix);
      this.backdrop.setHex(daylight.backdrop).lerp(this.target.setHex(next.backdrop), mix);
      this.sun.intensity = T.MathUtils.lerp(daylight.intensity, next.intensity, mix);
      this.lastMix = mix;
      this.lastElement = element;
    }
    return element;
  }
}

export class Battlefield {
  readonly presentation: StagePresentation;
  private readonly framing: BroadcastFraming;
  get camera() { return this.framing.camera; }
  get texturesReady() {
    return Promise.all([this.island.texturesReady, this.fx.texturesReady]).then(loaded => loaded.every(Boolean));
  }
  private readonly reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  private renderer: T.WebGLRenderer;
  private scene = new T.Scene();
  private environment: ReturnType<typeof createRiftEnvironment>;
  private rift?: DragonElement;
  private island: RiftIslandBuilder;
  private fx: TacticalCommsFx;
  private bloom?: EffectBloom;
  private quality: RenderQuality = 'auto';
  private atmosphere = new RiftAtmosphere();
  private sun = this.atmosphere.sun;
  private readonly cues: CombatCues;
  private readonly performance = {} as Record<SeatId, HeroPerformance>;
  private readonly hero = {} as Record<SeatId, FamilyRig>;
  private readonly boonTint = new T.Color();
  private readonly boonColor = new T.Color();
  private readonly silhouettes = {} as Record<SeatId, HeroOcclusionSilhouette>;
  private statues: { i: number; rig: StructureRig; id: string; occlusion: number }[] = [];
  private turretCrystals = new Map<number, T.Object3D>();
  private readonly actorEntries: [number, StageActor][] = [];
  private actors = new Map<number, ModelRig>();
  private contactShadows: ContactShadows;
  private minionBars: MinionBars;
  private dragonElements = new Map<number, DragonElement>();
  private waves: MinionBatch[] = [];
  private resizeObserver: ResizeObserver;
  private h = 0;
  private w = 0;
  private gesture?: { pointerId: number; x: number; y: number; point: Vec2 };
  private aimRay = new T.Raycaster();
  private floor = new T.Plane(new T.Vector3(0, 1, 0), 0);
  private lastSunTick = -Infinity;
  constructor(
    private canvas: HTMLCanvasElement,
    private index: ReplayIndex,
    private champions: Record<SeatId, ChampionProfile>,
    private manual: (p: Vec2) => void,
    private readonly exportMode = false,
  ) {
    this.presentation = new StagePresentation(index, champions);
    this.cues = this.presentation.cues;
    this.framing = this.presentation.framing;
    this.renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      stencil: true,
      powerPreference: 'high-performance',
    });
    try {
      const pixelRatio = Math.min(window.devicePixelRatio, 2);
      if (exportMode) this.renderer.setPixelRatio(pixelRatio);
      this.renderer.outputColorSpace = T.SRGBColorSpace;
      this.renderer.toneMapping = T.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 0.82;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = T.PCFShadowMap;
      this.renderer.shadowMap.autoUpdate = false;
      this.environment = createRiftEnvironment(this.renderer);
      this.scene.environment = this.environment.texture;
      this.scene.environmentIntensity = 0.44;
      this.scene.background = this.atmosphere.backdrop;
      this.scene.fog = this.atmosphere.fog;
      this.sun.position.set(-6, 12, 6);
      this.sun.castShadow = true;
      this.sun.shadow.bias = -.00009;
      this.sun.shadow.normalBias = .006;
      this.sun.shadow.intensity = .52;
      this.sun.shadow.radius = 2;
      this.sun.shadow.camera.near = .05;
      this.sun.shadow.camera.far = 42;
      this.scene.add(this.sun, this.sun.target, this.atmosphere.hemisphere);
      this.island = new RiftIslandBuilder();
      this.scene.add(this.island.root);
      this.fx = new TacticalCommsFx();
      this.scene.add(this.fx.root);
      try {
        if (this.renderer.extensions.has('EXT_color_buffer_float')) {
          const sourceScale = exportMode && pixelRatio > 1 ? 1 : .5;
          this.bloom = new EffectBloom(this.renderer, this.scene, this.camera, this.fx, sourceScale, exportMode);
        }
      } catch { this.bloom = undefined; }
      for (const id of SEAT_IDS) {
        const c = champions[id];
        const r = createFamilyRig(index.replay.header.roster[id].family, { side: sideOf(id), championClass: c.class });
        this.hero[id] = r;
        const weapon = r.equipWeapon(c.weaponId, c.class);
        r.weaponSocket.scale.setScalar(1.18);
        r.weaponSocketL.scale.setScalar(1.18);
        weapon.shoulder?.scale.setScalar(1.18);
        r.root.scale.setScalar(0.28);
        r.root.userData.baseStageScale = 0.28;
        disableShadows(r.root);
        this.scene.add(r.root);
        const silhouette = new HeroOcclusionSilhouette(id);
        silhouette.setCompositing(!!this.bloom);
        this.silhouettes[id] = silhouette;
        this.scene.add(silhouette.root);
        this.performance[id] = new HeroPerformance(r, this.scene, index, id, c);
        r.root.traverse((part) => {
          if (part instanceof T.Mesh) silhouette.prepare(part);
        });
      }
      const waves = new Map<string, number[]>();
      let minionCount = 0, monsterCount = 0;
      for (const [i, e] of index.replay.entities.entries()) {
        if (e.kind === 'structure') {
          const site = map.structures.find((s) => s.id === e.id);
          if (!site) continue;
          const rig = createStructureRig(site.kind === 'turret' ? { ...site, platesRemaining: this.index.structure(site.id, 0).plates } : site);
          this.statues.push({ i, rig, id: e.id, occlusion: 1 });
          const p = world(site.position);
          rig.root.position.set(p.x, heightAt(site.position), p.z);
          rig.root.scale.setScalar(
            site.kind === 'nexus'
              ? 0.50
              : site.kind === 'inhibitor'
                ? 0.38
                : site.tier === 'nexus'
                  ? 0.42
                  : 0.56,
          );
          rig.root.traverse(node => {
            if (node instanceof T.Mesh) {
              node.castShadow = node.receiveShadow = true;
              this.island.toneScenery(node);
            }
          });
          if (site.kind === 'turret') this.turretCrystals.set(i, rig.crystal);
          this.scene.add(rig.root);
        } else if (e.kind === 'minion') {
          minionCount++;
          const k = e.side + e.minionKind;
          if (!waves.has(k)) waves.set(k, []);
          waves.get(k)!.push(i);
        } else if (e.kind === 'monster' || e.kind === 'ward' || e.kind === 'summon') {
          this.actorEntries.push([i, e]);
          if (e.kind === 'monster') monsterCount++;
        }
      }
      for (const ids of waves.values())
        this.waves.push(new MinionBatch(index.replay.entities[ids[0]!] as Minion, ids, this.scene));
      this.contactShadows = new ContactShadows(SEAT_IDS.length + monsterCount + minionCount);
      this.scene.add(this.contactShadows.mesh);
      this.minionBars = new MinionBars(this.scene, minionCount, this.cues);
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(canvas);
      this.resize();
      canvas.addEventListener('pointerdown', this.down);
      canvas.addEventListener('pointermove', this.move);
      canvas.addEventListener('pointerup', this.up);
      canvas.addEventListener('pointercancel', this.up);
      canvas.addEventListener('lostpointercapture', this.up);
      canvas.addEventListener('wheel', this.wheel, { passive: false });
      canvas.addEventListener('dblclick', this.resetZoom);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }
  setQuality(quality: RenderQuality) {
    if (this.quality === quality) return;
    this.quality = quality;
    this.lastSunTick = -Infinity;
    this.bloom?.quality(quality);
    this.w = 0;
    this.resize();
  }
  private updateSun(t: number, distance: number, cut: boolean) {
    // Snap the shadow footprint to texels, so a slow pan doesn't make voxel edges crawl.
    const light = this.sun, shadow = light.shadow, ortho = shadow.camera;
    const far = distance > 19;
    const resolution = this.quality === 'smooth' || far ? 512 :
      this.quality === 'auto' && !this.exportMode ? 1024 : 2048;
    if (resolution !== shadow.mapSize.x) {
      shadow.map?.dispose();
      shadow.map = null;
      shadow.mapSize.setScalar(resolution);
      cut = true;
    }
    const period = far ? 2 : this.quality === 'smooth' ? 1 : .5;
    const radius = Math.min(17, Math.ceil(distance * Math.max(this.camera.aspect, 1.4) /
      this.camera.projectionMatrix.elements[5] + 1.25));
    const step = 2 * radius / resolution, center = this.framing.focus;
    // The sun looks along (1,-2,-1). Snap on its two image axes, not the
    // world grid, so a diagonal pan moves the shadow by whole texels.
    const u = Math.round((center.x + center.z) / (Math.SQRT2 * step)) * Math.SQRT2 * step;
    const v = Math.round((center.x - center.z) / (Math.sqrt(3) * step)) * Math.sqrt(3) * step;
    const x = (u + v) / 2, z = (u - v) / 2;
    this.renderer.shadowMap.needsUpdate = this.exportMode || cut || t < this.lastSunTick ||
      t - this.lastSunTick >= period || radius !== ortho.right ||
      Math.abs(x - light.target.position.x) + Math.abs(z - light.target.position.z) > step * 8;
    if (!this.renderer.shadowMap.needsUpdate) return;
    ortho.left = ortho.bottom = -radius;
    ortho.right = ortho.top = radius;
    ortho.updateProjectionMatrix();
    light.target.position.set(x, 0, z);
    light.position.set(x - 6, 12, z + 6);
    shadow.radius = far ? 1 : 2;
    shadow.intensity = far ? .32 : .52;
    this.lastSunTick = t;
  }
  private resize() {
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    if (w === this.w && h === this.h) return;
    if (!this.exportMode) {
      const scale = this.quality === 'auto' ? Math.min(window.devicePixelRatio, 1.25)
        : this.quality === 'ultra' ? 2 : this.quality === 'high' ? 1.5 : 1;
      // Cap supersampling at UHD on large desktops.
      this.renderer.setPixelRatio(Math.min(scale, Math.max(1, Math.sqrt(3840 * 2160 / (w * h)))));
    }
    this.w = w;
    this.h = h;
    this.renderer.setSize(this.w, this.h, false);
    try { this.bloom?.resize(this.w, this.h); }
    catch { this.bloom?.dispose(); this.bloom = undefined;
      for (const hero of Object.values(this.silhouettes)) hero.setCompositing(false); }
    this.camera.aspect = this.w / this.h;
    this.camera.updateProjectionMatrix();
  }
  private ray(x: number, y: number) {
    this.aimRay.setFromCamera(new T.Vector2(x, y), this.camera);
    const p = new T.Vector3();
    if (!this.aimRay.ray.intersectPlane(this.floor, p)) return fromWorld(this.framing.focus.x, this.framing.focus.z);
    return fromWorld(p.x, p.z);
  }
  private atPointer(e: PointerEvent) {
    const r = this.canvas.getBoundingClientRect();
    return this.ray(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
  }
  private down = (e: PointerEvent) => {
    if (e.button !== 0 || this.gesture) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.gesture = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, point: this.atPointer(e) };
  };
  private move = (e: PointerEvent) => {
    const a = this.gesture;
    if (!a || a.pointerId !== e.pointerId) return;
    if ((e.buttons & 1) === 0) return this.up(e);
    if (Math.hypot(a.x - e.clientX, a.y - e.clientY) < 2) return;
    const p = this.atPointer(e),
      center = fromWorld(this.framing.focus.x, this.framing.focus.z);
    const target = { x: clamp(center.x + a.point.x - p.x, 0, 16000), y: clamp(center.y + a.point.y - p.y, 0, 16000) };
    this.pan(target);
    this.manual(target);
  };
  private up = (e: PointerEvent) => {
    if (this.gesture?.pointerId !== e.pointerId) return;
    this.gesture = undefined;
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
  };
  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    this.framing.zoom = clamp(this.framing.zoom * Math.exp(e.deltaY * 0.0014), 0.42, 3.6);
  };
  pan(p: Vec2) {
    this.framing.desired = p;
  }
  focusLane(lane: Lane, tick: number) {
    this.framing.focusLane(lane, tick);
  }
  resetZoom = () => {
    this.framing.zoom = 1;
  };
  resetPresentation() {
    this.presentation.reset();
    this.lastSunTick = -Infinity;
    this.island.setFountainOpacity('blue', 1);
    this.island.setFountainOpacity('red', 1);
    for (const statue of this.statues) {
      statue.occlusion = 1;
      statue.rig.setStealthOpacity(1);
    }
    Object.values(this.hero).forEach((rig) => {
      rig.setCombatHighlight(0);
      rig.root.scale.setScalar(0.28);
      rig.root.userData.baseStageScale = 0.28;
    });
    Object.values(this.performance).forEach(actor => actor.clear());
  }
  warmFraming(t: number, dt: number, mode: CameraMode, selected: SeatId,
    frame: (ReplayFrameState | undefined)[], clock: PresentationClock) {
    this.presentation.sample(t, dt, mode, selected, frame, this.w, this.h, clock);
  }
  draw(
    t: number,
    dt: number,
    mode: CameraMode,
    selected: SeatId,
    frame: (ReplayFrameState | undefined)[],
    clock?: PresentationClock,
  ): StageFrame {
    const element = this.atmosphere.update(t, this.index.riftChange);
    if (this.rift !== element) {
      const previous = this.environment;
      this.environment = createRiftEnvironment(this.renderer, element);
      this.scene.environment = this.environment.texture;
      this.rift = element;
      previous.dispose();
    }
    this.bloom?.prepare(this.scene);
    const { view, overlay, heroes, brushOpacity } = this.presentation.sample(t, dt, mode, selected, frame,
      this.w, this.h, clock, !!this.gesture, !clock?.offline && this.reducedMotion?.matches, (id,h,jumped) => {
        const rig=this.hero[id], perf=this.performance[id], pos=world(h.position);
        const rigVisible=h.visible && !h.egg && !h.split;
        const baseScale = (mode === 'aerial' ? 0.28 : heroStageScale(this.framing.lastCameraDist) * (1 - .11 * (h.crowd ?? 0))) * (h.mount?.scale ?? 1);
        const m = this.framing.matrix.elements;
        const depth = m[3] * pos.x + m[7] * walkingSurfaceAt(h.position) + m[11] * pos.z + m[15];
        const heightPx = this.h * this.camera.projectionMatrix.elements[5] * baseScale /
          (2 * Math.max(1, depth));
        const bias = this.quality === 'smooth' ? 1.2 : this.quality === 'ultra' || this.exportMode ? .8 : 1;
        // Hysteresis prevents breathing or a small camera shake from swapping
        // detail on successive frames. Exports and seeks sample a fixed level.
        const prev = rig.root.userData.detailLevel as 0 | 1 | 2 | undefined;
        const pad = jumped || this.exportMode || prev === undefined ? 0 : 3;
        const level = heightPx < 33 * bias + (prev === 2 ? pad : -pad) ? 2 :
          heightPx < 64 * bias + (prev === 0 ? -pad : pad) ? 1 : 0;
        if (prev !== level) {
          rig.setDetailLevel(level);
          rig.root.userData.detailLevel = level;
        }
        const prevBase = rig.root.userData.baseStageScale as number | undefined;
        const safeScale = prevBase !== undefined && prevBase !== baseScale && rig.root.scale.x === baseScale
          ? baseScale + 1e-12
          : baseScale;
        rig.root.scale.setScalar(safeScale);
        rig.root.userData.baseStageScale = baseScale;
        rig.root.visible=rigVisible;
        rig.root.position.set(pos.x, walkingSurfaceAt(h.position) + heroGroundOffset, pos.z);
        rig.root.rotation.y=h.yaw;
        rig.setStealthOpacity(h.opacity);
        let tint = 0xffffff;
        if (h.spirit) tint = 0x74caff;
        else if (h.frenzy) tint = 0xff4d5e;
        else if (rigVisible && !h.dead && h.stasis === undefined) {
          this.boonTint.setHex(0xffffff);
          for (const boon of this.index.boons) {
            if (boon.seat === id && t >= boon.start && t < boon.end)
              this.boonTint.lerp(this.boonColor.set(boon.color), boon.kind === 'soul' ? .14 : .24);
          }
          tint = this.boonTint.getHex();
        }
        if (rig.root.userData.bodyTint !== tint) {
          rig.setTint(tint);
          rig.root.userData.bodyTint = tint;
        }
        const gold = h.stasis !== undefined;
        if (!!rig.root.userData.stasisGold !== gold) {
          rig.setStasisGold(gold);
          rig.root.userData.stasisGold = gold;
        }
        if (h.layered && rigVisible) {
          const victory = !h.dead && this.framing.finaleSeconds>=0 && sideOf(id)===this.index.replay.header.winner;
          if (victory && !gold) h.layered.input.face='happy';
          return perf.draw(h.layered,jumped,rigVisible);
        }
        perf.clear();
        return 0;
      });
    const { states, rolloutSide, jumped, terminal, shattered, cutOpacity, impacts: hits, spells, turretShots } = view;
    this.updateSun(t, view.cameraDist, jumped || view.change || view.startCut);
    const near = this.presentation.near;
    this.contactShadows.begin(this.framing.matrix);
    if (this.canvas.style) this.canvas.style.opacity = String(cutOpacity);
    const combatRingWeight = T.MathUtils.smoothstep(view.viewportCombatHeat, 0.28, 0.72);
    for (const id of SEAT_IDS) {
      const r = this.hero[id], h = heroes[id];
      if (!h) {
        r.root.visible=false;
        r.setCombatHighlight(0);
        this.performance[id].clear();
        this.silhouettes[id].sync(r, false, 0);
        continue;
      }
      if (!h.visible) {
        r.setCombatHighlight(0);
        this.silhouettes[id].sync(r, false, 0);
        continue;
      }
      const { state: s, dead, collapse }=h, a=this.presentation.poses.sample(id,t,hits);
      r.setCombatHighlight(dead ? 0 : combatRingWeight);
      const gold = h.stasis !== undefined;
      const rawFlash = heroHitFlash(a.flash, a.impact);
      const liveFlash = rawFlash * T.MathUtils.lerp(0.30, 0.14, combatRingWeight);
      r.setHitFlash(shattered || gold ? 0 : Math.max(liveFlash, dead ? 0.22 * (1 - collapse) : 0));
      if (h.layered) {
        const explicitRecoil = (h.layered as { recoil?: number }).recoil;
        if (explicitRecoil === undefined && !dead && !gold && a.flash > 0 &&
          hits.some(hit => hit.seat === id && t - hit.tick < 2.4 && isBurst(hit.damage, hit.maxHp))) {
          r.body.rotation.x -= 0.24 * a.flash;
          r.root.position.x -= Math.sin(h.yaw) * 0.032 * a.flash;
          r.root.position.z -= Math.cos(h.yaw) * 0.032 * a.flash;
        }
      } else {
        const walk = !gold && s.pose === 'move' ? Math.sin(t * .22 + SEAT_IDS.indexOf(id)) * .32 : 0;
        const victory = !dead && !gold && (shattered || terminal) && sideOf(id) === this.index.replay.header.winner;
        r.setFace(victory ? 'happy' : a.windup > .1 ? 'tight' :
          this.index.window(this.index.kills,t-55,t).some(k=>k.killer===id) ? 'happy' : 'open');
        const recoil = !gold && hits.some(hit => hit.seat === id && t-hit.tick<1.6 && isBurst(hit.damage,hit.maxHp)) ? a.flash : 0;
        r.update((h.stasis ?? t)/20+(victory ? this.framing.finaleSeconds : 0),victory ? 'victory' : gold ? 'idle' : s.pose,
          { windup:gold ? 0 : a.windup, strike:gold ? 0 : a.strike, stride:walk, hit:recoil, collapse });
      }
      if (h.snowball?.held) {
        r.body.rotation.x = .29;
        r.armR.rotation.x = r.armL.rotation.x = -1.47;
        r.armR.rotation.z = -.22;
        r.armL.rotation.z = .22;
      }
      if (!dead && !h.spirit) {
        const { x, y, z } = r.root.position;
        this.contactShadows.hero(x, z, y - h.lift - heroGroundOffset, h.lift, h.opacity, r.root.scale.x);
      }
      this.silhouettes[id].sync(r, !dead, h.opacity, view.cameraDist < 19);
    }
    for (const statue of this.statues) {
      const { rig, id, i } = statue;
      const s = states[i];
      const r = rig.root.position;
      rig.root.visible = near(r.x, r.z);
      const site = sites.get(id)!;
      if (!rig.root.visible && site.kind !== 'nexus') continue;
      const v = this.index.structure(id, t);
      const destroyed = v.destroyed || !s || s.hp === 0;
      // Champions spawn inside the Nexus footprint. Reveal the marching squad through
      // occupied base scenery until it clears the structure, using the authored positions.
      let rolloutOpacity = 1;
      if (site.side === rolloutSide) {
        for (const seat of SEAT_IDS) {
          const hero = states[this.index.heroes[seat]];
          if (sideOf(seat) !== rolloutSide || !hero?.hp) continue;
          const gap = Math.hypot(hero.x - site.position.x, hero.y - site.position.y);
          rolloutOpacity = Math.min(rolloutOpacity, .06 + .94 * T.MathUtils.smoothstep(gap, 750, 1500));
        }
      }
      const targetOcclusion = structureOcclusionTarget(site, destroyed, heroes, states, this.index.heroes);
      const eased = statue.occlusion + (targetOcclusion - statue.occlusion) * (jumped || dt <= 0 ? 1 : Math.min(1, dt * 11));
      statue.occlusion = Math.abs(targetOcclusion - eased) < .006 ? targetOcclusion : eased;
      const effectiveOpacity = Math.min(rolloutOpacity, statue.occlusion);
      if (site.kind === 'nexus') this.island.setFountainOpacity(site.side, effectiveOpacity);
      if (!rig.root.visible) continue;
      rig.setDestroyed(destroyed, (t - (v.destroyedAt ?? -Infinity)) / 20);
      rig.setOcclusionOpacity(effectiveOpacity);
      rig.setPlates(v.plates);
      rig.update(t / 20);
    }
    const fxView = {
      frame,
      visible: near,
      crystals: this.turretCrystals,
      cues: this.cues,
      vitals: overlay.vitals,
      transitions: overlay.transitions,
      turretShots,
      combatHeat: view.viewportCombatHeat,
      pressureAt: view.pressureAt,
      projection: this.framing.matrix,
    };
    const monsterTargets = this.fx.update(this.index, t, states, this.champions, hits, this.index.boons,
      shattered ? { position: this.framing.nexus.fountain.center, side: this.framing.losingSide, seconds: this.framing.finaleSeconds } : undefined,
      spells, fxView);
    for (const [i, e] of this.actorEntries) {
      const s = states[i],
        p = s ? world(s) : undefined;
      let r = this.actors.get(i);
      const companion = this.index.companions.get(i);
      if (e.kind !== 'monster' && (!s || s.pose === 'dead' || (!companion && !s.hp))) {
        if (r) {
          r.dispose();
          this.actors.delete(i);
        }
        continue;
      }
      if (!s || (!companion && !s.hp) || s.pose === 'dead' || !p || !near(p.x, p.z)) {
        if (r) r.root.visible = false;
        continue;
      }
      const element =
        e.kind === 'monster' && e.monsterKind === 'elemental_dragon'
          ? dragonElementAt(this.index, t)
          : undefined;
      if (r && this.dragonElements.get(i) !== element) {
        r.dispose();
        this.actors.delete(i);
        this.dragonElements.delete(i);
        r = undefined;
      }
      const wardStyle = !companion && e.kind === 'ward' ? wardStageStyle(e.id) : undefined;
      const summonStyle = !companion && e.kind === 'summon' ? summonStageStyle(e.summonKind) : undefined;
      if (!r) {
        if (companion) {
          const options = { owner: this.hero[companion.owner], variant: companion.variant };
          r = createCompanionRig(companion.companionKind, sideOf(companion.owner), options);
          if (!(r instanceof ShadowCompanionRig)) r.root.scale.setScalar(.35);
          r.root.userData.entityId = e.id;
        } else if (e.kind === 'monster') {
          const single = e.monsterKind === 'voidgrubs' && e.id !== 'voidgrubs';
          r = createMonsterRig(e.monsterKind, { element, single });
          if (element) this.dragonElements.set(i, element);
          r.root.scale.setScalar(
            e.monsterKind.includes('dragon') || e.monsterKind === 'baron' || e.monsterKind === 'herald' ? 0.54 :
              single ? 0.28 : e.monsterKind === 'voidgrubs' ? 0.48 : 0.44,
          );
        } else if (e.kind === 'ward') {
          r = createWardRig(sideOf(e.owner), wardStyle!.wardKind);
          r.root.scale.setScalar(wardStyle!.scale);
          r.setStealthOpacity(wardStyle!.opacity);
        } else {
          r = createSummonRig(sideOf(e.owner), e.summonKind);
          if (summonStyle?.scale !== undefined) r.root.scale.setScalar(summonStyle.scale);
          if (summonStyle?.opacity !== undefined) r.setStealthOpacity(summonStyle.opacity);
        }
        if (e.kind === 'monster' && isEpicMonster(e.monsterKind)) {
          r.root.traverse(node => {
            if (node instanceof T.Mesh) node.castShadow = node.receiveShadow = true;
          });
        } else disableShadows(r.root);
        this.actors.set(i, r);
        this.scene.add(r.root);
      }
      if (wardStyle) {
        r.root.scale.setScalar(wardStyle.scale);
        r.setStealthOpacity(wardStyle.opacity);
      } else if (summonStyle) {
        if (summonStyle.scale !== undefined) r.root.scale.setScalar(summonStyle.scale);
        if (summonStyle.opacity !== undefined) r.setStealthOpacity(summonStyle.opacity);
      }
      r.root.visible = true;
      const surface = walkingSurfaceAt(s);
      const groundOffset = wardStyle ? wardStyle.groundOffset : summonStyle ? summonStyle.groundOffset : 0.03;
      r.root.position.set(p.x, surface + groundOffset, p.z);
      if (e.kind === 'monster') this.contactShadows.monster(p.x, p.z, surface, e.monsterKind, r.root.scale.x);
      const target = states[monsterTargets.get(i) ?? -1];
      r.root.rotation.y = target ? Math.atan2(target.x - s.x, s.y - target.y) : T.MathUtils.degToRad(s.headingDeg);
      const attacking = !!target || s.pose === 'attack' || s.pose === 'cast';
      if ('setRoar' in r) (r as MonsterRig).setRoar(attacking ? .9 : .12);
      if (r instanceof ShadowCompanionRig && companion && heroes[companion.owner]?.dead !== false)
        r.update(t / 20, s.pose);
      else r.update(t / 20);
    }
    this.minionBars.beginFrame(view.cameraDist, t, view.viewportCombatHeat);
    for (const batch of this.waves) batch.update(t, states, near, this.contactShadows, this.minionBars);
    this.minionBars.endFrame();
    this.contactShadows.end();
    this.island.combatMix.value = T.MathUtils.smoothstep(view.viewportCombatHeat, .4, .95);
    this.island.update(t / 20, brushOpacity, element);
    this.island.cullScenery(this.framing.matrix);
    this.island.setNexusShatter(this.framing.losingSide, shattered ? this.framing.finaleSeconds : -1);
    if (this.bloom) {
      try { this.bloom.render(dt, view.viewportCombatHeat); }
      catch {
        this.bloom.dispose();
        this.bloom = undefined;
        for (const hero of Object.values(this.silhouettes)) hero.setCompositing(false);
        this.renderer.setRenderTarget(null);
        this.renderer.autoClear = true;
        this.renderer.render(this.scene, this.camera);
      }
    } else this.renderer.render(this.scene, this.camera);
    return { ...overlay,
      frustum: [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([x, y]) => mini(this.ray(x!, y!))),
    };
  }
  dispose() {
    this.resizeObserver?.disconnect();
    this.canvas.removeEventListener('pointerdown', this.down);
    this.canvas.removeEventListener('pointermove', this.move);
    this.canvas.removeEventListener('pointerup', this.up);
    this.canvas.removeEventListener('pointercancel', this.up);
    this.canvas.removeEventListener('lostpointercapture', this.up);
    this.canvas.removeEventListener('wheel', this.wheel);
    this.canvas.removeEventListener('dblclick', this.resetZoom);
    Object.values(this.performance).forEach(actor => actor.dispose());
    Object.values(this.silhouettes).forEach((s) => s.dispose());
    Object.values(this.hero).forEach((r) => r.dispose());
    this.statues.forEach((s) => s.rig.dispose());
    this.actors.forEach((r) => r.dispose());
    this.waves.forEach((b) => b.dispose());
    this.minionBars?.dispose();
    this.contactShadows?.dispose();
    this.island?.dispose();
    this.bloom?.dispose();
    this.fx?.dispose();
    this.sun.shadow.dispose();
    this.scene.environment = null;
    this.environment?.dispose();
    this.renderer.dispose();
    // React may reuse the same canvas for a different replay or after a hot update.
    queueMicrotask(() => {
      if (!this.canvas.isConnected) this.renderer.forceContextLoss();
    });
  }
}
