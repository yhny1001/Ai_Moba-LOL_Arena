import { readFileSync } from 'node:fs';
import { renderHookNumbers } from '../../../scripts/lol-hook-numbers.js';
import { describe, expect, it, vi } from 'vitest';
import { SEAT_IDS } from '@arena/protocol';
import { matchSchedule, mirrorWinProbability } from '../../../scripts/lol-audit/matches.js';
import { runTargets } from '../../../scripts/lol-audit/targets.js';
import { RiftWorld } from '../src/world.js';
import { basicAttack, mitigated } from '../src/combat.js';
import { frozenCalculation, frozenValue } from '../src/frozen-numbers.js';
import { cast, duel, step } from './lol-world-fixture.js';

describe('16.23.1 live numerical audit', () => {
  it('keeps the runtime BIN projection byte-for-byte reproducible from all frozen records', () => {
    const frozen=JSON.parse(readFileSync(new URL('../../hero-catalog/data/lol-patch-16.23.1.snapshot.json',import.meta.url),'utf8'));
    const generated=readFileSync(new URL('../src/hook-numbers.generated.ts',import.meta.url),'utf8');
    expect(renderHookNumbers(frozen)).toBe(generated);
  });

  it('measures both equipped levels against both defensive profiles with attributed hits', () => {
    const report = runTargets(['azir','jarvan_iv','karthus','vex']);
    expect(report.violations).toEqual([]);
    for (const row of report.rows) {
      expect(row.cases.map(c=>[c.level,c.target])).toEqual([[6,'squishy'],[6,'tank'],[13,'squishy'],[13,'tank']]);
      for (const c of row.cases) {
        const trials = new Map(c.trials.filter(t=>!t.friendlyBranch).map(t=>[t.trial,t]));
        expect([...trials.keys()]).toEqual(['idle','AA','Q','W','E','R','combo']);
        const combo=trials.get('combo')!;
        expect(combo.items).toHaveLength(c.level===6 ? 1 : 3);
        expect(combo.damage60).toBeGreaterThan(0);
        expect(combo.damage.filter(e=>e.tick<=60).reduce((s,e)=>s+e.dealt,0)).toBe(combo.damage60);
        expect(trials.get('AA')!.attributedDamage).toBeGreaterThan(9);
        if (row.slug === 'jarvan_iv' || row.slug === 'karthus') expect(trials.get('R')!.attributedDamage).toBeGreaterThan(50);
        if (row.slug === 'vex') expect(c.trials.some(t=>t.trial==='W' && t.aid.some(a=>a.mode==='shield' && a.value>0))).toBe(true);
      }
    }
  },60000);

  it('applies Cataclysm damage once on landing at close range, then blocks the ring', () => {
    const {w,h,e}=duel('jarvan_iv','ezreal','unsealed_spellbook');
    h.skills.R.rank=2;
    const dash=h.spec.kit.R.primitives.find(p=>p.id==='P07')!;
    const ring=h.spec.kit.R.primitives.find(p=>p.id==='P13')!;
    const before=e.hp;
    cast(w,h,'R',e);
    expect(e.hp).toBe(before);
    step(w,dash.dashTicks+2);
    expect(before-e.hp).toBe(mitigated(h,e,frozenCalculation(h,'R',dash.damage.formulaName!,e),dash.damage.type,w.tick));
    expect(w.skills.barriers).toHaveLength(16);
    expect(w.nav.forSide(e.side).clear(e.position,{x:e.position.x+ring.length,y:e.position.y})).toBe(false);
    step(w,ring.durationTicks+1);
    expect(w.skills.barriers).toHaveLength(0);
  });

  it('checks Contaminate with zero and three real poison stacks at different AD and AP', () => {
    const {w,h,e}=duel('twitch','ezreal','unsealed_spellbook');
    h.skills.E.rank=2;
    h.stats.attackDamage+=50;
    h.stats.abilityPower=80;
    const first=e.hp;
    cast(w,h,'E');
    expect(e.hp).toBe(first);
    for (let i=0;i<3;i++) basicAttack(w,h,e);
    expect(e.marks.deadly_venom_B1?.stacks).toBe(3);
    h.skills.E.cooldownTicks=0;
    const before=e.hp;
    cast(w,h,'E');
    const physical=frozenValue(h,'E','BaseDamage')+3*frozenCalculation(h,'E','PhysicalDamagePerStack',e);
    const magic=3*frozenCalculation(h,'E','MagicDamagePerStack',e);
    expect(before-e.hp).toBe(mitigated(h,e,physical,'physical',w.tick)+mitigated(h,e,magic,'magic',w.tick));
    expect(e.marks.deadly_venom_B1?.stacks).toBe(3);
  });

  it('settles fractional true on-hit formulas in whole health points before billing the hit', () => {
    const { w, h, e } = duel('belveth', 'olaf', 'unsealed_spellbook');
    h.skills.R.rank = 1;
    h.stats.attackDamage += 37;
    const amount = frozenCalculation(h, 'R', 'FinalOnHitDamage', e);
    expect(Number.isInteger(amount)).toBe(false);
    const before = e.hp;
    const credited = h.damageDealt;
    const traded = e.bill.laneTradeNetHp;
    expect(w.damage(h, e, amount, 'true', 'proc')).toBe(Math.floor(amount));
    expect(e.hp).toBe(before - Math.floor(amount));
    expect(h.damageDealt - credited).toBe(Math.floor(amount));
    expect(e.bill.laneTradeNetHp - traded).toBe(-Math.floor(amount));
    expect(w.output().finalStateHash).toBe(w.finalStateHash);
  });

  it('uses the frozen range and team for Chronoshift and shows receipts to the issuing seat', () => {
    const { w, h, e } = duel('zilean');
    const a = w.heroes.B2;
    const range = h.spec.kit.R.castRangeByRank![0]!;
    w.place(a, { x: h.position.x + range + a.radius + 1, y: h.position.y });
    w.fog.refresh();
    const cost = h.mana;
    step(w,1,{B1:{cast:{slot:'R',targetUnitId:a.id}}});
    expect(w.observation(h.seatId).acceptedCasts).toEqual([]);
    expect(h.skills.R.cooldownTicks).toBe(0);
    expect(h.mana).toBe(cost);
    w.place(a, { x: h.position.x + 600, y: h.position.y });
    w.fog.refresh();
    step(w,1,{B1:{cast:{slot:'R',targetUnitId:e.id}}});
    expect(h.skills.R.cooldownTicks).toBe(0);
    step(w,1,{B1:{cast:{slot:'R',targetUnitId:a.id},instantCast:{slot:'E',targetUnitId:e.id}}});
    expect(w.observation(h.seatId).acceptedCasts).toEqual(['R','E']);
    expect(w.observation(a.seatId).acceptedCasts).toEqual([]);
    expect(w.observation(a.seatId).allies.every(ally => !('acceptedCasts' in ally))).toBe(true);
    expect(h.skills.R.cooldownTicks).toBeGreaterThan(0);
    step(w,1);
    expect(w.observation(h.seatId).acceptedCasts).toEqual([]);
  });

  it('schedules every champion in at least two different mirrored matchups', () => {
    const appearances=new Map<string,number>();
    for (const lineup of matchSchedule(true)) {
      const ids=SEAT_IDS.map(seat=>lineup[seat]);
      expect(new Set(ids).size).toBe(10);
      for (const slug of ids) appearances.set(slug,(appearances.get(slug) ?? 0)+1);
    }
    expect(appearances.size).toBe(166);
    expect(Math.min(...appearances.values())).toBeGreaterThanOrEqual(2);
    expect(matchSchedule(false)).toHaveLength(1);
    expect(mirrorWinProbability(1,1)).toBe(1);
    expect(mirrorWinProbability(4,0)).toBe(0.125);
    expect(mirrorWinProbability(0,4)).toBe(0.125);
  });
});

