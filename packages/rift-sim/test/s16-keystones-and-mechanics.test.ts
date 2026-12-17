import { describe, expect, it } from 'vitest';
import {
  ELIXIR_ITEM_IDS, KEYSTONE_CATALOG, LOL_XP_CUMULATIVE_BY_LEVEL, MatchInitContextSchema, PlayerObservationSchema,
  RIFT_MAP_SPEC, SEAT_IDS, lolAttackSpeedPerThousandTicks,
} from '@arena/protocol';
import type { JunglePet, KeystoneId, MatchInitContext, MinorRuneId, RunePage, RuneTree, SkillPrimitiveSpecV2, SkillSlot, SummonerSpell, TickAction } from '@arena/protocol';
import { spawnMinion, updateBattlefield } from '../src/battlefield.js';
import { basicAttack, controlDuration, estimate, shield, slow } from '../src/combat.js';
import { bySeat, experience, refresh } from '../src/entities.js';
import type { Hero } from '../src/entities.js';
import { hardControl } from '../src/s16-mechanics.js';
import { buy, buyWithReason } from '../src/shop.js';
import { RiftWorld } from '../src/world.js';
import { advance, controller, idle, primitives, request, synthetic } from './fixtures.js';

const NEUTRAL_BY_TREE: Record<RuneTree, readonly [MinorRuneId, MinorRuneId, MinorRuneId]> = {
  precision: ['triumph', 'legend_haste', 'coup_de_grace'],
  domination: ['sudden_impact', 'grisly_mementos', 'ultimate_hunter'],
  sorcery: ['nimbus_cloak', 'transcendence', 'gathering_storm'],
  resolve: ['demolish', 'conditioning', 'unflinching'],
  inspiration: ['hextech_flashtraption', 'time_warp_tonic', 'approach_velocity'],
};
function neutralRunes(keystone: KeystoneId): RunePage {
  const primaryTree = KEYSTONE_CATALOG[keystone].tree;
  const secondaryTree: RuneTree = primaryTree === 'domination' ? 'resolve' : 'domination';
  const sec = NEUTRAL_BY_TREE[secondaryTree];
  return {
    primaryTree, keystone, primary: [...NEUTRAL_BY_TREE[primaryTree]],
    secondaryTree, secondary: [sec[1], sec[2]],
    shards: ['ability_haste', 'health_scaling', 'health_scaling'],
  };
}

type Setup = {
  rune?: KeystoneId; pet?: JunglePet; ranged?: boolean; legacy?: boolean;
  spells?: readonly [SummonerSpell, SummonerSpell]; q?: SkillPrimitiveSpecV2;
};
function match(options: Setup = {}) {
  const req = request(), assignments = bySeat((id) => {
    const keystone = id === 'B1' ? options.rune : 'unsealed_spellbook' as const;
    return {
      championId: req.draft.assignments[id].championId,
      summonerSpells: id === 'B1' && options.spells ? options.spells : ['flash', 'cleanse'] as const,
      keystone,
      ...(keystone ? { runes: neutralRunes(keystone) } : { runes: neutralRunes('conqueror') }),
      junglePet: id === 'B1' ? options.pet : undefined,
    };
  });
  const catalog = synthetic.map(s => ({
    ...s, useLolNonlinearGrowth: !options.legacy,
    baseStats: { ...s.baseStats, health: 2000, mana: 1000, moveSpeed: 330, attackDamage: 60, abilityPower: 0,
      armor: 0, magicResist: 0, attacksPerThousandTicks: 40, attackRange: options.ranged ? 550 : 175 },
    growthPerLevel: { health: 0, mana: 0, moveSpeed: 0, attackDamage: 0, abilityPower: 0,
      armor: 0, magicResist: 0, attacksPerThousandTicks: 0, attackRange: 0 },
    hpRegenPer5Centi: 0, hpRegenGrowthPer5Centi: 0, mpRegenPer5Centi: 0, mpRegenGrowthPer5Centi: 0,
    ...(options.q && { kit: { ...s.kit, Q: { ...s.kit.Q, primitives: [options.q] } } }),
  }));
  let init: MatchInitContext | undefined;
  const w = new RiftWorld({ ...req, draft: { ...req.draft, assignments }, catalog, seats: {
    ...idle, onMatchStart(id, ctx) { if (id === 'B1') init = ctx; return { elapsedMs: 0 }; },
  } });
  const h = w.heroes.B1, e = w.heroes.R1, ally = w.heroes.B2, other = w.heroes.R2;
  w.place(h, { x: 8000, y: 8000 }); w.place(e, { x: 8140, y: 8000 }); w.fog.refresh();
  const hit = (tag: 'spell' | 'attack' | 'effect' = 'attack', amount = 10, victim = e) => {
    const before = victim.hp;
    w.damage(h, victim, amount, 'true', tag);
    return before - victim.hp;
  };
  const order = (action: TickAction) => w.step(controller(id => id === h.seatId ? action : {}));
  const obs = () => { w.fog.refresh(); return PlayerObservationSchema.parse(w.observation(h.seatId)); };
  return { w, h, e, ally, other, hit, order, obs, init: init! };
}
function camp(w: RiftWorld, id: string) {
  return w.monsters.find(m => m.id === id)!;
}
function objectiveAt(w: RiftWorld, t: number) {
  w.tick = t;
  updateBattlefield(w);
}
const attackSpeed = (bps: number) => lolAttackSpeedPerThousandTicks(40, 40, 0, bps, 1, 125);
const hpLoss = (h: Hero, fn: () => void) => { const before = h.hp; fn(); return before - h.hp; };

