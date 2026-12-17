import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  CHAMPION_CLASS_COUNTS, ChampionCatalogSchema, ChampionClassSchema, ChampionSpecSchema, CoachPlaybookSchema,
  DRAFT_STEPS, DraftStateSchema, ELIXIR_ITEM_IDS, ElixirItemIdSchema, exclusiveGroupsForItem, EXPRESSIONS,
  ExpressionSchema, FAMILIES, FAMILY_IDS, FamilySpecSchema, FearlessHistorySchema, getFearlessLockedPool, HeroKitMetadataSchema,
  isElixirItem, isPotionItem, isQuestUpgradeItem, ITEM_CATALOG, ITEM_IDS, ItemActiveSchema, ItemCatalogSchema,
  ItemSpecSchema, LANE_ROLES, LockedDraftSchema, LOL_S16_ITEM_IDS, LOL_S16_ITEM_OVERRIDES, POTION_ITEM_IDS,
  RED_SEATS, RejectedShopOpSchema, resolveItemSpec, roleOf, SEAT_IDS, SeatIdSchema, ShopRejectReasonSchema, sideOf, SkillPrimitiveSpecSchema,
} from '../src/index.js';
import type { ElixirItemId, PotionItemId, SeatId, SkillPrimitiveSpec } from '../src/index.js';
import { champion, kit, lockedDraft, playbook, primitives, priorPicks } from './fixtures.js';

it('defines ten distinct default slots, role order, full palettes and all six expressions', () => {
  expect(FAMILY_IDS.map(id => FAMILIES[id].defaultSeat)).toEqual(SEAT_IDS);
  expect(RED_SEATS.map(roleOf)).toEqual(LANE_ROLES);
  expect(RED_SEATS.map(sideOf)).toEqual(Array(5).fill('red'));
  for (const id of FAMILY_IDS) expect(FamilySpecSchema.safeParse(FAMILIES[id]).success).toBe(true);
  expect(FAMILIES.dpsk.displayName).toBe('DeepSeek');
  expect(FamilySpecSchema.safeParse({ ...FAMILIES.kimi, palette: { ...FAMILIES.kimi.palette, primary: 'silver' } }).success).toBe(false);
  expect(EXPRESSIONS.filter(e => ExpressionSchema.safeParse(e).success)).toEqual(['normal', 'think', 'smug', 'shock', 'angry', 'cry']);
  expect(ExpressionSchema.safeParse('happy').success).toBe(false);
  expect(SeatIdSchema.safeParse('R6').success).toBe(false);
  expectTypeOf<SeatId>().toEqualTypeOf<typeof SEAT_IDS[number]>();
});

