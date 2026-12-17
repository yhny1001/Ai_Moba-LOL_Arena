import type { AnimStyle } from './animations.js';
import type { FaceState } from './families.js';

export type Axes = readonly [x: number, y: number, z: number];
export interface KeyPose {
  waist?: Axes;
  head?: Axes;
  lead?: Axes;
  guard?: Axes;
  wrist?: Axes;
  offWrist?: Axes;
  leg?: Axes;
  offLeg?: Axes;
  hips?: Axes;
  shift?: Axes;
}

interface Action {
  wind: KeyPose;
  hit: KeyPose;
  follow: KeyPose;
  sustain?: KeyPose;
  beats?: number;
  alternate?: boolean;
  /** Continuous revolutions, independent of the three impact poses. */
  turn?: Axes;
  height?: number;
  tremor?: number;
  face?: FaceState;
  trail?: string;
}

// Additive local angles in radians, authored with the right hand leading and +Z forward.
// Hips move both halves. Waist and wrist tracks can still play over an uninterrupted gait.
export const ACTIONS: Record<AnimStyle, Action> = {
  aa_slash_combo: {
    beats: 2, alternate: true, trail: 'wind_steel',
    wind: { waist: [0,.38,0], lead: [-.36,-.65,-.32] },
    hit: { waist: [.07,-.46,0], lead: [-.6,.95,.2], wrist: [0,.18,.55] },
    follow: { waist: [.03,-.2,0], guard: [-.32,-.22,.12], wrist: [0,0,.34] },
  },
  aa_shoot_recoil: {
    wind: { head: [.13,.08,0], lead: [-.26,0,0], guard: [-.18,0,0] },
    hit: { waist: [-.24,0,0], lead: [-.42,0,-.07], wrist: [-.32,0,0] },
    follow: { waist: [.08,0,0], lead: [.12,0,0], wrist: [.16,0,0] },
  },
  slash_heavy: {
    face: 'fierce', trail: 'heavy_blood',
    wind: { waist: [-.3,.25,0], lead: [-1.55,-.24,-.48], guard: [-1.28,.4,.35], shift: [0,-.05,0] },
    hit: { waist: [.59,-.18,0], lead: [.72,.2,0], guard: [.55,-.2,0], wrist: [.8,0,0] },
    follow: { waist: [.28,0,.08], lead: [.41,0,-.13], head: [-.22,0,0] },
  },
  combo_slash_1: {
    trail: 'wind_steel',
    wind: { lead: [-.42,-.88,-.35], waist: [-.06,.56,0] },
    hit: { lead: [-.7,1.04,.42], waist: [.12,-.61,-.14], shift: [.075,0,0] },
    follow: { wrist: [0,.23,.66], waist: [.06,-.31,-.08] },
  },
  combo_slash_2: {
    trail: 'wind_steel',
    wind: { lead: [.66,.48,.12], waist: [.37,-.45,.18] },
    hit: { lead: [-1.42,-.65,-.48], wrist: [-.35,0,-.43], waist: [-.24,.68,-.1] },
    follow: { lead: [-.78,-.26,-.18], guard: [-.22,.2,0] },
  },
  combo_slash_3_flip: {
    turn: [1,0,0], height: .8, face: 'fierce', trail: 'heavy_blood',
    wind: { hips: [.38,0,0], shift: [0,-.09,0], lead: [-.94,0,-.42], guard: [-.94,0,.42] },
    hit: { waist: [.36,0,0], lead: [-1.35,0,-.22], guard: [-1.35,0,.22], leg: [-.8,0,0], offLeg: [-.8,0,0] },
    follow: { shift: [0,-.085,.06], waist: [.56,0,0], wrist: [.68,0,0], lead: [.65,0,0], guard: [.65,0,0] },
  },
  spin_360: {
    turn: [0,1,0], trail: 'wind_steel',
    wind: { waist: [0,-.54,0], lead: [.16,-.42,-.28], guard: [.1,.2,.24] },
    hit: { lead: [-.18,0,-1.13], guard: [-.18,0,1.13], wrist: [0,0,-.55] },
    follow: { lead: [-.12,.3,-.7], guard: [0,-.18,.72] },
  },
  cross_x_slash: {
    trail: 'shadow_blade',
    wind: { lead: [-.94,.84,.5], guard: [-.94,-.84,-.5], head: [.16,0,0] },
    hit: { lead: [-.26,-.87,-1.02], guard: [-.26,.87,1.02], waist: [.26,0,0] },
    follow: { lead: [.15,-.44,-.52], guard: [.15,.44,.52] },
  },
  roundhouse_kick: {
    turn: [0,.75,0], height: .34, face: 'fierce',
    wind: { leg: [-.86,0,-.32], hips: [0,-.55,-.14], guard: [-.5,.28,.18] },
    hit: { leg: [-1.24,.35,-1.18], hips: [-.24,.28,.36], offLeg: [.26,0,.15], lead: [.48,0,-.65] },
    follow: { leg: [-.48,-.42,-.43], waist: [.14,.28,.1] },
  },
  flying_kick: {
    height: .64,
    wind: { shift: [0,-.075,0], leg: [-.7,0,0], waist: [.26,0,0], guard: [-.46,0,0] },
    hit: { hips: [-.53,.12,.16], leg: [-1.55,0,-.13], offLeg: [.84,0,.2], lead: [.42,-.24,-.34] },
    follow: { leg: [-.72,0,0], offLeg: [.32,0,0], waist: [.28,0,0] },
  },
  punch_flurry: {
    beats: 4, alternate: true,
    sustain: { lead: [-.25,.24,0], guard: [-.25,-.24,0] },
    wind: { waist: [0,.36,0], lead: [.32,-.3,-.1], guard: [-.55,.25,.13] },
    hit: { waist: [.24,-.48,.09], lead: [-1.15,.16,0], wrist: [.28,0,0], guard: [.32,0,0] },
    follow: { lead: [-.36,.12,0], waist: [0,-.18,0] },
  },
  headbutt_ram: {
    wind: { head: [.34,0,0], waist: [.54,0,0], shift: [0,-.07,-.04] },
    hit: { hips: [.62,0,0], head: [.33,0,0], lead: [.92,0,-.28], guard: [.92,0,.28], shift: [0,-.05,.12] },
    follow: { head: [-.24,0,0], waist: [-.21,0,0] },
  },
  suplex_slam: {
    height: .35,
    wind: { waist: [.4,0,0], lead: [-1,.45,0], guard: [-1,-.45,0], shift: [0,-.08,0] },
    hit: { hips: [-.83,.45,.22], lead: [-1.7,0,-.32], guard: [-1.7,0,.32] },
    follow: { hips: [.64,-.36,0], lead: [.6,0,0], guard: [.6,0,0], shift: [0,-.08,0] },
  },
  unstoppable_ram: {
    face: 'fierce',
    wind: { shift: [0,-.08,-.06], waist: [.32,.23,0], lead: [-.52,.6,0], guard: [-.62,-.58,0] },
    hit: { hips: [.97,.12,-.21], head: [-.34,0,0], lead: [-.78,.62,.38], guard: [-.64,-.62,-.38], offLeg: [.73,0,0] },
    follow: { hips: [.38,0,0], shift: [0,-.075,.1] },
  },
  leap_slam: {
    height: .94, face: 'fierce', trail: 'heavy_blood',
    wind: { shift: [0,-.09,0], hips: [.45,0,0], leg: [-.6,0,0], offLeg: [-.5,0,0] },
    hit: { waist: [-.36,.2,-.1], lead: [-1.65,0,-.4], guard: [-1.32,0,.32], leg: [.65,0,0], offLeg: [-.85,0,0] },
    follow: { waist: [.72,-.28,0], lead: [.65,0,0], wrist: [.7,0,.25], shift: [0,-.10,.07] },
  },
  dash_lean: {
    wind: { waist: [-.16,.22,0], shift: [0,-.045,-.04] },
    hit: { hips: [.61,0,0], lead: [1.16,-.42,-.36], guard: [-.85,0,.22], leg: [-.65,0,0], offLeg: [.78,0,0] },
    follow: { waist: [.23,0,-.12], wrist: [-.22,0,-.25] },
  },
  tumble_roll: {
    turn: [1,0,0], height: .23,
    wind: { shift: [0,-.09,0], head: [.34,0,0] },
    hit: { waist: [.48,0,.22], leg: [-1,0,0], offLeg: [-.8,0,0], lead: [-.72,.56,0], guard: [-.62,-.34,0] },
    follow: { leg: [-.78,0,0], waist: [.25,0,0], lead: [-.54,0,0], shift: [0,-.065,0] },
  },
  backflip_shot: {
    turn: [-1,0,0], height: .66,
    wind: { lead: [-.65,0,0], shift: [0,-.07,0] },
    hit: { lead: [-1.1,0,0], wrist: [-.42,0,0], head: [-.36,0,0], leg: [-.84,0,0], offLeg: [-.42,0,0] },
    follow: { hips: [-.25,0,0], shift: [0,-.06,-.08] },
  },
  high_arc_pounce: {
    height: 1.26,
    wind: { hips: [.54,0,0], shift: [0,-.095,-.05], lead: [.72,0,-.42], guard: [.72,0,.42] },
    hit: { hips: [.78,0,0], lead: [-1.37,-.16,-.49], guard: [-1.22,.18,.46], leg: [.92,0,0], offLeg: [.68,0,0] },
    follow: { waist: [.46,0,0], shift: [0,-.08,.08], leg: [-.52,0,0] },
  },
  sky_ascend_drop: {
    height: 1.85, face: 'fierce',
    wind: { shift: [0,-.1,0], head: [-.36,0,0], lead: [-.54,0,-.55], guard: [-.54,0,.55] },
    hit: { hips: [-.18,0,-.16], lead: [-1.94,0,-.3], guard: [.8,0,.4], leg: [-.86,0,0] },
    follow: { hips: [.67,0,0], lead: [.73,0,0], shift: [0,-.1,0] },
  },
  stealth_crouch: {
    wind: { waist: [.26,-.2,0], shift: [0,-.045,0] },
    hit: { waist: [.52,-.38,-.12], shift: [0,-.10,0], lead: [.42,.29,0], guard: [-.32,-.28,0], leg: [-.47,0,0] },
    follow: { waist: [.38,.12,0], head: [-.22,-.34,0], shift: [0,-.07,0] },
  },
  dual_barrage: {
    beats: 4, alternate: true,
    sustain: { lead: [-.49,0,-.08], guard: [-.49,0,.08] },
    wind: { lead: [-.74,0,-.1], guard: [-.77,0,.1] },
    hit: { lead: [-1.08,0,-.12], guard: [-.78,0,.1], wrist: [-.46,0,0], waist: [-.16,-.14,0] },
    follow: { lead: [-.68,0,0], guard: [-.97,0,0], offWrist: [-.18,0,0] },
  },
  shoulder_cannon: {
    wind: { lead: [-.82,0,-.34], guard: [-.9,-.42,0], waist: [.14,.3,-.13] },
    hit: { hips: [-.43,-.14,.16], wrist: [-.57,0,0], shift: [0,-.015,-.13], offLeg: [.46,0,0] },
    follow: { waist: [.17,.16,0], lead: [-.28,0,0] },
  },
  hook_throw_pull: {
    wind: { waist: [-.12,.78,0], lead: [-.76,-1,-.58] },
    hit: { waist: [.42,-.57,0], lead: [-1.17,.28,0], wrist: [.48,.22,0], shift: [0,0,.06] },
    follow: { waist: [-.57,.48,0], lead: [.68,-.42,0], guard: [-.36,-.4,0], shift: [0,-.075,-.09] },
  },
  card_flick: {
    wind: { waist: [0,.36,.09], lead: [-.37,.56,0], wrist: [-.16,-.75,-.63] },
    hit: { lead: [-.85,-.48,-.32], wrist: [.3,.9,.78], waist: [.08,-.35,0] },
    follow: { wrist: [.12,.45,.38], head: [-.12,-.16,0] },
  },
  boomerang_throw: {
    trail: 'wind_steel',
    wind: { hips: [0,.53,0], lead: [-.52,-.85,-.74] },
    hit: { waist: [.27,-1.05,-.22], lead: [-.73,.82,.24], wrist: [0,.86,1.1] },
    follow: { lead: [.12,.65,.53], guard: [.38,0,.34], hips: [0,-.34,0] },
  },
  axe_spin_catch: {
    height: .28, trail: 'heavy_blood',
    wind: { lead: [.36,-.54,0], wrist: [0,-.34,-.86] },
    hit: { lead: [-1.53,-.22,-.42], wrist: [0,.63,1.35], head: [-.45,0,0] },
    follow: { lead: [-.24,.38,0], wrist: [.4,0,-.56], shift: [0,-.05,0] },
  },
  beam_brace: {
    tremor: .055,
    wind: { lead: [-.69,.38,0], guard: [-.71,-.38,0], waist: [.28,0,0] },
    hit: { lead: [-1.15,.1,0], guard: [-1.15,-.1,0], waist: [-.38,0,0], shift: [0,-.04,-.08] },
    follow: { waist: [-.13,0,0], lead: [-.52,0,0], guard: [-.52,0,0] },
  },
  rapid_cast: {
    beats: 2, alternate: true,
    wind: { lead: [-.34,-.43,-.24], wrist: [-.44,0,0] },
    hit: { lead: [-.94,.32,.1], wrist: [.55,.44,0], waist: [.09,-.26,0], leg: [-.15,0,0] },
    follow: { guard: [-.4,.19,.22], head: [-.08,.13,0] },
  },
  sweep_wide: {
    trail: 'wind_steel',
    wind: { waist: [.12,.85,0], lead: [.16,-.97,-.66] },
    hit: { waist: [.2,-.99,-.12], lead: [-.32,1.16,.1], wrist: [0,.57,.57] },
    follow: { lead: [.12,.74,.25], waist: [.12,-.48,0] },
  },
  shield_brace: {
    wind: { shift: [0,-.04,0], guard: [-.39,-.34,.17] },
    hit: { waist: [.32,.38,.12], guard: [-1.06,-.46,-.18], lead: [-.55,.35,.22], offWrist: [.37,.42,0], shift: [0,-.072,.045] },
    follow: { waist: [.21,.21,0], guard: [-.65,-.2,0] },
  },
  place_ground: {
    wind: { head: [.4,0,0], lead: [-.44,.26,0] },
    hit: { hips: [.64,0,-.22], lead: [.77,.25,.13], wrist: [.54,0,0], leg: [-.72,0,0], shift: [0,-.115,.065] },
    follow: { waist: [.19,0,-.11], wrist: [.22,0,0] },
  },
  support_bless: {
    face: 'happy',
    wind: { lead: [-.42,.46,0], guard: [-.42,-.46,0], head: [.16,0,0] },
    hit: { lead: [-1.14,-.16,-.53], guard: [-1.14,.16,.53], waist: [-.19,0,0], head: [-.24,0,0] },
    follow: { lead: [-.54,0,-.47], guard: [-.54,0,.47], wrist: [.22,0,.4] },
  },
  summon_raise: {
    face: 'fierce',
    wind: { waist: [.25,.36,0], lead: [.32,.28,0], head: [.14,0,0] },
    hit: { waist: [-.26,-.35,-.14], lead: [-1.88,0,-.53], guard: [-.36,0,.84], wrist: [-.34,0,-.32] },
    follow: { waist: [.22,0,0], lead: [-.78,0,-.42], shift: [0,-.045,0] },
  },
  channel_aoe_burst: {
    height: .3, face: 'fierce', tremor: .085,
    wind: { lead: [-.53,.55,.14], guard: [-.53,-.55,-.14], head: [.2,0,0] },
    hit: { lead: [-.72,0,-1.26], guard: [-.72,0,1.26], head: [-.52,0,0], waist: [-.22,0,0] },
    follow: { lead: [-.46,0,-.88], guard: [-.46,0,.88] },
  },
  ground_burrow: {
    wind: { waist: [.72,0,0], lead: [-.57,0,-.42], shift: [0,-.14,0] },
    hit: { hips: [.97,0,0], shift: [0,-.53,.12], lead: [.8,0,0], guard: [.8,0,0] },
    follow: { hips: [-.42,0,0], lead: [-1.3,0,-.48], shift: [0,.15,0] },
  },
  airborne_tumble: {
    height: 1.05, face: 'dizzy',
    wind: { hips: [-.28,0,.18], head: [.23,0,0] },
    hit: { hips: [-1.15,.55,.65], lead: [-.76,0,-.97], guard: [-1.06,0,.74], leg: [-1,0,0], offLeg: [.78,0,0] },
    follow: { hips: [.36,0,-.16], shift: [0,-.09,0], leg: [-.42,0,0] },
  },
  grapple_swing: {
    height: .85,
    sustain: { guard: [-2.55,0,.35], offLeg: [.72,0,.12] },
    wind: { waist: [.24,-.5,-.3], leg: [-.48,0,0] },
    hit: { lead: [-1.45,.75,-.18], hips: [0,.6,.48], wrist: [-.28,0,0] },
    follow: { lead: [-1.22,-.64,0], hips: [.2,-.25,-.22] },
  },
  powerball_roll: {
    turn: [1,0,0],
    wind: { waist: [.8,0,0], shift: [0,-.19,0] },
    sustain: { head: [.56,0,0], leg: [-1.3,0,0], offLeg: [-1.3,0,0] },
    hit: { lead: [-1.2,.5,0], guard: [-1.2,-.5,0], shift: [0,-.35,.16] },
    follow: { hips: [-.24,0,0], shift: [0,-.1,0] },
  },
  phalanx_thrust: {
    wind: { hips: [.2,-.3,0], lead: [-.55,.5,0], guard: [-.64,-.35,0], leg: [-.45,0,0] },
    hit: { hips: [.38,.15,0], shift: [0,-.08,.28], lead: [-1.56,.16,0], guard: [-1.52,-.16,0] },
    follow: { lead: [-1.1,.22,0], guard: [-1.14,-.25,0], offLeg: [.35,0,0] },
  },
  sky_requiem_chant: {
    tremor: .032,
    wind: { head: [.36,0,0], lead: [-.55,.64,0], guard: [-.55,-.64,0] },
    sustain: { head: [-.48,0,0], waist: [-.18,0,0] },
    hit: { lead: [-2.65,0,-.62], guard: [-2.65,0,.62], wrist: [.28,0,-.38], offWrist: [.28,0,.38] },
    follow: { lead: [-2.15,0,-.92], guard: [-2.15,0,.92] },
  },
  recall_and_taunt: {
    face: 'happy',
    wind: { head: [-.08,.28,.16], lead: [-.55,.62,.28], guard: [-.55,-.59,-.28] },
    hit: { head: [-.19,-.32,-.25], lead: [-1.28,-.46,-.66], wrist: [0,.36,-.52], guard: [.13,-.38,.17], waist: [-.12,.38,0] },
    follow: { waist: [0,.28,.12], lead: [-.48,.7,.22], guard: [-.64,-.65,-.22] },
  },
};
