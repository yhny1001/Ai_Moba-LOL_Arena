import { measurePromptBudget } from './prompt-budget.js';
import { componentShopEvidence } from './sample-shop.js';
import { createHash } from 'node:crypto';
import { LOL_CATALOG, getChampionRoleTier } from '../../packages/hero-catalog/src/index.js';
import { roleAffinity } from '../../packages/hero-catalog/src/lineup.js';
import { createShopHelper } from '../../packages/rift-sim/src/shop.js';
import { WORKSPACE_TEMPLATES } from '../../packages/sandbox/src/templates.js';
import { forensicDefinitions } from './forensics.js';
import {
  LOL_S16_ITEM_IDS,
  LANE_ROLES,
  RIFT_MAP_SPEC,
  isQuestUpgradeItem,
  resolveItemSpec,
  SEAT_IDS,
  TICK_RATE_HZ,
} from '../../packages/protocol/src/index.js';
import type { ItemId, LaneRole, SeatId, SelfHeroState } from '../../packages/protocol/src/index.js';
import type { AuditMatchResult } from './match.js';

const minute = TICK_RATE_HZ * 60;
const recipeComponents = new Set(LOL_S16_ITEM_IDS.filter(id => !isQuestUpgradeItem(id))
  .flatMap(id => resolveItemSpec(id, true).recipe));
const combatActives = LOL_S16_ITEM_IDS.filter(id => {
  const active = resolveItemSpec(id, true).active;
  return active && !active.kind.startsWith('place_') && !active.kind.startsWith('consume_');
});
const samples = ['at10', 'at20', 'final'] as const;
type Sample = (typeof samples)[number];
type Values = Record<string, number | null>;
type SeatRow = { hero: string; seat: SeatId; role: LaneRole; seed: number; sample: Sample; values: Values };

export function distribution(raw: readonly (number | null | undefined)[]) {
  const sorted = raw.filter((n): n is number => n != null && Number.isFinite(n)).sort((a, b) => a - b);
  const quantile = (p: number) => {
    if (!sorted.length) return null;
    const index = (sorted.length - 1) * p;
    const floor = Math.floor(index);
    return sorted[floor]! + (sorted[Math.ceil(index)]! - sorted[floor]!) * (index - floor);
  };
  return {
    n: sorted.length,
    mean: sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : null,
    median: quantile(0.5),
    p10: quantile(0.1),
    p90: quantile(0.9),
  };
}
type Distribution = ReturnType<typeof distribution>;
function aggregate(rows: Values[]) {
  return Object.fromEntries(
    [...new Set(rows.flatMap(Object.keys))].sort().map((key) => [key, distribution(rows.map((row) => row[key]))]),
  );
}

type Grade = 'PASS' | 'WARN' | 'FAIL' | 'N/A' | '观测';
type Check = { label: string; reference: string; stats: Distribution; mark: Grade; statistic: 'mean' | 'median' };
export function roundTwoChecks(rows: SeatRow[], games: Values[]) {
  const checks: Check[] = [];
  function grade(label: string, stats: Distribution, low: number, high = Infinity,
    statistic: 'mean' | 'median' = 'mean', strict = false) {
    const value = stats[statistic];
    const reference = strict ? '>' + low : low === high ? String(low) : high === Infinity ? '≥' + low : low + '–' + high;
    checks.push({label, stats, statistic, reference,
      mark:value === null ? 'N/A' : (strict ? value > low : value >= low) && value <= high ? 'PASS' : 'FAIL'});
  }
  for (const role of LANE_ROLES) {
    const metric = (sample: Sample, key: string, deathless = false) => distribution(rows.filter(row =>
      row.role === role && row.sample === sample && (!deathless || row.values.deaths === 0)).map(row => row.values[key]));
    if (role === 'support') {
      grade(role + ' CS@10', metric('at10','cs'), 9, 15);
      grade(role + ' Gold@10', metric('at10','earned'), 2200, 2700);
    } else if (role === 'jungle') {
      grade(role + ' CS@10', metric('at10','cs'), 60);
      grade(role + ' CS/min', metric('final','csPerMin'), 5.8);
      grade(role + ' Gold@10', metric('at10','earned'), 3300);
      grade(role + ' Gold@20', metric('at20','earned'), 7000);
    } else {
      grade(role + ' CS@10', metric('at10','cs'), role === 'bot' ? 76 : 78);
      grade(role + ' 0 阵亡 CS@10', metric('at10','cs',true), 80);
      grade(role + ' CS@20', metric('at20','cs'), 155);
      grade(role + ' Gold@20', metric('at20','earned'), 7000);
      grade(role + ' 启动回城@10', metric('at10','recalls'), 1, 2);
      if (role === 'bot') grade('bot 阵亡@10', metric('at10','deaths'), 0, 0.5);
    }
    grade(role + ' 视野/分', metric('final','visionPerMin'), role === 'support' ? 1.5 : role === 'jungle' ? 0.8 : 0.5);
  }
  const gm = (key: string) => distribution(games.map(g => g[key]));
  grade('对局时长（分钟）', gm('minutes'), 26, 36, 'median');
  grade('超过 24 分钟局大龙击杀率（%）', gm('baron24Percent'), 60, Infinity, 'mean', true);
  for (const key of ['超55分钟','紧急上限','未推平主堡']) grade(key, gm(key), 0, 0);
  for (const key of ['faults','timeouts','shopRejects','exclusiveConflicts','fountainBounces','stuckTicks','potionFalsePositives','earlyUltCancels'])
    grade(key, distribution(rows.filter(r => r.sample === 'final').map(r => r.values[key])), 0, 0);
  return checks;
}
function benchmarks(rows: SeatRow[], games: Values[]) {
  const checks: Check[] = [];
  function check(
    label: string,
    reference: string,
    stats: Distribution,
    pass: (x: number) => boolean,
    fail?: (x: number) => boolean,
    statistic: 'mean' | 'median' = 'mean',
  ) {
    const v = stats[statistic];
    checks.push({
      label,
      reference,
      stats,
      statistic,
      mark: v == null ? 'N/A' : pass(v) ? 'PASS' : fail?.(v) ? 'FAIL' : 'WARN',
    });
  }
  const between = (low: number, high: number) => (v: number) => v >= low && v <= high;
  const gm = (metric: string) => distribution(games.map((g) => g[metric]));
  for (const role of LANE_ROLES) {
    const values = (time: Sample, metric: string, deathless = false) =>
      distribution(
        rows
          .filter((r) => r.role === role && r.sample === time && (!deathless || r.values.deaths === 0))
          .map((r) => r.values[metric]),
      );
    const lane = role !== 'support' && role !== 'jungle';
    if (lane) {
      const adc = role === 'bot';
      check(
        role + ' CS@10',
        adc ? '70–85' : '68–80',
        values('at10', 'cs'),
        between(adc ? 70 : 68, adc ? 85 : 80),
        (v) => v < 65,
      );
      check(
        role + ' 0 阵亡 CS@10',
        '75–88',
        values('at10', 'cs', true),
        between(75, 88),
        adc ? undefined : (v) => v < 72,
      );
      if (!adc) check(role + ' 职业 CS@10', '80–95', values('at10', 'cs'), between(80, 95));
    } else if (role === 'support')
      check(
        '辅助 CS@10',
        '<18',
        values('at10', 'cs'),
        (v) => v < 18,
        (v) => v > 25,
      );
    else {
      check('打野野区 CS@10', '55–70', values('at10', 'jungleCs'), between(55, 70), (v) => v < 50);
      check('打野总 CS@10', '55–70', values('at10', 'cs'), between(55, 70), (v) => v < 50);
      check('打野全场 CS/min', '5.5–6.5', values('final', 'csPerMin'), between(5.5, 6.5));
    }
    const [a, b, c, d] =
      role === 'support'
        ? ([2300, 2800, 4800, 6000] as const)
        : role === 'jungle'
          ? ([3200, 3600, 6800, 8200] as const)
          : ([3400, 3900, 7500, 9500] as const);
    check(role + ' Gold@10', a + '–' + b, values('at10', 'earned'), between(a, b), (v) => v < a * 0.85 || v > b * 1.15);
    check(role + ' Gold@20', c + '–' + d, values('at20', 'earned'), between(c, d));
    const [low, high] = role === 'support' ? [1.3, Infinity] : role === 'jungle' ? [0.7, 1.2] : [0.45, 0.8];
    check(
      role + ' 视野/分',
      role === 'support' ? '1.3–2.0+' : low + '–' + high,
      values('final', 'visionPerMin'),
      (v) => v >= low! && v <= high!,
      (v) => v < 0.3,
    );
  }
  check('对局时长（分钟）', '中位数 26–36', gm('minutes'), between(26, 36), undefined, 'median');
  for (const key of ['超55分钟', '紧急上限', '未推平主堡'])
    check(
      key,
      '0%',
      gm(key),
      (v) => v === 0,
      (v) => v > 0,
    );
  check('总击杀', '38–68', gm('kills'), between(38, 68), (v) => v === 0);
  check('击杀/分', '1.3–2.2', gm('killsPerMin'), between(1.3, 2.2), (v) => v === 0);
  for (const side of ['blue', 'red']) check(side + ' 胜率', '35–65%', gm(side + 'WinPercent'), between(35, 65));
  check(
    '巢虫击杀/局',
    '≥2',
    gm('grubs'),
    (v) => v >= 2,
    (v) => v === 0,
  );
  check('元素小龙/局', '3–6', gm('dragons'), between(3, 6), (v) => v === 0);
  check(
    '地形转化率',
    '>85%',
    gm('terrainPercent'),
    (v) => v > 85,
    (v) => v === 0,
  );
  check(
    '超过 24 分钟局大龙击杀率',
    '>60%',
    gm('baron24Percent'),
    (v) => v > 60,
    (v) => v === 0,
  );
  for (const metric of [
    'faults',
    'timeouts',
    'shopRejects',
    'exclusiveConflicts',
    'fountainBounces',
    'stuckTicks',
    'potionFalsePositives',
    'earlyUltCancels',
  ]) {
    const stats = distribution(rows.filter((r) => r.sample === 'final').map((r) => r.values[metric]));
    check(
      metric,
      '0',
      stats,
      (v) => v === 0,
      (v) => v > 0,
    );
  }
  for (const key of [
    'plates',
    'firstBloodMin',
    'firstTowerMin',
    'elder35Percent',
    'heraldKillPercent',
    'heraldReleasePercent',
  ]) {
    checks.push({ label: key, reference: '任务未给数值界线', mark: '观测', statistic: 'mean', stats: gm(key) });
  }
  return checks;
}

