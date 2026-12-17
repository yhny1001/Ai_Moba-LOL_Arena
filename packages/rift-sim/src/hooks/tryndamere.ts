import { heal } from '../combat.js';
import type { ChampionHooks } from './types.js';

export const tryndamere: ChampionHooks = {
  primitive({ w, h, p, rank }) {
    if (p.id === 'P28') h.mana = Math.min(h.maxMana, h.mana + 50 + 25 * (rank - 1));
    if (p.id !== 'P17') return;
    const perFury = 0.5 + 0.45 * (rank - 1) + h.stats.abilityPower * 0.012;
    heal(w, h, h, p.base + (rank - 1) * p.perRank + h.stats.abilityPower * 0.3 + h.mana * perFury);
    h.mana = 0;
    return true;
  },
  takeDamage(w, h) {
    if (!h.lolRules && h.form?.p.formId === 'undying_rage' && h.form.until > w.tick) h.hp = Math.max(h.hp, 30 + (h.skills.R.rank - 1) * 20);
  },
};
