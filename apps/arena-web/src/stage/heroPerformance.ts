import type { ChampionProfile } from '../data/champion-profile.js';
import {
  AfterimageGhostPool,
  attachHeroGear,
  type FamilyRig,
  type HeroGearKind,
  WeaponTrailRibbon,
} from '@arena/voxkit';
import { type SeatId } from '@arena/protocol';
import { type Scene, Vector3 } from 'three';
import { championKey } from '../data/catalog.js';
import type { ReplayIndex } from '../services/replayIndex.js';
import { layeredChampion, stageOfCast } from './skillPresentation.js';
import type { PoseTimeline } from './timeline.js';

function gearTimeline(index: ReplayIndex, id: SeatId, hero: ChampionProfile) {
  const key = championKey(hero),
    events = new Map<HeroGearKind, { tick: number; delta: number }[]>();
  const cue = (kind: HeroGearKind, tick: number, delta: number) => {
    const rows = events.get(kind) ?? [];
    rows.push({ tick, delta });
    events.set(kind, rows);
  };
  const span = (kind: HeroGearKind, start: number, end: number) => {
    cue(kind, start, 1);
    if (Number.isFinite(end)) cue(kind, end, -1);
  };
  const forms = new Map<string, HeroGearKind>();
  for (const e of index.transforms[id]) {
    if (
      e.formId === 'swallowed' ||
      e.formId === 'fate_call' ||
      e.formId === 'death_defied' ||
      e.formId === 'zhonya_stasis' ||
      e.formId === 'eggnivia' ||
      e.formId === 'zac_rebirth' ||
      e.formId === 'glory_in_death' ||
      e.formId === 'icathian_surprise'
    )
      continue;
    const name = e.gear?.id ?? hero.transformGear?.id ?? e.formId;
    const kind: HeroGearKind | undefined =
      name === 'celestial_wings' || name === 'dragon_flame_crest' || name === 'void_empress_mantle' ||
      name === 'starforger_orbit' || name === 'transcendent_halo' ? name :
      /blood_wings|aatrox_wings|world_ender/.test(name) || key === 'aatrox'
        ? 'aatrox_wings'
        : key === 'nasus' || key === 'renekton' || name === 'titan_aura'
          ? 'titan_aura'
          : name === 'wind_shield' || key === 'yasuo'
            ? 'wind_shield'
            : name === 'blood_rage' || key === 'darius'
              ? 'blood_rage'
              : undefined;
    if (e.active && kind && !forms.has(e.formId)) {
      forms.set(e.formId, kind);
      cue(kind, e.tick, 1);
    } else if (!e.active && forms.has(e.formId)) {
      cue(forms.get(e.formId)!, e.tick, -1);
      forms.delete(e.formId);
    }
  }
  if (key === 'taric' || key === 'zaahen')
    for (const cast of index.casts[id]) {
      if (cast.slot !== 'R') continue;
      if (key === 'taric') span('transcendent_halo', cast.tick + 50, cast.tick + 100);
      else span('celestial_wings', cast.tick, cast.tick + 25);
    }
  if (key === 'darius')
    for (const proc of index.procs) {
      if (proc.sourceSeat !== id || proc.stacks < 5) continue;
      const passive = hero.kit.passive.effect;
      const duration =
        passive?.kind === 'primitive' && passive.primitive.id === 'P22' ? passive.primitive.durationTicks : 100;
      span('blood_rage', proc.tick, proc.tick + duration);
    }
  if (key === 'yasuo') {
    const cycle = hero.kit.Q.primitives.find((p) => p.id === 'P24');
    if (cycle)
      for (const c of index.casts[id]) {
        if (c.slot === 'Q' && stageOfCast(index, c, hero.kit.Q) === 1) {
          const next = index.window(index.casts[id], c.tick + 1, c.tick + cycle.resetTicks).find((e) => e.slot === 'Q');
          span('wind_shield', c.tick, next?.tick ?? c.tick + cycle.resetTicks);
        }
      }
    const stats = index.stats[id];
    for (const [i, s] of stats.entries())
      if (s.skills.Q.stage === 2)
        span(
          'wind_shield',
          s.tick,
          Math.min(stats[i + 1]?.tick ?? Infinity, s.skills.Q.recastUntil ?? s.tick + (cycle?.resetTicks ?? 60)),
        );
  }
  for (const e of index.emotes[id]) if (e.emote !== 'recall') span('mastery_badge', e.tick, e.tick + 30);
  if (layeredChampion(hero))
    for (const k of index.kills) if (k.killer === id) span('mastery_badge', k.tick, k.tick + 28);
  return events;
}

