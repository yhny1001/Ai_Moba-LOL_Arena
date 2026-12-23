import { expect, it } from 'vitest';
import { RIFT_MAP_SPEC } from '@arena/protocol';
import type { SkillSlot } from '@arena/protocol';
import { endForm, setMark } from '../src/advanced.js';
import { basicAttack, estimate, mitigated } from '../src/combat.js';
import { activeKit, critChanceBps, refresh, skillPower } from '../src/entities.js';
import type { CastToken, DamageSpec } from '../src/entities.js';
import { forceMove } from '../src/displacement.js';
import { spawnMinion } from '../src/battlefield.js';
import { advance, statParityArena, primitives } from './fixtures.js';

const token = (slot: SkillSlot): CastToken => ({ slot, hit: false, opening: null });
const raw: DamageSpec = { type: 'true', base: 100, perRank: 0, attackDamageBps: 0, abilityPowerBps: 0 };

it.each([['fiddlesticks', 'W'], ['warwick', 'Q'], ['warwick', 'R']] as const)(
  '%s %s drains the lethal hit even when Sion immediately refills his health', (slug, slot) => {
    const { w, h, e } = statParityArena(slug, 'sion');
    w.place(e, { x: h.position.x + 150, y: h.position.y });
    w.fog.refresh();
    advance(w, 1);
    h.hp = 100;
    e.hp = 10;
    expect(w.skills.cast(h, { slot, targetUnitId: e.id, targetPos: e.position })).toBe(true);
    for (let i = 0; i < 15 && !e.stacks.sion_zombie; i++) advance(w, 1);
    expect(e.stacks.sion_zombie).toBe(1);
    expect(e.hp).toBeGreaterThan(10);
    expect(h.hp).toBeGreaterThan(100);
    expect(h.hp).toBeLessThanOrEqual(110);
  });

it('prices bonus mana by rank, separates flat crit scaling from Infinity Edge and gives Zeri Q its attack interval', () => {
  const { w, h } = statParityArena('zeri', 'zed');
  h.items = { mana: 400, abilityHaste: 200, critChanceBps: 10000 }; h.passives.add('crit_amp'); refresh(h, 0);
  expect(skillPower(h, { ...raw, bonusManaBps: 1000 }, 1)).toBe(140);
  expect(skillPower(h, { ...raw, bonusManaBps: 1000, bonusManaBpsByRank: [2000, 3000] }, 2)).toBe(220);
  expect(skillPower(h, { ...raw, critScaleBps: 5000, critScaleUsesCritDamage: false }, 1)).toBe(150);
  expect(skillPower(h, { ...raw, critScaleBps: 5000 }, 1)).toBe(165);
  for (const [speed, cd] of [[40, 25], [200, 7]] as const) {
    h.stats.attacksPerThousandTicks = speed; h.skills.Q.cooldownTicks = 0;
    expect(w.skills.cast(h, { slot: 'Q' })).toBe(true); expect(h.skills.Q.cooldownTicks).toBe(cd);
  }
});

it.each([['jax', 'Q'], ['caitlyn', 'E'], ['malphite', 'R'], ['shen', 'R'], ['yasuo', 'R']] as const)(
  'rejects rooted %s %s before spending mana, a charge or a cooldown', (slug, slot) => {
    const { w, h, e, ally } = statParityArena(slug, 'lux');
    const target = slug === 'shen' ? ally : e;
    w.place(ally, h.position); e.airborneUntil = 100; w.fog.refresh(); h.rooted = 50;
    const mana = h.mana, state = { ...h.skills[slot] };
    expect(w.skills.cast(h, { slot, targetUnitId: target.id })).toBe(false);
    expect([h.mana, h.skills[slot], h.dash]).toEqual([mana, state, null]);
  });

it('gates mobility summoners and allows combat summoners and Cleanse through hard control', () => {
  const { w, h, e } = statParityArena('lux', 'zed');
  const m = w.monsters[0]!; m.hp = m.maxHp; w.place(m, h.position); w.fog.refresh();
  const cast = (spell: typeof h.summoners[0]['spell'], target = e.id) => {
    h.summoners[0] = { spell, cooldownTicks: 0 };
    return w.skills.cast(h, { slot: 'SUMMONER_1', targetUnitId: target });
  };
  h.silenced = 20;
  expect(cast('flash')).toBe(false); expect(cast('teleport', 'blue-nexus')).toBe(false);
  h.stunned = h.airborneUntil = h.rooted = 20;
  forceMove(w, e, h, e.position, 20);
  for (const spell of ['barrier', 'heal', 'ignite', 'exhaust'] as const) expect(cast(spell)).toBe(true);
  expect(cast('smite', m.id)).toBe(true);
  expect(cast('cleanse')).toBe(true);
  expect([h.stunned, h.silenced, h.rooted, h.airborneUntil]).toEqual([0, 0, 0, 20]);
  expect(h.forcedMove).not.toBeNull();
  h.airborneUntil = 0; expect(cast('cleanse')).toBe(true); expect(h.forcedMove).toBeNull();
  h.stasis = 60; expect(cast('barrier')).toBe(false);
});

