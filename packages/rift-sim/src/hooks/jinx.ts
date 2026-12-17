import { chompers, deployChompers } from './hunter-traps.js';
import { setMark } from '../advanced.js';
import { canReceiveOnHit, slow } from '../combat.js';
import { refresh } from '../entities.js';
import type { Hero, ReleasedAttack } from '../entities.js';
import type { ChampionHooks } from './types.js';

function firedRocket(h: Hero, released?: ReleasedAttack) {
  return released?.fishbones ?? (h.form?.p.formId === 'fishbones');
}
function excited(h: Hero, tick: number) {
  h.stacks.get_excited = Math.min(5, (h.hookReady > tick ? (h.stacks.get_excited ?? 0) : 0) + 1);
  h.hookReady = tick + 120;
  h.fast = h.hookReady;
  h.fastBps = 17500;
}
export const jinx: ChampionHooks = {
  primitive: deployChompers, companion: chompers,
  death(_w, h) {
    delete h.stacks.get_excited;
    h.hookReady = h.fast = h.fastBps = 0;
    h.counter = h.kills + h.assists;
  },
  stats(h, tick) {
    if (h.lolRules && !h.hp) h.counter = h.kills + h.assists;
    while (h.counter < h.kills + h.assists) {
      h.counter++;
      excited(h, tick);
    }
    const rockets = h.form?.p.formId === 'fishbones',
      rank = h.skills.Q.rank;
    if (rockets) h.stats.attackRange = h.spec.baseStats.attackRange + 100 + 25 * (rank - 1);
    const rev = h.marks.revved_up?.stacks ?? 0;
    const rate = rockets ? 9000 : 10000 + Math.round((rev * (3000 + (rank - 1) * 2500)) / 3);
    const haste = h.hookReady > tick ? 10000 + (h.stacks.get_excited ?? 0) * 2500 : 10000;
    h.stats.attacksPerThousandTicks = Math.max(1, Math.round((h.stats.attacksPerThousandTicks * rate * haste) / 100000000));
  },
  attackImpact(w, h, u, released) {
    if (firedRocket(h, released)) {
      if (canReceiveOnHit(u, w.tick) && !(h.lolRules && u.type === 'structure')) w.damage(h, u, h.stats.attackDamage * 0.1, 'physical', 'effect');
      for (const near of w.enemiesIn(h, u.position, 250))
        if (near !== u) w.damage(h, near, h.stats.attackDamage * 1.1, 'physical', 'effect');
    } else if (h.skills.Q.rank) {
      setMark(w, h, h, 'revved_up', Math.min(3, (h.marks.revved_up?.stacks ?? 0) + 1), 3, 50, undefined, (current) => {
        if (current) refresh(h, w.tick);
      });
      refresh(h, w.tick);
    }
  },
  kill(w, h, u) {
    if (h.lolRules && !h.hp) return;
    if (u.type === 'structure' || (u.type === 'monster' && (u.kind === 'baron' || u.kind === 'herald' || u.kind.endsWith('dragon')))) {
      excited(h, w.tick);
      refresh(h, w.tick);
    }
  },
  tick(w, h) {
    if (h.hookReady && w.tick >= h.hookReady) {
      delete h.stacks.get_excited;
      h.hookReady = 0;
      refresh(h, w.tick);
    } else if (h.hookReady && w.tick % 10 === 0) h.fastBps = Math.round(h.fastBps * 0.875);
  },
  hit(w, h, u, token) {
    if (token.slot === 'W') slow(w, u, 4000 + 1000 * (h.skills.W.rank - 1), 40);
  },
};
