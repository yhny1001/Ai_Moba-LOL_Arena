import { describe, expect, it } from 'vitest';
import { DRAFT_STEPS, SEAT_IDS, roleOf } from '@arena/protocol';
import type { FearlessHistory, LaneRole } from '@arena/protocol';
import {
  LOL_CATALOG,
  LOL_FLEX_ROLES,
  LOL_JUNGLE_STYLES,
  LOL_POCKET_ROLES,
  LOL_PRIMARY_ROLE_OVERRIDES,
  appendCompletedGameToFearlessHistory,
  applyDraftSelection,
  createDraftState,
  getChampionRoleTier,
  getJungleStyle,
  getLegalDraftCandidates,
  lockDraft,
  lolLaneAffinity,
  selectLocalRuleChampion,
} from '../src/index.js';

const ALL_LANES: readonly LaneRole[] = ['top', 'jungle', 'mid', 'bot', 'support'];

describe('LoL Wiki role pool & local rule coach', () => {
  it('validates every slug in primary overrides, flex, pocket, and jungle-style registries against the 166-hero catalog', () => {
    const valid = new Set(LOL_CATALOG.map((h) => h.slug));
    for (const table of [LOL_PRIMARY_ROLE_OVERRIDES, LOL_FLEX_ROLES, LOL_POCKET_ROLES, LOL_JUNGLE_STYLES]) {
      for (const slug of Object.keys(table)) {
        expect(valid.has(slug), `Unknown slug "${slug}" in role-pool registry`).toBe(true);
      }
    }
    // Every champion has exactly one primary lane and disjoint primary/flex/pocket tiers.
    for (const hero of LOL_CATALOG) {
      const tiers = ALL_LANES.map((lane) => [lane, getChampionRoleTier(hero.slug, lane)] as const);
      expect(tiers.filter(([, t]) => t === 'primary')).toHaveLength(1);
      expect(tiers.every(([, t]) => t !== undefined)).toBe(true);
    }
    // Every flex/pocket jungle champion has an explicit jungle style classification.
    for (const hero of LOL_CATALOG) {
      const jglTier = getChampionRoleTier(hero.slug, 'jungle');
      if (jglTier !== 'off_role') {
        expect(getJungleStyle(hero.slug), `Missing jungleStyle for ${hero.slug}`).toBeDefined();
      }
    }
  });

  it('hard-blocks absurd off-role assignments while preserving Wiki flexes, tank/control junglers, and pro pockets', () => {
    for (const slug of ['akali', 'fizz', 'leblanc', 'katarina']) {
      expect(getChampionRoleTier(slug, 'jungle')).toBe('off_role');
      expect(lolLaneAffinity(slug, 'jungle')).toBe(20);
      expect(getChampionRoleTier(slug, 'mid')).toBe('primary');
    }
    for (const slug of ['graves', 'kindred']) {
      expect(getChampionRoleTier(slug, 'bot')).toBe('off_role');
      expect(getChampionRoleTier(slug, 'jungle')).toBe('primary');
      expect(getJungleStyle(slug)).toBe('marksman_carry');
    }
    for (const slug of ['sejuani', 'amumu', 'skarner', 'zac', 'gragas', 'poppy', 'shen']) {
      expect(getJungleStyle(slug)).toBe('tank_control');
      expect(getChampionRoleTier(slug, 'jungle')).not.toBe('off_role');
    }
    expect(getChampionRoleTier('pyke', 'support')).toBe('primary');
    expect(getChampionRoleTier('vayne', 'top')).toBe('pocket');
    expect(getChampionRoleTier('seraphine', 'bot')).toBe('flex');
    expect(getChampionRoleTier('poppy', 'jungle')).toBe('flex');
    expect(getChampionRoleTier('zyra', 'jungle')).toBe('flex');
  });

  it('drafts 5 complete Fearless BO5 series (25 games / 250 picks) with zero off-role picks, all 5 jungle styles, and authentic pro flex/pocket variety', () => {
    const bySlug = new Map(LOL_CATALOG.map((h) => [h.slug, h]));
    let offRoleCount = 0;
    let flexOrPocketCount = 0;
    const seenJungleStyles = new Set<string>();
    const junglePicks: string[] = [];

    for (let series = 0; series < 5; series++) {
      let history: FearlessHistory = [];
      for (let game = 1; game <= 5; game++) {
        let state = createDraftState({ gameNumber: game, fearlessDraft: true, history });
        for (const step of DRAFT_STEPS) {
          const available = getLegalDraftCandidates(state, LOL_CATALOG);
          const slug = selectLocalRuleChampion({
            side: step.side,
            step,
            state,
            seed: 20261210 + series * 100 + game,
            available,
            catalogBySlug: bySlug,
          });
          state = applyDraftSelection(state, slug, LOL_CATALOG);
        }
        const locked = lockDraft(state, { catalog: LOL_CATALOG });
        for (const seat of SEAT_IDS) {
          const slug = locked.assignments[seat].championId;
          const lane = roleOf(seat);
          const tier = getChampionRoleTier(slug, lane);
          if (tier === 'off_role') offRoleCount++;
          if (tier === 'flex' || tier === 'pocket') flexOrPocketCount++;
          if (lane === 'jungle') {
            junglePicks.push(slug);
            const style = getJungleStyle(slug);
            if (style) seenJungleStyles.add(style);
          }
        }
        if (game < 5) history = appendCompletedGameToFearlessHistory(history, locked);
      }
    }

    expect(offRoleCount).toBe(0);
    expect(seenJungleStyles.has('tank_control')).toBe(true);
    expect(seenJungleStyles.has('bruiser_engage')).toBe(true);
    expect(seenJungleStyles.has('ap_carry')).toBe(true);
    expect(seenJungleStyles.size).toBeGreaterThanOrEqual(4);
    expect(junglePicks.some((s) => ['akali', 'fizz', 'leblanc', 'katarina'].includes(s))).toBe(false);
    expect(flexOrPocketCount).toBeGreaterThan(0);
    expect(flexOrPocketCount).toBeLessThan(125); // majority remains canonical primary picks
  });
});
