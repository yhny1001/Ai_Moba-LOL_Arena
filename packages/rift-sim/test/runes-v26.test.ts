import { describe, expect, it } from 'vitest';
import {
  KEYSTONE_IDS, MatchInitContextSchema, PlayerObservationSchema,
} from '@arena/protocol';
import type { KeystoneId, MatchInitContext, MinorRuneId, RunePage, RuneTree, SkillPrimitiveSpecV2, SummonerSpell } from '@arena/protocol';
import { LOL_CATALOG } from '../../hero-catalog/src/index.js';
import { spawnMinion, updateBattlefield } from '../src/battlefield.js';
import { basicAttack, controlDuration, heal, shield, slow } from '../src/combat.js';
import { bySeat, experience, refresh } from '../src/entities.js';
import { hardControl } from '../src/s16-mechanics.js';
import { buy, buyWithReason, sell } from '../src/shop.js';
import { RiftWorld } from '../src/world.js';
import { advance, idle, lolArena, primitives, request, synthetic } from './fixtures.js';

const BASE_PRIMARY: Record<RuneTree, readonly [MinorRuneId, MinorRuneId, MinorRuneId]> = {
  precision: ['triumph', 'legend_haste', 'coup_de_grace'],
  domination: ['sudden_impact', 'grisly_mementos', 'ultimate_hunter'],
  sorcery: ['nimbus_cloak', 'transcendence', 'gathering_storm'],
  resolve: ['demolish', 'conditioning', 'unflinching'],
  inspiration: ['hextech_flashtraption', 'time_warp_tonic', 'approach_velocity'],
};

const KEYSTONE_TREE: Record<KeystoneId, RuneTree> = {
  press_the_attack: 'precision', lethal_tempo: 'precision', fleet_footwork: 'precision', conqueror: 'precision',
  electrocute: 'domination', dark_harvest: 'domination', hail_of_blades: 'domination',
  summon_aery: 'sorcery', arcane_comet: 'sorcery', stormraiders_surge: 'sorcery', deathfire_touch: 'sorcery',
  grasp_of_the_undying: 'resolve', aftershock: 'resolve', guardian: 'resolve',
  glacial_augment: 'inspiration', first_strike: 'inspiration', unsealed_spellbook: 'inspiration',
};

function makePage(
  keystone: KeystoneId,
  patch: { primary?: readonly [MinorRuneId, MinorRuneId, MinorRuneId]; secondaryTree?: RuneTree; secondary?: readonly [MinorRuneId, MinorRuneId]; shards?: readonly [RunePage['shards'][0], RunePage['shards'][1], RunePage['shards'][2]] } = {},
): RunePage {
  const primaryTree = KEYSTONE_TREE[keystone];
  const secondaryTree = patch.secondaryTree ?? (primaryTree === 'domination' ? 'resolve' : 'domination');
  const sec = BASE_PRIMARY[secondaryTree];
  return {
    primaryTree,
    keystone,
    primary: [...(patch.primary ?? BASE_PRIMARY[primaryTree])],
    secondaryTree,
    secondary: [...(patch.secondary ?? [sec[1], sec[2]])],
    shards: [...(patch.shards ?? ['ability_haste', 'health_scaling', 'health_scaling'])],
  };
}

interface CustomSetup {
  runes?: RunePage;
  enemyRunes?: RunePage;
  allyRunes?: RunePage;
  ranged?: boolean;
  spells?: readonly [SummonerSpell, SummonerSpell];
  resourceType?: 'mana' | 'energy' | 'none';
  q?: SkillPrimitiveSpecV2;
  r?: SkillPrimitiveSpecV2;
}

function setupWorld(opts: CustomSetup = {}) {
  const req = request();
  const b1Page = opts.runes ?? makePage('conqueror');
  const enemyPage = opts.enemyRunes ?? makePage('unsealed_spellbook');
  const allyPage = opts.allyRunes ?? makePage('unsealed_spellbook');
  const assignments = bySeat(id => ({
    championId: req.draft.assignments[id].championId,
    summonerSpells: id === 'B1' && opts.spells ? opts.spells : ['flash', 'cleanse'] as const,
    keystone: id === 'B1' ? b1Page.keystone : id === 'B2' ? allyPage.keystone : enemyPage.keystone,
    runes: id === 'B1' ? b1Page : id === 'B2' ? allyPage : enemyPage,
  }));
  const stunPrimitive: SkillPrimitiveSpecV2 = {
    id: 'P06', kind: 'CONE_SWEEP_CC', range: 600, radius: 80, width: 80, angleDeg: 90,
    projectileSpeed: 200, castDelayTicks: 1, blockedByMinions: false, canPierceTerrain: true,
    damage: { type: 'magic', base: 10, perRank: 0, attackDamageBps: 0, abilityPowerBps: 0 },
    control: { kind: 'stun', durationTicks: 20 },
  };
  const catalog = synthetic.map(s => ({
    ...s,
    useLolNonlinearGrowth: true,
    resourceType: opts.resourceType ?? 'mana',
    baseStats: {
      ...s.baseStats,
      health: 2000, mana: opts.resourceType === 'energy' ? 200 : 1000, moveSpeed: 330,
      attackDamage: 60, abilityPower: 0, armor: 0, magicResist: 0, attacksPerThousandTicks: 40,
      attackRange: opts.ranged ? 550 : 175,
    },
    growthPerLevel: {
      health: 0, mana: 0, moveSpeed: 0, attackDamage: 0, abilityPower: 0,
      armor: 0, magicResist: 0, attacksPerThousandTicks: 0, attackRange: 0,
    },
    hpRegenPer5Centi: 0, hpRegenGrowthPer5Centi: 0, mpRegenPer5Centi: 0, mpRegenGrowthPer5Centi: 0,
    kit: {
      ...s.kit,
      ...(opts.q && { Q: { ...s.kit.Q, primitives: [opts.q] } }),
      W: { ...s.kit.W, primitives: [stunPrimitive] },
      ...(opts.r && { R: { ...s.kit.R, primitives: [opts.r] } }),
    },
  }));
  let init: MatchInitContext | undefined;
  const w = new RiftWorld({
    ...req,
    draft: { ...req.draft, assignments },
    catalog,
    seats: { ...idle, onMatchStart(id, ctx) { if (id === 'B1') init = ctx; return { elapsedMs: 0 }; } },
  });
  const h = w.heroes.B1, e = w.heroes.R1, ally = w.heroes.B2, other = w.heroes.R2;
  // Mid-lane spot safely outside both blue-mid-outer turret range (6550,6680) and river polygon.
  w.place(h, { x: 7400, y: 7400 });
  w.place(e, { x: 7540, y: 7400 });
  w.fog.refresh();
  const obs = () => { w.fog.refresh(); return PlayerObservationSchema.parse(w.observation(h.seatId)); };
  return { w, h, e, ally, other, obs, init: MatchInitContextSchema.parse(init!) };
}

