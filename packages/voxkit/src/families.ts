import { FAMILIES, sideOf } from '@arena/protocol';
import type { ChampionClass, FamilyId, ReplayPose, Side } from '@arena/protocol';
import { Color, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import type { Euler, Group, Material, Object3D } from 'three';
import { LayeredAnimator } from './animations.js';
import type { LayeredAnimFrame, LayeredAnimInput } from './animations.js';
import { glow, HERO_VOXEL_SIZE } from './builder.js';
import type { VoxelMeshBuilder } from './builder.js';
import { attachClassGear } from './classGear.js';
import { backHair, blush, COSTUMES, dress, ink, ivory, scalp, skin } from './costumes.js';
import type { Costume } from './costumes.js';
import { headwear, sideHair } from './headdresses.js';
import { HeroGear } from './heroGear.js';
import type { HeroGearKind } from './heroGear.js';
import { addJewellery } from './jewellery.js';
import { hoop, Sculpture, SIDE_COLOR } from './sculpt.js';
import { createWeaponModel } from './weapons.js';
import type { WeaponAttachment } from './weapons.js';

export const FACE_STATES = ['open', 'tight', 'happy', 'fierce', 'dizzy'] as const;
export type FaceState = typeof FACE_STATES[number];
const jointNames = ['body', 'head', 'hairBack', 'tailL', 'tailR', 'armL', 'armR', 'legL', 'legR', 'weaponSocket', 'weaponSocketL'] as const;
type JointName = typeof jointNames[number];
type RestTransform = { readonly position: Vector3; readonly rotation: Euler };
export interface FamilyOptions { side?: Side; showBaseRing?: boolean; championClass?: ChampionClass }
export type FamilyPose = ReplayPose | 'victory';
export interface PoseCues { windup?: number; strike?: number; stride?: number; hit?: number; collapse?: number }

function expression(b: VoxelMeshBuilder, state: FaceState, p: Costume) {
  for (const s of [-1, 1]) {
    const iris = p.eyes[s === -1 ? 0 : 1];
    const pupil = new Color(iris).multiplyScalar(0.30).getHex();
    const rim = new Color(iris).lerp(new Color(ivory),0.26).getHex();
    const marks: Record<string, number> = { l: ink, p: pupil, i: iris, b: rim, w: ivory, h: 0xfffbf5 };
    const rows = {
      open: ['..llll.', 'lllllll', '.wphpiw', '.wpppiw', '.wiiibw', '..wbbbw', '...bb..'],
      tight: ['ll.....', '.llll..', '..lllll', '..wphiw', '...bbi.'],
      happy: ['...lll.', '..ll.ll', '.ll...l', 'll.....'],
      fierce: ['ll.....', '.lll...', '.whlll.', '.wiplll', '..biipw', '...bb..'],
      dizzy: ['..llll.', '.lwwwwl', 'lwlliwl', 'lwlhiwl', 'lwliiil', '.lwwwl.', '..lll..'],
    }[state];
    for (const [j,row] of rows.entries()) for (const [k,ch] of [...row].entries()) {
      const color = marks[ch]; if (color === undefined) continue;
      const x=s*(12-k), y=14-j;
      b.set(x,y,14,color);
      if(ch==='h' || (ch==='l' && j===1)) b.set(x,y,15,color);
    }
    b.stroke([[s*9,6,14],[s*12,7,14]],blush);
  }
  b.set(0,7,15,0xf5c4ac);
  if (state==='tight') b.box(-2,4,14,1,4,14,0xba7d75).set(0,4,15,ivory);
  else if (state==='happy') b.stroke([[-2,5,14],[-1,4,14],[1,4,14],[2,5,14]],0xac686b);
  else if (state==='fierce') b.stroke([[-3,4,14],[1,4,14],[3,5,14]],ink)
    .box(-2,4,15,1,4,15,ivory).set(2,5,15,ivory);
  else if (state==='dizzy') b.stroke([[-3,4,14],[-2,5,14],[0,3,14],[2,5,14],[3,4,14]],0x9b6679);
  else b.stroke([[-1,4,14],[0,3,14],[1,4,14]],0xb97672);
}

export class FamilyRig extends Sculpture {
  readonly body: Group; readonly head: Group; readonly hairBack: Group;
  readonly tailL: Group; readonly tailR: Group; readonly armL: Group; readonly armR: Group;
  readonly legL: Group; readonly legR: Group; readonly weaponSocket: Group; readonly weaponSocketL: Group;
  readonly baseRing: Group;
  readonly championClass?: ChampionClass;
  readonly faces: Readonly<Record<FaceState, Group>>;
  readonly restTransforms: Readonly<Record<JointName, RestTransform>>;
  private readonly animateGear?: (t: number, castPulse: number) => void;
  private weapon?: WeaponAttachment;
  private opacity = 1;
  private intensity = 0;
  private hitTime?: number;
  private replayTime = 0;
  private fallen = false;
  private layered?: LayeredAnimator;
  private readonly heroGear = new Map<HeroGearKind, HeroGear>();
  private readonly gearBaseScale = new Vector3(1,1,1);
  private readonly gearAppliedScale = new Vector3(1,1,1);
  private gearScale = 1;
  private rage = 0;
  private tint = 0xffffff;
  private stasisGold = false;
  private stasisMaterial?: MeshStandardMaterial;
  private readonly stasisSaved = new Map<Mesh, Material | Material[]>();

  constructor(readonly familyId: FamilyId, options: FamilyOptions = {}) {
    super(familyId, HERO_VOXEL_SIZE, 'family/' + familyId);
    this.championClass = options.championClass;
    const p = COSTUMES[familyId], detail = this.unit / 2;
    const side = options.side ?? sideOf(FAMILIES[familyId].defaultSeat);
    this.body = this.joint(this.root, 'body', 0, 3, 0);
    this.head = this.joint(this.body, 'head', 0, 3.05, 0.1);
    this.head.rotation.x = -0.13;
    this.hairBack = this.joint(this.body, 'hairBack', 0, 7.55, -2.1);
    this.tailL = this.joint(this.body, 'tailL', 3.25, 7.45, -0.55);
    this.tailR = this.joint(this.body, 'tailR', -3.25, 7.45, -0.55);
    this.armL = this.joint(this.body, 'armL', 2.12, 2.45, 0);
    this.armR = this.joint(this.body, 'armR', -2.12, 2.45, 0);
    this.legL = this.joint(this.body, 'legL', 1.15, -0.75, 0);
    this.legR = this.joint(this.body, 'legR', -1.15, -0.75, 0);
    this.weaponSocket = this.joint(this.armR, 'weaponSocket', -0.48, -1.7, 1.12);
    this.weaponSocketL = this.joint(this.armL, 'weaponSocketL', 0.48, -1.7, 1.12);
    this.armR.rotation.z = -0.35; this.armL.rotation.z = 0.35;
    this.armR.rotation.x = -0.72; this.armL.rotation.x = -0.64;

    this.part(this.body, 'bodice-and-hem', b => dress(b, familyId, p), detail, this.materials, true);
    this.part(this.head, 'cheeks', b => {
      b.ellipsoid(0, 3.1, -0.1, 3.99, 3.45, 3.32, skin)
        .box(-3, 2, 2, 3, 4, 3, skin).box(-2, 1, 2, 2, 1, 3, skin)
        .box(-1, 0, 1, 1, 0, 2, skin);
    });
    this.part(this.head, 'crown-fringe-and-ornaments', b => {
      scalp(b, familyId, p); headwear(b, familyId, p);
    }, detail, this.materials, true);
    addJewellery(this,this.head,familyId);
    this.part(this.hairBack, 'layered-back-locks', b => backHair(b, familyId, p), detail, this.materials, true);
    this.faces = {
      open: this.joint(this.head, 'open'), tight: this.joint(this.head, 'tight'), happy: this.joint(this.head, 'happy'),
      fierce: this.joint(this.head, 'fierce'), dizzy: this.joint(this.head, 'dizzy'),
    };
    for (const state of FACE_STATES) this.part(this.faces[state], 'expression-' + state, b => expression(b, state, p), detail / 2);
    this.setFace('open');

    for (const s of [-1, 1]) {
      const suffix = s === 1 ? 'L' : 'R';
      this.part(s === 1 ? this.tailL : this.tailR, 'side-lock-' + suffix, b => sideHair(b, familyId, s, p), detail, this.materials, true);
      this.part(s === 1 ? this.armL : this.armR, 'sleeve-' + suffix, b => {
        const bare = ['gemini', 'gpt', 'seed'].includes(familyId);
        b.ellipsoid(0, -1, 0, 1.9, 2.1, 1.9, bare ? skin : p.coat)
          .box(-1, -3, -1, 1, -2, 1, familyId === 'muse' ? p.coat : bare ? p.skirt : p.coat)
          .box(-1, -3, 0, 1, -3, 1, p.piping).ellipsoid(s * 0.6, -4, 1, 1.28, 1.45, 1.35, skin);
        if (familyId === 'glm' || familyId === 'dpsk' || familyId === 'kimi')
          b.stroke([[s, 1, 0], [s * 2, 0, 1], [s * 2, -1, 1]], ivory, 1);
      }, detail);
      this.part(s === 1 ? this.legL : this.legR, 'boot-' + suffix, b => {
        b.box(-1, -3, -1, 1, 1, 1, 0xf4dfd7).box(-1, -4, -1, 1, -3, 2, p.skirt)
          .box(-1, -4, 0, 1, -4, 2, familyId === 'muse' ? ivory : p.skirt).set(0, -3, 2, p.piping);
      }, detail);
    }
    this.baseRing = this.joint(this.root, 'baseRing', 0, 0.1, 0);
    // Include side in the part key so red and blue instances can share all other family geometry.
    const ring = this.part(this.baseRing, 'team-ring-' + side, b => {
      const teamGlow = glow(SIDE_COLOR[side]);
      const tipHighlight = glow(0xffffff, SIDE_COLOR[side]);
      hoop(b, [0, 0, 0], 8.5, 8.5, 'xz', teamGlow);
      b.box(-2, 0, 9, 2, 0, 9, teamGlow)
        .box(-1, 0, 10, 1, 0, 10, teamGlow)
        .set(0, 0, 10, tipHighlight)
        .set(0, 0, 11, tipHighlight);
    }, detail);
    ring.scale.y = 0.2;
    ring.castShadow = false;
    this.baseRing.visible = options.showBaseRing ?? true;
    if (options.championClass) {
      this.animateGear = attachClassGear(this, options.championClass, p, side);
      this.animateGear(0, 0);
    }
    this.restTransforms = Object.fromEntries(jointNames.map(name => [name, {
      position: this[name].position.clone(), rotation: this[name].rotation.clone(),
    }])) as Record<JointName, RestTransform>;
  }

  setFace(state: FaceState) { for (const key of FACE_STATES) this.faces[key].visible = key === state; }
  setBaseRingVisible(visible: boolean) { this.baseRing.visible = visible; }
  setCombatHighlight(weight: number) {
    const w = Number.isFinite(weight) ? Math.min(1, Math.max(0, weight)) : 0;
    this.baseRing.scale.set(1 + 0.18 * w, 1 + 0.35 * w, 1 + 0.18 * w);
  }
  get equippedWeapon() { return this.weapon; }
  get isDeadPose() { return this.fallen; }
  get isStasisGold() { return this.stasisGold; }

  private applyStasisToSubtree(node: Object3D) {
    if (node === this.baseRing) return;
    if (node instanceof Mesh && this.stasisMaterial && !this.stasisSaved.has(node)) {
      this.stasisSaved.set(node, node.material);
      node.material = this.stasisMaterial;
    }
    for (const child of node.children) this.applyStasisToSubtree(child);
  }

  private restoreStasisSubtree(node: Object3D) {
    if (node instanceof Mesh) {
      const saved = this.stasisSaved.get(node);
      if (saved !== undefined) {
        node.material = saved;
        this.stasisSaved.delete(node);
      }
    }
    for (const child of node.children) this.restoreStasisSubtree(child);
  }

  setStasisGold(active: boolean) {
    if (active === this.stasisGold) {
      if (active) this.applyStasisToSubtree(this.root);
      return;
    }
    this.stasisGold = active;
    if (active) {
      this.stasisMaterial ??= new MeshStandardMaterial({
        name: 'zhonya-stasis-gold',
        color: 0xf7cb52,
        metalness: 0.88,
        roughness: 0.19,
        emissive: new Color(0x8e5f0d),
        emissiveIntensity: 0.48,
        envMapIntensity: 1.5,
        vertexColors: false,
      });
      this.applyStasisToSubtree(this.root);
    } else {
      for (const [mesh, original] of this.stasisSaved) mesh.material = original;
      this.stasisSaved.clear();
    }
  }

  attachHeroGear(kind: HeroGearKind) {
    let item = this.heroGear.get(kind);
    if (!item) {
      item = new HeroGear(this, kind, () => {
        this.heroGear.delete(kind);
        this.applyGearEffects(this.replayTime);
      });
      item.setOwnerOpacity(this.opacity);
      item.update(this.replayTime);
      this.heroGear.set(kind, item);
      if (this.stasisGold) this.applyStasisToSubtree(this.root);
    }
    return item;
  }

  private applyGearEffects(t: number) {
    const scale = 1 + Math.max(.22 * (this.heroGear.get('aatrox_wings')?.weight ?? 0),
      .25 * (this.heroGear.get('titan_aura')?.weight ?? 0));
    if (scale !== 1 || this.gearScale !== 1) {
      if (this.gearScale === 1 || !this.root.scale.equals(this.gearAppliedScale)) this.gearBaseScale.copy(this.root.scale);
      this.root.scale.copy(this.gearBaseScale).multiplyScalar(scale);
      this.gearAppliedScale.copy(this.root.scale);
    }
    this.gearScale = scale;
    this.rage = (this.heroGear.get('blood_rage')?.weight ?? 0) * (.62 + .23 * Math.cos(t * 9));
    this.materials.setRageGlow(this.rage);
    this.weapon?.materials.setRageGlow(this.rage);
  }

  /** Re-equipping releases this actor's previous attachment, including any shoulder mount. */
  equipWeapon(weaponId: string, championClass?: ChampionClass) {
    const weapon = createWeaponModel(weaponId, championClass);
    if (this.weapon) {
      this.restoreStasisSubtree(this.weaponSocket);
      this.restoreStasisSubtree(this.weaponSocketL);
      this.weapon.dispose();
    }
    this.weapon = weapon;
    weapon.attach(this.weaponSocket,this.weaponSocketL,this.armR);
    weapon.materials.setTint(this.tint);
    weapon.materials.setRageGlow(this.rage);
    weapon.setStealthOpacity(this.opacity);
    if (this.hitTime === undefined) weapon.setHitFlash(this.intensity);
    else { weapon.triggerHitFlash(this.hitTime); weapon.update(this.replayTime); }
    if (this.stasisGold) this.applyStasisToSubtree(this.root);
    return weapon;
  }

  override setStealthOpacity(value: number) {
    this.opacity = value; super.setStealthOpacity(value); this.weapon?.setStealthOpacity(value);
    for (const item of this.heroGear.values()) item.setOwnerOpacity(value);
  }
  setTint(color: number) {
    this.tint = color;
    this.materials.setTint(color);
    this.weapon?.materials.setTint(color);
  }
  override setHitFlash(value: number) {
    this.intensity = value; this.hitTime = undefined; super.setHitFlash(value); this.weapon?.setHitFlash(value);
  }
  override triggerHitFlash(timeSec: number) {
    this.hitTime = this.replayTime = timeSec; super.triggerHitFlash(timeSec); this.weapon?.triggerHitFlash(timeSec);
  }
  private updateDetails(timeSec: number, castPulse: number) {
    this.replayTime = timeSec;
    super.update(timeSec);
    this.weapon?.update(timeSec);
    this.animateGear?.(timeSec, castPulse);
    for (const item of this.heroGear.values()) item.update(timeSec);
    if (this.heroGear.size) this.applyGearEffects(timeSec);
  }

  private sampleLayered(input: LayeredAnimInput, seek: boolean) {
    this.fallen = false;
    this.layered ??= new LayeredAnimator(this);
    this.updateDetails(input.timeSec, input.binding ? Math.sin(Math.PI * Math.min(1, Math.max(0, input.progress ?? 0))) : 0);
    const frame = this.layered.sample(input, seek);
    if (!input.face && !this.faces.dizzy.visible && (this.rage > 0 || this.gearScale > 1)) this.setFace('fierce');
    return frame;
  }

  updateLayered(input: LayeredAnimInput): LayeredAnimFrame { return this.sampleLayered(input, false); }

  /** Rebuild one absolute sample, including the hair filters, without interpolating across a seek. */
  snapPose(input = this.layered?.lastInput): LayeredAnimFrame {
    if (input) {
      for (const name of jointNames) this[name].position.copy(this.restTransforms[name].position);
      return this.sampleLayered(input, true);
    }
    this.resetPose();
    return { liftY: 0, trailAlpha: 0, discontinuity: true };
  }

  /** Preserve a shadow's map position while copying the owner's exact rendered pose and heading. */
  copyPoseFrom(source: FamilyRig) {
    if (source.layered?.hips.parent) {
      this.layered ??= new LayeredAnimator(this);
      this.layered.copyDynamics(source.layered);
    } else this.leaveLayered();
    for (const name of jointNames) {
      const joint = this[name], original = source[name];
      joint.position.copy(original.position);
      joint.quaternion.copy(original.quaternion);
      joint.scale.copy(original.scale);
    }
    this.root.quaternion.copy(source.root.quaternion);
    this.root.scale.copy(source.root.scale);
    for (const key of FACE_STATES) this.faces[key].visible = source.faces[key].visible;
  }

  private leaveLayered() {
    if (!this.layered?.hips.parent) return;
    this.layered.leave();
    this.layered.clearDynamics();
    this.restoreJoints();
  }

  /** Without a pose the caller retains control of every skeletal joint. */
  override update(timeSec: number, pose?: FamilyPose, cues?: PoseCues) {
    const casting = pose === 'cast' || pose === 'channel';
    const pulse = casting ? (0.5 + 0.5 * Math.cos(timeSec * 10)) ** 2 : 0;
    this.updateDetails(timeSec, casting ? 0.25 + 0.75 * pulse : 0);
    if (!pose) return;
    this.fallen = pose === 'dead' || (cues?.collapse ?? 0) > 0;
    this.leaveLayered();

    const rest = this.restTransforms;
    const stride = pose === 'move' ? cues?.stride ?? 0.32 * Math.sin(timeSec * 4.4) : 0;
    const windup = cues?.windup ?? 0, strike = cues?.strike ?? 0;
    // Windup reaches one just as strike starts at one. Carry the drawn-back arm
    // through that boundary, then sweep across the body and recover to rest.
    const drawBack = casting ? windup : Math.max(windup, strike);
    const followThrough = Math.sin(Math.PI * strike);
    const freeSwing = pose === 'attack' ? 1 - drawBack : 0;
    const cut = (casting ? 0 : followThrough - drawBack) + freeSwing * Math.sin(timeSec * 9);
    const wrist = (casting ? 0 : followThrough - drawBack) + freeSwing * Math.sin(timeSec * 9 - 0.48);
    const recoil = casting ? 0.45 + 0.52 * pulse + 0.28 * strike : 0;
    const leap = pose === 'victory' ? Math.abs(Math.sin(timeSec * 5.4)) : 0;
    const cheer = pose === 'victory' ? 1.6 + leap * 0.55 : 0;
    const hit = cues?.hit ?? 0, collapse = cues?.collapse ?? 0;
    const stunned = pose === 'stunned' ? 1 : 0, sway = stunned * Math.sin(timeSec * 8.5);
    this.body.scale.set(1 + .09 * hit - .28 * collapse, 1 - .12 * hit - .33 * collapse, 1 + .07 * hit - .28 * collapse);
    this.body.position.y = rest.body.position.y + Math.abs(stride) * .062 + leap * .14 - .045 * hit - .065 * stunned - .14 * collapse;
    this.body.position.z = rest.body.position.z - .065 * hit - .14 * collapse;
    this.body.rotation.z = rest.body.rotation.z + .095 * sway + .18 * collapse;
    this.head.rotation.x = rest.head.rotation.x + .27 * stunned + .12 * hit;
    this.head.rotation.z = rest.head.rotation.z + .12 * sway;
    this.body.rotation.x = rest.body.rotation.x + 0.14 * followThrough - 0.08 * drawBack - 0.2 * recoil - .19 * hit + .19 * stunned - 1.35 * collapse;
    this.body.rotation.y = rest.body.rotation.y + 0.26 * drawBack - 0.34 * followThrough + 0.21 * cut;
    this.armR.rotation.x = rest.armR.rotation.x + stride - 1.08 * drawBack + (casting ? 0 : 1.32 * followThrough) - recoil - 0.34 * cut;
    this.armR.rotation.y = rest.armR.rotation.y + 0.72 * cut;
    this.armR.rotation.z = rest.armR.rotation.z - 0.25 * cut - cheer;
    this.armL.rotation.x = rest.armL.rotation.x - stride + 0.26 * drawBack - 0.56 * recoil;
    this.armL.rotation.z = rest.armL.rotation.z + cheer + .12 * sway;
    this.weaponSocket.rotation.z = rest.weaponSocket.rotation.z + 0.38 * wrist;
    this.legL.rotation.x = rest.legL.rotation.x + stride + 0.25 * leap;
    this.legR.rotation.x = rest.legR.rotation.x - stride - 0.25 * leap;
    this.tailL.rotation.z = rest.tailL.rotation.z + stride * 0.14 + 0.18 * windup;
    this.tailR.rotation.z = rest.tailR.rotation.z - stride * 0.14 - 0.18 * windup;
    this.hairBack.rotation.x = rest.hairBack.rotation.x + 0.06 * Math.sin(timeSec * 2.2) + 0.16 * windup;
  }

  private restoreJoints() {
    for (const name of jointNames) {
      this[name].position.copy(this.restTransforms[name].position);
      this[name].rotation.copy(this.restTransforms[name].rotation);
    }
    this.body.scale.setScalar(1);
  }

  /** Restore local joints while retaining the root's position on the map. */
  resetPose() {
    this.fallen = false;
    this.layered?.leave();
    this.layered?.clearDynamics();
    this.restoreJoints();
    this.animateGear?.(0, 0);
    this.setFace('open');
  }
  override dispose() {
    this.setStasisGold(false);
    this.stasisMaterial?.dispose();
    this.stasisMaterial = undefined;
    for (const item of this.heroGear.values()) item.dispose();
    this.weapon?.dispose();
    super.dispose();
  }
}

export const createFamilyRig = (id: FamilyId, options?: FamilyOptions) => new FamilyRig(id, options);
