import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BLUE_SEATS, JUNGLE_PET_IDS, KEYSTONE_IDS, KeystoneIdSchema, LANE_ROLES, RED_SEATS, SIDES, defaultRunePage, isLegalRunePage, roleOf, seatsForSide,
} from '@arena/protocol';
import type { CoachPlaybook, KeystoneId, SeatAssignments, Side, SummonerSpell } from '@arena/protocol';
import {
  CHAMPION_CATALOG, LOL_CATALOG, assignTeamLineup, generateHeuristicPlaybook, getChampionRoleTier, lockDraft,
  recommendJunglePet, recommendKeystone, recommendRunePage, recommendSummonerSpells, requireChampionBySlug, requireLolChampion,
} from '../src/index.js';
import { prefix, sealed } from './draft-fixtures.js';

describe('S16 pregame loadouts', () => {
  it('covers every keystone on the 166 primary picks and every pet on primary jungle picks', () => {
    expect(LOL_CATALOG).toHaveLength(166);
    const runes = new Set<KeystoneId>(), pets = new Set<string>();
    for (const hero of LOL_CATALOG) {
      const role = LANE_ROLES.find(lane => getChampionRoleTier(hero.slug, lane) === 'primary');
      expect(role, hero.slug).toBeDefined();
      runes.add(KeystoneIdSchema.parse(recommendKeystone(role!, hero)));
      if (role === 'jungle') pets.add(recommendJunglePet(hero));
    }
    expect(runes).toEqual(new Set(KEYSTONE_IDS));
    expect(pets).toEqual(new Set(JUNGLE_PET_IDS));
  });

  it('matches signature kits and uses role and class for heroes without a signature', () => {
    for (const [role, rune, champions] of [
      ['mid', 'unsealed_spellbook', ['twisted_fate']], ['support', 'glacial_augment', ['blitzcrank', 'bard']],
      ['bot', 'first_strike', ['ezreal', 'corki']], ['top', 'first_strike', ['rumble']],
      ['support', 'hail_of_blades', ['pyke']], ['bot', 'hail_of_blades', ['kai_sa']],
      ['jungle', 'dark_harvest', ['kha_zix', 'nidalee']], ['bot', 'dark_harvest', ['miss_fortune']],
      ['support', 'guardian', ['braum', 'thresh', 'rakan', 'renata_glasc']],
    ] as const) for (const slug of champions)
      expect(recommendKeystone(role, requireLolChampion(slug)), slug).toBe(rune);

    const tank = requireChampionBySlug('qwen_bastion');
    for (const hero of [tank, { ...tank, slug: 'unlisted_tank', lolPatch: '16.23.1' }]) {
      expect(recommendKeystone('top', hero)).toBe('grasp_of_the_undying');
      expect(recommendKeystone('support', hero)).toBe('aftershock');
      expect(recommendJunglePet(hero)).toBe('mosstomper');
    }
    expect(recommendKeystone('mid', requireChampionBySlug('opus_arbiter'))).toBe('arcane_comet');
    expect(recommendJunglePet(requireChampionBySlug('haiku_wind'))).toBe('gustwalker');
    expect(recommendJunglePet(requireChampionBySlug('sonnet_weaver'))).toBe('scorchclaw');
  });

  it('recommends a legal V26.24 rune page for every primary pick, replacing Phase Rush signatures', () => {
    for (const hero of LOL_CATALOG) {
      const role = LANE_ROLES.find(lane => getChampionRoleTier(hero.slug, lane) === 'primary')!;
      const page = recommendRunePage(role, hero);
      expect(isLegalRunePage(page), hero.slug).toBe(true);
      expect(page.keystone).toBe(recommendKeystone(role, hero));
    }
    expect(recommendKeystone('mid', requireLolChampion('cassiopeia'))).toBe('deathfire_touch');
    for (const slug of ['ryze', 'gragas', 'hecarim']) expect(recommendKeystone('jungle', requireLolChampion(slug)), slug).toBe('stormraiders_surge');
    expect(recommendRunePage('bot', requireLolChampion('jinx')).shards[0]).toBe('attack_speed');
    expect(recommendRunePage('mid', requireLolChampion('cassiopeia')).shards[0]).toBe('adaptive_force');
    expect(recommendRunePage('top', requireLolChampion('darius'), 'grasp_of_the_undying')).toMatchObject({ primaryTree: 'resolve', keystone: 'grasp_of_the_undying' });
  });

  it('distinguishes control, mobility and dueling junglers, including flex picks', () => {
    for (const [pet, champions] of [
      ['mosstomper', ['amumu', 'sejuani', 'skarner', 'zac', 'gragas', 'poppy']],
      ['gustwalker', ['hecarim', 'lillia', 'kayn', 'nidalee', 'kha_zix', 'talon', 'zed', 'ekko', 'graves', 'kindred']],
      ['scorchclaw', ['lee_sin', 'vi', 'xin_zhao', 'jarvan_iv', 'diana', 'elise']],
    ] as const) for (const slug of champions) expect(recommendJunglePet(requireLolChampion(slug)), slug).toBe(pet);
  });

  it('pairs Ghost with Smite for Hecarim and keeps Cleanse available to mobile carries facing heavy control', () => {
    for (const [role, champions] of [
      ['top', ['darius', 'tryndamere', 'nasus', 'garen', 'mordekaiser']],
      ['mid', ['cassiopeia', 'ryze']], ['bot', ['zeri', 'sivir', 'jinx']],
    ] as const) for (const slug of champions) {
      const hero = requireLolChampion(slug);
      expect(recommendSummonerSpells(role, hero)).toStrictEqual(['flash', 'ghost']);
      expect(recommendSummonerSpells(role, hero, true)).toStrictEqual(['flash', role === 'top' ? 'ghost' : 'cleanse']);
    }
    for (const hero of LOL_CATALOG) for (const heavy of [false, true]) {
      expect(recommendSummonerSpells('jungle', hero, heavy), hero.slug)
        .toStrictEqual([hero.slug === 'hecarim' ? 'ghost' : 'flash', 'smite']);
    }
    const legacy = { ...requireChampionBySlug('haiku_wind'), slug: 'hecarim' };
    expect(recommendSummonerSpells('jungle', legacy)).toStrictEqual(['flash', 'smite']);
  });

  it('carries the locked choices into each S16 directive, including manual choices and older saved drafts', () => {
    const catalog = [...LOL_CATALOG, ...CHAMPION_CATALOG];
    const draft = sealed(['darius', 'hecarim', 'twisted_fate', 'zeri', 'bard'],
      ['qwen_bastion', 'haiku_wind', 'ryze', 'jinx', 'kimi_moon'], catalog);
    expect(draft.assignments.B2).toStrictEqual({
      championId: 'hecarim', summonerSpells: ['ghost', 'smite'], keystone: 'stormraiders_surge', junglePet: 'gustwalker',
      runes: recommendRunePage('jungle', requireLolChampion('hecarim'), 'stormraiders_surge'),
    });
    expect(draft.assignments.B2.runes).toMatchObject({ primaryTree: 'sorcery', keystone: 'stormraiders_surge', secondaryTree: 'domination' });
    for (const side of SIDES) {
      const book = generateHeuristicPlaybook(side, draft, catalog);
      for (const seat of seatsForSide(side)) {
        const entry = draft.assignments[seat], hero = requireChampionBySlug(entry.championId, catalog), role = roleOf(seat);
        const directive = book.seatDirectives[seat]!;
        expect(Object.hasOwn(entry, 'keystone')).toBe(!!hero.lolPatch);
        expect(Object.hasOwn(entry, 'junglePet')).toBe(!!hero.lolPatch && role === 'jungle');
        expect(Object.hasOwn(entry, 'runes')).toBe(!!hero.lolPatch);
        if (hero.lolPatch) expect(entry.keystone).toBe(recommendKeystone(role, hero));
        if (hero.lolPatch) expect(entry.runes).toStrictEqual(recommendRunePage(role, hero));
        if (hero.lolPatch && role === 'jungle') expect(entry.junglePet).toBe(recommendJunglePet(hero));
        for (const key of ['keystone', 'junglePet', 'runes'] as const) {
          expect(Object.hasOwn(directive, key)).toBe(Object.hasOwn(entry, key));
          expect(directive[key]).toStrictEqual(entry[key]);
        }
      }
    }
    const withoutRunes = <T extends { runes?: unknown }>(entry: T): Omit<T, 'runes'> =>
      Object.fromEntries(Object.entries(entry).filter(([key]) => key !== 'runes')) as Omit<T, 'runes'>;
    const b2 = withoutRunes(draft.assignments.B2), r2 = withoutRunes(draft.assignments.R2);
    const custom = lockDraft(draft, { catalog, assignments: {
      ...draft.assignments,
      B2: { ...b2, keystone: 'guardian', junglePet: 'mosstomper', runes: defaultRunePage('guardian', 'jungle') },
      B3: { championId: 'twisted_fate', summonerSpells: ['flash', 'teleport'] },
      R2: { ...r2, keystone: 'first_strike', junglePet: 'scorchclaw' },
    } });
    expect(() => lockDraft(draft, { catalog, assignments: { ...draft.assignments, B2: { ...draft.assignments.B2, keystone: 'guardian' } } }))
      .toThrow(/Rune page keystone must match/);
    const blue = generateHeuristicPlaybook('blue', custom, catalog), red = generateHeuristicPlaybook('red', custom, catalog);
    expect(blue.seatDirectives.B2).toMatchObject({ keystone: 'guardian', junglePet: 'mosstomper', runes: { keystone: 'guardian', primaryTree: 'resolve' } });
    expect(red.seatDirectives.R2).not.toHaveProperty('runes');
    for (const key of ['keystone', 'junglePet', 'runes']) {
      expect(blue.seatDirectives.B3).not.toHaveProperty(key);
      expect(red.seatDirectives.R2).not.toHaveProperty(key);
    }
  });

  it('encodes Shen and Galio taunts, Lulu polymorph and Skarner suppression on their original primitives', () => {
    expect(requireLolChampion('shen').kit.E.primitives).toMatchObject([
      { id: 'P07', control: { kind: 'taunt', durationTicks: 30 } }, { id: 'P12', controlKind: 'taunt', rootTicks: 30 },
    ]);
    expect(requireLolChampion('galio').kit.W.primitives).toMatchObject([
      { id: 'P06', control: { kind: 'taunt', durationTicks: 30 } }, { id: 'P21' },
    ]);
    expect(requireLolChampion('lulu').kit.W.primitives).toMatchObject([
      { id: 'P12', controlKind: 'polymorph', rootTicks: 24 }, { id: 'P18' },
    ]);
    expect(requireLolChampion('skarner').kit.R.primitives).toMatchObject([
      { id: 'P21', control: { kind: 'suppress', durationTicks: 30 }, knockupTicks: 0 },
    ]);
  });
});

