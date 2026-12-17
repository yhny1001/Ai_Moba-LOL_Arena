import { freezeData } from '@arena/protocol';
import { setMark } from '../advanced.js';
import { hastedCooldownTicks, slow } from '../combat.js';
import { commandCompanion } from '../companions.js';
import type { CastToken, DamageSpec, Deployable, Hero, Unit } from '../entities.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { distance2, point, toward } from '../navigation.js';
import { hardControl } from '../s16-mechanics.js';
import type { RiftWorld } from '../world.js';
import { dash } from './m4-b-combat.js';
import { packet } from './m4-a-effects.js';
import type { CastEffect, ChampionHooks } from './types.js';

const valid = (u: Unit) => u.type === 'hero' || u.type === 'minion' || u.type === 'monster';
const seconds = (value: number) => Math.round(value * 20);

function placement({ aim, origin }: CastEffect, range: number) {
  const distance = Math.hypot(aim.x - origin.x, aim.y - origin.y);
  return distance <= range ? aim : toward(origin, aim, range);
}

export function deployChompers(c: CastEffect) {
  const { w, h, p, aim, origin, rank, token } = c;
  if (p.id !== 'P27' || token.slot !== 'E' || p.command.kind !== 'spawn') return;
  const center = placement(c, p.range);
  const dx = aim.x - origin.x, dy = aim.y - origin.y;
  const length = Math.hypot(dx, dy) || 1;
  const seen = new Set<number>();
  const damage = Math.round(frozenCalculation(h, 'E', 'TotalDamage', undefined, rank));
  const armedAt = w.tick + seconds(frozenValue(h, 'E', 'GrenadeArmTime', rank));
  for (const offset of [-140, 0, 140]) {
    commandCompanion(c, p, point(center.x - dy * offset / length, center.y + dx * offset / length));
    const grenade = token.anchor!;
    grenade.seen = seen;
    grenade.damage = damage;
    grenade.nextAttack = armedAt;
  }
  return true;
}

export function chompers(w: RiftWorld, grenade: Deployable) {
  if (grenade.kind !== 'trap' || grenade.castSlot !== 'E') return;
  if (w.tick < grenade.nextAttack) return true;
  const h = grenade.owner;
  const target = w.enemiesIn(h, grenade.position, 65).find(u => u.type === 'hero' && !grenade.seen?.has(u.index));
  if (!target) return true;
  hardControl(w, h, target, 'root', seconds(frozenValue(h, 'E', 'RootDuration')));
  grenade.hp = 0;
  for (const u of w.enemiesIn(h, grenade.position, 150)) {
    if (!valid(u) || grenade.seen?.has(u.index)) continue;
    grenade.seen?.add(u.index);
    w.damage(h, u, grenade.damage, 'magic', 'spell');
  }
  return true;
}

export function armLotus(c: CastEffect) {
  const { w, h, p, rank, token } = c;
  if (p.id !== 'P27' || token.slot !== 'E') return;
  commandCompanion(c, p, placement(c, p.range));
  const blossom = token.anchor!;
  blossom.nextAttack = w.tick + seconds(frozenValue(h, 'E', 'TrapArmTime', rank));
  blossom.damage = Math.round(frozenCalculation(h, 'E', 'TotalDamage', undefined, rank));
  return true;
}

export function lotus(w: RiftWorld, blossom: Deployable) {
  if (blossom.kind !== 'trap' || blossom.castSlot !== 'E') return;
  if (w.tick < blossom.nextAttack) return true;
  const h = blossom.owner;
  const radius = frozenValue(h, 'E', 'TrapAoERadius');
  if (blossom.charged) {
    blossom.hp = 0;
    for (const u of w.enemiesIn(h, blossom.position, radius)) {
      if (!valid(u)) continue;
      const reduced = u.type !== 'hero' || u.marks.lotus_detonation?.expiresTick === w.tick + 1;
      const multiplier = reduced ? frozenValue(h, 'E', 'ReducedDamagePercent') : 1;
      w.damage(h, u, Math.round(blossom.damage * multiplier), 'magic', 'spell');
      if (u.hp) setMark(w, h, u, 'lotus_detonation', 1, 1, 1);
    }
    return true;
  }
  const triggerRadius = frozenValue(h, 'E', 'TrapTriggerRadius');
  if (!w.enemiesIn(h, blossom.position, triggerRadius).some(valid)) return true;
  blossom.charged = true;
  const delay = seconds(frozenValue(h, 'E', 'TrapDetonationTime'));
  blossom.nextAttack = w.tick + delay;
  const slowBps = Math.round(frozenValue(h, 'E', 'TrapSlowAmount') * 10000);
  for (const u of w.enemiesIn(h, blossom.position, radius)) {
    if (!valid(u)) continue;
    slow(w, u, slowBps, delay, h);
    if (u.type === 'hero') {
      u.revealedUntil = Math.max(u.revealedUntil, w.tick + seconds(frozenValue(h, 'E', 'TrapRevealDuration')));
      h.hooks?.trapHit?.(w, h, u);
    }
  }
  return true;
}

