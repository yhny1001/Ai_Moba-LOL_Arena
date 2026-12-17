import { describe, expect, it } from 'vitest';
import {
  EpicMonsterSchema, JUNGLE_PET_CATALOG, JUNGLE_PET_IDS, JunglePetSchema, KEYSTONE_CATALOG, KEYSTONE_IDS, KEYSTONE_TREES,
  KeystoneIdSchema, KeystoneTreeSchema, MatchRosterEntrySchema, PlayerObservationSchema, ReplayEventSchema, RIFT_MAP_SPEC,
  SeatAssignmentSchema, SeatDirectiveSchema, SelfHeroStateSchema, SenseSnapshotSchema, SKILL_SLOTS, SummonerSpellSchema, TickActionSchema,
} from '../src/index.js';
import type { MatchRosterEntry, SenseSnapshot } from '../src/index.js';
import { observation } from './fixtures.js';

describe('S16 keystones and jungle pets', () => {
  it('publishes frozen IDs and localized entries in tree order', () => {
    const trees = [
      ['precision', [['press_the_attack', '强攻'], ['lethal_tempo', '致命节奏'], ['fleet_footwork', '迅捷步法'], ['conqueror', '征服者']]],
      ['domination', [['electrocute', '电刑'], ['dark_harvest', '黑暗收割'], ['hail_of_blades', '丛刃']]],
      ['sorcery', [['summon_aery', '召唤：艾黎'], ['arcane_comet', '奥术彗星'], ['stormraiders_surge', '风暴掠夺者之涌'], ['deathfire_touch', '死火之触']]],
      ['resolve', [['grasp_of_the_undying', '不灭之握'], ['aftershock', '余震'], ['guardian', '守护者']]],
      ['inspiration', [['glacial_augment', '冰川增幅'], ['first_strike', '先攻'], ['unsealed_spellbook', '启封的秘籍']]],
    ] as const;
    expect(KEYSTONE_TREES).toEqual(trees.map(([tree]) => tree));
    expect(KEYSTONE_IDS).toEqual(trees.flatMap(([, runes]) => runes.map(([id]) => id)));
    expect(KeystoneTreeSchema.options).toEqual(KEYSTONE_TREES);
    for (const id of KEYSTONE_IDS) expect(KeystoneIdSchema.parse(id)).toBe(id);
    expect(KeystoneIdSchema.parse('phase_rush')).toBe('stormraiders_surge');
    expect(Object.keys(KEYSTONE_CATALOG)).toEqual(KEYSTONE_IDS);
    for (const [tree, runes] of trees) for (const [id, nameZh] of runes) {
      const rune = KEYSTONE_CATALOG[id];
      expect(rune).toStrictEqual({ id, nameZh, tree, summary: expect.stringMatching(/\p{Script=Han}/u) });
      expect(Object.isFrozen(rune)).toBe(true);
    }
    expect(JUNGLE_PET_IDS).toEqual(['scorchclaw', 'gustwalker', 'mosstomper']);
    expect(JunglePetSchema.options).toEqual(JUNGLE_PET_IDS);
    expect(Object.keys(JUNGLE_PET_CATALOG)).toEqual(JUNGLE_PET_IDS);
    for (const [id, nameZh] of [['scorchclaw', '焰爪幼崽'], ['gustwalker', '踏风幼崽'], ['mosstomper', '踏苔幼崽']] as const) {
      const pet = JUNGLE_PET_CATALOG[id];
      expect(pet).toStrictEqual({ id, nameZh, summary: expect.stringMatching(/\p{Script=Han}/u) });
      expect(Object.isFrozen(pet)).toBe(true);
    }
    for (const value of [KEYSTONE_TREES, KEYSTONE_IDS, KEYSTONE_CATALOG, JUNGLE_PET_IDS, JUNGLE_PET_CATALOG])
      expect(Object.isFrozen(value)).toBe(true);
  });

  it('accepts each optional choice independently in a seat assignment, directive and roster entry', () => {
    const roster: MatchRosterEntry = {
      seatId: 'B2', championId: 'hecarim', class: 'Fighter', attackRange: 175, damageType: 'physical', resourceType: 'mana',
    };
    for (const [schema, base] of [
      [SeatAssignmentSchema, { championId: 'hecarim', summonerSpells: ['ghost', 'smite'] }],
      [SeatDirectiveSchema, { laningPosture: 'fast_push_roam' }], [MatchRosterEntrySchema, roster],
    ] as const) {
      for (const choices of [{}, { keystone: 'stormraiders_surge' }, { junglePet: 'gustwalker' }, { keystone: 'stormraiders_surge', junglePet: 'gustwalker' }]) {
        const entry = { ...base, ...choices };
        expect(schema.parse(entry)).toStrictEqual(entry);
      }
      expect((schema.parse({ ...base, keystone: 'phase_rush' }) as { keystone?: string }).keystone).toBe('stormraiders_surge');
      for (const invalid of [{ keystone: 'sorcery' }, { junglePet: 'blue' }])
        expect(schema.safeParse({ ...base, ...invalid }).success).toBe(false);
    }
  });
});