function riverPoint() {
  return { x: 8000, y: 8000 };
}

function enemyJunglePoint(w: RiftWorld, side: 'blue' | 'red') {
  return w.monsters.find(m => m.homeSide === (side === 'blue' ? 'red' : 'blue'))!.home;
}

describe('V26.24 all 17 keystones in rift-sim', () => {
  it('triggers every single keystone including deathfire_touch single, AoE, pet, linger and no-short-overwrite', () => {
    // 1. deathfire_touch: single (80 ticks), area (40 ticks), pet (20 ticks), linger >= 60 ticks (+75%), shorter cannot overwrite longer
    {
      const { w, h, e } = setupWorld({ runes: makePage('deathfire_touch') });
      h.items = { abilityPower: 100 }; refresh(h, 0);
      const singleToken = { slot: 'Q' as const, opening: null, hit: false, unitTarget: e };
      const aoeToken = { slot: 'W' as const, opening: null, hit: false };
      w.skills.hit(h, e, { type: 'magic', base: 10, perRank: 0, attackDamageBps: 0, abilityPowerBps: 0 }, 1, singleToken);
      expect(e.runeBurns).toHaveLength(1);
      expect(e.runeBurns![0]!.until).toBe(80);
      // Applying shorter AoE burn while 80-tick burn is longer does not shorten until
      w.skills.hit(h, e, { type: 'magic', base: 10, perRank: 0, attackDamageBps: 0, abilityPowerBps: 0 }, 1, aoeToken);
      expect(e.runeBurns![0]!.until).toBe(80);
      const before = e.hp;
      advance(w, 11); // first burn tick runs at t=10 (1.5 + 1.25 = 2.75 -> 3 magic dmg)
      expect(before - e.hp).toBe(3);
      advance(w, 50); // t=61 (past linger threshold 60 ticks => +75%: 2.75 * 1.75 = 4.81 -> 5 dmg)
      const beforeAmp = e.hp;
      advance(w, 10);
      expect(beforeAmp - e.hp).toBe(5);
      // Area spell when no active burn -> 40 ticks
      advance(w, 20);
      w.skills.hit(h, e, { type: 'magic', base: 10, perRank: 0, attackDamageBps: 0, abilityPowerBps: 0 }, 1, aoeToken);
      expect(e.runeBurns![0]!.until).toBe(w.tick + 40);
    }

    // Remaining 16 keystones smoke-verified end-to-end against V26.24 mechanics
    const triggered: KeystoneId[] = ['deathfire_touch'];
    const checks: [KeystoneId, () => boolean][] = [
      ['press_the_attack', () => {
        const { w, h, e } = setupWorld({ runes: makePage('press_the_attack') });
        w.damage(h, e, 10, 'true', 'attack'); w.damage(h, e, 10, 'true', 'attack');
        const hp0 = e.hp; w.damage(h, e, 10, 'true', 'attack');
        return hp0 - e.hp === 50 && h.rune!.activeUntil > w.tick;
      }],
      ['lethal_tempo', () => {
        const { w, h, e } = setupWorld({ runes: makePage('lethal_tempo') });
        for (let i = 0; i < 6; i++) w.damage(h, e, 10, 'true', 'attack');
        return h.rune!.stacks === 6 && h.stats.attacksPerThousandTicks > 40;
      }],
      ['fleet_footwork', () => {
        const { w, h, e } = setupWorld({ runes: makePage('fleet_footwork') });
        h.hp = 1000; w.place(h, { x: h.position.x + 2500, y: h.position.y });
        w.damage(h, e, 10, 'true', 'attack');
        return h.hp === 1015 && h.stats.moveSpeed === 396;
      }],
      ['conqueror', () => {
        const { w, h, e } = setupWorld({ runes: makePage('conqueror') });
        const base = h.stats.attackDamage;
        w.damage(h, e, 10, 'true', 'attack');
        return h.rune!.stacks === 2 && h.stats.attackDamage === base + 2;
      }],
      ['electrocute', () => {
        const { w, h, e } = setupWorld({ runes: makePage('electrocute') });
        w.damage(h, e, 10, 'true', 'attack'); w.damage(h, e, 10, 'true', 'spell'); w.damage(h, e, 10, 'true', 'attack');
        const hp = e.hp; advance(w, 5);
        return hp - e.hp === 70;
      }],
      ['dark_harvest', () => {
        const { w, h, e } = setupWorld({ runes: makePage('dark_harvest') });
        e.hp = 900; const hp0 = e.hp; w.damage(h, e, 10, 'true', 'attack');
        advance(w, 35);
        return hp0 - e.hp === 40 && h.rune!.stacks === 1;
      }],
      ['hail_of_blades', () => {
        const { w, h, e } = setupWorld({ runes: makePage('hail_of_blades') });
        const hp0 = e.hp; w.damage(h, e, 10, 'true', 'attack');
        return hp0 - e.hp === 12 && h.stats.attacksPerThousandTicks > 40;
      }],
      ['summon_aery', () => {
        const { w, h, e } = setupWorld({ runes: makePage('summon_aery') });
        w.damage(h, e, 10, 'true', 'attack'); const hp = e.hp; advance(w, 9);
        return hp - e.hp === 10;
      }],
      ['arcane_comet', () => {
        const { w, h, e } = setupWorld({ runes: makePage('arcane_comet') });
        w.damage(h, e, 10, 'true', 'spell'); const hp = e.hp; advance(w, 16);
        return hp - e.hp >= 15;
      }],
      ['stormraiders_surge', () => {
        const { w, h, e } = setupWorld({ runes: makePage('stormraiders_surge') });
        w.damage(h, e, Math.ceil(e.maxHp * 0.25), 'true', 'attack');
        return h.rune!.activeUntil > w.tick && h.stats.moveSpeed > 330;
      }],
      ['grasp_of_the_undying', () => {
        const { w, h, e } = setupWorld({ runes: makePage('grasp_of_the_undying') });
        w.damage(e, h, 10, 'true'); advance(w, 60); w.damage(h, e, 10, 'true', 'attack'); advance(w, 21);
        const beforeMax = h.maxHp, hp0 = e.hp; w.damage(h, e, 10, 'true', 'attack');
        return hp0 - e.hp > 10 && h.maxHp === beforeMax + 5;
      }],
      ['aftershock', () => {
        const { w, h, e } = setupWorld({ runes: makePage('aftershock') });
        hardControl(w, h, e, 'root', 20);
        return h.stats.armor >= 45 && h.rune!.activeUntil > w.tick;
      }],
      ['guardian', () => {
        const { w, h, ally, e } = setupWorld({ runes: makePage('guardian') });
        w.place(ally, { x: h.position.x + 100, y: h.position.y });
        w.damage(e, h, 50, 'true');
        return ally.shield > 0 && h.rune!.readyAt > w.tick;
      }],
      ['glacial_augment', () => {
        const { w, h, e } = setupWorld({ runes: makePage('glacial_augment') });
        hardControl(w, h, e, 'stun', 20);
        return w.glacialZones.length === 1 && w.skills.slowBps(e) >= 2000;
      }],
      ['first_strike', () => {
        const { w, h, e } = setupWorld({ runes: makePage('first_strike') });
        const gold = h.gold, hp0 = e.hp;
        w.damage(h, e, 100, 'true', 'spell');
        return hp0 - e.hp === 107 && h.gold - gold >= 10;
      }],
      ['unsealed_spellbook', () => {
        const { w, h } = setupWorld({ runes: makePage('unsealed_spellbook') });
        w.tick = 7200;
        w.step({ onTick: id => ({ action: id === 'B1' ? { spellbookSwap: { slot: 'SUMMONER_1', spell: 'ghost' } } : {}, elapsedMs: 0 }) });
        return h.summoners[0].spell === 'ghost';
      }],
    ];
    for (const [id, fn] of checks) {
      expect(fn(), id).toBe(true);
      triggered.push(id);
    }
    expect(triggered.sort()).toEqual([...KEYSTONE_IDS].sort());
  });
});

