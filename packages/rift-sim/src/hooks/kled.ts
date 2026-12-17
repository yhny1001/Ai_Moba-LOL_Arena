import { numberAt, ticksAt } from './m4-b-roster-common.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { refresh, setStasis } from '../entities.js';
import { toward } from '../navigation.js';
import { line, dash } from './m4-b-combat.js';
import type { ChampionHooks } from './types.js';
import type { Hero } from '../entities.js';
import type { RiftWorld } from '../world.js';

function courage(w: RiftWorld, h: Hero, n: number) {
  if (!h.stacks.dismounted) return;
  h.counter = Math.min(100, h.counter + n);
  h.mana = h.counter;
  if (h.counter < 100) return;
  h.counter = 0;
  h.mana = 0;
  h.stacks.dismounted = 0;
  refresh(h, w.tick);
  h.hp = Math.round(h.maxHp * frozenCalculation(h, 'P', 'SkaarlRemountHealth'));
  w.emit({ kind: 'transform', tick: w.tick, position: h.position, seatId: h.seatId, formId: 'skaarl', active: true });
}
export const kled: ChampionHooks = {
  init(w, h) {
    h.preventDeath = (world, self) => {
      if (self.stacks.dismounted) return false;
      self.stacks.dismounted = 1;
      self.counter = 0;
      self.mana = 0;
      refresh(self, world.tick);
      self.hp = self.maxHp;
      setStasis(world, self, world.tick + ticksAt(self, 'P', 'DismountInvulnWindow'));
      for (const u of world.units.values()) if (u.target === self) u.target = null;
      world.emit({
        kind: 'transform',
        tick: world.tick,
        position: self.position,
        seatId: self.seatId,
        formId: 'skaarl',
        active: false,
      });
      return true;
    };
    refresh(h, w.tick);
  },
  stats(h) {
    if (h.stacks.dismounted) {
      h.stats.health -= h.items.health ?? 0;
      h.stats.attackRange += 125;
      h.stats.moveSpeed -= numberAt(h, 'P', 'DismountedMSPenalty');
    } else {
      h.stats.health = Math.round(frozenCalculation(h, 'P', 'SkaarlHealth')) + (h.items.health ?? 0);
    }
  },
  attackImpact(w, h, u) {
    if (u.type === 'hero') courage(w, h, numberAt(h, 'P', 'CourageVsChamps'));
    else if (u.type === 'structure' || u.type === 'monster') courage(w, h, numberAt(h, 'P', 'CourageVsOther'));
  },
  kill(w, h, u) {
    courage(w, h, u.type === 'hero' ? 20 : numberAt(h, 'P', 'CourageLastHit'));
  },
  canCast(_w, h, slot) {
    return !h.stacks.dismounted || (slot !== 'E' && slot !== 'R');
  },
  cast(w, h, slot, _u, t, aim) {
    if (!h.stacks.dismounted || slot !== 'Q') return;
    for (const u of line(w, h, h.position, toward(h.position, aim, 700), 95)) {
      w.damage(h, u, frozenCalculation(h, 'Q', 'DismountedQDamage', u), 'physical');
      if (u.type === 'hero') courage(w, h, 5 * numberAt(h, 'Q', 'CouragePerPellet'));
    }
    dash(w, h, toward(h.position, aim, -250), 250, 4, t);
  },
  primitive({ h, token }) {
    return !!h.stacks.dismounted && token.slot === 'Q';
  },
  death(_w, h) {
    h.stacks.dismounted = 0;
    h.counter = 0;
    refresh(h, _w.tick);
  },
};
