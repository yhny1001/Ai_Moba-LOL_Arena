import { describe, expect, it } from 'vitest';
import { SEAT_IDS } from '@arena/protocol';
import { auditCatalog, auditDraft, summarizeBalance, type AuditMatch } from '../src/balance-audit.js';
import { bySeat, opponent } from '../src/common.js';

function game(index: number, win: boolean, ticks = 12_000): AuditMatch {
  return {index,winner:win ? 'blue':'red',ticks,firstTowerTick:ticks < 12000 ? null : 11000,finalStateHash:'fixture',nexusDestroyed:true,faults:0,bans:['benched'],
    seats:bySeat((id,i) => ({championId:id.toLowerCase(),kills:i+1,deaths:i*2,damageToChampions:1000,
      csAt10:ticks < 12_000 ? null : 50+i, at10:ticks < 12_000 ? null : { cs:50+i, gold:3000+100*i, level:6+i%5 },
      levelTicks:{ lv6:6000, lv11:null, lv16:null } }))};
}
const roster = [...SEAT_IDS.map(id => ({slug:id.toLowerCase()})),{slug:'benched'}];
describe('offline balance audit', () => {
  it('averages per-match DPM, counts role-mirrored CS only at ten minutes, and reports unplayed champions', () => {
    const report = summarizeBalance(roster,[game(0,true),game(1,false,6000)]);
    expect(report.champions.find(h => h.slug === 'b1')).toMatchObject({games:2,wins:1,winRate:0.5,pickRate:1,
      averageKills:1,averageDeaths:0,averageDpm:150,averageCsDiffAt10:-5,csDiffAt10Samples:1,alert:null});
    expect(report.champions.find(h => h.slug === 'r1')?.averageCsDiffAt10).toBe(5);
    expect(report.champions.find(h => h.slug === 'benched')).toMatchObject({games:0,winRate:null,
      pickRate:0,banRate:1,averageDpm:null,averageCsDiffAt10:null,alert:null});
    expect(report.tuningSuggestions).toEqual([]);
    expect(report.pacing).toMatchObject({ averageDurationMinutes:7.5, averageFirstTowerMinute:9.166667,
      averageAt10Min:{cs:54.5,gold:3450,level:8}, averageAt10MinByRole:{top:{cs:52.5,gold:3250,level:6}},
      averageLevelMinutes:{lv6:5,lv11:null,lv16:null}, levelSamples:{lv6:20,lv11:0,lv16:0}, pacingAlerts:[] });
  });
  it.each([4,12])('flags out-of-range development at level %i and an early full-roster level 16', level => {
    const match = game(0,true);
    for (const id of SEAT_IDS) { match.seats[id].at10!.level = level; match.seats[id].levelTicks!.lv16 = 18000; }
    expect(summarizeBalance(roster,[match]).pacing.pacingAlerts).toHaveLength(2);
  });
  it.each([[29,29,null],[28,50,null],[22,50,null],[17,30,'high'],[13,30,'low'],[30,30,'high'],[0,30,'low']] as const)(
    'handles %i wins in %i games with strict alert boundaries', (wins,n,alert) => {
      const report = summarizeBalance(roster,Array.from({length:n},(_,i) => game(i,i<wins)));
      expect(report.champions.find(h => h.slug === 'b1')?.alert).toBe(alert);
      const tune = report.tuningSuggestions.find(h => h.slug === 'b1');
      if (!alert) { expect(tune).toBeUndefined(); return; }
      const {damageDealtBps,damageTakenBps} = tune!.suggested;
      expect(alert === 'high' ? damageDealtBps < 10000 && damageTakenBps > 10000 :
        damageDealtBps > 10000 && damageTakenBps < 10000).toBe(true);
      expect(Math.max(damageDealtBps,damageTakenBps)).toBeLessThanOrEqual(10800);
      expect(Math.min(damageDealtBps,damageTakenBps)).toBeGreaterThanOrEqual(9200);
    });
  it('clamps suggestions against already-adjusted coefficients without changing the catalog', () => {
    const custom = roster.map(h => ({...h,damageDealtBps:9250,damageTakenBps:10750}));
    const report = summarizeBalance(custom,Array.from({length:30},(_,i) => game(i,true)));
    expect(report.tuningSuggestions.find(h => h.slug === 'b1')).toMatchObject({current:{damageDealtBps:9250,damageTakenBps:10750},
      suggested:{damageDealtBps:9200,damageTakenBps:10800}});
    expect(custom[0]).toMatchObject({damageDealtBps:9250,damageTakenBps:10750});
  });
  it('constructs reproducible 10-ban/10-pick fixtures, then mirrors all five matchups', () => {
    const catalog = auditCatalog('legacy'), draft = auditDraft(catalog,31,false,'legacy'), mirror = auditDraft(catalog,31,true,'legacy');
    expect(draft).toEqual(auditDraft(catalog,31,false,'legacy'));
    expect(new Set(draft.selections.map(s=>s.championId)).size).toBe(20);
    for (const seat of SEAT_IDS) expect(mirror.assignments[opponent(seat)]).toEqual(draft.assignments[seat]);
    expect(draft.assignments.B2.summonerSpells).toContain('smite');
  });
});
