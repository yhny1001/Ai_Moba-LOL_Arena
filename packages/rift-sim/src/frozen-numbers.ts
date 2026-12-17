import { lolGrowthFactorBps, lolStatAtLevel, projectFrozenDamage } from '@arena/protocol';
import type { DeepReadonly, LolDamageFormula, SkillSlot } from '@arena/protocol';
import { baseHealthAtLevel, baseStat, critChanceBps, lolCritMultiplierBps } from './entities.js';
import type { DamageSpec, Hero, Unit } from './entities.js';
import { hookNumbers } from './hook-numbers.generated.js';

type Slot = SkillSlot | 'P';
interface Source {
  rankZero?: Readonly<Record<string,number>>;
  values: Readonly<Record<string, readonly number[]>>;
  effects: readonly (readonly number[] | null)[];
  calculations: Readonly<Record<string, unknown>>;
  formulas: readonly DeepReadonly<LolDamageFormula>[];
}
export type FrozenChampion = Readonly<Record<Slot, Source>>;
interface Node {
  __type: string;
  mNumber?: number; mDataValue?: string; mEffectIndex?: number; mCoefficient?: number;
  mStat?: number; mStatFormula?: number; mBuffName?: string; mModifiedGameCalculation?: string;
  mOverrideSpellLevel?: number; mFormulaParts?: Node[]; mMultiplier?: Node; mSubparts?: Node[];
  mSubpart?: Node; mPart1?: Node; mPart2?: Node; mLevel1Value?: number; mInitialBonusPerLevel?: number;
  mBreakpoints?: {mLevel?: number; mBonusPerLevelAtAndAfter?: number; mAdditionalBonusAtThisLevel?: number}[];
  mStartValue?: number; mEndValue?: number; mScaleByStatProgressionMultiplier?: boolean; mCeiling?: number; mFloor?: number;
  StartDataValue?: string; EndDataValue?: string; values?: number[]; mSpellCalculationKey?: string;
  '{91d404a5}'?: string; '{b2cd0eb0}'?: string; '{bbd778a2}'?: string;
  '{9823b29a}'?: {level:number; '{ae9b464d}'?:string; '{b0d8b2ac}'?:string}[];
  buffName?: string; Coefficient?: number;
}
const aliases = new WeakMap<object, Map<string,string>>();
function lookup<T>(record: Readonly<Record<string,T>>, key: string): T | undefined {
  if (Object.hasOwn(record,key)) return record[key];
  let names = aliases.get(record);
  if (!names) {
    names = new Map();
    for (const name of Object.keys(record).sort()) {
      const lower = name.toLowerCase();
      names.set(lower,name);
      let hash = 0x811c9dc5;
      for (const char of lower) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
      names.set('{' + (hash >>> 0).toString(16).padStart(8,'0') + '}', name);
    }
    aliases.set(record,names);
  }
  let name = names.get(key.toLowerCase());
  if (name === undefined && !key.startsWith('{')) {
    let hash = 0x811c9dc5;
    for (const char of key.toLowerCase()) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
    name = names.get('{' + (hash >>> 0).toString(16).padStart(8,'0') + '}');
  }
  return name === undefined ? undefined : record[name];
}
function source(h: Hero, slot: Slot) {
  const raw = hookNumbers[h.spec.slug]?.[slot];
  if (!raw) throw new Error('Missing frozen BIN source ' + h.spec.slug + '.' + slot);
  return raw;
}
/** Active spell arrays start at rank one; passive BIN arrays retain their original unused index zero. */
export function frozenValue(h: Hero, slot: Slot, key: string, rank?: number): number {
  const raw = source(h,slot);
  if (slot !== 'P' && (rank ?? h.skills[slot].rank) === 0 && raw.rankZero) {
    const unlearned = lookup(raw.rankZero,key);
    if (unlearned !== undefined) return unlearned;
  }
  const effect = /^e(\d+)$/i.exec(key);
  const arr = effect ? raw.effects[Number(effect[1]) - 1] : lookup(raw.values,key);
  if (!arr?.length) throw new Error('Missing frozen value ' + h.spec.slug + '.' + slot + '.' + key);
  const index = slot === 'P'
    ? (rank ?? (arr.length >= 18 ? h.level - Number(arr.length === 18) : 1))
    : (rank ?? h.skills[slot].rank) - 1;
  return arr[Math.max(0,Math.min(index,arr.length - 1))]!;
}
function binStat(h: Hero, id: number, mode: number) {
  const stat = (total: number, base: number) => mode === 2 ? total - base : mode === 1 ? base : total;
  switch (id) {
    case 0: return stat(h.stats.abilityPower,0);
    case 1: return stat(h.stats.armor,baseStat(h,'armor'));
    case 2: return stat(h.stats.attackDamage,baseStat(h,'attackDamage'));
    case 4: return mode === 2
      ? (h.stats.attacksPerThousandTicks-h.spec.baseStats.attacksPerThousandTicks) / Math.max(1,h.spec.attackSpeedRatioPerThousandTicks ?? h.spec.baseStats.attacksPerThousandTicks)
      : stat(h.stats.attacksPerThousandTicks,h.spec.baseStats.attacksPerThousandTicks) / 50;
    case 6: return stat(h.stats.magicResist,baseStat(h,'magicResist'));
    case 7: return 2 * stat(h.stats.moveSpeed,h.spec.baseStats.moveSpeed);
    case 8: return critChanceBps(h)/10000;
    case 9: return stat(lolCritMultiplierBps(h)/10000,1);
    case 12: return stat(h.maxHp,baseHealthAtLevel(h));
    case 16: return h.maxHp ? (h.maxHp - h.hp) / h.maxHp : 0;
    case 29: return h.items.armorPen ?? 0;
    case 31: return stat(h.stats.attackRange,h.spec.baseStats.attackRange);
    default: throw new Error('Unsupported frozen stat ' + id + ' for ' + h.spec.slug);
  }
}
/** Evaluate a BIN calculation in its original units (a percentage returned as .08 is eight percent). */
export function frozenCalculation(h: Hero, slot: Slot, key: string, target?: Unit, rank?: number,
  buffs: Readonly<Record<string,number>> = {}, modeDefaults: Readonly<Record<string,number>> = {}): number {
  const raw = source(h,slot);
  const calculate = (name: string, r: number | undefined, seen: string[]): number => {
    if (seen.includes(name)) throw new Error('Cyclic frozen calculation ' + name);
    const calc = lookup(raw.calculations,name) as Node | undefined;
    if (!calc) return frozenValue(h,slot,name,r);
    const value = (part: Node): number => {
      const child = (n?: Node) => { if (!n) throw new Error('Missing part in '+name); return value(n); };
      switch (part.__type) {
        case 'NumberCalculationPart': return part.mNumber ?? 0;
        case 'NamedDataValueCalculationPart': {
          const field = part.mDataValue!;
          if (Object.hasOwn(modeDefaults, field) && lookup(raw.values, field) === undefined) return modeDefaults[field]!;
          return frozenValue(h,slot,field,r);
        }
        case 'EffectValueCalculationPart': return frozenValue(h,slot,'e'+part.mEffectIndex,r);
        case '{f3cbe7b2}': return calculate(part.mSpellCalculationKey!,r,[...seen,name]);
        case 'ByCharLevelFormulaCalculationPart': {
          const values=part.values!;
          return values[Math.min(h.level,values.length-1)]!;
        }
        case '{ee18a47b}': {
          const start=frozenValue(h,slot,part.StartDataValue!,r), end=frozenValue(h,slot,part.EndDataValue!,r);
          return start+(end-start)*(h.level-1)/17;
        }
        case '{b22609db}': case '{4ce08984}': {
          let total=frozenValue(h,slot,part['{91d404a5}']!,r);
          const initial=part['{bbd778a2}'] ?? part['{b2cd0eb0}'];
          // Riot omits named zero increments from the BIN data-values table.
          const increment = (field?: string) => field && lookup(raw.values,field) !== undefined ? frozenValue(h,slot,field,r) : 0;
          let slope=increment(initial);
          for (let level=2;level<=h.level;level++) {
            const change=part['{9823b29a}']?.find(b=>b.level===level);
            if (change) {
              const at=change['{ae9b464d}'], after=change['{b0d8b2ac}'];
              total+=increment(at);
              slope=increment(after);
            }
            total+=slope;
          }
          return total;
        }
        case 'PercentageOfBuffNameElapsed': {
          const elapsed=buffs[part.buffName!];
          if (elapsed === undefined) throw new Error('Missing elapsed buff fraction '+part.buffName+' in '+name);
          return elapsed * (part.Coefficient ?? 1);
        }
        case 'ByCharLevelInterpolationCalculationPart': {
          const fraction = part.mScaleByStatProgressionMultiplier ? lolGrowthFactorBps(h.level)/170000 : (h.level-1)/17;
          return (part.mStartValue ?? 0) + ((part.mEndValue ?? 0)-(part.mStartValue ?? 0))*fraction;
        }
        case 'ByCharLevelBreakpointsCalculationPart': {
          let result=part.mLevel1Value ?? 0, slope=part.mInitialBonusPerLevel ?? 0;
          for (let level=1; level<=h.level; level++) {
            for (const b of part.mBreakpoints ?? []) if ((b.mLevel ?? 1) === level) {
              slope = b.mBonusPerLevelAtAndAfter ?? 0; result += b.mAdditionalBonusAtThisLevel ?? 0;
            }
            if (level>1) result+=slope;
          }
          return result;
        }
        case 'ProductOfSubPartsCalculationPart': return child(part.mPart1)*child(part.mPart2);
        case 'SumOfSubPartsCalculationPart': return (part.mSubparts ?? []).reduce((s,p)=>s+value(p),0);
        case 'ClampSubPartsCalculationPart': return Math.max(part.mFloor ?? -Infinity,Math.min(part.mCeiling ?? Infinity,(part.mSubparts ?? []).reduce((s,p)=>s+value(p),0)));
        case 'CooldownMultiplierCalculationPart': return 100/(100+(h.items.abilityHaste ?? 0));
        case 'AbilityResourceByCoefficientCalculationPart':
          return (part.mCoefficient ?? 0) * (part.mStatFormula === 2 ? h.items.mana ?? 0 : part.mStatFormula === 1
            ? lolStatAtLevel(h.spec.baseStats.mana,h.spec.growthPerLevelCenti?.mana ?? 0,h.level) : h.maxMana);
        case 'BuffCounterByNamedDataValueCalculationPart':
        case 'BuffCounterByCoefficientCalculationPart': {
          const buff=part.mBuffName!;
          const count=buffs[buff] ?? target?.marks[buff]?.stacks ?? h.marks[buff]?.stacks ?? h.stacks[buff] ?? 0;
          return count * (part.mDataValue ? frozenValue(h,slot,part.mDataValue,r) : part.mCoefficient ?? 0);
        }
        case 'StatByNamedDataValueCalculationPart':
        case 'StatByCoefficientCalculationPart':
        case 'StatBySubPartCalculationPart':
          return binStat(h,part.mStat ?? 0,part.mStatFormula ?? 0) *
            (part.mSubpart ? value(part.mSubpart) : part.mDataValue ? frozenValue(h,slot,part.mDataValue,r) : part.mCoefficient ?? 0);
        default: throw new Error('Unsupported BIN node '+part.__type+' in '+h.spec.slug+'.'+slot+'.'+name);
      }
    };
    let total: number;
    if (calc.__type === 'GameCalculationModified' && calc.mModifiedGameCalculation)
      total=calculate(calc.mModifiedGameCalculation,calc.mOverrideSpellLevel ?? r,[...seen,name]);
    else if (calc.__type === 'GameCalculation') total=(calc.mFormulaParts ?? []).reduce((sum,p)=>sum+value(p),0);
    else throw new Error('Unsupported BIN calculation '+calc.__type+' in '+name);
    return calc.mMultiplier ? total*value(calc.mMultiplier) : total;
  };
  return calculate(key,rank,[]);
}
const projectedDamage = new WeakMap<object, Map<string,DamageSpec>>();
export function frozenDamage(h: Hero, slot: SkillSlot, name: string|number = 0, divisor=1, damageType?: DamageSpec['type']): DamageSpec {
  const raw=source(h,slot);
  const f=typeof name==='number' ? raw.formulas[name] : raw.formulas.find(x=>x.name===name);
  if (!f || !(divisor>0)) throw new Error('Invalid frozen damage '+h.spec.slug+'.'+slot+'.'+name);
  let type=damageType;
  if (!type) for (const p of h.spec.kit[slot].primitives) {
    if ('damage' in p && p.damage) { type=p.damage.type; break; }
    if ('onHitDamage' in p && p.onHitDamage) { type=p.onHitDamage.type; break; }
  }
  if (!type) throw new Error('Specify damage type for '+h.spec.slug+'.'+slot+'.'+name);
  let cached = projectedDamage.get(f);
  if (!cached) { cached = new Map(); projectedDamage.set(f,cached); }
  const key=type+'/'+divisor;
  let damage=cached.get(key);
  if (!damage) { damage=projectFrozenDamage(f,type,divisor); cached.set(key,damage); }
  return damage;
}
