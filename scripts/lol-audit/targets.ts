import { LOL_XP_CUMULATIVE_BY_LEVEL, SKILL_SLOTS, lolStatAtLevel } from '../../packages/protocol/src/index.js';
import type { ItemId, SkillSlot, TickAction } from '../../packages/protocol/src/index.js';
import { LOL_CATALOG } from '../../packages/hero-catalog/src/index.js';
import { frozenCalculation, frozenValue } from '../../packages/rift-sim/src/frozen-numbers.js';
import { RiftWorld } from '../../packages/rift-sim/src/world.js';
import { mitigated, owner } from '../../packages/rift-sim/src/combat.js';
import { activeKit, channeling, experience, refresh, skillPower } from '../../packages/rift-sim/src/entities.js';
import type {
  DamageSpec,
  Hero,
  RiftRequest,
  SynchronousSeatController,
  Unit,
} from '../../packages/rift-sim/src/entities.js';
import { cageCorners } from '../../packages/rift-sim/src/companions.js';
import { channelBarrage, chargeRequiresFullWindup } from '../../packages/rift-sim/src/hooks/channel.js';
import { hardControl } from '../../packages/rift-sim/src/s16-mechanics.js';
import { airborne } from '../../packages/rift-sim/src/displacement.js';
import { buy } from '../../packages/rift-sim/src/shop.js';
import { indirectDamage } from './source.js';
import { statParityArena } from '../../packages/rift-sim/test/fixtures.js';

const builds = {
  Fighter: ['black_cleaver', 'sterak_gage', 'death_dance'],
  Tank: ['jaksho_the_protean', 'warmogs_armor', 'frozen_heart'],
  Assassin: ['ghostblade', 'axiom_arc', 'serylda_grudge'],
  Mage: ['luden_echo', 'deathcap', 'void_staff'],
  Marksman: ['infinity_edge', 'phantom_dancer', 'lord_dominiks_regards'],
  Enchanter: ['moonstone_renewer', 'ardent_censer', 'redemption'],
  Engage: ['locket', 'knights_vow', 'zekes_convergence'],
} as const satisfies Record<string, readonly ItemId[]>;
// Percentage of full dummy health within 60 ticks. The upper bound applies to
// uncapped damage packets as well, so overkill cannot hide outlying magnitudes.
const burstBands = {
  Fighter: [8, 160],
  Tank: [4, 110],
  Assassin: [15, 195],
  Mage: [10, 185],
  Marksman: [10, 165],
  Enchanter: [3, 100],
  Engage: [4, 110],
} as const;
// Single-action HP budgets for a three-second window. Columns are AA, basic skill, ultimate.
// Longer-lived pets and fields retain their separate lifetime damage measurement.
const singleUpperPercent = {
  Fighter: [40, 70, 95],
  Tank: [35, 65, 85],
  Assassin: [45, 80, 100],
  Mage: [35, 80, 100],
  Marksman: [50, 75, 100],
  Enchanter: [30, 55, 80],
  Engage: [35, 60, 85],
} as const;
type Button = SkillSlot | 'AA';
type Trial = Button | 'combo' | 'idle';
type Witness = { tick: number; slot: Button; target: string };
const attackPassives: Record<string, [SkillSlot, number]> = {
  vayne: ['W', 3],
  vi: ['W', 3],
  gnar: ['W', 3],
  twisted_fate: ['E', 4],
  teemo: ['E', 1],
};
const followups: Record<string, readonly [number, Button][]> = {
  'caitlyn.W': [[48, 'AA']],
  'jinx.Q': [[7, 'AA']],
  'fiora.E': [
    [7, 'AA'],
    [42, 'AA'],
  ],
  'ekko.W': [[10, 'AA']],
  'yone.E': [[12, 'Q']],
  'xayah.W': [[8, 'AA']],
  'karma.R': [[12, 'Q']],
  'quinn.R': [[70, 'AA']],
  'evelynn.W': [[55, 'AA']],
  'ivern.W': [[12, 'AA']],
  'azir.W': [[15, 'AA']],
  'heimerdinger.R': [[12, 'W']],
  'qiyana.W': [[15, 'AA']],
  'kalista.W': [[18, 'AA']],
};
type Profile = keyof typeof builds;
type Target = 'squishy' | 'tank';
type Damage = {
  tick: number;
  source: string;
  hit: string;
  slot: SkillSlot | null;
  raw: number;
  type: string;
  healthBefore: number;
  dealt: number;
  uncapped: number;
};
function damageSpecs(value: unknown): DamageSpec[] {
  if (!value || typeof value !== 'object') return [];
  if ('type' in value && 'base' in value && 'attackDamageBps' in value) return [value as DamageSpec];
  return Object.values(value).flatMap(damageSpecs);
}
const idle: SynchronousSeatController = {
  contextLifetime: 'callback' as const,
  onTick: () => ({ action: {}, elapsedMs: 0 }),
};
const reference = LOL_CATALOG.find((h) => h.slug === 'ezreal')!;
function profile(h: Hero): Profile {
  if (h.spec.class === 'Support') return h.spec.archetype === 'hook_engage' ? 'Engage' : 'Enchanter';
  return h.spec.class;
}

type AuditRequest = RiftRequest & { settlementErrors: Set<string> };
function setup(req: AuditRequest, level: number, target: Target, scenario: string) {
  const w = new RiftWorld(req),
    h = w.heroes.B1,
    e = w.heroes.R1,
    ally = w.heroes.B5;
  for (const hero of w.heroList) {
    hero.runeFx = undefined;
    refresh(hero, 0);
  }
  for (const unit of [h, e, ally]) experience(unit, LOL_XP_CUMULATIVE_BY_LEVEL[level - 1]!, 0);
  const role = profile(h);
  const damage = damageSpecs(h.spec.kit);
  const ap = damage.reduce((a, d) => a + Math.max(d.abilityPowerBps, ...(d.abilityPowerBpsByRank ?? [])), 0);
  const ad = damage.reduce(
    (a, d) =>
      a +
      Math.max(d.attackDamageBps, ...(d.attackDamageBpsByRank ?? [])) +
      Math.max(d.bonusAttackDamageBps ?? 0, ...(d.bonusAttackDamageBpsByRank ?? [])),
    0,
  );
  const magicBuild = (role === 'Assassin' || role === 'Fighter') && ap > ad;
  const items: ItemId[] = builds[magicBuild ? 'Mage' : role].slice(0, level === 6 ? 1 : 3);
  h.gold = 20000;
  for (const item of items) if (!buy(h, item, 0)) throw Error(h.spec.slug + ' purchase failed ' + item);
  // Both target profiles use Ezreal's growth. Add the defensive stats from a
  // representative frontline build without importing reactive item effects.
  const targetStats = { ...e.items };
  for (const k of ['health', 'armor', 'magicResist'] as const) {
    const base = lolStatAtLevel(reference.baseStats[k], reference.growthPerLevelCenti![k], level);
    targetStats[k] = (targetStats[k] ?? 0) + base - e.stats[k];
  }
  if (target === 'tank') {
    const tank = w.heroes.R2;
    tank.gold = 20000;
    for (const item of builds.Tank.slice(0, level === 6 ? 1 : 3)) if (!buy(tank, item, 0)) throw Error(item);
    for (const k of ['health', 'armor', 'magicResist'] as const)
      targetStats[k] = (targetStats[k] ?? 0) + (tank.items[k] ?? 0);
  }
  e.items = targetStats;
  refresh(e, 0);
  e.hp = e.maxHp;
  h.hp = Math.floor(h.maxHp * 0.6);
  ally.hp = Math.floor(ally.maxHp * 0.4);
  w.place(h, { x: 7600, y: 8000 });
  w.place(e, { x: 7700, y: 8000 });
  w.place(ally, { x: 7600, y: 7870 });
  w.fog.refresh();
  // Raw scaling and mitigation projections can be fractional. Only settled engine outputs
  // enter health state and telemetry. Check these before a later tick can hide the error.
  const prefix = [h.spec.slug, level, target, scenario].join('/');
  const observed = new Set<string>();
  function check(value: number, field: string, unit: Unit) {
    if (Number.isSafeInteger(value) && value >= 0) return;
    const key = field + '/' + unit.id;
    if (observed.has(key)) return;
    observed.add(key);
    req.settlementErrors.add(
      prefix + ' tick ' + w.tick + ' ' + unit.id + ' ' + field + '=' + value + ' must be a nonnegative safe integer',
    );
  }
  const deal = w.damage.bind(w);
  w.damage = (src, dst, raw, type, hit, pet, token, killCredit) => {
    check(dst.hp, 'health before impact', dst);
    const settled = deal(src, dst, raw, type, hit, pet, token, killCredit);
    check(settled, 'settled damage', dst);
    check(dst.hp, 'health after impact', dst);
    return settled;
  };
  const observer = {
    ...ally,
    hooks: {
      allyAid: (_world, _watcher, _src, recipient, amount, mode) => {
        check(amount, mode, recipient);
        check(recipient.hp, 'health after aid', recipient);
        check(recipient.shield, 'shield after aid', recipient);
      },
    },
  } satisfies Hero;
  (w.aidObservers as Hero[]).push(observer);
  const step = w.step.bind(w);
  w.step = (seats) => {
    const result = step(seats);
    for (const unit of measured) {
      check(unit.hp, 'health', unit);
      check(unit.shield, 'shield', unit);
    }
    return result;
  };
  const measured = [h, e, ally];
  return { w, h, e, ally, role, items };
}

