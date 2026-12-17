import { describe, expect, it } from 'vitest';
import {
  CoachPlaybookSchema, DRAFT_STEPS, DraftStateSchema, FearlessHistorySchema, LockedDraftSchema, SIDES,
  getFearlessLockedPool, seatsForSide, sideOf,
} from '@arena/protocol';
import type { FearlessHistory, SeatId } from '@arena/protocol';
import {
  CHAMPION_CATALOG, HeuristicDraftCoach, appendCompletedGameToFearlessHistory, applyDraftSelection, createDraftState,
  generateHeuristicPlaybook, getLegalDraftCandidates, requireChampionBySlug, runHeuristicDraft,
} from '../src/index.js';
import { blueFive, prefix, redFive, sealed } from './draft-fixtures.js';

describe('offline BO5 coach', () => {
  it('finishes all five Fearless games, even with forty globally locked heroes in game five', () => {
    let history: FearlessHistory = [];
    const allPicks = new Set<string>();
    for (let gameNumber = 1; gameNumber <= 5; gameNumber++) {
      let state = createDraftState({ history, gameNumber, fearlessDraft: true });
      const priorPicks = getFearlessLockedPool(history);
      expect(priorPicks.size).toBe((gameNumber - 1) * 10);
      expect(getLegalDraftCandidates(state)).toHaveLength(64 - priorPicks.size);
      const { lockedDraft, playbooks } = runHeuristicDraft({ history, gameNumber, fearlessDraft: true });
      expect(LockedDraftSchema.parse(lockedDraft)).toEqual(lockedDraft);
      expect(lockedDraft.selections.map(({ step, round, action, side }) => ({ step, round, action, side }))).toEqual(DRAFT_STEPS);
      for (const s of lockedDraft.selections) {
        expect(getLegalDraftCandidates(state).some(h => h.slug === s.championId)).toBe(true);
        expect(priorPicks.has(s.championId)).toBe(false);
        state = applyDraftSelection(state, s.championId);
        if (s.action === 'pick') allPicks.add(s.championId);
      }
      expect(DraftStateSchema.parse(state).selections).toEqual(lockedDraft.selections);
      expect(allPicks.size).toBe(gameNumber * 10);
      for (const side of SIDES) {
        const seats = seatsForSide(side), book = playbooks[side];
        const team = seats.map(id => requireChampionBySlug(lockedDraft.assignments[id].championId));
        expect(['Fighter', 'Tank']).toContain(team[0]!.class);
        expect(['Fighter', 'Assassin', 'Tank']).toContain(team[1]!.class);
        expect(['Mage', 'Assassin']).toContain(team[2]!.class);
        expect(team[3]!.class).toBe('Marksman');
        expect(['Support', 'Tank']).toContain(team[4]!.class);
        expect(new Set(team.map(h => h.powerSpike === 'balanced' ? 'mid' : h.powerSpike))).toEqual(new Set(['early', 'mid', 'late']));
        expect(lockedDraft.assignments[seats[1]].summonerSpells).toContain('smite');
        expect(CoachPlaybookSchema.parse(book)).toEqual(book);
        expect(book.weakSide).not.toBe(book.strongSide);
        expect(book.priorityTargets).toHaveLength(5);
        expect(book.priorityTargets.every(id => sideOf(id) !== side)).toBe(true);
        expect(Object.keys(book.seatDirectives).sort()).toEqual([...seats]);
        for (const seat of seats) expect(book.seatDirectives[seat]?.recommendedCounterStat).toBeDefined();
      }
      if (gameNumber < 5) {
        history = appendCompletedGameToFearlessHistory(history, lockedDraft);
        expect(FearlessHistorySchema.parse(history)).toHaveLength(gameNumber);
      } else expect(() => appendCompletedGameToFearlessHistory(history, lockedDraft)).toThrow();
    }
  });

  it('reuses prior picks when Fearless is disabled and keeps recommendations reproducible across catalog order', () => {
    const first = runHeuristicDraft();
    expect(new HeuristicDraftCoach({ catalog: [...CHAMPION_CATALOG].reverse() }).run()).toEqual(first);
    let history = appendCompletedGameToFearlessHistory([], first.lockedDraft);
    for (let gameNumber = 2; gameNumber <= 5; gameNumber++) {
      const { lockedDraft } = runHeuristicDraft({ history, fearlessDraft: false });
      expect(LockedDraftSchema.parse(lockedDraft).gameNumber).toBe(gameNumber);
      expect(lockedDraft.selections.some(s => s.action === 'pick' && getFearlessLockedPool(history).has(s.championId))).toBe(true);
      if (gameNumber < 5) history = appendCompletedGameToFearlessHistory(history, lockedDraft);
    }
  });

  it('targets demonstrated enemy specialties and public sightings, using the observing side only', () => {
    const opening = createDraftState();
    const coach = new HeuristicDraftCoach({ proficiency: {
      R5: [{ championId: 'kimi_moon', games: 24, wins: 22, csDiffAt10Total: 264 },
        { championId: 'grok_hook', games: 24, wins: 8, csDiffAt10Total: -144 }],
      B4: [{ championId: 'astra_ranger', games: 26, wins: 25, csDiffAt10Total: 208 }],
    } });
    expect(coach.selectChampion(opening)).toBe('kimi_moon');
    const second = applyDraftSelection(opening, 'kimi_moon');
    expect(coach.selectChampion(second)).toBe('astra_ranger');
    const scout = new HeuristicDraftCoach({ opponentExposure: { blue: ['grok_hook', 'grok_hook'], red: ['haiku_wind'] } });
    expect(scout.selectChampion(opening)).toBe('grok_hook');
    expect(scout.selectChampion(second)).toBe('haiku_wind');
    const firstPick = prefix(blueFive, redFive, 6);
    const specialist = new HeuristicDraftCoach({ proficiency: {
      B5: [{ championId: 'grok_hook', games: 45, wins: 40, csDiffAt10Total: 375 }],
    } });
    expect(specialist.selectChampion(firstPick)).toBe('grok_hook');
  });

  it('bans an unfilled enemy lane in round two and takes a shield counter into a projectile-heavy mid on R5', () => {
    const yellow = ['kimi_moon', 'astra_ranger', 'opus_arbiter'];
    const open = prefix(yellow, ['haiku_wind', 'flash_bolt', 'maverick_titan'], 12);
    const nextBan = requireChampionBySlug(new HeuristicDraftCoach().selectChampion(open));
    expect(['Fighter', 'Tank', 'Assassin']).toContain(nextBan.class);

    const blue = ['qwen_bastion', 'haiku_wind', 'ember_astrolabe', 'astra_ranger', 'kimi_moon'];
    const red = ['maverick_titan', 'r1_abyss', 'flash_bolt', 'grok_hook'];
    const finalists = ['astral_oracle', 'opus_arbiter'];
    const redPool = [...red, ...finalists];
    const lastPick = prefix(blue, redPool, 19);
    const eligible = new Set([...lastPick.selections.map(s => s.championId), ...finalists]);
    const catalog = CHAMPION_CATALOG.filter(h => eligible.has(h.slug));
    expect(new HeuristicDraftCoach({ catalog }).selectChampion(lastPick)).toBe('opus_arbiter');
    // Isolate the lane matchup: the same enemy mage now fights with a stealth kit. The vision mage counters it.
    const changedKit = catalog.map(h => h.slug === 'ember_astrolabe' ? { ...h, kit: requireChampionBySlug('ink_stiletto').kit } : h);
    expect(new HeuristicDraftCoach({ catalog: changedKit }).selectChampion(lastPick)).toBe('astral_oracle');
    expect(() => new HeuristicDraftCoach({ catalog: [] }).selectChampion(createDraftState())).toThrow();
    expect(() => new HeuristicDraftCoach().selectChampion(sealed())).toThrow();
  });
});

