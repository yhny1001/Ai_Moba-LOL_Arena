import { renderHookNumbers } from './lol-hook-numbers.js';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  DEFAULT_LOL_PATCH, lolGrowthFactorBps, LOL_S16_CONSTANTS, LolBaseStatsSchema, LolPatchSchema,
  LolSnapshotChampionSchema, LolSnapshotSchema, SKILL_SLOTS, TICK_RATE_HZ,
} from '../packages/protocol/src/index.js';
import type {
  ChampionClass, LaneRole, LolBaseStats, LolDamageFormula, LolMilestone, LolSnapshotChampion, LolSnapshotSpell, ResourceType, SkillSlot,
} from '../packages/protocol/src/index.js';

type RosterEntry = { id: string; slug: string; rosterName: string; lane: LaneRole; secondaryLanes: LaneRole[]; milestone: LolMilestone };
function lane(milestone: LolMilestone, lane: LaneRole, entries: [string, string, string?, LaneRole?][]): RosterEntry[] {
  return entries.map(([id, rosterName, slug, secondary]) => ({
    id, rosterName, slug: slug ?? id.toLowerCase(), milestone, lane, secondaryLanes: secondary ? [secondary] : [],
  }));
}

// Specification §§7 and 8.1, in draft order. Riot ID, roster name, optional slug and secondary lane.
export const roster = [
  ...lane('M1', 'top', [['Darius', '德莱厄斯'], ['Malphite', '墨菲特'], ['Aatrox', '亚托克斯']]),
  ...lane('M1', 'jungle', [['LeeSin', '李青', 'lee_sin'], ['Pyke', '派克', 'pyke', 'support']]),
  ...lane('M1', 'mid', [['Yasuo', '亚索'], ['Orianna', '奥莉安娜'], ['Zed', '劫']]),
  ...lane('M1', 'bot', [['Vayne', '薇恩'], ['Caitlyn', '凯特琳']]),
  ...lane('M1', 'support', [['Thresh', '锤石'], ['Lux', '拉克丝', 'lux', 'mid']]),
  ...lane('M2', 'top', [
    ['Garen', '盖伦'], ['Ornn', '奥恩'], ['Renekton', '雷克顿'], ['Riven', '锐雯'], ['Jax', '贾克斯'], ['Poppy', '波比'], ['Nasus', '内瑟斯'],
  ]),
  ...lane('M2', 'jungle', [
    ['JarvanIV', '嘉文四世', 'jarvan_iv'], ['Vi', '蔚'], ['Amumu', '阿木木'], ['Gragas', '古拉加斯'], ['Khazix', '卡兹克', 'kha_zix'],
    ['XinZhao', '赵信', 'xin_zhao'], ['MonkeyKing', '孙悟空', 'wukong'], ['Graves', '格雷福斯'],
  ]),
  ...lane('M2', 'mid', [
    ['Ahri', '阿狸'], ['Syndra', '辛德拉'], ['Annie', '安妮'], ['Xerath', '泽拉斯'], ['Viktor', '维克托'], ['Talon', '泰隆'], ['Galio', '加里奥'],
  ]),
  ...lane('M2', 'bot', [
    ['Ezreal', '伊泽瑞尔'], ['Ashe', '艾希'], ['Jinx', '金克丝'], ['Lucian', '卢锡安'], ['Kaisa', '卡莎', 'kai_sa'],
    ['Jhin', '烬'], ['Varus', '韦鲁斯'], ['Sivir', '希维尔'],
  ]),
  ...lane('M2', 'support', [
    ['Blitzcrank', '布里茨'], ['Nautilus', '诺提勒斯'], ['Braum', '布隆'], ['Morgana', '莫甘娜'], ['Leona', '蕾欧娜'],
    ['Lulu', '璐璐'], ['Nami', '娜美'], ['Alistar', '阿利斯塔'],
  ]),
  ...lane('M3', 'top', [
    ['Camille', '卡蜜尔'], ['Fiora', '菲奥娜'], ['Mordekaiser', '莫德凯撒'], ['Sett', '瑟提'], ['Rumble', '兰博'],
    ['Kennen', '凯南'], ['Jayce', '杰斯'], ['Gnar', '纳尔'], ['Sion', '赛恩'], ['Shen', '慎'], ['DrMundo', '蒙多医生', 'dr_mundo'],
    ['Gwen', '格温'], ['Pantheon', '潘森'], ['Tryndamere', '泰达米尔'],
  ]),
  ...lane('M3', 'jungle', [
    ['Sejuani', '瑟庄妮'], ['Hecarim', '赫卡里姆'], ['Nidalee', '奈德丽'], ['Kayn', '凯隐'], ['RekSai', '雷克塞', 'rek_sai'],
    ['Skarner', '斯卡纳'], ['Kindred', '千珏'], ['Elise', '伊莉丝'], ['Lillia', '莉莉娅'], ['Diana', '黛安娜'], ['Zac', '扎克'],
    ['Ekko', '艾克'], ['Volibear', '沃利贝尔'],
  ]),
  ...lane('M3', 'mid', [
    ['Yone', '永恩'], ['Leblanc', '乐芙兰'], ['Katarina', '卡特琳娜'], ['Anivia', '艾尼维亚'], ['Cassiopeia', '卡西奥佩娅'],
    ['Ryze', '瑞兹'], ['Veigar', '维迦'], ['Fizz', '菲兹'], ['Lissandra', '丽桑卓'], ['TwistedFate', '崔斯特', 'twisted_fate'],
    ['Velkoz', '维克兹', 'vel_koz'], ['Akali', '阿卡丽'], ['Swain', '斯维因'],
  ]),
  ...lane('M3', 'bot', [
    ['Draven', '德莱文'], ['Xayah', '霞'], ['Tristana', '崔丝塔娜'], ['KogMaw', '克格莫', 'kog_maw'], ['Twitch', '图奇'],
    ['MissFortune', '厄运小姐', 'miss_fortune'], ['Samira', '莎弥拉'], ['Zeri', '泽丽'], ['Senna', '赛娜'], ['Corki', '库奇'], ['Smolder', '斯莫德'],
  ]),
  ...lane('M3', 'support', [
    ['Rakan', '洛'], ['Soraka', '索拉卡'], ['Janna', '迦娜'], ['Sona', '娑娜'], ['Karma', '卡尔玛'], ['Bard', '巴德'],
    ['Rell', '芮尔'], ['Renata', '烈娜塔', 'renata_glasc'], ['Milio', '米利欧'], ['Zyra', '婕拉'], ['Seraphine', '萨勒芬妮'],
  ]),
  ...lane('M4', 'top', [
    ['Ambessa', '安蓓萨'], ['Chogath', '科加斯', 'cho_gath', 'mid'], ['Gangplank', '普朗克'],
    ['Illaoi', '俄洛伊'], ['Irelia', '艾瑞莉娅', 'irelia', 'mid'], ['Kayle', '凯尔'],
    ['Kled', '克烈'], ['KSante', '奎桑提'], ['Olaf', '奥拉夫', 'olaf', 'jungle'],
    ['Quinn', '奎因', 'quinn', 'mid'], ['Singed', '辛吉德'], ['Teemo', '提莫'],
    ['Urgot', '厄加特'], ['Yorick', '约里克'], ['Zaahen', '亚恒', 'zaahen', 'jungle'],
  ]),
  ...lane('M4', 'jungle', [
    ['Belveth', '卑尔维斯'], ['Briar', '贝蕾亚'], ['Evelynn', '伊芙琳'],
    ['Fiddlesticks', '费德提克'], ['Ivern', '艾翁'], ['Karthus', '卡尔萨斯', 'karthus', 'bot'],
    ['MasterYi', '易', 'master_yi'], ['Naafiri', '纳亚菲利', 'naafiri', 'mid'], ['Nocturne', '魔腾'],
    ['Nunu', '努努和威朗普'], ['Rammus', '拉莫斯'], ['Rengar', '雷恩加尔'],
    ['Shyvana', '希瓦娜'], ['Trundle', '特朗德尔', 'trundle', 'top'], ['Udyr', '乌迪尔', 'udyr', 'top'],
    ['Warwick', '沃里克', 'warwick', 'top'],
  ]),
  ...lane('M4', 'mid', [
    ['Akshan', '阿克尚'], ['AurelionSol', '奥瑞利安·索尔', 'aurelion_sol'], ['Aurora', '阿萝拉', 'aurora', 'top'],
    ['Azir', '阿兹尔'], ['Heimerdinger', '黑默丁格', 'heimerdinger', 'top'], ['Kassadin', '卡萨丁'],
    ['Malzahar', '玛尔扎哈'], ['Mel', '梅尔', 'mel', 'support'], ['Qiyana', '奇亚娜', 'qiyana', 'jungle'],
    ['Taliyah', '塔莉垭', 'taliyah', 'jungle'], ['Vex', '薇古丝'], ['Vladimir', '弗拉基米尔', 'vladimir', 'top'],
    ['Zoe', '佐伊'],
  ]),
  ...lane('M4', 'bot', [
    ['Kalista', '卡莉丝塔'], ['Locke', '洛克'], ['Nilah', '尼菈'],
    ['Yunara', '芸阿娜'], ['Ziggs', '吉格斯', 'ziggs', 'mid'],
  ]),
  ...lane('M4', 'support', [
    ['Brand', '布兰德', 'brand', 'jungle'], ['Maokai', '茂凯', 'maokai', 'jungle'], ['TahmKench', '塔姆', 'tahm_kench', 'top'],
    ['Taric', '塔里克'], ['Zilean', '基兰', 'zilean', 'mid'],
  ]),
];

