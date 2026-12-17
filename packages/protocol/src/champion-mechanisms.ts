import { SKILL_SLOTS } from './ids.js';
import { lolStatAtLevel, lolAttackSpeedPerThousandTicks } from './lol-math.js';
import type { LaneRole } from './ids.js';
import type { LolChampionSpec, SkillPrimitiveSpecV2 } from './skills-and-heroes.js';

type Spec = LolChampionSpec;
type Primitive = SkillPrimitiveSpecV2;
type Slot = 'passive' | typeof SKILL_SLOTS[number];
type Damage = Extract<Primitive, {id:'P04'}>['damage'];

function shred(d?: Damage) {
  if (!d) return 0;
  const percent = Math.max(d.targetCurrentHealthBps ?? 0, ...(d.targetCurrentHealthBpsByRank ?? []),
    ...(d.targetMaxHealthBpsByRank ?? []));
  return Number(d.type === 'true') + Number(percent > 0);
}

function buildVector(spec: Spec) {
  const stats = spec.baseStats, passive = spec.kit.passive;
  const growth = (key: 'health' | 'armor' | 'attackDamage') => spec.growthPerLevelCenti?.[key] ?? spec.growthPerLevel[key] * 100;
  const projected = (key: 'health' | 'armor' | 'attackDamage') => spec.useLolNonlinearGrowth
    ? lolStatAtLevel(stats[key], growth(key), 13) : stats[key] + 12 * growth(key) / 100;
  const cadence = lolAttackSpeedPerThousandTicks(stats.attacksPerThousandTicks, spec.attackSpeedRatioPerThousandTicks ??
    stats.attacksPerThousandTicks, spec.attackSpeedGrowthBps ?? 0, 0, 13);
  const bulk = projected('health') * (1 + projected('armor') / 100);
  const ranged = stats.attackRange >= 400;
  let selfAsBonus = 0, multiAttack = false;
  const global: { mode: 'none' | 'ally_arrival' | 'beam' | 'targeted_dive' | 'long_reposition' } = { mode: 'none' };
  const stackMarkProfile: {slot:Slot; stacks:number; durationTicks:number; effect:string; trigger:string}[] = [];
  let clumpPullScore = 0, reliableLockTicks = 0, allyOnHitBuffScore = 0, delayedPriority = 0;
  const v = {
    championId: spec.slug, globalReach: 0, globalBeam: 0, engage: 0, payload: 0, knockup: 0, aoe: 0, airborneFollowup: 0,
    mark: 0, attackFrequency: 0, onHit: 0, fastControl: 0, delayedDamage: 0, peel: 0, carry: 0,
    tankShred: 0, waveclear: 0, mobility: 0, companionClump: false, frontline: Number(!ranged && (bulk >= 3650 || bulk >= 3150 && (spec.class === 'Tank' || spec.archetype === 'juggernaut'))),
    slots: {} as Partial<Record<'global'|'engage'|'payload'|'knockup'|'aoe'|'mark'|'control'|'airborne'|'clump'|'delayed'|'peel'|'buff',Slot>>,
  };
  function observe(p: Primitive, slot: Slot) {
    const spell = slot === 'passive' ? undefined : spec.kit[slot];
    const ally = spell?.targetTeam === 'ally' || spell?.targetTeam === 'either';
    const range = Math.max(p.range, ...(spell?.castRangeByRank ?? []),
      p.id === 'P23' && p.followup.kind === 'dash_to_mark' ? p.followup.maxRange ?? 0 : 0);
    const air = Math.max('knockupTicks' in p ? p.knockupTicks : 0,
      p.id === 'P16' && p.effect.kind === 'ally_arrival' ? p.effect.knockupTicks : 0,
      p.id === 'P25' ? p.pathKnockupTicks ?? 0 : 0,
      ...(p.id === 'P24' ? p.stages.map(s => Math.max(s.knockupTicks ?? 0,s.sweetSpot?.knockupTicks ?? 0)) : []));
    if (air > v.knockup) { v.knockup = air; v.slots.knockup = slot; }
    const moving = p.id === 'P07' || p.id === 'P20' || p.id === 'P26' ||
      p.id === 'P23' && p.followup.kind !== 'detonate' || p.id === 'P27' && p.command.kind === 'swap';
    if (moving || p.id === 'P08') v.mobility++;
    if (p.id === 'P16' || (slot === 'R' && moving && Math.max(range, p.id === 'P07' ? p.dashDistance : 0) >= 2000)) {
      global.mode = p.id === 'P16' ? p.effect.kind : (p.id === 'P20' || spell?.targeting === 'unit' || p.id === 'P23' && p.followup.kind === 'dash_to_mark') ? 'targeted_dive' : 'long_reposition';
      v.globalReach = Math.max(range,p.id === 'P07' ? p.dashDistance : 0); v.globalBeam = Number(p.id === 'P16' && p.effect.kind === 'beam'); v.slots.global = slot;
    }
    const entry = spell?.targetTeam === 'ally' ? 0 : p.id === 'P20' ? 3 : ['P07','P03','P21','P12','P26'].includes(p.id) ? 2 : 0;
    if (entry > v.engage) { v.engage = entry; v.slots.engage = slot; }
    const attach = p.id === 'P27' && p.command.kind === 'attach' && p.command.target === 'ally';
    const allyShield = p.id === 'P17' && (ally || spell?.targetTeam !== 'enemy' &&
      (spell?.targeting === 'unit' || p.radius >= 150));
    const payload = attach ? 3 : allyShield || ally && (p.id === 'P18' || p.id === 'P28') ? 1 : 0;
    if (payload > v.payload) { v.payload = payload; v.slots.payload = slot; }
    const control = 'control' in p ? p.control?.kind : p.id === 'P12' ? p.controlKind ?? 'root' : undefined;
    const hard = control && ['stun','suppress','taunt','root','polymorph','knockback'].includes(control);
    const delay = p.castDelayTicks + (p.id === 'P04' ? p.detonationTicks : p.id === 'P12' ? p.tetherTicks : 0);
    if ((hard || air || p.id === 'P03' || p.id === 'P25') && delay <= 20 && p.id !== 'P26') {
      const reliability = (spell?.targeting === 'unit' || spell?.targeting === 'self' ? 2 : 1) + Number(delay <= 8);
      if (reliability > v.fastControl) { v.fastControl = reliability; v.slots.control = slot; }
    }
    if (p.id === 'P21' && p.center === 'companion') v.companionClump = true;
    if (p.id === 'P21' && p.radius > clumpPullScore) { clumpPullScore = p.radius; v.slots.clump = slot; }
    if (hard || air || p.id === 'P03' || p.id === 'P25' || p.id === 'P26') {
      const duration = Math.max(air, p.id === 'P25' ? p.knockbackTicks : p.id === 'P26' ? p.suspendTicks : 0, p.id === 'P12' ? p.rootTicks : 0, p.id === 'P03' ? p.stunTicks : 0,
        'control' in p ? p.control?.durationTicks ?? 0 : 0);
      if (delay <= 20) reliableLockTicks = Math.max(reliableLockTicks,duration);
    }
    if (ally && (p.id === 'P18' && (p.attackSpeedBps > 0 || p.onHitDamage) || p.id === 'P29' && p.onHitDamage)) {
      allyOnHitBuffScore++; v.slots.buff = slot;
    }
    if (p.id === 'P26') { v.airborneFollowup = 1; v.slots.airborne = slot; }
    const area = p.id === 'P02' || p.id === 'P04' || p.id === 'P05' || p.id === 'P06' || p.id === 'P19' ||
      p.id === 'P20' || p.id === 'P21' || p.id === 'P16' && p.effect.kind === 'beam' ||
      p.id === 'P11' && !!spell?.primitives.some(s => ['P02', 'P06', 'P20'].includes(s.id));
    const damage = 'damage' in p ? p.damage : p.id === 'P16' && p.effect.kind === 'beam' ? p.effect.damage : undefined;
    if (area && damage) {
      const rank = slot === 'R' ? 2 : 4;
      const base = damage.baseByRank?.[rank] ?? damage.base + rank * damage.perRank;
      const burst = (base + projected('attackDamage') * damage.attackDamageBps / 10000 +
        120 * damage.abilityPowerBps / 10000) * (p.id === 'P11' ? (p.maxDamageMultiplierBps ?? 10000) / 10000 : 1);
      if (burst >= 220 && burst > v.aoe) { v.aoe = Math.round(burst); v.slots.aoe = slot; }
    }
    if (area && !(p.id === 'P02' && p.heroesOnly)) v.waveclear += 1 / Math.max(1,(spell?.cooldownTicksByRank.at(-1) ?? 100) / 100);
    if (p.id === 'P22' && p.maxStacks > 1) {
      stackMarkProfile.push({slot,stacks:p.maxStacks,durationTicks:p.durationTicks,effect:p.effect.kind,trigger:p.attackTrigger ?? p.trigger});
      v.mark = 1; v.slots.mark = slot; if (p.effect.kind === 'damage') v.tankShred += shred(p.effect.damage); }
    if (p.id === 'P18' && spell?.targetTeam !== 'ally') selfAsBonus = Math.max(selfAsBonus, p.attackSpeedBps, ...(p.attackSpeedBpsByRank ?? []));
    if (p.id === 'P22') selfAsBonus = Math.max(selfAsBonus, ...(p.passiveAttackSpeedBpsByRank ?? []));
    if (p.id === 'P29' && p.attacks > 1 && !ally) multiAttack = true;
    if ((p.id === 'P29' || p.id === 'P18') && p.onHitDamage && !ally) { v.onHit++; v.tankShred += shred(p.onHitDamage); }
    const setupPriority = p.id === 'P27' && p.companionKind === 'trap' ? 4 : p.id === 'P04' && p.detonationTicks >= 12 ? 3
      : p.id === 'P10' && p.deployable.kind === 'turret' ? 2 : p.id === 'P11' || p.id === 'P05' ? 1 : 0;
    if (setupPriority) v.delayedDamage++;
    if (setupPriority > delayedPriority) { delayedPriority = setupPriority; v.slots.delayed = slot; }
    if (p.id === 'P19' && p.grounding || p.id === 'P09' || p.id === 'P25' || p.id === 'P27' && p.companionKind === 'lantern' || payload || control === 'polymorph' || control === 'suppress') {
      v.peel++; v.slots.peel = slot;
    }
    if (p.id === 'P16' && p.effect.kind === 'beam') v.tankShred += shred(p.effect.damage);
    if (p.id === 'P10' && p.deployable.kind === 'turret') v.tankShred += shred(p.deployable.damage);
    if (p.id === 'P23' && p.followup.kind !== 'swap') v.tankShred += shred(p.followup.damage);
    if (p.id === 'P14') v.tankShred += shred(p.openingDamage);
    if ('secondaryDamage' in p) v.tankShred += shred(p.secondaryDamage);
    if ('damage' in p) v.tankShred += shred(p.damage);
    if (p.id === 'P24') v.tankShred += Math.max(...p.stages.map(s => shred(s.damage)));
    if (p.id === 'P06' && p.centerTrueDamageBps) v.tankShred++;
  }
  if (passive.effect.kind === 'primitive') observe(passive.effect.primitive,'passive');
  if (passive.effect.kind === 'damage') {
    v.tankShred += shred(passive.effect.damage);
    if (passive.trigger === 'on_attack' || passive.trigger === 'on_hit') v.onHit++;
  }
  if (passive.effect.kind === 'stat_bonus' && passive.effect.stat === 'attack_speed') selfAsBonus = passive.effect.bonusBps;
  for (const slot of SKILL_SLOTS) for (const p of spec.kit[slot].primitives) observe(p,slot);
  const enhancedCadence = cadence + Math.round((spec.attackSpeedRatioPerThousandTicks ?? stats.attacksPerThousandTicks) * selfAsBonus / 10000);
  // One point per five attacks above 40 per thousand ticks. A multi-hit attack shortens a burst window.
  v.attackFrequency = Math.max(0, Math.floor((enhancedCadence - 40) / 5)) + Number(multiAttack);
  if (spec.powerSpike === 'late' && !v.mobility && (stats.attackRange >= 450 || spec.class === 'Mage' ||
    spec.archetype === 'hyper_adc' || growth('attackDamage') >= 400)) v.carry = 1;
  Object.freeze(v.slots);
  return Object.freeze({...v, globalMode:global.mode, allyPayloadDelivery:v.payload, diveEngageScore:v.engage, clumpPullScore,
    reliableLockTicks, knockupScore:v.knockup, airborneOrClusterPayoff:Math.max(v.airborneFollowup*2,Number(v.aoe > 0)),
    stackMarkProfile:Object.freeze(stackMarkProfile.map(mark=>Object.freeze(mark))), autoCadenceScore:v.attackFrequency,
    allyOnHitBuffScore, fastImmobilizeScore:v.fastControl, delayedHighBurstScore:v.delayedDamage,
    immobileHyperCarryScore:v.carry, antiDivePeelScore:v.peel, tankShredScore:v.tankShred, waveclearScore:v.waveclear});
}
export type ChampionMechanismVector = ReturnType<typeof buildVector>;
const vectors = new WeakMap<Spec,ChampionMechanismVector>();
export function extractChampionMechanismVector(spec: Spec): ChampionMechanismVector {
  let vector = vectors.get(spec);
  if (!vector) { vector = buildVector(spec); vectors.set(spec,vector); }
  return vector;
}

