import type { ChampionProfile } from '../data/champion-profile.js';
import { useEffect, useRef, useState } from 'react';
import { FAMILIES, sideOf } from '@arena/protocol';
import type { FamilyId } from '@arena/protocol';
import { createFamilyRig, type FamilyRig } from '@arena/voxkit';
import * as T from 'three';
import { disposeTree } from '../stage/island.js';
import { WeaponArt } from './art.js';

const skins = ['claude', 'gpt', 'gemini', 'grok', 'muse', 'dpsk', 'qwen', 'glm', 'kimi', 'seed'] as const;
const poses = { idle: '待机', attack: '挥击', cast: '施法', victory: '胜利' } as const;
type Pose = keyof typeof poses;
const frontAngle = -0.26;

export class TurntableScene {
  readonly scene = new T.Scene();
  readonly camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  readonly pedestal = new T.Group();
  readonly key = new T.DirectionalLight(0xffe7bf, 2.15);
  rig?: FamilyRig;
  angle = frontAngle;

  constructor() {
    this.camera.position.set(0, 1.28, 3.9);
    this.camera.lookAt(0, 0.52, 0);
    this.key.position.set(-2.3, 3.6, 2.7);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(512, 512);
    Object.assign(this.key.shadow.camera, { left: -1.45, right: 1.45, top: 1.45, bottom: -1.45, near: 1, far: 8 });
    this.key.shadow.normalBias = 0.007;
    const rim = new T.DirectionalLight(0x9de9ed, 2.1);
    rim.position.set(1.6, 2, -2.3);
    this.scene.add(this.key, rim, new T.HemisphereLight(0xe4f6ff, 0x87918c, 1.65), this.pedestal);

    const tier = (top: number, bottom: number, height: number, y: number, color: number, glow = false) => {
      const material = new T.MeshStandardMaterial({ color, roughness: 0.65, metalness: 0.2, flatShading: true,
        emissive: glow ? color : 0, emissiveIntensity: 0.65 });
      const mesh = new T.Mesh(new T.CylinderGeometry(top, bottom, height, 8), material);
      mesh.position.y = y;
      mesh.rotation.y = Math.PI / 8;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.pedestal.add(mesh);
    };
    tier(0.82, 0.73, 0.08, -0.15, 0x293b48);
    tier(0.83, 0.82, 0.016, -0.102, 0xbda16a, true);
    tier(0.85, 0.83, 0.07, -0.059, 0x42555c);
    tier(0.80, 0.85, 0.024, -0.012, 0x728581);
    const inlay = new T.Mesh(new T.RingGeometry(0.735, 0.747, 8, 1, Math.PI / 8),
      new T.MeshBasicMaterial({ color: 0xe5cd8a }));
    inlay.rotation.x = -Math.PI / 2;
    inlay.position.y = 0.001;
    this.pedestal.add(inlay);
    const floor = new T.Mesh(new T.PlaneGeometry(6, 6), new T.ShadowMaterial({ opacity: 0.22 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.191;
    floor.receiveShadow = true;
    this.pedestal.add(floor);
  }

  setHero(hero: Pick<ChampionProfile, 'class' | 'weaponId'>, family: FamilyId) {
    this.rig?.dispose();
    this.rig = createFamilyRig(family, { side: sideOf(FAMILIES[family].defaultSeat), championClass: hero.class, showBaseRing: false });
    this.rig.equipWeapon(hero.weaponId, hero.class);
    this.scene.add(this.rig.root);
  }

  resize(width: number, height: number) {
    const aspect = width / height;
    const halfHeight = Math.max(0.93, 0.98 / aspect);
    Object.assign(this.camera, { left: -halfHeight * aspect, right: halfHeight * aspect, top: halfHeight, bottom: -halfHeight });
    this.camera.updateProjectionMatrix();
  }

  update(seconds: number, pose: Pose) {
    if (!this.rig) return;
    this.rig.root.rotation.y = this.angle;
    this.rig.setFace(pose === 'victory' ? 'happy' : pose === 'attack' ? 'tight' : 'open');
    this.rig.update(seconds, pose);
  }

  dispose() {
    this.rig?.dispose();
    this.rig = undefined;
    disposeTree(this.pedestal);
    this.key.shadow.dispose();
    this.scene.clear();
  }
}

export function HeroTurntable3D({ hero }: { hero: ChampionProfile }) {
  const [family, setFamily] = useState<FamilyId>('claude');
  const [pose, setPose] = useState<Pose>('idle');
  const [live, setLive] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<TurntableScene | null>(null);
  const animation = useRef<Pose>('idle');
  const drag = useRef<{ pointer: number; x: number } | null>(null);

  useEffect(() => {
    const container = host.current;
    if (!container || typeof window.WebGL2RenderingContext === 'undefined') return;
    const canvas = document.createElement('canvas');
    const options = { alpha: true, antialias: true };
    const context = canvas.getContext('webgl2', options);
    if (!(context instanceof WebGL2RenderingContext)) return;
    const renderer = new T.WebGLRenderer({ canvas, context, ...options });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
    const preview = new TurntableScene();
    stage.current = preview;
    container.appendChild(canvas);
    const resize = () => {
      const width = Math.max(1, container.clientWidth), height = Math.max(1, container.clientHeight);
      renderer.setSize(width, height, false);
      preview.resize(width, height);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    let frame = 0, previous = 0, seconds = 0;
    const draw = (now: number) => {
      const delta = previous ? Math.min(0.08, (now - previous) / 1000) : 0;
      previous = now;
      seconds += delta;
      if (!drag.current) preview.angle += delta * 0.16;
      preview.update(seconds, animation.current);
      renderer.render(preview.scene, preview.camera);
      frame = requestAnimationFrame(draw);
    };
    const lost = () => {
      cancelAnimationFrame(frame);
      setLive(false);
    };
    const restored = () => {
      previous = 0;
      setLive(true);
      frame = requestAnimationFrame(draw);
    };
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', restored);
    frame = requestAnimationFrame(draw);
    setLive(true);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
      preview.dispose();
      stage.current = null;
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, []);

  useEffect(() => { stage.current?.setHero(hero, family); }, [hero, family]);
  useEffect(() => { animation.current = pose; }, [pose]);

  return <div className="cx-turntable">
    <div className="cx-turntable-stage" data-live={live}>
      <div className="cx-turntable-canvas" ref={host} role="img" aria-label={hero.name + ' · ' + FAMILIES[family].displayName + ' 三维模型'}
        hidden={!live}
        onPointerDown={e => {
          if (e.button !== 0 || !e.isPrimary) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { pointer: e.pointerId, x: e.clientX };
        }}
        onPointerMove={e => {
          const from = drag.current;
          if (!from || from.pointer !== e.pointerId || !stage.current) return;
          stage.current.angle += (e.clientX - from.x) * 0.013;
          from.x = e.clientX;
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onDoubleClick={() => { if (stage.current) stage.current.angle = frontAngle; }} />
      {live ? <small className="cx-turntable-hint">拖动旋转 · 双击复位</small> :
        <div className="cx-weapon"><WeaponArt id={hero.weaponId} /></div>}
    </div>
    {live && <div className="cx-turntable-controls">
      <fieldset><legend>AI 家族皮肤</legend><div>{skins.map(id =>
        <button type="button" key={id} aria-pressed={family === id} onClick={() => setFamily(id)}>{FAMILIES[id].displayName}</button>)}</div></fieldset>
      <fieldset><legend>动作预览</legend><div>{(Object.keys(poses) as Pose[]).map(id =>
        <button type="button" key={id} aria-pressed={pose === id} onClick={() => setPose(id)}>{poses[id]}</button>)}</div></fieldset>
    </div>}
  </div>;
}
