import type { ChampionProfile } from '../data/champion-profile.js';
import { HERO_STATUS_BITS, SEAT_IDS, RANGED_ATTACK_MIN_RANGE, RIFT_MAP_SPEC, SKILL_SLOTS, type ReplayEvent, type SeatId, type Vec2 } from '@arena/protocol';
import { latest, type ReplayIndex } from '../services/replayIndex.js';
import type { ArenaAudio, BroadcastAudioTrack, MatchPhase } from './audio.js';
import { combatProcSounds, summonerSound, type CombatCue, type CombatSpatial } from './audioContracts.js';
import type { StageFrame } from './battlefield.js';
import { summonerSpell } from './combatCues.js';
import { HITSTOP_MS, type BroadcastClock, type HitstopMark } from './timeline.js';

import { signatureForCast } from './signatureVfx.js';
import { castAnchor, castMaterial, condemnAt, missileBindings, skillSlot, stageOfCast } from './skillPresentation.js';
import { markKind } from './worldLabels.js';

type AudioFrame = Pick<StageFrame, 'projectViewport' | 'cameraDist' | 'cameraMode' | 'viewportCombatHeat' | 'impacts' | 'transitions'>;
type Cast = Extract<ReplayEvent, { kind: 'cast' }>;
const structureKinds = new Map(RIFT_MAP_SPEC.structures.map(s => [s.id, s.kind]));
const transitionCues = { stun: 'stun_proc', shield: 'shield_proc', nexus_shatter: 'nexus_explode', last_hit: 'gold_coin' } as const;

const phaseTicks = new WeakMap<ReplayIndex, { mid: number; late: number }>();
export function matchPhaseAt(index: ReplayIndex, tick: number): MatchPhase {
  let starts = phaseTicks.get(index);
  if (!starts) {
    const epic = index.objectives.find(e => e.monster === 'baron' || e.monster === 'elder_dragon');
    let mid = Math.min(14_400, index.riftChange?.tick ?? Infinity);
    let late = Math.min(26_400, epic?.tick ?? Infinity);
    const turretsDown = new Set<string>();
    for (const event of index.structures) {
      if (event.kind !== 'structure_destroyed') continue;
      const kind = structureKinds.get(event.structureId);
      if (kind === 'inhibitor') { late = Math.min(late, event.tick); break; }
      if (kind === 'turret') {
        turretsDown.add(event.structureId);
        if (turretsDown.size === 2) mid = Math.min(mid, event.tick);
      }
    }
    starts = { mid, late };
    phaseTicks.set(index, starts);
  }
  return tick >= starts.late ? 'late' : tick >= starts.mid ? 'mid' : 'early';
}

function castCue(event: Cast, index: ReplayIndex, champion: ChampionProfile): CombatCue | undefined {
  const slot = skillSlot(event.slot);
  if (slot) {
    const skill = champion.kit[slot],
      theme = skill.vfxTheme ?? champion.vfxTheme;
    const signature = signatureForCast(champion, slot, stageOfCast(index, event, skill));
    if (signature) return `sig_${signature}`;
    if (theme) return `cast_${theme}`;
  }
  switch (event.slot) {
    case 'AA':
      return champion.baseStats.attackRange < RANGED_ATTACK_MIN_RANGE ? 'aa_melee' : 'aa_ranged';
    case 'Q':
    case 'W':
    case 'E':
      return 'skill_cast';
    case 'R':
      return 'ult_cast';
    case 'SUMMONER_1':
    case 'SUMMONER_2': {
      const spell = summonerSpell(index, event)!;
      return summonerSound(spell);
    }
    case 'ITEM_ACTIVE':
      switch (event.itemId) {
        case 'zhonya_hourglass':
          return 'missile_parry';
        case 'redemption':
          return 'heal_proc';
        case 'locket':
        case 'gargoyle_plate':
          return 'shield_proc';
        case 'quicksilver_sash':
        case 'mercurial_scimitar':
        case 'mikaels_blessing':
          return 'summoner_cleanse';
        case 'hextech_rocketbelt':
          return 'cast_clockwork_tech';
        case 'hextech_gunblade':
          return 'cast_lightning_arc';
        case 'stridebreaker':
          return 'cast_frost_shard';
        case 'ravenous_hydra':
          return 'cast_heavy_blood';
        case 'titanic_hydra':
          return 'cast_stone_quake';
        case 'profane_hydra':
        case 'ghostblade':
          return 'cast_shadow_blade';
        case 'shurelyas_battlesong':
          return 'cast_holy_bloom';
        case 'actualizer':
          return 'cast_arcane_beam';
        default:
          return undefined;
      }
  }
}
export function combatSpatial(view: AudioFrame, position: Vec2): CombatSpatial {
  const { ndcX, ndcY, inFront } = view.projectViewport(position);
  return { ndcX, ndcY, inFront, cameraDist: view.cameraDist, cameraMode: view.cameraMode };
}

