import { Euler, Group, Quaternion, Vector3 } from 'three';
import { ACTIONS } from './action-poses.js';
import type { Axes, KeyPose } from './action-poses.js';
import type { FaceState, FamilyRig } from './families.js';

export const LOWER_BODY_GAITS = ['idle_breath', 'run_normal', 'sprint_lean', 'stealth_creep', 'dash_roll', 'airborne_float'] as const;
export const WEAPON_STANCES = ['heavy_twohand', 'katana_side', 'long_rifle', 'dual_agile', 'staff_orb', 'tower_shield', 'martial_brawler', 'heavy_cannon'] as const;
export const ANIM_STYLES = [
  'aa_slash_combo', 'aa_shoot_recoil', 'slash_heavy', 'combo_slash_1', 'combo_slash_2', 'combo_slash_3_flip', 'spin_360', 'cross_x_slash',
  'roundhouse_kick', 'flying_kick', 'punch_flurry', 'headbutt_ram', 'suplex_slam', 'unstoppable_ram',
  'leap_slam', 'dash_lean', 'tumble_roll', 'backflip_shot', 'high_arc_pounce', 'sky_ascend_drop', 'stealth_crouch',
  'dual_barrage', 'shoulder_cannon', 'hook_throw_pull', 'card_flick', 'boomerang_throw', 'axe_spin_catch',
  'beam_brace', 'rapid_cast', 'sweep_wide', 'shield_brace', 'place_ground', 'support_bless', 'summon_raise',
  'channel_aoe_burst', 'ground_burrow', 'airborne_tumble', 'recall_and_taunt',
  'grapple_swing', 'powerball_roll', 'phalanx_thrust', 'sky_requiem_chant',
] as const;
export const COMPANION_KINDS = ['turret', 'trap', 'orb', 'shadow', 'pet', 'lantern', 'pillar'] as const;
export type LowerBodyGait = typeof LOWER_BODY_GAITS[number];
export type WeaponStance = typeof WEAPON_STANCES[number];
export type AnimStyle = typeof ANIM_STYLES[number];
export type CompanionKind = typeof COMPANION_KINDS[number];
export interface AnimBinding {
  style: AnimStyle;
  upperBodyOnly?: boolean;
  speedScale?: number;
  ampScale?: number;
  hand?: 'R' | 'L' | 'BOTH';
  airArc?: number;
  trailPreset?: string;
}

export interface LayeredAnimInput {
  /** Absolute replay seconds and elapsed playback seconds since the previous sample. */
  timeSec: number;
  dtSec: number;
  gait?: LowerBodyGait;
  stance?: WeaponStance;
  binding?: AnimBinding;
  /** Elapsed action time / nominal duration at 1x. The binding applies speedScale once. */
  progress?: number;
  /** Torso heading relative to the root's locomotion heading, in radians. */
  upperAimYawOffset?: number;
  face?: FaceState;
}
export interface LayeredAnimFrame {
  /** World-height offset to add to the caller's ground position for this frame. */
  liftY: number;
  trailAlpha: number;
  trailPreset?: string;
  /** Drop spatial samples from the previous timeline position. */
  discontinuity?: true;
}