describe('hero primitives and catalog', () => {
  it.each(primitives)('$id $kind requires its own payload and rejects unrelated geometry', primitive => {
    expect(SkillPrimitiveSpecSchema.parse(primitive)).toEqual(primitive);
    for (const invalid of [{ ...primitive, id: 'P00' }, { ...primitive, radius: -1 }, { ...primitive, inventedField: 10 }])
      expect(SkillPrimitiveSpecSchema.safeParse(invalid).success).toBe(false);
  });
  it('preserves the correlation between ID, kind and physical parameters', () => {
    expect(primitives.map(p => p.id)).toEqual(Array.from({ length: 19 }, (_, i) => 'P' + String(i + 1).padStart(2, '0')));
    type Hook = Extract<SkillPrimitiveSpec, { id: 'P03' }>;
    expectTypeOf<Hook['kind']>().toEqualTypeOf<'HOOK_DISPLACE'>();
    expectTypeOf<Hook['blockedByMinions']>().toEqualTypeOf<true>();
    for (const invalid of [
      { ...primitives[0], blockedByMinions: false }, { ...primitives[1], blockedByMinions: true },
      { ...primitives[2], id: 'P01' }, { ...primitives[3], detonationTicks: 61 }, { ...primitives[4], innerRadius: 151 },
      { ...primitives[10], minChargeTicks: 29, maxChargeTicks: 12 }, { ...primitives[12], durationTicks: 0 },
      { ...primitives[15], effect: { kind: 'beam', width: 50 } },
    ]) expect(SkillPrimitiveSpecSchema.safeParse(invalid).success).toBe(false);
    expect(SkillPrimitiveSpecSchema.safeParse({ ...primitives[9], deployable: { kind: 'ward', visionRadius: 600, revealsStealth: true } }).success).toBe(true);
  });
  it('requires a passive, executable geometry, five basic ranks and three ultimate ranks', () => {
    expect(HeroKitMetadataSchema.parse(kit)).toEqual(kit);
    for (const invalid of [{ ...kit, passive: undefined }, { ...kit, R: kit.Q },
      { ...kit, Q: { ...kit.Q, manaCostByRank: [30], primitives: [] } }])
      expect(HeroKitMetadataSchema.safeParse(invalid).success).toBe(false);
  });
  it('requires 64 unique champions, prototypes and weapons within the six class quotas and 1000-point budget', () => {
    const heroes = ChampionClassSchema.options.flatMap(role => Array.from({ length: CHAMPION_CLASS_COUNTS[role] }, (_, i) => {
      const slug = role.toLowerCase() + '_' + i;
      return { ...champion, class: role, slug, weaponId: slug, prototype: { ...champion.prototype, modelId: 'test/' + slug } };
    }));
    expect(ChampionCatalogSchema.parse(heroes)).toHaveLength(64);
    for (const invalid of [heroes.slice(1), [...heroes.slice(1), heroes[1]], [{ ...heroes[0], class: 'Tank' }, ...heroes.slice(1)]])
      expect(ChampionCatalogSchema.safeParse(invalid).success).toBe(false);
    expect(ChampionSpecSchema.safeParse({ ...champion, powerBudget: 1001 }).success).toBe(false);
    expect(ChampionSpecSchema.safeParse({ ...champion, prototype: { ...champion.prototype, modelId: 'missing_vendor' } }).success).toBe(false);
  });
});