export function forEachCombatCue(
  index: ReplayIndex,
  champions: Readonly<Record<SeatId, ChampionProfile>>,
  from: number,
  to: number,
  view: AudioFrame,
  emit: (cue: CombatCue, spatial: CombatSpatial, tick: number) => void,
) {
  const play = (cue: CombatCue, position: Vec2, tick: number) => emit(cue, combatSpatial(view, position), tick);
  if (to <= from) return;
  const start = Math.floor(from) + 1;
  let areaCasts: Set<string> | undefined;
  for (const event of index.window(index.combatProcs, start, to)) {
    const cue = combatProcSounds[event.proc];
    if (!cue) continue;
    if (event.proc === 'arcane_comet' || event.proc === 'aftershock_burst') {
      // The first event locates the blast. Each following target carries its own damage number.
      const key = event.tick + '/' + event.sourceSeat + '/' + event.proc;
      areaCasts ??= new Set();
      if (areaCasts.has(key)) continue;
      areaCasts.add(key);
    }
    play(cue, event.position, event.tick);
  }
  for (const seat of SEAT_IDS) {
    const rows = index.statuses[seat];
    const changes = index.window(rows, start, to);
    if (!changes.length) continue;
    let previous = latest(rows, from)?.bits ?? 0;
    for (const event of changes) {
      if ((event.bits & HERO_STATUS_BITS.CHARMED) && !(previous & HERO_STATUS_BITS.CHARMED))
        play('charm_proc', event.position, event.tick);
      previous = event.bits;
    }
  }
  const bindings = missileBindings(index, champions);
  const contacts = new Set<string>();
  for (const event of index.window(index.directorEvents, Math.floor(from) + 1, to)) {
    if (event.kind === 'cast') {
      const cue = castCue(event, index, champions[event.seatId]);
      if (cue) play(cue, cue === 'sig_orianna_vortex' ? castAnchor(index, event, true) : event.position, event.tick);
    } else if (event.kind === 'missile_blocked') {
      play('missile_parry', event.position, event.tick);
    } else if (event.kind === 'missile_hit') {
      const shot = bindings.missiles.get(event.missileId);
      const theme = shot?.skill?.vfxTheme ?? (shot && champions[shot.seat].vfxTheme);
      play(theme ? `hit_${theme}` : 'skill_hit', event.position, event.tick);
      contacts.add(event.tick + '/' + event.targetId);
    } else if (event.kind === 'mark_proc') {
      const kind = markKind(champions[event.sourceSeat], event.markId);
      play(
        kind === 'silver' ? 'sig_vayne_silver' : kind === 'death' ? 'sig_zed_detonate' : 'mark_impact',
        event.position,
        event.tick,
      );
    } else if (event.kind === 'kill' && event.killer) {
      play('kill_drop', event.position, event.tick);
      play('gold_coin', event.position, event.tick);
    } else if (event.kind === 'structure_destroyed' && structureKinds.get(event.structureId) === 'turret')
      play('turret_fall', event.position, event.tick);
  }
  for (const hit of view.impacts) {
    if (hit.tick <= from || hit.tick > to) continue;
    if (hit.tower) {
      if (hit.towerLock) play('turret_lock', hit.position, hit.tick);
      play('turret_shot', hit.tower, hit.tick);
    }
    if (contacts.has(hit.tick + '/' + index.replay.entities[hit.entity]?.id)) continue;
    const theme = castMaterial(champions, hit.cast);
    if (theme && hit.damage > 0) play(`hit_${theme}`, hit.position, hit.tick);
    else if (hit.damage >= hit.maxHp * 0.18 || hit.damage >= 260)
      play(hit.ultimate ? 'ult_impact' : 'crit_impact', hit.position, hit.tick);
    else if (hit.skillHit) play('skill_hit', hit.position, hit.tick);
    if (hit.heal >= hit.maxHp * 0.08) play('heal_proc', hit.position, hit.tick);
  }
  for (const change of view.transitions) {
    if (change.tick > from && change.tick <= to) {
      const wall = change.kind === 'stun' && condemnAt(index, champions, change.tick, change.position);
      play(wall ? 'sig_vayne_wall' : transitionCues[change.kind], change.position, change.tick);
    }
  }
}
export function forEachHitstopCue(index: ReplayIndex, marks: readonly HitstopMark[], from: number, to: number,
  view: AudioFrame, emit: (spatial: CombatSpatial, tick: number, hasKill: boolean) => void) {
  for (const mark of index.window(marks, Math.floor(from) + 1, to))
    emit(combatSpatial(view, mark.position), mark.tick, index.window(index.kills, mark.tick, mark.tick).some(k => k.killer));
}

