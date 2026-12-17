import type { Vec2 } from '@arena/protocol';
import { canTargetCamp } from '../companions.js';
import { face } from '../entities.js';
import type { Deployable } from '../entities.js';
import { distance2, toward } from '../navigation.js';
import type { ChampionHooks } from './types.js';

const WOLF_TERRITORY_RADIUS = 560;
const WOLF_OWNER_LEASH_RADIUS = 800;
const wolfCenters = new WeakMap<Deployable, Vec2>();

export const kindred: ChampionHooks = {
  death(w, h) {
    for (const d of w.deployables) {
      if (d.owner === h && d.variant === 'wolf_spirit') d.hp = 0;
    }
    w.skills.endFields(h, 'W');
  },
  primitive(c) {
    const { w, h, p, aim, origin, token } = c;
    if (p.id !== 'P27' || token.slot !== 'W') return;
    for (const old of w.deployables) {
      if (old.hp > 0 && old.owner === h && old.variant === 'wolf_spirit') old.hp = 0;
    }
    const center = p.range && distance2(origin, aim) > p.range ** 2 ? toward(origin, aim, p.range) : { ...aim };
    const duration = p.command.kind === 'spawn' ? (p.command.durationTicks ?? 170) : 170;
    const wolf = w.deploy(h, 'orb', center, 1, duration, 'wolf_spirit', WOLF_TERRITORY_RADIUS);
    wolf.castSlot = 'W';
    wolfCenters.set(wolf, center);
    return true;
  },
  companion(w, d) {
    if (d.variant !== 'wolf_spirit') return;
    const owner = d.owner;
    const center = wolfCenters.get(d) ?? d.position;
    if (!owner.hp || distance2(owner.position, center) > WOLF_OWNER_LEASH_RADIUS ** 2) {
      d.hp = 0;
      w.skills.endFields(owner, 'W');
      return true;
    }
    const preferred = owner.attackTarget;
    const inTerritory = (u: Deployable['target']): u is NonNullable<Deployable['target']> =>
      !!u &&
      u.hp > 0 &&
      u.side !== d.side &&
      u.type !== 'structure' &&
      distance2(u.position, center) <= WOLF_TERRITORY_RADIUS ** 2 &&
      canTargetCamp(w, d, u) &&
      w.fog.visible(d.side, u);

    const target = inTerritory(preferred)
      ? preferred
      : w.space.nearest(
          center,
          WOLF_TERRITORY_RADIUS,
          (u) =>
            u.side !== d.side &&
            u.type !== 'structure' &&
            canTargetCamp(w, d, u) &&
            w.fog.visible(d.side, u),
        );

    if (target) {
      face(d, target.position);
      const hover = distance2(target.position, center) > 70 ** 2 ? toward(target.position, center, 70) : target.position;
      if (distance2(d.position, hover) > 24 ** 2) w.walkUnit(d, hover, 26);
    } else if (distance2(d.position, center) > 90 ** 2) {
      w.walkUnit(d, center, 20);
    }
    return true;
  },
};