function leaderboards(rows: SeatRow[]) {
  const rankings: Record<string, { hero: string; role: LaneRole; seat: SeatId; seed: number; value: number }[]> = {};
  function rank(name: string, metric: string, sample: Sample, ascending = false, role?: LaneRole, threshold?: number) {
    const entries = rows
      .filter((r) => r.sample === sample && (!role || r.role === role))
      .flatMap((r) => {
        const value = r.values[metric];
        return value == null || (threshold != null && value < threshold)
          ? []
          : [{ hero: r.hero, role: r.role, seat: r.seat, seed: r.seed, value }];
      });
    entries.sort(
      (a, b) =>
        (ascending ? a.value - b.value : b.value - a.value) || a.hero.localeCompare(b.hero, 'en') || a.seed - b.seed,
    );
    const unique = new Map<string, (typeof entries)[number]>();
    for (const e of entries) if (!unique.has(e.hero)) unique.set(e.hero, e);
    rankings[name] = [...unique.values()];
  }
  for (const role of LANE_ROLES) {
    rank(role + ' 最低 CS@10', 'cs', 'at10', true, role);
    rank(role + ' 最低 Gold@10', 'earned', 'at10', true, role);
  }
  rank('打野最低野怪 CS@10', 'jungleCs', 'at10', true, 'jungle');
  rank('终局仍持有配方小件至少 10 分钟', 'longestComponentHeldMin', 'final', false, undefined, 10);
  rank('最低对英雄伤害', 'damage', 'final', true);
  rank('10 分钟回城至少 5 次', 'recalls', 'at10', false, undefined, 5);
  for (const metric of [
    'stuckTicks',
    'fountainBounces',
    'fountainEdgeSeconds',
    'cancelledRecalls',
    'intentReversalsPer1000Ticks',
    'pitOscillations',
    'missedSmites',
    'earlyUltCancels',
    'deaths',
    'shopRejects',
    'faults',
    'timeouts',
  ]) {
    rank(metric, metric, 'final', false, undefined, Number.MIN_VALUE);
  }
  return rankings;
}

const fmt = (v: number | null | undefined) => (v == null ? '—' : Number(v.toFixed(2)).toString());
const stages = { at10: '10 分钟', at20: '20 分钟', final: '终局' };
function table(title: string, headers: string[], rows: (string | number)[][]) {
  return [
    '## ' + title,
    '',
    '| ' + headers.join(' | ') + ' |',
    '| ' + headers.map(() => '---').join(' | ') + ' |',
    ...rows.map((r) => '| ' + r.join(' | ') + ' |'),
    '',
  ].join('\n');
}
function groups(rows: SeatRow[]) {
  return LANE_ROLES.flatMap((role) =>
    samples.map((sample) => ({
      role,
      sample,
      metrics: aggregate(rows.filter((s) => s.role === role && s.sample === sample).map((s) => s.values)),
    })),
  );
}

function coverage(matches: AuditMatchResult[]) {
  const eligible = matches.filter((m) => m.nexusDestroyed);
  const seats = eligible.flatMap((m) =>
    SEAT_IDS.map((id) => {
      const actual = m.final.seats[id];
      const hero = LOL_CATALOG.find((h) => h.slug === actual.heroId);
      if (!hero) throw new Error('Unknown champion in completed game: ' + actual.heroId);
      return {
        heroId: actual.heroId,
        role: actual.role,
        primary: getChampionRoleTier(hero.slug, actual.role) === 'primary',
        affinity: roleAffinity(id, hero),
      };
    }),
  );
  const primary = new Set(seats.filter((s) => s.primary).map((s) => s.heroId));
  const extra = seats.length - primary.size;
  const flex = seats.filter((s) => !s.primary && s.affinity >= 85);
  const catalog = LOL_CATALOG.map((h) => h.slug);
  const missing = catalog.filter((id) => !primary.has(id));
  return {
    matches: matches.length,
    fullMatches: eligible.length,
    seats: seats.length,
    catalog: catalog.length,
    primary: primary.size,
    missing,
    extra,
    qualifiedFlex: flex.length,
    qualifiedFlexPercent: extra ? (100 * flex.length) / extra : null,
    perRole: LANE_ROLES.map((role) => ({
      role,
      primary: new Set(seats.filter((s) => s.role === role && s.primary).map((s) => s.heroId)).size,
      flex: flex.filter((s) => s.role === role).length,
    })),
    duplicateSeeds: matches.length - new Set(matches.map((m) => m.seed)).size,
    duplicateHeroSeeds: eligible
      .filter((m) => new Set(m.spec.seats.map((s) => s.heroId)).size !== m.spec.seats.length)
      .map((m) => m.seed),
  };
}