describe('S16 keystones', () => {
  it('press_the_attack needs three consecutive hits on one champion within 80 ticks, then amps for 100 ticks', () => {
    const { w, h, other, hit, obs } = match({ rune: 'press_the_attack' });
    hit(); hit('attack', 10, other); expect(hit()).toBe(10);
    w.tick = 50; hit();
    w.tick = 81; expect(hit()).toBe(10); // The first hit is older than 80 ticks.
    w.tick = 130; expect(hit('attack', 100)).toBe(140);
    expect(obs().self).toMatchObject({ keystoneStacks: 0, keystoneCooldownTicks: 120 });
    expect(hit('spell', 100)).toBe(108);
    w.tick = 230; expect(hit('spell', 100)).toBe(100);
    expect(h.rune!.readyAt).toBe(250);
  });

  it.each([false, true])('lethal_tempo scales six attack-speed stacks and on-hit damage (ranged=%s)', ranged => {
    const { w, h, hit, obs } = match({ rune: 'lethal_tempo', ranged });
    hit('spell'); expect(obs().self.keystoneStacks).toBe(0);
    for (let n = 1; n <= 6; n++) {
      expect(hit()).toBe(10 + (n === 6 ? (ranged ? 8 : 12) : 0));
      expect(h.stats.attacksPerThousandTicks).toBe(attackSpeed(n * (ranged ? 480 : 600)));
    }
    expect(hit()).toBe(ranged ? 18 : 22); expect(obs().self.keystoneStacks).toBe(6);
    advance(w, 119); expect(h.rune!.stacks).toBe(6);
    advance(w, 1); expect(h.rune!.stacks).toBe(5);
    advance(w, 30); expect([h.rune!.stacks, h.stats.attacksPerThousandTicks]).toEqual([0, 40]);
  });

  it('fleet_footwork carries movement fractions and spends a full charge on the next attack', () => {
    const { w, h, hit, obs } = match({ rune: 'fleet_footwork' });
    // The fixture's initial move from the fountain already charged Fleet.
    h.hp = 1000; hit(); expect(h.hp).toBe(1015); expect(h.stats.moveSpeed).toBe(396);
    advance(w, 20); expect(h.stats.moveSpeed).toBe(330);
    w.place(h, { x: h.position.x + 24, y: h.position.y }); expect(obs().self.keystoneStacks).toBe(0);
    w.place(h, { x: h.position.x + 1, y: h.position.y }); expect(obs().self.keystoneStacks).toBe(1);
    for (let n = 0; n < 17; n++) hit();
    expect([h.hp, h.rune!.stacks]).toEqual([1015, 100]);
    const m = spawnMinion(w, 'red', 'mid', 'melee', h.position);
    basicAttack(w, h, m); expect([h.hp, h.rune!.stacks]).toEqual([1017, 0]);
  });

  it.each([false, true])('defaults to conqueror, adds adaptive power after impact and heals at 12 stacks (ranged=%s)', ranged => {
    const { w, h, e, hit, obs } = match({ ranged });
    const base = h.stats.attackDamage;
    expect(obs().self.keystone).toBe('conqueror');
    basicAttack(w, h, e); expect(e.maxHp - e.hp).toBe(base);
    expect(h.stats.attackDamage).toBe(base + (ranged ? 1 : 2));
    for (let n = 0; n < (ranged ? 12 : 6); n++) hit('attack');
    expect([obs().self.keystoneStacks, h.stats.attackDamage]).toEqual([12, base + 13]);
    h.hp = 1500; hit('effect', 100); expect(h.hp).toBe(ranged ? 1505 : 1508);
    advance(w, 99); expect(h.rune!.stacks).toBe(12);
    advance(w, 1); expect([h.stats.attackDamage, h.rune!.stacks]).toEqual([base, 0]);
    h.items = { abilityPower: 20 }; refresh(h, w.tick); hit('spell');
    expect([h.stats.attackDamage, h.stats.abilityPower]).toEqual([base, 24]);
  });

  it('uses pre-hit AD for every segment of the first empowered basic attack', () => {
    const q: SkillPrimitiveSpecV2 = {
      id: 'P29', kind: 'AA_RESET_EMPOWER', range: 0, radius: 0, width: 0, angleDeg: 0,
      projectileSpeed: 0, castDelayTicks: 1, blockedByMinions: false, canPierceTerrain: true, attacks: 1, durationTicks: 80,
      onHitDamage: { type: 'physical', base: 10, perRank: 0, attackDamageBps: 10000, abilityPowerBps: 0 },
    };
    const { w, h, e } = match({ q });
    expect(w.skills.cast(h, { slot: 'Q' })).toBe(true);
    advance(w, q.castDelayTicks);
    const base = h.stats.attackDamage;
    expect(hpLoss(e, () => basicAttack(w, h, e))).toBe(base + 10 + base);
    expect(h.stats.attackDamage).toBe(base + 4);
  });

  it('electrocute counts distinct spells and autos, including separate casts in one tick, then strikes after delay', () => {
    const { w, h, e, hit, obs } = match({ rune: 'electrocute' });
    const p = primitives[0]!;
    if (p.id !== 'P01') throw new Error('Missing shot fixture');
    const cast = { slot: 'Q' as const, opening: null, hit: false };
    for (let n = 0; n < 3; n++) w.skills.hit(h, e, p.damage, 1, cast);
    expect(obs().self.keystoneStacks).toBe(1);
    w.tick = 61; hit('spell'); expect(obs().self.keystoneStacks).toBe(1);
    hit(); expect(hit('spell')).toBe(10);
    expect(obs().self.keystoneCooldownTicks).toBe(400);
    const hpBefore = e.hp;
    advance(w, 4); expect(e.hp).toBe(hpBefore);
    advance(w, 1); expect(hpBefore - e.hp).toBe(70);
    expect(hit()).toBe(10);
  });

  it.each([false, true])('stormraiders_surge triggers on 25% target max HP within 3s and grants move speed + slow resist (ranged=%s)', ranged => {
    const { w, h, e, hit, obs } = match({ rune: 'stormraiders_surge', ranged });
    expect(hit('attack', 504)).toBe(504);
    expect(h.stats.moveSpeed).toBe(330);
    expect(hit('attack', Math.ceil(e.maxHp * 0.25) - 504)).toBeGreaterThan(0);
    expect(obs().self.keystoneCooldownTicks).toBe(400);
    slow(w, h, 4000, 120); expect(w.skills.slowBps(h)).toBe(2000);
    expect(h.stats.moveSpeed).toBe(Math.round(330 * (ranged ? 1.36 : 1.48)));
    advance(w, 80);
    expect([h.stats.moveSpeed, w.skills.slowBps(h)]).toEqual([330, 4000]);
  });

  it('dark_harvest checks the strict half-health threshold, keeps souls and shortens cooldown on assists', () => {
    const { w, h, e, ally, hit, obs } = match({ rune: 'dark_harvest' });
    e.hp = e.maxHp / 2;
    expect(hit()).toBe(10);
    expect(hit()).toBe(40); expect(obs().self).toMatchObject({ keystoneStacks: 0, keystoneCooldownTicks: 700 });
    advance(w, 35); expect(obs().self.keystoneStacks).toBe(1);
    expect(hit()).toBe(10);
    w.damage(ally, e, e.hp, 'true');
    expect(obs().self.keystoneCooldownTicks).toBe(20); expect(h.assists).toBe(1);
    w.tick += 20; const next = w.heroes.R3; next.hp = 900;
    expect(hit('attack', 10, next)).toBe(51);
    advance(w, 35); expect(obs().self.keystoneStacks).toBe(2);
    w.damage(next, h, h.hp, 'true'); expect(obs().self.keystoneStacks).toBe(2);
  });

  it.each([false, true])('hail_of_blades grants three accelerated attacks, then cooldown on exhaustion or expiry (ranged=%s)', ranged => {
    const { w, h, hit, obs } = match({ rune: 'hail_of_blades', ranged });
    hit('spell'); expect(h.stats.attacksPerThousandTicks).toBe(40);
    expect(hit()).toBe(12); expect([h.rune!.stacks, h.stats.attacksPerThousandTicks]).toEqual([2, attackSpeed(ranged ? 6000 : 9000)]);
    expect(hit()).toBe(12); expect(h.rune!.stacks).toBe(1);
    expect(hit()).toBe(12); expect([h.stats.attacksPerThousandTicks, obs().self.keystoneCooldownTicks]).toEqual([40, 200]);
    w.tick = 200; hit(); advance(w, 60);
    expect([h.rune!.stacks, h.stats.attacksPerThousandTicks, obs().self.keystoneCooldownTicks]).toEqual([0, 40, 200]);
  });

  it.each(['heal', 'shield'] as const)('summon_aery shares its attack and allied %s cooldown', mode => {
    const aid = primitives.find(p => p.id === 'P17')!;
    const { w, h, e, ally, hit, obs } = match({ rune: 'summon_aery', q: { ...aid, mode } });
    expect(hit()).toBe(10); expect(hit('spell')).toBe(10);
    const eHp = e.hp; advance(w, 9); expect(eHp - e.hp).toBe(10);
    w.place(ally, { x: 8030, y: 8000 }); ally.hp = 1500;
    const cast = () => { h.skills.Q.cooldownTicks = 0; expect(w.skills.cast(h, { slot: 'Q' })).toBe(true); advance(w, 1); };
    cast(); expect(ally.temporaryShields.some(s => s.effect === 'aery')).toBe(false);
    w.tick = h.rune!.readyAt; cast(); expect(obs().self.keystoneCooldownTicks).toBe(47);
    advance(w, 7);
    expect(ally.temporaryShields.find(s => s.effect === 'aery')).toMatchObject({ amount: 20, expires: w.tick + 50 });
    expect(hit()).toBe(10);
  });

  it('arcane_comet lands on the recorded ground position after 16 ticks at level-scaled CD', () => {
    const { w, h, e, other, hit, obs } = match({ rune: 'arcane_comet' });
    hit(); expect(obs().self.keystoneCooldownTicks).toBe(0);
    h.items = { abilityPower: 100 }; refresh(h, 0); e.stats.magicResist = 100;
    hit('spell'); expect(obs().self.keystoneCooldownTicks).toBe(400);
    advance(w, 10); hit('spell'); expect(obs().self.keystoneCooldownTicks).toBe(390);
    const center = { ...e.position }; w.place(e, { x: center.x + 141, y: center.y }); w.place(other, center);
    const hp = e.hp; other.stats.magicResist = 100;
    advance(w, 5); expect(other.hp).toBe(other.maxHp); advance(w, 1);
    expect([e.hp, other.maxHp - other.hp]).toEqual([hp, 11]);
    w.tick = h.rune!.readyAt; h.level = 18; hit('spell'); expect(obs().self.keystoneCooldownTicks).toBe(160);
  });

  it.each([false, true])('grasp_of_the_undying charges in combat, heals and preserves permanent health (ranged=%s)', ranged => {
    const { w, h, e, hit, obs } = match({ rune: 'grasp_of_the_undying', ranged });
    const baseMaxHp = h.maxHp;
    w.damage(e, h, 100, 'true'); const hp = h.hp;
    advance(w, 60); expect(hit()).toBe(10); advance(w, 21);
    expect(obs().self.keystoneStacks).toBe(4);
    expect(hit()).toBe(10 + (ranged ? 28 : 71));
    expect(h.maxHp).toBe(baseMaxHp + (ranged ? 2 : 5));
    expect(h.hp - hp).toBe(ranged ? 11 + 2 : 26 + 5);
    advance(w, 101); expect(hit()).toBe(10); expect(h.maxHp).toBe(baseMaxHp + (ranged ? 2 : 5));
  });

  it('aftershock triggers only on immobilization and detonates at the caster after its resistance window', () => {
    const { w, h, e, other, obs } = match({ rune: 'aftershock' });
    const otherHp = other.maxHp;
    h.items = { armor: 20, magicResist: 10 }; refresh(h, 0);
    slow(w, e, 3000, 40, h); hardControl(w, h, e, 'blind', 40);
    expect(obs().self.keystoneCooldownTicks).toBe(0);
    hardControl(w, h, e, 'root', 40);
    expect([h.stats.armor, h.stats.magicResist, obs().self.keystoneCooldownTicks]).toEqual([80, 63, 400]);
    w.place(h, { x: 9000, y: 8000 }); w.place(other, { x: 9150, y: 8000 });
    advance(w, 49); expect(other.hp).toBe(otherHp); advance(w, 1);
    expect([otherHp - other.hp, e.hp, h.stats.armor, h.stats.magicResist]).toEqual([27, e.maxHp, 20, 10]);
  });

  it.each([true, false])('guardian shields the threatened pair before impact (owner hit=%s)', selfHit => {
    const { w, h, ally, e, obs } = match({ rune: 'guardian' });
    w.damage(e, h, 49, 'true'); expect(h.shield).toBe(0);
    w.place(ally, { x: 8350, y: 8000 }); w.place(w.heroes.B3, { x: 8351, y: 8000 });
    const victim = selfHit ? h : ally, friend = selfHit ? ally : h;
    if (!selfHit) w.damage(e, victim, 30, 'true');
    const before = victim.hp;
    w.damage(e, victim, 20, 'true'); expect(victim.hp).toBe(before);
    expect([victim.shield, friend.shield, obs().self.keystoneCooldownTicks]).toEqual([21, 41, 1500]);
    advance(w, 40); expect(h.shield + ally.shield).toBe(0); w.damage(e, h, 49, 'true'); expect(ally.shield).toBe(0);
  });

  it('glacial_augment slows only enemies in the fixed zone and protects the caster’s allies by 15%', () => {
    const { w, h, e, ally, obs } = match({ rune: 'glacial_augment' });
    hardControl(w, h, e, 'blind', 30); expect(w.glacialZones).toHaveLength(0);
    hardControl(w, h, e, 'stun', 30);
    expect([obs().self.keystoneCooldownTicks, w.skills.slowBps(e)]).toEqual([500, 2000]);
    expect(w.damage(e, ally, 100, 'physical', 'attack')).toBe(85);
    expect(w.damage(e, h, 100, 'physical', 'attack')).toBe(100);
    const center = { ...e.position }; w.place(e, { x: center.x + 321, y: center.y });
    expect(w.skills.slowBps(e)).toBe(0); expect(w.damage(e, ally, 100, 'physical', 'spell')).toBe(100);
    w.place(e, center); advance(w, 90); expect(w.glacialZones).toHaveLength(0); expect(w.skills.slowBps(e)).toBe(0);
  });

  it.each([false, true])('first_strike pays actual bonus true damage and loses initiative when hit first (ranged=%s)', ranged => {
    const { w, h, e, hit, obs } = match({ rune: 'first_strike', ranged });
    const gold = h.gold;
    expect(hit('spell', 100)).toBe(107); expect(obs().self.keystoneCooldownTicks).toBe(500);
    w.damage(e, h, 1, 'true'); expect(hit('attack', 100)).toBe(107);
    expect(h.gold - gold).toBe(10 + Math.floor(14 * (ranged ? 0.35 : 0.5)));
    w.tick = 60; expect(hit('effect', 100)).toBe(100);
    w.tick = 500; h.level = 18; w.damage(e, h, 1, 'true');
    expect(hit('spell', 100)).toBe(100); expect(obs().self.keystoneCooldownTicks).toBe(300);
  });

  it('unsealed_spellbook validates both slots, combat and Smite, restores elapsed cooldown and discounts only distinct swaps', () => {
    const { w, h, e, obs, order } = match({ rune: 'unsealed_spellbook' });
    const swap = (spell: SummonerSpell, slot: 'SUMMONER_1' | 'SUMMONER_2' = 'SUMMONER_1') => order({ spellbookSwap: { slot, spell } });
    w.tick = 7198; swap('ghost'); expect(h.summoners[0].spell).toBe('flash');
    w.damage(e, h, 1, 'true'); swap('ghost'); expect(h.summoners[0].spell).toBe('flash');
    w.tick += 100;
    for (const spell of ['flash', 'cleanse'] as const) { swap(spell); expect(h.summoners[0].spell).toBe('flash'); }
    h.summoners[0].cooldownTicks = 501; swap('ghost');
    expect(obs().self.summoners[0]).toEqual({ spell: 'ghost', cooldownTicks: 100 });
    expect(obs().self.spellbookSwapCooldownTicks).toBe(4900);
    swap('heal', 'SUMMONER_2'); expect(h.summoners[1].spell).toBe('cleanse');
    advance(w, 99); expect(w.skills.cast(h, { slot: 'SUMMONER_1' })).toBe(true);
    expect(obs().self.summoners[0]).toEqual({ spell: 'flash', cooldownTicks: 400 });
    for (const [spell, cd] of [['barrier',4400], ['heal',3900], ['exhaust',3400], ['ignite',2900], ['teleport',2400], ['smite',2400], ['ghost',2400]] as const) {
      w.tick = h.rune!.swapReadyAt - 1; swap(spell); expect(obs().self.spellbookSwapCooldownTicks, spell).toBe(cd);
      advance(w, 100);
      const targetUnitId = spell === 'teleport' ? 'blue-mid-outer' : spell === 'exhaust' || spell === 'ignite' ? e.id : spell === 'smite' ? w.monsters[0]!.id : undefined;
      if (spell === 'smite') { w.place(w.monsters[0]!, h.position); w.monsters[0]!.hp = w.monsters[0]!.maxHp; }
      expect(w.skills.cast(h, { slot: 'SUMMONER_1', targetUnitId }), spell).toBe(true);
      if (h.teleportAt) advance(w, 80);
      if (spell === 'ignite') advance(w, 105);
      expect(obs().self.summoners[0].spell).toBe('flash');
    }
  });

  it('keeps both borrowed slots distinct and restores an original Smite after a successful cast', () => {
    const { w, h, e, order, obs } = match({ rune: 'unsealed_spellbook', spells: ['smite', 'flash'] });
    w.tick = 7199;
    h.summoners[0].cooldownTicks = 2500;
    order({ spellbookSwap: { slot: 'SUMMONER_1', spell: 'ignite' } });
    expect(w.skills.cast(h, { slot: 'SUMMONER_1' })).toBe(false);
    expect(obs().self.summoners[0]).toEqual({ spell: 'ignite', cooldownTicks: 100 });
    w.tick = h.rune!.swapReadyAt - 1;
    order({ spellbookSwap: { slot: 'SUMMONER_2', spell: 'smite' } });
    expect(obs().self.summoners[1].spell).toBe('flash');
    order({ spellbookSwap: { slot: 'SUMMONER_2', spell: 'ghost' } });
    expect(obs().self.summoners.map(s => s.spell)).toEqual(['ignite', 'ghost']);
    advance(w, 100);
    expect(w.skills.cast(h, { slot: 'SUMMONER_1', targetUnitId: e.id })).toBe(true);
    expect(obs().self.summoners[0]).toEqual({ spell: 'smite', cooldownTicks: 200 });
    expect(w.skills.cast(h, { slot: 'SUMMONER_2' })).toBe(true);
    expect(obs().self.summoners.map(s => s.spell)).toEqual(['smite', 'flash']);
  });

  it('settles a lethal rune proc once and reproduces its result with the same seed', () => {
    function simulate() {
      const { w, h, e, hit } = match({ rune: 'summon_aery' });
      e.hp = 65;
      const gold = h.earned;
      expect(hit('attack', 60)).toBe(60);
      advance(w, 9);
      expect([h.kills, e.deaths, e.deathStreak, h.earned - gold]).toEqual([1, 1, 1, 400]);
      advance(w, 20);
      return w.finalStateHash;
    }
    expect(simulate()).toBe(simulate());
  });
});