function runTrial(
  req: AuditRequest,
  level: number,
  target: Target,
  trial: Trial,
  friendlyBranch = false,
  controlActions?: readonly Witness[],
  echoOnCooldown = false,
  fullHealth = false,
  finishCombo = false,
) {
  const { w, h, e, ally, role, items } = setup(req, level, target, trial);
  const slug = h.spec.slug,
    ability = trial === 'combo' || trial === 'idle' || trial === 'AA' ? undefined : activeKit(h)[trial];
  if (echoOnCooldown) h.echoReady = Number.MAX_SAFE_INTEGER;
  const prep: string[] = [];
  const step = (n: number) => {
    for (let i = 0; i < n; i++) w.step(idle);
  };
  const preCast = (slot: Button, dst: Unit = e, pos = dst.position) => {
    if (slot === 'AA') step(Math.max(0, h.nextAttack - w.tick));
    if (w.skills.cast(h, { slot, targetUnitId: dst.id, targetPos: pos })) prep.push(slot);
    step(20);
  };
  const includes = (slot: SkillSlot) => trial === slot || trial === 'combo';
  const key = slug + '.' + trial,
    passiveSlot = attackPassives[slug]?.[0];
  const follow = followups[key] ?? [];
  const control = controlActions !== undefined;
  if (key === 'orianna.E') {
    w.place(ally, { x: 7850, y: 8000 });
    step(1);
    w.fog.refresh();
  }
  if (key === 'ivern.W') {
    w.place(e, { x: 7670, y: 8000 });
    w.fog.refresh();
  }
  if (key === 'qiyana.W') w.nav.addWall({ x: 7780, y: 8000 }, { x: 7800, y: 8030 }, 30);
  if (['azir.W', 'jinx.Q'].includes(key)) {
    w.place(e, { x: h.position.x + h.stats.attackRange + e.radius + 50, y: h.position.y });
    w.fog.refresh();
    prep.push('outside normal attack range');
  }
  if (key === 'kalista.W') {
    w.place(ally, { x: 7650, y: 7990 });
    w.fog.refresh();
    prep.push('oathsworn and Kalista alternate attacks');
    if (control) h.skills.W.rank = 0;
  }
  if (key === 'ekko.W' && control) h.skills.W.rank = 0;
  const passive = !!passiveSlot && trial === passiveSlot;
  if (control && passive && passiveSlot) h.skills[passiveSlot].rank = 0;
  if (slug === 'azir' && (trial === 'Q' || trial === 'E')) preCast('W', e, { x: h.position.x + 30, y: h.position.y });
  if (slug === 'orianna' && (trial === 'W' || trial === 'R')) preCast('Q');
  if (slug === 'kalista' && includes('E')) preCast('AA');
  if (slug === 'illaoi' && trial === 'W') preCast('R');
  if (slug === 'mel' && includes('R')) preCast('AA');
  if (slug === 'twitch' && includes('E')) preCast('AA');
  if (slug === 'tahm_kench' && includes('R') && !friendlyBranch) for (let i = 0; i < 3; i++) preCast('AA');
  if (slug === 'yunara' && includes('Q')) for (let i = 0; i < 4; i++) preCast('AA');
  if (slug === 'shyvana' && includes('R')) {
    while (h.mana < 100 && w.tick < 2400) step(1);
    prep.push('fully generated fury');
  }
  if (slug === 'belveth' && includes('R')) {
    const victim = w.heroes.R3;
    w.place(victim, { x: e.position.x + 15, y: e.position.y });
    w.damage(h, victim, 2 * victim.maxHp, 'true');
    prep.push('champion void coral');
  }
  if (slug === 'zoe' && includes('W')) {
    w.skills.cast(e, { slot: 'SUMMONER_2', targetUnitId: e.id });
    step(2);
    prep.push('enemy summoner shard');
  }
  if (slug === 'akshan' && includes('W')) {
    w.damage(e, w.heroes.B3, 2 * w.heroes.B3.maxHp, 'true');
    prep.push('target is a scoundrel');
  }
  if (slug === 'akshan' && includes('E')) {
    w.nav.addWall({ x: 7900, y: 7880 }, { x: 7900, y: 8120 }, 80);
    w.place(e, { x: 7550, y: 8330 });
    w.fog.refresh();
    prep.push('grapple wall');
  }
  if (slug === 'thresh' && trial === 'R') {
    const zone = ability?.primitives.find((p) => p.id === 'P19');
    if (zone) w.place(e, cageCorners(h.position, zone.radius)[0]!);
    w.fog.refresh();
    prep.push('target crossing cage edge');
  }
  if (ability?.primitives.some((p) => p.id === 'P26')) {
    airborne(w, e, 20, ally);
    prep.push('ally knockup');
  }
  if (slug === 'kalista' && includes('R')) prep.push('oathsworn B5 in range');
  // Keep the dummy's starting health comparable after earning marks and stacks.
  const missingHealth = damageSpecs(ability?.primitives).some(
    (d) => d.missingHealthDamageBps || d.targetMissingHealthBpsByRank?.some((n) => n > 0),
  );
  e.hp = missingHealth || (slug === 'kayle' && trial === 'E') ? Math.floor(e.maxHp * 0.5) : e.maxHp;
  if (key === 'ekko.W' && !fullHealth) e.hp = Math.floor(e.maxHp * 0.25);
  if (e.hp < e.maxHp) prep.push('target begins at ' + Math.round((100 * e.hp) / e.maxHp) + '% HP');
  const start = w.tick,
    maxHp = e.maxHp,
    hp = e.hp,
    armor = e.stats.armor,
    mr = e.stats.magicResist;
  let targetDeathTick: number | null = null;
  let casterDeathTick: number | null = null;
  let charmTicks = 0,
    tauntTicks = 0,
    minimumMr = mr;
  const damage: Damage[] = [],
    casts: { tick: number; slot: Button; target: string }[] = [],
    aid: { tick: number; mode: string; value: number; target: string }[] = [];
  const deal = w.damage.bind(w);
  w.damage = (src, dst, raw, type, hit = 'effect', pet, token, killCredit) => {
    const before = dst.hp,
      potential = dst === e ? mitigated(owner(src), dst, raw, type, w.tick) : 0;
    const value = deal(src, dst, raw, type, hit, pet, token, killCredit);
    if (dst === e && owner(src) === h)
      damage.push({
        tick: w.tick - start,
        source: src!.id,
        hit,
        slot: token?.slot ?? token?.credit?.slot ?? null,
        raw,
        type,
        healthBefore: before,
        dealt: value,
        uncapped: value === before && before > 0 ? Math.max(value, potential) : value,
      });
    return value;
  };
  // The engine emits these notifications only for positive heals and shields.
  // A synthetic observer is outside all world unit lists and has no effects.
  const observer = {
    ...ally,
    hooks: {
      allyAid: (_w, _observer, source, dst, value, mode) => {
        if (source === h) aid.push({ tick: w.tick - start, mode, value, target: dst.id });
      },
    },
  } satisfies Hero;
  (w.aidObservers as Hero[]).push(observer);
  const cast = w.skills.cast.bind(w.skills);
  w.skills.cast = (actor, action) => {
    const ok = cast(actor, action);
    if (ok && actor === h)
      casts.push({ tick: w.tick - start, slot: action.slot as Button, target: action.targetUnitId ?? '' });
    return ok;
  };
  const plannedCombo: Button[] =
    slug === 'azir' ? ['AA', 'W', 'Q', 'E', 'AA', 'R', 'AA'] : ['AA', 'Q', 'W', 'E', 'AA', 'R', 'AA'];
  const comboInputs = plannedCombo.filter((s) => s !== passiveSlot);
  const queue: Button[] = passive
    ? Array.from({ length: attackPassives[slug]![1] }, () => 'AA' as const)
    : trial === 'combo'
      ? [...comboInputs]
      : trial === 'idle'
        ? []
        : [trial];
  const empowered = ability?.primitives.some(
    (p) =>
      p.id === 'P29' ||
      p.id === 'P14' ||
      (p.id === 'P07' && p.hitMode === 'next_attack') ||
      (p.id === 'P18' && p.onHitDamage),
  );
  let aidTarget = false,
    previous = -1,
    retries = 0;
  const recastStages = new Set<string>();
  const horizon =
    trial === 'combo' || trial === 'idle'
      ? finishCombo
        ? 480
        : 160
      : Math.max(
          160,
          ...(ability?.primitives ?? []).map(
            (p) => p.castDelayTicks + ('durationTicks' in p ? (p.durationTicks ?? 0) : 0) + 20,
          ),
        );
  for (let t = 1; t <= horizon; t++) {
    let action: TickAction = {};
    if (!control) for (const [time, button] of follow) if (t === time) queue.push(button);
    if (
      !control &&
      key === 'gangplank.E' &&
      w.deployables.some((d) => d.variant === 'powder_keg' && d.hp === 1) &&
      !queue.includes('AA')
    )
      queue.push('AA');
    if (controlActions) {
      const order = controlActions.find((o) => o.tick === t);
      if (order) {
        const dst = w.units.get(order.target);
        if (dst) action = { cast: { slot: order.slot, targetUnitId: dst.id, targetPos: dst.position } };
      }
    } else if (
      queue.length &&
      targetDeathTick === null &&
      casterDeathTick === null &&
      (trial !== 'combo' || finishCombo || t <= 60) &&
      !h.attackAt &&
      !h.dash &&
      (!channeling(h, w.tick) || (h.charge && !chargeRequiresFullWindup(h, h.charge.slot)))
    ) {
      if (
        trial === 'combo' &&
        queue[0] === 'AA' &&
        (h.nextAttack > w.tick + 1 ||
          Math.hypot(h.position.x - e.position.x, h.position.y - e.position.y) > h.stats.attackRange + e.radius)
      ) {
        const next = queue.findIndex((k) => k !== 'AA');
        if (next >= 0) queue.unshift(...queue.splice(next, 1));
      }
      let slot = queue[0]!;
      if (h.charge) slot = h.charge.slot;
      const skill = slot === 'AA' ? undefined : activeKit(h)[slot];
      const friendly = skill?.primitives.some((p) => p.id === 'P16' && p.effect.kind === 'ally_arrival');
      const positiveAid = friendlyBranch || (['ivern', 'orianna'].includes(slug) && slot === 'E');
      let dst: Unit = aidTarget || friendly || positiveAid ? ally : e;
      let aim = { ...e.position };
      if (slug === 'irelia' && slot === 'E') aim.x += (h.skills.E.stage ?? 0) > 0 ? 120 : -120;
      if (slug === 'azir' && slot === 'Q') aim.x += 180;
      if (key === 'qiyana.W' && slot === 'W') aim = { x: 7780, y: 8000 };
      if (key === 'ivern.W' && slot === 'W') aim = h.position;
      if (slug === 'akshan' && slot === 'E') aim = { x: 7900, y: 8000 };
      const summon = w.deployables.find(
        (d) =>
          d.owner === h &&
          d.hp &&
          ((slug === 'gangplank' && d.variant === 'powder_keg') ||
            (slug === 'illaoi' && trial === 'E' && d.variant === 'spirit')),
      );
      if (slot === 'AA' && summon) action = { cast: { slot, targetUnitId: summon.id, targetPos: summon.position } };
      else {
        if (slug === 'yasuo' && slot === 'R' && trial === 'combo' && e.airborneUntil <= w.tick) {
          airborne(w, e, 20, ally);
          prep.push('ally knockup');
        }
        if (skill?.targeting === 'self' && !(h.skills[slot as SkillSlot].stage ?? 0)) dst = h;
        action = { cast: { slot, targetUnitId: dst.id, targetPos: aim } };
      }
      previous = casts.length;
    } else previous = -1;
    if (
      (trial === 'combo' || empowered) &&
      e.hp &&
      Math.hypot(h.position.x - e.position.x, h.position.y - e.position.y) > h.stats.attackRange + e.radius
    )
      action = { ...action, move: { mode: 'path_to', target: { ...e.position } } };
    const seats: SynchronousSeatController = {
      contextLifetime: 'callback',
      onTick: (id) => {
        if (id === ally.id && key === 'kalista.W' && t === 2)
          return { action: { cast: { slot: 'AA', targetUnitId: e.id } }, elapsedMs: 0 };
        if (id === e.id && t === 12 && ['annie.E', 'rammus.W', 'mel.W'].includes(key))
          return {
            action: {
              cast: {
                slot: key === 'mel.W' ? 'Q' : 'AA',
                targetUnitId: key === 'annie.E' ? ally.id : h.id,
                targetPos: key === 'annie.E' ? ally.position : h.position,
              },
            },
            elapsedMs: 0,
          };
        return { action: id === h.id ? action : {}, elapsedMs: 0 };
      },
    };
    w.step(seats);
    if (!e.hp && targetDeathTick === null) targetDeathTick = t;
    if (!h.hp && casterDeathTick === null) casterDeathTick = t;
    if (e.taunted > w.tick) {
      if (e.tauntMode === 'charm') charmTicks++;
      else tauntTicks++;
    }
    minimumMr = Math.min(minimumMr, e.stats.magicResist);
    if (
      trial !== 'idle' &&
      trial !== 'AA' &&
      trial !== 'combo' &&
      !passive &&
      (key !== 'yone.E' || t > 30) &&
      (h.skills[trial].recastUntil ?? 0) > w.tick &&
      !queue.includes(trial)
    ) {
      const key = [trial, h.skills[trial].stage, h.skills[trial].recastUntil].join('/');
      if (!recastStages.has(key)) {
        queue.push(trial);
        recastStages.add(key);
      }
    }
    if (previous >= 0) {
      const didCast = casts.length > previous;
      if (didCast) {
        const used = casts.at(-1)!.slot;
        if (used === queue[0] && (!h.charge || chargeRequiresFullWindup(h, h.charge.slot))) queue.shift();
        if (trial !== 'combo' && used === trial && !h.charge) {
          const mark = ability?.primitives.find((p) => p.id === 'P22' && p.trigger === 'max_stacks');
          if (mark?.id === 'P22' && !queue.includes('AA')) for (let i = 0; i < mark.maxStacks; i++) queue.push('AA');
          if (((empowered && !follow.length) || (slug === 'illaoi' && trial === 'E')) && !queue.includes('AA'))
            queue.push('AA');
        }
        aidTarget = false;
        retries = 0;
      } else {
        retries++;
        aidTarget = !aidTarget && queue[0] !== 'AA';
        if (trial === 'combo' && !h.charge && queue[0] !== 'AA' && retries >= 4) {
          queue.push(queue.shift()!);
          retries = 0;
        }
      }
    }
  }
  // A barrage has multiple declared strikes distributed over time. Its whole channel
  // consumes the role's three-second damage budget, while each impact retains the single-action limit.
  const parts = ability?.primitives ?? [];
  const scheduled = trial === 'R' ? channelBarrage(h, trial, h.skills.R.rank) : undefined;
  const barrage = scheduled?.waves ?? (
    trial === 'R' &&
    parts.length > 1 &&
    parts.every((p) => p.id === parts[0]!.id && ['P01', 'P02', 'P06'].includes(p.id)) &&
    parts.reduce((n, p) => n + p.castDelayTicks, 0) >= 20
      ? parts.length
      : 0);
  const total = (within: number) => damage.filter((x) => x.tick <= within).reduce((n, x) => n + x.dealt, 0);
  return {
    trial,
    barrage,
    barrageSchedule: scheduled,
    role,
    items,
    level,
    target,
    passive,
    control,
    indirect: indirectDamage.has(key),
    combo:
      trial === 'combo'
        ? {
            required: comboInputs,
            accepted: casts.filter((c) => c.tick <= 60).map((c) => c.slot),
            acceptedByDeadline: casts.filter((c) => c.tick <= (finishCombo ? horizon : 60)),
            unexecuted: [...queue],
            complete: queue.length === 0,
            endState: {
              targetDeathTick,
              casterDeathTick,
              resourceType: h.spec.resourceType,
              pendingCosts: queue.map((slot) =>
                slot === 'AA' ? 0 : (activeKit(h)[slot].manaCostByRank[h.skills[slot].rank - 1] ?? 0),
              ),
              targetHealth: e.hp,
              targetInitialHealth: hp,
              casterHealth: h.hp,
              casterResource: h.mana,
              targetDistance: Math.round(Math.hypot(e.position.x - h.position.x, e.position.y - h.position.y)),
              cooldowns: Object.fromEntries(SKILL_SLOTS.map((slot) => [slot, h.skills[slot].cooldownTicks])),
            },
            actualAutos: casts.filter((c) => c.slot === 'AA' && c.tick <= 60).length,
            attackDamagePackets: damage.filter((d) => d.tick <= 60 && d.hit === 'attack' && d.source === h.id && d.dealt > 0)
              .length,
            lateHits: damage.filter((d) => d.tick > 60 && d.dealt > 0),
            lateDamage: total(horizon) - total(60),
          }
        : undefined,
    friendlyBranch,
    maxHp,
    initialHp: hp,
    armor,
    mr,
    prep,
    casts,
    damage,
    aid,
    conditions: {
      expiredBites: null as ReturnType<typeof measureWoundBites> | null,
      woundBites: null as ReturnType<typeof measureWoundBites> | null,
      charmTicks,
      tauntTicks,
      mrLoss: mr - minimumMr,
      monsterDamage: null as number | null,
      attackCadence: null as { active: number[]; control: number[] } | null,
      lowHealthRatioProbe: null as { expected: number; actual: number; highHealthPackets: number } | null,
    },
    abilityPower: h.stats.abilityPower,
    damage60: total(60),
    damageFull: total(horizon),
    horizon,
    rank: ability ? h.skills[trial as SkillSlot].rank : null,
    primitives: ability?.primitives.map((p) => p.id),
    expectsDamage:
      ability &&
      (damageSpecs(ability.primitives).some((d) => skillPower(h, d, h.skills[trial as SkillSlot].rank, e) > 0) ||
        (indirectDamage.has(key) && !['evelynn.W', 'rammus.E', 'locke.W'].includes(key))),
    singleImpact:
      !scheduled && !h.hooks && ability?.primitives.length === 1 && ['P01', 'P02', 'P04', 'P06'].includes(ability.primitives[0]!.id),
    damageBySource: {} as Record<string, number>,
    attributedDamage: 0,
    hpPercent: 0,
    expectsAid:
      key === 'locke.W'
        ? ['heal' as const]
        : ability?.primitives.flatMap((p) =>
            p.id === 'P17'
              ? [p.mode]
              : p.id === 'P16' && p.effect.kind === 'ally_arrival'
                ? ['shield' as const]
                : p.id === 'P05' && p.healPerChampion > 0
                  ? ['heal' as const]
                  : [],
          ),
    empowered: !!empowered,
  };
}