describe('V26.24 all 45 minor runes', () => {
  it('Precision (9): absorb_life, triumph, presence_of_mind, legend_alacrity/haste/bloodline, coup_de_grace, cut_down, last_stand', () => {
    // absorb_life + legend_alacrity + legend_haste + legend_bloodline + coup_de_grace
    const { w, h, e } = setupWorld({
      runes: makePage('conqueror', {
        primary: ['absorb_life', 'legend_alacrity', 'coup_de_grace'],
        secondaryTree: 'sorcery',
        secondary: ['transcendence', 'gathering_storm'],
      }),
    });
    h.hp = 1000;
    const m = spawnMinion(w, 'red', 'mid', 'melee', h.position);
    w.damage(h, m, m.hp, 'true');
    expect(h.hp).toBe(1001); // absorb_life L1 = 1
    expect(h.runeFx!.legendPoints).toBe(4);
    expect(h.stats.attacksPerThousandTicks).toBeGreaterThan(40); // legend_alacrity 3% base
    e.hp = Math.floor(e.maxHp * 0.35);
    expect(w.damage(h, e, 100, 'true', 'spell')).toBe(108); // coup_de_grace +8%

    // triumph + presence_of_mind (damage + energy + takedown) + cut_down + last_stand
    const res = setupWorld({
      runes: makePage('conqueror', {
        primary: ['triumph', 'legend_haste', 'cut_down'],
        secondaryTree: 'resolve',
        secondary: ['conditioning', 'overgrowth'],
      }),
    });
    res.h.hp = 1500;
    expect(res.w.damage(res.h, res.e, 100, 'true', 'spell')).toBe(108); // cut_down (>60% HP)
    res.w.damage(res.h, res.e, res.e.hp, 'true');
    const goldBefore = res.h.gold;
    advance(res.w, 20); // triumph 1s delay
    expect(res.h.gold - goldBefore).toBe(20);
    expect(res.h.hp).toBeGreaterThan(1500);
    // legend_haste 10 stacks -> +15 basic AH on Q, 0 on R
    res.h.runeFx!.legendPoints = 1000;
    expect(res.w.skills.cast(res.h, { slot: 'Q', targetPos: res.e.position })).toBe(true);
    const qCdWithHaste = res.h.skills.Q.cooldownTicks;
    const baseHero = setupWorld({ runes: makePage('conqueror') });
    expect(baseHero.w.skills.cast(baseHero.h, { slot: 'Q', targetPos: baseHero.e.position })).toBe(true);
    expect(qCdWithHaste).toBeLessThan(baseHero.h.skills.Q.cooldownTicks);

    // presence_of_mind (mana + energy) & last_stand & legend_bloodline max stack +85 HP
    const pom = setupWorld({
      runes: makePage('conqueror', {
        primary: ['presence_of_mind', 'legend_bloodline', 'last_stand'],
      }),
    });
    pom.h.mana = 500;
    pom.h.hp = Math.floor(pom.h.maxHp * 0.25); // <30% HP -> max +11% last_stand
    expect(pom.w.damage(pom.h, pom.e, 100, 'true', 'spell')).toBe(111);
    expect(pom.h.mana).toBeGreaterThan(500);
    pom.w.damage(pom.h, pom.e, pom.e.hp, 'true');
    const manaKill = pom.h.mana;
    advance(pom.w, 20);
    expect(pom.h.mana).toBeGreaterThan(manaKill); // PoM takedown +15% max mana
    const preBloodlineHp = pom.h.maxHp;
    pom.h.runeFx!.legendPoints = 1500; refresh(pom.h, pom.w.tick);
    expect(pom.h.maxHp - preBloodlineHp).toBe(85);
    pom.h.hp = 1000;
    basicAttack(pom.w, pom.h, pom.w.heroes.R2);
    expect(pom.h.hp).toBeGreaterThan(1000); // bloodline lifesteal

    const energyPom = setupWorld({
      resourceType: 'energy',
      runes: makePage('conqueror', { primary: ['presence_of_mind', 'legend_alacrity', 'coup_de_grace'] }),
    });
    energyPom.h.mana = 100;
    energyPom.w.damage(energyPom.h, energyPom.e, 10, 'true', 'attack');
    expect(energyPom.h.mana).toBe(106);
  });

  it('Domination (9): cheap_shot, taste_of_blood, sudden_impact, sixth_sense, grisly_mementos, deep_ward, treasure/relentless/ultimate_hunter', () => {
    // cheap_shot + sixth_sense + treasure_hunter
    const d1 = setupWorld({
      runes: makePage('electrocute', { primary: ['cheap_shot', 'sixth_sense', 'treasure_hunter'] }),
    });
    slow(d1.w, d1.e, 3000, 40, d1.h);
    const eBeforeCheap = d1.e.hp;
    d1.w.damage(d1.h, d1.e, 10, 'true', 'attack');
    expect(eBeforeCheap - d1.e.hp).toBe(20); // +10 cheap_shot L1
    const ward = d1.w.deploy(d1.e, 'stealth', { x: d1.h.position.x + 100, y: d1.h.position.y }, 999, 1800);
    d1.h.level = 11;
    d1.w.tick = 10; updateBattlefield(d1.w); advance(d1.w, 10);
    expect(ward.trackedBy).toContain('blue');
    expect(ward.revealedSide).toBe('blue');
    const gold0 = d1.h.gold;
    d1.w.damage(d1.h, d1.e, d1.e.hp, 'true');
    expect(d1.h.gold - gold0).toBe(400 + 50); // treasure_hunter stack 0 -> +50

    // taste_of_blood + deep_ward + relentless_hunter
    const d2 = setupWorld({
      runes: makePage('electrocute', { primary: ['taste_of_blood', 'deep_ward', 'relentless_hunter'] }),
    });
    d2.h.hp = 1000;
    d2.w.damage(d2.h, d2.e, 10, 'true', 'attack');
    expect(d2.h.hp).toBe(1016); // taste_of_blood L1 = 16
    d2.w.damage(d2.h, d2.e, d2.e.hp, 'true');
    const ej = enemyJunglePoint(d2.w, 'blue');
    d2.w.place(d2.h, ej);
    d2.h.wardCharges = 1;
    expect(d2.w.skills.cast(d2.h, { slot: 'WARD', targetPos: ej })).toBe(true);
    const placed = d2.w.deployables.at(-1)!;
    expect(placed.maxHp).toBe(4); // deep_ward +1 HP in enemy jungle
    // Wait out of combat 5s (100 ticks) for relentless_hunter +8 flat MS
    d2.w.tick += 105; advance(d2.w, 5);
    expect(d2.h.stats.moveSpeed).toBe(338);

    // sudden_impact + grisly_mementos + ultimate_hunter
    const d3 = setupWorld({
      runes: makePage('electrocute', {
        primary: ['sudden_impact', 'grisly_mementos', 'ultimate_hunter'],
      }),
      q: { id: 'P07', kind: 'DASH_STRIKE', range: 400, radius: 80, width: 80, angleDeg: 0, projectileSpeed: 100, castDelayTicks: 1, blockedByMinions: false, canPierceTerrain: true, dashDistance: 150, dashTicks: 2, hitMode: 'path', damage: { type: 'true', base: 10, perRank: 0, attackDamageBps: 0, abilityPowerBps: 0 } },
    });
    // sudden_impact: flash/blink out of range of P07 or flash in place, then hit enemy
    d3.w.skills.cast(d3.h, { slot: 'SUMMONER_1', targetPos: d3.h.position });
    const d3Before = d3.e.hp;
    d3.w.damage(d3.h, d3.e, 10, 'true', 'attack');
    expect(d3Before - d3.e.hp).toBe(30); // sudden_impact L1 = 20 true dmg
    d3.w.damage(d3.h, d3.e, d3.e.hp, 'true');
    expect(d3.h.runeFx!.mementos).toBe(1);
    d3.h.wardCharges = 2;
    expect(d3.w.skills.cast(d3.h, { slot: 'WARD', targetPos: d3.h.position })).toBe(true);
    expect(d3.h.wardReady).toBeGreaterThan(0);
    // ultimate_hunter reduces R CD
    const rPrim = primitives.find(p => p.id === 'P02')!;
    d3.h.spec = { ...d3.h.spec, kit: { ...d3.h.spec.kit, R: { ...d3.h.spec.kit.R, primitives: [rPrim] } } };
    d3.h.level = 6; d3.h.skills.R.rank = 1;
    expect(d3.w.skills.cast(d3.h, { slot: 'R', targetPos: d3.e.position })).toBe(true);
    const uhRCd = d3.h.skills.R.cooldownTicks;
    const baseR = setupWorld({ runes: makePage('electrocute', { primary: ['sudden_impact', 'grisly_mementos', 'treasure_hunter'] }), r: rPrim });
    baseR.h.level = 6; baseR.h.skills.R.rank = 1;
    expect(baseR.w.skills.cast(baseR.h, { slot: 'R', targetPos: baseR.e.position })).toBe(true);
    expect(uhRCd).toBeLessThan(baseR.h.skills.R.cooldownTicks);
  });

  it('Sorcery (9): axiom_arcanist, manaflow_band, nimbus_cloak, transcendence, celerity, absolute_focus, scorch, waterwalking, gathering_storm', () => {
    const unitR: SkillPrimitiveSpecV2 = {
      ...(primitives.find(p => p.id === 'P02')!),
      damage: { type: 'true', base: 100, perRank: 0, attackDamageBps: 0, abilityPowerBps: 0 },
    };
    const s1 = setupWorld({
      runes: makePage('arcane_comet', { primary: ['axiom_arcanist', 'celerity', 'scorch'], secondaryTree: 'precision', secondary: ['triumph', 'coup_de_grace'] }),
      r: unitR,
    });
    // axiom_arcanist (+8% AoE R / +12% single R) & R CDR on takedown
    const hp0 = s1.e.hp;
    const rToken = { slot: 'R' as const, opening: null, hit: false, unitTarget: s1.e };
    s1.w.skills.hit(s1.h, s1.e, unitR.damage, 1, rToken);
    expect(hp0 - s1.e.hp).toBe(112); // +12% single-target ult
    s1.h.skills.R.cooldownTicks = 1000;
    s1.w.damage(s1.h, s1.e, s1.e.hp, 'true');
    expect(s1.h.skills.R.cooldownTicks).toBe(930); // -7% R CD on takedown

    // scorch (+20 magic dmg after 1s / 20 ticks; clear cooldown left by R cast above)
    s1.h.runeFx!.scorchReadyAt = 0;
    s1.w.place(s1.other, { x: 7540, y: 7400 });
    expect(s1.w.damage(s1.h, s1.other, 10, 'true', 'spell')).toBe(10);
    expect(s1.h.runeFx!.scorchReadyAt).toBe(s1.w.tick + 200);
    const beforeScorch = s1.other.hp;
    advance(s1.w, 20);
    expect(beforeScorch - s1.other.hp).toBeGreaterThanOrEqual(17);

    // celerity: +1% MS amplified by +7% -> round(330 * (10000 + 100 + 7) / 10000) = 334
    expect(s1.h.stats.moveSpeed).toBe(334);

    // manaflow_band (+25 max mana + regen), transcendence (L5/L8/L11 CDR), absolute_focus (>70% HP), waterwalking, gathering_storm, nimbus_cloak
    const sMana = setupWorld({
      runes: makePage('arcane_comet', {
        primary: ['manaflow_band', 'absolute_focus', 'gathering_storm'],
        secondaryTree: 'resolve',
        secondary: ['conditioning', 'overgrowth'],
      }),
    });
    const baseMana = sMana.h.maxMana;
    const baseAd = sMana.h.stats.attackDamage; // absolute_focus at >70% HP adds 1.8 -> 2 AD
    expect(baseAd).toBe(62);
    sMana.w.skills.hit(sMana.h, sMana.e, unitR.damage, 1, { slot: 'Q', opening: null, hit: false });
    expect(sMana.h.maxMana).toBe(baseMana + 25);
    sMana.h.runeFx!.manaflowMana = 250; sMana.h.mana = 500;
    sMana.w.tick = 99; advance(sMana.w, 1);
    expect(sMana.h.mana).toBeGreaterThan(500);
    // gathering_storm at 10 min (12000 ticks): m=2 -> 8 AP * 0.6 = 5 AD (on top of absolute_focus L1 2 AD)
    sMana.w.tick = 12000; refresh(sMana.h, sMana.w.tick);
    expect(sMana.h.stats.attackDamage).toBeGreaterThan(baseAd);

    // nimbus_cloak + waterwalking + transcendence
    const s3 = setupWorld({
      runes: makePage('summon_aery', {
        primary: ['nimbus_cloak', 'transcendence', 'waterwalking'],
      }),
    });
    expect(s3.w.skills.cast(s3.h, { slot: 'SUMMONER_1', targetPos: s3.h.position })).toBe(true); // flash -> 35% decaying MS
    expect(s3.h.stats.moveSpeed).toBeGreaterThan(400);
    s3.h.level = 11; refresh(s3.h, s3.w.tick);
    s3.h.skills.Q.cooldownTicks = 100;
    s3.w.damage(s3.h, s3.e, s3.e.hp, 'true');
    expect(s3.h.skills.Q.cooldownTicks).toBe(80); // transcendence L11 takedown -20% basic CD
    const riv = riverPoint();
    s3.w.place(s3.h, riv); s3.w.tick = 500; advance(s3.w, 5);
    expect(s3.h.runeFx!.waterUntil).toBeGreaterThan(s3.w.tick);
    expect(s3.h.stats.moveSpeed).toBeGreaterThanOrEqual(340); // waterwalking +10 flat MS
  });

  it('Resolve (9): demolish, font_of_life, shield_bash, conditioning, second_wind, bone_plating, overgrowth, revitalize, unflinching', () => {
    const r1 = setupWorld({
      runes: makePage('grasp_of_the_undying', {
        primary: ['demolish', 'bone_plating', 'overgrowth'],
      }),
    });
    // demolish: 3 attacks on turret (with allied minion so backdoor armor isn't active, past 5-min Fortification)
    r1.w.tick = 6000;
    const tower = r1.w.turrets.find(t => t.id === 'red-mid-outer')!;
    spawnMinion(r1.w, 'blue', 'mid', 'melee', tower.position);
    const thp = tower.hp;
    r1.w.damage(r1.h, tower, 10, 'true', 'attack');
    r1.w.damage(r1.h, tower, 10, 'true', 'attack');
    r1.w.damage(r1.h, tower, 10, 'true', 'attack');
    expect(thp - tower.hp).toBeGreaterThan(300);
    // bone_plating: 1st hit triggers, next 3 hits reduced by 30 (L1)
    expect(r1.w.damage(r1.e, r1.h, 50, 'true', 'attack')).toBe(50);
    expect(r1.w.damage(r1.e, r1.h, 50, 'true', 'attack')).toBe(20);
    // overgrowth: 8 enemy minions -> +3 maxHp
    const preMax = r1.h.maxHp;
    for (let i = 0; i < 8; i++) {
      const m = spawnMinion(r1.w, 'red', 'mid', 'melee', r1.h.position);
      r1.w.damage(r1.h, m, m.hp, 'true');
    }
    expect(r1.h.runeFx!.overgrowthKills).toBe(8);
    expect(r1.h.maxHp).toBeGreaterThanOrEqual(preMax + 3);

    // font_of_life + conditioning + revitalize
    const r2 = setupWorld({
      runes: makePage('aftershock', {
        primary: ['font_of_life', 'conditioning', 'revitalize'],
      }),
    });
    r2.h.hp = 500; r2.ally.hp = 500; r2.w.place(r2.ally, { x: r2.h.position.x + 100, y: r2.h.position.y });
    slow(r2.w, r2.e, 3000, 40, r2.h);
    expect(r2.h.hp).toBeGreaterThan(500);
    expect(r2.ally.hp).toBeGreaterThan(500); // font_of_life + revitalize
    // revitalize baseline +5% + low HP +10%
    const r2HealBefore = r2.h.hp;
    heal(r2.w, r2.h, r2.h, 100);
    expect(r2.h.hp - r2HealBefore).toBe(116); // round(100 * 1.05 * 1.10) = 116
    r2.w.tick = 14400; advance(r2.w, 5);
    expect(r2.h.stats.armor).toBeGreaterThanOrEqual(8); // conditioning +8 + 3%

    // shield_bash + second_wind + unflinching
    const r3 = setupWorld({
      runes: makePage('guardian', {
        primary: ['shield_bash', 'second_wind', 'unflinching'],
      }),
    });
    shield(r3.w, r3.h, r3.h, 100, 40, 'test');
    const sbBefore = r3.e.hp;
    r3.w.damage(r3.h, r3.e, 10, 'true', 'attack');
    expect(sbBefore - r3.e.hp).toBeGreaterThan(10); // shield_bash proc
    r3.h.hp = 1000;
    r3.w.damage(r3.e, r3.h, 50, 'true', 'attack'); // second_wind window
    const hpAfterPoke = r3.h.hp;
    advance(r3.w, 25);
    expect(r3.h.hp).toBeGreaterThan(hpAfterPoke);
    hardControl(r3.w, r3.e, r3.h, 'stun', 20);
    advance(r3.w, 5);
    expect(r3.h.stats.armor).toBe(10); // unflinching +10 armor/MR while CC'd
  });

  it('Inspiration (9): hextech_flashtraption, magical_footwear, cash_back, triple_tonic, time_warp_tonic, biscuit_delivery, cosmic_insight, approach_velocity, jack_of_all_trades', () => {
    // hextech_flashtraption + time_warp_tonic + cosmic_insight
    const i1 = setupWorld({
      runes: makePage('first_strike', {
        primary: ['hextech_flashtraption', 'time_warp_tonic', 'cosmic_insight'],
      }),
    });
    i1.h.summoners[0].cooldownTicks = 1000;
    expect(i1.w.skills.cast(i1.h, { slot: 'SUMMONER_1', targetPos: { x: i1.h.position.x + 250, y: i1.h.position.y } })).toBe(true);
    expect(i1.h.stats.moveSpeed).toBe(0); // hexflash channel
    advance(i1.w, 25);
    expect(i1.w.skills.cast(i1.h, { slot: 'SUMMONER_1', targetPos: { x: i1.h.position.x + 250, y: i1.h.position.y } })).toBe(true);
    expect(i1.h.position.x).toBeGreaterThan(7000);
    // cosmic_insight reduced item/summoner CD + time_warp_tonic instant 40% potion heal
    expect(buy(i1.h, 'health_potion', 0)).toBe(true);
    i1.h.hp = 500;
    expect(i1.w.skills.cast(i1.h, { slot: 'ITEM_ACTIVE', targetUnitId: 'health_potion' })).toBe(true);
    expect(i1.h.hp).toBe(548); // instant +48 (40% of 120)

    // magical_footwear + biscuit_delivery + approach_velocity
    const i2 = setupWorld({
      runes: makePage('glacial_augment', {
        primary: ['magical_footwear', 'biscuit_delivery', 'approach_velocity'],
      }),
    });
    expect(buyWithReason(i2.h, 'boots', 0)).toEqual({ ok: false, reason: 'exclusive_group' });
    // Slow enemy -> approach_velocity +15% MS
    slow(i2.w, i2.e, 3000, 40, i2.h);
    advance(i2.w, 5);
    expect(i2.h.stats.moveSpeed).toBe(380); // Math.round(330 * 11500 / 10000)
    // Trigger 1st biscuit at 2400 ticks -> +30 max HP
    const hpBeforeBiscuit = i2.h.maxHp;
    i2.w.tick = 2400; advance(i2.w, 1);
    expect(i2.h.maxHp - hpBeforeBiscuit).toBe(30);
    // Trigger magical_footwear delivery at 14400 ticks -> free boots + +10 flat MS
    i2.w.tick = 14399; advance(i2.w, 1);
    expect(i2.h.inventory.some(s => s?.itemId === 'boots')).toBe(true);
    expect(i2.h.stats.moveSpeed).toBe(352); // 330 + 12 (boots) + 10 (magical_footwear)

    // cash_back + triple_tonic + jack_of_all_trades
    const i3 = setupWorld({
      runes: makePage('unsealed_spellbook', {
        primary: ['cash_back', 'triple_tonic', 'jack_of_all_trades'],
      }),
    });
    i3.h.gold = 4000;
    expect(buy(i3.h, 'sunfire_aegis', i3.w.tick)).toBe(true); // 2800g -> refund 210g (7.5%)
    expect(i3.h.gold).toBe(4000 - 2800 + 210);
    const preview = i3.w.tickContext(i3.h.seatId).shop;
    // A 1960g sale only frees 1750g after Cash Back is reversed.
    expect(preview.canBuy!('sunfire_aegis', 1049, 0)).toBe(false);
    expect(preview.canBuy!('sunfire_aegis', 1050, 0)).toBe(true);
    expect(i3.h.runeFx!.cashBack).toBe(210);
    sell(i3.h, 0, i3.w.tick, true); // sell cancels refund
    expect(i3.h.gold).toBe(3160);
    expect(i3.h.inventory[0]).toBeNull();
    expect(i3.h.runeFx!.cashBack).toBe(0);
    // jack_of_all_trades: trinity_force + boots (>=5 unique stats) -> +5 AH and +8 AP (or +5 AD)
    i3.h.gold = 9000;
    const preJackAd = i3.h.stats.attackDamage;
    expect(buy(i3.h, 'boots', i3.w.tick)).toBe(true);
    expect(buy(i3.h, 'trinity_force', i3.w.tick)).toBe(true);
    expect(i3.obs().self.runeStates?.jack_of_all_trades?.stacks).toBeGreaterThanOrEqual(5);
    expect(i3.h.stats.attackDamage).toBeGreaterThan(preJackAd + 36); // +36 from item +5 from Jack 5-stack AD
    // triple_tonic L3 avarice (+60g after 60s), L6 force (+15 AD for 60s), L9 +1 skill point
    const preTonicGold = i3.h.gold;
    experience(i3.h, 1500, i3.w.tick); // level >= 3
    advance(i3.w, 2);
    expect(i3.h.runeFx!.tonics).toBe(1);
    i3.w.tick += 1200; advance(i3.w, 1);
    expect(i3.h.gold - preTonicGold).toBe(60);
    const spBefore = i3.h.skillPoints;
    i3.h.manualLeveling = true;
    i3.h.level = 9;
    advance(i3.w, 1);
    expect(i3.h.runeFx!.tonics).toBe(3);
    expect(i3.h.skillPoints).toBe(spBefore + 1);
  });
});