describe('vision, summoners and recall', () => {
  it('removes exactly one ward segment per auto or three with Blackout, through the damage and attack paths', () => {
    const { w, h, e } = match();
    for (const [kind, hp] of [['stealth', 3], ['control', 4], ['beacon', 1]] as const) {
      const ward = w.deploy(e, kind, e.position, 999, 500);
      expect([ward.hp, ward.maxHp]).toEqual([hp, hp]);
      for (const hit of ['spell', 'effect', 'execute', 'deferred', 'proc'] as const)
        expect(w.damage(h, ward, 10000, 'true', hit)).toBe(0);
      expect(estimate(w, h, 'Q', ward)).toBe(0); expect(estimate(w, h, 'AA', ward)).toBe(1);
      for (let i = hp; i > 0; i--) { basicAttack(w, h, ward); expect(ward.hp).toBe(i - 1); }
    }
    h.gold = 5000; expect(buy(h, 'umbral_glaive', 0)).toBe(true);
    const stealth = w.deploy(e, 'stealth', e.position, 999, 500);
    expect(estimate(w, h, 'AA', stealth)).toBe(3); basicAttack(w, h, stealth); expect(stealth.hp).toBe(0);
    const control = w.deploy(e, 'control', e.position, 999, 500);
    expect(w.damage(h, control, 99999, 'true', 'attack')).toBe(3); expect(control.hp).toBe(1);
  });

  it.each([[1, 2400], [18, 4800]])('ghost grants its level %i speed independently and extends on a kill and an assist', (level, bps) => {
    const { w, h, e, ally, other } = match({ spells: ['ghost', 'cleanse'] });
    h.level = level; refresh(h, 0); const base = h.stats.moveSpeed;
    h.fast = 70; h.fastBps = 1200;
    expect(w.skills.cast(h, { slot: 'SUMMONER_1' })).toBe(true);
    expect([h.ghostUntil, h.ghostBps, h.summoners[0].cooldownTicks, h.fast, h.fastBps]).toEqual([200, bps, 4200, 70, 1200]);
    expect(h.stats.moveSpeed).toBe(base + Math.round(base * bps / 10000));
    w.damage(h, e, e.hp, 'true'); expect(h.ghostUntil).toBe(280);
    w.damage(h, other, 1, 'true'); w.damage(ally, other, other.hp, 'true'); expect(h.ghostUntil).toBe(360);
    w.tick = 359; advance(w, 1); expect(h.stats.moveSpeed).toBe(base);
  });

  it.each(['structure', 'minion', 'ward', 'summon'] as const)('teleport unlocks allied %s targets at the ten-minute boundary', kind => {
    const { w, h, ally, e } = match({ spells: ['teleport', 'cleanse'] });
    const target = kind === 'ward' ? w.deploy(ally, 'control', ally.position, 4, Infinity)
      : kind === 'summon' ? w.deploy(ally, 'pet', ally.position, 300, Infinity)
      : kind === 'minion' ? spawnMinion(w, h.side, 'mid', 'melee', ally.position) : w.turrets[0]!;
    const cast = (id: string) => w.skills.cast(h, { slot: 'SUMMONER_1', targetUnitId: id });
    w.tick = 11999; expect(cast(target.id)).toBe(kind === 'structure');
    h.teleportAt = 0; h.summoners[0].cooldownTicks = 0; w.tick = 12000;
    expect(cast(e.id)).toBe(false); expect(cast(ally.id)).toBe(false);
    expect(cast(target.id)).toBe(true); expect(h.teleportTarget).toBe(target);
    advance(w, 60); expect(h.teleportAt).toBe(0); expect(h.position).toEqual(target.position);
    h.summoners[0].cooldownTicks = 0; target.hp = 0; expect(cast(target.id)).toBe(false);
  });

  it.each([
    [0, 0, 22, true], [50, 50, 22, true], [51, 50, 22, false],
    [1, 0, 3, false], [1, 0, 2, true], [1, 0, 1, true], [10000, 0, 1, false],
  ] as const)('recall handles %i damage, %i shield and %i ticks left', (amount, barrier, left, keep) => {
    const {w,h,e,order} = match();
    order({move:{mode:'recall'}});
    const due = h.recallAt, before = h.hp;
    w.tick = due-left;
    if (barrier) shield(w,h,h,barrier,40,'recall_test');
    w.damage(e,h,amount,'true','spell');
    expect(h.lastDamage).toBe(w.tick);
    expect(h.hp).toBe(Math.max(0,before-Math.max(0,amount-barrier)));
    expect(h.recallAt).toBe(keep ? due : 0);
    if (keep) { advance(w,left); expect(w.inFountain(h)).toBe(true); }
  });

  it.each(['heal','barrier','cleanse','ghost','exhaust','ignite','smite','flash','teleport'] as const)(
    'applies accepted %s during recall', spell => {
      const {w,h,e,order} = match({spells:[spell,spell === 'flash' ? 'heal' : 'flash']});
      const target = spell === 'teleport' ? w.turrets[0]! : spell === 'smite' ? camp(w,'blue-blue_buff') : e;
      if (spell === 'smite') { objectiveAt(w,601); w.place(h,target.position); w.fog.refresh(); }
      order({move:{mode:'recall'}});
      const due = h.recallAt;
      expect(w.skills.cast(h,{slot:'SUMMONER_1',targetUnitId:target.id,targetPos:target.position})).toBe(true);
      expect(h.recallAt).toBe(spell === 'flash' || spell === 'teleport' ? 0 : due);
      expect(h.summoners[0].cooldownTicks).toBeGreaterThan(0);
    });

  it.each(['health_potion','refillable_potion','ghostblade','shurelyas_battlesong','control_ward','zhonya_hourglass'] as const)(
    'applies accepted %s during recall', item => {
      const {w,h,order} = match();
      h.gold = 10000;
      expect(buy(h,item,0)).toBe(true);
      order({move:{mode:'recall'}});
      const due = h.recallAt;
      expect(w.skills.cast(h,{slot:'ITEM_ACTIVE',targetUnitId:item,targetPos:h.position})).toBe(true);
      expect(h.lastActivatedItem).toBe(item);
      expect(h.recallAt).toBe(item === 'zhonya_hourglass' ? 0 : due);
    });

  it('still interrupts recall on a root or movement in its final two ticks', () => {
    for (const cause of ['root','move']) {
      const {w,h,e,order} = match();
      order({move:{mode:'recall'}});
      w.tick = h.recallAt-2;
      if (cause === 'root') { hardControl(w,e,h,'root',10); advance(w,1); }
      else order({move:{mode:'step_dir',dir:{x:1,y:0}}});
      expect(h.recallAt).toBe(0);
      expect(w.inFountain(h)).toBe(false);
    }
  });

  it('retains the legacy recall interrupts on zero damage and Heal', () => {
    const {w,h,e,order} = match({legacy:true,spells:['heal','flash']});
    order({move:{mode:'recall'}});
    expect(h.recallAt).toBeGreaterThan(w.tick);
    w.damage(e,h,0,'physical','spell');
    expect(h.recallAt).toBe(0);
    order({move:{mode:'recall'}});
    expect(h.recallAt).toBeGreaterThan(w.tick);
    expect(w.skills.cast(h,{slot:'SUMMONER_1'})).toBe(true);
    expect(h.recallAt).toBe(0);
  });

  it.each([[true, 80], [false, 160]] as const)('recall with live Baron=%s returns to the fountain in %i ticks', (baron, ticks) => {
    const { w, h, order } = match();
    h.baronBuff = baron ? 1000 : 1;
    order({ move: { mode: 'recall' } });
    expect(h.recallAt).toBe(1 + ticks); advance(w, ticks - 1); expect(w.inFountain(h)).toBe(false);
    advance(w, 1); expect(w.inFountain(h)).toBe(true); expect(h.recallAt).toBe(0);
  });
});

