import { describe, expect, it } from 'vitest';
import { LOL_CATALOG } from '../../packages/hero-catalog/src/index.js';
import { roundTwoChecks, zeroSkillDetails, buildAuditReport, summarizeDecisionEvidence, diagnoseHeldComponents, distribution, renderAuditMarkdown } from './report.js';

describe('audit distributions', () => {
  it('retains zero, excludes unavailable observations and interpolates percentiles', () => {
    expect(distribution([null, 0, 10, undefined])).toEqual({ n: 2, mean: 5, median: 5, p10: 1, p90: 9 });
    expect(distribution([])).toEqual({ n: 0, mean: null, median: null, p10: null, p90: null });
  });

  it('keeps an unsampled checkpoint ungraded and flags unobserved main roles', () => {
    const report = buildAuditReport([]);
    expect(report.coverage.primary).toBe(0);
    expect(report.coverage.missing).toHaveLength(report.coverage.catalog);
    expect(report.checks.find((c) => c.label === 'top Gold@20')).toMatchObject({ mark: 'N/A', stats: { n: 0 } });
    expect(renderAuditMarkdown(report)).toContain('0/166');
    expect(renderAuditMarkdown(report)).toContain('向队友发放小兵全额金币的次数 | 0 | — | — | 均值 9–15 | —');
  });
});

it('prices held components from the final bag and distinguishes purchases from quest upgrades and slot moves', () => {
  const history: Parameters<typeof diagnoseHeldComponents>[0] = [
    {tick:0,items:['long_sword','world_atlas',null,null,null,null]},
    {tick:12000,items:[null,'runic_compass','long_sword',null,null,null]},
    {tick:12100,items:['ruined_blade','runic_compass','long_sword',null,null,null]},
  ];
  const inventory=history.at(-1)!.items.map(itemId => itemId && {itemId,cooldownTicks:0});
  const high=diagnoseHeldComponents(history,inventory,3000,15,13000);
  const sword=high.items.find(i=>i.item==='long_sword')!;
  expect(sword.sinceTick).toBe(0);
  expect(sword.afterThresholdPurchases).toEqual([{tick:12100,item:'ruined_blade'}]);
  expect(high.routes.map(r=>r.name)).toEqual(['marksman']);
  expect(sword.status).toBe('routeAffordable');
  expect(sword.upgrades.every(u=>u.id!=='ruined_blade')).toBe(true);
  const low=diagnoseHeldComponents(history,inventory,0,15,13000);
  expect(low.items.find(i=>i.item==='long_sword')?.status).toBe('lowGold');
  const interrupted: typeof history=[history[0]!,{tick:100,items:[null,'world_atlas',null,null,null,null]},history[2]!];
  expect(diagnoseHeldComponents(interrupted,inventory,3000,15,13000).items).toEqual([]);
});


it('distinguishes historical missing evidence from observed events and prints counts and stasis deadlines', () => {
  type Trace=Parameters<typeof summarizeDecisionEvidence>[0][number]['trace'];
  const legacy={cancelledRecalls:1,stuckWindows:1,pitOscillations:1} as Trace;
  const current={cancelledRecalls:1,stuckWindows:1,pitOscillations:2,openZhonya:{startTick:90,plannedEnd:140,observedThrough:99},
    forensicEvents:{recallInterruptions:[{cause:{kind:'damage',sourceType:'hero'}}],
      pitReturns:[{combatDamageEvents:{total:2,champion:1,epic:0}},{combatDamageEvents:{total:0,champion:0,epic:0}}],
      stuckWindows:[{frameSummary:{frames:60,reversals:10,allySeparationFrames:20,overlayBlockedFrames:4,spellWallFrames:3}}]}} as Trace;
  const report=buildAuditReport([]);
  const old=summarizeDecisionEvidence([{seed:1,seat:'B1',trace:legacy}]);
  expect(Object.values(old.status)).toEqual(Array(4).fill('未采集'));
  const mixed=summarizeDecisionEvidence([{seed:1,seat:'B1',trace:legacy},{seed:2,seat:'R1',trace:current}]);
  expect(Object.values(mixed.status)).toEqual(Array(4).fill('部分采集'));
  expect(mixed.pit).toMatchObject({expected:3,captured:2,withDamage:1,withoutDamage:1,champion:1,epic:0});
  report.movementEvidence.decisionEvidence=mixed;
  const markdown=renderAuditMarkdown(report);
  for (const text of ['伤害／hero 1','同队物理分离 20 帧','技能墙覆盖 3 帧','单窗 ≥10 次共 1 窗',
    '有有效伤害 1 次，无有效伤害 1 次','2 R1 开启 90，计划截止 140，观测至 99']) expect(markdown).toContain(text);
});

it('keeps zero active casts visible and identifies both passive sources in JSON and Markdown', () => {
  const report = buildAuditReport([]);
  for (const [hero,slot,source] of [
    ['teemo','E','passiveOnly'], ['vayne','W','passiveOnly'],
    ['vi','W','p22AttackTriggers'], ['twisted_fate','E','p22AttackTriggers'],
  ] as const) {
    const champion = LOL_CATALOG.find(h=>h.slug===hero)!;
    const details = zeroSkillDetails(champion,['Q',slot]);
    expect(details.slots).toEqual(['Q',slot]);
    expect(details.attackPassives).toEqual([slot]);
    expect(details).toMatchObject({
      passiveOnly:source==='passiveOnly'?[slot]:[],
      p22AttackTriggers:source==='p22AttackTriggers'?[slot]:[],
    });
    report.zeroSkills.push({hero,role:'top',seat:'B1',seed:1,...details});
  }
  const markdown=renderAuditMarkdown(report);
  expect(markdown).toContain('仅被动（passiveOnly）');
  expect(markdown).toContain('P22 普攻触发（always / counter）');
  for (const [hero,tail] of [['teemo','| E | — |'],['vayne','| W | — |'],['vi','| — | W |'],['twisted_fate','| — | E |']])
    expect(markdown.split('\n').find(line=>line.startsWith('| '+hero+' |'))?.endsWith(tail!)).toBe(true);
});

it('grades the Round 2 lane floors and strict Baron rate against their actual populations', () => {
  const rows: Parameters<typeof roundTwoChecks>[0] = [
    {hero:'a',seat:'B1',seed:1,role:'top',sample:'at10',values:{cs:80,deaths:0,recalls:1}},
    {hero:'b',seat:'R1',seed:1,role:'top',sample:'at10',values:{cs:76,deaths:1,recalls:3}},
    {hero:'c',seat:'B4',seed:1,role:'bot',sample:'at10',values:{cs:76,deaths:1,recalls:3}},
  ];
  const checks = roundTwoChecks(rows,[{baron24Percent:60}]);
  const mark = (label: string) => checks.find(c=>c.label === label)?.mark;
  expect(mark('top CS@10')).toBe('PASS');
  expect(mark('top 0 阵亡 CS@10')).toBe('PASS');
  expect(mark('top 启动回城@10')).toBe('PASS');
  expect(mark('bot CS@10')).toBe('PASS');
  expect(mark('bot 启动回城@10')).toBe('FAIL');
  expect(mark('bot 0 阵亡 CS@10')).toBe('N/A');
  expect(mark('超过 24 分钟局大龙击杀率（%）')).toBe('FAIL');
});