it('attaches projectile tethers to the enemy actually hit and never binds on a miss', () => {
  const { w, h, e, ally } = statParityArena('jhin', 'zed');
  w.damage(ally, e, 1, 'true');
  expect(w.skills.cast(h, { slot: 'W', targetPos: { x: 8800, y: 8000 } })).toBe(true);
  expect(e.rooted).toBe(0); advance(w, 25); expect(e.rooted).toBeGreaterThan(w.tick);
  e.rooted = 0; h.skills.W.cooldownTicks = 0;
  expect(w.skills.cast(h, { slot: 'W', targetUnitId: e.id, targetPos: { x: 7600, y: 9000 } })).toBe(true);
  advance(w, 30); expect(e.rooted).toBe(0);
});

it('uses only bonus resistances at the current level, and evaluates current health at impact', () => {
  const { w, h, e } = statParityArena('ornn', 'lux');
  h.level = 11; refresh(h, 0);
  const p = h.spec.kit.E.primitives.find(p => p.id === 'P20')!;
  expect(skillPower(h, p.damage, 2, e)).toBe(125);
  h.items = { armor: 50, magicResist: 25 }; refresh(h, 0);
  // Ornn's Living Forge passive (+10% bonus Armor/MR) amplifies +50/+25 item resists to +55/+28 -> 125 + floor(83 * 0.4) = 158.
  expect(skillPower(h, p.damage, 2, e)).toBe(158);
  e.hp = 200;
  // +55 bonus Armor * 0.2 (11) + +28 bonus MR * 0.4 (11.2) + 200 current HP * 0.05 (10) + 100 = 132.
  expect(skillPower(h, { ...raw, bonusArmorBps: 2000, bonusMagicResistBps: 4000, targetCurrentHealthBps: 500 }, 1, e)).toBe(132);
  h.stats.armor = h.stats.magicResist = 0;
  expect(skillPower(h, p.damage, 2, e)).toBe(125);
  expect(skillPower(h, { ...raw, targetCurrentHealthBps: 500, targetCurrentHealthBpsByRank: [500, 1500] }, 2, e)).toBe(130);
  const elise = statParityArena('elise', 'lux');
  elise.e.stats.magicResist = 0;
  expect(elise.w.skills.cast(elise.h, { slot: 'Q', targetUnitId: elise.e.id })).toBe(true);
  elise.e.hp = 300; advance(elise.w, 12);
  expect(elise.h.damageDealt).toBe(52);
  const mundo = statParityArena('dr_mundo', 'lux');
  const cleaver = mundo.h.spec.kit.Q.primitives.find(p => p.id === 'P01')!.damage;
  for (const [hp, expected] of [[100, 80], [1000, 200]] as const) {
    mundo.e.hp = hp; expect(skillPower(mundo.h, cleaver, 1, mundo.e)).toBe(expected);
  }
  const monster = w.monsters[0]!; monster.hp = 2000;
  expect(skillPower(mundo.h, cleaver, 1, monster)).toBe(250);
});

it('adds Camille R current-health damage only to attacks against her chosen target', () => {
  const { w, h, e, other } = statParityArena('camille', 'lux');
  h.skills.R.rank = 3;
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: e.id })).toBe(true); advance(w, 12);
  e.stats.armor = e.stats.magicResist = other.stats.armor = other.stats.magicResist = 0;
  e.hp = other.hp = 500;
  basicAttack(w, h, other); basicAttack(w, h, e);
  expect(other.hp).toBe(500 - h.stats.attackDamage);
  expect(e.hp).toBe(other.hp - Math.floor(other.hp * 0.08));
});

it.each([[1, 50], [13, 67], [25, 85], [40, 85], [80, 0]])('releases or times out Varus Q at tick %i for %i damage', (ticks, damage) => {
  const { w, h, e } = statParityArena('varus', 'lux');
  e.stats.armor = 0;
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
  advance(w, ticks);
  if (ticks < 80) {
    expect(h.damageDealt).toBe(0);
    expect(estimate(w, h, 'Q', e)).toBe(damage);
    expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
  }
  advance(w, 8);
  expect(h.damageDealt).toBe(damage);
});