describe('consumables and elixirs', () => {
  it.each([[false, 120], [true, 72]] as const)('health potion consumes its slot and heals exactly over 300 ticks (wounds=%s)', (wounds, expected) => {
    const { w, h, obs } = match();
    expect(buy(h, 'health_potion', 0)).toBe(true); expect(h.gold).toBe(450);
    h.hp = 500; if (wounds) h.grievous = 400;
    expect(w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: 'health_potion' })).toBe(true);
    expect(obs().self).toMatchObject({ potionTicksRemaining: 300, inventory: [null, null, null, null, null, null] });
    advance(w, 299); expect(h.hp - 500).toBe(expected - 1);
    advance(w, 1); expect([h.hp - 500, obs().self.potionTicksRemaining, h.potionHealRemainder]).toEqual([expected, 0, 0]);
  });
  it('refillable_potion keeps its slot, expends both charges, refills only at the fountain and clears on sale', () => {
    const { w, h, obs, order } = match();
    expect(buy(h, 'refillable_potion', 0)).toBe(true); expect([h.gold, h.refillableCharges]).toEqual([350, 2]);
    h.hp = 500;
    const drink = () => w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: 'refillable_potion' });
    expect(drink()).toBe(true); expect(obs().self).toMatchObject({ refillableCharges: 1, potionTicksRemaining: 240 });
    advance(w, 240); expect(h.hp).toBe(600); expect(drink()).toBe(true);
    advance(w, 240); expect(h.hp).toBe(700); expect(drink()).toBe(false);
    expect(h.inventory[0]?.itemId).toBe('refillable_potion');
    w.place(h, RIFT_MAP_SPEC.bases.blue.fountain.center); advance(w, 1); expect(obs().self.refillableCharges).toBe(2);
    order({shopOp:{op:'sell',slotIndex:0}}); expect([h.inventory[0], obs().self.refillableCharges]).toEqual([null, 0]);
  });
  it.each(ELIXIR_ITEM_IDS)('%s uses the same level, gold and full-bag rules in both shop contexts', id => {
    const { w, h, obs, order } = match();
    w.place(h, RIFT_MAP_SPEC.bases.blue.fountain.center);
    h.inventory.fill({ itemId: 'long_sword', cooldownTicks: 0 }); h.gold = 5000;
    h.level = 8; w.fog.refresh();
    expect(buyWithReason(h, id, 0)).toEqual({ ok: false, reason: 'level_locked' });
    order({ shopOp: { op: 'buy', itemId: id } }); expect(h.bill.rejectedShopOps?.at(-1)?.reason).toBe('level_locked');
    expect(w.tickContext(h.seatId).shop.canBuy!(id)).toBe(false); expect(w.fog.borrowed(h).shop.canBuy!(id)).toBe(false);
    h.level = 9; h.gold = 499; w.fog.refresh();
    expect(buyWithReason(h, id, w.tick)).toEqual({ ok: false, reason: 'insufficient_gold' });
    expect(w.tickContext(h.seatId).shop.canBuy!(id, 500)).toBe(true); expect(w.fog.borrowed(h).shop.canBuy!(id, 500)).toBe(true);
    h.gold = 500; order({shopOp:{op:'buy',itemId:id}});
    expect(obs().self).toMatchObject({ level: 9, gold: 0, elixir: id, elixirTicksRemaining: 3600 });
    expect(h.inventory.map(i => i?.itemId)).toEqual(Array(6).fill('long_sword'));
  });
  it('Iron adds 300 HP, 25% tenacity and a short movement trail, and clamps HP on expiration', () => {
    const { w, h, ally, other, obs, order } = match();
    h.level = 9; refresh(h, 0); const baseMaxHp = h.maxHp;
    w.place(ally, { x: 8400, y: 8000 }); w.place(other, { x: 8350, y: 8000 });
    expect(buy(h, 'elixir_of_iron', 0)).toBe(true);
    expect([h.maxHp, h.hp, controlDuration(h, 100)]).toEqual([baseMaxHp + 300, baseMaxHp + 300, 75]);
    order({ move: { mode: 'step_dir', dir: { x: 1, y: 0 } } }); expect(ally.stats.moveSpeed).toBe(363); expect(other.stats.moveSpeed).toBe(330);
    order({ move: { mode: 'stop' } }); advance(w, 9); expect(ally.stats.moveSpeed).toBe(330);
    w.tick = 3599; advance(w, 1);
    expect(obs().self).toMatchObject({ hp: baseMaxHp, maxHp: baseMaxHp, elixir: null, elixirTicksRemaining: 0 });
    expect(controlDuration(h, 100)).toBe(100);
  });
  it('Sorcery adds AP and mana regeneration and shares one 100-tick true-damage cooldown across champions and towers', () => {
    const { w, h, e, hit } = match({ rune: 'unsealed_spellbook' });
    h.level = 9; h.mana = 0; expect(buy(h, 'elixir_of_sorcery', 0)).toBe(true);
    expect(h.stats.abilityPower).toBe(50); advance(w, 20); expect(h.mana).toBe(15);
    expect(hit('spell')).toBe(35); expect(hit('spell')).toBe(10);
    const tower = w.turrets.find(s => s.id === 'red-mid-outer')!;
    w.tick = 119; expect(hpLossStructure()).toBe(10);
    w.tick = 120; expect(hpLossStructure()).toBe(35); expect(hit()).toBe(10);
    function hpLossStructure() { const hp = tower.hp; w.damage(h, tower, 10, 'true', 'attack'); return hp - tower.hp; }
    h.gold = 500; buy(h, 'elixir_of_wrath', w.tick);
    expect([h.stats.abilityPower, h.stats.attackDamage]).toEqual([0, 90]);
    h.hp = 1000; e.stats.armor = 100;
    expect(w.damage(h, e, 200, 'physical', 'spell')).toBe(100); expect(h.hp).toBe(1012);
    w.damage(h, e, 100, 'magic', 'spell'); w.damage(h, tower, 100, 'physical', 'attack'); expect(h.hp).toBe(1012);
  });
});