describe('item wire catalog', () => {
  it('reads historical item catalogs and exposes the full S16 store alongside frozen legacy IDs', () => {
    const historical = Object.fromEntries(ITEM_IDS.map(id => [id, ITEM_CATALOG[id]]));
    expect(ITEM_IDS).toHaveLength(60);
    expect(ItemCatalogSchema.parse(historical)).toEqual(historical);
    expect(LOL_S16_ITEM_IDS.slice(0, ITEM_IDS.length)).toEqual(ITEM_IDS);
    expect(LOL_S16_ITEM_IDS).toHaveLength(169);
    const priorS16 = Object.fromEntries(LOL_S16_ITEM_IDS.slice(0, 162).map(id => [id, ITEM_CATALOG[id]]));
    expect(ItemCatalogSchema.parse(priorS16)).toStrictEqual(priorS16);
    for (const [id, gold, stats] of [
      ['dorans_blade', 450, { health: 80, attackDamage: 10, lifeStealBps: 250 }],
      ['dorans_ring', 400, { health: 90, abilityPower: 18, manaRegen: 1 }],
      ['dorans_shield', 450, { health: 110, healthRegen: 1 }],
    ] as const) {
      expect(resolveItemSpec(id, true)).toMatchObject({ id, tier: 'basic', gold, recipe: [], stats });
      expect(resolveItemSpec(id)).toBe(ITEM_CATALOG[id]);
    }
    expect(resolveItemSpec('lost_chapter', true).uniquePassives).toContain('enlighten');
    expect(resolveItemSpec('lost_chapter', false).uniquePassives).toEqual([]);
    expect(exclusiveGroupsForItem('seraphs_embrace')).toEqual(['lifeline', 'tear']);
    expect(exclusiveGroupsForItem('lich_bane')).toEqual(['spellblade']);
    expect(exclusiveGroupsForItem('ravenous_hydra')).toEqual(['hydra']);
    expect(exclusiveGroupsForItem('terminus')).toEqual(['last_whisper']);
    expect(exclusiveGroupsForItem('cryptbloom')).toEqual(['blight']);
    expect(exclusiveGroupsForItem('hollow_radiance')).toEqual(['immolate']);
  });
  it('classifies just the two mutually exclusive potions and three level-locked elixirs', () => {
    expect(POTION_ITEM_IDS).toEqual(['health_potion', 'refillable_potion']);
    expect(ELIXIR_ITEM_IDS).toEqual(['elixir_of_iron', 'elixir_of_sorcery', 'elixir_of_wrath']);
    expect(Object.isFrozen(POTION_ITEM_IDS) && Object.isFrozen(ELIXIR_ITEM_IDS)).toBe(true);
    expect(LOL_S16_ITEM_IDS.filter(isPotionItem)).toEqual(POTION_ITEM_IDS);
    expect(LOL_S16_ITEM_IDS.filter(isElixirItem)).toEqual(ELIXIR_ITEM_IDS);
    expectTypeOf(LOL_S16_ITEM_IDS.filter(isPotionItem)).toEqualTypeOf<PotionItemId[]>();
    expectTypeOf(LOL_S16_ITEM_IDS.filter(isElixirItem)).toEqualTypeOf<ElixirItemId[]>();
    const basic = { tier: 'basic', stats: {}, recipe: [], uniquePassives: [] };
    for (const [id, name, gold, kind, heal, durationTicks] of [
      ['health_potion', '生命药水', 50, 'consume_health_potion', 120, 300],
      ['refillable_potion', '复用型药水', 150, 'consume_refillable_potion', 100, 240],
    ] as const) {
      const active = { kind, cooldownTicks: 20, heal, durationTicks };
      expect(resolveItemSpec(id, true)).toStrictEqual({ ...basic, id, name, gold, active });
      expect(exclusiveGroupsForItem(id)).toEqual(['potion']);
      for (const invalid of [{ heal: 0 }, { durationTicks: 0 }, { cooldownTicks: 0 }])
        expect(ItemActiveSchema.safeParse({ ...active, ...invalid }).success).toBe(false);
    }
    for (const [id, name] of [
      ['elixir_of_iron', '钢铁合剂'], ['elixir_of_sorcery', '巫术合剂'], ['elixir_of_wrath', '愤怒合剂'],
    ] as const) {
      const active = { kind: 'consume_elixir', cooldownTicks: 20, elixir: id, durationTicks: 3600 };
      expect(resolveItemSpec(id, true)).toStrictEqual({ ...basic, id, name, gold: 500, active });
      expect(exclusiveGroupsForItem(id)).toEqual([]);
      expect(ElixirItemIdSchema.parse(id)).toBe(id);
      const rejection = { tick: 1, itemId: id, reason: 'level_locked' };
      expect(RejectedShopOpSchema.parse(rejection)).toStrictEqual(rejection);
    }
    expect(ShopRejectReasonSchema.parse('level_locked')).toBe('level_locked');
    for (const invalid of [{ elixir: 'health_potion' }, { durationTicks: 0 }, { heal: 5 }])
      expect(ItemActiveSchema.safeParse({ ...ITEM_CATALOG.elixir_of_iron.active, ...invalid }).success).toBe(false);
  });
  it('replaces the full stat block only when resolving an S16 override', () => {
    for (const id of LOL_S16_ITEM_IDS) expect(resolveItemSpec(id, false)).toBe(ITEM_CATALOG[id]);
    for (const [id, gold, stats] of [
      ['infinity_edge', 3500, { attackDamage: 75, critChanceBps: 2500 }], ['deathcap', 3500, { abilityPower: 130 }],
      ['zhonya_hourglass', 3250, { abilityPower: 105, armor: 50 }], ['void_staff', 3000, { abilityPower: 95, magicPenBps: 4000 }],
      ['trinity_force', 3333, { health: 333, attackDamage: 36, attackSpeedBps: 3000, abilityHaste: 15 }],
      ['berserker_greaves', 1100, { moveSpeed: 23, attackSpeedBps: 3000 }], ['sorcerer_shoes', 1100, { moveSpeed: 23, magicPen: 12 }],
      ['lucidity_boots', 900, { moveSpeed: 23, abilityHaste: 15 }], ['plated_steelcaps', 1200, { moveSpeed: 23, armor: 25 }],
      ['mercury_treads', 1250, { moveSpeed: 23, magicResist: 20 }],
      ['lord_dominiks_regards', 3300, { attackDamage: 35, armorPenBps: 3500, critChanceBps: 2500 }],
      ['mortal_reminder', 3000, { attackDamage: 35, armorPenBps: 3000, critChanceBps: 2500 }],
    ] as const) {
      const item = resolveItemSpec(id, true);
      expect(item).toBe(LOL_S16_ITEM_OVERRIDES[id]);
      expect(item).toEqual({ ...ITEM_CATALOG[id], gold, stats });
      expect(ItemSpecSchema.parse(item)).toEqual(item);
    }
    expect(ITEM_CATALOG.infinity_edge).toMatchObject({ gold: 3400, stats: { attackDamage: 70 } });
    expect(resolveItemSpec('long_sword', true)).toBe(ITEM_CATALOG.long_sword);
  });
  it('retains all legacy counts and validates every S16 item recipe, stat floor, boot tier and active', () => {
    const legacy = ITEM_IDS.map(id => ITEM_CATALOG[id]);
    const items = Object.values(ITEM_CATALOG);
    expect(ItemCatalogSchema.parse(ITEM_CATALOG)).toEqual(ITEM_CATALOG);
    expect(legacy.filter(i => i.tier === 'finished')).toHaveLength(31);
    expect(legacy.filter(i => i.tier === 'boots')).toHaveLength(5);
    expect(legacy.filter(i => i.active).map(i => i.active?.kind).sort()).toEqual([
      'gargoyle_fortify', 'ghostblade_haste', 'locket_shield', 'redemption_heal', 'zhonya_stasis',
    ]);
    expect(items.filter(i => i.tier === 'finished').length).toBeGreaterThanOrEqual(110);
    expect(items.filter(i => i.tier === 'boots')).toHaveLength(6);
    expect(items.filter(i => i.active)).toHaveLength(24);
    expect(ITEM_CATALOG.zhonya_hourglass.active).toMatchObject({ kind: 'zhonya_stasis', durationTicks: 50 });
    expect(items.flatMap(i => i.uniquePassives)).toEqual(expect.arrayContaining([
      'grievous_wounds', 'lifeline', 'spellblade', 'crit_amp', 'last_whisper', 'void_pen', 'focus_minion', 'shield_reaver',
    ]));
    expect(ITEM_CATALOG.pickaxe.recipe).toEqual(['long_sword', 'long_sword']);
    const legacySet = new Set<string>(ITEM_IDS);
    for (const item of items) {
      expect(item.recipe.reduce((sum, id) => sum + ITEM_CATALOG[id].gold, 0)).toBeLessThanOrEqual(item.gold);
      for (const key of new Set(item.recipe.flatMap(id => Object.keys(ITEM_CATALOG[id].stats)))) {
        const stat = key as keyof typeof item.stats;
        const values = item.recipe.map(id => ITEM_CATALOG[id].stats[stat] ?? 0);
        const floor = ['moveSpeed','armorPenBps','magicPenBps'].includes(stat) ? Math.max(...values) : values.reduce((a,b) => a+b,0);
        expect(item.stats[stat] ?? 0, item.id+' '+stat).toBeGreaterThanOrEqual(floor);
      }
      if (item.tier === 'finished') {
        const fee = item.gold - item.recipe.reduce((sum,id) => sum+ITEM_CATALOG[id].gold,0);
        if (legacySet.has(item.id)) {
          expect(fee, item.id).toBeGreaterThanOrEqual(400); expect(fee, item.id).toBeLessThanOrEqual(900);
        } else if (isQuestUpgradeItem(item.id)) {
          expect(fee, item.id).toBe(0);
        } else {
          expect(fee, item.id).toBeGreaterThanOrEqual(100); expect(fee, item.id).toBeLessThanOrEqual(1300);
        }
        // Every legendary item must carry at least one unique passive or active (no empty stat sticks).
        expect(item.uniquePassives.length + (item.active ? 1 : 0), item.id).toBeGreaterThan(0);
      }
      if (item.tier !== 'basic') expect(item.recipe.length).toBeGreaterThan(0);
    }
  });
  it('rejects unknown IDs, invalid active parameters, dangling/cyclic recipes and negative combine fees', () => {
    for (const invalid of [{ ...ITEM_CATALOG.locket, id: 'custom' }, { ...ITEM_CATALOG.locket, recipe: ['unlisted'] },
      { ...ITEM_CATALOG.locket, stats: { movement: 20 } }, { ...ITEM_CATALOG.locket, uniquePassives: ['lifeline', 'lifeline'] },
      { ...ITEM_CATALOG.locket, active: { kind: 'locket_shield', cooldownTicks: -1 } }])
      expect(ItemSpecSchema.safeParse(invalid).success).toBe(false);
    for (const patch of [{ recipe: ['pickaxe'] }, { gold: 200 }, { id: 'dagger' }])
      expect(ItemCatalogSchema.safeParse({ ...ITEM_CATALOG, pickaxe: { ...ITEM_CATALOG.pickaxe, ...patch } }).success).toBe(false);
    expect(ItemCatalogSchema.safeParse(Object.fromEntries(ITEM_IDS.slice(1).map(id => [id, ITEM_CATALOG[id]]))).success).toBe(false);
  });
});