type InventoryLog = AuditMatchResult['inventoryChanges'][SeatId];
type HeldItemStatus = 'routeAffordable' | 'otherAffordable' | 'lowGold' | 'noLegalUpgrade';

// Read the actual baseline's generated data literal without evaluating player code.
// The hotfix audit does not record the dynamically adapted per-seat goal list.
const buildSource = WORKSPACE_TEMPLATES.lol_baseline['shop.js'] ?? WORKSPACE_TEMPLATES.lol_baseline['base.js']!;
const buildManifest = /^const builds\s*=\s*(\{[^\n]+\});$/m.exec(buildSource)?.[1];
if (!buildManifest) throw new Error('Missing baseline item build manifest');
const defaultBuilds: Record<string, ItemId[]> = JSON.parse(buildManifest);

function routeEvidence(history: InventoryLog) {
  const observed = new Set(history.flatMap(change => change.items.filter((id): id is ItemId =>
    id !== null && !isQuestUpgradeItem(id) && resolveItemSpec(id,true).tier === 'finished')));
  const routes = Object.entries(defaultBuilds).map(([name,items]) =>
    ({ name, matched:items.filter(id => observed.has(id)), items }));
  const best = Math.max(0,...routes.map(r => r.matched.length));
  return routes.filter(r => best > 0 && r.matched.length === best);
}

export function diagnoseHeldComponents(history: InventoryLog, inventory: SelfHeroState['inventory'], gold:number, level:number, tick:number) {
  const routes = routeEvidence(history);
  const shop = createShopHelper(inventory,true,gold,level);
  const legal = LOL_S16_ITEM_IDS.filter(id => !isQuestUpgradeItem(id) && resolveItemSpec(id,true).recipe.length &&
    shop.canBuy!(id, Number.MAX_SAFE_INTEGER));
  const route = routes.length === 1 ? routes[0] : undefined;
  const routeSteps = new Set(route?.items.filter(id => !inventory.some(slot=>slot?.itemId===id))
    .flatMap(goal => shop.buildPath(goal)));
  const held = [...new Set(inventory.flatMap(slot=>slot && recipeComponents.has(slot.itemId) ? [slot.itemId] : []))];
  const items = held.flatMap(item=>{
    let since=tick;
    for(let i=history.length-1;i>=0 && history[i]!.items.includes(item);i--) since=history[i]!.tick;
    if(tick-since < 10*minute) return [];
    const afterThresholdPurchases: {tick:number;item:ItemId}[]=[];
    for(let i=1;i<history.length;i++) {
      const entry=history[i]!;
      if(entry.tick < since+10*minute) continue;
      const previous=history[i-1]!.items;
      for(const id of new Set(entry.items)) {
        if(!id || id===item || isQuestUpgradeItem(id)) continue;
        const added=entry.items.filter(v=>v===id).length-previous.filter(v=>v===id).length;
        for(let n=0;n<added;n++) afterThresholdPurchases.push({tick:entry.tick,item:id});
      }
    }
    const without=createShopHelper(inventory.map(slot=>slot?.itemId===item ? null : slot),true,gold,level);
    // A positive counterfactual price difference proves the held item contributes
    // to this recipe under the engine's recursive, duplicate-aware shop algorithm.
    const upgrades=legal.flatMap(id=>{
      const cost=shop.goldNeeded(id);
      if(without.goldNeeded(id)<=cost) return [];
      return [{id,cost,affordable:shop.canBuy!(id,gold),onMatchedRoute:routeSteps.has(id)}];
    }).sort((a,b)=>a.cost-b.cost || a.id.localeCompare(b.id,'en'));
    const status: HeldItemStatus = upgrades.some(u=>u.affordable && u.onMatchedRoute) ? 'routeAffordable' :
      upgrades.some(u=>u.affordable) ? 'otherAffordable' : upgrades.length ? 'lowGold' : 'noLegalUpgrade';
    return [{item,sinceTick:since,heldMinutes:(tick-since)/minute,afterThresholdPurchases,upgrades,status}];
  });
  return {gold,level,routes:routes.map(({name,matched})=>({name,matched})),items};
}
function componentReview(matches:AuditMatchResult[]) {
  const seats = matches.flatMap(m=>SEAT_IDS.map(seat=>{
    const s=m.final.seats[seat];
    const d=diagnoseHeldComponents(m.inventoryChanges[seat],s.inventory,s.gold,s.level,m.final.tick);
    const history=m.shopHistory?.[seat];
    return {seed:m.seed,seat,hero:s.heroId,role:s.role,...d,
      recordedQuotes:!!history?.some(v=>Object.keys(v.quotes).length),
      items:d.items.map(i=>({...i,shop:componentShopEvidence(history,i.item,i.sinceTick+10*minute)}))};
  }));
  const candidates = seats.filter(s=>s.items.length);
  const statuses: HeldItemStatus[]=['routeAffordable','otherAffordable','lowGold','noLegalUpgrade'];
  const counts = Object.fromEntries(statuses.map(status=>[status,candidates.filter(s=>s.items.some(i=>i.status===status)).length]));
  const laterPurchase=(i:(typeof seats)[number]['items'][number])=>i.afterThresholdPurchases.length || i.shop?.purchases.length;
  const purchasedOther=candidates.filter(s=>s.items.some(laterPurchase)).length;
  const observedAffordableUnfilled=candidates.filter(s=>s.items.some(i=>!laterPurchase(i) && i.shop?.affordable.length)).length;
  return {seats, sampledSeats:seats.length, candidateSeats:candidates.length, purchasedOther, noObservedOtherPurchase:candidates.length-purchasedOther,
    candidateItems:candidates.reduce((n,s)=>n+s.items.length,0), counts,
    seatsWithRecordedGoalAndShopGold:seats.filter(s=>s.recordedQuotes).length,
    observedAffordableUnfilled:matches.every(m=>m.shopHistory) ? observedAffordableUnfilled : null,
    confirmedStalls:matches.every(m=>m.shopHistory) && !observedAffordableUnfilled ? 0 : null};
}

type SeatTrace = AuditMatchResult['final']['forensics'][SeatId];
type TraceRow = {seed:number; seat:SeatId; trace:SeatTrace};

