import { ELEMENTAL_ZONES, RIFT_MAP_SPEC, SKILL_SLOTS, freezeData } from '@arena/protocol';
import type { CampIntel, CastSlot, EnemyScoreboardEntry, EntityId, HeroBuffState, ItemId, MonsterCampState, ObservedCastIntel, PlayerObservation, PublicEpicState, PublicTeamBuffSchema, RuneStates, SeatId, SelfHeroState, SenseIntel, SensePublic, Side, StructureState, SummonerSpell, TickContext, Vec2 } from '@arena/protocol';
import { bountyGold, smiteDamage } from './combat.js';
import { airborneTicks } from './displacement.js';
import { activeKit, hasMagazineMana, opposite } from './entities.js';
import type { Hero, Monster, Unit } from './entities.js';
import { cellOf, distance2, point, segmentDistance2 } from './navigation.js';
import { estimate, intercept } from './combat.js';
import { minorRuneStates } from './rune-effects.js';
import { scuttleZone } from './battlefield.js';
import { createShopHelper } from './shop.js';
import { clampGeometry } from './skills.js';
import type { RiftWorld } from './world.js';

type Sense = PlayerObservation['sense'];
// Only the engine's own fog-filtered data records are eligible for bulk projection.
const snapshots = new WeakSet<TickContext>();
export const isRiftTickContext = (value: TickContext) => snapshots.has(value);
// Share accessors across seats and matches. The backing world stays private and SDK keys stay enumerable.
const borrowedSeats = new WeakMap<object, { world: RiftWorld; hero: Hero; allies: Hero[] }>();
const noAcceptedCasts = Object.freeze([] as const);
function acceptedCasts(h: Hero, tick: number): PlayerObservation['acceptedCasts'] {
  if (!h.lolRules) return undefined;
  if (h.lastCast?.tick !== tick) return noAcceptedCasts;
  return Object.freeze(h.priorCast ? [h.priorCast.slot, h.lastCast.slot] : [h.lastCast.slot]);
}
const borrowedProperties = Object.getOwnPropertyDescriptors({
  get tick() { return borrowedSeats.get(this)!.world.tick; },
  get gameTimeSec() { return borrowedSeats.get(this)!.world.tick / 20; },
  get acceptedCasts() { const { world, hero } = borrowedSeats.get(this)!; return acceptedCasts(hero, world.tick); },
  get myHeroSpec() { return activeKit(borrowedSeats.get(this)!.hero); },
  playbook: null, nav: null,
  get self() { const { world, hero } = borrowedSeats.get(this)!; return world.fog.self(hero); },
  get sense() { const { world, hero } = borrowedSeats.get(this)!; return world.fog.senseFor(hero); },
  get comms() { const { world, hero } = borrowedSeats.get(this)!; return world.bus.view(hero); },
  get allies() {
    const { world, allies } = borrowedSeats.get(this)!, fog = world.fog;
    return [fog.self(allies[0]!), fog.self(allies[1]!), fog.self(allies[2]!), fog.self(allies[3]!)];
  },
  get shop() {
    const { world, hero } = borrowedSeats.get(this)!;
    return createShopHelper(world.fog.self(hero).inventory, hero.lolRules, hero.gold, hero.level, hero.spec.slug,
      !!(hero.runeFx?.runes.has('magical_footwear') && !hero.runeFx.footwearDone), hero.runeFx?.cashBack);
  },
  math: null,
});
const BLUE_FOUNTAIN_CENTER = RIFT_MAP_SPEC.bases.blue.fountain.center;
const RED_FOUNTAIN_CENTER = RIFT_MAP_SPEC.bases.red.fountain.center;
const noCompanions = Object.freeze([]);
function cloneMarks(marks: Hero['marks'], tick: number) {
  let keys: string[] | undefined;
  for (const key in marks) {
    if (marks[key]!.expiresTick > tick) (keys ??= []).push(key);
  }
  if (!keys) return undefined;
  if (keys.length > 1) keys.sort();
  const out: Record<string, Hero['marks'][string]> = {};
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    out[key] = { ...marks[key]! };
  }
  return out;
}
function cloneStacks(stacks: Hero['stacks']) {
  const out: Record<string, number> = {};
  for (const key in stacks) out[key] = stacks[key]!;
  return out;
}
function isEpicMonster(kind: Monster['kind']): boolean {
  return kind === 'herald' || kind === 'baron' || kind === 'elemental_dragon' || kind === 'elder_dragon' || kind === 'voidgrubs';
}
const NO_BUFFS = Object.freeze([] as HeroBuffState[]) as unknown as HeroBuffState[];
const NO_TEAM_BUFFS = Object.freeze([] as ReturnType<typeof PublicTeamBuffSchema.parse>[]) as unknown as ReturnType<typeof PublicTeamBuffSchema.parse>[];
const NO_INHIBITORS = Object.freeze([] as { id: EntityId; respawnTick: number }[]) as unknown as { id: EntityId; respawnTick: number }[];
const EMPTY_FEED = Object.freeze([] as const);
const EMPTY_RECORD = Object.freeze({});
type CampEntry = {
  state: 'unknown' | 'respawning' | 'empty';
  lastSeenAliveTick: number | null;
  respawnTick: number | null;
  firstSeenEmptyTick: number | null;
};
function heroBuffs(h: Hero, tick: number): HeroBuffState[] {
  if (h.hp <= 0 || (h.redBuff <= tick && h.blueBuff <= tick && h.baronBuff <= tick && h.elderBuff <= tick)) return NO_BUFFS;
  const out: HeroBuffState[] = [];
  if (h.redBuff > tick) out.push({ kind: 'red', remainingTicks: h.redBuff - tick });
  if (h.blueBuff > tick) out.push({ kind: 'blue', remainingTicks: h.blueBuff - tick });
  if (h.baronBuff > tick) out.push({ kind: 'baron', remainingTicks: h.baronBuff - tick });
  if (h.elderBuff > tick) out.push({ kind: 'elder', remainingTicks: h.elderBuff - tick });
  return out;
}
export class Fog {
  private readonly huntedTargets: Record<Side, Set<Unit>> = {blue: new Set(), red: new Set()};
  trackHunted(side: Side, target: Unit) {
    const targets = this.huntedTargets[side], mark = target.marks.hunted!;
    targets.add(target);
    this.w.later(mark.expiresTick - this.w.tick, () => {
      if (!target.marks.hunted || target.marks.hunted === mark || this.w.heroes[target.marks.hunted.sourceSeat].side !== side) targets.delete(target);
    });
  }
  private readonly seen = Array.from({ length: 10 }, () => ({ tick: -1, x: 0, y: 0, visible: false, source: null as Unit | null }));
  private readonly tab = Array.from({ length: 10 }, () => ({
    level: 1, cs: 0, lastSeenTick: null as number | null,
    inventory: [null, null, null, null, null, null] as (ItemId | null)[],
  }));
  private readonly killFeed: { tick: number; killer: SeatId | null; victim: SeatId; assists: SeatId[] }[] = [];
  private readonly structureFeed: { id: EntityId; side: Side; tick: number }[] = [];
  private readonly campIntel: Record<Side, Map<string, CampEntry>> = { blue: new Map(), red: new Map() };
  private readonly enemyCasts: Record<Side, Partial<Record<SeatId, { slot: CastSlot; tick: number; spell?: SummonerSpell }[]>>> = {
    blue: {}, red: {},
  };
  private fogDirty = true;
  private fogSeqHash = 0;
  private publicEventSeq = 0;
  private frozenKillFeed: SensePublic['killFeed'] = EMPTY_FEED as unknown as SensePublic['killFeed'];
  private frozenStructureFeed: SensePublic['structureFeed'] = EMPTY_FEED as unknown as SensePublic['structureFeed'];
  private cachedEpics: { sig: string; value: PublicEpicState[] } | undefined;
  private readonly regularCamps: Monster[] = [];
  private readonly regularEntries: { m: Monster; blue: CampEntry; red: CampEntry }[] = [];
  private readonly epicRefs: { dragon: Monster; elder: Monster; herald: Monster; baron: Monster; grubs: Monster[] };
  private readonly cachedPublic: Record<Side, { sig: string; value: SensePublic } | undefined> = { blue: undefined, red: undefined };
  private cachedSharedPublic: {
    sig: string;
    epics: PublicEpicState[];
    dragons: { blue: number; red: number };
    soul: SensePublic['soul'];
  } | undefined;
  private readonly intelDirty: Record<Side, boolean> = { blue: true, red: true };
  private readonly enemyCastsDirty: Record<Side, boolean> = { blue: true, red: true };
  private readonly cachedCamps: Record<Side, Record<EntityId, CampIntel> | undefined> = { blue: undefined, red: undefined };
  private readonly cachedEnemyCasts: Record<Side, SenseIntel['enemyCasts']> = { blue: EMPTY_RECORD, red: EMPTY_RECORD };
  private readonly hadAliveCamp: Record<Side, boolean> = { blue: false, red: false };
  private readonly prevVisAliveMask: Record<Side, number> = { blue: 0, red: 0 };
  private readonly cachedIntel: Record<Side, SenseIntel | undefined> = { blue: undefined, red: undefined };
  private generation = 0;
  private visibilityGeneration = 0;
  private senseBlue: Sense | undefined;
  private senseRed: Sense | undefined;
  private readonly selves = Array<SelfHeroState | undefined>(10);
  private readonly selfGeneration = new Int32Array(10).fill(-1);
  private readonly nav: Record<Side, TickContext['nav']>;
  constructor(private readonly w: RiftWorld) {
    const teamNav = (side: Side) => Object.freeze({
      isWalkable: (p: Vec2) => w.nav.forSide(side).isWalkable(p), isBrush: (p: Vec2) => this.knownBrush(side, p),
      findPath: (from: Vec2, to: Vec2) => w.nav.forSide(side).findPath(from, to, false),
    });
    this.nav = { blue: teamNav('blue'), red: teamNav('red') };
    for (const m of w.monsters) {
      if (isEpicMonster(m.kind)) continue;
      this.regularCamps.push(m);
      const blue: CampEntry = { state: 'unknown', lastSeenAliveTick: null, respawnTick: null, firstSeenEmptyTick: null };
      const red: CampEntry = { state: 'unknown', lastSeenAliveTick: null, respawnTick: null, firstSeenEmptyTick: null };
      this.campIntel.blue.set(m.id, blue);
      this.campIntel.red.set(m.id, red);
      this.regularEntries.push({ m, blue, red });
    }
    this.epicRefs = {
      dragon: w.monsters.find(m => m.kind === 'elemental_dragon')!,
      elder: w.monsters.find(m => m.kind === 'elder_dragon')!,
      herald: w.monsters.find(m => m.kind === 'herald')!,
      baron: w.monsters.find(m => m.kind === 'baron')!,
      grubs: w.monsters.filter(m => m.kind === 'voidgrubs'),
    };
  }
  private bumpFogHash(n: number) {
    this.fogSeqHash = Math.imul(this.fogSeqHash ^ n, 16777619);
    this.fogDirty = true;
  }
  private bumpFogLabel(s: string) {
    let h = Math.imul(this.fogSeqHash ^ s.length, 16777619);
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    this.fogSeqHash = h;
    this.fogDirty = true;
  }
  recordKill(tick: number, killer: SeatId | null, victim: SeatId, assists: SeatId[]) {
    this.killFeed.push({ tick, killer, victim, assists });
    if (this.killFeed.length > 32) this.killFeed.shift();
    this.frozenKillFeed = freezeData(this.killFeed.map(k => ({ tick: k.tick, killer: k.killer, victim: k.victim, assists: [...k.assists] })));
    this.bumpFogHash(1);
    this.bumpFogHash(tick);
    this.bumpFogLabel(killer ?? '');
    this.bumpFogLabel(victim);
    for (const a of assists) this.bumpFogLabel(a);
    this.publicEventSeq++;
  }
  recordStructureDestroyed(id: EntityId, side: Side, tick: number) {
    this.structureFeed.push({ id, side, tick });
    this.frozenStructureFeed = freezeData(this.structureFeed.map(s => ({ id: s.id, side: s.side, tick: s.tick })));
    this.bumpFogHash(2);
    this.bumpFogLabel(id);
    this.bumpFogLabel(side);
    this.bumpFogHash(tick);
    this.publicEventSeq++;
  }
  onMonsterKilled(m: Monster, killer: Hero | null) {
    if (!this.w.lolRules) return;
    m.everSpawned = true;
    if (isEpicMonster(m.kind)) { this.publicEventSeq++; return; }
    const t = this.w.tick;
    for (const side of ['blue', 'red'] as const) {
      const hunted = !!m.marks.hunted && m.marks.hunted.expiresTick > t && this.w.heroes[m.marks.hunted.sourceSeat].side === side;
      const witnessed = killer?.side === side || hunted || this.illuminated(side, m.position, false, t - m.exposed < 20);
      if (!witnessed) continue;
      const entry = this.campIntel[side].get(m.id);
      if (!entry) continue;
      entry.state = 'respawning';
      entry.respawnTick = m.respawnAt;
      entry.lastSeenAliveTick = t;
      entry.firstSeenEmptyTick = null;
      this.bumpFogHash(3);
      this.bumpFogLabel(m.id);
      this.bumpFogHash(m.respawnAt);
      this.intelDirty[side] = true;
    }
  }
  mixHashIfDirty(mix: (n: number) => void) {
    if (!this.fogDirty) return;
    this.fogDirty = false;
    mix(this.fogSeqHash);
  }
  mixHash(mix: (n: number) => void, label: (s: string) => void) {
    mix(this.killFeed.length);
    for (const k of this.killFeed) {
      mix(k.tick); label(k.killer ?? ''); label(k.victim); mix(k.assists.length);
      for (const a of k.assists) label(a);
    }
    mix(this.structureFeed.length);
    for (const s of this.structureFeed) {
      label(s.id); label(s.side); mix(s.tick);
    }
    for (const side of ['blue', 'red'] as const) {
      for (const m of this.w.monsters) {
        if (isEpicMonster(m.kind)) continue;
        const entry = this.campIntel[side].get(m.id);
        if (!entry) continue;
        label(entry.state); mix(entry.lastSeenAliveTick ?? -1);
        mix(entry.respawnTick ?? -1); mix(entry.firstSeenEmptyTick ?? -1);
      }
      for (const foe of this.w.teams[opposite(side)]) {
        const casts = this.enemyCasts[side][foe.seatId];
        mix(casts?.length ?? 0);
        if (casts) for (const c of casts) { label(c.slot); mix(c.tick); label(c.spell ?? ''); }
      }
    }
  }
  private knownBrush(side: Side, p: Vec2): boolean {
    const w = this.w;
    if (w.nav.brush[cellOf(p)]! >= 0) return true;
    if (!w.nav.hasTemporaryBrush || !w.nav.isBrush(p)) return false;
    return this.illuminated(side, p, false, true) || w.deployables.some(d =>
      d.side === side && d.variant === 'brush' && d.hp > 0 && distance2(d.position, p) <= (d.effectRadius ?? 0) ** 2);
  }
  wardDisabled(u: Unit): boolean {
    const w = this.w, t = w.tick;
    if (!w.lolRules || u.type !== 'ward' || u.kind !== 'stealth' || !u.side) return false;
    const foes = w.teams[opposite(u.side)];
    for (let i = 0; i < 5; i++) {
      const e = foes[i]!;
      if (!e.hp) continue;
      if (e.sweeperUntil > t && distance2(e.position, u.position) <= 750 ** 2) return true;
      if (e.passives.has('blackout') && distance2(e.position, u.position) <= 450 ** 2) return true;
    }
    const wardBrush = w.nav.brushId(u.position);
    const deps = w.deployables;
    for (let i = 0, len = deps.length; i < len; i++) {
      const d = deps[i]!;
      if (d.hp > 0 && d.type === 'ward' && d.kind === 'control' && d.side !== u.side &&
          distance2(d.position, u.position) <= d.visionRadius ** 2 &&
          (wardBrush < 0 || w.nav.brushId(d.position) === wardBrush)) return true;
    }
    return false;
  }
  private illuminated(side: Side, p: Vec2, hidden: boolean, exposed: boolean, sighting?: { source: Unit | null }): boolean {
    const w = this.w, brushGrid = w.nav.brush, px = p.x, py = p.y;
    const cx = px <= 0 ? 0 : px >= 16000 ? 255 : (px / 62.5) | 0;
    const cy = py <= 0 ? 0 : py >= 16000 ? 255 : (py / 62.5) | 0;
    const brush = w.nav.hasTemporaryBrush ? w.nav.brushId(p) : brushGrid[(cy << 8) + cx]!, concealed = brush >= 0 && !exposed;
    if (!hidden && this.huntedTargets[side].size) for (const target of this.huntedTargets[side]) {
      const mark = target.marks.hunted;
      if (target.hp && mark && mark.expiresTick > w.tick && w.heroes[mark.sourceSeat].side === side &&
          distance2(target.position, p) <= 300 ** 2 && (!concealed || w.nav.brushId(target.position) === brush)) return true;
    }
    const previous = sighting?.source;
    if (previous?.hp && !(w.lolRules && previous.type === 'ward' && previous.kind === 'stealth' && this.wardDisabled(previous))) {
      const vp = previous.position, dx = px - vp.x, dy = py - vp.y, sr = previous.sightRange;
      if (dx * dx + dy * dy <= sr * sr) {
        if (previous.detects && !w.lolRules) return true;
        if (!hidden || previous.detects) {
          if (!concealed) return true;
          const vx = vp.x <= 0 ? 0 : vp.x >= 16000 ? 255 : (vp.x / 62.5) | 0;
          const vy = vp.y <= 0 ? 0 : vp.y >= 16000 ? 255 : (vp.y / 62.5) | 0;
          if ((w.nav.hasTemporaryBrush ? w.nav.brushId(vp) : brushGrid[(vy << 8) + vx]) === brush) return true;
        }
      }
    }
    const fc = side === 'blue' ? BLUE_FOUNTAIN_CENTER : RED_FOUNTAIN_CENTER;
    const fdx = px - fc.x, fdy = py - fc.y;
    if (fdx * fdx + fdy * fdy <= 1210000) return true;
    const bx = px <= 0 ? 0 : px >= 16000 ? 15 : (px / 1000) | 0;
    const by = py <= 0 ? 0 : py >= 16000 ? 15 : (py / 1000) | 0;
    const bin = (side === 'blue' ? w.space.sources.blue : w.space.sources.red)[(by << 4) + bx]!;
    if (w.lolRules && concealed && hidden) {
      let seesBrush = false, detects = false;
      for (const v of bin) {
        const dx = px - v.position.x, dy = py - v.position.y;
        if (!v.hp || dx * dx + dy * dy > v.sightRange * v.sightRange) continue;
        if (v.type === 'ward' && v.kind === 'stealth' && this.wardDisabled(v)) continue;
        detects ||= v.detects;
        seesBrush ||= w.nav.brushId(v.position) === brush;
        if (detects && seesBrush) return true;
      }
      return false;
    }
    for (let i = 0, len = bin.length; i < len; i++) {
      const v = bin[i]!, vp = v.position, dx = px - vp.x, dy = py - vp.y, sr = v.sightRange;
      if (dx * dx + dy * dy > sr * sr) continue;
      if (w.lolRules && v.type === 'ward' && v.kind === 'stealth' && this.wardDisabled(v)) continue;
      if (hidden && !v.detects) continue;
      if (concealed && (w.lolRules || !v.detects)) {
        const vx = vp.x <= 0 ? 0 : vp.x >= 16000 ? 255 : (vp.x / 62.5) | 0;
        const vy = vp.y <= 0 ? 0 : vp.y >= 16000 ? 255 : (vp.y / 62.5) | 0;
        if ((w.nav.hasTemporaryBrush ? w.nav.brushId(vp) : brushGrid[(vy << 8) + vx]) !== brush) continue;
      }
      if (sighting) sighting.source = v;
      return true;
    }
    return !hidden && !concealed && (w.crabs[0]!.zoneUntil > w.tick || w.crabs[1]!.zoneUntil > w.tick) && scuttleZone(w, side, p);
  }
  private readonly witnesses = new WeakMap<NonNullable<Hero['lastCast']>, number>();
  private readonly restrictedCastTick = new Int32Array(10).fill(-1);
  castWitnesses(h: Hero) {
    const w = this.w, side = opposite(h.side), t = w.tick;
    if (!h.hp || h.carriedBy || !(h.revealedUntil > t ||
      w.teams[side].some(e => e.hp > 0 && e.sweeperUntil > t && distance2(e.position, h.position) <= 750 ** 2) ||
      this.illuminated(side, h.position, h.stealth > t, t - h.exposed < 20))) return 0;
    let mask = 0;
    for (const e of w.teams[side]) {
      if ((e.nearsightUntil ?? 0) <= t || distance2(e.position, h.position) <= (e.nearsightRadius ?? 525) ** 2) mask |= 1 << e.index;
    }
    return mask;
  }
  recordWitnesses(h: Hero, mask: number) {
    this.witnesses.set(h.lastCast!, mask);
    if (mask) for (const e of this.w.teams[opposite(h.side)]) {
      if (!(mask & (1 << e.index))) this.restrictedCastTick[e.index] = this.w.tick;
    }
  }
  refresh() {
    this.generation++;
    this.visibilityGeneration++;
    this.senseBlue = undefined; this.senseRed = undefined;
    const w = this.w, tick = w.tick, heroes = w.heroList;
    for (let i = 0; i < 10; i++) {
      const h = heroes[i]!, s = this.seen[i]!;
      const foeSide = h.side === 'blue' ? 'red' : 'blue';
      const swept = w.lolRules && w.teams[foeSide].some(e => e.hp > 0 && e.sweeperUntil > tick && distance2(e.position, h.position) <= 750 ** 2);
      s.visible = h.hp > 0 && !(w.lolRules && h.carriedBy) && (h.revealedUntil > tick || swept ||
        this.illuminated(foeSide, h.position, h.stealth > tick, tick - h.exposed < 20, s));
      if (s.visible) {
        s.tick = tick; s.x = h.position.x; s.y = h.position.y;
        if (w.lolRules) {
          const tb = this.tab[i]!;
          tb.level = h.level; tb.cs = h.cs; tb.lastSeenTick = tick;
          for (let slot = 0; slot < 6; slot++) tb.inventory[slot] = h.inventory[slot]?.itemId ?? null;
          const casts = (this.enemyCasts[foeSide][h.seatId] ??= []);
          const pending: ObservedCastIntel[] = [];
          if (h.priorCast?.tick === tick && this.witnesses.get(h.priorCast) !== 0)
            pending.push({ slot: h.priorCast.slot, tick: h.priorCast.tick, ...(h.priorCast.spell && { spell: h.priorCast.spell }) });
          if (h.lastCast?.tick === tick && this.witnesses.get(h.lastCast) !== 0)
            pending.push({ slot: h.lastCast.slot, tick: h.lastCast.tick, ...(h.lastCast.spell && { spell: h.lastCast.spell }) });
          if (pending.length) {
            let recorded = 0;
            for (let k = casts.length - 1; k >= 0 && casts[k]!.tick === tick; k--) recorded++;
            for (let k = recorded; k < pending.length; k++) {
              const c = pending[k]!;
              casts.push(c);
              this.bumpFogHash(4);
              this.bumpFogHash(h.index);
              this.bumpFogLabel(c.slot);
              this.bumpFogHash(c.tick);
              if (c.spell) this.bumpFogLabel(c.spell);
              this.intelDirty[foeSide] = true;
              this.enemyCastsDirty[foeSide] = true;
            }
            if (casts.length > 16) casts.splice(0, casts.length - 16);
          }
        }
      }
    }
    if (w.lolRules) {
      let blueMask = 0, redMask = 0;
      for (let i = 0, len = this.regularEntries.length; i < len; i++) {
        const reg = this.regularEntries[i]!, m = reg.m;
        if (m.hp > 0) m.everSpawned = true;
        if (!m.everSpawned) continue;
        for (let sIdx = 0; sIdx < 2; sIdx++) {
          const side: Side = sIdx === 0 ? 'blue' : 'red';
          const entry = sIdx === 0 ? reg.blue : reg.red;
          const v = this.visible(side, m);
          if (v) {
            if (m.hp > 0) {
              if (sIdx === 0) blueMask |= 1 << i; else redMask |= 1 << i;
              if (entry.state !== 'unknown' || entry.respawnTick !== null || entry.firstSeenEmptyTick !== null) {
                entry.state = 'unknown';
                entry.respawnTick = null;
                entry.firstSeenEmptyTick = null;
                this.intelDirty[side] = true;
                this.bumpFogHash(5);
              }
              if (entry.lastSeenAliveTick !== tick) {
                entry.lastSeenAliveTick = tick;
                this.bumpFogHash(6);
                this.bumpFogHash(tick);
              }
            } else if (entry.state === 'respawning') {
              if (entry.respawnTick !== null && tick >= entry.respawnTick) {
                entry.state = 'empty';
                entry.respawnTick = null;
                entry.firstSeenEmptyTick = tick;
                this.bumpFogHash(7);
                this.bumpFogHash(tick);
                this.intelDirty[side] = true;
              }
            } else if (entry.state !== 'empty') {
              entry.state = 'empty';
              entry.firstSeenEmptyTick = tick;
              entry.respawnTick = null;
              this.bumpFogHash(8);
              this.bumpFogHash(tick);
              this.intelDirty[side] = true;
            }
          } else if (entry.state === 'respawning' && entry.respawnTick !== null && tick >= entry.respawnTick) {
            entry.state = 'unknown';
            entry.respawnTick = null;
            this.bumpFogHash(9);
            this.bumpFogHash(tick);
            this.intelDirty[side] = true;
          }
        }
      }
      if (blueMask !== this.prevVisAliveMask.blue) { this.prevVisAliveMask.blue = blueMask; this.intelDirty.blue = true; }
      if (redMask !== this.prevVisAliveMask.red) { this.prevVisAliveMask.red = redMask; this.intelDirty.red = true; }
    }
  }
  seesHero(side: Side, h: Hero): boolean { return side === h.side || this.seen[h.index]!.visible; }
  visibleTo(h: Hero, u: Unit): boolean {
    return (!this.w.lolRules || (h.nearsightUntil ?? 0) <= this.w.tick || distance2(h.position, u.position) <= (h.nearsightRadius ?? 525) ** 2) && this.visible(h.side, u);
  }
  beginResolution() {
    // A seat can inspect any subset of its observation. Its reads must never prime combat visibility.
    this.visibilityGeneration++;
  }
  visible(side: Side, u: Unit): boolean {
    // Held units have left the battlefield. Do not advertise them as selectable lane or jungle targets.
    if (u.marks.force_of_will) return false;
    if (u.side === side) return true;
    if (u.type === 'hero') return this.seen[u.index]!.visible;
    if (this.w.lolRules && u.type === 'monster' && u.marks.hunted && u.marks.hunted.expiresTick > this.w.tick &&
        this.w.heroes[u.marks.hunted.sourceSeat].side === side) return true;
    const sampled = side === 'blue' ? 1 : 4, mask = u.sightTick === this.visibilityGeneration ? u.sightMask : 0;
    if (mask & sampled) return !!(mask & (sampled << 1));
    const wardReveal = this.w.lolRules && u.type === 'ward' && u.kind === 'stealth' && (
      (u.revealedSide === side && (u.revealedUntil ?? 0) > this.w.tick) ||
      this.w.teams[side].some(h => h.hp > 0 && (
        (h.passives.has('blackout') && distance2(h.position, u.position) <= 450 ** 2) ||
        (h.sweeperUntil > this.w.tick && distance2(h.position, u.position) <= 750 ** 2)
      ))
    );
    const terrain = u.type === 'summon' && (u.variant === 'brush' || u.variant === 'spell_shard');
    const hidden = u.type === 'ward' && u.kind === 'stealth' || u.type === 'summon' && u.variant === 'toxic_mushroom' && (u.born ?? 0) + 20 <= this.w.tick;
    const visible = wardReveal || this.illuminated(side, u.position, hidden, terrain || this.w.tick - u.exposed < 20);
    u.sightTick = this.visibilityGeneration; u.sightMask = mask | sampled | (visible ? sampled << 1 : 0); return visible;
  }
  self(h: Hero): SelfHeroState {
    const idx = h.index;
    if (this.selfGeneration[idx] === this.generation) return this.selves[idx]!;
    this.selfGeneration[idx] = this.generation;
    const t = this.w.tick;
    const previous = this.selves[idx], ps = previous?.stats, hs = h.stats;
    const stats = ps && ps.health === hs.health && ps.mana === hs.mana && ps.attackDamage === hs.attackDamage &&
      ps.abilityPower === hs.abilityPower && ps.armor === hs.armor && ps.magicResist === hs.magicResist &&
      ps.moveSpeed === hs.moveSpeed && ps.attackRange === hs.attackRange &&
      ps.attacksPerThousandTicks === hs.attacksPerThousandTicks ? ps : {
        health: hs.health, mana: hs.mana, attackDamage: hs.attackDamage, abilityPower: hs.abilityPower,
        armor: hs.armor, magicResist: hs.magicResist, moveSpeed: hs.moveSpeed, attackRange: hs.attackRange,
        attacksPerThousandTicks: hs.attacksPerThousandTicks,
      };
    let sameInv = !!previous;
    if (previous) {
      for (let i = 0; i < 6; i++) {
        const item = h.inventory[i], prior = previous.inventory[i];
        if (item?.itemId !== prior?.itemId || item?.cooldownTicks !== prior?.cooldownTicks) { sameInv = false; break; }
      }
    }
    const inventory = sameInv ? previous!.inventory : [
      h.inventory[0] ? { itemId: h.inventory[0].itemId, cooldownTicks: h.inventory[0].cooldownTicks } : null,
      h.inventory[1] ? { itemId: h.inventory[1].itemId, cooldownTicks: h.inventory[1].cooldownTicks } : null,
      h.inventory[2] ? { itemId: h.inventory[2].itemId, cooldownTicks: h.inventory[2].cooldownTicks } : null,
      h.inventory[3] ? { itemId: h.inventory[3].itemId, cooldownTicks: h.inventory[3].cooldownTicks } : null,
      h.inventory[4] ? { itemId: h.inventory[4].itemId, cooldownTicks: h.inventory[4].cooldownTicks } : null,
      h.inventory[5] ? { itemId: h.inventory[5].itemId, cooldownTicks: h.inventory[5].cooldownTicks } : null,
    ];
    const skills = { Q: { ...h.skills.Q }, W: { ...h.skills.W }, E: { ...h.skills.E }, R: { ...h.skills.R } };
    // Ornn can only redirect a nearby ram. This positional lock is checked anew every tick.
    if (h.lolRules && h.spec.slug === 'ornn' && h.recasts.R?.readyAt === Number.MAX_SAFE_INTEGER) skills.R.recastReadyAt = t + 1;
    // The first empowered attack is consumed on release; subsequent attacks still splash for five seconds.
    if (h.lolRules && h.spec.slug === 'malphite' && h.counter > t) skills.W.activeUntil = Math.max(skills.W.activeUntil ?? 0, h.counter);
    if (h.lolRules && h.charge) {
      skills[h.charge.slot].charging = true;
      skills[h.charge.slot].chargeTicks = t - h.charge.start;
    }
    const summoners: SelfHeroState['summoners'] = [
      { spell: h.summoners[0].spell, cooldownTicks: h.summoners[0].cooldownTicks },
      { spell: h.summoners[1].spell, cooldownTicks: h.summoners[1].cooldownTicks },
    ];
    const groundedTicks = this.w.skills.groundingTicks(h);
    const grounded = groundedTicks > 0;
    const cleanseable = Math.max(h.stunned, h.silenced, h.rooted, h.slow, h.exhaust) > t ||
      (h.lolRules && (Math.max(h.taunted, h.blinded, h.polymorphed) > t || !!h.forcedMove && h.airborneUntil <= t || h.burns.some(b => b.ignite)));
    let state: SelfHeroState;
    if (h.lolRules) {
      let runeStates: Record<string, { stacks?: number; cooldownTicks?: number; activeTicks?: number; value?: number }> | undefined;
      if (h.runeFx) { runeStates = {}; minorRuneStates(h, t, runeStates); }
      const stacks = cloneStacks(h.stacks);
      if (h.spec.slug === 'yunara' || h.spec.slug === 'ashe') {
        // Project cast availability without starting the ordinary charge-recovery clock.
        if (h.spec.slug === 'yunara') stacks.yunaraQResource = h.counter;
        if (h.spec.slug === 'ashe' && h.steroid && h.steroid.expires > t) skills.Q.activeUntil = h.steroid.expires;
        skills.Q.maxCharges = 1;
        skills.Q.charges = h.hooks?.canCast?.(this.w, h, 'Q', null, h.position) ? 1 : 0;
      }
      const rawState: { -readonly [K in keyof SelfHeroState]: SelfHeroState[K] } = { id: h.id, seatId: h.seatId, championId: h.spec.slug,
        position: { x: h.position.x, y: h.position.y }, velocity: { x: h.velocity.x, y: h.velocity.y },
        hp: h.hp, maxHp: h.maxHp, mana: hasMagazineMana(h) ? Math.max(0, hs.mana - this.w.spellManaSpent[idx]!) : h.mana,
        maxMana: hasMagazineMana(h) ? hs.mana : h.maxMana, level: h.level, shield: h.shield, stats,
        gold: h.gold, experience: h.experience, cs: h.cs, kills: h.kills, deaths: h.deaths, assists: h.assists,
        teleportTicksRemaining: Math.max(0, h.teleportAt - t), grounded, groundedTicks, cleanseable, skills, summoners, inventory,
        wardCharges: h.wardCharges, wardCooldownTicks: Math.max(0, h.wardReady - t),
        trinket: h.trinket, sweeperTicksRemaining: Math.max(0, h.sweeperUntil - t),
        supportQuestGold: h.supportQuestGold, supportQuestCharges: h.supportQuestCharges, heraldEye: h.heraldEye, supportWardCharges: h.supportWardCharges,
        attackWindupTicks: Math.max(0, h.attackAt - t),
        attackCooldownTicks: Math.max(0, h.nextAttack - t), recallTicksRemaining: Math.max(0, h.recallAt - t), respawnTicksRemaining: Math.max(0, h.respawnAt - t),
        resourceType: h.spec.resourceType ?? 'mana', resource: h.mana, maxResource: h.maxMana,
        stacks, marks: cloneMarks(h.marks, t) ?? {},
        airborneTicks: airborneTicks(h, t), transformedUntil: h.form?.until,
        keystone: h.keystone, keystoneStacks: h.rune!.stacks, keystoneCooldownTicks: Math.max(0, h.rune!.readyAt - t),
        ...(h.runePage && { runePage: h.runePage }), ...(runeStates && { runeStates: runeStates as RuneStates }),
        spellbookSwapCooldownTicks: h.keystone === 'unsealed_spellbook' ? Math.max(0, h.rune!.swapReadyAt - t) : 0,
        skillPoints: h.skillPoints, voidgrubStacks: this.w.voidgrubs[h.side],
        elixir: h.elixirUntil > t ? h.elixir : null, elixirTicksRemaining: Math.max(0, h.elixirUntil - t),
        potionTicksRemaining: Math.max(0, h.potionUntil - t), refillableCharges: h.refillableCharges,
        tauntedTicks: h.tauntMode ? 0 : Math.max(0, h.taunted - t), blindedTicks: Math.max(0, h.blinded - t),
        suppressedTicks: Math.max(0, h.suppressed - t), polymorphedTicks: Math.max(0, h.polymorphed - t),
        stunnedTicks: Math.max(0, h.stunned - t), silencedTicks: Math.max(0, h.silenced - t),
        rootedTicks: Math.max(0, h.rooted - t), stasisTicks: Math.max(0, h.stasis - t),
        lolRules: true, castLockTicksRemaining: Math.max(0, h.castLockUntil - t), smiteDamage: smiteDamage(h, t),
        buffs: heroBuffs(h, t) };
      if (h.hp > 0 && h.baronBuff > t) rawState.baronBuffTicksRemaining = h.baronBuff - t;
      if (h.junglePet) rawState.junglePet = h.junglePet;
      if (h.dash) rawState.dashing = true;
      if (h.tauntMode === 'fear') rawState.fearedTicks = Math.max(0, h.taunted - t);
      else if (h.tauntMode === 'charm') rawState.charmedTicks = Math.max(0, h.taunted - t);
      else if (h.tauntMode === 'berserk') rawState.berserkedTicks = Math.max(0, h.taunted - t);
      if ((h.nearsightUntil ?? 0) > t) rawState.nearsightedTicks = Math.max(0, (h.nearsightUntil ?? 0) - t);
      if (h.hooks?.groveInteractionRange) rawState.groveInteractionRange = h.hooks.groveInteractionRange;
      state = rawState;
    } else {
      state = { id: h.id, seatId: h.seatId, championId: h.spec.slug,
        position: { x: h.position.x, y: h.position.y }, velocity: { x: h.velocity.x, y: h.velocity.y },
        hp: h.hp, maxHp: h.maxHp, mana: h.mana, maxMana: h.maxMana, level: h.level, shield: h.shield, stats,
        gold: h.gold, experience: h.experience, cs: h.cs, kills: h.kills, deaths: h.deaths, assists: h.assists,
        teleportTicksRemaining: Math.max(0, h.teleportAt - t), grounded, groundedTicks, cleanseable, skills, summoners, inventory,
        wardCharges: h.wardCharges, wardCooldownTicks: Math.max(0, h.wardReady - t), attackWindupTicks: Math.max(0, h.attackAt - t),
        attackCooldownTicks: Math.max(0, h.nextAttack - t), recallTicksRemaining: Math.max(0, h.recallAt - t), respawnTicksRemaining: Math.max(0, h.respawnAt - t) };
      if (this.w.modern) {
        Object.assign(state, { resourceType: h.spec.resourceType ?? 'mana', resource: h.mana, maxResource: h.maxMana,
          stacks: cloneStacks(h.stacks), marks: cloneMarks(h.marks, t) ?? {},
          airborneTicks: Math.max(0, h.airborneUntil - t), transformedUntil: h.form?.until });
      }
    }
    return this.selves[idx] = state;
  }
  sense(side: Side): Sense {
    const cached = side === 'blue' ? this.senseBlue : this.senseRed; if (cached) return cached;
    const w = this.w, t = w.tick, foeTeam = w.teams[opposite(side)];
    const lastSeenEnemies: Partial<Record<SeatId, { position: Vec2; lastSeenTick: number; elapsedTicks: number }>> = {};
    const visibleEnemies: Sense['visibleEnemies'][number][] = [];
    const enemyScoreboard: EnemyScoreboardEntry[] | undefined = w.lolRules ? [] : undefined;
    let deadEnemies = 0;
    for (let i = 0; i < 5; i++) {
      const h = foeTeam[i]!;
      if (!h.hp) deadEnemies++;
      const s = this.seen[h.index]!;
      if (enemyScoreboard) {
        const tb = this.tab[h.index]!;
        enemyScoreboard.push({
          seatId: h.seatId, championId: h.spec.slug, level: tb.level,
          kills: h.kills, deaths: h.deaths, assists: h.assists, cs: tb.cs,
          lastKnownInventory: [tb.inventory[0]!, tb.inventory[1]!, tb.inventory[2]!, tb.inventory[3]!, tb.inventory[4]!, tb.inventory[5]!],
          lastSeenTick: tb.lastSeenTick,
        });
      }
      if (s.visible) {
        const observedCasts: { slot: CastSlot; tick: number; summonerSpell?: SummonerSpell }[] = [];
        const pushCast = (c: NonNullable<Hero['lastCast']>) => {
          const entry = { slot: c.slot, tick: c.tick, ...(c.spell && { summonerSpell: c.spell }) };
          const mask = this.witnesses.get(c);
          if (mask !== undefined) this.witnesses.set(entry, mask);
          observedCasts.push(entry);
        };
        if (h.lastCast?.tick === t) {
          if (h.priorCast && (!w.lolRules || this.witnesses.get(h.priorCast) !== 0)) pushCast(h.priorCast);
          if (!w.lolRules || this.witnesses.get(h.lastCast) !== 0) pushCast(h.lastCast);
        }
        if (w.modern) {
          visibleEnemies.push({ id: h.id, seatId: h.seatId, championId: h.spec.slug,
            position: { x: h.position.x, y: h.position.y }, velocity: { x: h.velocity.x, y: h.velocity.y },
            resourceType: h.spec.resourceType ?? 'mana', resource: h.mana, maxResource: h.maxMana,
            stacks: cloneStacks(h.stacks), marks: cloneMarks(h.marks, t) ?? {},
            airborneTicks: airborneTicks(h, t), transformedUntil: h.form?.until,
            hp: h.hp, maxHp: h.maxHp, mana: hasMagazineMana(h) ? Math.max(0, h.stats.mana - w.spellManaSpent[h.index]!) : h.mana,
            maxMana: hasMagazineMana(h) ? h.stats.mana : h.maxMana, shield: h.shield,
            attackRange: h.stats.attackRange, bountyGold: bountyGold(w, h), level: h.level,
            ...(w.lolRules && { armor: h.stats.armor, magicResist: h.stats.magicResist,
              attackDamage: h.stats.attackDamage, abilityPower: h.stats.abilityPower,
              buffs: heroBuffs(h, t),
              ...(h.stunned > t && { stunnedTicks: h.stunned - t }),
              ...(h.rooted > t && { rootedTicks: h.rooted - t }),
              ...(h.silenced > t && { silencedTicks: h.silenced - t }),
              ...(h.suppressed > t && { suppressedTicks: h.suppressed - t }),
              ...(h.taunted > t && !h.tauntMode && { tauntedTicks: h.taunted - t }),
              ...(h.taunted > t && h.tauntMode === 'fear' && { fearedTicks: h.taunted - t }),
              ...(h.taunted > t && h.tauntMode === 'charm' && { charmedTicks: h.taunted - t }),
              ...(h.polymorphed > t && { polymorphedTicks: h.polymorphed - t }),
              ...(h.stasis > t && { stasisTicks: h.stasis - t }),
              ...(h.nearsightUntil !== undefined && h.nearsightUntil > t && { nearsightedTicks: h.nearsightUntil - t }),
              ...(w.skills.grounded(h, true) && { grounded: true }) }),
            observedCasts });
        } else {
          visibleEnemies.push({ id: h.id, seatId: h.seatId, championId: h.spec.slug,
            position: { x: h.position.x, y: h.position.y }, velocity: { x: h.velocity.x, y: h.velocity.y },
            hp: h.hp, maxHp: h.maxHp, mana: h.mana, maxMana: h.maxMana, shield: h.shield,
            attackRange: h.stats.attackRange, bountyGold: bountyGold(w, h), level: h.level, observedCasts });
        }
      } else if (s.tick >= 0) {
        lastSeenEnemies[h.seatId] = { position: { x: s.x, y: s.y }, lastSeenTick: s.tick, elapsedTicks: t - s.tick };
      }
    }
    const minions: Sense['minions'][number][] = [], allMinions = w.minions;
    for (let i = 0, len = allMinions.length; i < len; i++) {
      const m = allMinions[i]!;
      if (!m.hp || !this.visible(side, m)) continue;
      const marks = w.lolRules && m.side !== side && cloneMarks(m.marks, t);
      minions.push({ id: m.id, position: { x: m.position.x, y: m.position.y }, velocity: { x: m.velocity.x, y: m.velocity.y },
        side: m.side, kind: m.kind, lane: m.lane, hp: m.hp, maxHp: m.maxHp,
        ...(marks && { marks }),
        ...(w.lolRules && m.spellShardCarrier && { spellShardCarrier: true }),
        targetId: m.target && this.visible(side, m.target) ? m.target.id : null,
        incomingMinionDamagePerTick: m.incomingMinionDamagePerTick, incomingTowerDamagePerTick: m.incomingTowerDamagePerTick,
        ...(w.lolRules && { nextHitTicks: m.nextHitDamage > 0 ? Math.max(1, m.nextHitTick - t) : 0, nextHitDamage: m.nextHitDamage,
          ...(m.side !== side && m.alliedHits?.length && { alliedHits: m.alliedHits.map(v => ({ ...v })) }) }) });
    }
    const structures: StructureState[] = [], allStructures = w.structures;
    for (let i = 0, len = allStructures.length; i < len; i++) {
      const s = allStructures[i]!;
      if (!this.visible(side, s)) continue;
      if (s.kind === 'turret') {
        structures.push({ id: s.id, side: s.side, position: { x: s.position.x, y: s.position.y }, hp: s.hp, maxHp: s.maxHp,
          kind: 'turret', lane: s.lane, tier: s.tier!, aggroTargetId: s.target && this.visible(side, s.target) ? s.target.id : null,
          ...(w.lolRules && s.hp > 0 && s.heroShots > 0 && w.turretHeatUntil[s.index]! > t && { towerHeatStacks: Math.min(3, s.heroShots) }),
          platesRemaining: s.platesRemaining });
      } else if (s.kind === 'nexus') {
        structures.push({ id: s.id, side: s.side, position: { x: s.position.x, y: s.position.y }, hp: s.hp, maxHp: s.maxHp, kind: 'nexus' });
      } else {
        structures.push({ id: s.id, side: s.side, position: { x: s.position.x, y: s.position.y }, hp: s.hp, maxHp: s.maxHp,
          kind: 'inhibitor', lane: s.lane!, respawnTicksRemaining: Math.max(0, s.respawnAt - t) });
      }
    }
    const monsters: MonsterCampState[] = [], allMonsters = w.monsters;
    for (let i = 0, len = allMonsters.length; i < len; i++) {
      const m = allMonsters[i]!, v = this.visible(side, m), p = v ? m.position : m.home;
      const hp = v ? m.hp : null, maxHp = v ? m.maxHp : null;
      let respawnTicksRemaining: number | null;
      if (w.lolRules) {
        if (isEpicMonster(m.kind)) {
          respawnTicksRemaining = Number.isFinite(m.respawnAt) ? Math.max(0, m.respawnAt - t) : null;
        } else {
          const ci = this.campIntel[side].get(m.id);
          respawnTicksRemaining = v && m.hp > 0 ? 0
            : ci?.state === 'respawning' && ci.respawnTick !== null ? Math.max(0, ci.respawnTick - t)
            : null;
        }
      } else {
        respawnTicksRemaining = v && Number.isFinite(m.respawnAt) ? Math.max(0, m.respawnAt - t) : null;
      }
      const marks = v && cloneMarks(m.marks, t);
      if (m.kind === 'elemental_dragon') {
        monsters.push({ ...(marks && { marks }), id: m.id, kind: m.kind, homeSide: m.homeSide, position: { x: p.x, y: p.y }, hp, maxHp, respawnTicksRemaining, element: m.element });
      } else {
        monsters.push({ ...(marks && { marks }), id: m.id, kind: m.kind, homeSide: m.homeSide, position: { x: p.x, y: p.y }, hp, maxHp, respawnTicksRemaining });
      }
    }
    const wards: Sense['wards'][number][] = [], deployables = w.deployables;
    let visibleCompanions: NonNullable<Sense['companions']>[number][] | undefined;
    let heraldAlive = false;
    for (let i = 0, len = deployables.length; i < len; i++) {
      const d = deployables[i]!;
      if (!d.hp) continue;
      if (d.side === side && d.kind === 'herald') heraldAlive = true;
      if (d.type === 'ward' && this.visible(side, d)) {
        wards.push({ id: d.id, side: d.side, owner: d.owner.seatId, position: { x: d.position.x, y: d.position.y },
          kind: d.kind as 'stealth' | 'beacon' | 'control', visionRadius: d.visionRadius,
          ticksRemaining: Number.isFinite(d.expires) ? Math.max(0, d.expires - t) : null });
      }
      if (w.modern && d.companionKind && this.visible(side, d)) {
        (visibleCompanions ??= []).push({ id: d.id, kind: d.companionKind, position: { x: d.position.x, y: d.position.y }, owner: d.owner.seatId, side: d.side,
          expiresTick: Number.isFinite(d.expires) ? d.expires : undefined,
          ...(d.variant && { variant: d.variant }), ...(d.effectRadius && { radius: d.effectRadius }),
          attachedTo: d.attachedTo && this.visible(side, d.attachedTo) ? d.attachedTo.id : undefined });
      }
    }
    const activeSkillshots: Sense['activeSkillshots'][number][] = [];
    if (w.skills.fields.length || w.skills.missiles.length || w.skills.barriers.length) {
      for (const list of w.skills.fieldGroups) {
        for (let i = 0, len = list.length; i < len; i++) {
          const f = list[i]!;
          if (f.owner.side === side || (f.primitiveId === 'P18' ? this.seesHero(side, f.owner) : this.illuminated(side, f.position, false, true))) {
            activeSkillshots.push({ id: f.id, side: f.owner.side, sourceId: f.owner.id, primitiveId: f.primitiveId,
              geometry: clampGeometry(f.geometry), position: point(f.position.x, f.position.y), velocity: { x: f.velocity.x, y: f.velocity.y },
              ticksToImpact: Math.max(0, f.impact - t), ticksToExpire: Math.max(0, f.expires - t) });
          }
        }
      }
    }
    let alliedSiegeBuff = heraldAlive;
    if (!alliedSiegeBuff) {
      const ownTeam = w.teams[side];
      for (let i = 0; i < 5; i++) {
        const h = ownTeam[i]!;
        if (h.hp && (h.baronBuff > t || h.heraldEye)) { alliedSiegeBuff = true; break; }
      }
    }
    let result: Sense;
    if (w.modern) {
      const companions = visibleCompanions ?? noCompanions;
      result = {
        minions, structures, monsters, wards, visibleEnemies, lastSeenEnemies,
        ...(enemyScoreboard && { enemyScoreboard }), activeSkillshots, deadEnemies, alliedSiegeBuff, companions,
        ...(w.riftElement && { riftElement: w.riftElement, riftZones: ELEMENTAL_ZONES[w.riftElement] }),
        ...(w.lolRules && {
          voidgrubs: { ...w.voidgrubs },
          objectiveBounties: { ...w.objectiveBounties },
          public: this.buildPublic(side, t),
          intel: this.buildIntel(side),
        }),
      };
    } else {
      result = {
        minions, structures, monsters, wards, visibleEnemies, lastSeenEnemies, activeSkillshots, deadEnemies, alliedSiegeBuff,
        ...(w.riftElement && { riftElement: w.riftElement, riftZones: ELEMENTAL_ZONES[w.riftElement] }),
      };
    }
    if (side === 'blue') this.senseBlue = result; else this.senseRed = result;
    return result;
  }
  private buildPublic(side: Side, t: number): SensePublic {
    const w = this.w, { dragon, elder, herald, baron, grubs } = this.epicRefs;
    let hasBuff = false, hasDeadFoe = false;
    for (let i = 0; i < 10; i++) {
      const h = w.heroList[i]!;
      if (h.hp > 0 && (h.baronBuff > t || h.elderBuff > t)) hasBuff = true;
      if (h.side !== side && !h.hp) hasDeadFoe = true;
    }
    const epicSig = `${w.soul.blue ?? ''},${w.soul.red ?? ''}|${dragon.hp > 0 ? 1 : dragon.respawnAt}:${dragon.everSpawned ? 1 : 0}:${dragon.element ?? ''}|${elder.hp > 0 ? 1 : elder.respawnAt}:${elder.everSpawned ? 1 : 0}|${herald.hp > 0 ? 1 : herald.respawnAt}:${herald.everSpawned ? 1 : 0}|${baron.hp > 0 ? 1 : baron.respawnAt}:${baron.everSpawned ? 1 : 0}|${grubs[0]!.hp > 0 ? 1 : grubs[0]!.respawnAt},${grubs[1]!.hp > 0 ? 1 : grubs[1]!.respawnAt},${grubs[2]!.hp > 0 ? 1 : grubs[2]!.respawnAt}`;
    const sharedSig = `${this.publicEventSeq}|${w.dragons.blue},${w.dragons.red}|${epicSig}`;
    const sig = !hasBuff && !hasDeadFoe && !w.fallenInhibitors.size ? sharedSig : '';
    const cached = sig ? this.cachedPublic[side] : undefined;
    if (cached && cached.sig === sig) return cached.value;
    let shared = this.cachedSharedPublic;
    if (!shared || shared.sig !== sharedSig) {
      const epics = (this.cachedEpics?.sig === epicSig ? this.cachedEpics.value : freezeData([
        herald.hp > 0 ? { kind: 'herald', status: 'alive' }
          : Number.isFinite(herald.respawnAt) ? { kind: 'herald', status: herald.everSpawned ? 'respawning' : 'not_spawned', respawnTick: herald.respawnAt }
          : { kind: 'herald', status: 'retired' },
        baron.hp > 0 ? { kind: 'baron', status: 'alive' }
          : Number.isFinite(baron.respawnAt) ? { kind: 'baron', status: baron.everSpawned ? 'respawning' : 'not_spawned', respawnTick: baron.respawnAt }
          : { kind: 'baron', status: 'retired' },
        dragon.hp > 0 ? { kind: 'elemental_dragon', status: 'alive', ...(dragon.element && { element: dragon.element }) }
          : Number.isFinite(dragon.respawnAt) ? { kind: 'elemental_dragon', status: dragon.everSpawned ? 'respawning' : 'not_spawned', respawnTick: dragon.respawnAt, ...(dragon.element && { element: dragon.element }) }
          : { kind: 'elemental_dragon', status: 'retired', ...(dragon.element && { element: dragon.element }) },
        elder.hp > 0 ? { kind: 'elder_dragon', status: 'alive' }
          : Number.isFinite(elder.respawnAt) ? { kind: 'elder_dragon', status: elder.everSpawned ? 'respawning' : 'not_spawned', respawnTick: elder.respawnAt }
          : { kind: 'elder_dragon', status: w.soul.blue || w.soul.red ? 'retired' : 'not_spawned' },
        grubs.some(g => g.hp > 0) ? { kind: 'voidgrubs', status: 'alive' }
          : grubs.some(g => Number.isFinite(g.respawnAt))
            ? { kind: 'voidgrubs', status: 'not_spawned', respawnTick: Math.min(...grubs.filter(g => Number.isFinite(g.respawnAt)).map(g => g.respawnAt)) }
            : { kind: 'voidgrubs', status: 'retired' },
      ]) as PublicEpicState[]);
      this.cachedEpics = { sig: epicSig, value: epics };
      shared = {
        sig: sharedSig,
        epics,
        dragons: Object.freeze({ blue: w.dragons.blue, red: w.dragons.red }),
        soul: Object.freeze({ ...(w.soul.blue && { blue: w.soul.blue }), ...(w.soul.red && { red: w.soul.red }) }),
      };
      this.cachedSharedPublic = shared;
    }
    let teamBuffs = NO_TEAM_BUFFS;
    if (hasBuff) {
      const built: ReturnType<typeof PublicTeamBuffSchema.parse>[] = [];
      for (const s of ['blue', 'red'] as const) {
        for (const kind of ['baron', 'elder'] as const) {
          const holders: SeatId[] = [];
          let expiresTick = 0;
          for (const h of w.teams[s]) {
            const exp = kind === 'baron' ? h.baronBuff : h.elderBuff;
            if (h.hp > 0 && exp > t) {
              holders.push(h.seatId);
              if (exp > expiresTick) expiresTick = exp;
            }
          }
          if (holders.length) built.push(Object.freeze({ side: s, kind, expiresTick, holders: Object.freeze(holders) as SeatId[] }));
        }
      }
      teamBuffs = Object.freeze(built) as unknown as typeof NO_TEAM_BUFFS;
    }
    let enemyRespawnTicks: Partial<Record<SeatId, number>> = EMPTY_RECORD;
    if (hasDeadFoe) {
      const rec: Partial<Record<SeatId, number>> = {};
      for (const h of w.teams[opposite(side)]) {
        if (!h.hp) rec[h.seatId] = Math.max(0, h.respawnAt - t);
      }
      enemyRespawnTicks = Object.freeze(rec);
    }
    const inhibitors = w.fallenInhibitors.size
      ? freezeData([...w.fallenInhibitors].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map(s => ({ id: s.id, respawnTick: s.respawnAt })))
      : NO_INHIBITORS;
    const value = Object.freeze({
      epics: shared.epics,
      dragons: shared.dragons,
      soul: shared.soul,
      teamBuffs,
      killFeed: this.frozenKillFeed,
      enemyRespawnTicks,
      structureFeed: this.frozenStructureFeed,
      inhibitors,
    });
    if (sig) this.cachedPublic[side] = { sig, value };
    return value;
  }
  private buildIntel(side: Side): SenseIntel {
    const prevCamps = this.cachedCamps[side];
    if (!this.intelDirty[side] && !this.enemyCastsDirty[side] && this.cachedIntel[side] && prevCamps) {
      if (!this.hadAliveCamp[side]) return this.cachedIntel[side]!;
      let unchanged = true;
      for (let i = 0, len = this.regularEntries.length; i < len; i++) {
        const reg = this.regularEntries[i]!, m = reg.m;
        const aliveVis = m.hp > 0 && this.visible(side, m);
        const prev = prevCamps[m.id]!;
        if (aliveVis ? (prev.state !== 'alive' || prev.hp !== m.hp) : prev.state === 'alive') {
          unchanged = false; break;
        }
      }
      if (unchanged) return this.cachedIntel[side]!;
    }
    let camps = prevCamps;
    let hasAlive = false;
    if (!camps || this.intelDirty[side] || this.hadAliveCamp[side]) {
      const nextCamps: Record<EntityId, CampIntel> = {};
      for (let i = 0, len = this.regularEntries.length; i < len; i++) {
        const reg = this.regularEntries[i]!, m = reg.m;
        const v = this.visible(side, m);
        const entry = side === 'blue' ? reg.blue : reg.red;
        const prev = prevCamps?.[m.id];
        if (v && m.hp > 0) {
          hasAlive = true;
          nextCamps[m.id] = prev && prev.state === 'alive' && prev.hp === m.hp && prev.maxHp === m.maxHp
            ? prev
            : Object.freeze({ state: 'alive', hp: m.hp, maxHp: m.maxHp });
        } else if (entry.state === 'respawning' && entry.respawnTick !== null) {
          nextCamps[m.id] = prev && prev.state === 'respawning' && prev.respawnTick === entry.respawnTick
            ? prev
            : Object.freeze({ state: 'respawning', respawnTick: entry.respawnTick });
        } else if (entry.state === 'empty' && entry.firstSeenEmptyTick !== null) {
          nextCamps[m.id] = prev && prev.state === 'empty' && prev.lastSeenAliveTick === entry.lastSeenAliveTick && prev.firstSeenEmptyTick === entry.firstSeenEmptyTick
            ? prev
            : Object.freeze({ state: 'empty', lastSeenAliveTick: entry.lastSeenAliveTick, firstSeenEmptyTick: entry.firstSeenEmptyTick });
        } else {
          nextCamps[m.id] = prev && prev.state === 'unknown' && prev.lastSeenAliveTick === entry.lastSeenAliveTick
            ? prev
            : Object.freeze({ state: 'unknown', lastSeenAliveTick: entry.lastSeenAliveTick });
        }
      }
      camps = Object.freeze(nextCamps);
      this.cachedCamps[side] = camps;
    }
    if (this.enemyCastsDirty[side]) {
      const nextCasts: Partial<Record<SeatId, ObservedCastIntel[]>> = {};
      for (const foe of this.w.teams[opposite(side)]) {
        const casts = this.enemyCasts[side][foe.seatId];
        if (casts?.length) {
          nextCasts[foe.seatId] = freezeData(casts.map(c => ({ slot: c.slot, tick: c.tick, ...(c.spell && { spell: c.spell }) }))) as ObservedCastIntel[];
        }
      }
      this.cachedEnemyCasts[side] = Object.freeze(nextCasts);
      this.enemyCastsDirty[side] = false;
    }
    const value = Object.freeze({ camps, enemyCasts: this.cachedEnemyCasts[side] });
    this.hadAliveCamp[side] = hasAlive;
    this.intelDirty[side] = false;
    this.cachedIntel[side] = value;
    return value;
  }
  senseFor(h: Hero): Sense {
    let sense = this.sense(h.side);
    if (!this.w.lolRules) return sense;
    if (this.restrictedCastTick[h.index] === this.w.tick) {
      sense = { ...sense, visibleEnemies: sense.visibleEnemies.map(enemy => ({ ...enemy,
        observedCasts: enemy.observedCasts.filter(c => (this.witnesses.get(c) ?? -1) & (1 << h.index)) })) };
    }
    if (h.groveReadyAt?.size) {
      const groves = h.groveReadyAt;
      sense = { ...sense, monsters: sense.monsters.map(camp => {
        const ready = camp.hp ? groves.get(camp.id) : undefined;
        return ready === undefined ? camp : { ...camp, groveReadyInTicks: Math.max(0, ready - this.w.tick) };
      }) };
    }
    if ((h.nearsightUntil ?? 0) <= this.w.tick) return sense;
    const near = (u: { position: Vec2 }) => distance2(h.position, u.position) <= (h.nearsightRadius ?? 525) ** 2;
    const nearMonsters = sense.monsters.filter(near);
    const nearMonsterIds = new Set(nearMonsters.map(m => m.id));
    let intel = sense.intel;
    if (intel) {
      const camps: Record<EntityId, CampIntel> = {};
      for (const [id, c] of Object.entries(intel.camps)) {
        camps[id] = c.state === 'alive' && !nearMonsterIds.has(id)
          ? { state: 'unknown', lastSeenAliveTick: this.w.tick }
          : c;
      }
      intel = { ...intel, camps };
    }
    return { ...sense, visibleEnemies: sense.visibleEnemies.filter(near), minions: sense.minions.filter(near),
      structures: sense.structures.filter(near), monsters: nearMonsters, wards: sense.wards.filter(near),
      companions: sense.companions?.filter(near), activeSkillshots: sense.activeSkillshots.filter(near), lastSeenEnemies: {},
      ...(intel && { intel }) };
  }
  observation(h: Hero): PlayerObservation {
    return { tick: this.w.tick, gameTimeSec: this.w.tick / 20, self: this.self(h), myHeroSpec: activeKit(h), playbook: this.w.request.playbooks[h.side],
      ...(h.lolRules && { acceptedCasts: acceptedCasts(h, this.w.tick) }),
      allies: this.w.teams[h.side].filter(a => a !== h).map(a => this.self(a)), sense: this.senseFor(h), comms: this.w.bus.view(h) };
  }
  private math(h: Hero, sensedMinions: () => Sense['minions'], observedTick?: number): TickContext['math'] {
    return { predictIntercept: intercept,
      isBlockedByMinion: (a,b,width) => sensedMinions().some(m => m.side !== h.side && segmentDistance2(m.position,a,b) <= (width/2+27)**2),
      canExecute: (slot, id) => {
        const u = this.w.units.get(id);
        return !!u?.hp && u.side !== h.side && this.visibleTo(h, u) && this.w.skills.canExecute(h, slot, u);
      },
      estimateDamage: (slot,id) => {
        const u = this.w.units.get(id);
        return u?.hp && this.visibleTo(h,u) && (slot === 'AA' || SKILL_SLOTS.includes(slot)) ? estimate(this.w,h,slot,u,(observedTick ?? this.w.tick) + 1) : 0;
      },
    };
  }
  context(h: Hero): TickContext {
    const obs = freezeData(this.observation(h));
    const ctx = { ...obs, nav:this.nav[h.side], shop:createShopHelper(obs.self.inventory, h.lolRules, obs.self.gold, obs.self.level, h.spec.slug,
      !!(h.runeFx?.runes.has('magical_footwear') && !h.runeFx.footwearDone), h.runeFx?.cashBack), math:this.math(h,()=>obs.sense.minions,obs.tick) };
    snapshots.add(ctx);
    return Object.freeze(ctx);
  }
  /** Synchronous controllers can read the clock or inbox without serializing a whole team.
   * The borrowed facade lasts one callback; field projections are shared within the current frame. */
  borrowed(h: Hero): TickContext {
    const w = this.w;
    const ctx: TickContext = Object.assign(Object.create(Object.prototype, borrowedProperties), {
      playbook: w.request.playbooks[h.side], nav: this.nav[h.side], math: this.math(h, () => this.senseFor(h).minions),
    });
    borrowedSeats.set(ctx, { world: w, hero: h, allies: w.teams[h.side].filter(a => a !== h) });
    snapshots.add(ctx);
    return Object.freeze(ctx);
  }
}

