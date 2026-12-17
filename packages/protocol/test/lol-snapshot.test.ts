import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { DEFAULT_LOL_PATCH, LANE_ROLES, LolSnapshotChampionSchema, LolSnapshotSchema, SKILL_SLOTS } from '../src/index.js';
import { communityDragonForPatch, roster, snapshotChampion } from '../../../scripts/lol-sync.js';

const snapshot = LolSnapshotSchema.parse(JSON.parse(readFileSync(
  new URL(`../../hero-catalog/data/lol-patch-${DEFAULT_LOL_PATCH}.snapshot.json`, import.meta.url), 'utf8',
)));
const heroes = snapshot.champions;
function byId(id: string) {
  const hero = heroes.find(h => h.id === id);
  if (!hero) throw new Error('Missing official Riot ID ' + id);
  return hero;
}
function riotRecord(h: ReturnType<typeof byId>, attackdamageperlevel: number) {
  return { id: h.id, key: h.key, name: h.title, title: h.name, partype: h.partype, tags: h.tags, passive: h.passive,
    stats: { ...h.stats, attackdamageperlevel }, spells: SKILL_SLOTS.map(slot => h.spells[slot]) };
}

it('freezes the exact 166 unique champions, batches and primary lanes from the specification', () => {
  expect(snapshot.patch).toBe('16.23.1');
  expect(snapshot.locale).toBe('zh_CN');
  expect(heroes).toHaveLength(166);
  for (const key of ['slug', 'id', 'key'] as const) expect(new Set(heroes.map(h => h[key])).size).toBe(166);
  expect(heroes.map(({ id, slug, rosterName, lane, milestone, secondaryLanes }) =>
    ({ id, slug, rosterName, lane, milestone, secondaryLanes }))).toEqual(roster);
  const spec = readFileSync(new URL('../../../docs/lol-rework-v2-spec.md', import.meta.url), 'utf8');
  const m1 = spec.split('## 7. ')[1]!.split('## 8. ')[0]!;
  const names = [...m1.matchAll(/^\| \*\*(.+?)\*\*（/gm)].map(m => m[1]);
  const batches = spec.split('### 8.1 ')[1]!.split('### 8.2 ')[0]!;
  for (const row of batches.matchAll(/^ {2}- \*\*.+?\*\*：(.+)$/gm))
    names.push(...row[1]!.replace(/（[^）]+）/g, '').split('、'));
  expect(heroes.slice(0, 112).map(h => h.rosterName)).toEqual(names);
  for (const [batch, counts] of [['M1', [3, 2, 3, 2, 2]], ['M2', [7, 8, 7, 8, 8]], ['M3', [14, 13, 13, 11, 11]], ['M4', [15, 16, 13, 5, 5]]] as const)
    expect(LANE_ROLES.map(lane => heroes.filter(h => h.lane === lane && h.milestone === batch).length)).toEqual(counts);
  for (const h of heroes) expect(h.name).toBe(h.id === 'Renata' ? '烈娜塔 · 戈拉斯克' : h.rosterName);
  expect(byId('MonkeyKing')).toMatchObject({ key: '62', name: '孙悟空', slug: 'wukong', lane: 'jungle', milestone: 'M2' });
  expect(byId('Pyke').secondaryLanes).toEqual(['support']);
  expect(byId('Lux').secondaryLanes).toEqual(['mid']);
});

