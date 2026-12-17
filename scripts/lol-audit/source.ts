import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import {
  lolAttackSpeedFromBps, lolStatAtLevel, lolStatCentiAtLevel, SKILL_SLOTS, TICK_RATE_HZ,
} from '../../packages/protocol/src/index.js';
import type {
  LolChampionSpec, LolSnapshot, LolSnapshotChampion, LolSnapshotSpell, SkillPrimitiveSpecV2, SkillSlot,
} from '../../packages/protocol/src/index.js';
import { LOL_CATALOG } from '../../packages/hero-catalog/src/index.js';
import { compileSpellFormulas } from '../lol-sync.js';

type SourceHero = LolSnapshot['champions'][number];
type Spell = SourceHero['spells'][SkillSlot];
type Formula = Spell['damage']['formulas'][number];
type Damage = Extract<SkillPrimitiveSpecV2, { id: 'P01' }>['damage'];
const frozenSnapshot: LolSnapshot = JSON.parse(readFileSync(
  new URL('../../packages/hero-catalog/data/lol-patch-16.23.1.snapshot.json', import.meta.url), 'utf8'));
const levels = [1, 6, 11, 18] as const;
const namedCooldown: Record<string, string> = {
  'rengar.Q': 'mAmmoRechargeTime', 'rengar.W': 'mAmmoRechargeTime', 'rengar.E': 'mAmmoRechargeTime',
  'kalista.E': 'FakedCooldown', 'karthus.Q': 'mAmmoRechargeTime', 'tahm_kench.R': 'DataCooldown',
  'gangplank.E': 'CooldownBetweenBarrels', 'singed.Q': 'ToggleCooldown', 'talon.E': 'DisplayCD',
};
const toTicks = (v: number) => Math.round(v * TICK_RATE_HZ);

// BIN tooltips distinguish total damage over the field, a rate per second, and damage per hit.
const totalZones = new Set([
  'nasus.E', 'wukong.R', 'galio.Q', 'alistar.E', 'jayce.W', 'hecarim.W', 'corki.W', 'rell.R',
  'teemo.R', 'fiddlesticks.R', 'malzahar.R', 'vladimir.W',
]);
const perSecondZones = new Set([
  'amumu.W', 'viktor.R', 'morgana.W', 'rumble.R', 'dr_mundo.W', 'anivia.R', 'cassiopeia.W', 'swain.R',
  'miss_fortune.E', 'singed.Q', 'fiddlesticks.W', 'karthus.E', 'udyr.R', 'aurelion_sol.E', 'yunara.W',
]);

// These frozen formulas are resolved by another action (attack, trap trigger, pet, form, or hook).
// Layer two exercises their prerequisites and checks the resulting real damage.
export const indirectDamage = new Set([
  'pyke.E', 'orianna.E', 'caitlyn.W', 'renekton.R', 'nasus.R', 'annie.E', 'jinx.Q', 'jinx.E', 'jhin.E',
  'fiora.E', 'nidalee.W', 'ekko.W', 'yone.E', 'xayah.W', 'karma.R', 'gangplank.E', 'quinn.R', 'yorick.R',
  'evelynn.W', 'ivern.W', 'ivern.R', 'rammus.W', 'rammus.E', 'azir.W', 'heimerdinger.R', 'malzahar.W',
  'mel.W', 'qiyana.W', 'kalista.W', 'locke.W',
]);

function expectedBarrage(id: string, spell: Spell) {
  const values = spell.communityDragon!.dataValuesByRank;
  if (id === 'lucian.R') return values.NumShots![0]!;
  if (id === 'miss_fortune.R') return values.BaseWaves![0]!;
  if (id === 'aurelion_sol.Q') return Math.round(values.MaxChannelDuration![0]! * 4);
  if (id === 'taliyah.Q') return Number(/挥出(\d+)块石头/.exec(spell.tooltip)?.[1]);
}

