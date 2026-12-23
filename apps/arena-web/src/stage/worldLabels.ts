import { statAtLevel, type ChampionProfile } from '../data/champion-profile.js';
import {
  defaultRunePage, normalizeLegacyKeystone, RANGED_ATTACK_MIN_RANGE, resolveItemSpec, resolveRunePage, roleOf,
  SEAT_IDS, SHARD_VALUES, SKILL_SLOTS, sideOf,
  type KeystoneId, type ReplayFrameState, type SkillPrimitiveSpecV2, type SeatId, type Side,
} from '@arena/protocol';
import { bySeat, championKey, clamp, resolveChampion } from '../data/catalog.js';
import type { StageFrame } from './battlefield.js';

import type { HeroStatus } from '../services/stageReplay.js';
import { latest, type ReplayIndex } from '../services/replayIndex.js';
import { CombatCues } from './combatCues.js';
import { hasChampionPresentation, type Lineup } from './skillPresentation.js';

interface LabelAnchor { id: string; x: number; y: number; width: number; height: number; hero?: boolean; callout?: boolean; skillPill?: boolean; badgeWidth?: number; extraHeight?: number; compactExtra?: number; bodyHeight?: number }
export interface LabelBox extends LabelAnchor { compact: boolean; anchorX: number; anchorY: number }
const gap = 3;
const overlaps = (x: number, y: number, w: number, h: number, box: LabelBox) =>
  Math.abs(x - box.x) < (w + box.width) / 2 + gap && y > box.y - box.height - gap && y - h < box.y + gap;

/** Anchors use bottom centre, matching the CSS transform. Input order determines priority. */
export class ScreenLabelSolver {
  private offsets = new Map<string, { x: number; y: number; compact: boolean }>();
  private lastTick = -Infinity;
  reset() { this.offsets.clear(); this.lastTick = -Infinity; }
  checkpoint() { return { tick: Number.isFinite(this.lastTick) ? this.lastTick : null, offsets: [...this.offsets] }; }
  restore(state: ReturnType<ScreenLabelSolver['checkpoint']>) {
    this.lastTick = state.tick ?? -Infinity;
    this.offsets = new Map(state.offsets);
  }
  layout(anchors: readonly LabelAnchor[], width: number, height: number, t: number, dt: number) {
    if (t < this.lastTick || t - this.lastTick > 10) this.reset();
    const placed: LabelBox[] = [], offsets = new Map<string, { x: number; y: number; compact: boolean }>();
    // Reserve the projected faces before placing any name, spell pill or damage total.
    for (const a of anchors) if (a.bodyHeight) {
      placed.push({ id: a.id, x: a.x, y: a.y + a.bodyHeight + gap, anchorX: a.x, anchorY: a.y,
        width: a.bodyHeight * 1.2, height: a.bodyHeight, compact: false });
    }
    const reserved = placed.length;
    const blend = 1 - Math.exp(-16 * dt);
    for (const a of anchors) {
      const old = this.offsets.get(a.id);
      const spanX = old?.compact ? 232 : 216, spanY = old?.compact ? 152 : 138;
      const compact = !!a.hero && anchors.filter(b => b.hero && Math.abs(b.x - a.x) < spanX
        && Math.abs(b.y - a.y) < spanY).length > 3;
      const w = compact ? Math.max(a.callout || a.skillPill ? 90 : 68, a.badgeWidth ?? 0) : a.width;
      const h = compact ? 25 + (a.callout ? 17 : 0) + (a.compactExtra ?? a.extraHeight ?? 0) : a.height;
      const fitX = (x: number) => clamp(x, w / 2 + 2, width - w / 2 - 2);
      const fitY = (y: number) => clamp(y, h + 2, height - 2);
      function closest(x: number, y: number) {
        const start = { x: fitX(x), y: fitY(y) };
        if (!placed.some(b => overlaps(start.x, start.y, w, h, b))) return start;
        let best: { x: number; y: number } | undefined, cost = Infinity;
        // A minimum displacement touches an edge of an occupied box on at least one axis.
        const xs = [start.x, ...placed.flatMap(b => [fitX(b.x - (b.width + w) / 2 - gap), fitX(b.x + (b.width + w) / 2 + gap)])];
        for (const px of xs) {
          const dx = (px - x) ** 2 * 1.3;
          if (dx >= cost) continue;
          const column = placed.filter(b => Math.abs(px - b.x) < (w + b.width) / 2 + gap);
          for (const py of [start.y, ...column.flatMap(b => [fitY(b.y - b.height - gap), fitY(b.y + h + gap)])]) {
            const score = dx + (py - y) ** 2;
            if (score >= cost || column.some(b => overlaps(px, py, w, h, b))) continue;
            best = { x: px, y: py }; cost = score;
          }
        }
        return best;
      }
      let p = closest(a.x + .12 * (old?.x ?? 0), a.y + .12 * (old?.y ?? 0));
      if (!p) continue;
      if (old) p = closest(a.x + old.x + (p.x - a.x - old.x) * blend, a.y + old.y + (p.y - a.y - old.y) * blend) ?? p;
      placed.push({ ...a, ...p, width: w, height: h, compact, anchorX: a.x, anchorY: a.y });
      offsets.set(a.id, { x: p.x - a.x, y: p.y - a.y, compact });
    }
    this.lastTick = t; this.offsets = offsets;
    return placed.slice(reserved);
  }
}