type OfficialSpell = Pick<LolSnapshotSpell, 'id' | 'name' | 'description' | 'maxrank' | 'cooldown' | 'cost' | 'range'> & { tooltip: string };
interface OfficialChampion {
  id: string; key: string; name: string; title: string; partype: string; tags: ChampionClass[]; stats: LolBaseStats;
  passive: { name: string; description: string }; spells: OfficialSpell[];
}
type FormulaPart = {
  __type: string; mNumber?: number; mEffectIndex?: number; mDataValue?: string; mCoefficient?: number;
  mStat?: number; mStatFormula?: number; mSubpart?: FormulaPart; mPart1?: FormulaPart; mPart2?: FormulaPart;
  mSubparts?: FormulaPart[]; mBuffName?: string; mAbilityResource?: number;
  mLevel1Value?: number; mInitialBonusPerLevel?: number;
  mBreakpoints?: { mLevel?: number; mBonusPerLevelAtAndAfter?: number; mAdditionalBonusAtThisLevel?: number }[];
  mStartValue?: number; mEndValue?: number; mScaleByStatProgressionMultiplier?: boolean;
};
type Calculation = { __type: string; mFormulaParts?: FormulaPart[]; mMultiplier?: FormulaPart; mDisplayAsPercent?: boolean;
  mModifiedGameCalculation?: string; mOverrideSpellLevel?: number };
interface GameSpell {
  // S16 BIN files use name/values. Older releases use mName/mValues.
  DataValues?: { name?: string; values?: number[]; mName?: string; mValues?: number[] }[];
  mEffectAmount?: { value?: number[] }[];
  cooldownTime?: number[]; mana?: number[]; castRange?: number[];
  mMaxAmmo?: number[]; mAmmoRechargeTime?: number[]; mAmmoUsed?: number[];
  mSpellCalculations?: Record<string, Calculation>;
  mCastTime?: number; spellCastTime?: number;
  mMissileSpec?: { movementComponent?: { mSpeed?: number } };
}
type GameBin = Record<string, {
  spells?: string[]; mCharacterPassiveSpell?: string; mSpell?: GameSpell;
  damagePerLevelModifiable?: { baseValue?: number }; damagePerLevel?: number;
  attackSpeedRatioModifiable?: { baseValue?: number }; attackSpeedRatio?: number; critDamageMultiplier?: number;
  basicAttack?: { mAttackDelayCastOffsetPercent?: number; mAttackCastTime?: number; mAttackTotalTime?: number;
    mAttackDelayCastOffsetPercentAttackSpeedRatio?: number };
}>;