describe('sealed pregame playbooks', () => {
  it('derives target order and all five equipment counters from lane opponents and the opposing team', () => {
    const counters = new Set<string>();
    const opponents = [
      ['levee_keeper', 'haiku_wind', 'prism_herald', 'o4_prism', 'kimi_moon'],
      ['qwen_bastion', 'phase_fox', 'mirror_judge', 'aurora_gunner', 'grok_hook'],
      ['iron_surveyor', 'jade_warden', 'chalk_alchemist', 'flash_bolt', 'frost_bulwark'],
    ];
    const allies = ['tide_duelist', 'coil_breaker', 'salt_geomancer', 'crane_archer', 'pocket_sentinel'];
    for (const team of opponents) {
      const draft = sealed(allies, team);
      const book = generateHeuristicPlaybook('blue', draft);
      expect(CoachPlaybookSchema.parse(book)).toEqual(book);
      expect(book.priorityTargets.indexOf('R4')).toBeLessThan(book.priorityTargets.indexOf('R1'));
      for (const directive of Object.values(book.seatDirectives)) counters.add(directive.recommendedCounterStat!);
    }
    expect(counters).toEqual(new Set(['anti_heal', 'armor_pen', 'magic_pen', 'zhonya_rush', 'qss_tenacity']));
    const healer = generateHeuristicPlaybook('blue', sealed(allies, opponents[0]!));
    expect(healer.seatDirectives.B1?.recommendedCounterStat).toBe('anti_heal');
    const divers = generateHeuristicPlaybook('blue', sealed(allies, opponents[1]!));
    expect(divers.seatDirectives.B3?.recommendedCounterStat).toBe('zhonya_rush');
    expect(divers.seatDirectives.B1?.recommendedCounterStat).toBe('armor_pen');
    const armoredBot = generateHeuristicPlaybook('blue', sealed(allies, opponents[2]!));
    expect(armoredBot.seatDirectives.B5?.recommendedCounterStat).toBe('magic_pen');
  });

  it('changes the sealed opening, resource and fighting plans with the final lineups', () => {
    const early = ['snow_courier', 'haiku_wind', 'prism_herald', 'flash_bolt', 'grok_hook'];
    const late = ['qwen_bastion', 'r1_abyss', 'opus_arbiter', 'o4_prism', 'ocean_archivist'];
    const draft = sealed(early, late);
    const blue = generateHeuristicPlaybook('blue', draft), red = generateHeuristicPlaybook('red', draft);
    expect(blue.level1Plan).toMatch(/^invade_/);
    expect(['herald_plates_first', 'dragon_soul_first']).toContain(blue.objectiveFocus);
    expect(blue.teamfightStyle).toBe('dive_backline');
    expect(red.level1Plan).toBe('standard_guard');
    expect(red.objectiveFocus).toBe('scale_for_late');
    expect(red.teamfightStyle).toBe('poke_and_disengage');
    for (const side of SIDES) {
      const book = side === 'blue' ? blue : red;
      const jungle: SeatId = side === 'blue' ? 'B2' : 'R2';
      expect(book.seatDirectives[jungle]?.laningPosture).toBe('fast_push_roam');
    }
  });
});

