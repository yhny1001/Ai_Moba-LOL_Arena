import { HERO_STATUS_BITS as B, ECONOMY_SAMPLE_INTERVAL_TICKS, FAMILY_IDS, REPLAY_FRAME_ENCODING_V2, RIFT_MAP_ID, SEAT_IDS, encodeReplayChunk } from '@arena/protocol';
import type { HighlightMarker, MatchReplayPackage, ReplayEvent, ReplayFrameChange, ReplayFrameChunk, ReplayFrameState, SeatId, Side } from '@arena/protocol';
import { bySeat, headingFromDelta } from './entities.js';
import type { Hero, Monster, Unit } from './entities.js';
import { clampGeometry } from './skills.js';
import type { Field } from './skills.js';
import type { RiftWorld } from './world.js';
import { coordinate, distance2 } from './navigation.js';
import { CombatLog } from './contributions.js';

type EntitySpec = MatchReplayPackage['entities'][number];
const visibleMarks = ['essence_flux', 'explosive_charge', 'concussive_blows', 'sejuani_frost', 'icebreaker', 'frost_armor', 'blight', 'denting_blows'] as const;
function fieldHeading(field: Field): number {
  const dir = field.velocity.x || field.velocity.y ? field.velocity : field.geometry.shape === 'line' ? field.geometry.direction : null;
  return dir && (dir.x || dir.y) ? headingFromDelta(dir.x, dir.y) : 0;
}
function statusBits(h: Hero, t: number) {
  if (h.hp <= 0) return 0;
  let bits = 0;
  if (h.suppressed > t) bits |= B.SUPPRESSED;
  if (h.airborneUntil > t) bits |= B.AIRBORNE;
  if (h.polymorphed > t) bits |= B.POLYMORPHED;
  if (h.stunned > t) bits |= B.STUNNED;
  if (h.rooted > t) bits |= B.ROOTED;
  if (h.silenced > t) bits |= B.SILENCED;
  if (h.blinded > t) bits |= B.BLINDED;
  if ((h.nearsightUntil ?? 0) > t) bits |= B.NEARSIGHTED;
  if (h.burns.some(b => b.ignite && b.remaining > 0)) bits |= B.IGNITED;
  if (h.exhaust > t) bits |= B.EXHAUSTED;
  if (h.ghostUntil > t) bits |= B.GHOSTED;
  if (h.grievous > t) bits |= B.GRIEVOUS;
  if (h.redBuff > t) bits |= B.RED_BUFF;
  if (h.blueBuff > t) bits |= B.BLUE_BUFF;
  if (h.keystone === 'conqueror' && h.rune && h.rune.stacks >= 12 && h.rune.stacksUntil > t) bits |= B.CONQUEROR_MAX;
  if (h.runeFx && h.runeFx.boneUntil > t && h.runeFx.boneHits > 0) bits |= B.BONE_PLATING;
  if (h.teleportAt > t) bits |= B.TELEPORTING;
  if (h.spec.slug === 'nunu' && h.skills.W.stage && (h.skills.W.activeUntil ?? 0) > t) bits |= B.ROLLING_SNOWBALL;
  if (h.taunted > t) bits |= h.tauntMode === 'charm' ? B.CHARMED : h.tauntMode === 'fear' ? B.FEARED : h.tauntMode === 'berserk' ? B.BERSERK : B.TAUNTED;
  for (const key in h.marks) if (/sleep/i.test(key) && h.marks[key]!.expiresTick > t) bits |= B.SLEEPING;
  return bits;
}
export class Recorder {
  readonly entities: EntitySpec[] = [];
  readonly chunks: ReplayFrameChunk[] = [];
  readonly economy: MatchReplayPackage['economySamples'][number][] = [];
  readonly aces = new Set<string>();
  private indices = new Map<string, number>();
  private last = new Map<number, ReplayFrameState>();
  private frames: ReplayFrameChange[][] = [];
  private readonly lastStatusBits = new Int32Array(10);
  private readonly lastMarks: (Record<string, number> | undefined)[] = [];
  private readonly tasteKeys: string[];
  private start = 0;
  readonly combat?: CombatLog;
  constructor(private readonly w: RiftWorld) {
    if (w.lolRules) this.combat = new CombatLog();
    this.tasteKeys = w.heroList.filter(h => h.spec.slug === 'tahm_kench').map(h => 'taste_' + h.seatId);
  }
  recordDragonElement(m: Monster) {
    if (!m.element) return;
    const i = this.remember(m), spec = this.entities[i]!;
    if (spec.kind !== 'monster' || spec.elementHistory?.at(-1)?.element === m.element) return;
    this.entities[i] = { ...spec, elementHistory: [...spec.elementHistory ?? [], { tick: this.w.tick, element: m.element }] };
  }
  recordMonsterHealth(m: Monster) {
    const i = this.remember(m), spec = this.entities[i]!;
    if (spec.kind !== 'monster' || spec.healthGrowth?.at(-1)?.maxHp === m.maxHp) return;
    this.entities[i] = { ...spec, healthGrowth: [...spec.healthGrowth ?? [], { tick: this.w.tick, maxHp: m.maxHp }] };
  }
  private spec(u: Unit | Field): EntitySpec {
    if (!('type' in u)) {
      const impact = u.token ?? u.zone?.token;
      const cast = impact?.credit ?? impact;
      return { id: u.id, kind: 'skillshot', owner: u.owner.seatId, primitiveId: u.primitiveId, geometry: clampGeometry(u.geometry),
        ...(cast?.slot && cast.castTick !== undefined && cast.caster === u.owner && {
          sourceCast: { slot: cast.slot, tick: cast.castTick, ...(u.primitiveId === 'P04' && { impactTick: u.impact }) },
        }) };
    }
    switch (u.type) {
      case 'hero': return { id: u.id, kind: 'hero', seatId: u.seatId };
      case 'structure': return { id: u.id, kind: 'structure' };
      case 'minion': return { id: u.id, kind: 'minion', side: u.side, lane: u.lane, minionKind: u.kind, ...(u.spellShardCarrier && { spellShardCarrier: true }) };
      case 'monster': return { id: u.id, kind: 'monster', monsterKind: u.kind, campId: u.id };
      case 'ward': return u.kind === 'beacon' ? { id: u.id, kind: 'summon', summonKind: 'beacon', owner: u.owner.seatId } :
        { id: u.id, kind: 'ward', owner: u.owner.seatId };
      case 'summon': return { id: u.id, kind: 'summon', owner: u.owner.seatId, ...(u.variant && { variant: u.variant }), ...(u.effectRadius && { radius: u.effectRadius }), summonKind: u.kind === 'herald' ? 'herald' : u.kind === 'pet' || u.kind === 'turret' ? 'turret' : 'beacon' };
    }
  }
  // Some missiles impact during their launch tick and never reach an end-of-tick keyframe.
  remember(u: Unit | Field) {
    let index = this.indices.get(u.id);
    if (index === undefined) { index = this.entities.length; this.entities.push(this.spec(u)); this.indices.set(u.id, index); }
    return index;
  }
  capture() {
    const w = this.w, t = w.tick;
    this.combat?.capture(t);
    if (!this.frames.length) { this.start = t; this.last.clear(); }
    const next = new Map<number, ReplayFrameState>(), changes: ReplayFrameChange[] = [];
    const capture = (u: Unit | Field) => {
      const index = this.remember(u);
      const h = 'type' in u && u.type === 'hero' ? u : null;
      const state: ReplayFrameState = { x: coordinate(u.position.x), y: coordinate(u.position.y), hp: 'hp' in u ? u.hp : 1, mana: h?.mana ?? 0,
        shield: h?.shield ?? ('petShield' in u && u.petShield && u.petShield.expires > t ? u.petShield.amount : 0),
        headingDeg: 'heading' in u ? u.heading : fieldHeading(u),
        pose: h ? !h.hp ? 'dead' : h.airborneUntil > t || h.stunned > t || h.stasis > t ? 'stunned' : h.recallAt ? 'recall' : h.teleportAt || h.charge ? 'channel' : h.pose : 'pose' in u ? u.pose : 'move' };
      const prev = this.last.get(index); next.set(index, state);
      if (!prev) changes.push({ kind: 'spawn', entity: index, state });
      else {
        const diff: { -readonly [K in keyof ReplayFrameState]?: ReplayFrameState[K] } = {};
        let changed = false;
        for (const key of ['x','y','hp','mana','shield','headingDeg'] as const) if (state[key] !== prev[key]) { diff[key] = state[key]; changed = true; }
        if (prev.pose !== state.pose) { diff.pose = state.pose; changed = true; }
        if (changed) changes.push({ kind: 'update', entity: index, state: diff });
      }
    };
    const captive = w.heroList.find(h => h.dash?.captive && h.dash.captive.suppressed > t)?.dash?.captive;
    for (const h of w.heroList) {
      capture(h);
      const bits = statusBits(h, t);
      // The economy snapshots are ten seconds apart. Short-lived marks need the exact change tick.
      const prior = this.lastMarks[h.index];
      let changed = this.lastStatusBits[h.index] !== bits;
      let markStacks: Record<string, number> | undefined;
      for (const name of visibleMarks) {
        const mark = h.marks[name];
        if (h.hp && mark && mark.expiresTick > t) (markStacks ??= {})[name] = mark.stacks;
      }
      if (h.hp) {
        for (const key of this.tasteKeys) {
          const taste = h.marks[key];
          if (taste && taste.expiresTick > t) (markStacks ??= {}).taste = taste.stacks;
        }
        if (h === captive) (markStacks ??= {}).carried_by_sett = 1;
        if (h.stacks.mortal_will) (markStacks ??= {}).mortal_will = h.stacks.mortal_will;
        if (h.stacks.pyromania) (markStacks ??= {}).pyromania = h.stacks.pyromania;
        if (h.stacks.clean_cuts) (markStacks ??= {}).clean_cuts = h.stacks.clean_cuts;
        if (h.spec.slug === 'sett' && h.skills.W.rank)
          (markStacks ??= {}).grit_percent = Math.min(100, Math.round(200 * (h.stacks.grit ?? 0) / h.maxHp));
      }
      if (prior || markStacks) {
        for (const key in prior) if (prior[key] !== markStacks?.[key]) changed = true;
        for (const key in markStacks) if (markStacks[key] !== prior?.[key]) changed = true;
      }
      if (w.recorder && changed) {
        this.lastStatusBits[h.index] = bits;
        this.lastMarks[h.index] = markStacks;
        const source = h.taunted > t ? h.tauntSource : bits & B.IGNITED ? h.burns.find(b => b.ignite && b.remaining > 0)?.source : null;
        w.emitVisual({ kind: 'hero_status', seatId: h.seatId, tick: t, position: h.position, bits,
          ...(source && { sourceSeat: source.seatId }), ...(markStacks && { markStacks }) });
      }
    }
    for (const u of w.structures) capture(u);
    // A replay ending before 8:00 still identifies its pit schedule. Keep heroes and structures first.
    if (t === 0) {
      for (const m of w.pitMonsters) this.remember(m);
      if (w.lolRules) for (const monster of w.monsters) {
        if (monster.kind === 'elemental_dragon') this.recordDragonElement(monster);
      }
    }
    for (const u of w.monsters) if (u.hp) capture(u);
    for (const u of w.minions) if (u.hp) capture(u);
    for (const u of w.deployables) if (u.hp) capture(u);
    for (const group of [w.skills.missiles, w.skills.fields, w.skills.barriers]) for (const f of group) capture(f);
    for (const i of this.last.keys()) if (!next.has(i)) changes.push({ kind: 'remove', entity: i });
    changes.sort((a, b) => a.entity - b.entity); this.last = next; this.frames.push(changes);
    if (this.frames.length === 400) { this.chunks.push(encodeReplayChunk(this.start, this.frames, REPLAY_FRAME_ENCODING_V2)); this.frames = []; }
    if (w.winner || t % ECONOMY_SAMPLE_INTERVAL_TICKS === 0) {
      let goldDiff = 0, experienceDiff = 0;
      for (const h of w.heroList) {
        const sign = h.side === 'blue' ? 1 : -1; goldDiff += sign * h.earned; experienceDiff += sign * h.experience;
        w.emit({ kind: 'hero_stats', tick: t, position: h.position, seatId: h.seatId, level: h.level, cs: h.cs, gold: h.gold,
          earned: h.earned, damageDealt: h.damageDealt, jungleCs: h.jungleCs, visionScore: h.visionScore,
          experience: h.experience, maxHp: h.maxHp, maxMana: h.maxMana, skills: { Q: { ...h.skills.Q }, W: { ...h.skills.W }, E: { ...h.skills.E }, R: { ...h.skills.R } },
          inventory: h.inventory.map(s => s && { ...s }), summonerCooldownTicks: [h.summoners[0].cooldownTicks, h.summoners[1].cooldownTicks],
          respawnTicksRemaining: Math.max(0, h.respawnAt - t), ...(h.fuelUsed !== undefined && {fuelUsed:h.fuelUsed}) });
      }
      if (t % ECONOMY_SAMPLE_INTERVAL_TICKS === 0) this.economy.push({ tick: t, goldDiff, experienceDiff });
    }
  }
  build(winner: Side): MatchReplayPackage {
    const w = this.w, r = w.request;
    const chunks = this.frames.length ? [...this.chunks, encodeReplayChunk(this.start, this.frames, REPLAY_FRAME_ENCODING_V2)] : [...this.chunks];
    const roster = bySeat((id) => {
      const h = w.heroes[id], trainingSeat = h.bill.trainingSeat, participant = r.participants?.[id];
      return { family: participant?.family ?? FAMILY_IDS[SEAT_IDS.indexOf(trainingSeat)]!, modelId: participant?.modelId ?? 'unreported',
        workspaceVersion: h.bill.version, championId: h.spec.slug };
    });
    return { header: { version: 1, mapId: RIFT_MAP_ID, tickRateHz: 20, matchId: r.matchId, seed: w.rng.seed.toString(),
      ...(w.lolRules && { combatTelemetryVersion: 1 as const, s16RulesVersion: 2 as const }),
      catalogVersion: r.catalogVersion ?? 'embedded', ...(r.seriesId && { seriesId: r.seriesId }), durationTicks: w.tick, winner, roster,
      draft: r.draft, playbooks: r.playbooks }, entities: this.entities.slice(), frames: { encoding: REPLAY_FRAME_ENCODING_V2, chunks },
      ...(this.combat && { contributions: this.combat.entries.map(e => ({ ...e })) }),
      events: w.events.slice(), economySamples: this.economy.slice(), highlights: this.highlights(w.events) };
  }
  private highlights(events: readonly ReplayEvent[]): HighlightMarker[] {
    const result: HighlightMarker[] = [], lastKill = new Map<SeatId, number>();
    const recent: Extract<ReplayEvent, { kind: 'kill' }>[] = [];
    let first = true, voidgrubCount = 0;
    const lastContractBySide = { blue: -1000, red: -1000 };
    for (const e of events) {
      const add = (kind: HighlightMarker['kind'], focusSeats: SeatId[] = []) => result.push({ kind, tick: e.tick,
        startTick: Math.max(0, e.tick - 80), endTick: Math.min(this.w.tick, e.tick + 60), position: e.position, focusSeats: [...new Set(focusSeats)] });
      if (e.kind === 'kill') {
        const focus = [...(e.killer ? [e.killer] : []), e.victim, ...e.assists];
        if (first && e.killer) { add('first_blood', focus); first = false; }
        lastKill.delete(e.victim);
        if (e.killer && !e.assists.length) add('solo_kill', focus);
        if (e.killer && e.tick - (lastKill.get(e.killer) ?? -1000) <= 200) add('multi_kill', focus);
        if (e.killer) lastKill.set(e.killer, e.tick);
        recent.push(e); while (recent.length && e.tick - recent[0]!.tick > 160) recent.shift();
        const fight = recent.filter(k => distance2(k.position, e.position) <= 2200 ** 2);
        if (fight.length >= 3) {
          const participants = [...new Set(fight.flatMap(k => [k.victim, ...k.assists, ...(k.killer ? [k.killer] : [])]))];
          if (participants.length >= 4) add('teamfight', participants);
        }
        if (this.aces.has(e.tick + '-' + e.victim)) add('ace', focus);
      } else if (e.kind === 'structure_destroyed' && this.w.structures.find(s => s.id === e.structureId)?.kind === 'turret') add('tower');
      else if (e.kind === 'epic_objective') {
        if (e.monster === 'baron') add('baron', [e.slayer]);
        else if (e.monster === 'elemental_dragon' || e.monster === 'elder_dragon') add('dragon', [e.slayer]);
        else if (e.monster === 'voidgrubs') {
          voidgrubCount++;
          if (voidgrubCount >= 3) add('dragon', [e.slayer]);
        }
        if (e.stolen) add('steal', [e.slayer]);
      } else if (e.kind === 'contract_locked') {
        const side = e.contract.initiator[0] === 'B' ? 'blue' : 'red';
        if (e.tick - lastContractBySide[side] >= 240) {
          lastContractBySide[side] = e.tick;
          add('contract', [e.contract.initiator, ...e.contract.responses.map(a => a.seatId)]);
        }
      }
    }
    return result;
  }
}