export class StageAudioBridge {
  constructor(
    private readonly index: ReplayIndex,
    private readonly champions: Readonly<Record<SeatId, ChampionProfile>>,
    private readonly sound: Pick<ArenaAudio, 'muted' | 'playGlobal' | 'playCombat' | 'triggerHitstopDuck' | 'setTeamfightIntensity' | 'setRiftElement'>
      & Partial<Pick<ArenaAudio, 'setMatchPhase' | 'prepareCombat'>>,
    private readonly track: BroadcastAudioTrack,
  ) {
    const cues = new Set<CombatCue>();
    for (const seat of Object.values(index.replay.header.draft.assignments)) {
      for (const spell of seat.summonerSpells) {
        cues.add(summonerSound(spell));
        if (spell === 'ignite') cues.add('ignite_tick');
        if (spell === 'teleport') cues.add('teleport_land');
      }
      const keystone = seat.runes?.keystone ?? seat.keystone;
      for (const rune of [keystone, ...(seat.runes?.primary ?? []), ...(seat.runes?.secondary ?? [])]) {
        const proc = rune === 'aftershock' ? 'aftershock_burst' : rune;
        if (proc && Object.hasOwn(combatProcSounds, proc)) {
          const cue = combatProcSounds[proc as keyof typeof combatProcSounds];
          if (cue) cues.add(cue);
        }
      }
    }
    for (const hero of Object.values(champions)) {
      for (const slot of SKILL_SLOTS) {
        const id = signatureForCast(hero, slot, 2);
        if (id) cues.add(`sig_${id}`);
      }
    }
    sound.prepareCombat?.([...cues]);
  }

  advance(from: number, to: number, view: AudioFrame | undefined, clock: BroadcastClock, scrubbing: boolean, now: number) {
    const { index, sound } = this;
    const change = index.riftChange;
    sound.setRiftElement(change && to >= change.tick ? change.riftElement : undefined);
    sound.setMatchPhase?.(matchPhaseAt(index, to));
    if (!clock.playing && to === from) return;
    sound.setTeamfightIntensity(view?.viewportCombatHeat ?? 0);
    if (sound.muted || scrubbing || !(clock.speed > 0 && clock.speed < 8 && to > from && to - from <= 12)) return;
    this.track.advanceDetailed(from, to, clock.speed, now, cue => sound.playGlobal(cue));
    if (!view) return;

    forEachCombatCue(index, this.champions, from, to, view, (cue, position) => sound.playCombat(cue, position));
    if (clock.cinematic) forEachHitstopCue(index, clock.highlights, from, to, view, (spatial, _tick, hasKill) => {
      if (!hasKill) sound.playCombat('kill_drop', spatial);
      sound.triggerHitstopDuck(HITSTOP_MS, spatial);
    });
  }
}