/** Each rig owns its gear. Spatial histories belong to the scene and are cleared even for culled actors. */
export class HeroPerformance {
  private ribbon?: WeaponTrailRibbon;
  private ghosts?: AfterimageGhostPool;
  private lastGhost = -Infinity;
  private previous?: number;
  private appliedRecoil = 0;
  private lastPosition = new Vector3();
  private destination = new Vector3();
  constructor(
    private rig: FamilyRig,
    private scene: Scene,
    index: ReplayIndex,
    seat: SeatId,
    hero: ChampionProfile,
  ) {
    for (const [kind, rows] of gearTimeline(index, seat, hero)) {
      const gear = attachHeroGear(rig, kind);
      let weight = 0;
      for (const row of rows.sort((a, b) => a.tick - b.tick || b.delta - a.delta)) {
        weight += row.delta;
        gear.setActive(weight > 0, row.tick / 20);
      }
      // Registering cues seeks to the last transition. Restore the opening
      // weight so shader preparation also sees the translucent entrance.
      gear.update(0);
      gear.setOwnerOpacity(1);
    }
  }
  clear() {
    if (this.appliedRecoil) {
      this.rig.body.rotation.x += 0.24 * this.appliedRecoil;
      this.appliedRecoil = 0;
    }
    this.ribbon?.clear();
    this.ghosts?.clear();
    this.previous = undefined;
    this.lastGhost = -Infinity;
  }
  draw(action: NonNullable<ReturnType<PoseTimeline['layered']>>, jumped: boolean, visible: boolean) {
    const { input, lift, ghost } = action,
      t = input.timeSec,
      rig = this.rig;
    const snap = jumped || this.previous === undefined || t < this.previous || t - this.previous > 0.5;
    const elapsed = t - (this.previous ?? t);
    if (snap) this.appliedRecoil = 0;
    else if (this.appliedRecoil) {
      rig.body.rotation.x += 0.24 * this.appliedRecoil;
      this.appliedRecoil = 0;
    }
    const frame = snap ? rig.snapPose(input) : rig.updateLayered({ ...input, dtSec: elapsed });
    this.previous = t;
    const height = lift + frame.liftY;
    rig.root.position.y += height;
    const recoil = Math.min(1, Math.max(0, (action as { recoil?: number }).recoil ?? 0));
    if (recoil > 0) {
      rig.body.rotation.x -= 0.24 * recoil;
      const yaw = rig.root.rotation.y;
      rig.root.position.x -= Math.sin(yaw) * 0.032 * recoil;
      rig.root.position.z -= Math.cos(yaw) * 0.032 * recoil;
    }
    this.appliedRecoil = recoil;
    this.destination.copy(rig.root.position);
    const blink = !snap && (this.destination.x - this.lastPosition.x) ** 2 +
      (this.destination.z - this.lastPosition.z) ** 2 > 0.36 ** 2;
    if (snap || blink) this.ribbon?.clear();
    if (snap) {
      this.ghosts?.clear();
      this.lastGhost = -Infinity;
    }
    if (visible && frame.trailAlpha > 0 && !this.ribbon) {
      this.ribbon = new WeaponTrailRibbon();
      this.scene.add(this.ribbon.root);
    }
    if (this.ribbon && rig.equippedWeapon)
      this.ribbon.sampleWeapon(
        t,
        rig.equippedWeapon,
        visible ? frame : { ...frame, trailAlpha: 0 },
        input.binding?.hand === 'L' ? 'L' : 'R',
      );
    if (visible && ghost && !snap && (blink || t - this.lastGhost >= 1 / 30 - 1e-8)) {
      if (!this.ghosts) {
        this.ghosts = new AfterimageGhostPool(4, 0.16);
        this.scene.add(this.ghosts.root);
      }
      if (blink) {
        // A blink has no intermediate replay frames. Place its four silhouettes along the recorded displacement.
        for (let i = 0; i < 4; i++) {
          rig.root.position.lerpVectors(this.lastPosition, this.destination, i / 4);
          this.ghosts.capture(rig.root, t - elapsed * (1 - (i + 1) / 4), 0.22 + i * 0.055);
        }
        rig.root.position.copy(this.destination);
      } else this.ghosts.capture(rig.root, t);
      this.lastGhost = t;
    }
    this.ghosts?.update(t);
    this.lastPosition.copy(rig.root.position);
    return height;
  }
  dispose() {
    this.ribbon?.dispose();
    this.ghosts?.dispose();
  }
}
