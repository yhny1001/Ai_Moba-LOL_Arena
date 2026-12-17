import { setMark } from '../advanced.js';
import { refresh, totalCritChanceBps } from '../entities.js';
import type { Hero, Unit } from '../entities.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

function collect(w: RiftWorld, h: Hero, amount: number) {
  h.stacks.mist = (h.stacks.mist ?? 0) + amount;
  refresh(h, w.tick);
}

function siphon(w: RiftWorld, h: Hero, u: Unit) {
  if (!h.lolRules || u.type !== 'hero' || !u.hp || (u.marks.mist_cooldown?.expiresTick ?? 0) > w.tick) return;
  if (u.marks.mist_siphon?.sourceSeat !== h.seatId) {
    setMark(w, h, u, 'mist_siphon', 1, 1, 80);
    return;
  }
  delete u.marks.mist_siphon;
  setMark(w, h, u, 'mist_cooldown', 1, 1, h.level >= 11 ? 80 : h.level >= 6 ? 100 : 120);
  collect(w, h, 1);
}

export const senna: ChampionHooks = {
  lifeStealBps(h) { return h.lolRules ? Math.round(Math.max(0, totalCritChanceBps(h) - 10000) * 35 / 100) : 0; },
  stats(h) {
    const mist = h.stacks.mist ?? 0;
    h.stats.attackDamage += Math.floor(mist * 3 / 4);
    h.stats.attackRange += 20 * Math.floor(mist / 20);
  },
  attack: siphon,
  hit: siphon,
  nearbyDeath(w, h, u, killer) {
    if (u.type === 'monster') collect(w, h, u.kind === 'baron' || u.kind === 'herald' || u.kind.endsWith('dragon') ? 2 : 1);
    else if (u.type === 'hero' || (u.type === 'minion' && (killer !== h && u.kind === 'siege' ||
      w.rng.int('mist', 100) < (killer === h ? 5 : 32)))) collect(w, h, 1);
  },
};