interface Grip {
  torso: Axes;
  right: Axes;
  left: Axes;
  wrist: Axes;
  offWrist: Axes;
  swing: number;
  breath: number;
}
const grips: Record<WeaponStance, Grip> = {
  heavy_twohand:   { torso: [.09,.22,-.06], right: [-.44,.14,-.16], left: [-.65,-.55,-.19], wrist: [.25,-.10,1.04], offWrist: [.45,-.20,-.52], swing: .19, breath: .036 },
  katana_side:     { torso: [.03,-.30,.03], right: [.39,-.26,-.17], left: [-.24,-.35,-.12], wrist: [.09,.58,2.13], offWrist: [.12,.08,-.22], swing: .43, breath: .025 },
  long_rifle:      { torso: [.08,.12,-.07], right: [-.15,-.12,-.29], left: [-.58,-.64,-.37], wrist: [1.52,-.12,0], offWrist: [.85,.15,-.18], swing: .075, breath: .012 },
  dual_agile:      { torso: [.16,-.09,0], right: [-.14,-.31,-.31], left: [-.19,.38,.28], wrist: [1.15,-.20,.54], offWrist: [1.15,.20,-.54], swing: .62, breath: .03 },
  staff_orb:       { torso: [-.06,.18,.08], right: [-.36,-.28,-.17], left: [-.07,.36,.38], wrist: [.08,.20,.52], offWrist: [-.27,.26,-.46], swing: .30, breath: .045 },
  tower_shield:    { torso: [.15,.32,.04], right: [.34,-.16,-.38], left: [-.73,-.38,-.28], wrist: [.18,-.10,.28], offWrist: [.16,.18,-.12], swing: .13, breath: .021 },
  martial_brawler: { torso: [.12,-.36,-.04], right: [-.55,.40,.17], left: [-.78,-.21,-.16], wrist: [1.17,-.12,.38], offWrist: [1.22,.12,-.25], swing: .38, breath: .039 },
  heavy_cannon:    { torso: [-.14,.13,-.10], right: [-.82,.04,-.12], left: [-.61,-.52,-.22], wrist: [1.60,-.13,.04], offWrist: [.88,.24,-.23], swing: .095, breath: .028 },
};

