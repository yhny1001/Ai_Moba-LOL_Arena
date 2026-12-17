import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AnimBindingSchema, ChampionCatalogSchema, LockedDraftSchema, LolChampionCatalogSchema, SKILL_SLOTS } from '@arena/protocol';
import type { LolSnapshot } from '@arena/protocol';
import { LOL_WEAPON_IDS } from '../../voxkit/src/catalog-weapons.js';
import {
  CHAMPION_CATALOG, LOL_M1_CATALOG, LOL_SNAPSHOT_PATCH, assignTeamLineup,
  findLolChampion, getChampionBySlug, listChampionsByClass, requireChampionBySlug, requireLolChampion, runHeuristicDraft
} from '../src/index.js';

const snapshot: LolSnapshot = JSON.parse(readFileSync(new URL('../data/lol-patch-16.23.1.snapshot.json', import.meta.url), 'utf8'));
const signatures = [
  ['darius', 'darius_axe', 'heavy_twohand', 'P15'], ['malphite', 'malphite_gauntlets', 'martial_brawler', 'P20'],
  ['aatrox', 'aatrox_greatsword', 'heavy_twohand', 'P28'], ['lee_sin', 'lee_sin_wraps', 'martial_brawler', 'P25'],
  ['pyke', 'pyke_harpoon', 'dual_agile', 'P15'], ['yasuo', 'yasuo_katana', 'katana_side', 'P26'],
  ['orianna', 'orianna_scepter', 'staff_orb', 'P21'], ['zed', 'zed_armblades', 'dual_agile', 'P30'],
  ['vayne', 'vayne_crossbow', 'dual_agile', 'P28'], ['caitlyn', 'caitlyn_rifle', 'long_rifle', 'P11'],
  ['thresh', 'thresh_chain_scythe', 'heavy_twohand', 'P13'], ['lux', 'lux_staff', 'staff_orb', 'P16'],
] as const;
describe('offline S16 exhibition catalog', () => {
  it('retains the independently validated original 64 and the twelve frozen M1 entries', () => {
    expect(LOL_SNAPSHOT_PATCH).toBe('16.23.1'); expect(LOL_M1_CATALOG).toHaveLength(12);
    LolChampionCatalogSchema.parse(LOL_M1_CATALOG);
    expect(LOL_M1_CATALOG.map(h => h.slug)).toEqual(snapshot.champions.filter(h => h.milestone === 'M1').map(h => h.slug));
    expect(ChampionCatalogSchema.parse(CHAMPION_CATALOG)).toHaveLength(64);
    expect(getChampionBySlug('darius')).toBeUndefined(); expect(findLolChampion('constructor')).toBeUndefined();
    expect(() => requireLolChampion('missing')).toThrow();
  });
  it.each(signatures)('%s imports every official rank, stat, weapon and signature', (slug, weapon, stance, signature) => {
    const row = snapshot.champions.find(h => h.slug === slug)!, hero = requireLolChampion(slug), s = row.stats;
    expect(requireChampionBySlug(slug, LOL_M1_CATALOG)).toBe(hero); expect(listChampionsByClass(hero.class, LOL_M1_CATALOG)).toContain(hero);
    expect(hero).toMatchObject({
      name: row.name, title: row.title, lolChampionKey: row.key, lolPatch: snapshot.patch,
      useLolNonlinearGrowth: true, critDamageBps: row.simDerived.critDamageBps, attackWindupBps: row.simDerived.attackWindupBps,
      attackSpeedRatioBps: row.simDerived.attackSpeedRatioBps, attackSpeedRatioPerThousandTicks: row.simDerived.attackSpeedRatioPerThousandTicks,
      hpRegenPer5Centi: row.simDerived.regenPer5Centi?.health, hpRegenGrowthPer5Centi: row.simDerived.regenPer5Centi?.healthGrowth,
      mpRegenPer5Centi: row.simDerived.regenPer5Centi?.mana, mpRegenGrowthPer5Centi: row.simDerived.regenPer5Centi?.manaGrowth,
      weaponId: weapon, weaponStance: stance, resourceType: row.resourceType, hookId: slug, attackSpeedGrowthBps: Math.round(s.attackspeedperlevel * 100),
      growthPerLevelCenti: {
        health: Math.round(s.hpperlevel * 100), mana: Math.round(s.mpperlevel * 100), armor: Math.round(s.armorperlevel * 100),
        magicResist: Math.round(s.spellblockperlevel * 100), attackDamage: Math.round(s.attackdamageperlevel * 100)
      },
      baseStats: {
        health: Math.round(s.hp), mana: Math.round(s.mp), attackRange: s.attackrange, armor: Math.round(s.armor), magicResist: Math.round(s.spellblock),
        attackDamage: Math.round(s.attackdamage), moveSpeed: Math.round(s.movespeed / 2), attacksPerThousandTicks: Math.round(s.attackspeed * 50)
      }
    });
    expect(LOL_WEAPON_IDS).toContain(weapon); expect(hero.archetype).toBeTruthy(); expect(hero.vfxTheme).toBeTruthy();
    expect(hero.kit.passive.name).toBe(row.passive.name);
    for (const slot of SKILL_SLOTS) {
      expect(hero.kit[slot].name).toBe(row.spells[slot].name);
      expect(hero.kit[slot].manaCostByRank).toEqual(row.spells[slot].cost);
      const cooldown = row.spells[slot].cooldown.map(s => Math.round(s * 20));
      expect(hero.kit[slot].cooldownTicksByRank).toEqual(cooldown);
      expect(AnimBindingSchema.safeParse(hero.kit[slot].anim).success).toBe(true);
      expect(Object.isFrozen(hero.kit[slot].primitives)).toBe(true);
    }
    expect(hero.kit.R.primitives.map(p => p.id)).toContain(signature); expect(hero.kit.R.vfxOverride).toBeTruthy();
  });
  it('drafts ten M1 picks with legal bans, lane assignments and sealed playbooks', () => {
    const { lockedDraft, playbooks } = runHeuristicDraft({ catalog: LOL_M1_CATALOG });
    LockedDraftSchema.parse(lockedDraft);
    expect(new Set(lockedDraft.selections.map(s => s.championId)).size).toBe(20);
    for (const s of lockedDraft.selections.filter(s => s.action === 'pick')) expect(findLolChampion(s.championId)).toBeDefined();
    const ids = ['darius', 'lee_sin', 'orianna', 'vayne', 'thresh'];
    const lineup = assignTeamLineup('blue', ids, LOL_M1_CATALOG);
    expect(Object.values(lineup).map(a => a.championId)).toEqual(ids);
    expect(lineup.B2.summonerSpells).toContain('smite'); expect(playbooks.red.seatDirectives.R5).toBeDefined();
  });
});