it('accepts the complete previous snapshot and pins the M4 identities and resource bars', () => {
  const published = heroes.slice(0, 112);
  expect(LolSnapshotSchema.safeParse({ ...snapshot, champions: published }).success).toBe(true);
  expect(LolSnapshotSchema.safeParse({ ...snapshot, champions: heroes.slice(0, -1) }).success).toBe(false);
  expect(heroes.slice(112).map(h => h.id).sort()).toEqual(
    ('Akshan Ambessa AurelionSol Aurora Azir Belveth Brand Briar Chogath Evelynn Fiddlesticks Gangplank Heimerdinger Illaoi ' +
     'Irelia Ivern Kalista Karthus Kassadin Kayle Kled KSante Locke Malzahar Maokai MasterYi Mel Naafiri Nilah Nocturne ' +
     'Nunu Olaf Qiyana Quinn Rammus Rengar Shyvana Singed TahmKench Taliyah Taric Teemo Trundle Udyr Urgot Vex Vladimir ' +
     'Warwick Yorick Yunara Zaahen Ziggs Zilean Zoe').split(' ').sort());
  expect(['Kled','Rengar','Ambessa','Vladimir','Belveth'].map(id => byId(id).resourceType))
    .toEqual(['courage','ferocity','energy','crimson_rush','none']);
  expect(byId('Akshan').spells.E.damage.formulas[0]).toMatchObject({
    baseByRank: [8,16,24,32,40], ratiosBpsByRank: { attackDamage: Array(5).fill(2500) },
    bonusAttackSpeedScaleBpsByRank: Array(5).fill(3000),
  });
});

it('recomputes every fixed-point stat and every spell rank from the frozen official values', () => {
  expect(heroes.filter(h => h.stats.attackdamageperlevel === 0).map(h => h.id)).toEqual(['Senna']);
  for (const h of heroes) {
    const { stats, simDerived } = h;
    expect(h.statSources?.attackdamageperlevel, h.id).toBe(h.id === 'Senna' ? undefined : 'cdragon');
    expect(simDerived.moveSpeed, h.id).toBe(Math.round(stats.movespeed / 2));
    expect(simDerived.attacksPerThousandTicks, h.id).toBe(Math.round(stats.attackspeed * 50));
    expect(simDerived.attackSpeedGrowthBps, h.id).toBe(Math.round(stats.attackspeedperlevel * 100));
    expect(simDerived.attackSpeedRatioPerThousandTicks, h.id).toBe(Math.round(stats.attackSpeedRatio! * 50));
    expect(simDerived.attackSpeedRatioBps, h.id).toBe(Math.round(stats.attackSpeedRatio! * 10000));
    expect(simDerived.critDamageBps, h.id).toBe(Math.round(stats.critDamageMultiplier! * 10000));
    expect(simDerived.regenPer5Centi, h.id).toEqual({
      health: Math.round(stats.hpregen * 100), healthGrowth: Math.round(stats.hpregenperlevel * 100),
      mana: Math.round(stats.mpregen * 100), manaGrowth: Math.round(stats.mpregenperlevel * 100),
    });
    expect(simDerived.growthPerLevelCenti, h.id).toEqual({
      health: Math.round(stats.hpperlevel * 100), mana: Math.round(stats.mpperlevel * 100), attackDamage: Math.round(stats.attackdamageperlevel * 100),
      armor: Math.round(stats.armorperlevel * 100), magicResist: Math.round(stats.spellblockperlevel * 100),
    });
    expect(h.passive.name, h.id).toBeTruthy();
    expect(h.passive.description, h.id).toBeTruthy();
    for (const slot of SKILL_SLOTS) {
      const spell = h.spells[slot];
      expect(spell.description, h.id + slot).toBeTruthy();
      expect(spell.range).toHaveLength(spell.maxrank);
      expect(simDerived.cooldownTicksByRank[slot]).toEqual(spell.cooldown.map(seconds => Math.round(seconds * 20)));
      expect(simDerived.costByRank[slot]).toEqual(spell.cost);
    }
  }
  expect(byId('Jayce').spells.Q.maxrank).toBe(6);
  expect(byId('Jayce').spells.R.maxrank).toBe(1);
  expect(byId('Nidalee').spells.R.maxrank).toBe(4);
});