describe('objectives, bounties and jungle companions', () => {
  it('splits three independently targetable grubs 2:1, heals survivors, and pays each last hit exactly once', () => {
    const { w, h, ally, e, obs } = match({ rune: 'unsealed_spellbook' });
    const grubs = w.monsters.filter(m => m.kind === 'voidgrubs');
    expect(grubs.map(m => m.id)).toEqual(['voidgrub-1', 'voidgrub-2', 'voidgrub-3']);
    const [one, two, three] = grubs as [typeof grubs[number], typeof grubs[number], typeof grubs[number]];
    objectiveAt(w, 9599);
    for (const m of grubs) {
      expect(m.hp).toBe(0); expect(w.nav.isWalkable(m.home)).toBe(true);
      expect(w.nav.clear(RIFT_MAP_SPEC.pits.baron.center, m.home)).toBe(true);
    }
    objectiveAt(w, 9600);
    for (const m of grubs) expect(m).toMatchObject({ hp: 2269, maxHp: 2269, level: 7, armor: 73, magicResist: 51, attackDamage: 30 });
    w.place(h, one.home); w.place(e, two.home); w.fog.refresh();
    w.damage(h, two, 1600, 'true'); w.damage(e, three, 400, 'true');
    expect([two.target?.id, three.target?.id, one.target]).toEqual([h.id, e.id, null]);
    w.damage(h, one, one.hp, 'true');
    expect([two.hp, three.hp]).toEqual([669 + Math.round(400 + 2269 * .12), 1869 + Math.round(100 + 2269 * .12)]);
    expect([h.gold, ally.gold, h.experience, h.cs, h.jungleCs, one.respawnAt]).toEqual([530, 510, 80, 2, 2, Infinity]);
    expect(obs().self.voidgrubStacks).toBe(1);
    w.damage(h, two, two.hp - 500, 'true');
    e.summoners[1] = { spell: 'smite', cooldownTicks: 0 };
    expect(w.skills.cast(e, { slot: 'SUMMONER_2', targetUnitId: two.id })).toBe(true);
    expect(three.hp).toBe(three.maxHp);
    w.damage(h, three, three.hp, 'true');
    expect(obs().sense.voidgrubs).toEqual({ blue: 2, red: 1 });
    expect([h.cs, e.cs, h.gold, ally.gold, e.gold]).toEqual([4, 2, 560, 520, 530]);
    expect(w.events.filter(v => v.kind === 'epic_objective').map(v => [v.monsterId, v.creditedSide, v.slayer, v.stolen]))
      .toEqual([[one.id, 'blue', h.id, false], [two.id, 'red', e.id, true], [three.id, 'blue', h.id, false]]);
    objectiveAt(w, 14000); expect(grubs.map(m => m.hp)).toEqual([0, 0, 0]);
  });
  it('pays one strategic bounty for the full camp and applies 24 true damage per attacker and turret every 40 ticks', () => {
    const { w, h, ally } = match({ rune: 'unsealed_spellbook' });
    objectiveAt(w, 12000); w.heroes.R5.earned += 6000;
    const start = w.teams.blue.reduce((sum, a) => sum + a.gold, 0);
    for (const [i, m] of w.pitMonsters.filter(g => g.kind === 'voidgrubs').entries()) {
      w.damage(h, m, m.hp, 'true');
      expect(w.teams.blue.reduce((sum, a) => sum + a.gold, 0) - start).toBe(70 * (i + 1) + (i === 2 ? 300 : 0));
    }
    expect([h.cs, w.voidgrubs.blue]).toEqual([6, 3]);
    const [one, two] = ['red-mid-outer', 'red-bot-outer'].map(id => w.turrets.find(t => t.id === id)!);
    const siege = (u: Hero, tower = one!, tag: 'attack' | 'spell' = 'attack') => {
      const before = tower.hp; w.damage(u, tower, 10, 'true', tag); return before - tower.hp;
    };
    expect(siege(h, one, 'spell')).toBe(10); expect(siege(h)).toBe(34); expect(siege(h)).toBe(10);
    expect(siege(ally)).toBe(34); expect(siege(h, two!)).toBe(34);
    w.tick += 39; expect(siege(h)).toBe(10); w.tick++; expect(siege(h)).toBe(34);
  });
  it('keeps individual grub attack clocks, fires at 500 range and recovers gradually outside the 700 leash', () => {
    const { w, h, e } = match();
    const hMax = h.maxHp, eMax = e.maxHp;
    objectiveAt(w, 9600);
    const one = camp(w, 'voidgrub-1'), two = camp(w, 'voidgrub-2');
    const at = (dx: number) => ({ x: one.home.x + dx, y: one.home.y });
    w.place(h, at(-500)); w.damage(h, one, 1000, 'true'); objectiveAt(w, 9600);
    expect([h.hp, one.nextAttack, two.nextAttack]).toEqual([hMax - 30, 9640, 0]);
    w.place(e, { x: two.home.x + 500, y: two.home.y });
    w.tick = 9610; w.damage(e, two, 1, 'true'); objectiveAt(w, 9610);
    expect([e.hp, one.target?.id, two.target?.id, two.nextAttack]).toEqual([eMax - 30, h.id, e.id, 9650]);
    objectiveAt(w, 9639); expect(h.hp).toBe(hMax - 30);
    objectiveAt(w, 9640); expect([h.hp, e.hp]).toEqual([hMax - 60, eMax - 30]);
    w.place(h, at(-700)); objectiveAt(w, 9680);
    expect([one.target?.id, h.hp]).toEqual([h.id, hMax - 60]);
    w.place(h, at(-701)); objectiveAt(w, 9681);
    objectiveAt(w, 9740); expect([one.hp, one.damageBy.blue]).toEqual([1269, 1000]);
    objectiveAt(w, 9741); expect([one.hp, one.damageBy.blue, w.activeMonsters.has(one)]).toEqual([1451, 1000, true]);
  });
  it('keeps Elder’s Dragon Breath bite and nearby burn independent of Baron’s gaze and corrosion', () => {
    const { w, h, e } = match(), elder = camp(w, 'elder-dragon');
    const hMax = h.maxHp, eMax = e.maxHp;
    elder.respawnAt = w.nextMonsterSpawn = 25000; objectiveAt(w, 25000);
    w.place(h, elder.home); w.place(e, { x: elder.home.x + 400, y: elder.home.y });
    w.damage(h, elder, 1, 'true'); objectiveAt(w, 25000);
    expect([h.hp, e.hp]).toEqual([hMax - elder.attackDamage - Math.floor(hMax * 0.05) - 89, eMax - 89]);
    expect(elder.gazeTarget).toBe(null);
    for (const u of [h, e]) expect([u.corrosionHalfPoints, u.armorStacks, u.grievous]).toEqual([0, 0, 0]);
  });
  it('keeps only fighting grubs until 14:55, hands the pit to Herald at 15:00 and to Baron at 20:00', () => {
    const { w, h } = match();
    objectiveAt(w, 9600);
    const m = camp(w, 'voidgrub-1'), herald = camp(w, 'herald');
    for (const hero of w.heroList) hero.level = 12;
    w.place(h, m.home); w.damage(h, m, 300, 'true');
    objectiveAt(w, 17680);
    expect(m.level).toBe(12); expect(m.maxHp - m.hp).toBe(300);
    objectiveAt(w, 17700); expect(m.hp).toBeGreaterThan(0);
    for (const id of ['voidgrub-2', 'voidgrub-3']) expect(camp(w, id)).toMatchObject({ hp: 0, respawnAt: Infinity });
    w.tick = 17899; expect(w.damage(h, m, 1, 'true')).toBe(1);
    w.tick = 17900; expect(w.damage(h, m, m.hp, 'true')).toBe(0);
    objectiveAt(w, 17900); expect([m.hp, m.respawnAt, w.activeMonsters.has(m)]).toEqual([0, Infinity, false]);
    for (const hero of w.heroList) hero.level = 9;
    objectiveAt(w, 17999); expect(herald.hp).toBe(0); objectiveAt(w, 18000);
    expect(herald).toMatchObject({ level: 9, hp: 11718, armor: 88, magicResist: 59 });
    w.place(h, herald.home); w.damage(h, herald, 1, 'true');
    objectiveAt(w, 23900); expect(herald.hp).toBeGreaterThan(0);
    objectiveAt(w, 24000); expect(herald.hp).toBe(0); expect(camp(w, 'baron').hp).toBe(17792);
    expect(w.events.some(v => v.kind === 'epic_objective')).toBe(false);
  });
  it('pays the pre-death streak table, divides odd assist pools and resets the victim’s streak on a kill', () => {
    const { w, h, ally, other, e } = match(); const second = w.heroes.B3;
    for (const [i, reward] of [300,274,220,176,140,100,100].entries()) {
      e.hp = e.maxHp; w.damage(ally, e, 1, 'true'); w.damage(second, e, 1, 'true');
      const g = h.gold, a = ally.gold, b = second.gold; w.damage(h, e, e.hp, 'true');
      const pool = Math.floor(reward / 2);
      expect([e.deathStreak, h.gold - g, ally.gold - a, second.gold - b]).toEqual([i + 1, reward + (i === 0 ? 100 : 0), Math.ceil(pool / 2), Math.floor(pool / 2)]);
    }
    e.hp = e.maxHp; w.damage(e, ally, ally.hp, 'true'); expect(e.deathStreak).toBe(0);
    const g = h.gold; w.damage(h, e, e.hp, 'true'); expect(h.gold - g).toBe(300);
    expect(other.deathStreak).toBe(0);
  });
  it.each(['blue', 'red'] as const)('uses strict closing and inclusive opening boundaries for %s objective bounties', side => {
    const { w, obs } = match(); const ahead = w.teams[side === 'blue' ? 'red' : 'blue'][0]!;
    const key = side === 'blue' ? 'blueActive' : 'redActive';
    w.tick = 11999; ahead.earned += 3500; w.updateObjectiveBounties(); expect(obs().sense.objectiveBounties![key]).toBe(false);
    w.tick++; w.updateObjectiveBounties(); expect(obs().sense.objectiveBounties![key]).toBe(true);
    ahead.earned -= 2000; w.updateObjectiveBounties(); expect(obs().sense.objectiveBounties![key]).toBe(true);
    ahead.earned--; w.updateObjectiveBounties(); expect(obs().sense.objectiveBounties![key]).toBe(false);
    ahead.earned += 2000; w.updateObjectiveBounties(); expect(obs().sense.objectiveBounties![key]).toBe(false);
    expect(obs().sense.objectiveBounties).toMatchObject({ turretBonus: 250, epicBonus: 300 });
  });
  it.each(['turret', 'elemental-dragon', 'elder-dragon', 'herald', 'baron'] as const)('divides the %s bounty equally among all five seats', id => {
    function payout(active: boolean) {
      const { w, h } = match(); w.tick = 13000;
      if (active) w.heroes.R5.earned += 6000;
      const target = id === 'turret' ? w.turrets.find(t => t.id === 'red-mid-outer')! : camp(w, id);
      target.hp = target.maxHp; w.space.update(target);
      const before = w.teams.blue.map(a => a.gold);
      w.damage(h, target, target.hp, 'true');
      return w.teams.blue.map((a, i) => a.gold - before[i]!);
    }
    const without = payout(false); expect(payout(true).map((n, i) => n - without[i]!)).toEqual(Array(5).fill(id === 'turret' ? 50 : 60));
  });
  it('transfers live red/blue buffs, preserves longer ownership, and gives the killer at least 600 ticks', () => {
    const { w, h, e, other } = match(); w.tick = 1000;
    h.redBuff = 3100; e.redBuff = 2000; e.blueBuff = 1001;
    w.damage(h, e, e.hp, 'true'); expect([h.redBuff, h.blueBuff, e.redBuff, e.blueBuff]).toEqual([3100,1600,0,0]);
    other.blueBuff = 3300; other.redBuff = 1000; w.damage(h, other, other.hp, 'true');
    expect([h.redBuff, h.blueBuff]).toEqual([3100,3300]);
  });
  it('defaults Smite to Scorchclaw and deals exactly four percent over four seconds, with a camp reset', () => {
    const { w, h, e, hit, obs, init } = match({ spells: ['flash', 'smite'] });
    expect(obs().self.junglePet).toBe('scorchclaw'); expect(MatchInitContextSchema.parse(init).roster!.B1.junglePet).toBe('scorchclaw');
    e.items = { health: 20 }; refresh(e, 0); hit(); hit('spell');
    const start = e.hp; expect([e.slowBps, e.slow, h.scorchclawReadyAt]).toEqual([3000,40,400]);
    advance(w, 19); expect(e.hp).toBe(start);
    const total = Math.round(e.maxHp * 0.04);
    for (let pulse = 1; pulse <= 4; pulse++) { advance(w, pulse === 1 ? 1 : 20); expect(start - e.hp).toBe(Math.floor(total * pulse / 4)); }
    const m = w.monsters[0]!; m.hp = m.maxHp; w.damage(h, m, m.hp, 'true');
    expect(h.scorchclawReadyAt).toBe(w.tick);
    hit('spell'); expect(h.scorchclawReadyAt).toBe(w.tick + 400);
  });
  it('Gustwalker accelerates on real brush entry and camp kills and expires inside the same brush', () => {
    const { w, h, obs } = match({ pet: 'gustwalker' });
    const poly = RIFT_MAP_SPEC.brushes[0]!.polygon;
    const inside = { x: Math.round(poly.reduce((n,p) => n+p.x,0)/poly.length), y: Math.round(poly.reduce((n,p) => n+p.y,0)/poly.length) };
    expect(w.nav.isBrush(inside)).toBe(true); w.place(h, inside);
    expect([h.stats.moveSpeed, h.gustwalkerUntil, obs().self.junglePet]).toEqual([413, 40, 'gustwalker']);
    advance(w, 39); expect(h.stats.moveSpeed).toBe(413); advance(w, 1); expect(h.stats.moveSpeed).toBe(330);
    const m = w.monsters[0]!; m.hp = m.maxHp; w.damage(h, m, m.hp, 'true'); expect(h.gustwalkerUntil).toBe(80);
    w.place(h, { x: 8000, y: 8000 }); advance(w, 1); w.place(h, inside); expect(h.gustwalkerUntil).toBe(81);
  });
  it('Mosstomper refreshes after 200 ticks or a camp, tracks its own shield and loses tenacity when broken', () => {
    const { w, h, e } = match({ pet: 'mosstomper' }); w.damage(e, h, 10, 'true');
    advance(w, 199); expect(h.mossShield).toBe(0); advance(w, 1);
    expect([h.shield, h.mossShield, controlDuration(h, 100)]).toEqual([132,132,85]);
    shield(w, h, h, 10, 10, 'test'); w.damage(e, h, 20, 'true'); expect(h.mossShield).toBe(122);
    w.damage(e, h, 122, 'true'); expect([h.shield, h.mossShield, controlDuration(h, 100)]).toEqual([0,0,100]);
    const m = w.monsters[0]!; m.hp = m.maxHp; w.damage(h, m, m.hp, 'true');
    expect(h.mossShield).toBe(120 + 12 * h.level);
  });
});