export function worldLabelAnchors(
  frame: Pick<StageFrame, 'heads' | 'worldBars' | 'numbers' | 'ultCallouts'> &
    Partial<Pick<StageFrame, 'vitals' | 'skillCallouts'>>,
) {
  const anchors: LabelAnchor[] = [];
  for (const id of SEAT_IDS) {
    const head = frame.heads[id];
    if (!head.visible) continue;
    const skillPill = !!frame.skillCallouts?.[id];
    const callout = !skillPill && frame.ultCallouts.some(cast => cast.seat === id && cast.age < 24);
    const v = frame.vitals?.[id], m = v?.marks;
    const compactExtra = (v?.mount ? 15 : v?.resource && v.resource.type !== 'none' ? 1 : 0)
      + (m && (m.blood || m.deathSeconds) ? 13 : 0) + (skillPill ? 18 : 0);
    const extraHeight =
      (v?.mount ? 18 : v?.resource && v.resource.type !== 'none' ? 3 : 0) +
      (m && (m.blood || m.deathSeconds || m.charges) ? 13 : 0) +
      (skillPill ? 18 : 0) + (v?.statusBadges?.length ? 14 : 0);
    const nameWidth = (head.nameWidth ?? 0) + (v?.cc ? 30 : 0);
    anchors.push({
      id,
      extraHeight, compactExtra,
      badgeWidth: Math.max(nameWidth, 68 + (v?.statusBadges?.length ?? 0) * 22),
      bodyHeight: head.bodyHeight,
      x: head.x,
      y: head.y,
      width: Math.max(callout ? 108 : 96, nameWidth + 20),
      height: (callout ? 42 : 25) + extraHeight,
      hero: true,
      callout,
      skillPill,
    });
  }
  for (const bar of frame.worldBars) anchors.push({ id: 'bar/' + bar.id, x: bar.x, y: bar.y, width: 74, height: 23 });
  for (const n of frame.numbers) anchors.push({ id: n.id, x: n.x, y: n.y - 12 - 32 * n.progress,
    width: n.major ? 76 : (n.parts ?? 0) > 1 ? 88 : 62, height: n.major ? 27 : 23 });
  return anchors;
}

