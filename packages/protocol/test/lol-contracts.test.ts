import { readFileSync } from 'node:fs';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  AnimBindingSchema, AnimStyleSchema, BasicSkillSchema, ChampionArchetypeSchema, ChampionSpecSchema, CompanionKindSchema,
  CompanionStateSchema, DamageSpecSchema, HardControlKindSchema, HardControlSchema, HeroKitMetadataSchema, LolChampionCatalogSchema, PlayerObservationSchema,
  PrimitiveIdSchema, PrimitiveIdV2Schema, PrimitiveKindSchema, ResourceTypeSchema, SkillPrimitiveSpecSchema,
  SkillStatesSchema, TickActionSchema, TickContextSchema, UltimateSkillSchema, UnitMarkSchema, VisibleEnemyStateSchema,
  VfxThemeSchema, WeaponStanceSchema, WORKSPACE_FILE_LIMIT_BYTES, WORKSPACE_LIMIT_BYTES,
} from '../src/index.js';
import type { CombatMathHelper, HardControl, SkillPrimitiveSpecV2 } from '../src/index.js';
import { champion, kit, observation, primitives } from './fixtures.js';

const spec = readFileSync(new URL('../../../docs/lol-rework-v2-spec.md', import.meta.url), 'utf8');
const geometry = { range: 900, radius: 180, width: 50, angleDeg: 60, projectileSpeed: 0, castDelayTicks: 2,
  blockedByMinions: false, canPierceTerrain: true };
const damage = { type: 'physical', base: 100, perRank: 25, attackDamageBps: 0, abilityPowerBps: 0, bonusAttackDamageBps: 15_000 };
const stage = { geometry: { shape: 'cone', range: 450, angleDeg: 90 }, damage, anim: 'combo_slash_1' };
const advanced = [
  { ...geometry, id: 'P20', kind: 'UNSTOPPABLE_CHARGE_KNOCKUP', dashTicks: 8, knockupTicks: 30, damage },
  { ...geometry, id: 'P21', kind: 'PULL_TO_CENTER', center: 'companion', pullTicks: 7, knockupTicks: 12, damage },
  { ...geometry, id: 'P22', kind: 'STACK_MARK_PROC', markId: 'silver_bolts', maxStacks: 3, durationTicks: 70,
    trigger: 'max_stacks', effect: { kind: 'damage', damage: { ...damage, type: 'true', maxHealthBps: 600 } } },
  { ...geometry, id: 'P23', kind: 'RECAST_FOLLOWUP', trigger: 'hit', windowTicks: 60, followup: { kind: 'dash_to_mark', dashTicks: 5, damage } },
  { ...geometry, id: 'P24', kind: 'MULTI_STAGE_CYCLE', resetTicks: 80, stages: [stage, { ...stage, anim: 'combo_slash_2' },
    { ...stage, anim: 'combo_slash_3_flip', sweetSpot: { geometry: { shape: 'circle', radius: 90 }, damageMultiplierBps: 15_000, knockupTicks: 12 } }] },
  { ...geometry, id: 'P25', kind: 'KNOCKBACK_WALL_SLAM', knockbackDistance: 480, knockbackTicks: 9, wallSlamStunTicks: 30, wallDamage: damage, damage },
  { ...geometry, id: 'P26', kind: 'AIRBORNE_BLINK_SUSPEND', suspendTicks: 20, damage },
  { ...geometry, id: 'P27', kind: 'COMPANION_SPAWN_CONTROL', companionKind: 'orb', command: { kind: 'move', speedPerTick: 70 } },
  { ...geometry, id: 'P28', kind: 'TRANSFORM_BUFF_STATE', formId: 'world_ender', durationTicks: 200,
    extendOnTakedownTicks: 100, transformGear: { id: 'blood_wings', scaleBps: 12_200 } },
  { ...geometry, id: 'P29', kind: 'AA_RESET_EMPOWER', attacks: 1, durationTicks: 80, onHitDamage: damage,
    control: { kind: 'slow', slowBps: 9000, durationTicks: 20 } },
  { ...geometry, id: 'P30', kind: 'DELAYED_MARK_POP', markId: 'death_mark', durationTicks: 60, recordedDamageBps: 4500, damage },
] as const;