export function summarizeDecisionEvidence(rows:TraceRow[]) {
  const recall = {seats:0,expected:0,captured:0,causes:{} as Record<string,number>};
  const motion = {expected:0,captured:0,frames:0,allySeparationFrames:0,spellWallFrames:0,
    overlayBlockedFrames:0,reversals:0,frequentWindows:0};
  const pit = {expected:0,captured:0,withDamage:0,withoutDamage:0,champion:0,epic:0};
  const open:({seed:number;seat:SeatId} & NonNullable<SeatTrace['openZhonya']>)[]=[];
  let stasisSeats=0, motionSeats=0, pitSeats=0;
  for (const {seed,seat,trace} of rows) {
    const events=trace.forensicEvents;
    recall.expected+=trace.cancelledRecalls;
    motion.expected+=trace.stuckWindows;
    pit.expected+=trace.pitOscillations;
    if (Array.isArray(events?.recallInterruptions)) {
      recall.seats++;
      for (const {cause} of events.recallInterruptions) {
        const key=cause.kind==='damage' ? '伤害／'+(cause.sourceType ?? '来源未知') :
          cause.kind==='move_order' ? '移动／'+cause.command.mode :
          cause.kind==='accepted_cast' ? '已接受施放／'+cause.command.slot : '中断原因未观测';
        recall.causes[key]=(recall.causes[key] ?? 0)+1;
        recall.captured++;
      }
    }
    if (Array.isArray(events?.pitReturns)) pitSeats++;
    for (const crossing of events?.pitReturns ?? []) {
      const damage=crossing.combatDamageEvents;
      if (!damage) continue;
      pit.captured++;
      if (damage.total) pit.withDamage++; else pit.withoutDamage++;
      if (damage.champion) pit.champion++;
      if (damage.epic) pit.epic++;
    }
    if (Array.isArray(events?.recallInterruptions) || events?.stuckWindows.some(w=>w.frameSummary)) motionSeats++;
    for (const {frameSummary:f} of events?.stuckWindows ?? []) {
      if (!f) continue;
      motion.captured++;
      motion.frames+=f.frames;
      motion.allySeparationFrames+=f.allySeparationFrames;
      motion.spellWallFrames+=f.spellWallFrames;
      motion.overlayBlockedFrames+=f.overlayBlockedFrames;
      motion.reversals+=f.reversals;
      if (f.reversals>=10) motion.frequentWindows++;
    }
    if ('openZhonya' in trace) {
      stasisSeats++;
      if (trace.openZhonya) open.push({seed,seat,...trace.openZhonya});
    }
  }
  function status(seats:number,captured:number,expected:number) {
    if (!seats || (expected && !captured)) return '未采集';
    return seats<rows.length || captured<expected ? '部分采集' : '已采集';
  }
  return {seats:rows.length,recall,motion,motionSeats,pit,pitSeats,stasisSeats,open,
    status:{recall:status(recall.seats,recall.captured,recall.expected),motion:status(motionSeats,motion.captured,motion.expected),
      pit:status(pitSeats,pit.captured,pit.expected),zhonya:status(stasisSeats,0,0)}};

}

function renderDecisionEvidence(e:ReturnType<typeof summarizeDecisionEvidence>|undefined) {
  if (!e) return '回城中断、逐帧移动、坑缘交战和终局中娅明细未采集。';
  const totalSeats=e.seats;
  function coverage(seats:number, captured:number, expected:number) {
    return seats ? seats+'/'+totalSeats+' 席，'+captured+'/'+expected+' 件' : '未采集';
  }
  const {recall:r,motion:m,pit:p}=e;
  const shown=(seats:number,captured:number,expected:number,value:string) =>
    seats && (captured || !expected) ? value : '未采集';
  return table('回城、移动与终局取证', ['观测项','覆盖（已采集／总数）','已采集结果'],[
    ['已开始回城后中断',coverage(r.seats,r.captured,r.expected),shown(r.seats,r.captured,r.expected,
      Object.entries(r.causes).sort().map(([key,count])=>key+' '+count).join('，') || '0 次')],
    ['60 tick 低净位移',coverage(e.motionSeats,m.captured,m.expected),shown(e.motionSeats,m.captured,m.expected,
      '共 '+m.frames+' 帧，同队物理分离 '+m.allySeparationFrames+' 帧，技能墙覆盖 '+m.spellWallFrames+
      ' 帧，导航覆盖阻塞 '+m.overlayBlockedFrames+' 帧。相邻方向反转 '+m.reversals+' 次，单窗 ≥10 次共 '+m.frequentWindows+' 窗')],
    ['坑缘离开至返回（含两端）',coverage(e.pitSeats,p.captured,p.expected),shown(e.pitSeats,p.captured,p.expected,
      '有有效伤害 '+p.withDamage+' 次，无有效伤害 '+p.withoutDamage+' 次；涉及敌方英雄或其召唤物 '+p.champion+' 次，史诗野怪 '+p.epic+' 次')],
    ['终局仍开启的中娅',e.stasisSeats ? e.stasisSeats+'/'+e.seats+' 席' : '未采集',
      e.stasisSeats ? e.open.map(o=>o.seed+' '+o.seat+' 开启 '+o.startTick+'，计划截止 '+o.plannedEnd+'，观测至 '+o.observedThrough).join('<br>') || '0 席' : '未采集'],
  ]);
}

export function zeroSkillDetails(champion: (typeof LOL_CATALOG)[number], slots: ('Q'|'W'|'E'|'R')[]) {
  const passiveOnly = slots.filter(slot => champion.kit[slot].passiveOnly === true);
  const p22AttackTriggers = slots.filter(slot => champion.kit[slot].primitives.some(p =>
    p.id === 'P22' && (p.attackTrigger === 'always' || p.attackTrigger === 'counter')));
  const abilities = slots.map(slot => ({ slot, name: champion.kit[slot].name, description: champion.kit[slot].description }));
  const attackPassives = slots.filter(slot => passiveOnly.includes(slot) || p22AttackTriggers.includes(slot));
  return { slots, attackPassives, passiveOnly, p22AttackTriggers, abilities };
}