it.each([['vi', 100], ['sion', 350], ['janna', 285]] as const)(
  'keeps the charged %s release geometry and its frozen full damage', (slug, fullBase) => {
    const { w, h, e } = statParityArena(slug, 'lux');
    h.skills.Q.rank = slug === 'vi' ? 1 : 5;
    e.stats.armor = e.stats.magicResist = 0;
    const start = { ...h.position };
    w.place(e, { x: start.x + 220, y: start.y }); w.fog.refresh();
    expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
    const end = h.charge!.p.maxChargeTicks;
    const tap = skillPower(h, h.charge!.p.damage, h.skills.Q.rank, e);
    expect(estimate(w, h, 'Q', e)).toBe(tap);
    advance(w, end - 1);
    expect([h.damageDealt, h.position]).toEqual([0, start]);
    if (slug === 'vi') {
      advance(w, 2);
      expect(h.charge?.slot).toBe('Q');
      expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
    }
    advance(w, 10);
    expect(h.damageDealt).toBe(fullBase + (slug === 'sion' ? Math.floor(h.stats.attackDamage * 2.4) : 0));
    if (slug === 'vi') {
      expect(h.position.x).toBeGreaterThan(start.x); expect(e.airborneUntil).toBeGreaterThan(w.tick);
    } else expect(h.position).toEqual(start);
  });

it.each([['lulu', 'E'], ['nami', 'W']] as const)('%s %s applies only the selected ally or enemy branch', (slug, slot) => {
  const { w, h, e, ally } = statParityArena(slug, 'zed');
  w.place(ally, e.position); w.fog.refresh();
  h.hp -= 100; ally.hp -= 100; e.stats.magicResist = 0;
  const grant = slug === 'lulu' ? 'shield' : 'hp';
  for (const who of [ally, h]) {
    const before = who[grant], hp = e.hp;
    h.skills[slot].cooldownTicks = 0;
    expect(w.skills.cast(h, { slot, targetUnitId: who === h ? undefined : who.id })).toBe(true);
    advance(w, 7); expect(who[grant]).toBeGreaterThan(before); expect(e.hp).toBe(hp);
  }
  const shield = ally.shield, before = e.hp;
  h.skills[slot].cooldownTicks = 0;
  expect(w.skills.cast(h, { slot, targetUnitId: e.id })).toBe(true); advance(w, 7);
  expect(e.hp).toBeLessThan(before); expect(ally.shield).toBe(shield);
});

it.each(['unmarked', 'own', 'ally', 'expired', 'trap'] as const)(
  'stops Deadly Flourish on the first champion with a %s mark state', state => {
    const { w, h, e, other, ally } = statParityArena('jhin', 'zed');
    // The rear champion is on the W ray but outside the 260-unit Lotus explosion.
    w.place(other, { x: e.position.x + 260 + other.radius + 40, y: e.position.y });
    if (state === 'trap') {
      expect(w.skills.cast(h, { slot: 'E', targetPos: e.position })).toBe(true);
      advance(w, 65);
      expect(e.marks.deadly_flourish?.sourceSeat).toBe(h.seatId);
      expect(e.hp).toBeLessThan(e.maxHp);
    } else if (state !== 'unmarked') {
      w.damage(state === 'own' ? h : ally, e, 5, 'true');
      if (state === 'expired') advance(w, 80);
    }
    // The target revealing itself by attacking is independent of an allied hit.
    w.damage(e, h, 1, 'true', 'attack');
    const minion = spawnMinion(w, 'red', 'mid', 'melee', { x: h.position.x + 150, y: h.position.y });
    const ward = w.deploy(e, 'control', minion.position, 4, 180);
    minion.stunned = w.tick + 40;
    w.fog.refresh();
    const oldRoot = e.rooted, rearHp = other.hp;
    expect(w.skills.cast(h, { slot: 'W', targetPos: other.position })).toBe(true);
    advance(w, 25);
    expect(minion.hp).toBeLessThan(minion.maxHp);
    expect(ward.hp).toBe(4);
    expect(e.lastChampionDamage).toBeGreaterThan(w.tick - 15);
    expect(other.hp).toBe(rearHp);
    if (state === 'own' || state === 'ally' || state === 'trap') expect(e.rooted).toBeGreaterThan(w.tick);
    else expect(e.rooted).toBe(oldRoot);
  });

it('accepts Last Breath on the last observed tick of hostile displacement before landing', () => {
  const { w, h, e } = statParityArena('yasuo', 'thresh');
  forceMove(w, h, e, e.position, 1);
  w.fog.refresh();
  w.step({ onTick(id, ctx) {
    const target = id === h.seatId && ctx.sense.visibleEnemies.find(u => u.id === e.id);
    return { elapsedMs: 0, action: target && target.airborneTicks === 1 ? { cast: { slot: 'R', targetUnitId: e.id } } : {} };
  } });
  expect(e.airborneUntil).toBe(w.tick + 20);
  expect(e.forcedMove).toBeNull();
});