it('pins official anchors including fractional cooldowns, resourceless and energy champions', () => {
  const darius = byId('Darius'), yasuo = byId('Yasuo'), lee = byId('LeeSin'), cait = byId('Caitlyn');
  expect(darius).toMatchObject({ name: '德莱厄斯', title: '诺克萨斯之手', partype: '法力', passive: { name: '出血' },
    stats: { hp: 652, attackdamage: 64, attackdamageperlevel: 5, attackrange: 175, movespeed: 340, attackspeed: 0.625 },
    spells: { R: { name: '诺克萨斯断头台', cost: [100, 100, 0] } },
    simDerived: { moveSpeed: 170, attacksPerThousandTicks: 31, attackSpeedGrowthBps: 100,
      growthPerLevelCenti: { health: 11400, mana: 5800, attackDamage: 500, armor: 520, magicResist: 205 },
      cooldownTicksByRank: { Q: [180, 155, 130, 105, 80], E: [520, 470, 420, 370, 320] } } });
  expect(yasuo).toMatchObject({ partype: '剑意', resourceType: 'none', stats: { hp: 590, attackspeed: 0.697, attackdamageperlevel: 2.5 },
    simDerived: { moveSpeed: 173, attacksPerThousandTicks: 35, attackSpeedGrowthBps: 350,
      growthPerLevelCenti: { attackDamage: 250 }, cooldownTicksByRank: { E: [10, 8, 6, 4, 2] } } });
  expect(cait).toMatchObject({ stats: { hp: 580, attackrange: 650, attackdamage: 62, attackdamageperlevel: Math.fround(3.8), spellblock: 33, spellblockperlevel: 1.1 },
    spells: { R: { range: [3500, 3500, 3500] } },
    simDerived: { moveSpeed: 163, attacksPerThousandTicks: 34, attackSpeedGrowthBps: 400,
      growthPerLevelCenti: { attackDamage: 380 }, costByRank: { Q: [55, 60, 65, 70, 75] } } });
  expect(lee).toMatchObject({ slug: 'lee_sin', partype: '能量', resourceType: 'energy',
    stats: { hp: 645, mp: 200, attackspeed: 0.651, attackdamageperlevel: Math.fround(3.4) },
    spells: { Q: { name: '天音波/回音击' } }, simDerived: { attacksPerThousandTicks: 33, attackSpeedGrowthBps: 300,
      growthPerLevelCenti: { attackDamage: 340 }, cooldownTicksByRank: { W: [160, 160, 160, 160, 160] }, costByRank: { Q: [50, 50, 50, 50, 50] } } });
  expect(byId('Vayne')).toMatchObject({ stats: { attackdamageperlevel: Math.fround(2.35) }, simDerived: { growthPerLevelCenti: { attackDamage: 235 } } });
  expect([byId('Jhin').resourceType, byId('Renekton').resourceType]).toEqual(['ammo', 'fury']);
});

it('keeps raw attack speed ratios, windup, and individual crit multipliers from the character records', () => {
  for (const [id, ratio, windup, windupRatio] of [
    ['Caitlyn', 6250, 1771, 10000], ['Yasuo', 6700, 2200, 10000], ['Jhin', 0, 1562, 10000],
    ['Senna', 4000, 3438, 6000], ['Darius', 6250, 2000, 5000],
  ] as const) expect(byId(id).simDerived).toMatchObject({ attackSpeedRatioBps: ratio, attackWindupBps: windup,
    attackWindupAsRatioBps: windupRatio, critDamageBps: 20000 });
  expect(byId('Ashe').simDerived.critDamageBps).toBe(10000);
  for (const id of ['Alistar', 'Volibear']) {
    expect(byId(id).simDerived.attackWindupBps).toBe(2500);
    expect(byId(id).statSources?.attackWindup).toBeUndefined();
  }
});