function slots<T>(value: (slot: SkillSlot, index: number) => T): Record<SkillSlot, T> {
  return { Q: value('Q', 0), W: value('W', 1), E: value('E', 2), R: value('R', 3) };
}
function resourceType({ id, partype }: OfficialChampion): ResourceType {
  if (id === 'Graves' || id === 'Jhin') return 'ammo';
  if (partype === '勇气') return 'courage';
  if (partype === '残暴') return 'ferocity';
  if (partype === '猩红冲刺') return 'crimson_rush';
  if (partype === '能量') return 'energy';
  if (['怒气', '豪意', '热量'].includes(partype)) return 'fury';
  return partype === '法力' ? 'mana' : 'none';
}
const toTicks = (sec: number) => Math.round(sec * TICK_RATE_HZ);
const toCenti = (value: number) => Math.round(value * 100);
function windupFraction(attack: GameBin[string]['basicAttack']) {
  if (attack?.mAttackDelayCastOffsetPercent !== undefined) return 0.3 + attack.mAttackDelayCastOffsetPercent;
  if (attack?.mAttackCastTime !== undefined && attack.mAttackTotalTime && attack.mAttackTotalTime > 0)
    return attack.mAttackCastTime / attack.mAttackTotalTime;
}
function derive(stats: LolBaseStats, spells: Record<SkillSlot, OfficialSpell>,
  attackWindupBps: number, attackWindupAsRatioBps: number): LolSnapshotChampion['simDerived'] {
  const ratio = stats.attackSpeedRatio ?? stats.attackspeed;
  return {
    moveSpeed: Math.round(stats.movespeed / 2), attacksPerThousandTicks: Math.round(stats.attackspeed * 50),
    attackSpeedGrowthBps: toCenti(stats.attackspeedperlevel),
    attackSpeedRatioPerThousandTicks: Math.round(ratio * 50), attackSpeedRatioBps: Math.round(ratio * 10000),
    critDamageBps: stats.critDamageMultiplier === undefined ? LOL_S16_CONSTANTS.critDamageBps : Math.round(stats.critDamageMultiplier * 10000),
    attackWindupBps, attackWindupAsRatioBps,
    regenPer5Centi: { health: toCenti(stats.hpregen), healthGrowth: toCenti(stats.hpregenperlevel),
      mana: toCenti(stats.mpregen), manaGrowth: toCenti(stats.mpregenperlevel) },
    growthPerLevelCenti: {
      health: toCenti(stats.hpperlevel), mana: toCenti(stats.mpperlevel), attackDamage: toCenti(stats.attackdamageperlevel),
      armor: toCenti(stats.armorperlevel), magicResist: toCenti(stats.spellblockperlevel),
    },
    cooldownTicksByRank: slots(slot => spells[slot].cooldown.map(toTicks)), costByRank: slots(slot => spells[slot].cost),
  };
}

// Game BIN rank arrays include an unused rank zero. Some spells have six ranks or just one.
function ranks(values: number[] | undefined, count: number) {
  if (!values || values.length <= count) return undefined;
  const byRank = values.slice(1, count + 1);
  return byRank.every(Number.isFinite) ? byRank : undefined;
}
type Stat = keyof LolDamageFormula['ratiosBpsByRank'];
type ProductBase = NonNullable<LolDamageFormula['statProducts']>[number]['quantity'];
type Factor = Stat | 'bonusAttackSpeed' | 'critChance' | 'critBonus' | `buff:${string}`;
type Term = { value: number; factors: Factor[] };
type Curve = Pick<LolDamageFormula, 'charLevelBreakpoints' | 'charLevelInterpolation'>;
type SpellData = NonNullable<LolSnapshotSpell['communityDragon']>;
type Reference = { name: string; owner?: string; factor?: Stat; scale: number; percent: boolean };

const healthStats: Record<string, ProductBase> = {
  最大: 'targetMaxHealth', 额外: 'targetBonusHealth', 已损失: 'targetMissingHealth', 当前: 'targetCurrentHealth',
};

// References joined by "+" are one damage amount. Ranges, alternate hits and executes are separate amounts.
function damageReferences(spell: OfficialSpell): Reference[][] {
  const groups: Reference[][] = [];
  const tooltip = spell.tooltip
    .replace(/(处决<\/danger>低于)<scaleAD>(.*?)<\/scaleAD>生命值/g, '$1<trueDamage>$2</trueDamage>生命值')
    .replace(/(对英雄造成伤害的)({{[\w\s*]+}}%)/g, '$1<trueDamage>$2已记录伤害</trueDamage>')
    .replace(/(攻击发射一支造成)({{[\w\s]+}}%)伤害/g, '$1<physicalDamage>$2普攻伤害</physicalDamage>');
  for (const tag of tooltip.matchAll(/<(physicalDamage|magicDamage|trueDamage)>([\s\S]*?)<\/\1>/gi)) {
    const body = tag[2]!;
    if (/攻击力|攻击速度|穿透|伤害减免|物理吸血/.test(body) && !/造成|物理伤害|魔法伤害|真实伤害/.test(body)) continue;
    let end = 0;
    for (const match of body.matchAll(/{{\s*(?:spell\.(\w+):)?(\w+)(?:\*(-?\d+(?:\.\d+)?))?\s*}}/gi)) {
      const after = body.slice(match.index + match[0].length);
      const health = /^\s*%?\s*(?:目标的?|该目标的?|被擒英雄的?|的)?(最大|额外|已损失|当前)生命值/.exec(after)?.[1];
      const name = match[2]!;
      let factor: Stat | undefined = health ? healthStats[health] : undefined;
      if (after.startsWith('迸发豪意值')) factor = 'expendedGrit';
      if (after.startsWith('%已记录伤害')) factor = 'recordedDamage';
      if (after.startsWith('%普攻伤害')) factor = 'basicAttackDamage';
      if (/percenttad$/i.test(name)) factor = 'attackDamage';
      const ref = { name, owner: match[1]?.toLowerCase(), factor, scale: Number(match[3] ?? 1), percent: /^\s*%/.test(after) };
      if (end && /外加|加上|[+＋]/.test(body.slice(end, match.index))) groups.at(-1)!.push(ref);
      else groups.push([ref]);
      end = match.index + match[0].length;
    }
  }
  return groups;
}

function advertisesDamage(tooltip: string) {
  const plain = tooltip.replace(/{{[^}]+}}|<[^>]+>/g, '');
  return /造成[^。；，]{0,48}(?:物理|魔法|真实)伤害(?!降低|减少|减免)/u.test(plain);
}