function monsterEffect(req: AuditRequest, level: number, target: Target, slot: SkillSlot) {
  const measure = (activate: boolean) => {
    const { w, h } = setup(req, level, target, 'monster ' + slot);
    const monster = w.monsters.find((m) => m.kind === 'blue_buff')!;
    while (!monster.hp) w.step(idle);
    w.place(h, { x: monster.home.x + 80, y: monster.home.y });
    w.fog.refresh();
    let dealt = 0;
    const damage = w.damage.bind(w);
    h.echoReady = Number.MAX_SAFE_INTEGER;
    w.damage = (src, dst, raw, type, hit, pet, token, killCredit) => {
      const value = damage(src, dst, raw, type, hit, pet, token, killCredit);
      if (src === h && dst === monster) dealt += value;
      return value;
    };
    if (activate) w.skills.cast(h, { slot, targetUnitId: monster.id, targetPos: monster.position });
    for (let n = 0; n < 55; n++) w.step(idle);
    if (slot === 'W') w.skills.cast(h, { slot: 'AA', targetUnitId: monster.id, targetPos: monster.position });
    for (let n = 0; n < 14; n++) w.step(idle);
    return dealt;
  };
  return measure(true) - measure(false);
}
function attackCadence(req: AuditRequest, level: number, target: Target) {
  const measure = (active: boolean) => {
    const { w, h, e } = setup(req, level, target, 'attack cadence');
    if (active) w.skills.cast(h, { slot: 'E', targetUnitId: e.id, targetPos: e.position });
    const hits: number[] = [];
    const damage = w.damage.bind(w);
    w.damage = (src, dst, raw, type, hit, pet, token, killCredit) => {
      const amount = damage(src, dst, raw, type, hit, pet, token, killCredit);
      if (src === h && dst === e && hit === 'attack' && amount > 0) hits.push(w.tick);
      return amount;
    };
    const seats: SynchronousSeatController = {
      contextLifetime: 'callback',
      onTick: (id) => ({ action: id === h.id ? { cast: { slot: 'AA', targetUnitId: e.id } } : {}, elapsedMs: 0 }),
    };
    for (let i = 0; i < 100; i++) w.step(seats);
    return hits;
  };
  return { active: measure(true), control: measure(false) };
}
function measureWoundBites(req: AuditRequest, level: number, target: Target, waitForExpiry = false) {
  const { w, h, e } = setup(req, level, target, 'W wound comparison');
  const heals: { tick: number; amount: number }[] = [];
  const hits: { tick: number; raw: number; dealt: number }[] = [];
  const damage = w.damage.bind(w);
  w.damage = (src, dst, raw, type, hit, pet, token, killCredit) => {
    const dealt = damage(src, dst, raw, type, hit, pet, token, killCredit);
    if (src === h && dst === e && token?.slot === 'W' && dealt > 0) hits.push({ tick: w.tick, raw, dealt });
    return dealt;
  };
  const observer = {
    ...h,
    hooks: {
      allyAid: (_world, _watcher, src, dst, value, mode) => {
        if (src === h && dst === h && mode === 'heal') heals.push({ tick: w.tick, amount: value });
      },
    },
  } satisfies Hero;
  (w.aidObservers as Hero[]).push(observer);
  const cast = () => {
    // Begin between natural regeneration ticks, and capture only W's close-range impact.
    while (w.tick % 20 === 0 || w.tick % 20 >= 15) w.step(idle);
    const at = w.tick,
      manaBefore = h.mana,
      healthBefore = h.hp,
      enemyBefore = e.hp,
      healStart = heals.length,
      hitStart = hits.length;
    const accepted = w.skills.cast(h, { slot: 'W', targetUnitId: e.id, targetPos: e.position });
    const cooldown = h.skills.W.cooldownTicks;
    for (let n = 0; n < 5; n++) w.step(idle);
    const mark = e.marks['frenzy_maul_' + h.seatId];
    return {
      at,
      accepted,
      cooldown,
      manaSpent: manaBefore - h.mana,
      healthBefore,
      healthAfter: h.hp,
      enemyBefore,
      enemyAfter: e.hp,
      heal: heals.slice(healStart).reduce((n, ev) => n + ev.amount, 0),
      hits: hits.slice(hitStart),
      markExpires: mark?.expiresTick ?? null,
      markSource: mark?.sourceSeat ?? null,
    };
  };
  const first = cast();
  while (h.skills.W.cooldownTicks > 0) w.step(idle);
  const readyAt = w.tick;
  if (waitForExpiry && first.markExpires !== null) while (w.tick <= first.markExpires) w.step(idle);
  const second = cast();
  const rank = h.skills.W.rank;
  return {
    rank,
    baseCooldown: h.spec.kit.W.cooldownTicksByRank[rank - 1]!,
    itemAbilityHaste: h.items.abilityHaste ?? 0,
    observedMarkDuration: first.markExpires !== null && first.hits[0] ? first.markExpires - first.hits[0].tick : null,
    first,
    second,
    readyAt,
    waitForExpiry,
  };
}