export function buildAuditReport(matches: AuditMatchResult[]) {
  const rows = seatRows(matches);
  const games = matches.map((m) => gameMetrics(m));
  const activeCoverage = combatActives.map(item => {
    let holders = 0, users = 0, casts = 0, unusedOnDeath = 0;
    for (const match of matches) for (const seat of SEAT_IDS) {
      const f = match.final.forensics[seat];
      if (match.inventoryChanges[seat].some(change => change.items.includes(item))) holders++;
      const count = f.itemActives[item] ?? 0;
      if (count) users++;
      casts += count;
      unusedOnDeath += f.unusedActiveItems.filter(id => id === item).length;
    }
    return { item, holders, users, casts, unusedOnDeath };
  });
  const smiteEvidence = matches.filter(match => Array.isArray(match.smiteDecisions)).flatMap(match =>
    match.smiteDecisions.map(event => ({
      seed: match.seed, tick: event.tick, seat: event.seat, target: event.target,
      hp: event.finalDecision?.hp ?? null, damage: event.finalDecision?.damage ?? null,
      opposingDamage: event.opponentDecision?.damage ?? null, window: event.windowTicks,
      opportunities: event.executableFrames.length, ordered: event.executableFrames.filter(frame => frame.ordered).length,
    })));
  const detailed = matches.flatMap(match => SEAT_IDS.flatMap(seat => {
    const events = match.final.forensics[seat].forensicEvents;
    return events ? [{ seed: match.seed, seat, hero: match.final.seats[seat].heroId, events }] : [];
  }));
  const stuckCauses: Record<string, number> = {};
  const fountainReturns = detailed.flatMap(({events}) => events.fountainReturns);
  const earlyChannels = detailed.flatMap(({seed,seat,hero,events}) =>
    events.earlyUltCancels.map(event => ({seed,seat,hero,...event})));
  for (const {events} of detailed) for (const sample of events.stuckWindows)
    stuckCauses[sample.classification] = (stuckCauses[sample.classification] ?? 0) + 1;
  const movementEvidence = {
    decisionEvidence:summarizeDecisionEvidence(matches.flatMap(m=>SEAT_IDS.map(seat=>({seed:m.seed,seat,trace:m.final.forensics[seat]})))),
    sampledSeats: detailed.length, stuckCauses, earlyChannels, fountainReturns: fountainReturns.length,
    enemyHighland: fountainReturns.filter(event => event.enemyChampionHighland || event.enemyMinionHighland).length,
    championCombat: fountainReturns.filter(event => event.championCombat).length,
    recallRequested: fountainReturns.filter(event => event.recallRequested).length,
    shopped: fountainReturns.filter(event => event.shopObserved).length,
    noRecordedCause: fountainReturns.filter(event => !(event.enemyChampionHighland || event.enemyMinionHighland
      || event.championCombat || event.tookDamage || event.recallRequested || event.shopObserved)).length,
  };
  const zeroSkills = rows
    .filter((r) => r.sample === 'final')
    .flatMap((r) => {
      const slots = (['Q', 'W', 'E', 'R'] as const).filter((slot) => r.values[slot] === 0);
      if (!slots.length) return [];
      const champion = LOL_CATALOG.find(hero => hero.slug === r.hero)!;
      return [{ hero: r.hero, role: r.role, seed: r.seed, seat: r.seat, ...zeroSkillDetails(champion, slots) }];
    });
  const incidentKeys = [
    'faults',
    'timeouts',
    'shopRejects',
    'exclusiveConflicts',
    'exclusiveShopRejects',
    'fountainBounces',
    'stuckTicks',
    'stuckWindows',
    'potionFalsePositives',
    'earlyUltCancels',
    'cancelledRecalls',
    'pitOscillations',
    'missedSmites',
    'zhonyaStarts',
    'zhonyaPairs',
    'zhonyaMalformed',
    'zhonyaPending',
  ];
  const incidentTotals = incidentKeys.map((metric) => {
    const observed = rows.filter((r) => r.sample === 'final').flatMap((r) => r.values[metric] ?? []);
    return {
      metric,
      seats: observed.length,
      affected: observed.filter((v) => v > 0).length,
      total: observed.reduce((a, b) => a + b, 0),
    };
  });
  const intentPairs = new Map<string, number>();
  for (const match of matches)
    for (const seat of SEAT_IDS) {
      for (const { pair, count } of match.final.forensics[seat].intentTopPairs)
        intentPairs.set(pair, (intentPairs.get(pair) ?? 0) + count);
    }
  return {
    version: 2,
    roundTwoChecks: roundTwoChecks(rows, games),
    supportSharesAt10: distribution(rows.filter(row => row.role === 'support' && row.sample === 'at10')
      .map(row => row.values.supportMinionsShared)),
    promptBudget: measurePromptBudget(matches),
    matrixSha256: createHash('sha256').update(JSON.stringify(matches.map(match => match.spec))).digest('hex'),
    decisions: matches.reduce((total, match) => total + SEAT_IDS.reduce((n, id) =>
      n + match.final.seats[id].bill.cpu.steps, 0), 0),
    incidentTotals,
    activeCoverage,
    componentReview:componentReview(matches),
    smiteEvidence,
    smiteSamples: matches.filter(match => Array.isArray(match.smiteDecisions)).length,
    movementEvidence,
    intentPairs: [...intentPairs].sort((a, b) => b[1] - a[1]),
    forensicDefinitions,
    macroByStage: samples.map((sample) => ({ sample, metrics: aggregate(matches.map((m) => gameMetrics(m, sample))) })),
    coverage: coverage(matches),
    checks: benchmarks(rows, games),
    macro: aggregate(games),
    roles: groups(rows),
    rankings: leaderboards(rows),
    zeroSkills,
    matches,
  };
}
type Report = ReturnType<typeof buildAuditReport>;
export function renderAuditMarkdown(report: Report, before?: Report) {
  const { coverage: c } = report;
  const supportShares = report.supportSharesAt10 ?? distribution([]);
  const paired =
    before && JSON.stringify(before.matches.map((m) => m.spec)) === JSON.stringify(report.matches.map((m) => m.spec));
  if (before && !paired) throw new Error('Cannot compare different audit matrices');
  const sections = [
    '# 166 英雄分路与摇摆位基线审计',
    '',
    '实际完成 ' +
      c.fullMatches +
      '/' +
      c.matches +
      ' 局主堡结算，覆盖 ' +
      c.primary +
      '/' +
      c.catalog +
      ' 位英雄主分路，共 ' +
      c.seats +
      ' 席。额外 ' +
      c.extra +
      ' 席，其中真实副路且亲和度 ≥85 的有 ' +
      c.qualifiedFlex +
      ' 席（' +
      fmt(c.qualifiedFlexPercent) +
      '%）。',
    '缺少主分路：' +
      (c.missing.join('、') || '无') +
      '。重复种子 ' +
      c.duplicateSeeds +
      ' 个，局内英雄重复的种子：' +
      (c.duplicateHeroSeeds.join('、') || '无') +
      '。',
    '',
    table(
      '主分路覆盖',
      ['分路', '主分路不同英雄', '副路席位（亲和度 ≥85）'],
      c.perRole.map((r) => [r.role, r.primary, r.flex]),
    ),
    '对标使用任务书给定区间。职业赛事样本中，2025 世界赛正赛 80 局平均时长 32:45，场均 30 杀，最长 58:51。任务的 38–68 杀及 55 分钟线属于验收目标。[Games of Legends](https://gol.gg/tournament/tournament-stats/Worlds%202025%20Main%20Event/) · [Riot 26.1 版本说明](https://www.leagueoflegends.com/en-us/news/game-updates/patch-26-1-notes/)',
    '',
    '26.23 单双排中，在至少 15 分钟的样本内，翡翠 65,784 局的中位时长为 29:09，钻石 89,999 局为 28:27。[Fogbreak 排位时长](https://fogbreak.eu/numbers-by-rank/game-length/)',
    '',
    '26.20–26.22 的 187,656 局排位样本中，上、中、下路 CS@10 中位数分别为翡翠 69/74/75、钻石 70/76/76；打野野区 CS@10 中位数另为翡翠 64、钻石 66。[Fogbreak 分路补刀](https://fogbreak.eu/blog/cs-at-10-minutes/) · [Fogbreak 打野](https://fogbreak.eu/guides/climb-out-of-emerald-jungle/)',
    '',
    table('2025 世界赛正赛实测均值', ['位置', '席数', '总 CS@10', '总 CS@20', 'Gold@10', 'Gold@20', '终局 CS/分', '视野/分'], [
      ['上单', 160, 79.96, 171.39, 3283.29, 7125.94, 7.74, 1.01],
      ['打野', 160, 72.45, 150.92, 3445.13, 7230.15, 6.79, 1.62],
      ['中单', 160, 88.16, 186.24, 3465.06, 7538.38, 8.51, 1.09],
      ['下路', 160, 84.61, 189.34, 3462.78, 7775.19, 9.16, 1.20],
      ['辅助', 160, 13.64, 24.84, 2326.70, 4712.69, 1.03, 3.66],
    ]),
    "取 Oracle's Elixir 年度 CSV 中赛事代码为 WLDs、日期为 2025-10-15 至 2025-11-09、数据完整的选手行。每位置 160 席，来自 80 局；两列每分钟指标先按每席实际时长计算再求均值。[原始比赛数据（固定版本）](https://github.com/cbplexiglass/LoL-Esports-Regional-Analyses/blob/ff34a9f935070b7a9c9610cff423eac1fd6deddc/2025_LoL_esports_match_data_from_OraclesElixir.csv)",
    '',
    table('每席插眼和拆眼次数', ['分路', '世界赛插眼/局', '世界赛拆眼/局', '世界赛插眼/分', '世界赛拆眼/分',
      ...(before ? ['前测插眼/局', '前测拆眼/局'] : []), '实测插眼/局', '实测拆眼/局', '实测插眼/分', '实测拆眼/分'],
      LANE_ROLES.map((role, i) => {
        const reference = [[12.57,5.86,0.38,0.17],[11.14,12.84,0.34,0.38],[13.83,7.73,0.42,0.23],
          [14.17,11.41,0.43,0.34],[63.41,14.36,1.91,0.44]][i]!;
        const current = report.roles.find(row => row.role === role && row.sample === 'final')!.metrics;
        const old = before?.roles.find(row => row.role === role && row.sample === 'final')?.metrics;
        return [role,...reference,...(before ? [fmt(old?.wardsPlaced?.mean),fmt(old?.wardsCleared?.mean)] : []),
          fmt(current.wardsPlaced?.mean),fmt(current.wardsCleared?.mean),fmt(current.wardsPlacedPerMin?.mean),fmt(current.wardsClearedPerMin?.mean)];
      })),
    '本表分别统计插眼和拆眼次数。正式服视野分按提供与剥夺的视野时长计分，位置和视野重叠也会影响得分。[Riot 关于视野得分的说明](https://nexus.leagueoflegends.com/en-us/2017/06/ask-riot-yasuo-gets-banned/)',
    '',
    '样本数 n 为有观测的席位数或场数。未到时间点、事件未发生时的首次时间分别记为空。分位数按有序样本线性插值。百分率按符合条件的场次计算。均值为逐席或逐场的算术平均。',
    '矩阵 SHA-256 为 `' + report.matrixSha256 + '`，十席合计执行 ' + report.decisions.toLocaleString('en-US') + ' 次沙箱决策。Gold 使用含初始金币的累计收入，未花金币单列。六类漏刀由引擎对未归属英雄的小兵死亡计账，按兵线归入上、中、下路。laneTradeNetHp 记录 14 分钟前对英雄的净换血。',
    'missedSmites 列出敌方取得史诗资源时附近有就绪惩戒的候选事件。stuckTicks 按 60 tick 窗口的首尾位移计数，命中也可能来自先前进再折返或受到控制。JSON 内逐席附有事件时刻和例证。',
    '',
    table('Round 2 硬指标', ['指标','门槛','统计量','样本数','实测值','结果'],
      report.roundTwoChecks.map(c => [c.label,c.reference,c.statistic,c.stats.n,fmt(c.stats[c.statistic]),c.mark])),
    table('辅助前 10 分钟实际共享补兵（独立观测）', ['指标','样本数','均值','中位数','参考区间','结果'], [[
      '向队友发放小兵全额金币的次数', supportShares.n, fmt(supportShares.mean),
      fmt(supportShares.median), '均值 9–15', supportShares.mean === null ? '—' :
        supportShares.mean >= 9 && supportShares.mean <= 15 ? 'PASS' : 'FAIL',
    ]]),
    '完整进化提示词按 UTF-8 实测 ' + report.promptBudget.seats.length + ' 席，最大 ' +
      fmt(report.promptBudget.maximum) + ' B（不设人为提示词硬上限）。base.js 为 ' + report.promptBudget.baseBytes +
      ' B（协议单文件上限 ' + report.promptBudget.baseLimit + ' B）。完整工作区源码共 ' + report.promptBudget.workspaceBytes +
      ' B（协议总上限 ' + report.promptBudget.workspaceLimit + ' B）。逐席字节数见 JSON 的 promptBudget.seats。',
    '',
    table(
      'Round 1 原始基准',
      ['指标', '参考区间', 'n', '均值', '中位数', '判定依据', '结果', ...(before ? ['前测值', '前测结果'] : [])],
      report.checks.map((r) => [
        r.label,
        r.reference,
        r.stats.n,
        fmt(r.stats.mean),
        fmt(r.stats.median),
        r.statistic === 'mean' ? '均值' : '中位数',
        r.mark,
        ...(before ? [fmt(before.checks.find(check => check.label === r.label)?.stats[r.statistic]), before.checks.find(check => check.label === r.label)?.mark ?? '—'] : []),
      ]),
    ),
    table(
      '全场宏观指标',
      ['指标', 'n', '均值', '中位数', 'P10', 'P90', ...(before ? ['前测均值'] : [])],
      Object.entries(report.macro).map(([k, d]) => [
        k,
        d.n,
        fmt(d.mean),
        fmt(d.median),
        fmt(d.p10),
        fmt(d.p90),
        ...(before ? [fmt(before.macro[k]?.mean)] : []),
      ]),
    ),
  ];
  for (const g of report.macroByStage.filter((g) => g.sample !== 'final')) {
    sections.push(
      table(
        '对局宏观 · ' + stages[g.sample],
        ['指标', 'n', '均值', '中位数', 'P10', 'P90'],
        Object.entries(g.metrics)
          .filter(([, d]) => d.n > 0)
          .map(([k, d]) => [k, d.n, fmt(d.mean), fmt(d.median), fmt(d.p10), fmt(d.p90)]),
      ),
    );
  }
  for (const g of report.roles) {
    const previous = before?.roles.find((x) => x.role === g.role && x.sample === g.sample);
    sections.push(
      table(
        g.role + ' · ' + stages[g.sample],
        ['指标', 'n', '均值', '中位数', 'P10', 'P90', ...(before ? ['前测均值'] : [])],
        Object.entries(g.metrics).map(([k, d]) => [
          k,
          d.n,
          fmt(d.mean),
          fmt(d.median),
          fmt(d.p10),
          fmt(d.p90),
          ...(before ? [fmt(previous?.metrics[k]?.mean)] : []),
        ]),
      ),
    );
  }
  sections.push(
    table(
      '行为及红牌总计',
      ['项目', '参与席数', '涉及席数', '总计', ...(before ? ['前测总计'] : [])],
      report.incidentTotals.map((r) => [
        r.metric,
        r.seats,
        r.affected,
        r.total,
        ...(before ? [fmt(before.incidentTotals.find(row => row.metric === r.metric)?.total)] : []),
      ]),
    ),
  );
  sections.push(
    table(
      '逐英雄异常榜（每项前五，JSON 保留全部）',
      ['项目', '英雄 · 分路 · 席位 · 种子 · 实测值'],
      Object.entries(report.rankings).map(([k, v]) => [
        k,
        v
          .slice(0, 5)
          .map((r) => r.hero + ' · ' + r.role + ' · ' + r.seat + ' · ' + r.seed + ' · ' + fmt(r.value))
          .join('<br>') || '无',
      ]),
    ),
  );
  sections.push(table('意图振荡标签对（按各席前五项汇总）', ['标签对', '次数'], report.intentPairs));
  sections.push(table('战斗主动装备', ['装备', '曾持有席数', '实际施放席数', '施放次数', '阵亡时可用未施放记录'],
    report.activeCoverage.map(a => [a.item, a.holders, a.users, a.casts, a.unusedOnDeath])));
  if (report.smiteSamples) {
    sections.push('在 ' + report.smiteSamples + ' 场比赛中记录了敌方收下史诗资源前 20 tick 的打野决策。下表列出最后一帧己方在 550 单位内的事件。可斩杀帧要求资源可见、惩戒就绪、未受禁用控制、处于射程且资源血量不超过自身惩戒伤害。', '');
    sections.push(table('史诗资源争夺中的惩戒机会', ['种子', 'tick', '席位', '资源', '最后可见血量', '己方惩戒', '对方惩戒', '可斩杀帧', '已下令帧'],
      report.smiteEvidence.map(e => [e.seed, e.tick, e.seat, e.target, fmt(e.hp), fmt(e.damage), fmt(e.opposingDamage), e.opportunities, e.ordered])));
  }
  const movement = report.movementEvidence;
  sections.push(renderDecisionEvidence(movement?.decisionEvidence));
  if (movement?.sampledSeats) {
    const names: Record<string,string> = {
      at_destination:'已到目的地 2 单位内', went_out_and_returned:'曾离开起点至少 30 单位后返回',
      locked_entire_window:'60 帧均有控制、读条或普攻锁定', partly_locked:'部分帧有控制、读条或普攻锁定',
      stationary_unexplained:'几乎静止，原因待核', local_motion_unexplained:'局部移动，原因待核',
    };
    sections.push(table('60 tick 低净位移窗口的逐帧记录', ['窗口内观测', '窗口数'],
      Object.entries(names).map(([key,name]) => [name,movement.stuckCauses[key] ?? 0])));
    sections.push(table('跨回泉水边界时的情形', ['观测项（同一事件可同时满足多项）', '次数'], [
      ['全部 60 tick 内折返',movement.fountainReturns], ['敌方英雄或兵线进入己方高地',movement.enemyHighland],
      ['与敌方英雄交战',movement.championCombat], ['发出回城指令',movement.recallRequested],
      ['返泉后观测到购物',movement.shopped], ['无高地敌情、英雄交战、受伤、回城或购物记录',movement.noRecordedCause],
    ]));
    sections.push(table('不足 5 tick 的大招引导', ['种子', '席位', '英雄', '起止 tick', '结束时生命', '控制及剩余 tick', '移动指令'],
      movement.earlyChannels.map(e => [e.seed,e.seat,e.hero,e.startTick+'–'+e.endTick,e.hp,
        Object.entries(e.controls).map(([name,ticks]) => name+' '+ticks).join('、') || (e.forcedMovement ? '强制位移' : '无活动控制'),e.move?.mode ?? '无'])));
  }
  sections.push(
    table(
      '整局未施放的技能',
      ['英雄', '分路', '种子', '席位', '零施放槽位', '技能说明', '仅被动（passiveOnly）', 'P22 普攻触发（always / counter）'],
      report.zeroSkills.map((r) => [r.hero, r.role, r.seed, r.seat, r.slots.join('/'),
        r.abilities.map(ability => ability.name + ' · ' + ability.description.replace(/<[^>]+>|%i:[^%]+%/g, '').replaceAll('|', '／')).join('<br>'),
        r.passiveOnly.join('/') || '—', r.p22AttackTriggers.join('/') || '—']),
    ),
  );
  const components=report.componentReview;
  const previous=before && (before.componentReview ?? componentReview(before.matches));
  const statusLabels: Record<HeldItemStatus,string>={routeAffordable:'终局可付 · 匹配路线',otherAffordable:'终局可付 · 仅目录可核',
    lowGold:'终局余额不足',noLegalUpgrade:'未找到可抵价的合法升级'};
  const metrics=(r:ReturnType<typeof componentReview>)=>[r.sampledSeats,r.candidateSeats,r.candidateItems,r.purchasedOther,
    r.noObservedOtherPurchase,...Object.keys(statusLabels).map(k=>r.counts[k]??0),r.seatsWithRecordedGoalAndShopGold,r.observedAffordableUnfilled ?? '未采样'];
  const labels=['已核验席位','终局仍持有配方小件 ≥10 分钟的席位','候选席位×材料种类','达到持有 10 分钟后仍买过其他物品的席位',
    '未观测到阈值后购入其他物品的候选席位',...Object.values(statusLabels),'同时记录到店金币和实际询价的席位','到店实际询价可付、阈值后未成交的席位'];
  const nowValues=metrics(components), oldValues=previous && metrics(previous);
  sections.push(table('终局配方小件核验',['指标',...(previous?['前测']:[]),'本次'],labels.map((k,i)=>[k,...(oldValues?[oldValues[i]!]:[]),nowValues[i]!])));
  sections.push('后续购装依据达到 10 分钟阈值后背包中其他物品数量增加或实际成交的购买指令，含即用合剂，排除辅助任务自动升级。按物品种类跟踪，重复材料无法区分单件身份。终局可付仅按原局背包、等级、金币与 S16 商店规则计算；移除该类材料会提高合成价才计入。按席位汇总时，同席不同小件可落入不同状态。','',
    '匹配路线取本席整场购入成装（不含鞋和任务装）与当前基线预设清单重合最多且唯一的一条；同分或无成装证据时只列商店目录候选。新账单另存各次在店时段、当时金币、席位实际查询的路线与价格，并记录合法可付的时点和实际成交。旧账单缺少这些观测时保留待核；仅终局余额足够不计卡购。','');
  sections.push(table('达到阈值的逐席小件',['种子 / 席位 / 英雄','材料 / 持有分钟','阈值后其他购装','终局金币','状态','最便宜可核升级 / 差价'],
    components.seats.flatMap(s=>s.items.map(i=>{
      const first=i.upgrades.find(u=>u.onMatchedRoute && u.affordable) ?? i.upgrades[0];
      const purchase=i.afterThresholdPurchases[0];
      return [s.seed+' / '+s.seat+' / '+s.hero,i.item+' / '+fmt(i.heldMinutes),purchase?purchase.item+' @'+purchase.tick+'t（共 '+i.afterThresholdPurchases.length+'）':'未观测',
        s.gold,statusLabels[i.status],first?first.id+' / '+first.cost+'g':'—'];
    }))));
  sections.push('商店拒单来自引擎保留的去重账单，每席上限 16 条。','');
  if (before) sections.push(
    '## 本轮规则与公开版本的差异', '',
    '该矩阵的惩戒三档沿用仓库冻结的 600/900/1200。Riot 26.1 列出的三档为 600/1000/1400。野怪首刷时刻、炮车和超级兵的金币成长也有原仓数值测试约束。报告中的斩杀机会按当场面板计算。炮车赏金在后测按出生时刻锁定，14 分钟后的兵线间隔和炮车波次按 26.1 调整。[Riot 26.1 更新说明](https://www.leagueoflegends.com/en-us/news/game-updates/patch-26-1-notes/) · [兵线刷新与组成](https://wiki.leagueoflegends.com/en-us/Minion)', '',
  );
  sections.push(table('行为指标口径', ['指标', '观察方法'], Object.entries(report.forensicDefinitions)));
  return sections.join('\n') + '\n';
}

