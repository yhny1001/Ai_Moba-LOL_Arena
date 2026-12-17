import { computePairSynergy, extractChampionMechanismVector, listPairSynergyPlans, SYNERGY_MECHANISM_LABELS } from '@arena/protocol';
import type { CoachPlaybook, LaneRole, LolChampionSpec, PairSynergyResult, SeatId, SynergyMechanismTag } from '@arena/protocol';
import { getChampionRoleTier } from './lol/index.js';
import { combatProfile } from './tactics.js';

export { computePairSynergy, extractChampionMechanismVector };
export type { ChampionMechanismVector, PairSynergyResult, SynergyMechanismTag } from '@arena/protocol';

type Spec = LolChampionSpec;
type CounterStat = NonNullable<NonNullable<CoachPlaybook['seatDirectives'][SeatId]>['recommendedCounterStat']>;
type Pick = {spec:Spec; roles:readonly LaneRole[]};
type Filters = {available:readonly Spec[]; openRoles:readonly LaneRole[]; disallowedByRole?:ReadonlyMap<LaneRole,ReadonlySet<string>>; limit?:number};
export type DraftSynergyRecommendation = PairSynergyResult & {championId:string; role:LaneRole};
export type CounterPickRecommendation = DraftSynergyRecommendation;
type Recommendation = DraftSynergyRecommendation;
function rank(options:Filters, excluded:Set<string>, evaluate:(hero:Spec, role:LaneRole)=>PairSynergyResult | undefined) {
  const out:Recommendation[] = [];
  for (const spec of options.available) {
    if (excluded.has(spec.slug)) continue;
    let best:Recommendation | undefined;
    for (const role of options.openRoles) {
      const tier = getChampionRoleTier(spec.slug,role);
      if (!tier || tier === 'off_role' || options.disallowedByRole?.get(role)?.has(spec.slug)) continue;
      const result = evaluate(spec,role);
      if (result && result.score > (best?.score ?? 0)) best = {...result,championId:spec.slug,role};
    }
    if (best) out.push(best);
  }
  return out.sort((a,b)=> b.score-a.score || a.championId.localeCompare(b.championId)).slice(0,options.limit ?? out.length);
}
export function rankSynergyPartnersForDraft(options:Filters & {picked:readonly Pick[]}) {
  return rank(options,new Set(options.picked.map(p=>p.spec.slug)),(hero,role)=>{
    let best:PairSynergyResult | undefined;
    for (const pick of options.picked) for (const allyRole of pick.roles) {
      if (allyRole === role) continue;
      const result = computePairSynergy(pick.spec,allyRole,hero,role);
      if (result.score > (best?.score ?? 0)) best = result;
    }
    return best;
  });
}
export function rankOpponentComboBreakTargets(options:Omit<Filters,'openRoles'> & {enemyPicked:readonly Pick[]; enemyOpenRoles:readonly LaneRole[]}) {
  return rankSynergyPartnersForDraft({...options,picked:options.enemyPicked,openRoles:options.enemyOpenRoles})
    .map(result => ({...result, executionLogicZh:`禁用可阻断敌方配合：${result.executionLogicZh}`}));

}
export function rankCounterPicksAgainstLineup(options:Filters & {enemyPicked:readonly Spec[]}) {
  const enemies = options.enemyPicked.map(extractChampionMechanismVector);
  const threats = enemies.filter(v=>v.diveEngageScore && v.mobility).length;
  // Rank high-durability opponents by both base and projected level-13 defenses.
  const tanks = options.enemyPicked.filter((spec,i) => {
    const hp = spec.baseStats.health + 12 * (spec.growthPerLevelCenti?.health ?? spec.growthPerLevel.health * 100) / 100;
    const armor = spec.baseStats.armor + 12 * (spec.growthPerLevelCenti?.armor ?? spec.growthPerLevel.armor * 100) / 100;
    return enemies[i]!.frontline || (hp >= 1850 && armor >= 90 && spec.baseStats.attackRange < 350);
  }).length;
  return rank(options,new Set(options.enemyPicked.map(h=>h.slug)),hero=>{
    const v = extractChampionMechanismVector(hero);
    const strengths: [SynergyMechanismTag,number,string][] = [
      ['anti_dive',v.antiDivePeelScore && threats ? 75 + Math.min(20,4*v.antiDivePeelScore + 2*threats) : 0,`${hero.name}保留${v.slots.peel}，在敌方突进时保护后排。`],
      ['tank_shred',v.tankShredScore && tanks ? 78 + Math.min(20,4*v.tankShredScore + 3*tanks) : 0,`${hero.name}持续攻击敌方高耐久前排，利用真实或生命值比例伤害削减血量。`],
      ['waveclear',v.waveclearScore > 1 && enemies.some(e=>e.waveclearScore > 2) ? 55 + Math.min(15,Math.round(v.waveclearScore)) : 0,`${hero.name}用范围伤害清理兵线，延缓敌方推进。`],
    ];
    const active = strengths.filter(s=>s[1]>0).sort((a,b)=>b[1]-a[1]), first = active[0];
    return first && {score:first[1],mechanisms:active.map(s=>s[0]),labelZh:SYNERGY_MECHANISM_LABELS[first[0]],executionLogicZh:first[2]};
  });
}
type PickCombo = {score:number;executionLogicZh:string};
type Member = {spec:Spec;role:LaneRole;seatId?:SeatId};
export function analyzeLineupTacticalMatrix(allied:readonly Member[],enemy:readonly (Omit<Member,'role'> & {role?:LaneRole})[]) {
  const vectors = allied.map(m=>extractChampionMechanismVector(m.spec)), foes = enemy.map(m=>extractChampionMechanismVector(m.spec));
  const combos:PickCombo[] = [], structuralWarningsZh:string[] = [];
  for (const [i,left] of allied.entries()) {
    const v = vectors[i]!;
    if (v.airborneFollowup && !vectors.some((x,j)=>j!==i && x.knockupScore))
      structuralWarningsZh.push(`${left.spec.name}缺少队友击飞，空中追击依赖自身先手。`);
    if (v.immobileHyperCarryScore && !vectors.some((x,j)=>j!==i && x.antiDivePeelScore))
      structuralWarningsZh.push(`${left.spec.name}是低位移后期核心，队友缺少反突进保护。`);
    for (const right of allied.slice(i+1)) {
      combos.push(...listPairSynergyPlans(left.spec, left.role, right.spec, right.role));
    }
  }
  for (const [i, carrier] of allied.entries()) {
    const entry = vectors[i]!;
    if (!entry.mobility || !entry.diveEngageScore) continue;
    for (const [j, support] of allied.entries()) {
      if (j === i || vectors[j]!.allyPayloadDelivery < 3) continue;
      for (const [k, follow] of allied.entries()) {
        if (k === i || k === j) continue;
        const third = vectors[k]!;
        const airborne = third.airborneFollowup && entry.knockupScore;
        if (!airborne && !third.globalReach) continue;
        const followup = airborne ? `${third.slots.airborne}追击空中的目标` : `${third.slots.global}跨图支援`;
        combos.push({score:101,executionLogicZh:`${support.spec.name}先用${vectors[j]!.slots.payload}附着${carrier.spec.name}，${carrier.spec.name}以${airborne ? entry.slots.knockup : entry.slots.engage}开团，${follow.spec.name}用${followup}。`});
      }
    }
  }
  for (const [i, setup] of allied.entries()) {
    const lock = vectors[i]!;
    if (!lock.fastImmobilizeScore || !lock.reliableLockTicks) continue;
    for (const [j, damage] of allied.entries()) {
      const payoff = vectors[j]!;
      if (i === j || !payoff.delayedHighBurstScore) continue;
      for (const [k, carry] of allied.entries()) {
        if (k === i || k === j || carry.role !== 'bot' || carry.spec.baseStats.attackRange < 450) continue;
        combos.push({score:99,executionLogicZh:`${setup.spec.name}用${lock.slots.control}留住目标，${damage.spec.name}将${payoff.slots.delayed}瞄准受控位置，${carry.spec.name}保持普攻距离集火同一目标。`});
      }
    }
  }
  const emergentCombosZh = combos.sort((a,b)=>b.score-a.score).map(c=>c.executionLogicZh);
  const teamfightStyle:CoachPlaybook['teamfightStyle'] = vectors.filter(v=>v.diveEngageScore && v.mobility).length >= 3 ? 'dive_backline'
    : vectors.some(v=>v.globalReach) && vectors.filter(v=>v.mobility).length >= 2 ? 'split_1_3_1'
    : vectors.filter(v=>v.delayedHighBurstScore).length >= 2 && vectors.some(v=>v.antiDivePeelScore) ? 'poke_and_disengage' : 'front_to_back';
  const laneWeights = {top:0,mid:0,bot:0};
  for (const {spec,role} of allied) {
    if (role === 'jungle') continue;
    const lane = role === 'support' ? 'bot' : role;
    const foe = enemy.find(m=>m.role === role);
    const early = (s:Spec) => s.powerSpike === 'early' ? 4 : s.powerSpike === 'late' ? 0 : 2;
    laneWeights[lane] += (early(spec) - (foe ? early(foe.spec) : 1) + extractChampionMechanismVector(spec).fastImmobilizeScore) * (lane === 'bot' ? 0.5 : 1);
  }
  const strongSide = (['bot','top','mid'] as const).reduce((a,b)=>laneWeights[b] > laneWeights[a] ? b : a);
  const objectiveFocus:CoachPlaybook['objectiveFocus'] = allied.filter(m=>m.spec.powerSpike === 'late').length >= 3 ? 'scale_for_late'
    : strongSide === 'top' ? 'herald_plates_first' : 'dragon_soul_first';
  const counterStats:Partial<Record<SeatId | LaneRole,CounterStat>> = {};
  for (const {seatId,role,spec} of allied) {
    const own = combatProfile(spec);
    counterStats[seatId ?? role] = enemy.some(e=>combatProfile(e.spec).sustain) ? 'anti_heal'
      : own.magic && foes.filter(v=>v.diveEngageScore && v.mobility).length >= 2 ? 'zhonya_rush'
      : foes.filter(v=>v.fastImmobilizeScore >= 2).length >= 2 ? 'qss_tenacity' : own.magic ? 'magic_pen' : 'armor_pen';
  }
  return {emergentCombosZh,structuralWarningsZh,teamfightStyle,objectiveFocus,strongSide,counterStats};
}

export type LineupTacticalMatrix = ReturnType<typeof analyzeLineupTacticalMatrix>;
