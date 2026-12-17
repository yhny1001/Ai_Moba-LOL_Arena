import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { LOL_CATALOG, requireLolChampion as hero, computePairSynergy, extractChampionMechanismVector,
  rankSynergyPartnersForDraft, rankCounterPicksAgainstLineup, rankOpponentComboBreakTargets,
  analyzeLineupTacticalMatrix } from '../src/index.js';

describe('physical kit synergy', () => {
  it('scores all 166 × 166 kits including cold extraction within the draft budget', () => {
    expect(LOL_CATALOG).toHaveLength(166);
    let min = 100, max = 0;
    const start = performance.now();
    for (const a of LOL_CATALOG) for (const b of LOL_CATALOG) {
      const {score} = computePairSynergy(a,'top',b,'jungle');
      min = Math.min(min,score); max = Math.max(max,score);
    }
    expect(performance.now()-start).toBeLessThan(150);
    expect(min).toBe(0); expect(max).toBeLessThanOrEqual(100);
  });
  it('distinguishes arrival, long relocation and beam support', () => {
    expect(extractChampionMechanismVector(hero('galio')).globalMode).toBe('ally_arrival');
    expect(extractChampionMechanismVector(hero('twisted_fate')).globalMode).toBe('long_reposition');
    expect(extractChampionMechanismVector(hero('ezreal')).globalMode).toBe('beam');
    expect(computePairSynergy(hero('galio'),'mid',hero('malphite'),'top').mechanisms).toContain('global_arrival');
  });
  it('composes carrier delivery, knockups and a three-member execution', () => {
    const carrier = hero('malphite'), ball = hero('orianna'), finisher = hero('yasuo');
    expect(computePairSynergy(ball,'mid',carrier,'top').mechanisms).toContain('payload_delivery');
    expect(computePairSynergy(finisher,'mid',carrier,'top').mechanisms).toContain('airborne_followup');
    const matrix = analyzeLineupTacticalMatrix([{role:'top',spec:carrier},{role:'mid',spec:ball},{role:'bot',spec:finisher}],[]);
    expect(matrix.emergentCombosZh.some(t=>[carrier,ball,finisher].every(h=>t.includes(h.name)))).toBe(true);
    expect(analyzeLineupTacticalMatrix([{role:'mid',spec:finisher}],[]).structuralWarningsZh.join()).toContain('缺少队友击飞');
  });
  it('distinguishes immobilize into traps, attack marks, pre-fight buffs and protection', () => {
    const trap = computePairSynergy(hero('morgana'),'support',hero('caitlyn'),'bot');
    expect(trap.mechanisms).toContain('cc_setup');
    expect(trap.executionLogicZh).toContain('W');
    expect(computePairSynergy(hero('braum'),'support',hero('lucian'),'bot').mechanisms).toContain('mark_proc');
    expect(computePairSynergy(hero('nami'),'support',hero('lucian'),'bot').mechanisms).toContain('onhit_buff');
    expect(computePairSynergy(hero('lulu'),'support',hero('jinx'),'bot').mechanisms).toContain('carry_peel');
    expect(analyzeLineupTacticalMatrix([{role:'bot',spec:hero('jinx')}],[]).structuralWarningsZh.join()).toContain('缺少反突进保护');
  });
  it('retains both pre-fight attack buffs and reactive peel from the same support', () => {
    const support = hero('lulu'), carry = hero('jinx');
    const {emergentCombosZh} = analyzeLineupTacticalMatrix([{spec:support,role:'support'},{spec:carry,role:'bot'}],[]);
    const samePair = emergentCombosZh.filter(plan=>plan.includes(support.name) && plan.includes(carry.name));
    const buff = samePair.find(plan=>plan.includes('普攻'));
    const peel = samePair.find(plan=>plan.includes('突入'));
    expect(buff).toBeDefined();
    expect(peel).toBeDefined();
    expect(buff).not.toBe(peel);
    expect(new Set(samePair).size).toBe(samePair.length);
  });
  it('ranks eligible partner, denial and counter candidates from physical traits', () => {
    const picked = [{spec:hero('malphite'),roles:['top'] as const}];
    const available = [hero('yasuo'),hero('orianna')], openRoles = ['mid'] as const;
    expect(rankSynergyPartnersForDraft({available,picked,openRoles,disallowedByRole:new Map([['mid',new Set(['yasuo'])]])})
      .map(r=>r.championId)).toEqual(['orianna']);
    expect(rankSynergyPartnersForDraft({available:[hero('orianna')],picked,openRoles:['jungle']})).toEqual([]);
    expect(rankOpponentComboBreakTargets({available,enemyPicked:picked,enemyOpenRoles:openRoles})).toHaveLength(2);
    const denied = rankOpponentComboBreakTargets({available,enemyPicked:picked,enemyOpenRoles:openRoles,
      disallowedByRole:new Map([['mid',new Set(['yasuo'])]]),limit:1});
    expect(denied.map(r=>r.championId)).toEqual(['orianna']);
    expect(denied[0]?.executionLogicZh).toContain('禁用');
    const foes = [hero('malphite'),hero('jarvan_iv')];
    expect(rankCounterPicksAgainstLineup({available:[hero('poppy')],openRoles:['top'],enemyPicked:foes})[0]?.mechanisms).toContain('anti_dive');
    expect(rankCounterPicksAgainstLineup({available:[hero('vayne')],openRoles:['bot'],enemyPicked:foes})[0]?.mechanisms).toContain('tank_shred');
  });
  it('matches double semi-global arrivals in either argument order', () => {
    const lead = hero('nocturne');
    for (const partner of ['galio','twisted_fate']) {
      const mid = hero(partner);
      const forward = computePairSynergy(lead,'jungle',mid,'mid');
      const reverse = computePairSynergy(mid,'mid',lead,'jungle');
      for (const result of [forward,reverse]) {
        expect(result.mechanisms).toContain('global_arrival');
        expect(result.executionLogicZh).toContain(mid.name);
        expect(result.executionLogicZh).toContain(lead.name);
        expect(result.executionLogicZh.match(/R/g)?.length).toBeGreaterThanOrEqual(2);
      }
    }
  });
  it('delivers the attached payload through the carrier and scores by kit independently of identity', () => {
    const orb = hero('orianna'), carrier = hero('jarvan_iv');
    const score = (spec:typeof orb) => computePairSynergy(spec,'mid',carrier,'jungle');
    const actual = score(orb);
    expect(actual.mechanisms).toContain('payload_delivery');
    expect(actual.executionLogicZh).toContain('E');
    expect(actual.executionLogicZh).toContain('R');
    const renamed = score({...orb,slug:'anonymous-kit',name:'匿名英雄'});
    expect(renamed.score).toBe(actual.score);
    expect(renamed.mechanisms).toEqual(actual.mechanisms);
    const replaced = score({...orb,kit:hero('caitlyn').kit});
    expect(replaced.score).not.toBe(actual.score);
    expect(replaced.mechanisms).not.toContain('payload_delivery');
  });
  it('puts anti-dive and front-line shredding ahead of alternative picks for real lineups', () => {
    const dive = rankCounterPicksAgainstLineup({enemyPicked:['nocturne','vi','jarvan_iv'].map(hero),
      available:['jayce','pantheon','mordekaiser','poppy'].map(hero),openRoles:['top']});
    expect(dive.length).toBeGreaterThan(1);
    expect(dive[0]?.championId).toBe('poppy');
    expect(dive[0]?.mechanisms[0]).toBe('anti_dive');
    expect(dive[0]!.score).toBeGreaterThan(dive[1]!.score);
    const tanks = rankCounterPicksAgainstLineup({enemyPicked:['sion','ornn','rammus'].map(hero),
      available:['jhin','caitlyn','kog_maw','vayne','jinx'].map(hero),openRoles:['bot']});
    expect(tanks.length).toBeGreaterThan(1);
    expect(tanks[0]?.championId).toBe('vayne');
    expect(tanks[0]?.mechanisms[0]).toBe('tank_shred');
    expect(tanks[0]!.score).toBeGreaterThan(tanks[1]!.score);
  });
  it('links an immobilize, delayed damage and focused attacks and advises each supplied role', () => {
    const allies = [{role:'support',spec:hero('morgana')},{role:'mid',spec:hero('vel_koz')},{role:'bot',spec:hero('caitlyn')}] as const;
    const result = analyzeLineupTacticalMatrix(allies,[{spec:hero('vi')}]);
    expect(result.emergentCombosZh.some(line=>allies.every(member=>line.includes(member.spec.name)) && line.includes('集火同一目标'))).toBe(true);
    expect(Object.keys(result.counterStats).sort()).toEqual(['bot','mid','support']);
  });
});