describe('S16 observations and actions', () => {
  it('round trips optional self state and distinguishes an absent elixir from a cleared one', () => {
    const obs = observation();
    const counters = {
      keystoneStacks: 2, keystoneCooldownTicks: 3, skillPoints: 1, elixirTicksRemaining: 3600,
      potionTicksRemaining: 0, refillableCharges: 2, voidgrubStacks: 3,
      tauntedTicks: 1, blindedTicks: 2, suppressedTicks: 3, polymorphedTicks: 4, spellbookSwapCooldownTicks: 5,
    };
    const self = { ...obs.self, keystone: 'unsealed_spellbook', junglePet: 'scorchclaw', elixir: 'elixir_of_wrath', ...counters };
    expect(SelfHeroStateSchema.parse(obs.self)).toStrictEqual(obs.self);
    expect(SelfHeroStateSchema.parse(self)).toStrictEqual(self);
    expect(SelfHeroStateSchema.parse({ ...self, elixir: null }).elixir).toBeNull();
    expect(PlayerObservationSchema.parse({ ...obs, self }).self).toStrictEqual(self);
    for (const field of Object.keys(counters)) for (const value of [-1, 1.5])
      expect(SelfHeroStateSchema.safeParse({ ...self, [field]: value }).success, field).toBe(false);
    for (const invalid of [{ elixir: 'health_potion' }, { keystone: 'resolve' }, { junglePet: null }])
      expect(SelfHeroStateSchema.safeParse({ ...self, ...invalid }).success).toBe(false);
  });

  it('exposes team grub counts and objective bounties in the observation and records voidgrub takedowns', () => {
    const obs = observation();
    const position = RIFT_MAP_SPEC.pits.baron.center;
    const sense: SenseSnapshot = {
      ...obs.sense, voidgrubs: { blue: 2, red: 0 },
      objectiveBounties: { blueActive: false, redActive: true, turretBonus: 250, epicBonus: 500 },
      monsters: [{ id: 'grub', kind: 'voidgrubs', position, hp: 150, maxHp: 150, homeSide: null, respawnTicksRemaining: null }],
    };
    expect(EpicMonsterSchema.parse('voidgrubs')).toBe('voidgrubs');
    expect(SenseSnapshotSchema.parse(obs.sense)).toStrictEqual(obs.sense);
    expect(SenseSnapshotSchema.parse(sense)).toStrictEqual(sense);
    expect(PlayerObservationSchema.parse({ ...obs, sense }).sense).toStrictEqual(sense);
    for (const invalid of [
      { voidgrubs: { blue: -1, red: 0 } }, { voidgrubs: { blue: 1 } },
      { objectiveBounties: { ...sense.objectiveBounties, redActive: 1 } },
      { objectiveBounties: { ...sense.objectiveBounties, turretBonus: -1 } },
      { objectiveBounties: { ...sense.objectiveBounties, epicBonus: 1.5 } },
    ]) expect(SenseSnapshotSchema.safeParse({ ...sense, ...invalid }).success).toBe(false);
    const pubAndIntel: SenseSnapshot = {
      ...sense,
      public: {
        epics: [{ kind: 'baron', status: 'not_spawned', respawnTick: 24000 }, { kind: 'elemental_dragon', status: 'alive', element: 'infernal' }],
        dragons: { blue: 1, red: 0 }, soul: {}, teamBuffs: [{ side: 'blue', kind: 'baron', expiresTick: 4000, holders: ['B1'] }],
        killFeed: [{ tick: 100, killer: 'B1', victim: 'R1', assists: ['B2'] }],
        enemyRespawnTicks: { R1: 50 },
        structureFeed: [{ id: 'red-mid-outer', side: 'red', tick: 120 }],
        inhibitors: [{ id: 'red-mid-crystal', respawnTick: 6120 }],
      },
      intel: {
        camps: {
          'blue-gromp': { state: 'alive', hp: 1000, maxHp: 1000 },
          'blue-wolves': { state: 'respawning', respawnTick: 3000 },
          'red-raptors': { state: 'empty', lastSeenAliveTick: 500, firstSeenEmptyTick: 1200 },
          'red-krugs': { state: 'unknown', lastSeenAliveTick: null },
        },
        enemyCasts: { R1: [{ slot: 'SUMMONER_1', tick: 90, spell: 'flash' }] },
      },
    };
    expect(SenseSnapshotSchema.parse(pubAndIntel)).toStrictEqual(pubAndIntel);
    expect(SenseSnapshotSchema.safeParse({ ...pubAndIntel, public: { ...pubAndIntel.public!, epics: [{ kind: 'baron', status: 'alive', hp: 5000 }] } }).success).toBe(false);
    expect(SenseSnapshotSchema.safeParse({ ...pubAndIntel, public: { ...pubAndIntel.public!, killFeed: [{ tick: 100, killer: 'B1', victim: 'R1', assists: [], position }] } }).success).toBe(false);
    const event = { tick: 50, position, kind: 'epic_objective', monster: 'voidgrubs', creditedSide: 'blue', slayer: 'B2', stolen: false };
    expect(ReplayEventSchema.parse(event)).toStrictEqual(event);
  });

  it('can level a skill and swap either summoner independently of the main cast', () => {
    expect(SummonerSpellSchema.options).toEqual(['flash', 'smite', 'teleport', 'ignite', 'exhaust', 'cleanse', 'heal', 'barrier', 'ghost']);
    expect(TickActionSchema.parse({})).toStrictEqual({});
    for (const levelUpSkill of SKILL_SLOTS) for (const slot of ['SUMMONER_1', 'SUMMONER_2']) {
      const spellbookSwap = { slot, spell: 'ghost' };
      for (const action of [{ levelUpSkill }, { spellbookSwap }, { levelUpSkill, spellbookSwap, cast: { slot: 'Q' } }])
        expect(TickActionSchema.parse(action)).toStrictEqual(action);
    }
    for (const invalid of [{ levelUpSkill: 'AA' }, { spellbookSwap: { slot: 'Q', spell: 'ghost' } },
      { spellbookSwap: { slot: 'SUMMONER_1', spell: 'unknown' } }, { spellbookSwap: { slot: 'SUMMONER_2' } }])
      expect(TickActionSchema.safeParse(invalid).success).toBe(false);
  });
});