export const SYNERGY_MECHANISM_LABELS = Object.freeze({
  payload_delivery:'携带增益进场', global_arrival:'跨图支援', airborne_followup:'击飞接大', aoe_followup:'聚怪衔接范围伤害',
  onhit_buff:'攻速与附伤增益',
  mark_proc:'印记与普攻集火', cc_setup:'定身衔接延迟伤害', carry_peel:'保护后排核心',
  tank_shred:'百分比或真实伤害削坦', anti_dive:'反突进保护', waveclear:'清线化解推进',
} as const);
export type SynergyMechanismTag = keyof typeof SYNERGY_MECHANISM_LABELS;
export type SynergyMechanism = SynergyMechanismTag;
type Mechanism = SynergyMechanism;
export type PairSynergyResult = { score:number; mechanisms:Mechanism[]; labelZh:string; executionLogicZh:string };
type PairResult = PairSynergyResult;
type PairPlan = { score:number; executionLogicZh:string };
function evaluatePairSynergy(specA:Spec, roleA:LaneRole, specB:Spec, roleB:LaneRole, plans?:Map<string,number>): PairResult {
  const a = extractChampionMechanismVector(specA), b = extractChampionMechanismVector(specB);
  const mechanisms: Mechanism[] = [];
  let best = 0, labelZh = '常规协作', executionLogicZh = '技能组没有明确的直接衔接，可按常规分工处理兵线、视野与集火。';
  function match(key:Mechanism, score:number, text:string) {
    if (plans && score > (plans.get(text) ?? 0)) plans.set(text,score);
    if (!mechanisms.includes(key)) mechanisms.push(key);
    if (score > best) { best = score; labelZh = SYNERGY_MECHANISM_LABELS[key]; executionLogicZh = text; }
  }
  function direction(x:ChampionMechanismVector, y:ChampionMechanismVector, n:string, m:string) {
    if (x.payload === 3 && x.companionClump && y.engage && y.mobility)
      match('payload_delivery',97,`${n}先用${x.slots.payload}将载荷附着于${m}，待${m}用${y.slots.engage}突进敌群后，${n}再用${x.slots.clump}以载荷为中心聚拢敌人。`);
    else if (x.payload && y.engage && (y.fastControl || y.mobility))
      match('payload_delivery',x.payload === 3 && y.mobility ? 97 : 70 + y.engage,`${n}先用${x.slots.payload}支援${m}，${m}用${y.slots.engage}切入，队友跟进集火。`);
    if (x.globalReach && !y.globalReach && (y.engage || y.fastControl))
      match('global_arrival',90 + y.engage,`${m}先用${y.slots.control ?? y.slots.engage}留人，${n}从另一侧用${x.slots.global}${x.globalBeam ? '远程覆盖交战区' : '赶到交战区'}。`);
    if (x.knockup && y.airborneFollowup)
      match('airborne_followup',98,`${n}用${x.slots.knockup}击飞，${m}在目标落地前用${y.slots.airborne}覆盖目标。`);
    if ((x.clumpPullScore || x.knockup) && y.aoe) {
      const setup = x.clumpPullScore ? `${x.slots.clump}聚拢敌人` : `${x.slots.knockup}击飞目标`;
      match('aoe_followup',84,`${n}用${setup}，${m}紧接着用${y.slots.aoe}覆盖受控区域。`);
    }
    if (x.allyOnHitBuffScore && (y.attackFrequency || y.onHit || y.carry))
      match('onhit_buff',87 + Math.min(4,y.attackFrequency),`${n}在交战前把${x.slots.buff}交给${m}，${m}在增益持续期间连续普攻同一目标。`);
    if (x.mark && (y.attackFrequency || y.onHit))
      match('mark_proc',77 + Math.min(7,y.attackFrequency + y.onHit),`${n}用${x.slots.mark === 'passive' ? '被动' : x.slots.mark}施加印记，${m}持续普攻同一目标，配合施加者在印记持续期间集中输出。`);
    if (x.fastControl && y.delayedDamage)
      match('cc_setup',78 + x.fastControl,`${n}用${x.slots.control}限制走位，${m}把${y.slots.delayed}瞄准目标受控处。`);
    if (x.peel && y.carry)
      match('carry_peel',85 + Math.min(5,x.peel),`${n}留在${m}身旁，敌人突入时交${x.slots.peel}，让${m}保有输出空间。`);
  }
  if (a.globalReach && b.globalReach) {
    const opening = (v:ChampionMechanismVector) => v.globalMode === 'targeted_dive' ? 3
      : v.globalMode === 'long_reposition' ? 2 : v.globalMode === 'ally_arrival' ? 1 : 0;
    const [first, second, firstName, secondName] = (opening(a) > opening(b) || opening(a) === opening(b) &&
      (a.globalReach > b.globalReach || a.globalReach === b.globalReach && specA.slug <= specB.slug))
      ? [a,b,specA.name,specB.name] as const : [b,a,specB.name,specA.name] as const;
    const action = (v:ChampionMechanismVector) => v.globalMode === 'beam' ? '远程打击交战区域'
      : v.globalMode === 'ally_arrival' ? '选中交战区域内的友军并抵达其身边'
      : v.globalMode === 'targeted_dive' ? '向可见敌人所在位置突进' : '选择落点转移到交战区域';
    match('global_arrival',96,`两人先确认交战区分别在技能射程内。${firstName}先用${first.slots.global}（${first.globalReach}）${action(first)}，${secondName}随即用${second.slots.global}（${second.globalReach}）${action(second)}。`);
  }
  direction(a,b,specA.name,specB.name); direction(b,a,specB.name,specA.name);
  const duo = roleA === 'bot' && roleB === 'support' || roleB === 'bot' && roleA === 'support';
  return {score:best ? Math.min(100,best + Math.min(2,mechanisms.length - 1) + Number(duo)) : 0, mechanisms,labelZh,executionLogicZh};
}

export function computePairSynergy(specA:Spec, roleA:LaneRole, specB:Spec, roleB:LaneRole): PairResult {
  return evaluatePairSynergy(specA,roleA,specB,roleB);
}

export function listPairSynergyPlans(specA:Spec, roleA:LaneRole, specB:Spec, roleB:LaneRole): readonly PairPlan[] {
  const plans = new Map<string,number>();
  evaluatePairSynergy(specA,roleA,specB,roleB,plans);
  return Array.from(plans, ([executionLogicZh,score]) => ({ score,executionLogicZh })).sort((a,b) => b.score - a.score);
}
