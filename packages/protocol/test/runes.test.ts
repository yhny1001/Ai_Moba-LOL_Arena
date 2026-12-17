import { describe, expect, it } from 'vitest';
import {
  defaultRunePage, isLegalRunePage, KEYSTONE_CATALOG, KEYSTONE_IDS, KeystoneIdSchema, LEGACY_KEYSTONE_ALIASES,
  LockedDraftSchema, LOL_RUNES_PATCH, MINOR_RUNE_CATALOG, MINOR_RUNE_IDS, normalizeLegacyKeystone, resolveRunePage,
  RUNE_SUBSTITUTION_RULES, RUNE_TREE_LAYOUT, RUNE_TREES, RUNE_VALUES, RUNE_VALUES_PATCH, runeMilliAtLevel,
  runePageIssues, runePageRunes, RunePageSchema, RuneStatesSchema, SeatAssignmentSchema, SHARD_ROWS, SHARD_VALUES,
  substituteRunePage,
} from '../src/index.js';
import type { RunePage } from '../src/index.js';
import { lockedDraft } from './fixtures.js';

describe('V26.24 rune catalog and generated tables', () => {
  it('exposes patch 26.24, 17 keystones, 45 minor runes (62 total) and 9 shard slots', () => {
    expect(LOL_RUNES_PATCH).toBe('26.24');
    expect(RUNE_VALUES_PATCH).toBe('26.24');
    expect(KEYSTONE_IDS).toHaveLength(17);
    expect(MINOR_RUNE_IDS).toHaveLength(45);
    expect(KEYSTONE_IDS.length + MINOR_RUNE_IDS.length).toBe(62);
    expect(RUNE_TREES).toEqual(['precision', 'domination', 'sorcery', 'resolve', 'inspiration']);

    const seenMinor = new Set<string>();
    for (const tree of RUNE_TREES) {
      const layout = RUNE_TREE_LAYOUT[tree];
      expect(layout.keystones.length).toBeGreaterThanOrEqual(3);
      expect(layout.rows).toHaveLength(3);
      for (const [rowIdx, row] of layout.rows.entries()) {
        expect(row).toHaveLength(3);
        for (const id of row) {
          seenMinor.add(id);
          expect(MINOR_RUNE_CATALOG[id]).toMatchObject({ id, tree, row: rowIdx + 1 });
          expect(Object.isFrozen(MINOR_RUNE_CATALOG[id])).toBe(true);
          expect(RUNE_VALUES[id]).toBeDefined();
        }
      }
      for (const id of layout.keystones) {
        expect(KEYSTONE_CATALOG[id].tree).toBe(tree);
        expect(RUNE_VALUES[id]).toBeDefined();
      }
    }
    expect(seenMinor.size).toBe(45);
    expect(Object.keys(SHARD_ROWS)).toEqual(['offense', 'flex', 'defense']);
    expect(Object.values(SHARD_ROWS).flat()).toHaveLength(9);
    expect(Object.keys(SHARD_VALUES).sort()).toEqual([
      'defense_health', 'defense_health_scaling', 'defense_tenacity_slow_resist',
      'flex_adaptive_force', 'flex_health_scaling', 'flex_move_speed',
      'offense_ability_haste', 'offense_adaptive_force', 'offense_attack_speed',
    ]);
    expect(runeMilliAtLevel(RUNE_VALUES.press_the_attack.procDamageMilli, 1)).toBe(40000);
    expect(runeMilliAtLevel(RUNE_VALUES.press_the_attack.procDamageMilli, 99)).toBe(160000);
  });
});