describe('LoL v2 content contracts', () => {
  it('retains the documented order and spelling of all presentation and resource IDs', () => {
    const codeIds = (line: string) => [...line.matchAll(/`([a-z0-9_]+)`（/g)].map(m => m[1]);
    const styles = [...spec.matchAll(/^\| \d+ \| `([a-z0-9_]+)` \|/gm)].map(m => m[1]);
    expect(styles).toHaveLength(38);
    expect(AnimStyleSchema.options).toEqual([...styles, 'grapple_swing', 'powerball_roll', 'phalanx_thrust', 'sky_requiem_chant']);
    expect(WeaponStanceSchema.options).toEqual(codeIds(spec.split('8 种武器握持与待机架势')[1]!.split('第三层')[0]!));
    expect(VfxThemeSchema.options).toEqual(codeIds(spec.split('\n').find(l => l.includes('`wind_steel`（'))!));
    expect([WeaponStanceSchema.options.length, VfxThemeSchema.options.length]).toEqual([8, 15]);
    expect(ResourceTypeSchema.options).toEqual(['mana', 'energy', 'fury', 'none', 'ammo', 'courage', 'ferocity', 'crimson_rush']);
    expect(ChampionArchetypeSchema.options).toEqual(['juggernaut', 'diver', 'assassin_shadow', 'artillery_mage', 'control_orb',
      'skirmisher_wind', 'hyper_adc', 'poke_adc', 'hook_engage', 'enchanter']);
    const anim = { style: 'leap_slam', upperBodyOnly: false, hand: 'BOTH', speedScale: 1.1, ampScale: 1.25, airArc: 2, trailPreset: 'axe' };
    expect(AnimBindingSchema.parse(anim)).toEqual(anim);
    expect(AnimBindingSchema.safeParse({ ...anim, speedScale: 0 }).success).toBe(false);
  });

  it('round trips all thirty payloads and preserves exhaustive v1 catalog IDs', () => {
    const all = [...primitives, ...advanced];
    expect(PrimitiveIdSchema.options).toEqual(primitives.map(p => p.id));
    expect(PrimitiveIdV2Schema.options).toEqual(Array.from({ length: 30 }, (_, i) => 'P' + String(i + 1).padStart(2, '0')));
    expect(all.map(p => p.id)).toEqual(PrimitiveIdV2Schema.options);
    expect(all.map(p => p.kind)).toEqual(PrimitiveKindSchema.options);
    for (const p of all) expect(SkillPrimitiveSpecSchema.parse(p)).toEqual(p);
    type Charge = Extract<SkillPrimitiveSpecV2, { id: 'P20' }>;
    expectTypeOf<Charge['kind']>().toEqualTypeOf<'UNSTOPPABLE_CHARGE_KNOCKUP'>();
    for (const p of advanced) {
      expect(SkillPrimitiveSpecSchema.safeParse({ ...p, angleDeg: 0.5 }).success).toBe(false);
      expect(SkillPrimitiveSpecSchema.safeParse({ ...p, id: 'P01' }).success).toBe(false);
    }
    for (const p of [
      { ...advanced[0], knockupTicks: 0 }, { ...advanced[3], followup: { kind: 'swap' } }, { ...advanced[4], stages: [stage] },
      { ...advanced[6], suspendTicks: -1 }, { ...advanced[7], command: { kind: 'move', speedPerTick: 0 } },
      { ...advanced[9], control: { kind: 'slow', slowBps: 10_001, durationTicks: 5 } }, { ...advanced[10], recordedDamageBps: 0.25 },
    ]) expect(SkillPrimitiveSpecSchema.safeParse(p).success).toBe(false);
  });

  it('round trips timed hard control on blasts, sweeps, dashes, tethers, pulls, mark procs and empowered attacks', () => {
    const kinds = ['stun', 'taunt', 'blind', 'suppress', 'polymorph'] as const;
    expect(HardControlKindSchema.options).toEqual(kinds);
    expectTypeOf<Extract<HardControl, { kind: 'taunt' }>>().toEqualTypeOf<{ readonly kind: 'taunt'; readonly durationTicks: number }>();
    const tether = primitives.find(p => p.id === 'P12')!;
    const impacts = [...primitives.filter(p => p.id === 'P04' || p.id === 'P06' || p.id === 'P07'), advanced[1], advanced[9]];
    for (const kind of kinds) {
      const control = { kind, durationTicks: 30 };
      expect(HardControlSchema.parse(control)).toStrictEqual(control);
      for (const primitive of [
        ...impacts.map(p => ({ ...p, control })), { ...tether, controlKind: kind }, { ...advanced[2], effect: control },
      ]) expect(SkillPrimitiveSpecSchema.parse(primitive)).toStrictEqual(primitive);
    }
    expect(SkillPrimitiveSpecSchema.parse({ ...tether, controlKind: 'root' })).toStrictEqual({ ...tether, controlKind: 'root' });
    expect(SkillPrimitiveSpecSchema.safeParse({ ...tether, controlKind: 'slow' }).success).toBe(false);
    for (const invalid of [{ kind: 'root', durationTicks: 30 }, { kind: 'taunt', durationTicks: 0 },
      { kind: 'blind', durationTicks: 1.5 }, { kind: 'suppress', durationTicks: 30, slowBps: 5 }, { kind: 'polymorph' }])
      expect(HardControlSchema.safeParse(invalid).success).toBe(false);
  });

  it('accepts real timing ranges and integer damage coefficients', () => {
    for (const [index, field, values] of [
      [3, 'detonationTicks', [1, 9, 20, 60]], [8, 'durationTicks', [1, 50, 80]], [11, 'tetherTicks', [1, 30, 61]],
      [12, 'durationTicks', [1, 79, 80]], [14, 'assistWindowTicks', [1, 40, 240]],
    ] as const) {
      for (const value of values) expect(SkillPrimitiveSpecSchema.safeParse({ ...primitives[index], [field]: value }).success).toBe(true);
      expect(SkillPrimitiveSpecSchema.safeParse({ ...primitives[index], [field]: 0 }).success).toBe(false);
    }
    expect(DamageSpecSchema.safeParse({ ...damage, missingHealthDamageBps: 2500 }).success).toBe(true);
    expect(DamageSpecSchema.safeParse({ ...damage, bonusAttackDamageBps: -1 }).success).toBe(false);
    const ranked = { ...damage, baseByRank: [250,430,530], attackDamageBpsByRank: [0,0,0], bonusAttackDamageBpsByRank: [8000,8000,8000],
      abilityPowerBpsByRank: [0,0,0], armorBpsByRank: [0,0,0], maxHealthBpsByRank: [0,0,0], bonusHealthBpsByRank: [0,0,0],
      targetMaxHealthBpsByRank: [0,0,0], targetMissingHealthBpsByRank: [0,0,0], lethalityBpsByRank: [15000,15000,15000], critScaleBps: 3000 };
    expect(DamageSpecSchema.parse(ranked)).toEqual(ranked);
    expect(DamageSpecSchema.safeParse({ ...ranked, baseByRank: [0.5] }).success).toBe(false);
  });

  it.each(['bonusArmorBps', 'bonusMagicResistBps', 'targetCurrentHealthBps'])('validates scalar and ranked %s', field => {
    const rankedField = `${field}ByRank`;
    const scalar = { ...damage, [field]: 0 };
    const ranked = { ...damage, [rankedField]: [0, 500, 1000] };
    expect(DamageSpecSchema.parse(scalar)).toEqual(scalar);
    expect(DamageSpecSchema.parse(ranked)).toEqual(ranked);
    for (const invalid of [
      { [field]: -1 }, { [field]: 0.5 }, { [rankedField]: [] }, { [rankedField]: [-1] }, { [rankedField]: [0.5] },
    ]) expect(DamageSpecSchema.safeParse({ ...damage, ...invalid }).success).toBe(false);
  });

  it('accepts full-charge damage multipliers from 1x to 3x on channel snipes', () => {
    const snipe = primitives.find(p => p.id === 'P11')!;
    for (const maxDamageMultiplierBps of [10_000, 15_000, 30_000]) {
      const charged = { ...snipe, maxDamageMultiplierBps };
      expect(SkillPrimitiveSpecSchema.parse(charged)).toEqual(charged);
    }
    for (const maxDamageMultiplierBps of [9_999, 10_000.5, 30_001]) {
      expect(SkillPrimitiveSpecSchema.safeParse({ ...snipe, maxDamageMultiplierBps }).success).toBe(false);
    }
  });

  it('round trips bonus mana and critical damage scaling on a caster-following zone', () => {
    const zone = primitives.find(p => p.id === 'P19')!;
    const scaled = { ...zone.damage, bonusManaBps: 250, bonusManaBpsByRank: [0, 250, 500], critScaleUsesCritDamage: true };
    const following = { ...zone, followCaster: true, damage: scaled };
    expect(SkillPrimitiveSpecSchema.parse(following)).toEqual(following);
    for (const invalid of [
      { bonusManaBps: -1 }, { bonusManaBpsByRank: [] }, { bonusManaBpsByRank: [0.5] }, { critScaleUsesCritDamage: 1 },
    ]) expect(DamageSpecSchema.safeParse({ ...scaled, ...invalid }).success).toBe(false);
    expect(SkillPrimitiveSpecSchema.safeParse({ ...following, followCaster: 1 }).success).toBe(false);
  });

  it('validates new skill and champion fields with and without OpenRouter metadata', () => {
    const additions = { castWhileMoving: true, resetsAutoAttack: true, charges: 2, recastWindowTicks: 40,
      anim: { style: 'rapid_cast' }, vfxTheme: 'deep_hook', vfxOverride: 'pyke_cross' };
    const Q = { ...kit.Q, ...additions, primitives: [advanced[3]], rechargeTicksByRank: [200, 180, 160, 140, 120] };
    const R = { ...kit.R, ...additions, primitives: [advanced[0]], rechargeTicksByRank: [1800, 1600, 1400] };
    expect(BasicSkillSchema.parse(Q)).toEqual(Q);
    expect(UltimateSkillSchema.parse(R)).toEqual(R);
    expect(UltimateSkillSchema.safeParse({ ...R, rechargeTicksByRank: Q.rechargeTicksByRank }).success).toBe(false);
    const hero = { ...champion, kit: { ...kit, Q, R }, resourceType: 'energy', attackSpeedGrowthBps: 300,
      attackSpeedRatioPerThousandTicks: 33, attackSpeedRatioBps: 6510, hpRegenPer5Centi: 750, hpRegenGrowthPer5Centi: 70,
      mpRegenPer5Centi: 5000, mpRegenGrowthPer5Centi: 0, critDamageBps: 20000, attackWindupBps: 1953, useLolNonlinearGrowth: true,
      growthPerLevelCenti: { health: 10000, mana: 0, attackDamage: 370, armor: 450, magicResist: 205 },
      weaponStance: 'martial_brawler', vfxTheme: 'martial_ki', archetype: 'diver', critChanceMultiplierBps: 20_000,
      critDamagePenaltyBps: 1000, damageDealtBps: 10_800, damageTakenBps: 9200,
      transformGear: { id: 'blood_wings', scaleBps: 12_200 }, lolPatch: '15.24.1', lolChampionKey: '64', hookId: 'lee_sin' };
    expect(ChampionSpecSchema.parse(champion)).toEqual(champion);
    expect(ChampionSpecSchema.parse(hero)).toEqual(hero);
    expect(HeroKitMetadataSchema.parse(hero.kit)).toEqual(hero.kit);
    const pool = (n: number) => Array.from({ length: n }, (_, i) => ({
      ...hero, prototype: undefined, slug: 'hero_' + i, lolChampionKey: String(i + 1),
    }));
    expect(LolChampionCatalogSchema.parse(pool(12))).toHaveLength(12);
    expect(LolChampionCatalogSchema.parse(pool(166))).toHaveLength(166);
    for (const invalid of [pool(11), pool(167), [...pool(12), pool(1)[0]]])
      expect(LolChampionCatalogSchema.safeParse(invalid).success).toBe(false);
  });
});