it('rejects fractional settled damage from the second Bel’Veth attack independently of her coral cast', () => {
  const original=RiftWorld.prototype.damage;
  const fault=vi.spyOn(RiftWorld.prototype,'damage').mockImplementation(function(this:RiftWorld,src,dst,raw,type,hit,pet,token){
    const settled=original.call(this,src,dst,raw,type,hit,pet,token);
    return src?.type==='hero'&&src.spec.slug==='belveth'&&dst.id==='R1'&&type==='true'&&hit==='proc' ? settled+0.5 : settled;
  });
  try {
    const {violations}=runTargets(['belveth']);
    expect(violations.some(v=>v.includes('R consecutive attacks')&&v.includes('settled damage='))).toBe(true);
  } finally { fault.mockRestore(); }
});

it('measures Frenzied Maul after its real cooldown both before and after the wound expires', () => {
  const report = runTargets(['volibear']);
  expect(report.violations).toEqual([]);
  for (const scenario of report.rows[0]!.cases) {
    const bite = scenario.trials.find(t => t.trial === 'W')!.conditions;
    const { first, second, readyAt } = bite.woundBites!;
    expect(first.heal).toBe(0);
    expect(first.markExpires).toBe(first.hits[0]!.tick + 160);
    expect(readyAt - first.at).toBe(first.cooldown);
    expect(second.at).toBeGreaterThanOrEqual(readyAt);
    expect(second.at).toBeLessThan(first.markExpires!);
    expect(second.heal).toBeGreaterThan(0);
    expect(second.healthAfter - second.healthBefore).toBe(second.heal);
    const late = bite.expiredBites!.second;
    expect(late.at).toBeGreaterThan(first.markExpires!);
    expect(late.heal).toBe(0);
    expect(second.hits[0]!.raw).toBeGreaterThan(late.hits[0]!.raw);
  }
});