it('prices a fourth same-damage pick and rewards a field as follow-up to allied engage', async () => {
  const { compositionGain, combatProfile } = await import('../src/tactics.js');
  const hero = (slug: string) => requireChampionBySlug(slug);
  const physical = [hero('haiku_wind'), hero('astra_ranger'), hero('sonnet_weaver')];
  const magic = [hero('opus_arbiter'), hero('kimi_moon'), hero('qwen_bastion')];
  expect(compositionGain(hero('astral_oracle'), physical)).toBeGreaterThan(compositionGain(hero('comet_ballista'), physical));
  expect(compositionGain(hero('comet_ballista'), magic)).toBeGreaterThan(compositionGain(hero('astral_oracle'), magic));
  const field = hero('astral_oracle');
  expect(combatProfile(field)).toMatchObject({ zoneControl: true, peel: true });
  expect(combatProfile(hero('sonnet_weaver'))).toMatchObject({ duel: true, steroid: true, sustain: true });
  const engager = hero('haiku_wind'), hook = hero('reed_lancer').kit.Q;
  const engageOnly = { ...engager, kit: { ...engager.kit, Q: hook, W: hook, E: hook, R: { ...engager.kit.R, primitives: hook.primitives } } };
  const poke = hero('astra_ranger').kit.Q;
  const pokeOnly = { ...engager, kit: { ...engager.kit, Q: poke, W: poke, E: poke, R: { ...engager.kit.R, primitives: poke.primitives } } };
  expect(compositionGain(field, [engageOnly])).toBeGreaterThan(compositionGain(field, [pokeOnly]));
});
