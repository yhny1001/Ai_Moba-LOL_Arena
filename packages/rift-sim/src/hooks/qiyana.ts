import { numberAt, powerAt, ticksAt } from './m4-b-roster-common.js';
import { pointInPolygon, RIFT_MAP_SPEC } from '@arena/protocol';
import type { Vec2 } from '@arena/protocol';
import { forceMove } from '../displacement.js';
import { toward } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import { refresh } from '../entities.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { dash, line } from './m4-b-combat.js';
import type { ChampionHooks } from './types.js';

function element(w: RiftWorld, p: Vec2) {
  if (w.nav.isBrush(p)) return 2;
  if (pointInPolygon(p, RIFT_MAP_SPEC.river.polygon)) return 1;
  return w.nav.hitsSolidWall(p.x, p.y) ? 3 : 0;
}
export const qiyana: ChampionHooks = {
  bonusAttackSpeedBps(h) {
    return h.stacks.element ? Math.round(10000 * numberAt(h,'W','AttackSpeed')) : 0;
  },
  attackImpact(w,h,target) {
    if (h.stacks.element && target.hp && target.type !== 'ward')
      w.damage(h,target,frozenCalculation(h,'W','OnHitDamage',target),'magic','effect');
  },
  cast(w, h, slot, _u, t, aim) {
    if (slot === 'W') {
      const sampled = element(w, aim);
      if (!sampled) return;
      h.stacks.element = sampled;
      refresh(h,w.tick);
      h.skills.Q.cooldownTicks = 0;
      dash(w, h, aim, numberAt(h, 'W', 'TravelDistance'), 4, t);
    }
    if (slot === 'Q') {
      const e = h.stacks.element ?? 0;
      h.stacks.element = 0;
      refresh(h,w.tick);
      for (const u of line(w, h, h.position, toward(h.position, aim, e ? 850 : 500), 65)) {
        const raw =
          powerAt(h, 'Q', 'VanillaDamage', u) +
          (e === 3 && u.hp < numberAt(h, 'Q', 'CritThreshold') * u.maxHp ? powerAt(h, 'Q', 'TremorDamage', u) : 0);
        w.damage(h, u, raw, 'physical');
        if (e === 1 && u.type === 'hero') {
          u.rooted = Math.max(u.rooted, w.tick + ticksAt(h, 'Q', 'RootDuration'));
          w.recorder?.combat?.control(h, u, 'rooted');
          u.slow = w.tick + ticksAt(h, 'Q', 'RootDuration') + ticksAt(h, 'Q', 'SlowDuration');
          u.slowBps = Math.round(-10000 * numberAt(h, 'Q', 'SlowPotency'));
        }
      }
      if (e === 2) h.stealth = w.tick + ticksAt(h, 'Q', 'StealthDuration');
    }
    if (slot === 'R') {
      const origin = { ...h.position },
        end = toward(origin, aim, 950);
      for (const u of line(w, h, origin, end, 155)) {
        const to = toward(origin, u.position, Math.sqrt((u.position.x - origin.x) ** 2 + (u.position.y - origin.y) ** 2) + 375);
        const impact = w.nav.wallSlamContact(u.position, to, u.radius) || !!element(w, u.position) || !!element(w, to);
        forceMove(w, h, u, w.nav.landing(u.position, to), 6);
        if (impact)
          w.later(6, () => {
            if (!u.hp) return;
            w.damage(h, u, powerAt(h, 'R', 'Damage', u) + powerAt(h, 'R', 'MissingHealthDamageRock', u), 'physical');
            u.stunned = Math.max(u.stunned, w.tick + ticksAt(h, 'R', 'StunDuration'));
            w.recorder?.combat?.control(h, u, 'stunned');
          });
      }
    }
  },
  primitive({ token }) {
    return token.slot !== 'E';
  },
};