// Some tooltips describe the hit without embedding its BIN key. Accept an unambiguous flat or
// execute amount only. Never substitute a healing, monster-cap or unrelated scaling array.
function unreferencedDamage(spell: OfficialSpell, data: SpellData): Reference[] | undefined {
  if (!advertisesDamage(spell.tooltip) || Object.keys(data.calculations).length) return undefined;
  const fields = Object.keys(data.dataValuesByRank).filter(k => /damage|ratio|coefficient|scal(?:e|ing)/i.test(k));
  const base = fields.find(k => /^(?:base)?damage$/i.test(k));
  if (!base || fields.some(k => k !== base && !/^executedamage$/i.test(k))) return undefined;
  const refs: Reference[] = [{ name: base, percent: false, scale: 1 }];
  const execute = fields.find(k => /^executedamage$/i.test(k));
  if (execute) {
    if (!/已损失生命值/.test(spell.tooltip) || !data.dataValuesByRank[execute]!.every(v => v >= 0 && v <= 1)) return undefined;
    refs.push({ name: execute, factor: 'targetMissingHealth', percent: false, scale: 1 });
  }
  return refs;
}

// Unresolved BIN keys use lower-case FNV-1a (e.g. Varus Q's TotalDamageMin).
function binHash(name: string): string {
  let hash = 0x811c9dc5;
  for (const c of name.toLowerCase()) hash = Math.imul(hash ^ c.charCodeAt(0), 0x01000193);
  return '{' + (hash >>> 0).toString(16).padStart(8, '0') + '}';
}
function namedEntry<T>(record: Record<string, T>, key: string) {
  const lower = key.toLowerCase(), hash = binHash(lower);
  return Object.entries(record).find(([name]) => name.toLowerCase() === lower || name === hash || (lower.startsWith('{') && binHash(name) === lower));
}
function sampleLevel(slot: SkillSlot, rank: number, count: number) {
  const levels = slot === 'R' ? (count === 3 ? [6, 11, 16] : [1, 6, 11, 16]) : [1, 4, 7, 9, 13, 16];
  return levels[rank] ?? 18;
}
function levelValue(part: FormulaPart, level: number, curve: Curve): number {
  if (part.__type === 'ByCharLevelInterpolationCalculationPart') {
    const start = part.mStartValue ?? 0, end = part.mEndValue ?? 0;
    const progression = part.mScaleByStatProgressionMultiplier;
    curve.charLevelInterpolation = { start, end, ...(progression && { scaleByStatProgression: true }) };
    const fraction = progression ? lolGrowthFactorBps(level) / 170000 : (level - 1) / 17;
    return start + (end - start) * fraction;
  }
  const level1Value = part.mLevel1Value ?? 0;
  const breakpoints = (part.mBreakpoints ?? []).map(b => ({
    level: b.mLevel ?? 1,
    ...(b.mBonusPerLevelAtAndAfter !== undefined && { bonusPerLevelAtAndAfter: b.mBonusPerLevelAtAndAfter }),
    ...(b.mAdditionalBonusAtThisLevel !== undefined && { bonusAtLevel: b.mAdditionalBonusAtThisLevel }),
  }));
  if (part.mInitialBonusPerLevel) breakpoints.unshift({ level: 1, bonusPerLevelAtAndAfter: part.mInitialBonusPerLevel });
  curve.charLevelBreakpoints = { level1Value, breakpoints };
  let value = level1Value, slope = 0;
  for (let l = 1; l <= level; l++) {
    for (const b of breakpoints) if (b.level === l) {
      slope = b.bonusPerLevelAtAndAfter ?? 0;
      value += b.bonusAtLevel ?? 0;
    }
    if (l > 1) value += slope;
  }
  return value;
}