it('exposes the same hostile displacement window to Last Breath and both SDK views, excluding lantern passengers', () => {
  const { w, h, e, other } = statParityArena('yasuo', 'thresh');
  w.place(other, { x: e.position.x + 140, y: e.position.y });
  w.deploy(e, 'lantern', other.position, 1, 80);
  advance(w, 1);
  expect(other.forcedMove?.hostile).toBe(false);
  const seen = (id: string) => w.observation(h.seatId).sense.visibleEnemies.find(u => u.id === id)?.airborneTicks;
  expect([w.observation(other.seatId).self.airborneTicks, seen(other.id)]).toEqual([0, 0]);
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: other.id })).toBe(false);
  forceMove(w, h, e, h.position, 8); e.airborneUntil = w.tick + 3;
  advance(w, 2);
  expect([e.forcedMove?.hostile, w.fog.borrowed(e).self.airborneTicks, seen(e.id)]).toEqual([true, 6, 6]);
  const rearHp = other.hp;
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: e.id })).toBe(true);
  expect(e.airborneUntil).toBe(w.tick + 26); expect(other.hp).toBe(rearHp); expect(other.forcedMove?.hostile).toBe(false);
});

it.each([false, true])('detonates Counter Strike exactly once with early recast %s', early => {
  const { w, h, e } = statParityArena('jax', 'lux');
  e.stats.magicResist = 0;
  expect(w.skills.cast(h, { slot: 'E' })).toBe(true);
  advance(w, 20); expect(h.damageDealt).toBe(0);
  if (early) {
    expect(w.skills.cast(h, { slot: 'E' })).toBe(true);
    expect(h.damageDealt).toBeGreaterThan(0);
    expect(w.skills.fields.some(f => f.primitiveId === 'P04')).toBe(false);
  }
  advance(w, 21);
  expect(h.damageDealt).toBe(40 + Math.floor(e.maxHp * 0.04));
});

it.each([false, true])('resolves Aqua Prison across Zhonya stasis only if already on the ground (%s)', armed => {
  const { w, h, e } = statParityArena('nami', 'lux');
  h.inventory[0] = { itemId: 'zhonya_hourglass', cooldownTicks: 0 };
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
  if (armed) advance(w, 5);
  expect(w.skills.fields.some(f => f.primitiveId === 'P04')).toBe(armed);
  expect(w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: 'zhonya_hourglass' })).toBe(true);
  advance(w, 22);
  expect(h.stasis).toBeGreaterThan(w.tick); expect(h.damageDealt > 0).toBe(armed);
});

it.each([['swain', 'R'], ['kennen', 'R'], ['hecarim', 'W'], ['amumu', 'W']] as const)(
  'removes %s %s on death before its next pulse, preserving a ground field from the same caster', (slug, slot) => {
    const { w, h, e } = statParityArena(slug, 'lux');
    expect(w.skills.cast(h, { slot })).toBe(true); advance(w, 2);
    const follow = w.skills.zones.find(f => f.zone?.spec.followCaster)!;
    expect(follow).toBeDefined();
    const stationary = { ...follow.zone!.spec, damage: raw, followCaster: false, range: 800, pulseIntervalTicks: 1 };
    w.skills.apply(h, stationary, e.position, null, 1, token('Q'));
    w.damage(e, h, h.maxHp, 'true');
    expect(w.skills.zones).toHaveLength(1); expect(w.skills.fields).not.toContain(follow);
    const dealt = h.damageDealt; advance(w, 2); expect(h.damageDealt - dealt).toBe(200);
  });

it('ends Demonic Ascension damage on early form expiry while Swain is alive', () => {
  const { w, h } = statParityArena('swain', 'lux');
  expect(w.skills.cast(h, { slot: 'R' })).toBe(true); advance(w, 1); expect(w.skills.zones).toHaveLength(1);
  endForm(w, h); expect(w.skills.zones).toHaveLength(0);
  const dealt = h.damageDealt; advance(w, 20); expect(h.damageDealt).toBe(dealt);
});

