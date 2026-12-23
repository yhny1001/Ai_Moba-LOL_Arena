import { advanced, setMark } from '../advanced.js';
import { absorbShield, applySpellOnHit, heal } from '../combat.js';
import { frozenCalculation, frozenDamage, frozenValue } from '../frozen-numbers.js';
import { toward } from '../navigation.js';
import { open, close, ticksAt } from './m4-b-roster-common.js';
import type { CastToken, Hero } from '../entities.js';
import type { ChampionHooks } from './types.js';

const empowered = new WeakSet<CastToken>();
const generated = new WeakMap<CastToken, number>();

// Minion hits can grant 2.5 fury and the low-health bonus multiplies that by 1.5.
function fury(h: Hero, amount: number) {
  if (h.hp < h.maxHp * frozenValue(h, 'P', 'LowHealthPercentThreshold'))
    amount *= 1 + frozenValue(h, 'P', 'FuryIncreasePercent');
  const quarters = Math.round(amount * 4) + (h.stacks.furyRemainder ?? 0);
  h.mana = Math.min(h.maxMana, h.mana + Math.floor(quarters / 4));
  h.stacks.furyRemainder = h.mana === h.maxMana ? 0 : quarters % 4;
}

export const renekton: ChampionHooks = {
  managesFury: true,
  canCast(_w, h, slot) {
    return slot !== 'E' || !h.dash;
  },
  cast(w, h, slot, _u, token) {
    const cost = frozenValue(h, 'P', 'FuryCost');
    if (slot === 'R' || (slot === 'E' && !token.stage) || h.mana < cost) return;
    h.mana -= cost;
    empowered.add(token);
    setMark(w, h, h, 'empowered_fury', 1, 1, 12);
  },
  hit(w, h, u, token) {
    h.lastCombat = w.tick;
    if (token.slot !== 'E') return;
    if (!token.stage && !token.opened) {
      token.opened = true;
      open(w, h, 'E', ticksAt(h, 'E', 'DiceTimer'));
      h.skills.E.recastReadyAt = w.tick + (h.dash?.remaining ?? 0) + 1;
    }
    if (empowered.has(token)) {
      if (u.hp) setMark(w, h, u, 'dice', 1, 1, ticksAt(h, 'E', 'ShredTimer'), Math.round(100 * frozenValue(h, 'E', 'EnragedArmorShred')));
      return;
    }
    const paid = generated.get(token) ?? 0;
    const gain = Math.min(frozenValue(h, 'E', 'FuryMax') - paid,
      frozenValue(h, 'E', u.type === 'hero' ? 'ChampionRageGeneration' : 'MinionRageGeneration'));
    generated.set(token, paid + gain);
    fury(h, gain);
  },
  empoweredAttackDamage(w, h, u, e) {
    if (e.token.slot !== 'W') return;
    if (empowered.has(e.token) && u.type === 'hero' && u.shield) absorbShield(w, u, u.shield);
    return {amount: frozenCalculation(h, 'W', 'HitDamage', u), type: 'physical'};
  },
  attackImpact(w, h, u, attack) {
    h.lastCombat = w.tick;
    const token = attack?.empower?.token;
    const multi = token?.slot === 'W';
    const red = multi && empowered.has(token);
    if (multi) {
      const damage = frozenCalculation(h, 'W', 'HitDamage', u);
      for (let i = 0; i < (red ? 2 : 1) && u.hp; i++) {
        const dealt = w.damage(h, u, damage, 'physical', 'effect');
        applySpellOnHit(w, h, u, dealt, 10000);
      }
    }
    if (!red) fury(h, frozenValue(h, 'P', 'FuryPerAttack') * (multi ? 2 : 1) +
      (multi && u.type === 'hero' ? frozenValue(h, 'W', 'BonusFuryVsChamps') : 0));
  },
  primitive(c) {
    const { w, h, p, rank, token, aim } = c;
    const red = empowered.has(token);
    if (p.id === 'P04') {
      const d = red ? frozenDamage(h, 'Q', 'EmpDamage') : p.damage;
      let healing = 0, gain = 0;
      const radius = h.form ? Math.round(p.radius * frozenValue(h, 'Q', 'UltimateRangeMod')) : p.radius;
      for (const u of w.enemiesIn(h, h.position, radius)) {
        if (!w.skills.hit(h, u, d, rank, token)) continue;
        const champion = u.type === 'hero';
        healing += frozenCalculation(h, 'Q', (red ? 'Emp' : '') + (champion ? 'ChampHealing' : 'NonChampHealing'), u);
        gain += frozenValue(h, 'Q', champion ? 'ChampionFuryGain' : 'MinionFuryGain');
      }
      if (!red) fury(h, Math.min(frozenValue(h, 'Q', 'FuryGainCap'), gain));
      heal(w, h, h, Math.min(frozenValue(h, 'Q', red ? 'EmpoweredHealCap' : 'BasicHealCap'), healing));
      return true;
    }
    if (p.id === 'P29') {
      advanced({ ...c, p: { ...p, onHitDamage: undefined,
        control: { kind: 'stun', durationTicks: ticksAt(h, 'W', red ? 'EnragedStunDuration' : 'StunDuration') } } }, aim);
      return true;
    }
    if (p.id === 'P07' && token.stage) {
      close(h, 'E');
      if (red) {
        h.dash = { end: w.nav.landing(h.position, toward(h.position, aim, p.dashDistance), p.canPierceTerrain),
          through: p.canPierceTerrain, remaining: p.dashTicks, hit: new Set(), rank, token,
          damage: frozenDamage(h, 'E', 'EmpDamage') };
        return true;
      }
    }
    if (p.id === 'P28') {
      h.mana = Math.min(h.maxMana, h.mana + frozenValue(h, 'R', 'FuryOnCast'));
      h.hookReady = w.tick + ticksAt(h, 'R', 'TickRate');
    }
  },
  stats(h) {
    if (h.form) h.stats.health += frozenValue(h, 'R', 'HealthGain');
  },
  tick(w, h) {
    if (!h.form) {
      if (h.mana && w.tick - h.lastCombat > ticksAt(h, 'P', 'InCombatDuration') && w.tick % 10 === 0) h.mana--;
      return;
    }
    h.lastCombat = w.tick;
    if (w.tick < h.hookReady) return;
    const interval = ticksAt(h, 'R', 'TickRate');
    h.hookReady += interval;
    if ((h.form.until - w.tick) % 20 === 0) h.mana = Math.min(h.maxMana, h.mana + frozenValue(h, 'R', 'FuryPerSecond'));
    const damage = frozenCalculation(h, 'R', 'TotalDamagePerSecond') * interval / 20;
    for (const u of w.enemiesIn(h, h.position, 350)) w.damage(h, u, damage, 'magic', 'effect');
  },
  death(_w, h) {
    h.stacks.furyRemainder = 0;
  },
};
