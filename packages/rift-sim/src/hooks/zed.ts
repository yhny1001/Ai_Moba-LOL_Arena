import { advanced, setMark } from '../advanced.js';
import { companions, commandCompanion } from '../companions.js';
import { slow } from '../combat.js';
import { distance2, toward } from '../navigation.js';
import type { ChampionHooks } from './types.js';
export const zed: ChampionHooks = {
  canCast(_w, h, slot, u) { return slot !== 'R' || Boolean(h.recasts.R) || (u?.type === 'hero' && u.side !== h.side); },
  origins(w, h, slot) { if (slot === 'Q' || slot === 'E') return [h.position, ...companions(w, h, 'shadow').map(d => d.position)]; },
  primitive(c) {
    const { w, h, p, rank, token, target, aim, origin } = c;
    if (p.id === 'P27') {
      const place = token.slot === 'R' ? h.position : distance2(h.position, aim) > p.range ** 2 ? toward(h.position, aim, p.range) : aim;
      commandCompanion(c, p, place);
      if (token.slot === 'R' && target) w.place(h, w.nav.landing(h.position, target.position, true));
      return true;
    }
    if (p.id === 'P30') {
      advanced({ ...c, p: { ...p, recordedDamageBps: 1000 + 1500 * rank } }, aim); return true;
    }
    if (p.id === 'P06') {
      const seen = token.contacts ??= new Set();
      for (const u of w.enemiesIn(h, origin, p.range)) {
        if (seen.has(u.index)) { slow(w, u, 3000 + 750 * (rank - 1), 30); continue; }
        seen.add(u.index);
        const d = { ...p.damage, base: Math.round(70 + 22.5 * (rank - 1)), perRank: 0 };
        if (w.skills.hit(h, u, d, rank, token) && origin !== h.position) slow(w, u, 2000 + 500 * (rank - 1), 30);
      }
      return true;
    }
  },
  attack(w, h, u) {
    if (!u.hp || u.hp * 2 >= u.maxHp || u.marks.contempt || (h.lolRules && u.type === 'structure')) return;
    const raw = u.maxHp * (h.level >= 13 ? 0.1 : h.level >= 7 ? 0.08 : 0.06);
    setMark(w, h, u, 'contempt', 1, 1, 200);
    w.damage(h, u, h.lolRules && u.type === 'monster' ? Math.min(175, raw * 0.75) : raw, 'magic', 'effect');
  },
};