it('keeps a homing spell and a released auto in flight past their original range, but drops a target entering stasis', () => {
  const { w, h, e } = statParityArena('annie', 'zed');
  const p = primitives.find(p => p.id === 'P01')!;
  const fire = () => w.skills.launch(h, { ...p, damage: raw, canPierceTerrain: true }, e.position, 1, token('Q'), 90);
  const hp = e.hp;
  fire().homing = e;
  w.skills.launch(h, null, e.position, 1, token('Q'), 90, e);
  w.place(e, { x: 8750, y: 8000 }); advance(w, 2);
  expect(w.projectiles).toHaveLength(2); advance(w, 25);
  expect(e.hp).toBeLessThan(hp - 100); expect(w.projectiles).toHaveLength(0);
  fire().homing = e; e.stasis = w.tick + 20; advance(w, 1);
  expect(w.projectiles).toHaveLength(0);
});

it('projects charging time into both SDK contexts and follows a live zone owner between pulses', () => {
  const { w, h, e } = statParityArena('pyke', 'lux');
  expect(w.skills.cast(h, { slot: 'Q' })).toBe(true); advance(w, 4);
  expect(w.observation(h.seatId).self.skills.Q).toMatchObject({ charging: true, chargeTicks: 4 });
  expect(w.fog.borrowed(h).self.skills.Q.chargeTicks).toBe(4);
  const zone = primitives.find(p => p.id === 'P19')!;
  w.skills.apply(h, { ...zone, followCaster: true, radius: 100, durationTicks: 30, pulseIntervalTicks: 10, damage: raw }, h.position, null, 1, token('E'));
  w.place(h, e.position); w.skills.advance();
  expect(w.skills.zones[0]?.geometry).toMatchObject({ center: h.position });
  const hp = e.hp; w.place(h, { x: 7400, y: 8000 }); advance(w, 10);
  expect(e.hp).toBe(hp); expect(w.skills.zones[0]?.position).toEqual(h.position);
});

it('aims a zero-length cone along the caster’s heading and pierces wind walls with instant beams', () => {
  const { w, h, e, other } = statParityArena('vel_koz', 'yasuo');
  w.place(other, { x: h.position.x - 200, y: h.position.y });
  h.heading = 90;
  const cone = primitives.find(p => p.id === 'P06')!;
  w.skills.apply(h, { ...cone, damage: raw, angleDeg: 60 }, h.position, null, 1, token('W'));
  expect(e.hp).toBe(e.maxHp - 100); expect(other.hp).toBe(other.maxHp);
  expect(w.skills.cast(e, { slot: 'W', targetPos: h.position })).toBe(true); expect(w.skills.barriers.length).toBe(1);
  const beam = primitives.find(p => p.id === 'P16')!;
  w.skills.apply(h, { ...beam, effect: { kind: 'beam', damage: raw }, range: 1200, width: 80 }, e.position, null, 1, token('R'));
  expect(e.hp).toBe(e.maxHp - 200); expect(w.projectiles.length).toBe(0);
});

it('restricts targeted aid to its recipient, defaults to self and ends a targeted dash at the target', () => {
  const { w, h, ally, e } = statParityArena('janna', 'zed', 'jax');
  w.place(ally, { x: 7620, y: 8000 }); w.fog.refresh();
  expect(w.skills.cast(h, { slot: 'E', targetUnitId: ally.id })).toBe(true); advance(w, 3);
  expect(ally.shield).toBeGreaterThan(0); expect(h.shield).toBe(0);
  h.skills.E.cooldownTicks = 0; expect(w.skills.cast(h, { slot: 'E' })).toBe(true); advance(w, 3); expect(h.shield).toBeGreaterThan(0);
  expect(w.skills.cast(ally, { slot: 'Q', targetUnitId: e.id })).toBe(true); advance(w, 12);
  expect(ally.position).toEqual(e.position);
});

it('requires sight and range for Last Breath, suspends nearby displaced enemies and clears Steel Tempest stacks', () => {
  const { w, h, e, other } = statParityArena('yasuo', 'lux');
  w.place(other, { x: e.position.x + 200, y: e.position.y });
  forceMove(w, h, e, h.position, 8); other.airborneUntil = 8; e.stealth = 40; w.fog.refresh();
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: e.id })).toBe(false);
  e.stealth = 0; w.fog.refresh(); h.skills.Q.stage = 2;
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: e.id })).toBe(true);
  expect([e.airborneUntil, other.airborneUntil, h.skills.Q.stage]).toEqual([28, 28, 0]);
  expect(e.hp).toBeLessThan(e.maxHp); expect(other.hp).toBeLessThan(other.maxHp);
});

