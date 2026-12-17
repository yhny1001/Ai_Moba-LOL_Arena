import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import type { CastToken, Deployable, Hero, Unit } from '../entities.js';
import { opposite } from '../entities.js';
import { shield } from '../combat.js';
import { forceMove } from '../displacement.js';
import { distance2, point, toward } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import { damage, first, hit, line, placement, slow } from './m4-a-effects.js';
import type { ChampionHooks } from './types.js';

const soldierMoves = new WeakMap<Deployable, { token: CastToken; seen: Set<number> }>();
function soldiers(w: RiftWorld, h: Hero) {
  return w.deployables.filter((d) => d.hp && d.owner === h && d.variant === 'sand_soldier');
}
function attackers(w: RiftWorld, h: Hero, u: Unit) {
  return soldiers(w, h).filter(
    (d) =>
      distance2(d.position, h.position) <= frozenValue(h, 'P', 'SoldierDeactivationRange') ** 2 &&
      distance2(d.position, u.position) <= (frozenValue(h, 'P', 'SoldierStabRange') + u.radius) ** 2,
  );
}
export const azir: ChampionHooks = {
  attackReach(w, h, u) {
    if (attackers(w, h, u).length) return 1100;
  },
  replaceAttack(w, h, u) {
    if (u.type === 'structure' || u.type === 'ward') return false;
    const active = attackers(w, h, u);
    if (!active.length) return false;
    const counts = new Set<number>();
    for (const d of active)
      for (const v of line(w, h, d.position, toward(d.position, u.position, 400), 45)) {
        const amount =
          frozenCalculation(h, 'W', 'TotalDamage') *
          (counts.has(v.index) ? frozenValue(h, 'W', 'SubsequentDamageMod') / 100 : 1) *
          (v === u ? 1 : frozenCalculation(h, 'W', 'SecondaryTargetDamageMod'));
        w.damage(h, v, Math.round(amount), 'magic', 'attack');
        counts.add(v.index);
      }
    return true;
  },
  tick(w, h) {
    if (!h.hp || w.tick < h.hookReady || w.tick % 10) return;
    const ruin = w.structures.find(
      (s) =>
        !s.hp && (s.tier === 'outer' || s.tier === 'inner') && distance2(h.position, s.position) <= frozenValue(h, 'P', 'castRange') ** 2,
    );
    if (!ruin) return;
    // 16.23 game/data/characters/azirsundisc/azirsundisc.bin.json, CharacterRecords/Root.
    const tower = w.deploy(h, 'turret', ruin.position, 1750, Math.round(20 * frozenValue(h, 'P', 'TowerDisintegrationTime')), 'sun_disc');
    tower.range = 750;
    tower.damage = Math.round(frozenCalculation(h, 'P', 'TowerDamage'));
    const resists = Math.round(frozenCalculation(h, 'P', 'BonusResists'));
    tower.resists = { armor: resists, magicResist: resists };
    tower.period = Math.round(20 / 0.833);
    h.hookReady = w.tick + Math.round(20 * frozenValue(h, 'P', 'cooldownTime'));
  },
  companion(w, d) {
    if (d.variant === 'sand_soldier') {
      if (d.destination) {
        const from = { ...d.position },
          next = placement(from, d.destination, d.speed ?? 80);
        w.place(d, next);
        const motion = soldierMoves.get(d);
        if (motion)
          for (const u of line(w, d.owner, from, next, 55)) {
            if (motion.seen.has(u.index)) continue;
            motion.seen.add(u.index);
            if (hit(w, d.owner, u, motion.token, 'TotalDamage')) slow(w, u, 20, -10000 * frozenValue(d.owner, 'Q', 'SlowAmount'));
          }
        if (!distance2(next, d.destination)) {
          d.destination = undefined;
          soldierMoves.delete(d);
        }
      }
      return true;
    }
    if (d.variant === 'sun_disc')
      d.hp = Math.min(d.hp, Math.ceil((d.maxHp * (d.expires - w.tick)) / (20 * frozenValue(d.owner, 'P', 'TowerDisintegrationTime'))));
  },
  canCast(w, h, slot) {
    return (slot !== 'E' && slot !== 'Q') || soldiers(w, h).length > 0;
  },
  primitive(c) {
    if (!first(c)) return true;
    const { w, h, aim, rank, token } = c;
    const pos = placement(h.position, aim, h.spec.kit[token.slot!].castRangeByRank![rank - 1]!);
    switch (token.slot) {
      case 'W': {
        const active = soldiers(w, h);
        if (active.length >= 3) active[0]!.hp = 0;
        w.deploy(h, 'orb', pos, 1, Math.round(20 * frozenValue(h, 'W', 'SoldierDuration')), 'sand_soldier');
        break;
      }
      case 'Q': {
        const seen = new Set<number>();
        for (const d of soldiers(w, h)) {
          soldierMoves.set(d, { token, seen });
          d.destination = pos;
          d.speed = Math.round(frozenValue(h, 'Q', 'SoldierDashSpeed') / 20);
        }
        break;
      }
      case 'E': {
        const d = soldiers(w, h).sort((a, b) => distance2(a.position, aim) - distance2(b.position, aim))[0];
        if (!d) break;
        shield(w, h, h, frozenCalculation(h, 'E', 'TotalShield'), Math.round(20 * frozenValue(h, 'E', 'ShieldDuration')), 'E');
        h.dash = {
          end: d.position,
          track: d,
          remaining: Math.max(1, Math.ceil(Math.sqrt(distance2(h.position, d.position)) / (frozenValue(h, 'E', 'DashSpeed') / 20))),
          through: true,
          rank,
          token,
          damage: damage(h, 'E', 'TotalDamage'),
          hit: new Set(),
          collideHeroes: true,
        };
        break;
      }
      case 'R': {
        const mid = toward(h.position, aim, 320),
          dx = mid.x - h.position.x,
          dy = mid.y - h.position.y;
        const a = point(mid.x - dy, mid.y + dx),
          b = point(mid.x + dy, mid.y - dx);
        const cells = w.nav.addTeamWall(opposite(h.side), a, b, 100);
        w.later(Math.round(20 * frozenValue(h, 'R', 'WallDuration')), () => w.nav.removeTeamWall(opposite(h.side), cells));
        for (const u of line(w, h, a, b, 220)) {
          if (hit(w, h, u, token, 'TotalDamage')) {
            forceMove(w, h, u, point(u.position.x + dx, u.position.y + dy), 8);
            if (u.forcedMove) u.forcedMove.ignoreTeamWall = true;
          }
        }
      }
    }
    return true;
  },
};