const constant = (value: number): Term[] => [{ value, factors: [] }];
const variable = (factor: Factor): Term[] => [{ value: 1, factors: [factor] }];
function multiply(a: Term[], b: Term[]): Term[] {
  return a.flatMap(left => b.map(right => ({ value: left.value * right.value, factors: [...left.factors, ...right.factors] })));
}
function statTerms(part: FormulaPart): Term[] | undefined {
  const formula = part.mStatFormula ?? 0;
  if (formula !== 0 && formula !== 2) return undefined;
  if (part.__type === 'AbilityResourceByCoefficientCalculationPart') {
    if (!part.mAbilityResource) return variable(formula === 2 ? 'bonusMana' : 'maxMana');
    return undefined;
  }
  switch (part.mStat ?? 0) {
    case 0: return variable(formula === 2 ? 'bonusAbilityPower' : 'abilityPower');
    case 1: return variable(formula === 2 ? 'bonusArmor' : 'armor');
    case 2: return variable(formula === 2 ? 'bonusAttackDamage' : 'attackDamage');
    case 4: return formula === 2 ? variable('bonusAttackSpeed') : undefined;
    case 6: return variable(formula === 2 ? 'bonusMagicResist' : 'magicResist');
    case 7: return variable(formula === 2 ? 'bonusMoveSpeed' : 'moveSpeed');
    case 8: return variable('critChance');
    case 9: return formula === 2 ? variable('critBonus') : [...constant(1), ...variable('critBonus')];
    case 12: return variable(formula === 2 ? 'bonusHealth' : 'maxHealth');
    case 29: return variable('lethality');
  }
}
type RankContext = { data: SpellData; rank: number; level: number; curve: Curve };
function sumParts(parts: FormulaPart[] | undefined, ctx: RankContext): Term[] | undefined {
  if (!parts?.length) return undefined;
  const result: Term[] = [];
  for (const part of parts) {
    const terms = evaluatePart(part, ctx);
    if (!terms) return undefined;
    result.push(...terms);
  }
  return result;
}
function evaluatePart(part: FormulaPart | undefined, ctx: RankContext): Term[] | undefined {
  if (!part) return undefined;
  switch (part.__type) {
    case 'NumberCalculationPart': return constant(part.mNumber ?? 0);
    case 'NamedDataValueCalculationPart': {
      const value = namedEntry(ctx.data.dataValuesByRank, part.mDataValue ?? '')?.[1][ctx.rank];
      return value === undefined ? undefined : constant(value);
    }
    case 'EffectValueCalculationPart': {
      const value = ctx.data.effectAmountsByRank[(part.mEffectIndex ?? 0) - 1]?.[ctx.rank];
      return value === undefined ? undefined : constant(value);
    }
    case 'ByCharLevelBreakpointsCalculationPart':
    case 'ByCharLevelInterpolationCalculationPart': return constant(levelValue(part, ctx.level, ctx.curve));
    case 'SumOfSubPartsCalculationPart': return sumParts(part.mSubparts, ctx);
    case 'ProductOfSubPartsCalculationPart': {
      const a = evaluatePart(part.mPart1, ctx), b = evaluatePart(part.mPart2, ctx);
      return a && b ? multiply(a, b) : undefined;
    }
    case 'BuffCounterByCoefficientCalculationPart':
    case 'BuffCounterByNamedDataValueCalculationPart':
    case 'AbilityResourceByCoefficientCalculationPart':
    case 'StatByCoefficientCalculationPart':
    case 'StatByNamedDataValueCalculationPart':
    case 'StatBySubPartCalculationPart': {
      const stat = part.__type.startsWith('BuffCounter') ? (part.mBuffName && variable('buff:' + part.mBuffName as Factor)) : statTerms(part);
      const coefficient = part.__type.endsWith('ByNamedDataValueCalculationPart')
        ? evaluatePart({ ...part, __type: 'NamedDataValueCalculationPart' }, ctx)
        : part.__type === 'StatBySubPartCalculationPart' ? evaluatePart(part.mSubpart, ctx) : constant(part.mCoefficient ?? 0);
      return stat && coefficient ? multiply(stat, coefficient) : undefined;
    }
  }
}
function calculation(name: string, ctx: RankContext, seen = new Set<string>()): { terms: Term[]; percent: boolean } | undefined {
  const entry = namedEntry(ctx.data.calculations, name);
  if (!entry || seen.has(entry[0])) return undefined;
  seen.add(entry[0]);
  const calc = entry[1] as Calculation;
  if (!calc || typeof calc !== 'object') return undefined;
  let terms: Term[] | undefined, percent = calc.mDisplayAsPercent ?? false;
  if (calc.__type === 'GameCalculationModified' && calc.mModifiedGameCalculation) {
    const parent = calculation(calc.mModifiedGameCalculation, calc.mOverrideSpellLevel
      ? { ...ctx, rank: calc.mOverrideSpellLevel - 1 } : ctx, seen);
    if (!parent) return undefined;
    terms = parent.terms;
    percent ||= parent.percent;
  } else if (calc.__type === 'GameCalculation') terms = sumParts(calc.mFormulaParts, ctx);
  if (!terms) return undefined;
  if (calc.mMultiplier) {
    const multiplier = evaluatePart(calc.mMultiplier, ctx);
    if (!multiplier) return undefined;
    terms = multiply(terms, multiplier);
  }
  return { terms, percent };
}

function referenceTerms(ref: Reference, ctx: RankContext) {
  const entry = namedEntry(ctx.data.calculations, ref.name);
  const field = namedEntry(ctx.data.dataValuesByRank, ref.name);
  const effect = /^e(\d+)$/i.exec(ref.name);
  const value = field?.[1][ctx.rank] ?? (effect ? ctx.data.effectAmountsByRank[Number(effect[1]) - 1]?.[ctx.rank] : undefined);
  const calc = entry ? calculation(entry[0], ctx) : value === undefined ? undefined : { terms: constant(value), percent: false };
  if (!calc || ((ref.percent || calc.percent) && !ref.factor)) return undefined;
  const scale = ref.scale / (ref.percent && (!calc.percent || ref.scale !== 1) ? 100 : 1);
  const terms = multiply(calc.terms, [{ value: scale, factors: ref.factor ? [ref.factor] : [] }]);
  const name = entry?.[0] ?? field?.[0] ?? ref.name;
  return { name: name.startsWith('{') ? ref.name : name, terms };
}