it('retains an interrupted stage and prevents a delayed cast from landing in stasis', () => {
  const { w, h, e } = statParityArena('aatrox', 'lux');
  const cast = () => w.skills.cast(h, { slot: 'Q', targetPos: e.position });
  expect(cast()).toBe(true); advance(w, 12);
  const window = h.skills.Q.recastUntil, lastDamage = e.lastDamage;
  expect(cast()).toBe(true); h.stasis = w.tick + 16; advance(w, 12);
  expect(e.lastDamage).toBe(lastDamage); expect([h.skills.Q.stage, h.skills.Q.recastUntil]).toEqual([1, window]);
  expect(cast()).toBe(false); advance(w, 4); expect(cast()).toBe(true);
});

it('gates both types of mobility recast and gives independent impacts separate spell-shield tokens', () => {
  const { w, h, e } = statParityArena('lee_sin', 'lux');
  expect(w.skills.cast(h, { slot: 'Q', targetUnitId: e.id })).toBe(true); advance(w, 5);
  const energy = h.mana, until = h.skills.Q.recastUntil;
  h.rooted = 50; expect(w.skills.cast(h, { slot: 'Q' })).toBe(false);
  expect([h.mana, h.skills.Q.recastUntil]).toEqual([energy, until]);
  h.rooted = 0; h.passives.add('spellblade'); h.counter = 0;
  expect(w.skills.cast(h, { slot: 'Q' })).toBe(true);
  expect(h.counter).toBe(2); expect(h.spellblade).toBeGreaterThan(w.tick);
  const ahri = statParityArena('ahri', 'lux');
  ahri.e.passives.add('spell_shield');
  expect(ahri.w.skills.cast(ahri.h, { slot: 'Q', targetPos: ahri.e.position })).toBe(true);
  advance(ahri.w, 32);
  expect(ahri.e.hp).toBeLessThan(ahri.e.maxHp); expect(ahri.h.bill.skillHitRateBySlot.Q.hits).toBe(1);
  const zed = statParityArena('zed', 'lux');
  expect(zed.w.skills.cast(zed.h, { slot: 'W', targetPos: zed.e.position })).toBe(true);
  zed.h.rooted = 60; const recast = zed.h.skills.W.recastUntil;
  expect(zed.w.skills.cast(zed.h, { slot: 'W' })).toBe(false); expect(zed.h.skills.W.recastUntil).toBe(recast);
});

it('charges spell mana independently from ammunition and prevents firing a partial magazine during a reload', () => {
  for (const slug of ['graves', 'jhin']) {
    const { w, h, e } = statParityArena(slug, 'lux');
    const snapshot = w.observation(h.seatId).self;
    expect(snapshot.maxMana).toBe(h.spec.baseStats.mana);
    expect(w.skills.cast(h, { slot: 'Q', targetUnitId: e.id })).toBe(true); w.fog.refresh();
    const paid = w.observation(h.seatId).self;
    expect(paid.mana).toBe(snapshot.mana - h.spec.kit.Q.manaCostByRank[0]); expect(paid.resource).toBe(snapshot.resource);
    h.reloadUntil = 50; expect(w.skills.cast(h, { slot: 'AA', targetUnitId: e.id })).toBe(false);
    h.skills.Q.cooldownTicks = 0; w.spellManaSpent[h.index] = h.stats.mana;
    expect(w.skills.cast(h, { slot: 'Q', targetUnitId: e.id })).toBe(false);
  }
});

it('estimates the active combo stage, conditional mark proc, empower and marked follow-up without consuming them', () => {
  const { w, h, e } = statParityArena('aatrox', 'lux');
  h.skills.Q.stage = 1; const amount = estimate(w, h, 'Q', e), hp = e.hp;
  w.skills.apply(h, activeKit(h).Q.primitives[0]!, e.position, e, 1, { ...token('Q'), stage: 1 });
  expect(amount).toBeGreaterThan(0); expect(hp - e.hp).toBe(amount);
  const nasus = statParityArena('nasus', 'lux'); nasus.h.stacks.siphoning_strike = 40;
  const emp = nasus.h.spec.kit.Q.primitives[0]!;
  if (emp.id !== 'P29' || !emp.onHitDamage) throw Error('Expected Siphoning Strike');
  expect(estimate(nasus.w, nasus.h, 'Q', nasus.e)).toBe(mitigated(nasus.h, nasus.e, skillPower(nasus.h, emp.onHitDamage, 1, nasus.e) + 40, emp.onHitDamage.type, 0));
  const vayne = statParityArena('vayne', 'lux');
  expect(estimate(vayne.w, vayne.h, 'W', vayne.e)).toBe(0);
  setMark(vayne.w, vayne.h, vayne.e, 'silver_bolts', 2, 3, 30);
  expect(estimate(vayne.w, vayne.h, 'W', vayne.e)).toBeGreaterThanOrEqual(40);
  const lee = statParityArena('lee_sin', 'lux'); lee.w.skills.cast(lee.h, { slot: 'Q', targetUnitId: lee.e.id }); advance(lee.w, 5);
  const before = lee.e.hp, second = estimate(lee.w, lee.h, 'Q', lee.e);
  expect(lee.w.skills.cast(lee.h, { slot: 'Q' })).toBe(true); advance(lee.w, 6);
  expect(second).toBeGreaterThan(0); expect(before - lee.e.hp).toBe(second);
});

