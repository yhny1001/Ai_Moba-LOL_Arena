import { setMark, stackMark } from '../advanced.js';
import type { ChampionHooks } from './types.js';

export const velKoz: ChampionHooks = {
  hit(w, h, u) {
    const effect = h.spec.kit.passive.effect;
    if (effect.kind !== 'primitive' || effect.primitive.id !== 'P22' || effect.primitive.effect.kind !== 'damage') return;
    const p = effect.primitive,
      d = effect.primitive.effect.damage,
      bonus = 10 * (h.level - 1);
    stackMark(
      w,
      h,
      u,
      {
        ...p,
        effect: {
          kind: 'damage',
          damage: {
            ...d,
            base: d.base + bonus,
            ...(d.baseByRank && { baseByRank: d.baseByRank.map((v) => v + bonus) }),
          },
        },
      },
      1,
      null
    );
  },
  attack(w, h, u) {
    // An ordinary attack refreshes an existing stack without adding another.
    const mark = u.marks.organic_deconstruction;
    if (mark?.sourceSeat === h.seatId) setMark(w, h, u, 'organic_deconstruction', mark.stacks, mark.maxStacks, 140);
  },
};
