import { LOL_CATALOG, lockDraft } from '../../packages/hero-catalog/src/index.js';
import { roleOf, sideOf } from '../../packages/protocol/src/index.js';
import { RiftWorld } from '../../packages/rift-sim/src/index.js';
import { createDefaultPlaybook, createLolBaselineWorkspace, createMatchSeatController } from '../../packages/sandbox/src/index.js';
import { auditDraft } from '../../packages/scrim-runner/src/balance-audit.js';
import { bySeat } from '../../packages/scrim-runner/src/common.js';
import { Forensics } from './forensics.js';
import type { AuditMatchSpec } from './matrix.js';
import { SmiteDecisions } from './sample-smite.js';
import { ShopEvidence } from './sample-shop.js';
import { MatchSampler } from './sample.js';

const baseline = createLolBaselineWorkspace(LOL_CATALOG);
export function lockAuditDraft(spec: AuditMatchSpec) {
  const lineup = bySeat(id => {
    const row = spec.seats.find(s => s.team === sideOf(id) && s.role === roleOf(id));
    if (!row) throw new Error('Missing matrix seat ' + id);
    return row.heroId;
  });
  const {assignments: initial, ...draftState} = auditDraft(LOL_CATALOG,spec.seed,false,'lol',lineup);
  const seatMap = (side:'blue'|'red') => Object.fromEntries(Object.entries(initial)
    .filter(([id]) => id.startsWith(side === 'blue' ? 'B' : 'R')).map(([id,entry]) => [id,entry.championId]));
  return lockDraft(draftState,{catalog:LOL_CATALOG,blueSeatMap:seatMap('blue'),redSeatMap:seatMap('red')});
}

export async function runAuditMatch(spec: AuditMatchSpec) {
  const draft = lockAuditDraft(spec);
  const shop = new ShopEvidence();
  const controller = createMatchSeatController(bySeat(() => baseline.files),{onShopQuery:shop.onQuery});
  try {
    const audit = new Forensics();
    const w = new RiftWorld({matchId:'audit-166-'+spec.seed,seed:spec.seed,catalog:LOL_CATALOG,draft,
      seats:controller,recordReplay:false,playbooks:{blue:createDefaultPlaybook('blue'),red:createDefaultPlaybook('red')}});
    if (!w.lolRules) throw new Error('Expected LoL rules for audit matrix');
    const sampler = new MatchSampler(w);
    sampler.afterStep(w);
    audit.attach(w);
    const smites = new SmiteDecisions(w);
    const wrapped = shop.wrap(w,smites.wrap(audit.wrap(controller)));
    const snapshot = () => ({...sampler.snapshot(w),forensics:audit.snapshot(w)});
    let at10:ReturnType<typeof snapshot>|null = null;
    let at20:ReturnType<typeof snapshot>|null = null;
    while (w.step(wrapped)) {
      sampler.afterStep(w);
      smites.afterStep();
      shop.afterStep(w);
      audit.afterStep(w);
      if (w.tick === 12000) at10 = snapshot();
      if (w.tick === 24000) at20 = snapshot();
    }
    const {durationTicks:ticks,winner,finalStateHash} = w.output();
    const final = snapshot();
    return {spec,seed:spec.seed,ticks,winner,finalStateHash,assignments:draft.assignments,
      emergencyLimitReached:ticks===w.maxTicks,
      nexusDestroyed:w.structures.some(s=>s.kind==='nexus' && s.side!==winner && s.hp===0),
      at10,at20,final,forensics:final.forensics,objectives:sampler.objectives,platesBefore14:sampler.platesBefore14,
      smiteDecisions:smites.events,firstClear:sampler.firstClear,heraldSummons:sampler.heraldSummons,inventoryChanges:sampler.inventoryChanges,shopHistory:shop.history};
  } finally { await controller.close(); }
}
type CurrentMatch = Awaited<ReturnType<typeof runAuditMatch>>;
export type AuditMatchResult = Omit<CurrentMatch,'shopHistory'> & Partial<Pick<CurrentMatch,'shopHistory'>>;