it('excludes spell-shielded executes and includes Lifeline, deferred damage, Baron and siege protection', () => {
  const { w, h, e } = statParityArena('garen', 'darius');
  const can = () => w.skills.canExecute(h, 'R', e);
  e.hp = 100; expect(can()).toBe(true);
  e.passives.add('spell_shield'); expect(can()).toBe(false); expect(e.spellShieldReady).toBe(0);
  e.passives.clear(); e.shield = 1000; expect(can()).toBe(false); e.shield = 0;
  e.hp = Math.ceil(e.maxHp * 0.3); expect(can()).toBe(true);
  e.passives.add('lifeline'); expect(can()).toBe(false);
  const pyke = statParityArena('pyke', 'lux');
  const m = spawnMinion(pyke.w, 'red', 'mid', 'melee', pyke.e.position);
  const p = pyke.h.spec.kit.R.primitives.find(p => p.id === 'P15')!;
  const amount = mitigated(pyke.h, m, pyke.w.skills.executePower(pyke.h, m, p, 1) / 2, 'physical', 0);
  expect(estimate(pyke.w, pyke.h, 'R', m)).toBe(amount);
  m.hp = amount; expect(pyke.w.skills.canExecute(pyke.h, 'R', m)).toBe(true);
  pyke.e.baronBuff = 30; expect(pyke.w.skills.canExecute(pyke.h, 'R', m)).toBe(false);
  const tower = pyke.w.turrets.find(s => s.side === 'red' && s.tier === 'outer')!;
  pyke.w.tick = 12000; tower.platesRemaining = 0;
  tower.hp = 10; expect(pyke.w.skills.canExecute(pyke.h, 'R', tower)).toBe(false);
  expect(estimate(pyke.w, pyke.h, 'R', tower)).toBe(0);
  const meleeTowerAttack = pyke.h.stats.attackDamage * 1.2;
  const escortedAa = mitigated(pyke.h, tower, meleeTowerAttack, 'physical', 12000);
  expect(estimate(pyke.w, pyke.h, 'AA', tower)).toBe(mitigated(pyke.h, tower, meleeTowerAttack * 0.2, 'physical', 12000));
  spawnMinion(pyke.w, 'blue', 'mid', 'melee', tower.position);
  expect(estimate(pyke.w, pyke.h, 'AA', tower)).toBe(escortedAa);
  const kit = h.spec.kit, justice = kit.R.primitives.find(part => part.id === 'P15')!;
  const magic = { ...justice, damage: { ...raw, type: 'magic' as const } };
  const guarded = statParityArena('garen', 'lux', undefined, { kit: { ...kit, R: { ...kit.R, primitives: [magic] } } });
  guarded.e.stats.magicResist = 0; guarded.e.hp = guarded.e.maxHp = 100;
  expect(guarded.w.skills.canExecute(guarded.h, 'R', guarded.e)).toBe(true);
  guarded.e.passives.add('damage_deferral');
  expect(guarded.w.skills.canExecute(guarded.h, 'R', guarded.e)).toBe(false);
});

it('requires sight in the brush as well as true sight, and keeps companion vision separate from target selection', () => {
  const { w, h, e } = statParityArena('lux', 'zed');
  const inside = { x: 6200, y: 9610 }, outside = { x: 6200, y: 9070 };
  w.place(h, outside); w.place(e, inside); w.deploy(h, 'control', outside, 10, 100);
  w.fog.refresh(); expect(w.fog.seesHero(h.side, e)).toBe(false);
  const orb = w.deploy(h, 'orb', inside, 1, 30);
  e.stealth = 30; w.fog.refresh(); expect(w.fog.seesHero(h.side, e)).toBe(true);
  expect(w.enemiesIn(e, inside, 60)).not.toContain(orb);
  w.place(orb, outside); w.fog.refresh(); expect(w.fog.seesHero(h.side, e)).toBe(false);
  const f = RIFT_MAP_SPEC.bases[h.side].fountain;
  w.place(h, { x: f.center.x + 350, y: f.center.y }); expect(w.inFountain(h)).toBe(false);
});