it('distinguishes sourced damage terms, conditional formulas and utility spells', () => {
  const darius = byId('Darius');
  expect(darius.spells.Q.damage.source).toBe('cdragon');
  expect(darius.spells.Q.damage.formulas[0]).toMatchObject({ name: 'BladeDamage',
    baseByRank: [50, 80, 110, 140, 170], ratiosBpsByRank: { attackDamage: [10000, 11000, 12000, 13000, 14000] } });
  expect(darius.spells.R.damage.formulas[0]).toMatchObject({ baseByRank: [125, 250, 375], ratiosBpsByRank: { bonusAttackDamage: [7500, 7500, 7500] } });
  expect(byId('LeeSin').spells.Q.communityDragon?.projectileSpeed).toBe(90);
  expect(byId('Malphite').passive.communityDragon?.calculations.PassiveCooldown).toHaveProperty('mFormulaParts');
  expect(byId('Malphite').passive.communityDragon?.castRange).toEqual([0, 0, 0, 0, 0, 0, 0]);
  expect(byId('Lux').spells.R.damage.formulas[0]).toMatchObject({ baseByRank: [300, 400, 500], ratiosBpsByRank: { abilityPower: [12000, 12000, 12000] } });
  expect(byId('Vayne').spells.W.damage.formulas[0]?.ratiosBpsByRank.targetMaxHealth).toEqual([400, 550, 700, 850, 1000]);
  const ultimate = byId('Caitlyn').spells.R;
  expect(ultimate.communityDragon?.calculations.RTotalDamage).toHaveProperty('mMultiplier');
  expect(ultimate.damage).toEqual({ source: 'cdragon', formulas: [{ name: 'RTotalDamage', baseByRank: [300, 475, 650],
    ratiosBpsByRank: { bonusAttackDamage: [10000, 10000, 10000] }, critScaleBps: 3000 }] });
  expect(byId('Vayne').spells.R.damage.formulas[0]).toEqual({ name: 'no_direct_damage_listed', baseByRank: [0, 0, 0], ratiosBpsByRank: {} });
  expect(byId('Sona').spells.W.damage).toEqual({ source: 'no_direct_damage',
    formulas: [{ name: 'no_direct_damage_listed', baseByRank: [0, 0, 0, 0, 0], ratiosBpsByRank: {} }] });
});

it('resolves executions, level curves, charged and isolated hits from their BIN expressions', () => {
  const pyke = byId('Pyke').spells.R.damage;
  expect(pyke.source).toBe('cdragon');
  const pykeLevelBases = [250, 250, 250, 250, 250, 250, 290, 330, 370, 400, 430, 450, 470, 490, 510, 530, 540, 550];
  expect(pyke.formulas[0]).toEqual({ name: 'RDamage', baseByRank: [250, 430, 530],
    baseByLevelByRank: pykeLevelBases.map(base => [base, base, base]),
    charLevelBreakpoints: { level1Value: 250, breakpoints: [
      { level: 7, bonusPerLevelAtAndAfter: 40 }, { level: 10, bonusPerLevelAtAndAfter: 30 },
      { level: 12, bonusPerLevelAtAndAfter: 20 }, { level: 17, bonusPerLevelAtAndAfter: 10 },
    ] }, ratiosBpsByRank: { bonusAttackDamage: [8000,8000,8000], lethality: [15000,15000,15000] } });
  expect(pyke.formulas[1]).toMatchObject({ baseByRank: [125,215,265],
    baseByLevelByRank: pykeLevelBases.map(base => [base / 2, base / 2, base / 2]),
    ratiosBpsByRank: { lethality: [7500,7500,7500] } });
  expect(byId('Garen').spells.R.damage).toMatchObject({ source: 'cdragon', formulas: [
    { baseByRank: [125,200,275], ratiosBpsByRank: { targetMissingHealth: [2500,3000,3500] } },
  ] });
  expect(byId('Mordekaiser').spells.Q.damage).toMatchObject({ source: 'cdragon', formulas: [
    { name: 'QDamage', baseByRank: [80,115,150,185,248], ratiosBpsByRank: { bonusAttackDamage: Array(5).fill(12000), abilityPower: Array(5).fill(7000) } },
    { name: 'EmpoweredDamageTooltip', baseByRank: [104,155,210,268,372], ratiosBpsByRank: { abilityPower: [9100,9450,9800,10150,10500] } },
  ] });
  expect(byId('Ornn').spells.W.damage.formulas[1]).toMatchObject({
    charLevelInterpolation: { start: Math.fround(0.09), end: Math.fround(0.17) },
    ratiosBpsByRank: { targetMaxHealth: [900,1041,1182,1276,1465] },
  });
  expect(byId('Varus').spells.Q.damage.formulas.map(f => f.baseByRank)).toEqual([[50,100,150,200,250], [85,170,255,340,425]]);
  expect(byId('Sivir').spells.Q.damage.formulas[0]).toMatchObject({ critScaleBps: 4000, baseByRank: [60,85,110,135,160],
    ratiosBpsByRank: { bonusAttackDamage: Array(5).fill(7000), abilityPower: Array(5).fill(6000) } });
  expect((['Q','W','E'] as const).map(s => byId('Ryze').spells[s].damage.formulas[0]?.ratiosBpsByRank.bonusMana))
    .toEqual([Array(5).fill(200), Array(5).fill(300), Array(5).fill(200)]);
  expect(byId('Sett').spells.Q.damage.formulas[0]?.statProducts).toEqual([
    { quantity: 'targetMaxHealth', per: 'attackDamage', coefficientPpmByRank: [100,150,200,250,300] },
  ]);
});