// Collect equal monomials before rounding. This retains HP × AP and buff-stack terms, as well as
// the distinction between chance-only crit scaling and chance × (crit damage - 1).
function writeRank(formula: LolDamageFormula, rank: number, terms: Term[]): boolean {
  const sums = new Map<string, number>();
  for (const { value, factors } of terms) {
    const key = [...factors].sort().join('|');
    sums.set(key, (sums.get(key) ?? 0) + value);
  }
  // Factor (1 + coefficient × bonus attack speed) out of the whole hit.
  const speed = new Map<string, number>();
  for (const [key, value] of sums) {
    const factors = key.split('|'), at = factors.indexOf('bonusAttackSpeed');
    if (at < 0) continue;
    factors.splice(at, 1);
    speed.set(factors.join('|'), value);
    sums.delete(key);
  }
  if (speed.size) {
    if (sums.size !== speed.size) return false;
    let scale: number | undefined;
    for (const [key, value] of sums) {
      const scaled = speed.get(key);
      if (scaled === undefined || !value) return false;
      const candidate = Math.round(scaled / value * 10000);
      if (candidate < 0 || (scale !== undefined && scale !== candidate)) return false;
      scale = candidate;
    }
    (formula.bonusAttackSpeedScaleBpsByRank ??= Array<number>(formula.baseByRank.length).fill(0))[rank] = scale!;
  }
  const basic = new Map<string, number>(), crit = new Map<string, number>();
  let usesCritDamage = false;
  for (const [key, value] of sums) {
    if (!value) continue;
    const factors = key.split('|');
    if (factors.includes('critChance')) {
      const remainder = factors.filter(f => f !== 'critChance' && f !== 'critBonus');
      const withDamage = factors.includes('critBonus');
      if (crit.size && withDamage !== usesCritDamage) return false;
      usesCritDamage = withDamage;
      crit.set(remainder.join('|'), value);
    } else if (factors.includes('critBonus')) return false;
    else basic.set(key, value);
  }
  if (crit.size) {
    if (basic.size !== crit.size) return false;
    for (const [key, value] of basic) {
      const coefficient = crit.get(key);
      if (coefficient === undefined) return false;
      const scale = Math.round(coefficient / value * 10000);
      if (scale < 0 || (formula.critScaleBps !== undefined && formula.critScaleBps !== scale)) return false;
      formula.critScaleBps = scale;
    }
    if (!usesCritDamage) formula.critScaleUsesCritDamage = false;
  }
  const zeros = () => Array<number>(formula.baseByRank.length).fill(0);
  for (const [key, value] of basic) {
    const factors = key.split('|');
    if (!key) {
      if (value < 0) return false;
      formula.baseByRank[rank] = Math.round(Math.fround(value));
    } else if (factors.length === 1) {
      const values = key.startsWith('buff:') ? ((formula.buffRatiosBpsByRank ??= {})[key.slice(5)] ??= zeros())
        : (formula.ratiosBpsByRank[key as Stat] ??= zeros());
      values[rank] = Math.round(Math.fround(value * 10000));
    } else {
      const quantity = factors.find(f => f === 'expendedGrit' || Object.values(healthStats).includes(f as ProductBase)) as ProductBase | undefined;
      if (factors.length !== 2 || !quantity) return false;
      const other = factors.find(f => f !== quantity);
      if (!other) return false;
      const per = other.startsWith('buff:') ? { buff: other.slice(5) } : other as Stat;
      const products = formula.statProducts ??= [];
      let product = products.find(p => p.quantity === quantity && (typeof per === 'string' ? p.per === per : typeof p.per === 'object' && p.per.buff === per.buff));
      if (!product) {
        product = { quantity, per, coefficientPpmByRank: zeros() };
        products.push(product);
      }
      product.coefficientPpmByRank[rank] = Math.round(Math.fround(value * 1_000_000));
    }
  }
  return true;
}
function damageFormula(refs: Reference[], slot: SkillSlot, count: number, source: (owner?: string) => SpellData | undefined): LolDamageFormula | undefined {
  function compile(atLevel?: number) {
    const formula: LolDamageFormula = { name: '', baseByRank: Array<number>(count).fill(0), ratiosBpsByRank: {} };
    for (let rank = 0; rank < count; rank++) {
      const terms: Term[] = [], names: string[] = [];
      for (const ref of refs) {
        const data = source(ref.owner);
        if (!data) return undefined;
        const parsed = referenceTerms(ref, { data, rank, level: atLevel ?? sampleLevel(slot, rank, count), curve: formula });
        if (!parsed) return undefined;
        terms.push(...parsed.terms);
        names.push(parsed.name);
      }
      formula.name = names.join('+');
      if (!writeRank(formula, rank, terms)) return undefined;
    }
    return formula;
  }
  const formula = compile();
  if (formula?.charLevelBreakpoints || formula?.charLevelInterpolation) {
    const levels = Array.from({length:18}, (_, i) => compile(i + 1)!);
    if (levels.some(level => level.baseByRank.some((value, r) => value !== formula.baseByRank[r])))
      formula.baseByLevelByRank = levels.map(level => level.baseByRank);
  }
  return formula;
}

function namedValues(spell: GameSpell): Record<string, number[]> {
  const values: Record<string, number[]> = {};
  for (const d of spell.DataValues ?? []) {
    const name = d.name ?? d.mName, series = d.values ?? d.mValues;
    if (name && series?.every(Number.isFinite)) values[name] = series;
  }
  return values;
}
function communityData(path: string, spell: GameSpell, count: number): NonNullable<LolSnapshotSpell['communityDragon']> {
  const dataValuesByRank: Record<string, number[]> = {};
  const rankZero: Record<string, number> = {};
  for (const [key, values] of Object.entries(namedValues(spell))) {
    const series = ranks(values, count);
    if (series) { dataValuesByRank[key] = series; if (values[0] !== series[0]) rankZero[key] = values[0]!; }
  }
  const ammo = ranks(spell.mMaxAmmo, count), recharge = ranks(spell.mAmmoRechargeTime, count);
  // Some spells have a hidden counter but spend no ammunition (e.g. LeBlanc R).
  if (ammo?.some(cap => cap > 1) && recharge && !spell.mAmmoUsed?.every(cost => cost === 0)) {
    dataValuesByRank.mMaxAmmo = ammo;
    dataValuesByRank.mAmmoRechargeTime = recharge;
  }
  // Rengar's basic abilities recharge one normal cast independently of Ferocity.
  if (recharge && /^Characters\/Rengar\/Spells\/Rengar([QWE])Ability\/Rengar\1$/.test(path))
    dataValuesByRank.mAmmoRechargeTime = recharge;
  const castDelay = spell.mCastTime ?? (path === 'Characters/XinZhao/Spells/XinZhaoRAbility/XinZhaoR' && spell.spellCastTime !== undefined
    ? Number(spell.spellCastTime.toFixed(6)) : undefined);
  const speed = spell.mMissileSpec?.movementComponent?.mSpeed;
  return { spellPath: path, dataValuesByRank, ...(Object.keys(rankZero).length && {rankZero}), calculations: spell.mSpellCalculations ?? {},
    effectAmountsByRank: (spell.mEffectAmount ?? []).map(e => ranks(e.value, count) ?? null),
    ...(castDelay !== undefined && castDelay >= 0 && { castDelayTicks: toTicks(castDelay) }),
    ...(speed !== undefined && speed > 0 && { projectileSpeed: Math.round(speed / TICK_RATE_HZ) }),
  };
}

