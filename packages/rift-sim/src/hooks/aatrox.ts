import { advanced, stagedStrike, nextStage } from '../advanced.js';
import { canReceiveOnHit, heal, slow } from '../combat.js';
import { forceMove } from '../displacement.js';
import { skillPower } from '../entities.js';
import { distance2 } from '../navigation.js';
import type { ChampionHooks } from './types.js';
export const aatrox: ChampionHooks = {
  attackImpact(w, h, u) {
    if (w.tick < h.hookReady || (h.lolRules && u.type === 'structure')) return;
    if (canReceiveOnHit(u, w.tick)) {
      let raw = u.maxHp * (0.04 + h.level * 0.002);
      if (h.lolRules && u.type === 'monster') raw = Math.min(raw, Math.round(100 + 220 * (h.level - 1) / 17));
      const dealt = w.damage(h, u, raw, 'magic', 'effect');
      heal(w, h, h, dealt * (u.type === 'minion' ? 0.25 : 1));
    }
    h.hookReady = w.tick + 400 - 8 * h.level;
  },
  primitive(c) {
    const { w, h, p, rank, token } = c;
    if (p.id === 'P12') return true; // The chain starts at the actual missile impact.
    if (p.id === 'P24' && token.slot) {
      const index = token.stage ?? 0;
      stagedStrike(c, p, 1 + index * 0.25);
      nextStage(w, h, token.slot, p, index, true);
      return true;
    }
    if (p.id === 'P28') {
      advanced({ ...c, p: { ...p, attackDamageBonusBps: 1000 + 1000 * rank, moveSpeedBonusBps: 4000 + 2000 * rank } }, h.position);
      return true;
    }
  },
  hit(w, h, u, token) {
    if (token.slot !== 'W' || !u.hp) return;
    const origin = { ...u.position }, p = h.spec.kit.W.primitives.find(p => p.id === 'P12')!;
    slow(w, u, 2250 + 250 * h.skills.W.rank, p.tetherTicks);
    w.later(p.tetherTicks, () => {
      if (h.hp && u.hp && distance2(origin, u.position) <= p.breakRadius ** 2) {
        forceMove(w, h, u, origin, 4);
        const shot = h.spec.kit.W.primitives[0]!;
        if (shot.id === 'P01') w.damage(h, u, skillPower(h, shot.damage, h.skills.W.rank, u), shot.damage.type, 'effect');
      }
    });
  },
};