describe('RunePage validation, defaults and legacy compatibility', () => {
  it('generates legal default rune pages for every keystone and role and resolves invalid pages back to defaults', () => {
    for (const keystone of KEYSTONE_IDS) {
      for (const role of ['top', 'jungle', 'mid', 'bot', 'support'] as const) {
        const page = defaultRunePage(keystone, role, { ranged: role === 'bot', magicDamage: role === 'mid' });
        expect(isLegalRunePage(page)).toBe(true);
        expect(RunePageSchema.parse(page)).toStrictEqual(page);
        expect(runePageRunes(page)).toHaveLength(6);
        expect(resolveRunePage(page, keystone, role)).toStrictEqual(page);
      }
    }
    const base = defaultRunePage('stormraiders_surge', 'mid');
    expect(resolveRunePage({ ...base, keystone: 'arcane_comet' }, 'stormraiders_surge', 'mid')).toStrictEqual(base);
    expect(resolveRunePage({ bad: true }, 'conqueror', 'top')).toStrictEqual(defaultRunePage('conqueror', 'top'));
  });

  it('rejects illegal tree, row, duplicate-row and shard combinations with explicit issues', () => {
    const valid = defaultRunePage('conqueror', 'top');
    const badCases: [Partial<RunePage>, RegExp][] = [
      [{ keystone: 'electrocute' }, /keystone: Keystone/],
      [{ primary: ['legend_alacrity', 'legend_haste', 'last_stand'] }, /primary\.0: Primary slot/],
      [{ secondaryTree: 'precision' }, /secondaryTree: Secondary path/],
      [{ secondary: ['conditioning', 'bone_plating'] }, /secondary: Secondary runes must come from different rows/],
      [{ secondary: ['manaflow_band', 'scorch'] }, /secondary\.0: Secondary rune must come from resolve/],
      [{ shards: ['health', 'adaptive_force', 'health_scaling'] as unknown as RunePage['shards'] }, /shards\.0: Shard 1/],
    ];
    for (const [patch, re] of badCases) {
      const candidate = { ...valid, ...patch };
      expect(isLegalRunePage(candidate)).toBe(false);
      expect(runePageIssues(candidate).map(i => `${i.path.join('.')}: ${i.message}`).join('; ')).toMatch(re);
      expect(RunePageSchema.safeParse(candidate).success).toBe(false);
    }
  });

  it('normalizes legacy phase_rush in schemas, SeatAssignment, LockedDraft and RuneStates', () => {
    expect(LEGACY_KEYSTONE_ALIASES).toEqual({ phase_rush: 'stormraiders_surge' });
    expect(normalizeLegacyKeystone('phase_rush')).toBe('stormraiders_surge');
    expect(KeystoneIdSchema.parse('phase_rush')).toBe('stormraiders_surge');

    const surgePage = defaultRunePage('stormraiders_surge', 'mid');
    const seat = SeatAssignmentSchema.parse({ championId: 'lux', summonerSpells: ['flash', 'cleanse'], keystone: 'phase_rush', runes: surgePage });
    expect(seat.keystone).toBe('stormraiders_surge');
    expect(seat.runes).toStrictEqual(surgePage);

    expect(SeatAssignmentSchema.safeParse({
      championId: 'lux', summonerSpells: ['flash', 'cleanse'], keystone: 'conqueror', runes: surgePage,
    }).success).toBe(false);

    const legacyDraft = lockedDraft();
    legacyDraft.assignments.B1 = { ...legacyDraft.assignments.B1, keystone: 'phase_rush' as never };
    const parsedDraft = LockedDraftSchema.parse(legacyDraft);
    expect(parsedDraft.assignments.B1.keystone).toBe('stormraiders_surge');

    const states = RuneStatesSchema.parse({
      conqueror: { stacks: 6, activeTicks: 100 },
      magical_footwear: { cooldownTicks: 500, value: 1 },
    });
    expect(states.magical_footwear?.value).toBe(1);
  });
});