// Explicit estimates only. The champion's official attack damage and growth anchor the base curve.
// Utility spells without advertised damage get a zero estimate, including heals and shields.
const fallbackScaling: Record<ChampionClass, [Stat, number]> = {
  Fighter: ['attackDamage', 6000], Tank: ['armor', 3000], Assassin: ['bonusAttackDamage', 8000],
  Mage: ['abilityPower', 6000], Marksman: ['attackDamage', 7000], Support: ['abilityPower', 3500],
};
function placeholder(stats: LolBaseStats, role: ChampionClass, s: OfficialSpell, slot: SkillSlot, mentionsDamage: boolean): LolSnapshotSpell['damage'] {
  if (!mentionsDamage && !advertisesDamage(s.tooltip))
    return { source: 'no_direct_damage', formulas: [{ name: 'no_direct_damage_listed', baseByRank: Array<number>(s.maxrank).fill(0), ratiosBpsByRank: {} }] };
  const [stat, ratio] = fallbackScaling[role], weight = slot === 'R' ? 2 : 1;
  return { source: 'role_placeholder', formulas: [{ name: role + '_estimate', baseByRank: Array.from({ length: s.maxrank }, (_, i) =>
    Math.round(weight * (stats.attackdamage + 5 * i * stats.attackdamageperlevel))),
  ratiosBpsByRank: { [stat]: Array<number>(s.maxrank).fill(ratio) } }] };
}
/** Re-evaluate the original tooltip and BIN expressions, independently of the saved projection. */
export function compileSpellFormulas(raw: OfficialSpell, slot: SkillSlot, communityDragon: SpellData | undefined,
  passiveData: LolSnapshotChampion['passive']['communityDragon']) {
  const { id, maxrank } = raw;
  let passive: SpellData | undefined;
  function source(owner?: string) {
    if (!owner || owner === id.toLowerCase()) return communityDragon;
    if (passiveData && passiveData.spellPath.split('/').at(-1)?.toLowerCase() === owner) {
      passive ??= { spellPath: passiveData.spellPath, calculations: passiveData.calculations,
        dataValuesByRank: Object.fromEntries(Object.entries(passiveData.dataValues).flatMap(([key, v]) => {
          const values = ranks(v, maxrank);
          return values ? [[key, values]] : [];
        })), effectAmountsByRank: passiveData.effectAmounts.map(v => ranks(v ?? undefined, maxrank) ?? null) };
      return passive;
    }
  }
  const references = damageReferences(raw), formulas: LolDamageFormula[] = [];
  if (communityDragon) for (const group of references) {
    const result = damageFormula(group, slot, maxrank, source);
    if (result && !formulas.some(f => f.name === result.name)) formulas.push(result);
  }
  if (!formulas.length && communityDragon) {
    const group = unreferencedDamage(raw, communityDragon);
    const result = group && damageFormula(group, slot, maxrank, source);
    if (result) formulas.push(result);
  }
  return { references, formulas };
}
export function snapshotChampion(entry: RosterEntry, h: OfficialChampion, bin: GameBin | undefined, previous?: LolSnapshotChampion): LolSnapshotChampion {
  if (h.id !== entry.id || h.spells.length !== SKILL_SLOTS.length) throw new Error('Unexpected Riot champion or spell count for ' + entry.id);
  const stats = LolBaseStatsSchema.parse(h.stats);
  const paths = Object.keys(bin ?? {});
  const root = bin?.[paths.find(p => p.toLowerCase() === ('characters/' + h.id + '/characterrecords/root').toLowerCase()) ?? ''];
  const cachedGrowth = !root && previous?.statSources?.attackdamageperlevel === 'cdragon' ? previous.stats.attackdamageperlevel : undefined;
  const growth = root?.damagePerLevelModifiable?.baseValue ?? root?.damagePerLevel ?? cachedGrowth;
  const statSources: NonNullable<LolSnapshotChampion['statSources']> = {};
  if (stats.attackdamageperlevel === 0 && growth !== undefined && Number.isFinite(growth) && growth > 0) {
    stats.attackdamageperlevel = growth;
    statSources.attackdamageperlevel = 'cdragon';
  }
  const ratio = root?.attackSpeedRatioModifiable?.baseValue ?? root?.attackSpeedRatio;
  const mult = root?.critDamageMultiplier;
  stats.attackSpeedRatio = ratio ?? previous?.stats.attackSpeedRatio ?? stats.attackspeed;
  stats.critDamageMultiplier = mult ?? previous?.stats.critDamageMultiplier ?? LOL_S16_CONSTANTS.critDamageBps / 10000;
  if (ratio !== undefined || previous?.statSources?.attackSpeedRatio) statSources.attackSpeedRatio = 'cdragon';
  if (mult !== undefined || previous?.statSources?.critDamageMultiplier) statSources.critDamageMultiplier = 'cdragon';
  const attack = root?.basicAttack;
  const windup = windupFraction(attack), windupRatio = attack?.mAttackDelayCastOffsetPercentAttackSpeedRatio;
  const cachedTiming = attack ? undefined : previous?.simDerived;
  const attackWindupBps = windup === undefined ? cachedTiming?.attackWindupBps ?? 2500 : Math.max(1000, Math.min(4500, Math.round(windup * 10000)));
  const attackWindupAsRatioBps = windupRatio === undefined ? cachedTiming?.attackWindupAsRatioBps ?? 10000 : Math.round(windupRatio * 10000);
  if (windup !== undefined || windupRatio !== undefined || (!attack && previous?.statSources?.attackWindup))
    statSources.attackWindup = 'cdragon';
  const hasStatSources = Object.keys(statSources).length > 0;
  const passivePath = root?.mCharacterPassiveSpell, passiveSpell = passivePath ? bin?.[passivePath]?.mSpell : undefined;
  const passiveData = passiveSpell && passivePath ? {
    spellPath: passivePath, dataValues: namedValues(passiveSpell), effectAmounts: (passiveSpell.mEffectAmount ?? []).map(e => e.value ?? null),
    calculations: passiveSpell.mSpellCalculations ?? {},
    ...(passiveSpell.cooldownTime && { cooldownTime: passiveSpell.cooldownTime }),
    ...(passiveSpell.mana && { mana: passiveSpell.mana }), ...(passiveSpell.castRange && { castRange: passiveSpell.castRange }),
  } : previous?.passive.name === h.passive.name ? previous.passive.communityDragon : undefined;
  const official = slots((_, i) => h.spells[i]!);
  const spells = slots((slot, index): LolSnapshotSpell => {
    const raw = official[slot], sameId = (p: string) => p.split('/').at(-1)?.toLowerCase() === raw.id.toLowerCase();
    const primary = root?.spells?.[index];
    const path = primary && sameId(primary) ? primary : paths.find(sameId);
    const game = path ? bin?.[path]?.mSpell : undefined;
    const { id, name, description, tooltip, maxrank, cost, range } = raw;
    const saved = previous?.spells[slot];
    const cached = !game && saved?.id === id && saved.maxrank === maxrank ? saved : undefined;
    const communityDragon = path && game ? communityData(path, game, maxrank) : cached?.communityDragon;
    // These actives publish their base cooldown as a named BIN value. Passive and ammo zeros
    // stay in the source snapshot; their match cast intervals belong to the champion design.
    const cooldownKey = id === 'VeigarDarkMatter' ? 'BaseCooldown' : id === 'RakanE' ? 'Cooldown' : undefined;
    const binCooldown = cooldownKey && communityDragon?.dataValuesByRank[cooldownKey];
    const cooldown = raw.cooldown.map((seconds, rank) => seconds || binCooldown?.[rank] || 0);
    const textAndRanks = { id, name, description, tooltip, maxrank, cooldown, cost, range };
    const { references, formulas } = compileSpellFormulas(raw, slot, communityDragon, passiveData);
    // Preserve the indices used by earlier kits and append newly supported BIN expressions.
    const published = entry.milestone === 'M4' ? formulas : [...formulas.filter(f=>!f.bonusAttackSpeedScaleBpsByRank), ...formulas.filter(f=>f.bonusAttackSpeedScaleBpsByRank)];
    return { ...textAndRanks, ...(communityDragon && { communityDragon }),
      damage: published.length ? { source: 'cdragon', formulas: published } : placeholder(stats, h.tags[0]!, raw, slot, references.length > 0),
    };
  });
  return { ...entry, key: h.key,
    // zh_CN uses "title" for the champion's personal name and "name" for the epithet.
    name: h.title, title: h.name, tags: h.tags, partype: h.partype, resourceType: resourceType(h), stats,
    ...(hasStatSources && { statSources }),
    source: hasStatSources || passiveData || SKILL_SLOTS.some(slot => spells[slot].communityDragon) ? 'ddragon+cdragon' : 'ddragon',
    passive: { name: h.passive.name, description: h.passive.description, ...(passiveData && { communityDragon: passiveData }) },
    spells, simDerived: derive(stats, spells, attackWindupBps, attackWindupAsRatioBps),
  };
}