const basics = ['Q', 'W', 'E'] as const;
const formCooldowns = new WeakMap<Hero, Record<'Q' | 'W' | 'E', number>>();
const felineKits = new WeakMap<Hero['spec']['kit'], Map<number, Hero['spec']['kit']>>();
const spears = new WeakSet<CastToken>();
const takedowns = new WeakSet<CastToken>();
const pounced = new WeakSet<object>();
const bitten = new WeakSet<object>();
const pursuits = new WeakMap<Hero, Set<Unit>>();

function cougarRank(h: Hero) {
  // Public innate ultimate ranks are projected to three ranks; BIN has four.
  return Math.min(4, Math.max(1, h.skills.R.rank + Number(h.level >= 6)));
}
function cougarKit(h: Hero): Hero['spec']['kit'] {
  const kit = h.spec.kit, rank = cougarRank(h);
  const ranks = felineKits.get(kit) ?? new Map<number, Hero['spec']['kit']>();
  const cached = ranks.get(rank);
  if (cached) return cached;
  const geometry = { radius: 0, range: 0, width: 0, angleDeg: 0, projectileSpeed: 0,
    castDelayTicks: 0, blockedByMinions: false, canPierceTerrain: true };
  const damage = (spell: 'Swipe' | 'Pounce'): DamageSpec => ({
    ...packet(frozenValue(h, 'R', spell + 'Damage', rank)),
    abilityPowerBps: Math.round(10000 * frozenValue(h, 'R', spell + 'APRatio', rank)),
    bonusAttackDamageBps: Math.round(10000 * frozenValue(h, 'R', spell + 'ADRatio', rank)),
  });
  const costs = { cooldownTicksByRank: [120,120,120,120,120], manaCostByRank: [0,0,0,0,0] } as const;
  const result: Hero['spec']['kit'] = { ...kit,
    Q: { ...kit.Q, ...costs, name: '推倒', targeting: 'self', castRangeByRank: [0,0,0,0,0],
      primitives: [{ ...geometry, id: 'P29', kind: 'AA_RESET_EMPOWER', attacks: 1, durationTicks: 200 }] },
    W: { ...kit.W, ...costs, name: '猛扑', targeting: 'point', castRangeByRank: [750,750,750,750,750],
      primitives: [{ ...geometry, id: 'P07', kind: 'DASH_STRIKE', range: 750, radius: 235,
        dashDistance: 375, dashTicks: 5, hitMode: 'path', damage: damage('Pounce') }] },
    E: { ...kit.E, ...costs, name: '挥击', targeting: 'direction', castRangeByRank: [350,350,350,350,350],
      primitives: [{ ...geometry, id: 'P06', kind: 'CONE_SWEEP_CC', range: 350, angleDeg: 180,
        castDelayTicks: 5, damage: damage('Swipe'), control: { kind: 'slow', durationTicks: 1, slowBps: 0 } }] },
  };
  ranks.set(rank, freezeData(result));
  felineKits.set(kit, ranks);
  return result;
}
function hunted(w: RiftWorld, h: Hero, u: Unit) {
  const mark = u.marks.hunted;
  return mark && mark.sourceSeat === h.seatId && mark.expiresTick > w.tick ? mark : undefined;
}
function hunt(w: RiftWorld, h: Hero, u: Unit) {
  if (!w.lolRules || !u.hp || (u.type !== 'hero' && u.type !== 'monster')) return;
  const targets = pursuits.get(h) ?? new Set<Unit>();
  pursuits.set(h, targets); targets.add(u);
  setMark(w, h, u, 'hunted', 1, 1, 80, undefined, current => { if (current || !hunted(w, h, u)) targets.delete(u); });
  w.fog.trackHunted(h.side, u);
  if (u.type === 'hero') u.revealedUntil = Math.max(u.revealedUntil, w.tick + 80);
  if (!h.form) h.skills.R.cooldownTicks = 0;
}
function shortenPounce(w: RiftWorld, h: Hero) {
  const base = seconds(frozenValue(h, 'R', 'PounceCooldown', cougarRank(h)));
  h.skills.W.cooldownTicks = Math.min(h.skills.W.cooldownTicks, hastedCooldownTicks(w, h, 'W', base, w.tick));
}
export const nidalee: ChampionHooks = {
  formKit(w, h, entering) {
    if (!w.lolRules) return h.spec.kit;
    const other = formCooldowns.get(h) ?? { Q: 0, W: 0, E: 0 };
    const outgoing = { Q: 0, W: 0, E: 0 };
    for (const slot of basics) {
      outgoing[slot] = w.tick + h.skills[slot].cooldownTicks;
      h.skills[slot].cooldownTicks = Math.max(0, other[slot] - w.tick);
    }
    formCooldowns.set(h, outgoing);
    return entering ? cougarKit(h) : h.spec.kit;
  },
  tick(_w, h) {
    if (h.lolRules && h.form && h.alternateKit) h.alternateKit = cougarKit(h);
  },
  cast(_w, h, slot, _target, token) {
    if (!h.lolRules || slot !== 'Q') return;
    if (h.form) takedowns.add(token);
    else spears.add(token);
  },
  hit(w, h, u, token) { if (spears.has(token)) hunt(w, h, u); },
  attackReach(_w, h) {
    if (h.empower && takedowns.has(h.empower.token)) return h.stats.attackRange + 75;
  },
  empoweredAttackDamage(w, h, u, empower) {
    if (!takedowns.has(empower.token) || !valid(u)) return;
    const rank = cougarRank(h), mark = hunted(w, h, u);
    const bonus = mark && !bitten.has(mark) ? 1.3 : 1;
    if (mark) bitten.add(mark);
    return frozenCalculation(h, 'R', 'TotalTakedownDamage', u, rank) * bonus *
      (1 + (1 - u.hp / u.maxHp) * frozenValue(h, 'R', 'TakedownDamageAmp', rank));
  },
  kill(w, h) { if (w.lolRules && h.form) shortenPounce(w, h); },
  moveSpeed(w, h, dx, dy) {
    const targets = pursuits.get(h);
    if (!targets?.size) return 0;
    let bonus = 0;
    for (const u of targets) {
      if (!u.hp || !hunted(w, h, u)) continue;
      const towardTarget = (u.position.x - h.position.x) * dx + (u.position.y - h.position.y) * dy > 0;
      bonus = Math.max(bonus, towardTarget ? 0.3 : 0.1);
    }
    return h.stats.moveSpeed * bonus * 2;
  },
  primitive(c) {
    const { h, p, token, rank } = c;
    if (h.lolRules && p.id === 'P07' && token.slot === 'W') {
      const { w, aim } = c;
      const quarry = c.target ?? w.enemiesIn(h, aim, 125).find(u => hunted(w, h, u));
      const mark = quarry && hunted(w,h,quarry);
      const enhanced = quarry && mark && !pounced.has(mark) && distance2(h.position, quarry.position) <= 750 ** 2;
      if (enhanced) { pounced.add(mark); shortenPounce(w,h); }
      dash(w, h, enhanced ? quarry.position : aim, enhanced ? 750 : 375, p.dashTicks, token, true);
      const damage = packet(frozenCalculation(h, 'R', 'TotalPounceDamage', undefined, cougarRank(h)));
      h.dash!.landing = () => {
        for (const u of w.enemiesIn(h, h.position, enhanced ? 250 : p.radius)) w.skills.hit(h,u,damage,1,token);
      };
      return true;
    }
    if (h.lolRules && p.id === 'P06' && token.slot === 'E') {
      const { w, aim, origin } = c;
      const damage = packet(frozenCalculation(h, 'R', 'TotalSwipeDamage', undefined, cougarRank(h)));
      for (const u of w.enemiesIn(h,origin,p.range)) {
        if ((u.position.x-origin.x)*(aim.x-origin.x) + (u.position.y-origin.y)*(aim.y-origin.y) >= 0)
          w.skills.hit(h,u,damage,1,token);
      }
      return true;
    }
    if (p.id !== 'P27' || p.command.kind !== 'spawn' || token.slot !== 'W') return;
    // The mode modifier is absent on Summoner's Rift. Level breakpoints come from MaxTraps.
    const maxActive = frozenCalculation(h, 'W', 'MaxTraps', undefined, rank, {}, { ModesBonusMaxTraps: 0 });
    commandCompanion(c, { ...p, command: { ...p.command, maxActive } }, placement(c, p.range));
    token.anchor!.damage = Math.round(frozenCalculation(h, 'W', 'DamagePerSecond', undefined, rank));
    return true;
  },
  companion(w, trap) {
    if (trap.kind !== 'trap' || trap.castSlot !== 'W') return;
    if (w.tick < trap.born! + 20) return true;
    const h = trap.owner;
    const target = w.enemiesIn(h, trap.position, 65).find(valid);
    if (!target) return true;
    trap.hp = 0;
    hunt(w, h, target);
    const duration = frozenValue(h, 'W', 'DotDuration');
    const mark = setMark(w, h, target, 'bushwhack', 1, 1, seconds(duration));
    if (target.type === 'hero') target.revealedUntil = Math.max(target.revealedUntil, w.tick + seconds(duration));
    for (let second = 0; second < duration; second++) {
      w.later(seconds(second), () => {
        if (target.hp && target.marks.bushwhack === mark) w.damage(h, target, trap.damage, 'magic', 'spell');
      });
    }
    return true;
  },
};

export function bloomOnKill(w: RiftWorld, h: Hero, victim: Unit) {
  if (victim.type !== 'hero' || !h.skills.E.rank) return;
  const delay = seconds(frozenValue(h, 'E', 'TrapDetonationTime'));
  const blossom = w.deploy(h, 'trap', victim.position, 1, delay + 1);
  blossom.castSlot = 'E';
  blossom.charged = true;
  blossom.damage = Math.round(frozenCalculation(h, 'E', 'TotalDamage'));
  blossom.nextAttack = w.tick + delay;
}