describe('RUNE_SUBSTITUTION_RULES', () => {
  it('covers all 12 V26.06 substitution rules in order', () => {
    expect(RUNE_SUBSTITUTION_RULES).toHaveLength(12);
    const baseCtx = { championId: 'lux', hasMana: true, hasEnergy: false, hasImmobilize: true, hasFlash: true };

    const modePage: RunePage = {
      primaryTree: 'sorcery', keystone: 'summon_aery',
      primary: ['manaflow_band', 'transcendence', 'waterwalking'],
      secondaryTree: 'resolve', secondary: ['demolish', 'overgrowth'],
      shards: ['adaptive_force', 'adaptive_force', 'health_scaling'],
    };
    const modeSub = substituteRunePage(modePage, { ...baseCtx, modeHasRiver: false, modeHasStructures: false, modeHasWards: false });
    expect(modeSub.page.primary[2]).toBe('scorch');
    expect(modeSub.page.secondary[0]).toBe('font_of_life');

    const wardSub = substituteRunePage({
      primaryTree: 'domination', keystone: 'electrocute',
      primary: ['cheap_shot', 'sixth_sense', 'treasure_hunter'],
      secondaryTree: 'resolve', secondary: ['bone_plating', 'overgrowth'],
      shards: ['adaptive_force', 'adaptive_force', 'health_scaling'],
    }, { ...baseCtx, modeHasWards: false });
    expect(wardSub.page.primary[1]).toBe('grisly_mementos');

    const deepWardSub = substituteRunePage({
      primaryTree: 'domination', keystone: 'electrocute',
      primary: ['cheap_shot', 'deep_ward', 'treasure_hunter'],
      secondaryTree: 'resolve', secondary: ['bone_plating', 'overgrowth'],
      shards: ['adaptive_force', 'adaptive_force', 'health_scaling'],
    }, { ...baseCtx, modeHasWards: false });
    expect(deepWardSub.page.primary[1]).toBe('grisly_mementos');

    const resSub = substituteRunePage({
      primaryTree: 'sorcery', keystone: 'arcane_comet',
      primary: ['manaflow_band', 'transcendence', 'scorch'],
      secondaryTree: 'precision', secondary: ['presence_of_mind', 'coup_de_grace'],
      shards: ['adaptive_force', 'adaptive_force', 'health_scaling'],
    }, { ...baseCtx, championId: 'garen', hasMana: false, hasEnergy: false });
    expect(resSub.page.primary[0]).toBe('axiom_arcanist');
    expect(resSub.page.secondary[0]).toBe('triumph');

    const energySub = substituteRunePage({
      primaryTree: 'precision', keystone: 'conqueror',
      primary: ['presence_of_mind', 'legend_alacrity', 'coup_de_grace'],
      secondaryTree: 'sorcery', secondary: ['manaflow_band', 'scorch'],
      shards: ['adaptive_force', 'adaptive_force', 'health_scaling'],
    }, { ...baseCtx, championId: 'lee_sin', hasMana: false, hasEnergy: true });
    expect(energySub.page.primary[0]).toBe('presence_of_mind');
    expect(energySub.page.secondary[0]).toBe('axiom_arcanist');

    for (const ctx of [{ ...baseCtx, hasImmobilize: false }, { ...baseCtx, championId: 'yorick', hasImmobilize: true }]) {
      expect(substituteRunePage(defaultRunePage('aftershock', 'support'), ctx).page.keystone).toBe('grasp_of_the_undying');
      expect(substituteRunePage(defaultRunePage('glacial_augment', 'support'), ctx).page.keystone).toBe('first_strike');
    }

    const noFlash = substituteRunePage(defaultRunePage('glacial_augment', 'support'), { ...baseCtx, hasFlash: false });
    expect(noFlash.page.primary[0]).toBe('cash_back');

    const bel = substituteRunePage({
      ...defaultRunePage('hail_of_blades', 'jungle'),
      primary: ['sudden_impact', 'grisly_mementos', 'ultimate_hunter'],
    }, { ...baseCtx, championId: 'belveth' });
    expect(bel.page.primary[2]).toBe('relentless_hunter');

    const sam = substituteRunePage({
      ...defaultRunePage('hail_of_blades', 'bot'),
      primary: ['sudden_impact', 'grisly_mementos', 'ultimate_hunter'],
    }, { ...baseCtx, championId: 'samira' });
    expect(sam.page.primary[2]).toBe('treasure_hunter');

    for (const champ of ['elise', 'jayce', 'nidalee', 'zoe']) {
      const formSub = substituteRunePage({
        ...defaultRunePage('arcane_comet', 'mid'),
        primary: ['axiom_arcanist', 'transcendence', 'scorch'],
      }, { ...baseCtx, championId: champ });
      expect(formSub.page.primary[0]).toBe('nimbus_cloak');
    }
  });
});
