import { LOL_S16_CONSTANTS, lolStatAtLevel } from '@arena/protocol';
import { face } from './entities.js';
import type { Hero, Monster } from './entities.js';
import { distance2 } from './navigation.js';
import type { RiftWorld } from './world.js';

const { monsters } = LOL_S16_CONSTANTS;
const { baron, voidgrubs, herald } = monsters;

export function averageHeroLevel(w: RiftWorld) {
  return w.heroList.reduce((sum, h) => sum + h.level, 0) / w.heroList.length;
}

export function pitStats(m: Monster, average: number, tick: number) {
  const kind = m.kind;
  if (kind !== 'baron' && kind !== 'herald' && kind !== 'voidgrubs') return;
  const spec = monsters[kind];
  const level = Math.min(18, Math.max(spec.minLevel, Math.floor(average)));
  const hp = lolStatAtLevel(spec.hp, spec.hpGrowthCenti, level);
  if (m.hp) m.hp += hp - m.maxHp;
  m.maxHp = hp;
  m.level = level;
  m.armor = lolStatAtLevel(monsters.epicArmor, monsters.epicArmorGrowthCenti, level);
  m.magicResist = lolStatAtLevel(monsters.epicMagicResist, monsters.epicMagicResistGrowthCenti, level);
  m.attackDamage = kind === 'baron' ? Math.min(baron.adCap, lolStatAtLevel(baron.ad, baron.adGrowthCenti, level)) :
    kind === 'voidgrubs' ? voidgrubs.baseAd + Math.round(tick * voidgrubs.adGrowthPerMinuteCenti / 120000) : 80 + 6 * (level - 1);
}

function inLeash(m: Monster, h: Hero, tick: number) {
  return h.hp > 0 && h.stasis <= tick && distance2(h.position, m.home) <= m.leashRadius ** 2;
}

/** Checked before damage as well as during the battlefield step on the boundary tick. */
export function pitMonsterRetired(w: RiftWorld, m: Monster) {
  const spec = m.kind === 'voidgrubs' ? voidgrubs : m.kind === 'herald' ? herald : undefined;
  return !!spec && w.tick >= spec.retireTick && (w.tick >= spec.combatRetireTick ||
    m.target?.type !== 'hero' || !inLeash(m, m.target, w.tick));
}

function nearest(w: RiftWorld, m: Monster) {
  let best: Hero | null = null, closest = Infinity;
  for (const h of w.heroList) {
    if (!inLeash(m, h, w.tick)) continue;
    const d = distance2(m.position, h.position);
    if (d < closest) { best = h; closest = d; }
  }
  return best;
}

export function updatePitCombat(w: RiftWorld, m: Monster) {
  const t = w.tick, nashor = m.kind === 'baron';
  const target = !nashor && m.target?.type === 'hero' && inLeash(m, m.target, t) ? m.target : nearest(w, m);
  m.target = target;
  if (!target) {
    m.pose = 'idle'; m.nextCorrosion = 0;
    if (m.disengagedAt < 0) m.disengagedAt = t;
    const elapsed = t - m.disengagedAt - monsters.patienceTicks;
    if (elapsed < 0 || elapsed % monsters.recoveryPeriodTicks) return;
    m.hp = Math.min(m.maxHp, m.hp + Math.round(m.maxHp * monsters.recoveryBps / 10000));
    if (m.hp === m.maxHp) {
      m.damageBy.blue = m.damageBy.red = 0; m.disengagedAt = -1; m.attacksInCycle = 0; m.eyeOpenAt = 0;
      w.place(m, m.home); w.activeMonsters.delete(m);
    }
    return;
  }
  m.disengagedAt = -1;
  if (nashor) {
    if (!m.nextCorrosion) m.nextCorrosion = t + baron.corrosionPeriodTicks;
    const pulse = t >= m.nextCorrosion;
    for (const h of w.heroList) {
      if (!inLeash(m, h, t)) continue;
      if (pulse) h.corrosionHalfPoints = Math.min(baron.corrosionMaxHalfPoints,
        (h.corrosionUntil > t ? h.corrosionHalfPoints : 0) + 1);
      if (h.corrosionHalfPoints && (pulse || h.corrosionUntil > t)) h.corrosionUntil = t + baron.corrosionDurationTicks;
    }
    if (pulse) m.nextCorrosion = t + baron.corrosionPeriodTicks;
  } else if (distance2(m.position, target.position) > (m.kind === 'herald' ? herald.range : voidgrubs.range) ** 2) {
    w.walkUnit(m, target.position, 9);
    return;
  }
  if (t < m.nextAttack) { m.pose = 'idle'; return; }
  face(m, target.position); m.pose = 'attack';
  m.nextAttack = t + (nashor ? baron.attackPeriodTicks : m.kind === 'herald' ? herald.attackPeriodTicks : voidgrubs.attackPeriodTicks);
  if (nashor) {
    m.gazeTarget = target; m.gazeUntil = t + baron.gazeDurationTicks;
    m.attacksInCycle = (m.attacksInCycle + 1) % baron.spellEveryAttacks;
  }
  w.damage(m, target, m.attackDamage, 'physical', 'attack');
  if (nashor && !m.attacksInCycle) {
    for (const h of w.heroList) if (h.hp && h.stasis <= t && distance2(target.position, h.position) <= baron.spellRadius ** 2)
      w.damage(m, h, m.attackDamage, 'magic', 'effect');
  }
}