it('exports Gwen needle stages and Milio ally-triggered damage in all four target profiles', () => {
  const report = runTargets(['gwen', 'milio']);
  expect(report.violations).toEqual([]);
  expect(report.rows.map(row => row.slug).sort()).toEqual(['gwen', 'milio']);
  for (const row of report.rows) {
    expect(row.cases.map(c => [c.level, c.target])).toEqual([[6,'squishy'], [6,'tank'], [13,'squishy'], [13,'tank']]);
    for (const scenario of row.cases) {
      if (row.slug === 'gwen') {
        const gwen = scenario.gwen!;
        expect(gwen.passive.heal.map(h => h.value)).toEqual([gwen.passive.expectedHeal]);
        expect(gwen.passive.expectedHeal).toBeGreaterThan(0);
        expect([gwen.zero.stacks, gwen.full.stacks]).toEqual([0, 4]);
        expect(gwen.ultimate.orders.filter(o => o.accepted).map(o => o.tick)).toEqual([0, 20, 40]);
        for (const hit of ['spell', 'effect']) {
          expect([0, 1, 2].map(stage => gwen.ultimate.needles.filter(p =>
            p.source === 'B1' && p.target === 'R1' && p.stage === stage && p.hit === hit && p.dealt > 0
          ).length)).toEqual([1, 3, 5]);
        }
      } else {
        const milio = scenario.milio!;
        expect(milio.selfEffects).toHaveLength(7);
        for (const p of milio.selfEffects) expect(p).toMatchObject({ source: 'B1', killCredit: 'B1', hit: 'effect' });
        expect(milio.passive.map(trial => trial.active.button)).toEqual(['AA', 'Q']);
        for (const { active, control, firstAt, burst, burn } of milio.passive) {
          expect(active.packets.some(p => p.tick === firstAt && p.source === 'B2' && p.dealt > 0)).toBe(true);
          expect(burst.map(p => p.tick)).toEqual([firstAt]);
          expect(burn.map(p => p.tick - firstAt!)).toEqual([5, 10, 15, 20, 25, 30]);
          for (const p of [...burst, ...burn]) {
            expect(p).toMatchObject({ source: 'B1', target: 'R1', killCredit: 'B2', type: 'magic', hit: 'proc' });
            expect(p.dealt).toBeGreaterThan(0);
          }
          expect(control.packets.filter(p => p.source === 'B1')).toHaveLength(0);
        }
      }
    }
  }
});

it('rejects an attributed Milio burn with its last tick missing', () => {
  const original = RiftWorld.prototype.damage;
  const fault = vi.spyOn(RiftWorld.prototype, 'damage').mockImplementation(function(this: RiftWorld, ...args) {
    const [source, target, , , hit, , , credit] = args;
    const burn = target.marks.milio_burn;
    if (source?.type === 'hero' && source.spec.slug === 'milio' && credit?.id === 'B2' &&
        hit === 'proc' && burn && this.tick === burn.expiresTick) return 0;
    return original.apply(this, args);
  });
  try {
    const report = runTargets(['milio']);
    expect(report.violations.filter(v => v.includes('incorrect ally base hit, attributed burst, burn, or repeat'))).toHaveLength(8);
    for (const c of report.rows[0]!.cases) {
      for (const p of c.milio!.passive) expect(p.burn.map(b => b.tick - p.firstAt!)).toEqual([5, 10, 15, 20, 25]);
    }
  } finally {
    fault.mockRestore();
  }
});