it('has no role-based damage estimates across the 48 M1 spells and the full 664-spell snapshot', () => {
  for (const pool of [heroes.filter(h => h.milestone === 'M1'), heroes]) {
    const estimates = pool.flatMap(h => SKILL_SLOTS.filter(s => h.spells[s].damage.source === 'role_placeholder').map(s => h.id + ' ' + s));
    expect(estimates).toEqual([]);
  }
});

it('reads unambiguous named BIN damage without calculation keys and excludes shield-only text', () => {
  const h = byId('Garen'), entry = roster.find(e => e.id === h.id)!;
  const riot = riotRecord(h, 0), path = 'Characters/Garen/Spells/GarenR';
  const bin = { [path]: { mSpell: { mSpellCalculations: {}, DataValues: [
    { name: 'BaseDamage', values: [0,125,200,275] }, { name: 'ExecuteDamage', values: [0,0.25,0.30,0.35] },
  ] } } };
  riot.spells[3] = { ...riot.spells[3]!, tooltip: '造成基础伤害加上目标已损失生命值一定比例的真实伤害。' };
  expect(snapshotChampion(entry, riot, bin).spells.R.damage).toEqual(h.spells.R.damage);
  riot.spells[3].tooltip = '获得护盾，使目标造成的物理和魔法伤害降低。';
  expect(snapshotChampion(entry, riot, bin).spells.R.damage.source).toBe('no_direct_damage');
});

it.each([
  ['modifiable growth takes precedence', 0, { damagePerLevelModifiable: { baseValue: 2.125 }, damagePerLevel: 6 }, 2.125],
  ['only legacy growth is present', 0, { damagePerLevel: 4.75 }, 4.75],
  ['Riot already supplies growth', 3, { damagePerLevelModifiable: { baseValue: 5 } }, 3],
  ['the modifiable value is explicitly zero', 0, { damagePerLevelModifiable: { baseValue: 0 }, damagePerLevel: 7 }, 0],
  ['the matching root lacks growth', 0, {}, 0],
  ['the BIN value is negative', 0, { damagePerLevel: -1 }, 0],
] as const)('resolves growth when %s', (_, riotGrowth, root, expected) => {
  const h = byId('Darius'), entry = roster.find(e => e.id === h.id)!;
  const bin = { 'Characters/DariusClone/CharacterRecords/Root': { damagePerLevel: 99 }, 'characters/DARIUS/characterrecords/root': root };
  const actual = LolSnapshotChampionSchema.parse(snapshotChampion(entry, riotRecord(h, riotGrowth), bin));
  expect(actual.stats.attackdamageperlevel).toBe(expected);
  expect(actual.simDerived.growthPerLevelCenti.attackDamage).toBe(Math.round(expected * 100));
  expect(actual.statSources?.attackdamageperlevel).toBe(expected !== riotGrowth ? 'cdragon' : undefined);
  expect(actual.source).toBe(expected !== riotGrowth ? 'ddragon+cdragon' : 'ddragon');
});