function belvethUltimateAttacks(req: AuditRequest, level: number, target: Target, learned: boolean) {
  const { w, h, e } = setup(req, level, target, learned ? 'R consecutive attacks' : 'unlearned R consecutive attacks');
  if (!learned) h.skills.R.rank = 0;
  const expected = learned ? Math.floor(frozenCalculation(h, 'R', 'FinalOnHitDamage', e)) : 0;
  const impacts: { tick: number; type: string; hit: string; raw: number; dealt: number }[] = [];
  const damage = w.damage.bind(w);
  w.damage = (src, dst, raw, type, hit = 'effect', pet, token, killCredit) => {
    const dealt = damage(src, dst, raw, type, hit, pet, token, killCredit);
    if (src === h && dst === e) impacts.push({ tick: w.tick, type, hit, raw, dealt });
    return dealt;
  };
  const orders: number[] = [];
  const seats: SynchronousSeatController = {
    contextLifetime: 'callback',
    onTick: (id) => ({
      action: id === h.id && orders.length < 2 ? { cast: { slot: 'AA', targetUnitId: e.id } } : {},
      elapsedMs: 0,
    }),
  };
  for (let i = 0; i < 100; i++) {
    w.step(seats);
    if (h.lastAttack === w.tick) orders.push(w.tick);
  }
  return { rank: h.skills.R.rank, expected, orders, impacts };
}
/** Isolated skill mechanics retain source, recipient, token and impact timing, including zero-damage attempts. */
function mechanicsWorld(req: AuditRequest, level: number, target: Target, scenario: string) {
  const arena = setup(req, level, target, scenario),
    { w, h, e } = arena;
  const packets: {
    tick: number;
    source: string;
    target: string;
    type: string;
    hit: string;
    slot: SkillSlot | null;
    stage: number | null;
    killCredit: string | null;
    raw: number;
    dealt: number;
  }[] = [];
  const aid: { tick: number; source: string; target: string; mode: string; value: number }[] = [];
  const damage = w.damage.bind(w);
  w.damage = (src, dst, raw, type, hit = 'effect', pet, token, killCredit) => {
    const value = damage(src, dst, raw, type, hit, pet, token, killCredit);
    if (dst === e || dst === h)
      packets.push({
        tick: w.tick,
        source: src?.id ?? '',
        target: dst.id,
        type,
        hit,
        slot: token?.slot ?? token?.credit?.slot ?? null,
        stage: token?.stage ?? null,
        killCredit: killCredit?.id ?? null,
        raw,
        dealt: value,
      });
    return value;
  };
  const observer = {
    ...h,
    hooks: {
      allyAid: (_w, _watcher, src, dst, value, mode) =>
        aid.push({ tick: w.tick, source: src.id, target: dst.id, mode, value }),
    },
  } satisfies Hero;
  (w.aidObservers as Hero[]).push(observer);
  const advance = (ticks: number) => {
    for (let t = 0; t < ticks; t++) w.step(idle);
  };
  const cast = (actor: Hero, slot: Button, dst: Unit, aim = dst.position) =>
    w.skills.cast(actor, { slot, targetUnitId: dst.id, targetPos: aim });
  // Keep item stats and inventory identical. Isolate the skill from an available Luden's Echo proc.
  h.echoReady = Number.MAX_SAFE_INTEGER;
  return { ...arena, packets, aid, advance, cast };
}