describe('skill allocation and crowd control', () => {
  it('keeps the automatic order and allows one initial respec until tick 20, before the first successful skill cast', () => {
    const auto = match();
    experience(auto.h, LOL_XP_CUMULATIVE_BY_LEVEL[2]!, 0);
    expect([auto.h.level, auto.h.skillPoints, auto.h.skills.W.rank, auto.h.skills.E.rank]).toEqual([3,0,1,1]);
    const early = match(); early.w.tick = 19;
    early.order({ levelUpSkill: 'W' }); expect([early.h.manualLeveling, early.h.skills.Q.rank, early.h.skills.W.rank]).toEqual([true,0,1]);
    early.order({ levelUpSkill: 'E' }); expect(early.h.skills.E.rank).toBe(0);
    for (const before of ['late', 'cast', 'failed cast'] as const) {
      const { w, h, order } = match();
      if (before === 'late') w.tick = 20;
      else expect(w.skills.cast(h, { slot: before === 'cast' ? 'Q' : 'E' })).toBe(before === 'cast');
      order({ levelUpSkill: 'E' }); expect(h.manualLeveling).toBe(true);
      expect([h.skills.Q.rank, h.skills.E.rank]).toEqual(before === 'failed cast' ? [0,1] : [1,0]);
    }
  });
  it('banks every manual point and enforces Q/W/E and ultimate rank caps at each level', () => {
    const { w, h, obs, order } = match();
    const learn = (slot: SkillSlot) => order({levelUpSkill:slot});
    const level = (n: number) => experience(h, LOL_XP_CUMULATIVE_BY_LEVEL[n-1]! - h.experience, w.tick);
    learn('Q'); level(2); learn('Q'); learn('R'); expect([h.skills.Q.rank, obs().self.skillPoints]).toEqual([1,1]);
    learn('W'); level(3); learn('Q'); expect([h.skills.Q.rank, h.skillPoints]).toEqual([2,0]);
    level(5); learn('R'); expect(h.skillPoints).toBe(2);
    level(6); learn('R'); learn('R'); expect([h.skills.R.rank,h.skillPoints]).toEqual([1,2]);
    level(10); learn('R'); expect(h.skills.R.rank).toBe(1);
    level(11); learn('R'); learn('R'); expect(h.skills.R.rank).toBe(2);
    learn('Q'); learn('Q'); learn('Q'); const bank = h.skillPoints;
    learn('Q'); expect([h.skills.Q.rank,h.skillPoints]).toEqual([5,bank]);
    level(15); learn('R'); expect(h.skills.R.rank).toBe(2); level(16); learn('R'); learn('R'); expect(h.skills.R.rank).toBe(3);
    level(18); for (const slot of ['W','E'] as const) for (let n = 0; n < 6; n++) learn(slot);
    expect([h.skills.Q.rank,h.skills.W.rank,h.skills.E.rank,h.skills.R.rank,obs().self.skillPoints]).toEqual([5,5,5,3,0]);
  });
  it('taunt cancels prior orders, walks to and attacks the source even on idle frames, and releases on source death', () => {
    const { w, h, e, other, order, obs } = match();
    w.place(e, { x: 8580, y: 8000 }); w.place(other, { x: 7890, y: 8000 }); w.fog.refresh();
    h.passives.add('tenacity'); hardControl(w, e, h, 'taunt', 100);
    expect(obs().self).toMatchObject({tauntedTicks:70,cleanseable:true});
    h.gold = 9000; buy(h,'zhonya_hourglass',0); // Equip recalculates item passives after the debuff has landed.
    expect(w.skills.cast(h,{slot:'SUMMONER_1'})).toBe(false); expect(w.skills.cast(h,{slot:'ITEM_ACTIVE'})).toBe(false);
    const x = h.position.x; order({move:{mode:'step_dir',dir:{x:-1,y:0}},cast:{slot:'AA',targetUnitId:other.id},instantCast:{slot:'Q'}});
    expect(h.position.x).toBeGreaterThan(x); expect(h.skills.Q.cooldownTicks).toBe(0);
    advance(w, 38); expect(e.hp).toBeLessThan(e.maxHp); expect(other.hp).toBe(other.maxHp);
    w.damage(h, e, e.hp, 'true'); expect([h.tauntSource,obs().self.tauntedTicks]).toEqual([null,0]);
  });
  it('blind misses without healing, consuming marks, or rolling crit, yet still permits spells and Cleanse', () => {
    const { w, h, e, obs } = match({rune:'press_the_attack'});
    h.passives.add('tenacity'); h.items = {lifeStealBps:10000,critChanceBps:5000}; h.hp = 1000;
    hardControl(w,e,h,'blind',100);
    expect(obs().self).toMatchObject({blindedTicks:70,cleanseable:true});
    expect(w.skills.cast(h,{slot:'AA',targetUnitId:e.id})).toBe(true); advance(w, 15);
    expect([h.hp,e.hp,h.critMisses,h.critRun,h.critBalance,h.rune!.stacks]).toEqual([1000,e.maxHp,0,0,0,0]);
    expect(w.skills.cast(h,{slot:'SUMMONER_2'})).toBe(true); expect(obs().self.blindedTicks).toBe(0);
    basicAttack(w,h,e); expect(h.hp).toBeGreaterThan(1000); expect(h.rune!.stacks).toBe(1);
  });
  it('suppression ignores tenacity, blocks movement, summoners and items, and only Quicksilver removes it', () => {
    const { w, h, e, order, obs } = match();
    h.gold = 8000; buy(h,'zhonya_hourglass',0); buy(h,'quicksilver_sash',0); h.passives.add('tenacity');
    hardControl(w,e,h,'suppress',100); expect(obs().self).toMatchObject({suppressedTicks:100,cleanseable:false});
    for (const slot of ['SUMMONER_1','SUMMONER_2','AA','WARD','Q','ITEM_ACTIVE'] as const)
      expect(w.skills.cast(h,{slot,targetUnitId:slot==='ITEM_ACTIVE'?'zhonya_hourglass':e.id})).toBe(false);
    const pos = {...h.position}; order({move:{mode:'step_dir',dir:{x:1,y:0}}}); expect(h.position).toEqual(pos);
    expect(w.skills.cast(h,{slot:'ITEM_ACTIVE',targetUnitId:'quicksilver_sash'})).toBe(true);
    expect(obs().self.suppressedTicks).toBe(0); expect(w.skills.cast(h,{slot:'Q'})).toBe(true);
    expect(buy(h,'mercurial_scimitar',0)).toBe(true);
  });
  it('polymorph applies tenacity, 60% slow, blocks autos, skills and items, and Cleanse restores movement', () => {
    const { w, h, e, obs } = match();
    h.gold = 5000; buy(h,'zhonya_hourglass',0); h.passives.add('tenacity'); hardControl(w,e,h,'polymorph',100);
    expect(obs().self).toMatchObject({polymorphedTicks:70,cleanseable:true,stats:{moveSpeed:132}});
    for (const slot of ['AA','Q','SUMMONER_1','ITEM_ACTIVE'] as const)
      expect(w.skills.cast(h,{slot,targetUnitId:slot==='ITEM_ACTIVE'?'zhonya_hourglass':e.id})).toBe(false);
    expect(hpLoss(e,()=>basicAttack(w,h,e))).toBe(0); expect(w.skills.cast(h,{slot:'SUMMONER_2'})).toBe(true);
    expect(obs().self).toMatchObject({polymorphedTicks:0,cleanseable:false,stats:{moveSpeed:330}});
    hardControl(w,e,h,'taunt',70); hardControl(w,e,h,'blind',70); hardControl(w,e,h,'polymorph',70); hardControl(w,e,h,'suppress',70);
    w.damage(e,h,h.hp,'true'); expect(obs().self).toMatchObject({tauntedTicks:0,blindedTicks:0,polymorphedTicks:0,suppressedTicks:0});
    w.tick=h.respawnAt-1; advance(w,1); expect(obs().self.cleanseable).toBe(false);
  });

  const geom = {range:700,radius:240,width:80,angleDeg:90,projectileSpeed:100,castDelayTicks:1,blockedByMinions:false,canPierceTerrain:true};
  const dmg = {type:'true' as const,base:10,perRank:0,attackDamageBps:0,abilityPowerBps:0};
  const cases: [SkillPrimitiveSpecV2, 'taunted' | 'blinded' | 'suppressed' | 'polymorphed', number][] = [
    [{...geom,id:'P04',kind:'DELAYED_CIRCLE_BLAST',knockupTicks:0,detonationTicks:5,damage:dmg,control:{kind:'polymorph',durationTicks:40}},'polymorphed',6],
    [{...geom,id:'P06',kind:'CONE_SWEEP_CC',damage:dmg,control:{kind:'taunt',durationTicks:40}},'taunted',1],
    [{...geom,id:'P07',kind:'DASH_STRIKE',dashDistance:150,dashTicks:1,hitMode:'path',damage:{...dmg,base:0},control:{kind:'taunt',durationTicks:40}},'taunted',2],
    [{...geom,id:'P07',kind:'DASH_STRIKE',dashDistance:150,dashTicks:1,hitMode:'next_attack',damage:dmg,control:{kind:'blind',durationTicks:40}},'blinded',2],
    [{...geom,id:'P12',kind:'TETHER_LOCK',breakRadius:700,tetherTicks:6,rootTicks:40,controlKind:'suppress'},'suppressed',7],
    [{...geom,id:'P21',kind:'PULL_TO_CENTER',center:'point',pullTicks:2,knockupTicks:0,damage:dmg,control:{kind:'suppress',durationTicks:40}},'suppressed',1],
    [{...geom,id:'P22',kind:'STACK_MARK_PROC',markId:'test_blind',maxStacks:1,durationTicks:40,trigger:'max_stacks',effect:{kind:'blind',durationTicks:40}},'blinded',1],
    [{...geom,id:'P29',kind:'AA_RESET_EMPOWER',attacks:1,durationTicks:50,onHitDamage:dmg,control:{kind:'polymorph',durationTicks:40}},'polymorphed',1],
  ];
  it.each(cases)('delivers $0.id through the skill cast to %s', (q, field, ticks) => {
    const { w, h, e } = match({q}); e.passives.add('tenacity');
    expect(w.skills.cast(h,{slot:'Q',targetUnitId:e.id})).toBe(true);
    if (q.id === 'P12') { advance(w,ticks-1); expect(e.suppressed).toBe(0); advance(w,1); }
    else advance(w,ticks);
    if (q.id === 'P29' || q.id === 'P07' && q.hitMode === 'next_attack') basicAttack(w,h,e);
    expect(e[field]-w.tick).toBe(field === 'suppressed' ? 40 : 28);
    if (field === 'taunted') expect(e.tauntSource).toBe(h);
    if (q.id === 'P12') expect(e.rooted).toBe(0);
  });
});

