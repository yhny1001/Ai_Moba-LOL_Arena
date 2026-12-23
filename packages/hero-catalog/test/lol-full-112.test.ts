import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AnimBindingSchema,
  AnimStyleSchema,
  ChampionArchetypeSchema,
  LockedDraftSchema,
  LolChampionCatalogSchema,
  PrimitiveIdV2Schema,
  SKILL_SLOTS,
  VfxThemeSchema,
  WeaponStanceSchema,
} from '@arena/protocol';
import type { FearlessHistory, LolMilestone, LolSnapshot, SkillSlot } from '@arena/protocol';
import { WEAPON_IDS } from '../../voxkit/src/weapons.js';
import { CATALOG_WEAPONS, LOL_WEAPON_IDS } from '../../voxkit/src/catalog-weapons.js';
import {
  LOL_CATALOG,
  LOL_CORE_50_CATALOG,
  LOL_M1_CATALOG,
  LOL_SNAPSHOT_PATCH,
  appendCompletedGameToFearlessHistory,
  findLolChampion,
  getLolChampionsByMilestone,
  getLolSpellRanks,
  requireLolChampion,
  runHeuristicDraft,
} from '../src/index.js';

const snapshot: LolSnapshot = JSON.parse(readFileSync(new URL('../data/lol-patch-16.23.1.snapshot.json', import.meta.url), 'utf8'));
const weapons = new Set<string>([...WEAPON_IDS, ...LOL_WEAPON_IDS, ...CATALOG_WEAPONS.keys()]);
const lanes = ['top', 'jungle', 'mid', 'bot', 'support'] as const;
// These actives publish their real cast interval under a named BIN field.
const cooldownKeys: Record<string, string> = {
  'rengar.Q': 'mAmmoRechargeTime', 'rengar.W': 'mAmmoRechargeTime', 'rengar.E': 'mAmmoRechargeTime',
  'kalista.E': 'FakedCooldown', 'karthus.Q': 'mAmmoRechargeTime', 'tahm_kench.R': 'DataCooldown',
  'gangplank.E': 'CooldownBetweenBarrels', 'singed.Q': 'ToggleCooldown', 'talon.E': 'DisplayCD',
};
const signatures: Record<string, [SkillSlot, string]> = {
  garen: ['R', 'garen_justice'],
  ornn: ['R', 'ornn_ram'],
  renekton: ['R', 'renekton_dominus'],
  riven: ['R', 'riven_windslash'],
  jarvan_iv: ['R', 'jarvan_cataclysm'],
  amumu: ['R', 'amumu_curse'],
  ahri: ['R', 'ahri_spirit'],
  annie: ['R', 'annie_tibbers'],
  xerath: ['R', 'xerath_barrage'],
  galio: ['R', 'galio_arrival'],
  ezreal: ['R', 'ezreal_barrage'],
  ashe: ['R', 'ashe_arrow'],
  jinx: ['R', 'jinx_rocket'],
  lucian: ['R', 'lucian_culling'],
  jhin: ['R', 'jhin_curtain'],
  blitzcrank: ['Q', 'blitz_grab'],
  braum: ['R', 'braum_fissure'],
  leona: ['R', 'leona_solar'],
  katarina: ['R', 'katarina_lotus'],
  yone: ['R', 'yone_fate'],
  miss_fortune: ['R', 'mf_bullet_time'],
  nasus: ['R', 'nasus_fury'],
};
const styleChecks: [SkillSlot, string, string[]][] = [
  ['Q', 'punch_flurry', ['sett']],
  ['R', 'suplex_slam', ['sett']],
  ['W', 'headbutt_ram', ['alistar']],
  ['E', 'headbutt_ram', ['ornn', 'gragas']],
  ['R', 'dual_barrage', ['lucian', 'miss_fortune', 'samira']],
  ['R', 'shoulder_cannon', ['jinx', 'graves', 'corki']],
  ['R', 'sky_ascend_drop', ['galio', 'pantheon']],
  ['Q', 'card_flick', ['twisted_fate', 'xayah', 'ahri']],
  ['Q', 'axe_spin_catch', ['draven']],
  ['Q', 'boomerang_throw', ['gnar', 'sivir']],
  ['R', 'channel_aoe_burst', ['kennen', 'morgana', 'amumu', 'swain']],
  ['W', 'ground_burrow', ['rek_sai']],
  ['E', 'high_arc_pounce', ['kha_zix', 'zac']],
  ['W', 'high_arc_pounce', ['tristana']],
];

