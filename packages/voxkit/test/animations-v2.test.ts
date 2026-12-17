import { Quaternion, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  ANIM_STYLES, createFamilyRig, FACE_STATES, LOWER_BODY_GAITS, WEAPON_STANCES,
} from '../src/index.js';
import type { AnimBinding, FamilyRig, LayeredAnimInput } from '../src/index.js';

const joints = ['body','head','hairBack','tailL','tailR','armL','armR','legL','legR','weaponSocket','weaponSocketL'] as const;
const samples = [0,.25,.5,.75,1];
const base: LayeredAnimInput = { timeSec: .37, dtSec: 1/60, stance: 'dual_agile', gait: 'run_normal' };

function transforms(rig: FamilyRig) {
  rig.root.updateMatrixWorld(true);
  return joints.flatMap(key => rig[key].matrixWorld.toArray());
}

function visibleFace(rig: FamilyRig) { return FACE_STATES.filter(key => rig.faces[key].visible); }

describe('layered family animation', () => {
  it('samples 8 stances × 42 authored atoms × 5 phases against the matching gait-only pose', () => {
    expect(new Set(WEAPON_STANCES).size).toBe(8);
    expect(new Set(ANIM_STYLES).size).toBe(42);
    expect(new Set(LOWER_BODY_GAITS).size).toBe(6);
    const rig = createFamilyRig('qwen');
    try {
      for (const stance of WEAPON_STANCES) {
        const signatures = new Set<string>();
        for (const style of ANIM_STYLES) {
          let peak = 0;
          const signature: number[] = [];
          for (const progress of samples) {
            const input = { ...base, stance, timeSec: 2 + progress, progress };
            rig.snapPose(input);
            const reference = transforms(rig);
            const frame = rig.snapPose({ ...input, binding: { style } });
            const pose = transforms(rig);
            const finite = joints.every(key => {
              const { position, rotation } = rig[key];
              return [...position, rotation.x, rotation.y, rotation.z].every(Number.isFinite);
            });
            expect(finite && pose.every(Number.isFinite), stance + '/' + style + '/' + progress).toBe(true);
            const difference = pose.map((v, i) => v-reference[i]!);
            peak = Math.max(peak,...difference.map(Math.abs));
            signature.push(...difference.map(v => Math.round(v*1000)));
            expect(Number.isFinite(frame.liftY) && frame.trailAlpha >= 0 && frame.trailAlpha <= 1).toBe(true);
          }
          expect(peak,style).toBeGreaterThan(.08);
          signatures.add(signature.join(','));
        }
        expect(signatures.size,stance).toBe(42);
      }
    } finally { rig.dispose(); }
  });

  it('keeps the hips, planted feet and stride independent of targeting and upper-only casts in every gait', () => {
    const a = createFamilyRig('claude'), b = createFamilyRig('claude');
    a.root.rotation.y = b.root.rotation.y = .72;
    a.root.position.set(8,1.4,-2); b.root.position.copy(a.root.position);
    for (const gait of LOWER_BODY_GAITS) {
      a.snapPose({ ...base, gait });
      b.snapPose({ ...base, gait });
      for (const [i,style] of ANIM_STYLES.entries()) {
        const input = { ...base, gait, timeSec: i/60, progress: .5 };
        a.updateLayered(input);
        const frame = b.updateLayered({ ...input, upperAimYawOffset: .85, binding: { style, upperBodyOnly: true } });
        a.root.updateMatrixWorld(true); b.root.updateMatrixWorld(true);
        for (const name of ['legL','legR'] as const) {
          expect(b[name].quaternion.angleTo(a[name].quaternion),style).toBeLessThan(1e-6);
          expect(b[name].matrixWorld.elements,style).toEqual(a[name].matrixWorld.elements);
        }
        expect(frame.liftY).toBe(0);
      }
    }
    b.snapPose({ ...base, binding: { style: 'rapid_cast' }, progress: .71 });
    a.snapPose(base);
    transforms(a); transforms(b);
    expect(b.legR.matrixWorld.equals(a.legR.matrixWorld)).toBe(true);
    expect(b.armL.quaternion.angleTo(a.armL.quaternion)).toBeGreaterThan(.5);
    a.dispose(); b.dispose();
  });

  it('gives each grip an idle and running silhouette, with an independent waist heading', () => {
    const rig = createFamilyRig('muse');
    for (const gait of ['idle_breath','run_normal'] as const) {
      const shapes = new Set<string>();
      for (const stance of WEAPON_STANCES) {
        rig.snapPose({ ...base, gait, stance });
        shapes.add([rig.body,rig.armL,rig.armR,rig.weaponSocket,rig.weaponSocketL].map(j => j.quaternion.toArray().join(',')).join('/'));
      }
      expect(shapes.size).toBe(8);
    }
    const gaits = new Set(LOWER_BODY_GAITS.map(gait => {
      rig.snapPose({ ...base, gait });
      return [rig.body.position.y,rig.legL.rotation.x,rig.legR.rotation.x].join(',');
    }));
    expect(gaits.size).toBe(6);
    rig.snapPose(base);
    const hips = rig.legR.parent!.quaternion.clone(), body = rig.body.quaternion.clone();
    rig.snapPose({ ...base, upperAimYawOffset: 1 });
    expect(rig.body.quaternion.angleTo(body)).toBeCloseTo(1,5);
    expect(rig.legR.parent!.quaternion.angleTo(hips)).toBeLessThan(1e-6);
    rig.dispose();
  });

  it('modulates speed, reach, hand, airborne height and blade intensity independently', () => {
    const rig = createFamilyRig('grok');
    const sample = (binding: AnimBinding, progress: number) => rig.snapPose({ ...base, binding, progress });
    for (const style of ['leap_slam','airborne_tumble','high_arc_pounce','flying_kick','roundhouse_kick','combo_slash_3_flip'] as const) {
      expect(sample({style},0).liftY).toBe(0);
      const apex = sample({style},.46).liftY;
      expect(apex).toBeGreaterThan(.2);
      expect(sample({style,airArc:1.7},.46).liftY).toBeCloseTo(1.7*apex);
      expect(sample({style},1).liftY).toBe(0);
    }
    const style = 'card_flick';
    sample({style},.5);
    const one = transforms(rig);
    sample({style,speedScale:2},.25);
    expect(transforms(rig)).toEqual(one);

    rig.snapPose(base);
    const right = rig.weaponSocket.quaternion.clone(), left = rig.weaponSocketL.quaternion.clone();
    sample({style,hand:'L'},.5);
    expect(rig.weaponSocket.quaternion.angleTo(right)).toBeLessThan(1e-6);
    expect(rig.weaponSocketL.quaternion.angleTo(left)).toBeGreaterThan(.5);
    sample({style,hand:'BOTH'},.5);
    expect(rig.weaponSocket.quaternion.angleTo(right)).toBeGreaterThan(.5);
    expect(rig.weaponSocketL.quaternion.angleTo(left)).toBeGreaterThan(.5);

    const slash = { style: 'slash_heavy', trailPreset: 'frost_shard' } as const;
    expect(sample(slash,.24).trailAlpha).toBe(0);
    expect(sample(slash,.50)).toMatchObject({trailPreset:'frost_shard',trailAlpha:1});
    expect(sample({...slash,ampScale:.5},.50).trailAlpha).toBe(.5);
    expect(sample(slash,.70).trailAlpha).toBeLessThan(1);
    expect(sample(slash,1).trailAlpha).toBe(0);
    rig.snapPose(base);
    const neutral = transforms(rig);
    sample({...slash,ampScale:0},.50);
    expect(transforms(rig)).toEqual(neutral);
    rig.dispose();
  });

  it('keeps eyes readable through the eight grips and the rifle aimed downrange through each stride', () => {
    const rig = createFamilyRig('qwen');
    const weapons = ['darius_axe','yasuo_katana','caitlyn_rifle','zed_armblades',
      'orianna_scepter','braum_door_shield','lee_sin_wraps','jinx_fishbones'];
    const toCamera = new Vector3(.22,.42,1).normalize();
    const ray = new Raycaster();
    ray.far = 2.995;
    for (const [i,stance] of WEAPON_STANCES.entries()) {
      const weapon = rig.equipWeapon(weapons[i]!);
      const hands = weapon.offHand ? [weapon.mainHand, weapon.offHand] : [weapon.mainHand];
      for (const gait of ['idle_breath','run_normal','sprint_lean'] as const) for (const timeSec of [.12,.32,.53,.82]) {
        rig.snapPose({stance,gait,timeSec,dtSec:0});
        rig.root.updateMatrixWorld(true);
        for (const x of [-.18,-.14,.14,.18]) {
          const eye = rig.faces.open.localToWorld(new Vector3(x,.20,.265));
          ray.ray.origin.copy(eye).addScaledVector(toCamera,3);
          ray.ray.direction.copy(toCamera).negate();
          expect(ray.intersectObjects(hands), stance + '/' + gait).toHaveLength(0);
        }
        if (stance === 'long_rifle') {
          rig.snapPose({stance,gait,timeSec,dtSec:0,upperAimYawOffset:.8});
          weapon.mainHand.updateWorldMatrix(true,false);
          const barrel = new Vector3(1,0,0).transformDirection(weapon.mainHand.matrixWorld);
          expect(Math.abs(Math.atan2(barrel.x,barrel.z)-.8)).toBeLessThan(.08);
          expect(Math.abs(barrel.y)).toBeLessThan(.16);
        }
      }
    }
    rig.dispose();
  });

  it('damps joints in playback seconds, delays hair and seeks exactly after unrelated histories', () => {
    const rig = createFamilyRig('seed'), ref = createFamilyRig('seed');
    const idleBase = { ...base, gait: 'idle_breath' } as const;
    const poseOnly = { ...idleBase, progress: .48, binding: { style: 'combo_slash_1' } } as const;
    rig.snapPose(idleBase); ref.snapPose(poseOnly);
    const initialGap = rig.body.quaternion.angleTo(ref.body.quaternion);
    rig.updateLayered({ ...poseOnly, dtSec: 0 });
    expect(rig.body.quaternion.angleTo(ref.body.quaternion)).toBeCloseTo(initialGap, 5);
    rig.updateLayered({ ...poseOnly, dtSec: .02 });
    const early = rig.body.quaternion.angleTo(ref.body.quaternion);
    expect(early).toBeGreaterThan(.5 * initialGap);
    expect(early).toBeLessThan(.75 * initialGap);
    rig.updateLayered({ ...poseOnly, dtSec: .08 });
    expect(rig.body.quaternion.angleTo(ref.body.quaternion)).toBeCloseTo(initialGap * Math.exp(-2.2), 5);

    const target = { ...base, upperAimYawOffset: 1.1, progress: .48, binding: { style: 'combo_slash_1' } } as const;
    rig.snapPose(base); ref.snapPose(target);
    rig.updateLayered({ ...target, dtSec: .02 });
    rig.updateLayered({ ...target, dtSec: .08 });
    for (const name of ['hairBack','tailL','tailR'] as const)
      expect(rig[name].quaternion.angleTo(ref[name].quaternion)).toBeGreaterThan(.01);
    rig.updateLayered({ ...base,timeSec:9,progress:.65,binding:{style:'airborne_tumble'} });
    rig.snapPose(target);
    expect(transforms(rig)).toEqual(transforms(ref));
    rig.snapPose();
    expect(transforms(rig)).toEqual(transforms(ref));
    for (const actor of [rig,ref]) actor.updateLayered({ ...target,timeSec:.5,dtSec:.01,upperAimYawOffset:-.3 });
    expect(transforms(rig)).toEqual(transforms(ref));

    rig.update(.6,'idle');
    expect(rig.legL.parent).toBe(rig.body);
    expect(rig.weaponSocketL.quaternion.angleTo(new Quaternion())).toBeLessThan(1e-6);
    rig.dispose(); ref.dispose();
  });

  it('keeps gait phase continuous across late-match gait switches and damps aim yaw along shortest arc', () => {
    const rig = createFamilyRig('claude');
    try {
      const dt = 1 / 60;
      let t = 600;
      rig.snapPose({ timeSec: t, dtSec: 0, stance: 'katana_side', gait: 'idle_breath' });
      const sequence = ['idle_breath', 'run_normal', 'sprint_lean', 'idle_breath', 'run_normal', 'stealth_creep'] as const;
      let prevL = rig.legL.quaternion.clone();
      let prevR = rig.legR.quaternion.clone();
      let prevBodyY = rig.body.position.y;
      for (const gait of sequence) {
        for (let step = 0; step < 8; step++) {
          t += dt;
          rig.updateLayered({ timeSec: t, dtSec: dt, stance: 'katana_side', gait });
          expect(rig.legL.quaternion.angleTo(prevL), `${gait}#${step}`).toBeLessThan(0.22);
          expect(rig.legR.quaternion.angleTo(prevR), `${gait}#${step}`).toBeLessThan(0.22);
          expect(Math.abs(rig.body.position.y - prevBodyY), `${gait}#${step}`).toBeLessThan(0.025);
          prevL = rig.legL.quaternion.clone();
          prevR = rig.legR.quaternion.clone();
          prevBodyY = rig.body.position.y;
        }
      }

      // Shortest-arc upperAimYawOffset wrap across ±pi should never spin 340 degrees through 0.
      rig.snapPose({ timeSec: 10, dtSec: 0, stance: 'long_rifle', gait: 'run_normal', upperAimYawOffset: 3.02 });
      const beforeWrap = rig.body.quaternion.clone();
      rig.updateLayered({ timeSec: 10 + dt, dtSec: dt, stance: 'long_rifle', gait: 'run_normal', upperAimYawOffset: -3.02 });
      expect(rig.body.quaternion.angleTo(beforeWrap)).toBeLessThan(0.12);
    } finally {
      rig.dispose();
    }
  });

  it('links all five pixel faces to the pose, control state or explicit replay override', () => {
    const rig = createFamilyRig('kimi');
    for (const [style, face] of [['recall_and_taunt','happy'],['airborne_tumble','dizzy'],['slash_heavy','fierce'],['card_flick','tight']] as const) {
      rig.snapPose({ ...base,binding:{style},progress:.5 });
      expect(visibleFace(rig)).toEqual([face]);
    }
    rig.snapPose(base);
    expect(visibleFace(rig)).toEqual(['open']);
    rig.snapPose({ ...base,gait:'airborne_float' });
    expect(visibleFace(rig)).toEqual(['dizzy']);
    rig.snapPose({ ...base,binding:{ style:'leap_slam' },progress:.5,face:'happy' });
    expect(visibleFace(rig)).toEqual(['happy']);
    rig.dispose();
  });
});