async function fetchJson<T>(url: string): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(18_000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return await response.json() as T;
    } catch (cause) {
      if (i === 2) throw new Error('Cannot fetch ' + url, { cause });
      await delay(250 * (i + 1));
    }
  }
}

export function communityDragonForPatch(patch: string) {
  const base = 'https://raw.communitydragon.org/';
  const release = patch.split('.').slice(0, 2).join('.');
  let latest: Promise<{ version: string }> | undefined;
  return async (riotId: string): Promise<GameBin> => {
    const id = riotId.toLowerCase();
    const path = '/game/data/characters/' + id + '/' + id + '.bin.json';
    try {
      return await fetchJson<GameBin>(base + release + path);
    } catch (error) {
      latest ??= fetchJson<{ version: string }>(base + 'latest/content-metadata.json');
      if (!(await latest).version.startsWith(release + '.')) throw error;
      return fetchJson<GameBin>(base + 'latest' + path);
    }
  };
}

async function sync(patch: string) {
  const file = fileURLToPath(new URL('../packages/hero-catalog/data/lol-patch-' + patch + '.snapshot.json', import.meta.url));
  let prior: LolSnapshotChampion[] = [];
  try {
    const frozen = LolSnapshotSchema.safeParse(JSON.parse(await readFile(file, 'utf8')));
    if (frozen.success && frozen.data.patch === patch) prior = frozen.data.champions;
    else console.warn('Cached snapshot does not match the current patch and schema. Fetching all official records.');
  } catch (error) {
    if (error instanceof SyntaxError) console.warn('Cached snapshot contains invalid JSON. Fetching all official records.');
    else if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const champions: LolSnapshotChampion[] = [];
  const fetchCommunity = communityDragonForPatch(patch);
  let live = 0, community = 0;
  async function download(entry: RosterEntry) {
    const saved = prior.find(h => h.id === entry.id && h.slug === entry.slug);
    const [riot, extra] = await Promise.allSettled([
      fetchJson<{ version: string; data: Record<string, OfficialChampion> }>(
        'https://ddragon.leagueoflegends.com/cdn/' + patch + '/data/zh_CN/champion/' + entry.id + '.json'),
      fetchCommunity(entry.id),
    ]);
    let h: OfficialChampion;
    if (riot.status === 'rejected') {
      if (!saved) throw riot.reason;
      console.warn(entry.id + ': using frozen Riot record for ' + patch);
      h = { ...saved, name: saved.title, title: saved.name, spells: SKILL_SLOTS.map(slot => saved.spells[slot]),
        stats: { ...saved.stats, attackdamageperlevel: saved.statSources?.attackdamageperlevel ? 0 : saved.stats.attackdamageperlevel } };
    } else {
      const champion = riot.value.data?.[entry.id];
      if (riot.value.version !== patch || !champion) throw new Error('Riot patch or champion mismatch for ' + entry.id);
      h = champion;
      live++;
    }
    if (extra.status === 'fulfilled') {
      try {
        const champion = LolSnapshotChampionSchema.parse(snapshotChampion(entry, h, extra.value, saved));
        community++;
        return champion;
      } catch (error) {
        console.warn(entry.id + ': unusable CommunityDragon record:', error instanceof Error ? error.message : error);
      }
    } else console.warn(entry.id + ': CommunityDragon unavailable, using same-patch data or labelled estimates');
    return snapshotChampion(entry, h, undefined, saved);
  }
  // Promise.all preserves roster order, regardless of response order. Bound requests and peak BIN memory.
  for (let i = 0; i < roster.length; i += 6) champions.push(...await Promise.all(roster.slice(i, i + 6).map(download)));
  const snapshot = LolSnapshotSchema.parse({ patch, locale: 'zh_CN', champions });
  await mkdir(dirname(file), { recursive: true });
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx' });
    await rename(temporary, file);
  } finally { await rm(temporary, { force: true }); }
  if (patch === DEFAULT_LOL_PATCH) await writeFile(
    new URL('../packages/rift-sim/src/hook-numbers.generated.ts', import.meta.url), renderHookNumbers(snapshot));
  const skills = champions.flatMap(h => Object.values(h.spells)), verified = skills.filter(s => s.damage.source === 'cdragon').length;
  const backfilled = champions.filter(h => h.statSources?.attackdamageperlevel === 'cdragon').length;
  const placeholders = skills.filter(s => s.damage.source === 'role_placeholder').length;
  console.log('Patch %s: %d champions, Riot live %d, CommunityDragon live %d, attack damage growth backfilled %d, active damage from BIN %d/%d, no direct damage %d, role placeholders %d.',
    patch, champions.length, live, community, backfilled, verified, skills.length, skills.length - verified - placeholders, placeholders);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { patch: { type: 'string', default: DEFAULT_LOL_PATCH } } });
  await sync(LolPatchSchema.parse(values.patch));
}