interface Step { cadence: number; stride: number; bob: number; height: number; lean: number; tuck: number }
const steps: Record<LowerBodyGait, Step> = {
  idle_breath:    { cadence: 2.6, stride: 0,   bob: .009, height: 0,      lean: 0,    tuck: 0 },
  run_normal:     { cadence: 8.4, stride: .62, bob: .035, height: 0,      lean: .12,  tuck: 0 },
  sprint_lean:    { cadence: 12,  stride: .94, bob: .046, height: -.012,  lean: .31,  tuck: .06 },
  stealth_creep:  { cadence: 5.1, stride: .32, bob: .012, height: -.066,  lean: .34,  tuck: -.24 },
  dash_roll:      { cadence: 8.7, stride: .21, bob: .014, height: -.037,  lean: .48,  tuck: -.66 },
  airborne_float: { cadence: 3.1, stride: .24, bob: .021, height: .013,   lean: -.19, tuck: -.43 },
};
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const wrapAngle = (rad: number) => Math.atan2(Math.sin(rad), Math.cos(rad));
function smooth(x: number) {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
}
function smoother(x: number) {
  const t = clamp(x);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

// The impact holds cleanly around the strike apex, then eases out with zero-acceleration C2 recovery.
function impactWeights(t: number) {
  const draw = smooth(t / .34);
  const snap = 1 - (1 - clamp((t - .34) / .15)) ** 3;
  const follow = smooth((t - .53) / .21);
  const recover = smoother((t - .72) / .28);
  return { wind: draw * (1 - snap), hit: snap * (1 - follow), follow: follow * (1 - recover) };
}

const tracks = ['waist','head','lead','guard','wrist','offWrist','leg','offLeg','hips','shift'] as const;
type Track = typeof tracks[number];
const opposite: Partial<Record<Track, Track>> = { lead: 'guard', guard: 'lead', wrist: 'offWrist', offWrist: 'wrist', leg: 'offLeg', offLeg: 'leg' };
const zero = new Vector3();
const one = new Vector3(1,1,1);
const hairJoints = ['hairBack','tailL','tailR'] as const;

/** Created on demand. The legacy pose path keeps its original skeleton and absolute-time sampling. */
export class LayeredAnimator {
  readonly hips = new Group();
  lastInput?: LayeredAnimInput;
  private readonly angles = Object.fromEntries(tracks.map(key => [key, new Vector3()])) as Record<Track, Vector3>;
  private readonly radians = new Euler();
  private readonly rotation = new Quaternion();
  private readonly armBasis = new Quaternion();
  private readonly position = new Vector3();
  private readonly direction = new Vector3();
  private readonly hairLag = { hairBack: new Vector3(), tailL: new Vector3(), tailR: new Vector3() };
  private seeded = false;
  private gaitPhase = 0;
  private curCadence = steps.idle_breath.cadence;
  private curStride = 0;
  private curBob = steps.idle_breath.bob;
  private curHeight = 0;
  private curLean = 0;
  private curTuck = 0;
  private curAimYaw = 0;

  constructor(private readonly rig: FamilyRig) { this.hips.name = 'gait-hips'; }

  mount() {
    if (this.hips.parent) return;
    const { root, body, legL, legR } = this.rig;
    root.add(this.hips);
    this.hips.position.copy(body.position);
    this.hips.quaternion.copy(body.quaternion);
    this.hips.scale.copy(body.scale);
    this.hips.add(legL, legR);
  }

  leave() {
    if (!this.hips.parent) return;
    this.rig.body.add(this.rig.legL, this.rig.legR);
    this.hips.removeFromParent();
    this.lastInput = undefined;
    this.seeded = false;
  }

  private add(pose: KeyPose, weight: number, left: boolean, both: boolean) {
    for (const key of tracks) {
      const pairedHand = both && (key === 'guard' || key === 'offWrist');
      const axes = pose[pairedHand ? opposite[key]! : key];
      if (!axes) continue;
      const out = this.angles[(left && opposite[key]) || key];
      const mirror = left !== pairedHand ? -1 : 1;
      // Reflection in X reverses Y/Z rotations. Translation reflects only its X component.
      if (key === 'shift') out.x += axes[0] * weight * mirror;
      else out.x += axes[0] * weight;
      const side = key === 'shift' ? 1 : mirror;
      out.y += axes[1] * weight * side;
      out.z += axes[2] * weight * side;
    }
  }

  private rotate(group: Group, rest: Euler, delta: Vector3, blend: number) {
    this.radians.set(rest.x + delta.x, rest.y + delta.y, rest.z + delta.z, 'YXZ');
    this.rotation.setFromEuler(this.radians);
    if (blend === 1) group.quaternion.copy(this.rotation);
    else group.quaternion.slerp(this.rotation, blend);
  }

  private gripWrist(hand: 'R' | 'L', grip: Grip, motion: Vector3, blend: number, pitchOffset = 0) {
    const right = hand === 'R', arm = right ? grip.right : grip.left;
    const hold = right ? grip.wrist : grip.offWrist;
    const rest = this.rig.restTransforms[right ? 'armR' : 'armL'].rotation;
    this.radians.set(rest.x+arm[0], rest.y+arm[1], rest.z+arm[2], 'YXZ');
    this.armBasis.setFromEuler(this.radians).invert();
    // Remove only the resting shoulder and legacy carry angles. Stride, recoil and strikes still
    // propagate through both pivots. A forward-aimed rifle and a side-drawn sword now stay clear of the head.
    this.radians.set(hold[0]+pitchOffset, hold[1], hold[2], 'YXZ');
    this.rotation.setFromEuler(this.radians).premultiply(this.armBasis);
    this.radians.set(motion.x, motion.y, motion.z, 'YXZ');
    this.rotation.multiply(this.armBasis.setFromEuler(this.radians));
    const correction = this.rig.equippedWeapon?.gripCorrection[hand];
    if (correction) this.rotation.multiply(correction);
    const wrist = right ? this.rig.weaponSocket : this.rig.weaponSocketL;
    if (blend === 1) wrist.quaternion.copy(this.rotation);
    else wrist.quaternion.slerp(this.rotation, blend);
  }

  sample(input: LayeredAnimInput, seek: boolean) {
    this.mount();
    this.lastInput = input;
    const rig = this.rig, rest = rig.restTransforms, delta = this.angles;
    const { timeSec, binding } = input;
    const gait = input.gait ?? 'idle_breath', step = steps[gait];
    const stance = input.stance ?? 'heavy_twohand', grip = grips[stance];
    const dt = Math.max(0, input.dtSec);
    const targetAimYaw = input.upperAimYawOffset ?? 0;
    if (seek || !this.seeded) {
      this.gaitPhase = (timeSec * step.cadence) % (Math.PI * 200);
      this.curCadence = step.cadence;
      this.curStride = step.stride;
      this.curBob = step.bob;
      this.curHeight = step.height;
      this.curLean = step.lean;
      this.curTuck = step.tuck;
      this.curAimYaw = targetAimYaw;
      this.seeded = true;
    } else {
      const gaitBlend = -Math.expm1(-14 * dt);
      this.curCadence += (step.cadence - this.curCadence) * gaitBlend;
      this.curStride += (step.stride - this.curStride) * gaitBlend;
      this.curBob += (step.bob - this.curBob) * gaitBlend;
      this.curHeight += (step.height - this.curHeight) * gaitBlend;
      this.curLean += (step.lean - this.curLean) * gaitBlend;
      this.curTuck += (step.tuck - this.curTuck) * gaitBlend;
      this.gaitPhase = (this.gaitPhase + dt * this.curCadence) % (Math.PI * 200);
      const aimBlend = -Math.expm1(-18 * dt);
      this.curAimYaw = wrapAngle(this.curAimYaw + wrapAngle(targetAimYaw - this.curAimYaw) * aimBlend);
    }
    const stride = Math.sin(this.gaitPhase) * this.curStride;
    const breath = Math.sin(timeSec * 2.6);
    const runWeight = clamp(this.curStride / .2);
    const bob = this.curHeight + this.curBob * (breath * (1 - runWeight) + Math.abs(Math.cos(this.gaitPhase)) * runWeight);
    // Smoothly ease limbs across pose and action-exit transitions, regardless of render frame rate.
    const blend = seek ? 1 : -Math.expm1(-22 * dt);
    for (const key of tracks) delta[key].set(0,0,0);

    let face: FaceState = gait === 'airborne_float' ? 'dizzy' : 'open';
    const frame: LayeredAnimFrame = { liftY: 0, trailAlpha: 0 };
    if (seek) frame.discontinuity = true;
    if (binding) {
      const action = ACTIONS[binding.style], amp = binding.ampScale ?? 1;
      const progress = clamp((input.progress ?? 0) * (binding.speedScale ?? 1));
      const beats = action.beats ?? 1;
      const beatTime = beats * (progress + (beats > 1 ? .045 * Math.sin(Math.PI * progress) : 0));
      const beat = Math.min(beats - 1, Math.floor(beatTime));
      const phase = beatTime - beat;
      const weights = impactWeights(phase);
      const left = (binding.hand === 'L') !== (!!action.alternate && beat % 2 === 1 && binding.hand !== 'BOTH');
      const both = binding.hand === 'BOTH';
      if (action.sustain) this.add(action.sustain, smooth(progress/.14)*smoother((1-progress)/.20)*amp, left, both);
      this.add(action.wind, weights.wind * amp, left, both);
      this.add(action.hit, weights.hit * amp, left, both);
      this.add(action.follow, weights.follow * amp, left, both);
      const upperOnly = binding.upperBodyOnly ?? binding.style === 'rapid_cast';
      if (upperOnly) {
        delta.waist.add(delta.hips);
        delta.hips.set(0,0,0);
        delta.leg.set(0,0,0);
        delta.offLeg.set(0,0,0);
        delta.shift.set(0,0,0);
      }
      if (action.turn) {
        const turn = upperOnly ? delta.waist : delta.hips;
        const travel = smooth((progress - .18) / .61), land = smooth((progress - .79) / .21);
        // Finish fractional turns facing the original heading. Whole turns must not unwind at release.
        const angle = (n: number) => (n*amp*travel + (Math.round(n*amp) - n*amp)*land) * Math.PI * 2;
        turn.x += angle(action.turn[0]);
        turn.y += angle(action.turn[1]) * (left ? -1 : 1);
        turn.z += angle(action.turn[2]) * (left ? -1 : 1);
      }
      const shake = (action.tremor ?? 0) * Math.sin(phase * 96) * (weights.wind + weights.hit) * amp;
      delta.wrist.x += shake;
      delta.offWrist.x -= shake;
      if (!upperOnly) {
        const air = clamp((progress - .12) / .68);
        const height = action.height ?? (binding.airArc === undefined ? 0 : 1);
        frame.liftY = height * Math.max(0, binding.airArc ?? 1) * Math.max(0, amp) * 4 * air * (1 - air);
      }
      frame.trailPreset = binding.trailPreset ?? action.trail;
      if (frame.trailPreset) frame.trailAlpha = clamp((weights.hit + .48 * weights.follow) * amp);
      if (progress > 0 && progress < 1 && gait !== 'airborne_float') face = action.face ?? 'tight';
    }

    delta.leg.x += this.curTuck - stride;
    delta.offLeg.x += this.curTuck + stride;
    delta.waist.add(this.direction.fromArray(grip.torso));
    delta.waist.x += this.curLean + breath * grip.breath;
    delta.waist.y += this.curAimYaw;
    delta.waist.add(delta.hips);
    delta.hips.y += stride * .14;
    delta.hips.z += stride * .045;
    const levelBarrel = stance === 'long_rifle' || stance === 'heavy_cannon';
    if (!levelBarrel) delta.waist.z -= stride * .024;
    delta.head.x -= this.curLean * .48 + breath * grip.breath * .4;
    delta.head.z -= stride * .018;
    delta.lead.add(this.direction.fromArray(grip.right));
    delta.guard.add(this.direction.fromArray(grip.left));
    delta.lead.x += stride * grip.swing + breath * grip.breath;
    delta.guard.x -= stride * grip.swing - breath * grip.breath;

    this.position.copy(rest.body.position).add(delta.shift);
    this.position.y += bob;
    if (seek) rig.body.position.copy(this.position);
    else rig.body.position.lerp(this.position, blend);
    this.hips.position.copy(rig.body.position);
    if (seek) rig.body.scale.copy(one);
    else rig.body.scale.lerp(one, blend);
    this.hips.scale.copy(rig.body.scale);
    this.rotate(this.hips, rest.body.rotation, delta.hips, blend);
    this.rotate(rig.body, rest.body.rotation, delta.waist, blend);
    this.rotate(rig.head, rest.head.rotation, delta.head, blend);
    this.rotate(rig.armR, rest.armR.rotation, delta.lead, blend);
    this.rotate(rig.armL, rest.armL.rotation, delta.guard, blend);
    this.gripWrist('R', grip, delta.wrist, blend, levelBarrel ? -this.curLean : 0);
    this.gripWrist('L', grip, delta.offWrist, blend);
    this.rotate(rig.legR, rest.legR.rotation, delta.leg, blend);
    this.rotate(rig.legL, rest.legL.rotation, delta.offLeg, blend);

    // Two cascaded dampers let the ends of the hair catch up after the waist stops.
    const hairBlend = seek ? 1 : -Math.expm1(-18 * dt);
    const hairBounce = Math.sin(this.gaitPhase - .55) * this.curStride * .11;
    for (const joint of hairJoints) {
      const side = joint === 'tailL' ? 1 : joint === 'tailR' ? -1 : 0;
      const sweep = Math.sin(delta.waist.y) * .33;
      this.direction.set(this.curLean * .76 + Math.sin(delta.waist.x) * .28 + hairBounce + .06 * breath,
        -sweep * (side ? .64 : 1), -sweep + side * (.17 * Math.abs(stride) + .27 * frame.trailAlpha));
      if (seek) this.hairLag[joint].copy(this.direction);
      else this.hairLag[joint].lerp(this.direction, hairBlend);
      this.rotate(rig[joint], rest[joint].rotation, this.hairLag[joint], hairBlend);
    }
    rig.setFace(input.face ?? face);
    return frame;
  }

  /** Copy damping memory as well as visible transforms when a shadow spawns mid-action. */
  copyDynamics(source: LayeredAnimator) {
    this.mount();
    this.lastInput = source.lastInput;
    this.seeded = source.seeded;
    this.gaitPhase = source.gaitPhase;
    this.curCadence = source.curCadence;
    this.curStride = source.curStride;
    this.curBob = source.curBob;
    this.curHeight = source.curHeight;
    this.curLean = source.curLean;
    this.curTuck = source.curTuck;
    this.curAimYaw = source.curAimYaw;
    this.hips.position.copy(source.hips.position);
    this.hips.quaternion.copy(source.hips.quaternion);
    this.hips.scale.copy(source.hips.scale);
    for (const name of hairJoints) this.hairLag[name].copy(source.hairLag[name]);
  }

  clearDynamics() {
    this.seeded = false;
    this.gaitPhase = 0;
    this.curCadence = steps.idle_breath.cadence;
    this.curStride = 0;
    this.curBob = steps.idle_breath.bob;
    this.curHeight = 0;
    this.curLean = 0;
    this.curTuck = 0;
    this.curAimYaw = 0;
    for (const name of hairJoints) this.hairLag[name].copy(zero);
  }
}