describe('two-round draft and sealed assignments', () => {
  it('uses the documented order, including the red last counterpick', () => {
    expect(DRAFT_STEPS.map(s => [s.round, s.action, s.side[0]].join(' '))).toEqual([
      '1 ban b', '1 ban r', '1 ban b', '1 ban r', '1 ban b', '1 ban r',
      '1 pick b', '1 pick r', '1 pick r', '1 pick b', '1 pick b', '1 pick r',
      '2 ban r', '2 ban b', '2 ban r', '2 ban b', '2 pick r', '2 pick b', '2 pick b', '2 pick r',
    ]);
    const draft = lockedDraft();
    expect(LockedDraftSchema.parse(draft)).toEqual(draft);
    const swapped = { ...draft.assignments, B1: draft.assignments.B5, B5: draft.assignments.B1 };
    expect(LockedDraftSchema.safeParse({ ...draft, assignments: swapped }).success).toBe(true);
    const prefix = { gameNumber: 1, history: [], selections: draft.selections.slice(0, 8) };
    expect(DraftStateSchema.parse(prefix).fearlessDraft).toBe(true);
    for (const invalid of [
      { ...prefix, selections: [draft.selections[1]] },
      { ...prefix, selections: [draft.selections[0], { ...draft.selections[1], championId: draft.selections[0]!.championId }] },
    ]) expect(DraftStateSchema.safeParse(invalid).success).toBe(false);
    expect(LockedDraftSchema.safeParse({ ...draft, selections: draft.selections.slice(0, -1) }).success).toBe(false);
    for (const invalid of [{ ...swapped, B1: swapped.R1 }, { ...swapped, B1: swapped.B2 }, { ...swapped, R5: undefined },
      { ...swapped, R5: { ...swapped.R5, summonerSpells: ['smite', 'smite'] } }])
      expect(LockedDraftSchema.safeParse({ ...draft, assignments: invalid }).success).toBe(false);
  });
  it('locks picks from both teams in earlier games and honors the Fearless switch', () => {
    const history = FearlessHistorySchema.parse([priorPicks]);
    const pool = getFearlessLockedPool(history);
    expect(pool.size).toBe(10);
    expect(getFearlessLockedPool(history, false).size).toBe(0);
    const draft = lockedDraft(), old = history[0]!.picks.red[4];
    const selections = draft.selections.slice(0, 7).map(s => s.action === 'pick' ? { ...s, championId: old } : s);
    const state = { history, gameNumber: 2, selections };
    expect(DraftStateSchema.safeParse(state).success).toBe(false);
    expect(DraftStateSchema.safeParse({ ...state, fearlessDraft: false }).success).toBe(true);
    expect(DraftStateSchema.safeParse({ ...state, gameNumber: 3 }).success).toBe(false);
    expect(DraftStateSchema.safeParse({ gameNumber: 3, selections: [], history: [priorPicks, { ...priorPicks, gameNumber: 2 }] }).success).toBe(false);
  });
  it('requires one directive per ally and focus targets on the other side', () => {
    const book = playbook('blue');
    expect(CoachPlaybookSchema.parse(book)).toEqual(book);
    for (const invalid of [{ ...book, priorityTargets: ['B1'] }, { ...book, priorityTargets: ['R4', 'R4'] },
      { ...book, seatDirectives: { B1: book.seatDirectives.B1 } }, { ...book, weakSide: 'top' },
      { ...book, seatDirectives: { ...book.seatDirectives, R4: book.seatDirectives.B1 } }])
      expect(CoachPlaybookSchema.safeParse(invalid).success).toBe(false);
  });
});