it('collects Senna mist on two hits and gives its frozen AD, range and crit milestones', () => {
  const { w, h, e } = statParityArena('senna', 'lux'); h.stacks.mist = 19; refresh(h, 0);
  const range = h.stats.attackRange;
  basicAttack(w, h, e); basicAttack(w, h, e);
  expect(h.stacks.mist).toBe(20); expect(h.stats.attackRange).toBe(range + 20);
  expect(h.stats.attackDamage).toBe(h.spec.baseStats.attackDamage + 15);
  expect(critChanceBps(h)).toBe(1000);
});

it('keeps a channeling ally in place beside a lantern and returns a distant or recalled Clockwork ball', () => {
  const { w, h, ally } = statParityArena('thresh', 'lux', 'katarina');
  w.place(ally, h.position);
  expect(w.skills.cast(ally, { slot: 'R' })).toBe(true);
  const lantern = w.deploy(h, 'lantern', ally.position, 1, 80);
  const p = { ...ally.position }; advance(w, 8);
  expect(ally.position).toEqual(p); expect(ally.forcedMove).toBeNull();
  expect(ally.skills.R.activeUntil).toBeGreaterThan(w.tick);
  ally.skills.R.activeUntil = 0; ally.stasis = w.tick + 3;
  advance(w, 2); expect(lantern.charged).toBeFalsy();
  advance(w, 1); expect(lantern.charged).toBe(true);
  const ori = statParityArena('orianna', 'lux');
  const ball = ori.w.deployables.find(d => d.kind === 'orb')!;
  ball.attachedTo = undefined; ori.w.place(ball, { x: 9200, y: 8000 }); advance(ori.w, 1);
  expect(ball.attachedTo).toBe(ori.h); expect(ball.position).toEqual(ori.h.position);
  ball.attachedTo = undefined; ori.w.place(ball, { x: 7700, y: 8000 }); ori.h.recallAt = ori.w.tick + 1;
  advance(ori.w, 1); expect(ball.attachedTo).toBe(ori.h); expect(ball.position).toEqual(ori.h.position);
});

it('interrupts an ordinary P20 charge in flight while Malphite keeps Unstoppable Force', () => {
  for (const [champion, slot] of [['sejuani', 'Q'], ['malphite', 'R']] as const) {
    const { w, h } = statParityArena(champion, 'lux');
    expect(w.skills.cast(h, { slot, targetPos: { x: 8000, y: 8000 } })).toBe(true);
    expect(h.dash?.unstoppable).toBe(champion === 'malphite');
    h.stunned = 40; advance(w, 1);
    expect(!!h.dash).toBe(champion === 'malphite');
  }
});

it.each([[0, 0, 200], [100, 0, 150], [0, 100, 150], [100, 100, 100]])(
  'mitigates each half of Yone R independently against %i armor and %i MR', (armor, mr, dealt) => {
    const { w, h, e } = statParityArena('yone', 'lux');
    e.stats.armor = armor; e.stats.magicResist = mr;
    expect(w.skills.cast(h, { slot: 'R', targetPos: e.position })).toBe(true);
    advance(w, 30);
    expect(h.damageDealt).toBe(dealt);
  });

it.each([[100, 0, 39], [0, 100, 63]])('resolves Fizz Q AD and magic damage against %i armor and %i MR', (armor, mr, damage) => {
  const { w, h, e } = statParityArena('fizz', 'lux');
  e.stats.armor = armor; e.stats.magicResist = mr;
  expect(h.stats.attackDamage).toBe(58);
  expect(w.skills.cast(h, { slot: 'Q', targetUnitId: e.id })).toBe(true);
  advance(w, 20);
  expect(h.damageDealt).toBe(damage);
});

// The center triggers two additional Thousand Cuts against Lux, each dealing 3 after 100 MR.
it.each([[0, 58], [100, 35]])('converts the center of each Gwen Q snip at lateral offset %i', (offset, damage) => {
  const { w, h, e } = statParityArena('gwen', 'lux');
  const aim = { ...e.position };
  w.place(e, { x: aim.x, y: aim.y + offset }); w.fog.refresh();
  e.stats.magicResist = 100;
  expect(w.skills.cast(h, { slot: 'Q', targetPos: aim })).toBe(true);
  advance(w, 20);
  expect(h.damageDealt).toBe(damage);
});

it('applies the original Vex W support formula with a distinct AP coefficient from the damage', () => {
  const { w, h, e } = statParityArena('vex', 'lux');
  h.stats.abilityPower = 100; e.stats.magicResist = 0;
  expect(w.skills.cast(h, { slot: 'W' })).toBe(true);
  advance(w, 10);
  expect(h.shield).toBe(125);      // Base 50 + 75% AP.
  expect(h.damageDealt).toBe(110); // Base 80 + 30% AP.
});