function measureGwen(req: AuditRequest, level: number, target: Target, violations: string[]) {
  const fail = (slot: string, detail: string) => violations.push(['gwen', level, target, slot].join('/') + ' ' + detail);
  const aa = mechanicsWorld(req, level, target, 'Thousand Cuts attack');
  const expected = aa.e.maxHp * frozenCalculation(aa.h, 'P', 'PercentHealth1000Cuts', aa.e);
  const accepted = aa.cast(aa.h, 'AA', aa.e);
  aa.advance(18);
  const passive = aa.packets.filter(
    (p) => p.source === aa.h.id && p.target === aa.e.id && p.hit === 'effect' && p.type === 'magic',
  );
  const heal = aa.aid.filter((a) => a.source === aa.h.id && a.target === aa.h.id && a.mode === 'heal');
  const expectedHeal = Math.round(
    Math.min(
      frozenCalculation(aa.h, 'P', 'HealCap'),
      (passive[0]?.dealt ?? 0) * frozenCalculation(aa.h, 'P', 'HealingPercent'),
    ),
  );
  if (
    !accepted ||
    passive.length !== 1 ||
    Math.abs(passive[0]!.raw - expected) > 1 ||
    heal.length !== 1 ||
    heal[0]?.value !== expectedHeal ||
    expectedHeal <= 0
  )
    fail('P', 'missing max-health attack damage or self-heal');
  const snip = (count: number, edge = false) => {
    const a = mechanicsWorld(req, level, target, 'Snip stacks ' + count + (edge ? ' edge' : ' center'));
    const training = a.w.heroes.R2;
    a.w.place(training, { x: a.h.position.x + 80, y: a.h.position.y + 60 });
    a.w.fog.refresh();
    const preparation: number[] = [];
    for (let i = 0; i < count; i++) {
      a.advance(Math.max(0, a.h.nextAttack - a.w.tick));
      if (a.cast(a.h, 'AA', training)) preparation.push(a.w.tick);
      a.advance(15);
    }
    a.w.place(training, { x: 12500, y: 7900 });
    const origin = { ...a.h.position };
    a.w.place(a.e, { x: origin.x + 320, y: origin.y + (edge ? 100 : 0) });
    a.w.fog.refresh();
    const stacks = a.h.marks.snippy?.stacks ?? 0;
    const start = a.w.tick;
    const cast = a.cast(a.h, 'Q', a.e, { x: origin.x + 400, y: origin.y });
    a.advance(30);
    const hits = a.packets.filter(
      (p) => p.tick >= start && p.source === a.h.id && p.target === a.e.id && p.slot === 'Q' && p.dealt > 0,
    );
    const magic = hits.filter((p) => p.hit === 'spell' && p.type === 'magic');
    const converted = hits.filter((p) => p.hit === 'spell' && p.type === 'true');
    const cuts = hits.filter((p) => p.hit === 'effect' && p.type === 'magic');
    if (
      !cast ||
      preparation.length !== count ||
      stacks !== count ||
      magic.length !== count + 2 ||
      converted.length !== (edge ? 0 : count + 2) ||
      cuts.length !== (edge ? 0 : count + 2)
    )
      fail(
        'Q',
        'incorrect ' +
          (edge ? 'edge' : 'center') +
          ' hit count at ' +
          count +
          ' stacks: ' +
          [magic.length, converted.length, cuts.length],
      );
    const damageFormulaMatches = magic.every((p, i) => {
      const name = i === magic.length - 1 ? 'FinalSwipeDamage' : 'MiniSwipeDamage';
      const base = frozenCalculation(a.h, 'Q', name, a.e);
      return (
        Math.abs(p.raw - base * (edge ? 1 : 0.5)) <= 1 && (edge || Math.abs((converted[i]?.raw ?? 0) - base * 0.5) <= 1)
      );
    });
    if (!damageFormulaMatches) fail('Q', 'incorrect snip base damage or center conversion');
    return { preparation, stacks, cast, packets: hits };
  };
  const r = mechanicsWorld(req, level, target, 'Needlework three casts');
  const lockout = Math.round(20 * frozenValue(r.h, 'R', 'LockoutTime'));
  const order = (phase: number) => {
    const tick = r.w.tick,
      accepted = r.cast(r.h, 'R', r.e);
    return { phase, tick, accepted };
  };
  const orders = [order(0)];
  for (let phase = 1; phase <= 2; phase++) {
    r.advance(lockout - 1);
    orders.push(order(phase));
    r.advance(1);
    orders.push(order(phase));
  }
  r.advance(60);
  const needles = r.packets.filter((p) => p.source === r.h.id && p.target === r.e.id && p.slot === 'R' && p.dealt > 0);
  const acceptedTicks = orders.filter((o) => o.accepted).map((o) => o.tick);
  if (acceptedTicks.join(',') !== [0, lockout, 2 * lockout].join(','))
    fail('R', 'incorrect recast lockout ' + acceptedTicks.join(','));
  for (const stage of [0, 1, 2]) {
    const hits = needles.filter((p) => p.stage === stage);
    if (
      hits.filter((p) => p.hit === 'spell').length !== 2 * stage + 1 ||
      hits.filter((p) => p.hit === 'effect').length !== 2 * stage + 1
    )
      fail('R', 'incorrect stage ' + (stage + 1) + ' needle or passive count');
  }
  const expired = mechanicsWorld(req, level, target, 'Needlework expired recast');
  const opened = expired.cast(expired.h, 'R', expired.e);
  expired.advance((expired.h.spec.kit.R.recastWindowTicks ?? 120) + 1);
  const stale = expired.cast(expired.h, 'R', expired.e);
  if (!opened || stale) fail('R', 'expired recast remained usable');
  const dash = mechanicsWorld(req, level, target, 'Skip and Slash empowered attack');
  const baseRange = dash.h.stats.attackRange,
    baseSpeed = dash.h.stats.attacksPerThousandTicks;
  const dashAccepted = dash.cast(dash.h, 'E', dash.e, dash.h.position);
  dash.advance(12);
  const range = dash.h.stats.attackRange,
    speed = dash.h.stats.attacksPerThousandTicks,
    cd = dash.h.skills.E.cooldownTicks;
  const attack = dash.cast(dash.h, 'AA', dash.e);
  dash.advance(16);
  const bonusRaw = frozenCalculation(dash.h, 'E', 'OnHitDamage', dash.e);
  const extra = dash.packets.filter(
    (p) => p.source === dash.h.id && p.target === dash.e.id && p.hit === 'effect' && p.type === 'magic',
  );
  if (
    !dashAccepted ||
    !attack ||
    range <= baseRange ||
    speed <= baseSpeed ||
    extra.length !== 2 ||
    !extra.some((p) => Math.abs(p.raw - bonusRaw) <= 1) ||
    dash.h.skills.E.cooldownTicks >= cd - 16
  )
    fail('E', 'missing empowered attack, range, speed, or first-hit cooldown refund');
  const mist = (distance: number, withMist: boolean) => {
    const a = mechanicsWorld(req, level, target, 'Hallowed Mist ' + distance);
    a.w.place(a.e, { x: a.h.position.x + distance, y: a.h.position.y });
    a.w.fog.refresh();
    if (withMist) a.cast(a.h, 'W', a.h);
    a.advance(5);
    const fromAttacker = a.cast(a.e, 'AA', a.h);
    a.advance(25);
    const dealt = a.packets.filter((p) => p.source === a.e.id && p.target === a.h.id).reduce((n, p) => n + p.dealt, 0);
    return { distance, withMist, fromAttacker, dealt };
  };
  const radius = frozenValue(aa.h, 'W', 'ZoneRadius'),
    inside = mist(100, true),
    outside = mist(radius + 100, true),
    noMist = mist(radius + 100, false);
  if (inside.dealt <= 0 || outside.dealt !== 0 || noMist.dealt <= 0) fail('W', 'incorrect inside/outside targeting');
  return {
    passive: { targetMaxHp: aa.e.maxHp, expected, expectedHeal, packets: aa.packets, heal },
    zero: snip(0),
    full: snip(4),
    edge: snip(0, true),
    ultimate: { lockout, orders, needles, lateRecast: { tick: expired.w.tick, accepted: stale } },
    dash: {
      baseRange,
      range,
      baseSpeed,
      speed,
      cdBeforeAttack: cd,
      cdAfter16Ticks: dash.h.skills.E.cooldownTicks,
      expectedOnHit: bonusRaw,
      packets: dash.packets,
    },
    mist: { radius, inside, outside, noMist },
  };
}