it('reuses same-patch sourced growth and spell data when the BIN is offline', () => {
  const h = byId('LeeSin'), entry = roster.find(e => e.id === h.id)!;
  const official = riotRecord(h, 0);
  const first = snapshotChampion(entry, official, undefined);
  expect(first.source).toBe('ddragon');
  expect(first.statSources).toBeUndefined();
  expect(first.stats.attackdamageperlevel).toBe(0);
  expect(first.simDerived).toEqual({ ...h.simDerived, attackWindupBps: 2500,
    growthPerLevelCenti: { ...h.simDerived.growthPerLevelCenti, attackDamage: 0 } });
  expect(first.spells.Q).toMatchObject({ id: h.spells.Q.id, name: h.spells.Q.name, description: h.spells.Q.description,
    cooldown: h.spells.Q.cooldown, cost: h.spells.Q.cost, range: h.spells.Q.range, damage: { source: 'role_placeholder' } });
  expect(first.spells.Q.communityDragon).toBeUndefined();
  expect(snapshotChampion(entry, official, undefined)).toEqual(first);
  expect(snapshotChampion(entry, official, undefined, h)).toEqual(h);
  expect(snapshotChampion(entry, official, undefined, { ...h, statSources: undefined }).stats.attackdamageperlevel).toBe(0);
});

it('repairs a cached zero and its damage estimate when only the BIN root is available', () => {
  const h = byId('Caitlyn'), entry = roster.find(e => e.id === h.id)!;
  const saved = structuredClone(h);
  delete saved.statSources!.attackdamageperlevel;
  saved.stats.attackdamageperlevel = 0;
  saved.simDerived.growthPerLevelCenti.attackDamage = 0;
  saved.spells.R.damage.formulas[0]!.baseByRank = [124, 124, 124];
  const bin = { 'Characters/Caitlyn/CharacterRecords/Root': { damagePerLevelModifiable: { baseValue: Math.fround(3.8) } } };
  expect(snapshotChampion(entry, riotRecord(h, 0), bin, saved)).toEqual(h);
});

it('uses the root ratio including explicit zero, clamps offset windups, and falls back to cast/total or the default', () => {
  const h = byId('Caitlyn'), entry = roster.find(e => e.id === h.id)!;
  const read = (attack: { mAttackDelayCastOffsetPercent?: number; mAttackCastTime?: number; mAttackTotalTime?: number }) =>
    snapshotChampion(entry, riotRecord(h, 0), { 'Characters/Caitlyn/CharacterRecords/Root': {
      attackSpeedRatioModifiable: { baseValue: 0 }, attackSpeedRatio: 0.625, critDamageMultiplier: 1.5, basicAttack: attack,
    } }).simDerived;
  expect(read({ mAttackDelayCastOffsetPercent: -1, mAttackCastTime: 1, mAttackTotalTime: 4 })).toMatchObject({
    attackSpeedRatioBps: 0, attackSpeedRatioPerThousandTicks: 0, attackWindupBps: 1000, critDamageBps: 15000,
  });
  expect(read({ mAttackDelayCastOffsetPercent: 1 }).attackWindupBps).toBe(4500);
  expect(read({ mAttackCastTime: 0.4, mAttackTotalTime: 2 }).attackWindupBps).toBe(2000);
  expect(read({})).toMatchObject({ attackWindupBps: 2500, attackWindupAsRatioBps: 10000 });
});

it('uses the CommunityDragon release directory first and accepts latest only for the same release', async () => {
  const darius = '/game/data/characters/darius/darius.bin.json';
  const lee = '/game/data/characters/leesin/leesin.bin.json';
  const metadata = '/latest/content-metadata.json';
  const requests: string[] = [];
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
    const path = new URL(String(url)).pathname;
    requests.push(path);
    if (path === metadata) return Response.json({ version: '16.23.8418428+branch.releases-16-23.content.release' });
    if (path === '/16.23' + darius || path === '/latest' + lee) return Response.json({});
    return new Response(null, { status: 404 });
  });
  try {
    const current = communityDragonForPatch(DEFAULT_LOL_PATCH);
    await expect(current('Darius')).resolves.toEqual({});
    expect(requests).toEqual(['/16.23' + darius]);
    await expect(current('LeeSin')).resolves.toEqual({});
    expect(requests.slice(-2)).toEqual([metadata, '/latest' + lee]);
    requests.length = 0;
    await expect(communityDragonForPatch('16.22.1')('LeeSin')).rejects.toThrow('/16.22' + lee);
    expect(requests.at(-1)).toBe(metadata);
    expect(requests).not.toContain('/latest' + lee);
  } finally {
    fetch.mockRestore();
  }
});
