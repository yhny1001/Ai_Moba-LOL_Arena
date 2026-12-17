import { Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, MathUtils, Matrix4, PlaneGeometry, ShaderMaterial } from 'three';
import type { Scene, Vector3 } from 'three';
import type { Side } from '@arena/protocol';
import type { Entity } from '../data/demo-replay.js';
import type { CombatCues } from './combatCues.js';

type MinionKind = Extract<Entity, { kind: 'minion' }>['minionKind'];
const headHeight: Record<MinionKind, number> = { melee: .104, ranged: .132, siege: .096, super: .154 };

// A single quad draws the border, empty track and left-aligned fill in one pass.
const vertexShader = `
  attribute vec4 barState;
  varying vec4 state;
  varying vec2 barUv;
  void main() {
    vec4 center = modelViewMatrix * instanceMatrix[3];
    vec2 size = mix(vec2(.116, .017), vec2(.147, .021), barState.w);
    // Keep a wounded minion readable at the far end of a lane shot.
    size *= max(1.0, -center.z / 7.5);
    center.xy += vec2(position.x * size.x, (position.y + .8) * size.y);
    gl_Position = projectionMatrix * center;
    state = barState;
    barUv = uv;
  }
`;
const fragmentShader = `
  uniform vec3 blue;
  uniform vec3 red;
  uniform vec3 track;
  uniform vec3 rim;
  varying vec4 state;
  varying vec2 barUv;
  void main() {
    vec2 pixel = fwidth(barUv);
    vec2 inset = min(vec2(.07, .24), pixel * .8);
    vec2 edge = min(barUv, 1.0 - barUv);
    vec2 inside = smoothstep(inset - pixel * .35, inset + pixel * .35, edge);
    float end = inset.x + max(pixel.x, state.x * (1.0 - 2.0 * inset.x));
    float fill = 1.0 - smoothstep(end - pixel.x * .4, end + pixel.x * .4, barUv.x);
    vec3 color = mix(track, mix(blue, red, state.y), fill);
    gl_FragColor = vec4(mix(rim, color, inside.x * inside.y), state.z);
    #include <colorspace_fragment>
  }
`;

export class MinionBars {
  private readonly mesh: InstancedMesh<PlaneGeometry, ShaderMaterial>;
  private readonly state: InstancedBufferAttribute;
  private readonly translation = new Matrix4();
  private cameraDist = Infinity;
  private tick = 0;
  private combatHeat = 0;

  constructor(scene: Scene, capacity: number, private readonly cues: CombatCues) {
    const geometry = new PlaneGeometry(1, 1);
    this.state = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    geometry.setAttribute('barState', this.state);
    const material = new ShaderMaterial({
      vertexShader, fragmentShader, transparent: true, depthWrite: false, depthTest: false, toneMapped: false,
      uniforms: { blue: { value: new Color(0x76c6fb) }, red: { value: new Color(0xf38a88) },
        track: { value: new Color(0x3b444d) }, rim: { value: new Color(0x141a20) } },
    });
    this.mesh = new InstancedMesh(geometry, material, capacity);
    this.mesh.name = 'minion-health-bars';
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 16;
    this.mesh.count = 0;
    scene.add(this.mesh);
  }

  beginFrame(cameraDist: number, tick: number, combatHeat = 0) {
    this.cameraDist = cameraDist;
    this.tick = tick;
    this.combatHeat = Number.isFinite(combatHeat) ? Math.min(1, Math.max(0, combatHeat)) : 0;
    this.mesh.count = 0;
  }

  add(entity: number, side: Side, kind: MinionKind, hp: number, position: Vector3) {
    if (this.cameraDist > 14 || hp <= 0) return;
    const maxHp = this.cues.spawnMaxHp(entity, this.tick, hp);
    const wounded = hp < maxHp;
    if (!wounded && (this.cameraDist > 8.8 || this.combatHeat > 0.36)) return;
    const hpRatio = hp / maxHp;
    const elite = kind === 'siege' || kind === 'super';
    let alpha = wounded ? .98 : .55;
    if (this.combatHeat > 0.36) {
      if (elite) {
        alpha *= 1 - 0.35 * MathUtils.smoothstep(this.combatHeat, 0.4, 0.85);
      } else if (hpRatio >= 0.35) {
        if (this.combatHeat >= 0.56) return;
        alpha *= 1 - MathUtils.smoothstep(this.combatHeat, 0.36, 0.56);
        if (alpha <= 0.01) return;
      } else {
        const lowHpAlpha = MathUtils.lerp(0.45, 0.28, MathUtils.smoothstep(this.combatHeat, 0.56, 0.92));
        alpha = MathUtils.lerp(alpha, lowHpAlpha, MathUtils.smoothstep(this.combatHeat, 0.36, 0.56));
      }
    }
    const i = this.mesh.count++;
    this.mesh.setMatrixAt(i, this.translation.makeTranslation(position.x, position.y + headHeight[kind], position.z));
    this.state.setXYZW(i, hpRatio, side === 'red' ? 1 : 0, alpha, elite ? 1 : 0);
  }

  endFrame() {
    const count = this.mesh.count;
    this.mesh.visible = count > 0;
    if (!count) return;
    this.state.clearUpdateRanges();
    this.state.addUpdateRange(0, count * 4);
    this.state.needsUpdate = true;
    this.mesh.instanceMatrix.clearUpdateRanges();
    this.mesh.instanceMatrix.addUpdateRange(0, count * 16);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