function gameMetrics(m: AuditMatchResult, sample: Sample = 'final'): Values {
  const s = m[sample];
  if (!s) return {};
  const minutes = s.tick / minute,
    isFinal = sample === 'final';
  const events = m.objectives.filter((e) => e.tick <= s.tick);
  const epics = events.filter((e) => e.kind === 'epic_objective');
  const grubs = epics.filter((e) => e.monster === 'voidgrubs' && e.tick >= 8 * minute && e.tick <= 14.75 * minute);
  const dragons = epics.filter((e) => e.monster === 'elemental_dragon');
  const barons = epics.filter((e) => e.monster === 'baron'),
    heralds = epics.filter((e) => e.monster === 'herald');
  const first = (events: readonly { tick: number }[]) => (events.length ? events[0]!.tick / minute : null);
  const kills = s.teams.blue.kills + s.teams.red.kills;
  const towers = new Set(RIFT_MAP_SPEC.structures.filter((x) => x.kind === 'turret').map((x) => x.id));
  const blood = events.filter((e) => e.kind === 'kill' && e.killer !== null);
  const releases = m.heraldSummons.filter((e) => e.tick <= s.tick).length;
  return {
    minutes,
    kills,
    killsPerMin: kills / minutes,
    blueWinPercent: isFinal ? Number(m.winner === 'blue') * 100 : null,
    redWinPercent: isFinal ? Number(m.winner === 'red') * 100 : null,
    超55分钟: isFinal ? Number(minutes > 55) * 100 : null,
    紧急上限: isFinal ? Number(m.emergencyLimitReached) * 100 : null,
    未推平主堡: isFinal ? Number(!m.nexusDestroyed) * 100 : null,
    firstBloodMin: first(blood),
    firstTowerMin: first(events.filter((e) => e.kind === 'structure_destroyed' && towers.has(e.structureId))),
    plates: s.teams.blue.platesBefore14 + s.teams.red.platesBefore14,
    towers: s.teams.blue.towers + s.teams.red.towers,
    inhibitors: s.teams.blue.inhibitors + s.teams.red.inhibitors,
    grubs: grubs.length,
    firstGrubMin: first(grubs),
    grubOpportunityPercent:
      s.tick >= 14.75 * minute ? (grubs.length * 100) / RIFT_MAP_SPEC.pits.baron.voidgrubs.length : null,
    dragons: dragons.length,
    terrainPercent: Number(s.riftElement !== null) * 100,
    soulPercent: Number(Boolean(s.teams.blue.soul || s.teams.red.soul)) * 100,
    firstSoulMin: first(dragons.filter((d) => d.soulElement)),
    heraldKillPercent: heralds.length ? 100 : 0,
    heraldReleasePercent: heralds.length ? (100 * releases) / heralds.length : null,
    barons: barons.length,
    firstBaronMin: first(barons),
    baron24Percent: minutes > 24 ? Number(barons.length > 0) * 100 : null,
    elder35Percent: minutes >= 35 ? Number(epics.some((e) => e.monster === 'elder_dragon')) * 100 : null,
  };
}
function seatRows(matches: AuditMatchResult[]): SeatRow[] {
  const result: SeatRow[] = [];
  for (const m of matches)
    for (const sample of samples) {
      const snap = m[sample];
      if (!snap) continue;
      for (const seat of SEAT_IDS) {
        const s = snap.seats[seat],
          f = snap.forensics[seat],
          minutes = snap.tick / minute,
          bill = s.bill;
        const first = m.firstClear[seat];
        const within = (t: number | null) => (t !== null && t <= snap.tick ? t / minute : null);
        const values: Values = {
          cs: s.cs,
          ...(sample === 'at10' ? {supportMinionsShared: s.supportMinionsShared ?? null} : {}),
          jungleCs: s.jungleCs,
          csPerMin: s.cs / minutes,
          jungleCsPerMin: s.jungleCs / minutes,
          earned: s.earned,
          goldPerMin: s.earned / minutes,
          unspent: s.gold,
          avgUnspentGoldOnDeath: s.avgUnspentGoldOnDeath,
          peakUnspentGoldOnDeath: s.peakUnspentGoldOnDeath,
          finishedItems: s.finishedItems,
          shopRejects: bill.rejectedShopOps?.length ?? 0,
          exclusiveConflicts: s.exclusiveGroupConflicts.length,
          exclusiveShopRejects: bill.rejectedShopOps?.filter((op) => op.reason === 'exclusive_group').length ?? 0,
          vision: s.visionScore,
          visionPerMin: s.visionScore / minutes,
          wardsPlaced: s.wardsPlaced,
          wardsCleared: s.wardsCleared,
          wardsPlacedPerMin: s.wardsPlaced / minutes,
          wardsClearedPerMin: s.wardsCleared / minutes,
          kills: s.kills,
          deaths: s.deaths,
          assists: s.assists,
          damage: s.damageDealt,
          damagePerMin: s.damageDealt / minutes,
          laneTradeNetHp: bill.laneTradeNetHp,
          ...s.casts,
          recalls: f.recallStarts,
          unusedActiveItems: f.unusedActiveItems.length,
          combatItemUses: combatActives.reduce((n, id) => n + (f.itemActives[id] ?? 0), 0),
        };
        const history = m.inventoryChanges[seat].filter((c) => c.tick <= snap.tick);
        let longest = 0;
        for (const slot of s.inventory) {
          if (!slot || !recipeComponents.has(slot.itemId)) continue;
          let since = snap.tick;
          for (let i = history.length - 1; i >= 0; i--) {
            if (!history[i]!.items.includes(slot.itemId)) break;
            since = history[i]!.tick;
          }
          longest = Math.max(longest, (snap.tick - since) / minute);
        }
        values.longestComponentHeldMin = longest;
        for (const [key, v] of Object.entries(f)) if (typeof v === 'number') values[key] = v;
        for (const [key, v] of Object.entries(bill.missedCs)) values['missedCs.' + key] = v;
        for (const item of combatActives) values['combatItem.' + item] = f.itemActives[item] ?? 0;
        if (s.role === 'jungle') {
          values.level4Min = within(first.level4Tick);
          values.jungle16Min = within(first.jungle16Tick);
        }
        result.push({ hero: s.heroId, role: s.role, seat, seed: m.seed, sample, values });
      }
    }
  return result;
}