function tooltipTypes(spell: Spell) {
  const types = new Map<string, Set<string>>();
  for (const tag of spell.tooltip.matchAll(/<(physical|magic|true)Damage>([\s\S]*?)<\/\1Damage>/gi)) {
    for (const ref of tag[2]!.matchAll(/{{\s*(?:spell\.(\w+):)?(\w+)/gi)) {
      if (ref[1] && ref[1].toLowerCase() !== spell.id.toLowerCase()) continue;
      const k = ref[2]!.toLowerCase(), permitted = types.get(k) ?? new Set<string>();
      permitted.add(tag[1]!.toLowerCase());
      types.set(k, permitted);
    }
  }
  return types;
}

function rankIndices(hero: SourceHero, slot: SkillSlot, count: number) {
  const fourStances = hero.spells.R.maxrank === 6;
  const matchCount = fourStances ? count : slot === 'R' ? 3 : 5;
  const first = slot === 'R' && count === 4 && !fourStances ? 1 : 0;
  return Array.from({ length: matchCount }, (_, i) => Math.min(first + i, count - 1));
}

function panel(h: LolChampionSpec, row: SourceHero, level: number) {
  const s = row.stats, g = h.growthPerLevelCenti!;
  const n = level - 1, growth = n * (7025 + 175 * n);
  const centi = (value: number) => Math.round(value * 100);
  const bps = (value: number) => Math.round(value * 10000);
  const projected = (base: number, per: number) => Math.round(base) + Math.round(centi(per) * growth / 1e6);
  const regen = (base: number, per: number) => centi(base) + Math.round(centi(per) * growth / 10000);
  const asRatio = s.attackSpeedRatio ?? s.attackspeed;
  const attackSpeed = (bps(s.attackspeed) + bps(asRatio) * centi(s.attackspeedperlevel) * growth / 1e8) / 200;
  const official = {
    hp: projected(s.hp, s.hpperlevel), mp: projected(s.mp, s.mpperlevel), ad: projected(s.attackdamage, s.attackdamageperlevel),
    armor: projected(s.armor, s.armorperlevel), mr: projected(s.spellblock, s.spellblockperlevel),
    attacksPerThousandTicks: Math.max(1, Math.min(125, Math.round(attackSpeed))), baseAttackSpeedBps: bps(s.attackspeed),
    attackSpeedRatioBps: bps(asRatio), attackSpeedGrowthBps: centi(s.attackspeedperlevel),
    critDamageBps: bps(s.critDamageMultiplier ?? 2), range: s.attackrange, speedPerTick: Math.round(s.movespeed / 2),
    hpRegenPer5Centi: regen(s.hpregen, s.hpregenperlevel), mpRegenPer5Centi: regen(s.mpregen, s.mpregenperlevel),
  };
  const actual = {
    hp: lolStatAtLevel(h.baseStats.health, g.health, level), mp: lolStatAtLevel(h.baseStats.mana, g.mana, level),
    ad: lolStatAtLevel(h.baseStats.attackDamage, g.attackDamage, level), armor: lolStatAtLevel(h.baseStats.armor, g.armor, level),
    mr: lolStatAtLevel(h.baseStats.magicResist, g.magicResist, level),
    attacksPerThousandTicks: level === 1 ? h.baseStats.attacksPerThousandTicks
      : lolAttackSpeedFromBps(h.baseAttackSpeedBps!, h.attackSpeedRatioBps!, h.attackSpeedGrowthBps!, 0, level),
    baseAttackSpeedBps: h.baseAttackSpeedBps, attackSpeedRatioBps: h.attackSpeedRatioBps, attackSpeedGrowthBps: h.attackSpeedGrowthBps,
    critDamageBps: h.critDamageBps, range: h.baseStats.attackRange, speedPerTick: h.baseStats.moveSpeed,
    hpRegenPer5Centi: lolStatCentiAtLevel(h.hpRegenPer5Centi!, h.hpRegenGrowthPer5Centi!, level),
    mpRegenPer5Centi: lolStatCentiAtLevel(h.mpRegenPer5Centi!, h.mpRegenGrowthPer5Centi!, level),
  };
  return { level, actual, official };
}

function expectedDivisor(id: string, primitive: SkillPrimitiveSpecV2, spell: Spell, index: number, primitiveCount: number, path: string) {
  if (id === 'gnar.R' && primitive.id === 'P25' && path === 'wallDamage')
    return 100 / (spell.communityDragon!.dataValuesByRank.RWallHitDamageMultiplier![0]! - 100);
  if (primitive.id === 'P19') {
    if (totalZones.has(id)) return Math.ceil(primitive.durationTicks / primitive.pulseIntervalTicks);
    if (perSecondZones.has(id)) return TICK_RATE_HZ / primitive.pulseIntervalTicks;
  }
  if (id === 'fiora.R' && primitive.id === 'P29') return primitive.attacks;
  if (id === 'aurelion_sol.Q') return primitiveCount / spell.communityDragon!.dataValuesByRank.MaxChannelDuration![0]!;
  if (id === 'taliyah.Q' && index > 0) return 100 / (100 - spell.communityDragon!.dataValuesByRank.ExtraMissileReducedDamagePercent![0]!);
  return 1;
}

function damageBindings(value: unknown, path = ''): { damage: Damage; path: string }[] {
  if (!value || typeof value !== 'object') return [];
  if ('base' in value && 'attackDamageBps' in value && 'type' in value)
    return [{ damage: value as Damage, path }];
  return Object.entries(value).flatMap(([key, child]) => damageBindings(child, path ? path + '.' + key : key));
}

function damagePresent(d: Damage) {
  return !!(d.formulaName || d.base || d.perRank || d.abilityPowerBps || d.attackDamageBps || d.baseByRank ||
    d.statProducts?.length || d.bonusAttackDamageBps || d.targetMaxHealthBpsByRank || d.extraRatiosBpsByRank);
}

function canonicalFields(d: Damage, count: number) {
  const fields = d as Readonly<Record<string, unknown>>;
  const expand = (stat: string, scalar: string = stat + 'Bps') => {
    const series = fields[stat + 'BpsByRank'] as number[] | undefined;
    return Array.from({ length: count }, (_, i) => series?.[i] ?? Number(fields[scalar] ?? 0));
  };
  const out: Record<string, readonly number[]> = { ...d.extraRatiosBpsByRank };
  for (const name of ['abilityPower','attackDamage','bonusAttackDamage','armor','bonusArmor','bonusMagicResist','maxHealth',
    'bonusHealth','bonusMana','targetMaxHealth','targetMissingHealth','targetCurrentHealth','lethality'])
    out[name] = expand(name, name === 'targetMissingHealth' ? 'missingHealthDamageBps' : name + 'Bps');
  return out;
}

const supplemental: Record<string, string> = {
  'gragas.W': 'MaxHPPercentDamage', 'shen.Q': 'BasePercentHealth', 'kindred.W': 'PercentWolfDamage', 'kindred.E': 'PercentBiteDamage',
};
function bindingMismatch(d: Damage, spell: Spell, id: string, path: string, divisor: number): string | undefined {
  const named = spell.communityDragon!.dataValuesByRank;
  if (id === 'gangplank.Q' && !d.formulaName) {
    const base = named.SpellDamage!, ad = named.ADRatio!.map(v => Math.round(v * 10000));
    if (isDeepStrictEqual(d.baseByRank, base) && d.base === base[0] && d.perRank === base[1]! - base[0]! &&
      Object.entries(canonicalFields(d, spell.maxrank)).every(([k, v]) => v.every((n, i) => n === (k === 'attackDamage' ? ad[i] : 0)))) return;
    return 'named BIN SpellDamage/ADRatio differs';
  }
  const f = spell.damage.formulas.find(candidate => candidate.name === d.formulaName);
  if (!f) return 'missing BIN binding ' + String(d.formulaName);
  if ((d.formulaDivisor ?? 1) !== divisor) return 'divisor ' + (d.formulaDivisor ?? 1) + ' expected ' + divisor;
  const perHit = (values: readonly number[]) => values.map(n => Math.round(n / divisor));
  const base = perHit(f.baseByRank);
  if (!isDeepStrictEqual(d.baseByRank, base) || d.base !== base[0] || d.perRank !== (base[1] ?? base[0]!) - base[0]!)
    return f.name + ' base differs from ' + JSON.stringify(base);
  const second = spell.damage.formulas.find(v => v.name === supplemental[id]);
  const terms: Formula[] = second ? [f, second] : [f];
  const expected: Record<string, number[]> = {};
  for (const formula of terms) {
    for (const [key, series] of Object.entries(formula.ratiosBpsByRank)) {
      const stat = key === 'bonusAbilityPower' ? 'abilityPower' : key;
      expected[stat] = perHit(series).map((v, i) => v + (expected[stat]?.[i] ?? 0));
    }
  }
  const actual = canonicalFields(d, spell.maxrank);
  for (const key of new Set([...Object.keys(actual), ...Object.keys(expected)])) {
    const want = expected[key] ?? Array<number>(spell.maxrank).fill(0);
    const got = actual[key] ?? Array<number>(spell.maxrank).fill(0);
    // Total-attack BIN entries on empowered basic attacks include the ordinary 100% AD hit.
    const ordinaryAttack = path.endsWith('onHitDamage') && key === 'attackDamage' && want.every((v, i) => got[i] === v - 10000);
    if (!ordinaryAttack && !isDeepStrictEqual(got, want)) return f.name + '.' + key + ' ' + JSON.stringify(got) + ' expected ' + JSON.stringify(want);
    const scalarKey = key === 'targetMissingHealth' ? 'missingHealthDamageBps' : key + 'Bps';
    const scalar = (d as Readonly<Record<string, unknown>>)[scalarKey];
    if (scalar !== undefined && scalar !== got[0]) return f.name + '.' + scalarKey + ' rank-one scalar differs';
  }
  const products = terms.flatMap(term => (term.statProducts ?? []).map(p => ({ ...p, coefficientPpmByRank: perHit(p.coefficientPpmByRank) })));
  if (!isDeepStrictEqual(d.statProducts ?? [], products)) return f.name + '.statProducts (ppm) differs';
  const buffs = Object.fromEntries(Object.entries(f.buffRatiosBpsByRank ?? {}).map(([k, v]) => [k, perHit(v)]));
  if (!isDeepStrictEqual(d.buffRatiosBpsByRank ?? {}, buffs)) return f.name + '.buffRatiosBpsByRank differs';
  if (!isDeepStrictEqual(d.baseByLevelByRank, f.baseByLevelByRank?.map(perHit))) return f.name + '.baseByLevelByRank differs';
  if (!isDeepStrictEqual(d.bonusAttackSpeedScaleBpsByRank, f.bonusAttackSpeedScaleBpsByRank) || d.critScaleBps !== f.critScaleBps ||
    d.critScaleUsesCritDamage !== f.critScaleUsesCritDamage) return f.name + ' multiplicative AS/crit differs';
  if (id === 'dr_mundo.Q' && (!isDeepStrictEqual(d.minimumByRank, named.MinimumDamage) ||
      !isDeepStrictEqual(d.monsterCapByRank, named.MaximumMonsterDamage))) return 'BIN min/monster cap differs';
}

export function runSource(catalog: readonly LolChampionSpec[] = LOL_CATALOG, snapshot: LolSnapshot = frozenSnapshot) {
  const violations: string[] = [];
  let panelChecks = 0, panelMatched = 0, slots = 0, bindings = 0, binFormulas = 0, placeholders = 0;
  let supportBindings = 0, indirectSlots = 0, rawSpellRanks = 0;
  function check(key: string, actual: unknown, expected: unknown) {
    if (!isDeepStrictEqual(actual, expected))
      violations.push(key + ': ' + JSON.stringify(actual) + ' expected ' + JSON.stringify(expected));
  }
  check('patch', snapshot.patch, '16.23.1');
  check('snapshot roster', snapshot.champions.length, 166);
  check('distinct snapshot heroes', new Set(snapshot.champions.map(h => h.slug)).size, 166);
  check('catalog roster', catalog.map(h => h.slug), snapshot.champions.map(h => h.slug));
  const bySlug = new Map(catalog.map(h => [h.slug, h]));
  const rows = snapshot.champions.map(row => {
    const h = bySlug.get(row.slug), start = violations.length;
    check(row.slug + ' source', row.source, 'ddragon+cdragon');
    if (!h) {
      violations.push('missing champion ' + row.slug);
      return { slug: row.slug, milestone: row.milestone, levels: [], spells: [], aligned: false };
    }
    const observed = levels.map(level => {
      const values = panel(h, row, level);
      for (const [stat, expected] of Object.entries(values.official)) {
        panelChecks++;
        const actual = values.actual[stat as keyof typeof values.actual];
        if (actual === expected) panelMatched++;
        else check(row.slug + ' Lv' + level + ' ' + stat, actual, expected);
      }
      return { level, panel: values.actual };
    });
    const spells = SKILL_SLOTS.map(slot => {
      const id = row.slug + '.' + slot, spell = row.spells[slot], skill = h.kit[slot], bin = spell.communityDragon;
      const from = violations.length;
      slots++;
      if (!bin) throw new Error(id + ' has no frozen BIN record');
      if (spell.damage.source === 'role_placeholder') {
        placeholders++;
        violations.push(id + ' role_placeholder');
      }
      const indices = rankIndices(row, slot, spell.maxrank);
      rawSpellRanks += spell.maxrank;
      check(id + ' frozen cooldown projection', row.simDerived.cooldownTicksByRank[slot], spell.cooldown.map(toTicks));
      check(id + ' frozen cost projection', row.simDerived.costByRank[slot], spell.cost);
      const cooldown = namedCooldown[id] ? bin.dataValuesByRank[namedCooldown[id]!] : spell.cooldown;
      check(id + '.cooldownTicksByRank', skill.cooldownTicksByRank, indices.map(i => toTicks(cooldown?.[i] ?? NaN)));
      check(id + '.manaCostByRank', skill.manaCostByRank, indices.map(i => spell.cost[i]));
      check(id + '.castRangeByRank', skill.castRangeByRank, spell.range);
      for (const values of [spell.cost, spell.cooldown, spell.range]) {
        if (values.length !== spell.maxrank || !values.every(v => Number.isFinite(v) && v >= 0)) violations.push(id + ' invalid rank array');
      }
      if (bin.dataValuesByRank.mMaxAmmo) {
        check(id + '.charges', skill.charges, bin.dataValuesByRank.mMaxAmmo[0]);
        check(id + '.rechargeTicksByRank', skill.rechargeTicksByRank, indices.map(i => toTicks(bin.dataValuesByRank.mAmmoRechargeTime![i]!)));
      }
      // Recompute signed coefficients and HP × stat products from the raw BIN tree and tooltip percentages.
      const rebuilt = compileSpellFormulas(spell as unknown as LolSnapshotSpell, slot, bin as unknown as NonNullable<LolSnapshotSpell['communityDragon']>,
        row.passive.communityDragon as unknown as LolSnapshotChampion['passive']['communityDragon']).formulas;
      const published = row.milestone === 'M4' ? rebuilt : [...rebuilt.filter(f=>!f.bonusAttackSpeedScaleBpsByRank), ...rebuilt.filter(f=>f.bonusAttackSpeedScaleBpsByRank)];
      const official = spell.damage.formulas.filter(f => f.name !== 'no_direct_damage_listed');
      if (!isDeepStrictEqual(published, official)) violations.push(id + ' stored formula differs from raw BIN calculations');
      binFormulas += published.length;
      const supportCalculations: string[] = [];
      const bound: { primitive: string; path: string; formula: string; divisor: number }[] = [];
      const seen = new Set<string>(), schools = tooltipTypes(spell);
      const barrage = expectedBarrage(id, spell);
      if (barrage !== undefined) check(id + ' BIN projectile count', skill.primitives.length, barrage);
      let delay = 0;
      for (const [index, primitive] of skill.primitives.entries()) {
        delay += primitive.castDelayTicks;
        if (primitive.id === 'P17' && primitive.numberKey) {
          supportBindings++;
          supportCalculations.push(primitive.numberKey);
          if (!Object.hasOwn(bin.calculations, primitive.numberKey))
            violations.push(id + ' missing BIN ' + primitive.mode + ' calculation ' + primitive.numberKey);
        }
        if (primitive.id === 'P18' && bin.dataValuesByRank.WAttackSpeedAmount) {
          const values = bin.dataValuesByRank;
          const speed = values.WAttackSpeedAmount!.map(percent => Math.round(percent * 100));
          check(id + ' attack-speed bonus', primitive.attackSpeedBps, speed[0]);
          check(id + ' attack-speed rank bonuses', primitive.attackSpeedBpsByRank, speed);
          check(id + ' attack-speed duration', primitive.durationTicks, toTicks(values.WAttackSpeedDuration![0]!));
          check(id + ' champion-hit haste', primitive.onChampionHitHaste, {
            bonusBps: Math.round(values.WMoveSpeedAmount![0]! * 100),
            durationTicks: toTicks(values.WMoveSpeedDuration![0]!),
          });
        }
        if (primitive.id === 'P06' && primitive.centerTrueDamageBps !== undefined) {
          const center = bin.dataValuesByRank.TrueDamageConversion;
          if (!center || center.some(v => Math.round(v * 10000) !== primitive.centerTrueDamageBps))
            violations.push(id + ' true-damage conversion differs from BIN');
        }
        if (![primitive.range,primitive.width,primitive.radius,primitive.projectileSpeed].every(v => Number.isInteger(v) && v >= 0))
          violations.push(id + ' illegal cast geometry at primitive ' + index);
        for (const { path, damage } of damageBindings(primitive)) {
          if (!damagePresent(damage)) continue;
          const key = JSON.stringify([barrage === undefined ? 0 : delay, { ...primitive, castDelayTicks: 0 }, path]);
          if (seen.has(key)) violations.push(id + ' duplicate damage at tick ' + delay + ' on ' + path);
          seen.add(key);
          bindings++;
          const divisor = expectedDivisor(id, primitive, spell, index, skill.primitives.length, path);
          const school = damage.formulaName && schools.get(damage.formulaName.split('+')[0]!.toLowerCase());
          if (school && !school.has(damage.type)) violations.push(id + ' ' + damage.formulaName + ' damage type ' + damage.type + ' expected ' + [...school].join('/'));
          const mismatch = bindingMismatch(damage, spell, id, path, divisor);
          if (mismatch) violations.push(id + ' ' + primitive.id + '.' + path + ' ' + mismatch);
          bound.push({ primitive: primitive.id, path, formula: damage.formulaName ?? 'SpellDamage/ADRatio', divisor });
        }
      }
      if (spell.damage.source === 'cdragon' && !bound.length && !indirectDamage.has(id)) violations.push(id + ' missing direct damage binding');
      if (!bound.length && indirectDamage.has(id)) indirectSlots++;
      return { slot, source: spell.damage.source, indirectDamage: !bound.length && indirectDamage.has(id), rawRanks: spell.maxrank, castRangeByRank: skill.castRangeByRank,
        cooldownTicksByRank: skill.cooldownTicksByRank, manaCostByRank: skill.manaCostByRank,
        binFormulas: published.map(f => f.name), damageBindings: bound, supportCalculations, aligned: violations.length === from };
    });
    return { slug: row.slug, milestone: row.milestone, archetype: h.archetype, levels: observed, spells, aligned: violations.length === start };
  });
  return { rows, violations, summary: { heroes: rows.length, levels: rows.length * levels.length, slots, panelChecks, panelMatched,
    panelAlignment: panelChecks ? panelMatched / panelChecks : 0, binFormulas, bindings, supportBindings, indirectSlots, rawSpellRanks, rolePlaceholders: placeholders } };
}