function measureMilio(req: AuditRequest, level: number, target: Target, violations: string[]) {
  const run = (button: 'AA' | 'Q', empower: boolean, selfCast = false) => {
    const a = mechanicsWorld(req, level, target, 'Fired Up ' + (selfCast ? 'self ' : 'ally ') + button);
    const ally = selfCast ? a.h : a.w.heroes.B2;
    if (!selfCast) experience(ally, LOL_XP_CUMULATIVE_BY_LEVEL[level - 1]!, 0);
    a.w.place(ally, { x: a.e.position.x - 110, y: a.e.position.y + 20 });
    a.w.fog.refresh();
    const granted = empower && a.cast(a.h, 'E', ally);
    a.advance(6);
    const chargeSource = ally.marks.milio_fired_up?.sourceSeat ?? null;
    const shield = ally.shield;
    const first = a.cast(ally, button, a.e);
    a.advance(65);
    const repeatAt = a.w.tick,
      second = a.cast(ally, 'AA', a.e);
    a.advance(50);
    return {
      empower,
      granted,
      chargeSource,
      shield,
      chargeAfterHit: ally.marks.milio_fired_up?.stacks ?? 0,
      ally: ally.id,
      allyAttackDamage: ally.stats.attackDamage,
      button,
      first,
      repeatAt,
      second,
      expectedBurst: ally.stats.attackDamage * frozenCalculation(a.h, 'P', 'ADBurstRatio', a.e),
      expectedBurn: frozenCalculation(a.h, 'P', 'BurnDamage', a.e),
      packets: a.packets.filter((p) => p.target === a.e.id && p.dealt > 0),
    };
  };
  const tests = (['AA', 'Q'] as const).map((button) => {
    const active = run(button, true),
      control = run(button, false);
    const ownFirst = active.packets.filter(
      (p) =>
        p.source === active.ally && p.tick < active.repeatAt && (button === 'AA' ? p.hit === 'attack' : p.slot === button),
    );
    const firstAt = ownFirst[0]?.tick;
    const credited = active.packets.filter((p) => p.source === 'B1');
    const burst = credited.filter((p) => p.tick === firstAt);
    const burn = credited.filter((p) => p.tick !== firstAt && p.tick < active.repeatAt);
    if (
      !active.granted ||
      active.chargeSource !== 'B1' ||
      active.shield <= 0 ||
      active.chargeAfterHit !== 0 ||
      control.chargeSource !== null ||
      !active.first ||
      !active.second ||
      ownFirst.length !== 1 ||
      !control.first ||
      !control.second ||
      control.packets.some((p) => p.source === 'B1') ||
      credited.some((p) => p.killCredit !== active.ally || p.type !== 'magic' || p.hit !== 'proc') ||
      burst.length !== 1 ||
      burn.length !== 6 ||
      burn.some((p, i) => p.tick !== (firstAt ?? 0) + 5 * (i + 1) || p.type !== 'magic' || p.hit !== 'proc') ||
      Math.abs((burst[0]?.raw ?? 0) - active.expectedBurst) > 1 ||
      Math.abs(burn.reduce((n, p) => n + p.raw, 0) - active.expectedBurn) > 1 ||
      credited.some((p) => p.tick >= active.repeatAt)
    )
      violations.push(
        ['milio', level, target, 'P', button].join('/') + ' incorrect ally base hit, attributed burst, burn, or repeat',
      );
    return { active, control, firstAt, burst, burn };
  });
  const camp = mechanicsWorld(req, level, target, 'Cozy Campfire ally aura');
  const ally = camp.ally,
    baseRange = ally.stats.attackRange;
  const accepted = camp.cast(camp.h, 'W', ally, ally.position);
  camp.advance(8);
  const boostedRange = ally.stats.attackRange;
  camp.advance(130);
  const pulses = camp.aid.filter((a) => a.source === camp.h.id && a.target === ally.id && a.mode === 'heal');
  if (!accepted || boostedRange <= baseRange || ally.stats.attackRange !== baseRange || pulses.length !== 25)
    violations.push(['milio', level, target, 'W'].join('/') + ' missing campfire pulses or temporary ally range');
  const breath = mechanicsWorld(req, level, target, 'Breath of Life ally cleanse');
  hardControl(breath.w, breath.e, breath.ally, 'stun', 40);
  const stunned = breath.ally.stunned > breath.w.tick,
    hp = breath.ally.hp;
  const cast = breath.cast(breath.h, 'R', breath.h);
  breath.advance(3);
  const heal = breath.aid
    .filter((a) => a.source === breath.h.id && a.target === breath.ally.id && a.mode === 'heal')
    .reduce((n, a) => n + a.value, 0);
  const tenacity = breath.ally.marks.milio_breath_tenacity?.payload ?? 0;
  if (!cast || !stunned || breath.ally.stunned > breath.w.tick || heal <= 0 || breath.ally.hp <= hp || tenacity <= 0)
    violations.push(['milio', level, target, 'R'].join('/') + ' missing ally heal, cleanse, or tenacity');
  const self = run('AA', true, true);
  const firstAttack = self.packets.find((p) => p.source === self.ally && p.hit === 'attack');
  const selfEffects = self.packets.filter((p) => p.killCredit === self.ally);
  if (!self.granted || !firstAttack || self.chargeSource !== self.ally || selfEffects.length !== 7 ||
      selfEffects.some((p, i) => p.source !== self.ally || p.type !== 'magic' || p.hit !== 'effect' ||
        p.tick !== firstAttack.tick + 5 * i)) {
    violations.push(['milio', level, target, 'P'].join('/') + ' incorrect self-enchanted attack or burn');
  }
  return {
    passive: tests,
    selfEffects,
    campfire: { baseRange, boostedRange, endRange: ally.stats.attackRange, pulses },
    breath: {
      stunned,
      stunnedAfter: breath.ally.stunned > breath.w.tick,
      hpBefore: hp,
      hpAfter: breath.ally.hp,
      heal,
      tenacity,
    },
  };
}
export function runTargets(slugs: readonly string[] = LOL_CATALOG.map((h) => h.slug)) {
  const rows = [],
    violations: string[] = [];
  for (const slug of slugs) {
    const req = {
      ...statParityArena(slug, slug === 'ezreal' ? 'caitlyn' : 'ezreal', slug === 'milio' ? 'caitlyn' : undefined).w.request,
      settlementErrors: new Set<string>(),
      recordReplay: false,
      seats: idle,
    };
    const cases = [];
    for (const level of [6, 13])
      for (const target of ['squishy', 'tank'] as const) {
        const trials = (['idle', 'AA', ...SKILL_SLOTS, 'combo'] as const).map((key) => runTrial(req, level, target, key));
        const [baseline] = trials;
        for (const primary of trials.slice(1)) {
          const row = primary;
          const { trial, maxHp } = row,
            label = [slug, level, target, trial].join('/');
          const supporting = row.casts.filter((c) => c.slot !== trial);
          const control =
            trial === 'combo' || trial === 'AA' ? baseline! : runTrial(req, level, target, trial, false, supporting);
          for (const event of row.damage) {
            const key = event.slot ?? event.hit;
            row.damageBySource[key] = (row.damageBySource[key] ?? 0) + event.dealt;
          }
          const evidence =
            row.items.includes('luden_echo') && row.indirect
              ? runTrial(req, level, target, trial, false, undefined, true)
              : row;
          const blank = evidence === row ? control : runTrial(req, level, target, trial, false, supporting, true);
          const native = evidence.damage.filter((x) => x.slot === trial).reduce((n, x) => n + x.dealt, 0);
          const attributed =
            trial === 'AA' || trial === 'combo'
              ? row.damage60 - control.damage60
              : native || evidence.damageFull - blank.damageFull;
          row.attributedDamage = attributed;
          if (slug === 'ekko' && trial === 'W') {
            const high = runTrial(req, level, target, trial, false, undefined, true, true);
            const packets = evidence.damage.filter((d) => d.type === 'magic' && d.hit === 'effect' && d.dealt > 0);
            const observed = packets[0];
            const expected = observed ? (maxHp - observed.healthBefore) * (0.03 + evidence.abilityPower * 0.0003) : 0;
            const highHealthPackets = high.damage.filter(
              (d) => d.type === 'magic' && d.hit === 'effect' && d.dealt > 0,
            ).length;
            row.conditions.lowHealthRatioProbe = { expected, actual: observed?.raw ?? 0, highHealthPackets };
            if (packets.length !== 1 || Math.abs(observed!.raw - expected) > 1 || highHealthPackets)
              violations.push(label + ' low/high health passive formula mismatch');
          }
          if ((slug === 'evelynn' && trial === 'W') || (slug === 'rammus' && trial === 'E')) {
            row.conditions.monsterDamage = monsterEffect(req, level, target, trial);
            if (row.conditions.monsterDamage < 10)
              violations.push(label + ' monster damage ' + row.conditions.monsterDamage);
            if (slug === 'evelynn' && (!row.conditions.charmTicks || row.conditions.mrLoss <= 0))
              violations.push(label + ' missing charm or MR shred');
            if (slug === 'rammus') row.conditions.attackCadence = attackCadence(req, level, target);
            if (slug === 'rammus' && !row.conditions.tauntTicks) violations.push(label + ' missing taunt');
          }
          if (slug === 'volibear' && trial === 'W') {
            const active = measureWoundBites(req, level, target),
              expired = measureWoundBites(req, level, target, true);
            row.conditions.woundBites = active;
            const { first, second } = active;
            const unmarked = expired.second;
            if (
              !first.accepted ||
              !second.accepted ||
              !unmarked.accepted ||
              first.hits.length !== 1 ||
              second.hits.length !== 1 ||
              unmarked.hits.length !== 1 ||
              first.markSource !== 'B1' ||
              first.markExpires === null ||
              first.markExpires <= second.at ||
              active.readyAt !== first.at + first.cooldown ||
              second.at < active.readyAt ||
              unmarked.at < (first.markExpires ?? Infinity) ||
              first.heal !== 0 ||
              first.healthAfter !== first.healthBefore ||
              second.heal <= 0 ||
              second.healthAfter - second.healthBefore !== second.heal ||
              unmarked.heal !== 0 ||
              !(second.hits[0]!.raw > unmarked.hits[0]!.raw) ||
              second.enemyAfter >= second.enemyBefore
            )
              violations.push(label + ' missing marked second-bite damage or self-heal, or incorrect unmarked bite');
            row.conditions.expiredBites = expired;
          }
          const aid = (t: typeof row, mode: string) =>
            t.aid.filter((a) => a.mode === mode).reduce((n, a) => n + a.value, 0) +
            (mode === 'heal' ? (t.conditions.woundBites?.second.heal ?? 0) : 0);
          if (row.expectsAid?.some((mode) => aid(row, mode) <= aid(control, mode))) {
            const friendly = runTrial(req, level, target, row.trial, true);
            const blank = runTrial(req, level, target, row.trial, true, []);
            trials.push(friendly);
            for (const mode of row.expectsAid)
              if (aid(friendly, mode) <= aid(blank, mode) && aid(row, mode) <= aid(control, mode))
                violations.push(label + ' missing ' + mode);
          }
          if (row.singleImpact && row.damage.filter((x) => x.slot === trial && x.dealt > 0).length > 1)
            violations.push(label + ' duplicate direct impact');
          if (!row.passive && !row.casts.some((x) => x.slot === trial || trial === 'combo'))
            violations.push(label + ' cast did not execute');
          if ((row.expectsDamage || row.passive || trial === 'AA') && attributed < 10)
            violations.push(label + ' attributed damage ' + attributed);
          const pct = (100 * row.damage.filter((x) => x.tick <= 60).reduce((n, x) => n + x.uncapped, 0)) / maxHp;
          row.hpPercent = (100 * row.damage60) / maxHp;
          const [lower, upper] = burstBands[row.role];
          if (trial === 'combo' && pct < (target === 'tank' ? lower / 2 : lower))
            violations.push(label + ' low combo ' + pct.toFixed(1) + '%');
          if (target === 'tank' && trial !== 'combo' && row.damage.reduce((n, x) => n + x.uncapped, 0) >= maxHp)
            violations.push(label + ' single ability removed full tank health');
          const cap = trial === 'combo' ? upper : singleUpperPercent[row.role][trial === 'AA' ? 0 : trial === 'R' ? 2 : 1];
          const strikes = row.damage.filter((d) => d.slot === trial && d.dealt > 0 && d.tick <= 60);
          const completeVolley = row.damage.filter((d) => d.slot === trial && d.dealt > 0);
          if (row.barrageSchedule && (completeVolley.length > row.barrageSchedule.waves ||
              completeVolley.some((d, i) => i > 0 && d.tick - completeVolley[i - 1]!.tick < row.barrageSchedule!.intervalTicks)))
            violations.push(label + ' duplicate or premature channel wave');
          const spread = strikes.length > 1 && strikes.at(-1)!.tick - strikes[0]!.tick >= 20;
          if (row.barrage && strikes.length > row.barrage)
            violations.push(label + ' excess barrage strikes ' + strikes.length + '/' + row.barrage);
          const sustained = row.barrage > 0 && spread;
          if (sustained && strikes.some((d) => (100 * d.uncapped) / maxHp > cap))
            violations.push(label + ' extreme single barrage impact');
          if (pct > (sustained ? upper : cap)) violations.push(label + ' extreme ' + pct.toFixed(1) + '%');
        }
        const combo = trials.find((t) => t.trial === 'combo')!;
        const extended = combo.combo?.complete
          ? combo
          : runTrial(req, level, target, 'combo', false, undefined, false, false, true);
        const result = extended.combo!;
        const insufficient =
          result.endState.pendingCosts.length > 0 &&
          result.endState.pendingCosts.every((cost) => cost > result.endState.casterResource);
        const stopReason = result.complete
          ? 'all inputs accepted'
          : result.endState.targetDeathTick !== null
            ? 'target killed'
            : result.endState.casterDeathTick !== null
              ? 'caster killed'
              : insufficient
                ? 'resource exhausted'
                : 'pending legal inputs';
        if (stopReason === 'pending legal inputs')
          violations.push(
            [slug, level, target, 'combo'].join('/') + ' extended inputs not executed: ' + result.unexecuted.join(','),
          );
        let ultimateAttackPassive;
        if (slug === 'belveth') {
          const active = belvethUltimateAttacks(req, level, target, true),
            control = belvethUltimateAttacks(req, level, target, false);
          const procs = active.impacts.filter((i) => i.type === 'true' && i.hit === 'proc');
          const attacks = active.impacts.filter((i) => i.hit === 'attack');
          if (
            attacks.length !== 2 ||
            active.orders.length !== 2 ||
            control.impacts.filter((i) => i.hit === 'attack').length !== 2 ||
            control.impacts.some((i) => i.type === 'true' && i.hit === 'proc') ||
            procs.length !== 1 ||
            procs[0]?.tick !== attacks[1]?.tick ||
            procs[0]?.dealt !== active.expected ||
            active.expected <= 0
          )
            violations.push([slug, level, target, 'R'].join('/') + ' incorrect second-attack true damage proc');
          ultimateAttackPassive = { active, control };
        }
        cases.push({
          ultimateAttackPassive,
          gwen: slug === 'gwen' ? measureGwen(req, level, target, violations) : undefined,
          milio: slug === 'milio' ? measureMilio(req, level, target, violations) : undefined,
          level,
          target,
          trials,
          extendedCombo: { stopReason, result: extended.combo, damage: extended.damageFull, horizon: extended.horizon },
        });
      }
    violations.push(...req.settlementErrors);
    rows.push({ slug, cases });
  }
  const cases = rows.flatMap((r) => r.cases);
  const completeWithin60 = cases.filter((c) => c.trials.find((t) => t.trial === 'combo')?.combo?.complete).length;
  const extendedReasons: Record<string, number> = {};
  for (const c of cases)
    extendedReasons[c.extendedCombo.stopReason] = (extendedReasons[c.extendedCombo.stopReason] ?? 0) + 1;
  const completeExtended = cases.filter((c) => c.extendedCombo.result?.complete).length;
  return {
    rows,
    violations,
    summary: {
      champions: rows.length,
      builds,
      burstBands,
      singleUpperPercent,
      comboCompletion: { cases: cases.length, completeWithin60, completeExtended, extendedReasons },
      duration:
        '20 Hz. Three-second results stop issuing orders after tick 60. Extended trials continue issuing pending orders up to tick 480.',
    },
  };
}