describe('LoL v2 player observations and actions', () => {
  it('preserves the conventional ultimate cap and accepts the sixth rank of a four-stance kit', () => {
    const skills = observation().self.skills;
    for (const slot of ['Q', 'W', 'E', 'R'] as const) {
      const state = { ...skills[slot], rank: 6 };
      expect(SkillStatesSchema.safeParse({ ...skills, [slot]: state }).success).toBe(false);
      expect(SkillStatesSchema.safeParse({ ...skills, [slot]: { ...state, stance: true } }).success).toBe(true);
    }
    expect(SkillStatesSchema.safeParse({ ...skills, R: { ...skills.R, rank: 4 } }).success).toBe(false);
  });
  it('accepts optional charging flags and elapsed charge ticks on basic and ultimate skills', () => {
    const skills = observation().self.skills;
    const next = { ...skills, Q: { ...skills.Q, charging: true, chargeTicks: 12 },
      W: { ...skills.W, charging: false }, R: { ...skills.R, chargeTicks: 0 } };
    expect(SkillStatesSchema.parse(next)).toEqual(next);
    for (const invalid of [{ charging: 'yes' }, { chargeTicks: -1 }, { chargeTicks: 0.5 }]) {
      expect(SkillStatesSchema.safeParse({ ...skills, R: { ...skills.R, ...invalid } }).success).toBe(false);
    }
  });

  it('exposes fog-filtered companion, resource, mark and skill state alongside legacy observations', () => {
    const obs = observation(), position = { x: 500, y: 750 };
    const mark = { stacks: 2, maxStacks: 3, sourceSeat: 'B1', expiresTick: 62, payload: 385 };
    const extra = { resourceType: 'energy', resource: 75, maxResource: 200, stacks: { soul: 8 },
      marks: { silver_bolts: mark }, airborneTicks: 10, transformedUntil: 80 };
    const skillState = { rank: 1, cooldownTicks: 0, charges: 1, maxCharges: 2, rechargeTicks: 40, recastUntil: 10, stage: 0, activeUntil: 12 };
    const self = { ...obs.self, ...extra, skills: { ...obs.self.skills, Q: skillState } };
    const enemy = { id: 'e', seatId: 'R1', championId: 'zed', position, velocity: { x: 0, y: 0 }, level: 3, hp: 200, maxHp: 300,
      mana: 0, maxMana: 0, shield: 0, observedCasts: [], ...extra };
    const companions = CompanionKindSchema.options.map(kind => ({ kind, id: kind, side: 'red', owner: 'R1', position, expiresTick: 20 }));
    const next = { ...obs, self, sense: { ...obs.sense, visibleEnemies: [enemy], companions } };
    expect(PlayerObservationSchema.parse(obs)).toEqual(obs);
    expect(PlayerObservationSchema.parse(next)).toEqual(next);
    expect(companions).toHaveLength(7);
    expect(UnitMarkSchema.safeParse({ ...mark, stacks: 4 }).success).toBe(false);
    expect(SkillStatesSchema.safeParse({ ...self.skills, Q: { ...skillState, charges: 3 } }).success).toBe(false);
    expect(VisibleEnemyStateSchema.safeParse({ ...enemy, resource: 201 }).success).toBe(false);
    expect(CompanionStateSchema.safeParse({ ...companions[0], side: 'blue' }).success).toBe(false);
    const fn = () => true;
    const helpers = { nav: { findPath: fn, isWalkable: fn, isBrush: fn }, shop: { getItem: fn, goldNeeded: fn, buildPath: fn },
      math: { predictIntercept: fn, isBlockedByMinion: fn, estimateDamage: fn } };
    const canExecute: NonNullable<CombatMathHelper['canExecute']> = (slot, id) => slot === 'R' && id === enemy.id;
    const ctx = TickContextSchema.parse({ ...next, ...helpers, math: { ...helpers.math, canExecute } });
    expect(ctx.math.canExecute?.('R', 'e')).toBe(true);
    expect(TickContextSchema.safeParse({ ...obs, ...helpers }).success).toBe(true);
  });
  it('carries an independent instant cast in the same tick and enforces the declared workspace caps', () => {
    const main = { move: { mode: 'step_dir', dir: { x: 1, y: 0 } }, cast: { slot: 'E', targetUnitId: 'enemy' } };
    for (const slot of ['SUMMONER_1', 'SUMMONER_2', 'ITEM_ACTIVE', 'Q', 'W', 'E', 'R']) {
      const action = { ...main, instantCast: { slot, targetPos: { x: 300, y: 400 } } };
      expect(TickActionSchema.parse(action)).toEqual(action);
    }
    for (const slot of ['AA', 'WARD', 'P']) expect(TickActionSchema.safeParse({ ...main, instantCast: { slot } }).success).toBe(false);
    expect(TickActionSchema.parse(main)).toEqual(main);
    expect([WORKSPACE_LIMIT_BYTES, WORKSPACE_FILE_LIMIT_BYTES]).toEqual([524_288, 65_536]);
  });
});