describe('V26.24 stat shards, substitutions, SDK visibility and determinism', () => {
  it('applies all 9 shard options accurately', () => {
    const adapt = setupWorld({ runes: makePage('conqueror', { shards: ['adaptive_force', 'adaptive_force', 'health'] }) });
    expect(adapt.h.stats.attackDamage).toBe(60 + 11); // round(18000 * 0.6 / 1000) = 11 AD
    expect(adapt.h.maxHp).toBe(2000 + 65);
    adapt.h.items = { abilityPower: 30 }; refresh(adapt.h, 0);
    expect(adapt.h.stats.abilityPower).toBe(30 + 18); // switches to 18 AP
    expect(adapt.h.stats.attackDamage).toBe(60);

    const speed = setupWorld({ runes: makePage('conqueror', { shards: ['attack_speed', 'move_speed', 'tenacity_slow_resist'] }) });
    expect(speed.h.stats.attacksPerThousandTicks).toBeGreaterThan(40);
    expect(speed.h.stats.moveSpeed).toBe(Math.round(330 * 1.025));
    expect(controlDuration(speed.h, 100)).toBe(85); // 15% tenacity
    slow(speed.w, speed.h, 4000, 100, speed.e);
    expect(speed.w.skills.slowBps(speed.h)).toBe(3400); // 15% slow resist

    const haste = setupWorld({ runes: makePage('conqueror', { shards: ['ability_haste', 'health_scaling', 'health_scaling'] }) });
    expect(haste.h.maxHp).toBe(2020);
    haste.h.level = 10; refresh(haste.h, 0);
    expect(haste.h.maxHp).toBe(2200);
    expect(haste.w.skills.cast(haste.h, { slot: 'Q', targetPos: haste.e.position })).toBe(true);
    const hastedCd = haste.h.skills.Q.cooldownTicks;
    const noHaste = setupWorld({ runes: makePage('conqueror', { shards: ['attack_speed', 'move_speed', 'health'] }) });
    expect(noHaste.w.skills.cast(noHaste.h, { slot: 'Q', targetPos: noHaste.e.position })).toBe(true);
    expect(hastedCd).toBeLessThan(noHaste.h.skills.Q.cooldownTicks);
  });

  it('applies automatic substitutions inside RiftWorld and syncs h.keystone, runePage, roster and self.runeStates', () => {
    const req = request();
    const yorickSpec = LOL_CATALOG.find(c => c.slug === 'yorick')!;
    const garenSpec = LOL_CATALOG.find(c => c.slug === 'garen')!;
    const eliseSpec = LOL_CATALOG.find(c => c.slug === 'elise')!;
    const belvethSpec = LOL_CATALOG.find(c => c.slug === 'belveth')!;
    const catalog = LOL_CATALOG;
    const assignments = bySeat(id => {
      if (id === 'B1') return {
        championId: yorickSpec.slug, summonerSpells: ['ghost', 'teleport'] as const, keystone: 'glacial_augment' as const,
        runes: makePage('glacial_augment', { primary: ['hextech_flashtraption', 'biscuit_delivery', 'cosmic_insight'], secondaryTree: 'resolve', secondary: ['bone_plating', 'overgrowth'] }),
      };
      if (id === 'B2') return {
        championId: garenSpec.slug, summonerSpells: ['flash', 'ignite'] as const, keystone: 'arcane_comet' as const,
        runes: makePage('arcane_comet', { primary: ['manaflow_band', 'transcendence', 'scorch'], secondaryTree: 'precision', secondary: ['presence_of_mind', 'coup_de_grace'] }),
      };
      if (id === 'B3') return {
        championId: eliseSpec.slug, summonerSpells: ['flash', 'smite'] as const, keystone: 'arcane_comet' as const,
        runes: makePage('arcane_comet', { primary: ['axiom_arcanist', 'transcendence', 'scorch'] }),
      };
      if (id === 'B4') return {
        championId: belvethSpec.slug, summonerSpells: ['flash', 'smite'] as const, keystone: 'hail_of_blades' as const,
        runes: makePage('hail_of_blades', { primary: ['sudden_impact', 'grisly_mementos', 'ultimate_hunter'] }),
      };
      const fallback = catalog.find(c => ![yorickSpec.slug, garenSpec.slug, eliseSpec.slug, belvethSpec.slug].includes(c.slug))!;
      return { championId: fallback.slug, summonerSpells: ['flash', 'cleanse'] as const, keystone: 'phase_rush' as KeystoneId };
    });
    let init: MatchInitContext | undefined;
    const w = new RiftWorld({
      ...req, catalog, draft: { ...req.draft, assignments },
      seats: { ...idle, onMatchStart(id, ctx) { if (id === 'B1') init = ctx; return { elapsedMs: 0 }; } },
    });
    expect(w.heroes.B1.keystone).toBe('first_strike');
    expect(w.heroes.B1.runePage!.keystone).toBe('first_strike');
    expect(w.heroes.B1.runePage!.primary[0]).toBe('cash_back');
    expect(w.heroes.B2.runePage!.primary[0]).toBe('axiom_arcanist');
    expect(w.heroes.B2.runePage!.secondary[0]).toBe('triumph');
    expect(w.heroes.B3.runePage!.primary[0]).toBe('nimbus_cloak');
    expect(w.heroes.B4.runePage!.primary[2]).toBe('relentless_hunter');
    expect(w.heroes.R1.keystone).toBe('stormraiders_surge');

    const parsedInit = MatchInitContextSchema.parse(init!);
    expect(parsedInit.roster!.B1.keystone).toBe('first_strike');
    expect(parsedInit.roster!.B1.secondaryTree).toBe('resolve');
    expect(parsedInit.roster!.R1.keystone).toBe('stormraiders_surge');

    w.place(w.heroes.B1, { x: 8000, y: 8000 });
    w.place(w.heroes.R1, { x: 8140, y: 8000 });
    w.damage(w.heroes.B1, w.heroes.R1, 100, 'true', 'spell');
    const obs = PlayerObservationSchema.parse(w.observation('B1'));
    expect(obs.self.runePage).toStrictEqual(w.heroes.B1.runePage);
    expect(obs.self.keystoneCooldownTicks).toBeGreaterThan(0);
    expect(obs.self.runeStates?.cash_back?.value).toBe(0);
    expect(obs.self.runeStates?.bone_plating?.cooldownTicks).toBe(0);
  });

  it('produces identical finalStateHash across twin seeded simulations using minor runes and shards', () => {
    const run = () => {
      const { w } = lolArena('lux', 'garen', undefined, undefined, 'stormraiders_surge');
      advance(w, 250, {
        onTick: id => ({
          action: id === 'B1'
            ? { move: { mode: 'step_dir', dir: { x: 1, y: 0 } }, cast: { slot: 'Q', targetPos: w.heroes.R1.position } }
            : id === 'R1'
              ? { move: { mode: 'step_dir', dir: { x: -1, y: 0 } } }
              : {},
          elapsedMs: 0,
        }),
      });
      return w.finalStateHash;
    };
    expect(run()).toBe(run());
  });
});