describe('pre-S16 loadout compatibility', () => {
  // Captured from all 64 champions before extending the loadout contracts.
  const baseline: {
    spellGroups: { champions: string[]; standard: SummonerSpell[]; heavyControl: SummonerSpell[] }[];
    drafts: { assignments: SeatAssignments; playbooks: Record<Side, CoachPlaybook> }[];
  } = JSON.parse(readFileSync(new URL('./legacy-loadouts.fixture.json', import.meta.url), 'utf8'));
  const champions = CHAMPION_CATALOG.map(h => h.slug).sort();

  it('preserves every summoner pair on all five lanes with and without heavy control', () => {
    expect(baseline.spellGroups.flatMap(g => g.champions).sort()).toEqual(champions);
    for (const group of baseline.spellGroups) for (const slug of group.champions) {
      const hero = requireChampionBySlug(slug);
      for (const [i, role] of LANE_ROLES.entries()) {
        expect(recommendSummonerSpells(role, hero), slug).toStrictEqual(['flash', group.standard[i]]);
        expect(recommendSummonerSpells(role, hero, true), slug).toStrictEqual(['flash', group.heavyControl[i]]);
      }
    }
  });

  it('matches every key and value in the original lineups and playbooks across the full roster', () => {
    const seen = new Set<string>();
    for (const { assignments, playbooks } of baseline.drafts) {
      const blue = BLUE_SEATS.map(seat => assignments[seat].championId), red = RED_SEATS.map(seat => assignments[seat].championId);
      for (const slug of [...blue, ...red]) seen.add(slug);
      const actual = {
        ...assignTeamLineup('blue', blue, CHAMPION_CATALOG, {}, red),
        ...assignTeamLineup('red', red, CHAMPION_CATALOG, {}, blue),
      };
      expect(actual).toStrictEqual(assignments);
      const draft = lockDraft(prefix(blue, red));
      expect(draft.assignments).toStrictEqual(assignments);
      for (const side of SIDES) expect(generateHeuristicPlaybook(side, draft)).toStrictEqual(playbooks[side]);
    }
    expect([...seen].sort()).toEqual(champions);
  });
});