export const resourceColors = {
  mana: '#659df4',
  energy: '#f3cf54',
  fury: '#f16466',
  courage: '#f7b958',
  ferocity: '#ef9537',
  crimson_rush: '#d14569',
  none: 'transparent',
  ammo: '#f5eee1',
} as const;
export function kledMount(index: ReplayIndex, seat: SeatId, tick: number, state?: ReplayFrameState) {
  const swap = index.skaarl(seat, tick);
  const mounted = swap?.active ?? true;
  const age = swap ? tick - swap.tick : Infinity;
  const u = clamp(age / 7, 0, 1), ease = u * u * (3 - 2 * u);
  const scale = .8 + .35 * (mounted ? ease : 1 - ease);
  const courage = Math.round(clamp(state?.mana ?? 0, 0, 100));
  return { mounted, scale, label: mounted ? age < 24 ? '上马' : '骑乘' : '下马 · 勇气 ' + courage + '/100' };
}

export function resourceBar(
  hero: ChampionProfile,
  state?: ReplayFrameState,
  stats?: HeroStatus & { maxMana?: number },
  gritPercent?: number,
) {
  if (gritPercent !== undefined && championKey(hero) === 'sett') {
    const fraction = clamp(gritPercent / 100, 0, 1);
    return { type: 'fury' as const, color: fraction === 1 ? '#ff6344' : '#ffc754', fraction, rounds: undefined };
  }
  const type = stats?.resourceType ?? hero.resourceType ?? 'mana';
  const cap = { ammo: hero.lolChampionKey === '104' ? 2 : 4, energy: 200, fury: 100,
    courage: 100, ferocity: 4, crimson_rush: 2, none: 0, mana: stats?.maxMana ?? hero.baseStats.mana };
  const maximum = stats?.maxResource ?? cap[type];
  const value = clamp(stats?.resource ?? state?.mana ?? 0, 0, maximum);
  return {
    type,
    color: resourceColors[type],
    fraction: type === 'none' ? 0 : value / Math.max(1, maximum),
    rounds: type === 'ammo' ? Math.round(value) : undefined,
  };
}
export interface WorldMarks {
  blood: number;
  silver: number;
  deathSeconds: number;
  execute?: number;
  charges: string;
}
type MarkKind = 'blood' | 'silver' | 'death';
type MarkRow = { tick: number; stacks: number; end: number };
export function markKind(hero: ChampionProfile, id: string): MarkKind | undefined {
  const key = championKey(hero),
    name = id.toLowerCase();
  if (key === 'darius' || /hemorrhage|haemorrhage|blood_rage|bleed/.test(name)) return 'blood';
  if (key === 'vayne' || /silver_bolts/.test(name)) return 'silver';
  if (key === 'zed' || /death_mark/.test(name)) return 'death';
}
function markDuration(hero: ChampionProfile, kind: MarkKind) {
  const passive = hero.kit.passive.effect;
  const p = [
    ...(passive?.kind === 'primitive' ? [passive.primitive] : []),
    ...SKILL_SLOTS.flatMap((s) => hero.kit[s].primitives),
  ].find((p) => (p.id === 'P22' || p.id === 'P30') && markKind(hero, p.markId) === kind);
  return p && 'durationTicks' in p ? (p.durationTicks ?? 60) : { blood: 100, silver: 70, death: 60 }[kind];
}
// The S16 P15 ratio is only a cap. The Pyke hook compares absolute HP against level, bonus AD and lethality.
function pykeExecuteTrack(index: ReplayIndex, seat: SeatId, hero: ChampionProfile, damage: Extract<SkillPrimitiveSpecV2, { id: 'P15' }>['damage']) {
  const side = sideOf(seat), stats = index.stats[seat];
  const dragons = index.objectives.filter(e => e.creditedSide === side && e.element === 'infernal');
  const changes = new Set([...stats, ...dragons].map(e => e.tick));
  // Archived kits may contain only the three learned-rank anchors.
  const official = resolveChampion(hero.slug, [])?.kit.R.primitives.find(p => p.id === 'P15')?.damage;
  const levelBase = damage.baseByLevelByRank ?? official?.baseByLevelByRank;
  const lolRules = !!(hero.lolPatch || hero.useLolNonlinearGrowth);
  const assignment = lolRules ? index.replay.header.draft.assignments[seat] : undefined;
  const shardApMilli = assignment ? (() => {
    const keystone = normalizeLegacyKeystone(assignment.keystone ?? assignment.runes?.keystone ?? 'conqueror') as KeystoneId;
    const hints = { ranged: hero.baseStats.attackRange >= RANGED_ATTACK_MIN_RANGE, magicDamage: hero.class === 'Mage' };
    const page = assignment.runes ? resolveRunePage(assignment.runes, keystone, roleOf(seat), hints) : defaultRunePage(keystone, roleOf(seat), hints);
    return page.shards.reduce((sum, shard) => sum + (shard === 'adaptive_force' ? SHARD_VALUES.offense_adaptive_force.apMilli : 0), 0);
  })() : 0;
  return [...changes].sort((a, b) => a - b).map(tick => {
    const s = latest(stats, tick);
    if (!s?.skills.R.rank) return { tick, power: 0 };
    let ad = 0, ap = 0, hp = 0, pen = 0;
    for (const slot of s.inventory) if (slot) {
      const item = resolveItemSpec(slot.itemId, lolRules).stats;
      ad += item.attackDamage ?? 0; ap += item.abilityPower ?? 0; hp += item.health ?? 0; pen += item.armorPen ?? 0;
    }
    const baseAd = statAtLevel(hero, 'attackDamage', s.level);
    let attack = baseAd + ad;
    attack += Math.round(attack * dragons.filter(d => d.tick <= tick).length * .03);
    const converted = Math.floor(hp / 14);
    const shardAd = shardApMilli && ap <= ad + converted ? Math.round(shardApMilli * 6 / 10000) : 0;
    const bonus = Math.max(0, attack + converted + shardAd - baseAd);
    const rank = s.skills.R.rank - 1;
    const base = levelBase?.[s.level - 1]?.[rank] ?? damage.baseByRank?.[rank] ?? damage.base + damage.perRank * rank;
    const bonusAdBps = damage.bonusAttackDamageBpsByRank?.[rank] ?? damage.bonusAttackDamageBps ?? 0;
    const lethalityBps = damage.lethalityBpsByRank?.[rank] ?? official?.lethalityBpsByRank?.[rank] ?? 0;
    return { tick, power: base + Math.floor((bonus * bonusAdBps + pen * lethalityBps) / 10000) };
  });
}
export class WorldMarkTimeline {
  private readonly tracks = bySeat((): Record<MarkKind, MarkRow[]> => ({ blood: [], silver: [], death: [] }));
  private readonly thresholds: Partial<Record<Side, { cap: number; power?: ReturnType<typeof pykeExecuteTrack> }>> = {};
  constructor(
    private index: ReplayIndex,
    heroes: Lineup,
    cues = new CombatCues(index),
  ) {
    const seats = new Map(SEAT_IDS.map((id) => [index.replay.entities[index.heroes[id]]?.id, id]));
    // An absent stack count denotes one confirmed hit. A stats sample or a proc supplies an absolute count.
    type Change = { tick: number; end: number; stacks?: number };
    const changes = bySeat((): Record<MarkKind, Change[]> => ({ blood: [], silver: [], death: [] }));
    for (const source of SEAT_IDS) {
      const hero = heroes[source],
        key = championKey(hero);
      if (!hasChampionPresentation(hero)) continue;
      if (key === 'pyke') {
        const execute = hero.kit.R.primitives.find((p) => p.id === 'P15');
        if (execute) this.thresholds[sideOf(source) === 'blue' ? 'red' : 'blue'] = {
          cap: execute.healthThresholdBps / 10000,
          power: hero.hookId === 'pyke' ? pykeExecuteTrack(index, source, hero, execute.damage) : undefined,
        };
      }
      if (!['darius', 'vayne', 'zed'].includes(key)) continue;
      const kind = key === 'zed' ? 'death' : key === 'vayne' ? 'silver' : 'blood';
      const duration = markDuration(hero, kind);
      let previousTarget: SeatId | undefined;
      for (const cast of index.casts[source]) {
        const target = seats.get(cast.targetId ?? '');
        if (!target || sideOf(target) === sideOf(source)) continue;
        if (kind === 'death') {
          if (cast.slot === 'R') changes[target].death.push({ tick: cast.tick, stacks: 1, end: cast.tick + duration });
          continue;
        }
        if (
          cast.slot !== 'AA' &&
          !(kind === 'blood' && ['W', 'Q'].includes(cast.slot)) &&
          !(kind === 'silver' && cast.slot === 'E')
        )
          continue;
        const hit = cues
          .recent(Math.min(index.replay.header.durationTicks, cast.tick + 9))
          .find((h) => h.seat === target && h.cast === cast && h.damage > 0);
        if (!hit) continue;
        if (kind === 'silver' && previousTarget && previousTarget !== target)
          changes[previousTarget].silver.push({ tick: hit.tick, stacks: 0, end: hit.tick });
        previousTarget = target;
        changes[target][kind].push({ tick: hit.tick, end: hit.tick + duration });
      }
    }
    for (const proc of index.procs) {
      const target = seats.get(proc.targetId),
        hero = heroes[proc.sourceSeat],
        kind = markKind(hero, proc.markId);
      if (target && kind)
        changes[target][kind].push({
          tick: proc.tick,
          stacks: proc.stacks,
          end: proc.tick + (kind === 'death' ? 0 : markDuration(hero, kind)),
        });
    }
    for (const seat of SEAT_IDS) {
      for (const stats of index.stats[seat]) {
        if (!stats.marks) continue;
        const snapshot: Partial<Record<MarkKind, Change>> = {};
        for (const [name, mark] of Object.entries(stats.marks)) {
          const kind = markKind(heroes[mark.sourceSeat], name);
          if (kind) snapshot[kind] = { tick: stats.tick, stacks: mark.stacks, end: mark.expiresTick };
        }
        for (const kind of ['blood', 'silver', 'death'] as const)
          changes[seat][kind].push(snapshot[kind] ?? { tick: stats.tick, stacks: 0, end: stats.tick });
      }
      for (const kind of ['blood', 'silver', 'death'] as const) {
        const events = changes[seat][kind],
          rows = this.tracks[seat][kind];
        if (!events.length) continue;
        for (const kill of index.kills)
          if (kill.victim === seat) events.push({ tick: kill.tick, stacks: 0, end: kill.tick });
        for (const event of events.sort((a, b) => a.tick - b.tick)) {
          const previous = rows.at(-1);
          const prior = previous && previous.end > event.tick ? previous.stacks : 0;
          const stacks = event.stacks ?? (kind === 'silver' ? (prior % 3) + 1 : Math.min(5, prior + 1));
          const end = kind === 'silver' && stacks >= 3 ? Math.min(event.end, event.tick + 6) : event.end;
          rows.push({ tick: event.tick, stacks, end });
        }
      }
    }
  }
  sample(seat: SeatId, t: number, hpFraction: number): WorldMarks {
    const active = (k: MarkKind) => {
      const r = latest(this.tracks[seat][k], t);
      return r && t < r.end ? r : undefined;
    };
    const rule = this.thresholds[sideOf(seat)], death = active('death');
    const stats = latest(this.index.stats[seat], t);
    const threshold = rule?.power ? Math.min(rule.cap, (latest(rule.power, t)?.power ?? 0) / (stats?.maxHp ?? Infinity)) : rule?.cap;
    return {
      blood: Math.min(5, active('blood')?.stacks ?? 0),
      silver: Math.min(3, active('silver')?.stacks ?? 0),
      deathSeconds: death ? Math.ceil((death.end - t) / 20) : 0,
      execute: threshold && hpFraction > 0 && hpFraction <= Math.min(1, threshold + 0.15) ? threshold : undefined,
      charges: stats
        ? SKILL_SLOTS.flatMap((s) =>
            stats.skills[s].rank > 0 && stats.skills[s].charges !== undefined ? [s + '·' + stats.skills[s].charges] : [],
          ).join(' ')
        : '',
    };
  }
}