describe('Patch 16.23.1 classic roster', () => {
  it('preserves roster order, distinct identities, stable lookup and each milestone’s lane totals', () => {
    expect(LOL_SNAPSHOT_PATCH).toBe('16.23.1');
    expect(LOL_M1_CATALOG).toHaveLength(12);
    expect(LOL_CORE_50_CATALOG).toHaveLength(50);
    expect(LOL_CATALOG).toHaveLength(166);
    expect(LOL_CATALOG.map((h) => h.slug)).toEqual(snapshot.champions.map((h) => h.slug));
    expect(LOL_CATALOG.slice(0, 50)).toEqual(LOL_CORE_50_CATALOG);
    expect(LOL_CORE_50_CATALOG.slice(0, 12)).toEqual(LOL_M1_CATALOG);
    for (const key of ['slug', 'name', 'lolChampionKey'] as const) expect(new Set(LOL_CATALOG.map((h) => h[key])).size).toBe(166);
    for (const phase of ['M1', 'M2', 'M3', 'M4'] as const satisfies readonly LolMilestone[])
      expect(getLolChampionsByMilestone(phase).map((h) => h.slug)).toEqual(
        snapshot.champions.filter((h) => h.milestone === phase).map((h) => h.slug)
      );
    for (const [i, lane] of lanes.entries()) {
      const slugs = new Set(snapshot.champions.filter((h) => h.lane === lane).map((h) => h.slug));
      expect(LOL_CORE_50_CATALOG.filter((h) => slugs.has(h.slug))).toHaveLength(10);
      expect(LOL_CATALOG.filter((h) => slugs.has(h.slug))).toHaveLength([39, 39, 36, 26, 26][i]!);
    }
    expect(LolChampionCatalogSchema.parse(LOL_CATALOG)).toHaveLength(166);
    expect(findLolChampion('constructor')).toBeUndefined();
  });

  it('resolves the visual weapon for every playable champion', () => {
    expect(LOL_CATALOG.filter(h => !weapons.has(h.weaponId)).map(h => h.slug)).toEqual([]);
  });

  it.each(snapshot.champions)('$slug imports official S16 text, resources, units and every spell rank', (row) => {
    const h = requireLolChampion(row.slug),
      s = row.stats;
    expect(h).toBe(findLolChampion(row.slug));
    expect(h).toMatchObject({
      name: row.name,
      title: row.title,
      lolChampionKey: row.key,
      lolPatch: snapshot.patch,
      resourceType: row.slug === 'sett' ? 'none' : row.resourceType,
      baseStats: {
        health: Math.round(s.hp),
        mana: Math.round(s.mp),
        armor: Math.round(s.armor),
        magicResist: Math.round(s.spellblock),
        attackDamage: Math.round(s.attackdamage),
        abilityPower: 0,
        attackRange: s.attackrange,
        moveSpeed: Math.round(s.movespeed / 2),
        attacksPerThousandTicks: Math.round(s.attackspeed * 50),
      },
      attackSpeedGrowthBps: Math.round(s.attackspeedperlevel * 100),
      growthPerLevelCenti: {
        health: Math.round(s.hpperlevel * 100),
        mana: Math.round(s.mpperlevel * 100),
        armor: Math.round(s.armorperlevel * 100),
        magicResist: Math.round(s.spellblockperlevel * 100),
        attackDamage: Math.round(s.attackdamageperlevel * 100),
      },
    });
    expect(h.kit.passive).toMatchObject({ name: row.passive.name, description: row.passive.description.trim() });
    for (const slot of SKILL_SLOTS) {
      const spell = row.spells[slot],
        skill = h.kit[slot],
        ranks = getLolSpellRanks(row.slug, slot);
      expect(skill.name).toBe(spell.name);
      expect(skill.description).toBe(spell.description.trim());
      expect(ranks.cooldownTicksByRank).toEqual(spell.cooldown.map((cd) => Math.round(cd * 20)));
      expect(ranks.manaCostByRank).toEqual(spell.cost);
      expect(ranks.damageFormulas).toEqual(spell.damage.formulas);
      // These champions use a different official rank schedule than the shared match protocol.
      const indices =
        row.slug === 'udyr' ? [0, 1, 2, 3, 4, 5] : slot !== 'R'
          ? [0, 1, 2, 3, 4]
          : row.slug === 'jayce'
            ? [0, 0, 0]
            : ['karma', 'nidalee', 'elise'].includes(row.slug)
              ? [1, 2, 3]
              : [0, 1, 2];
      const key = cooldownKeys[row.slug + '.' + slot];
      const seconds = key ? spell.communityDragon!.dataValuesByRank[key]! : spell.cooldown;
      expect(skill.cooldownTicksByRank).toEqual(indices.map(i => Math.round(seconds[i]! * 20)));
      expect(skill.manaCostByRank).toEqual(indices.map((i) => spell.cost[i]));
      expect(AnimBindingSchema.safeParse(skill.anim).success).toBe(true);
      expect(Object.isFrozen(skill.primitives)).toBe(true);
    }
  });

  it('preserves zero cast intervals and legal cooldowns at every rank of all 664 skills and complete recharge intervals for every charge pool', () => {
    const skills = LOL_CATALOG.flatMap(h => SKILL_SLOTS.map(slot => ({ id: h.slug + '.' + slot, skill: h.kit[slot] })));
    expect(skills).toHaveLength(664);
    for (const { id, skill } of skills) {
      expect(skill.cooldownTicksByRank.every(ticks => Number.isInteger(ticks) && ticks >= 0), id).toBe(true);
      if (skill.charges !== undefined) {
        expect(skill.rechargeTicksByRank, id).toHaveLength(skill.cooldownTicksByRank.length);
        expect(skill.rechargeTicksByRank?.every(ticks => Number.isInteger(ticks) && ticks > 0), id).toBe(true);
      }
    }
    for (const [slug, slot] of [['vi', 'W'], ['twisted_fate', 'E']] as const) {
      const skill = requireLolChampion(slug).kit[slot];
      expect(skill.resetsAutoAttack).not.toBe(true);
      expect(skill.primitives.some(p => p.id === 'P29')).toBe(false);
    }
    expect(requireLolChampion('veigar').kit.W.cooldownTicksByRank).toEqual([160, 160, 160, 160, 160]);
    expect(requireLolChampion('rakan').kit.E.cooldownTicksByRank).toEqual([400, 360, 320, 280, 240]);
    const chargePools = skills.flatMap(({ id, skill }) => skill.charges === undefined ? [] : [[id, [skill.charges, skill.rechargeTicksByRank]]]);
    expect(Object.fromEntries(chargePools)).toEqual({
      'gangplank.E': [3,[340,320,300,280,260]], 'teemo.R': [3,[700,600,500]],
      'ivern.W': [3,[400,400,400,400,400]], 'karthus.Q': [2,[20,20,20,20,20]],
      'warwick.W': [2,[60,60,60,60,60]], 'heimerdinger.Q': [3,[400,400,400,400,400]],
      'kalista.W': [2,[1800,1600,1400,1200,1000]], 'nilah.E': [2,[520,450,380,310,240]],
      'caitlyn.W': [3, [520, 440, 360, 280, 200]], 'vi.E': [2, [240, 220, 200, 180, 160]],
      'amumu.Q': [2, [320, 300, 280, 260, 240]], 'ashe.E': [2, [1800, 1600, 1400, 1200, 1000]],
      'jhin.E': [2, [480, 430, 380, 330, 280]], 'rumble.E': [2, [120, 120, 120, 120, 120]],
      'vel_koz.W': [2, [360, 340, 320, 300, 280]], 'corki.R': [4, [400, 400, 400]],
      'bard.W': [2, [360, 360, 360, 360, 360]], 'milio.E': [2, [340, 320, 300, 280, 260]],
      'zyra.W': [2, [320, 290, 260, 230, 200]],
    });
  });

  it('distributes BIN totals over the damaging pulses and keeps a ground effect separate from its missile', () => {
    for (const [slug, slot, count, firstRankBase, ap, bonusAD] of [
      ['alistar', 'E', 10, 8, 700, 0], ['jayce', 'W', 4, 35, 2500, 0], ['hecarim', 'W', 4, 20, 2000, 0],
      ['corki', 'W', 3, 50, 5000, 6667], ['rell', 'R', 2, 75, 5500, 0],
    ] as const) {
      const zone = requireLolChampion(slug).kit[slot].primitives.find(p => p.id === 'P19')!;
      expect(zone.durationTicks, slug).toBe(zone.pulseIntervalTicks * count);
      expect(zone.damage.baseByRank?.[0], slug).toBe(firstRankBase);
      expect(zone.damage.abilityPowerBpsByRank?.[0], slug).toBe(ap);
      expect(zone.damage.bonusAttackDamageBpsByRank?.[0] ?? 0, slug).toBe(bonusAD);
      expect(Boolean(zone.followCaster), slug).toBe(slug !== 'corki');
    }
    const galio = requireLolChampion('galio').kit.Q.primitives;
    expect(galio.find(p => p.id === 'P02')).toMatchObject({
      castDelayTicks: 5, projectileSpeed: 70, width: 120, damage: { base: 70, abilityPowerBps: 7000 },
    });
    expect(galio.some(p => p.id === 'P04')).toBe(false);
    expect(galio.find(p => p.id === 'P19')?.damage).toMatchObject({ base: 0, abilityPowerBps: 0, targetMaxHealthBpsByRank: Array(5).fill(200) });
    expect(requireLolChampion('kennen').kit.R.primitives[0]).toMatchObject({ followCaster: true, damage: { base: 40, abilityPowerBps: 2500 } });
  });

  it('uses active and empowered formulas with their rank curves and counts the ordinary attack once', () => {
    for (const [slug, slot, ad] of [['blitzcrank', 'E', 10000], ['vi', 'E', 1000], ['viktor', 'Q', 0], ['volibear', 'Q', 0]] as const) {
      const bonus = requireLolChampion(slug).kit[slot].primitives.find(p => p.id === 'P29')!.onHitDamage;
      expect(bonus, slug).toMatchObject({ attackDamageBps: ad, attackDamageBpsByRank: Array(5).fill(ad) });
    }
    for (const [slot, ap, mana] of [['Q', 5500, 200], ['W', 7000, 300], ['E', 5000, 200]] as const) {
      const hit = requireLolChampion('ryze').kit[slot].primitives.find(p => 'damage' in p);
      expect(hit).toMatchObject({ damage: { abilityPowerBpsByRank: Array(5).fill(ap), bonusManaBpsByRank: Array(5).fill(mana) } });
    }
    expect(requireLolChampion('yasuo').kit.R.primitives[0]).toMatchObject({ id: 'P26', range: 1400 });
    expect(requireLolChampion('thresh').kit.E.primitives[0]).toMatchObject({ damage: { baseByRank: [65, 110, 155, 200, 245], abilityPowerBps: 6000 } });
    expect(requireLolChampion('blitzcrank').kit.R.primitives[0]).toMatchObject({ damage: { baseByRank: [275, 400, 525], abilityPowerBps: 10000 } });
    expect(requireLolChampion('twisted_fate').kit.W.primitives[0]).toMatchObject({ onHitDamage: {
      baseByRank: [15, 23, 30, 38, 45], abilityPowerBps: 5000, critScaleBps: 2500, critScaleUsesCritDamage: false,
    } });
    expect(requireLolChampion('vi').kit.W.primitives[0]).toMatchObject({ effect: { damage: {
      baseByRank: Array(5).fill(0), targetMaxHealthBpsByRank: [400, 500, 600, 700, 800], statProducts: [{ quantity: 'targetMaxHealth', per: 'bonusAttackDamage', coefficientPpmByRank: Array(5).fill(350) }],
    } } });
    const convergence = getLolSpellRanks('ekko', 'W');
    expect(convergence.dataValuesByRank?.BelowHealthThreshold?.[0]).toBeCloseTo(0.3);
    expect(convergence.damageFormulas[0]).toMatchObject({ ratiosBpsByRank: { targetMissingHealth: Array(5).fill(300) },
      statProducts: [{ quantity: 'targetMissingHealth', per: 'abilityPower', coefficientPpmByRank: Array(5).fill(300) }] });
    for (const [slug, bonusAD] of [['smolder', 13000], ['varus', 8000], ['sivir', 7000]] as const)
      expect(requireLolChampion(slug).kit.Q.primitives[0]).toMatchObject({ damage: { attackDamageBps: 0, bonusAttackDamageBpsByRank: Array(5).fill(bonusAD) } });
  });

  it('carries every frozen bonus-resistance and current-health ratio to its damaging component', () => {
    const parts = (slug: string, slot: SkillSlot) => requireLolChampion(slug).kit[slot].primitives;
    expect(parts('ornn', 'E')[0]).toMatchObject({ damage: {
      bonusArmorBpsByRank: Array(5).fill(4000), bonusMagicResistBpsByRank: Array(5).fill(4000),
    } });
    expect(parts('galio', 'R').find(p => p.id === 'P04')?.damage.bonusMagicResistBpsByRank).toEqual([10000, 10000, 10000]);
    expect(parts('camille', 'R').find(p => p.id === 'P18')?.onHitDamage?.targetCurrentHealthBpsByRank).toEqual([400, 600, 800]);
    for (const [slug, slot, ratios] of [
      ['elise', 'Q', Array(5).fill(400)], ['dr_mundo', 'Q', [2000, 2250, 2500, 2750, 3000]],
      ['xin_zhao', 'R', [1500, 1500, 1500]], ['kindred', 'W', Array(5).fill(150)],
    ] as const) {
      expect(parts(slug, slot), slug).toEqual(expect.arrayContaining([expect.objectContaining({
        damage: expect.objectContaining({ targetCurrentHealthBpsByRank: ratios }),
      })]));
    }
  });

  it('uses the frozen minimum and full-charge endpoints for Piercing Arrow, Vault Breaker, Decimating Smash and Howling Gale', () => {
    const q = (slug: string) => requireLolChampion(slug).kit.Q.primitives;
    expect(q('varus')[0]).toMatchObject({ id: 'P11', maxDamageMultiplierBps: 17000, damage: { base: 50, bonusAttackDamageBps: 8000 } });
    expect(q('vi')[0]).toMatchObject({ id: 'P11', maxDamageMultiplierBps: 25000, damage: { base: 40 } });
    expect(q('vi')[1]).toMatchObject({ id: 'P20', damage: { base: 100 } });
    expect(q('sion')[0]).toMatchObject({ id: 'P11', damage: { baseByRank: [30, 45, 60, 75, 90] } });
    expect(q('sion')[1]).toMatchObject({ id: 'P06', damage: { baseByRank: [90, 155, 220, 285, 350] } });
    expect(q('janna')[0]).toMatchObject({ id: 'P11', damage: { base: 55, abilityPowerBps: 5000 } });
    expect(q('janna')[1]).toMatchObject({ id: 'P02', damage: { base: 85, abilityPowerBps: 8000 } });
  });

  it('binds all combat styles, thirty primitives, eight stances, fifteen themes and ten archetypes', () => {
    expect(new Set(LOL_CATALOG.map((h) => h.weaponStance))).toEqual(new Set(WeaponStanceSchema.options));
    expect(new Set(LOL_CATALOG.map((h) => h.vfxTheme))).toEqual(new Set(VfxThemeSchema.options));
    expect(new Set(LOL_CATALOG.map((h) => h.archetype))).toEqual(new Set(ChampionArchetypeSchema.options));
    const skills = LOL_CATALOG.flatMap((h) => SKILL_SLOTS.map((slot) => h.kit[slot]));
    const styles = new Set(skills.map((s) => s.anim!.style));
    const primitives = skills.flatMap((s) => s.primitives);
    for (const p of primitives) if (p.id === 'P24') for (const stage of p.stages) if (stage.anim) styles.add(stage.anim);
    expect(styles).toEqual(new Set(AnimStyleSchema.options.filter((s) => s !== 'airborne_tumble' && s !== 'recall_and_taunt')));
    expect(new Set(primitives.map((p) => p.id))).toEqual(new Set(PrimitiveIdV2Schema.options));
    for (const [slot, style, slugs] of styleChecks)
      for (const slug of slugs) expect(requireLolChampion(slug).kit[slot].anim?.style).toBe(style);
    const q = requireLolChampion('riven').kit.Q.primitives.find((p) => p.id === 'P24')!;
    expect(q.stages.map((stage) => stage.anim)).toEqual(['combo_slash_1', 'combo_slash_2', 'combo_slash_3_flip']);
    for (const [slug, [slot, id]] of Object.entries(signatures)) expect(requireLolChampion(slug).kit[slot].vfxOverride).toBe(id);
    expect(requireLolChampion('blitzcrank').kit.R.vfxOverride).toBe('blitz_static_field');
    expect(
      LOL_CATALOG.slice(0, 112).filter((h) => !LOL_M1_CATALOG.includes(h) && SKILL_SLOTS.some((slot) => h.kit[slot].vfxOverride))
        .map((h) => h.slug)
        .sort()
    ).toEqual(Object.keys(signatures).sort());
    expect(LOL_CATALOG.filter((h) => SKILL_SLOTS.some((s) => h.kit[s].vfxOverride)).length).toBeGreaterThanOrEqual(30);
  });

  it('locks all fifty distinct picks over five complete, ten-ban Fearless drafts using the normal coach', () => {
    let history: FearlessHistory = [];
    const picked = new Set<string>(),
      pool = new Set(LOL_CORE_50_CATALOG.map((h) => h.slug));
    for (let game = 1; game <= 5; game++) {
      const { lockedDraft: d } = runHeuristicDraft({ catalog: LOL_CORE_50_CATALOG, history, gameNumber: game, fearlessDraft: true });
      LockedDraftSchema.parse(d);
      const bans = d.selections.filter((s) => s.action === 'ban');
      expect(bans).toHaveLength(10);
      for (const ban of bans) {
        expect(pool.has(ban.championId)).toBe(true);
        if (game === 5) expect(picked.has(ban.championId)).toBe(true);
      }
      for (const { championId } of Object.values(d.assignments)) {
        expect(picked.has(championId)).toBe(false);
        picked.add(championId);
      }
      if (game < 5) history = appendCompletedGameToFearlessHistory(history, d);
    }
    expect(picked).toEqual(pool);
  });
});