it('publishes valid, detached snapshots for every seat, and gates new effects and fields out of legacy matches', () => {
  const modern = match({rune:'guardian',pet:'gustwalker'}), {w,h,obs} = modern;
  const roster = MatchInitContextSchema.parse(modern.init).roster!;
  expect(roster.B1).toMatchObject({keystone:'guardian',junglePet:'gustwalker'});
  const snapshot = obs(); expect(snapshot.self).toMatchObject({skillPoints:0,keystone:'guardian',elixir:null,refillableCharges:0,voidgrubStacks:0});
  w.voidgrubs.blue=3; expect(snapshot.sense.voidgrubs!.blue).toBe(0); w.fog.refresh();
  for (const id of SEAT_IDS) expect(PlayerObservationSchema.parse(w.observation(id)).allies).toHaveLength(4);
  expect(h.spec.slug).toBe(roster.B1.championId);
  const old = match({legacy:true,rune:'first_strike',pet:'mosstomper',spells:['ghost','smite']});
  expect(old.w.lolRules).toBe(false); expect(old.obs().self.keystone).toBeUndefined(); expect(old.obs().sense.voidgrubs).toBeUndefined();
  expect(old.w.monsters.some(m=>m.kind==='voidgrubs')).toBe(false);
  old.order({levelUpSkill:'E',spellbookSwap:{slot:'SUMMONER_1',spell:'heal'}}); expect(old.h.manualLeveling).toBe(false);
  expect(old.w.skills.cast(old.h,{slot:'SUMMONER_1'})).toBe(false); expect(buy(old.h,'health_potion',0)).toBe(false);
  hardControl(old.w,old.e,old.h,'suppress',100); expect(old.h.suppressed).toBe(0);
  const ward=old.w.deploy(old.e,'stealth',old.e.position,90,500);
  expect(old.w.damage(old.h,ward,90,'true','spell')).toBe(90); expect(ward.hp).toBe(0);
});
