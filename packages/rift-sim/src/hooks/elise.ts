import { lolStatAtLevel } from '@arena/protocol';
import { canTargetCamp } from '../companions.js';
import { face } from '../entities.js';
import type { Deployable, Hero } from '../entities.js';
import { frozenValue } from '../frozen-numbers.js';
import { distance2, toward } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

const SPIDERLING_SNAP_RADIUS = 1050;
const SPIDERLING_ENGAGE_RADIUS = 900;

function clearSpiderlings(w: RiftWorld, h: Hero) {
  for (const d of w.deployables) {
    if (d.owner === h && d.variant === 'spiderling' && d.companionKind === 'pet') d.hp = 0;
  }
}

export const elise: ChampionHooks = {
  tick(w, h) {
    if (h.form?.p.formId !== 'spider') clearSpiderlings(w, h);
  },
  death(w, h) {
    for (const d of w.deployables) {
      if (d.owner === h && d.variant === 'spiderling') d.hp = 0;
    }
  },
  primitive(c) {
    const { w, h, p, aim, origin, rank, token } = c;
    if (p.id !== 'P27') return;

    // Human W (Volatile Spiderling): visual-only untargetable crawler that pops when P04 detonates at 12 ticks.
    if (token.slot === 'W') {
      const targetPos = p.range && distance2(origin, aim) > p.range ** 2 ? toward(origin, aim, p.range) : aim;
      const dist = Math.sqrt(distance2(origin, targetPos));
      const crawler = w.deploy(h, 'orb', origin, 1, 12, 'spiderling');
      crawler.castSlot = 'W';
      crawler.destination = { ...targetPos };
      crawler.speed = Math.max(20, Math.ceil(dist / 12));
      return true;
    }

    // R (Spider Form / Human Form toggle): P28 has already updated h.form before P27 runs.
    if (token.slot === 'R') {
      clearSpiderlings(w, h);
      if (h.form?.p.formId !== 'spider') return true;
      const count = Math.max(2, Math.round(frozenValue(h, 'R', 'BaseSpiderlingsStored', rank)));
      const maxHp = lolStatAtLevel(85, 115, h.level);
      const baseDmg = frozenValue(h, 'R', 'SpiderlingBaseDamage', rank);
      const apRatio = frozenValue(h, 'R', 'SpiderlingAPRatio', rank);
      const dmg = Math.max(8, Math.round(baseDmg + h.stats.abilityPower * apRatio));
      const armor = Math.round(frozenValue(h, 'R', 'SpiderlingArmor', rank));
      const mr = Math.round(frozenValue(h, 'R', 'SpiderlingMagicResist', rank));
      const duration = p.command.kind === 'spawn' ? (p.command.durationTicks ?? 1200) : 1200;

      for (let i = 0; i < count; i++) {
        const angle = (i * 2 * Math.PI) / count;
        const offset = {
          x: origin.x + Math.round(64 * Math.cos(angle)),
          y: origin.y + Math.round(64 * Math.sin(angle)),
        };
        const pos = w.nav.landing(origin, offset, true);
        const d = w.deploy(h, 'pet', pos, maxHp, duration, 'spiderling');
        d.castSlot = 'R';
        d.range = 100;
        d.period = 30;
        d.damage = dmg;
        d.damageType = 'magic';
        d.resists = { armor, magicResist: mr };
      }
      return true;
    }
  },
  companion(w, d) {
    if (d.variant !== 'spiderling' || d.companionKind !== 'pet') return;
    const owner = d.owner;
    if (!owner.hp || owner.form?.p.formId !== 'spider') {
      d.hp = 0;
      return true;
    }
    if (distance2(d.position, owner.position) > SPIDERLING_SNAP_RADIUS ** 2) {
      d.target = null;
      w.place(d, w.nav.landing(owner.position, toward(owner.position, d.position, 100), true));
      return true;
    }
    const preferred = owner.attackTarget;
    const validTarget = (u: Deployable['target']): u is NonNullable<Deployable['target']> =>
      !!u &&
      u.hp > 0 &&
      u.side !== d.side &&
      u.type !== 'structure' &&
      distance2(u.position, owner.position) <= SPIDERLING_ENGAGE_RADIUS ** 2 &&
      canTargetCamp(w, d, u) &&
      w.fog.visible(d.side, u);

    const target = validTarget(preferred)
      ? preferred
      : w.space.nearest(
          d.position,
          SPIDERLING_ENGAGE_RADIUS,
          (u) =>
            u.side !== d.side &&
            u.type !== 'structure' &&
            distance2(u.position, owner.position) <= SPIDERLING_ENGAGE_RADIUS ** 2 &&
            canTargetCamp(w, d, u) &&
            w.fog.visible(d.side, u),
        );

    if (target) {
      if (distance2(d.position, target.position) > (d.range + target.radius) ** 2) {
        w.walkUnit(d, target.position, 25);
      } else if (w.tick >= d.nextAttack) {
        face(d, target.position);
        w.damage(d, target, d.damage, d.damageType, 'attack');
        d.nextAttack = w.tick + d.period;
      }
    } else if (distance2(d.position, owner.position) > 165 ** 2) {
      w.walkUnit(d, owner.position, 25);
    }
    return true;
  },
};
