import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { LANES, RIFT_MAP_SPEC, projectPointToPolyline } from '@arena/protocol';
import type { Vec2 } from '@arena/protocol';
import { vulnerable } from '../battlefield.js';
import { heal } from '../combat.js';
import { forceMove } from '../displacement.js';
import type { Hero, Deployable, Unit, CastToken } from '../entities.js';
import { distance2, point, toward } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import { first, placement, slow } from './m4-a-effects.js';
import type { ChampionHooks } from './types.js';

const graves = new WeakMap<Hero, { pos: Vec2; until: number }[]>();
function dig(w: RiftWorld, h: Hero, pos: Vec2) {
  const existing = (graves.get(h) ?? []).filter((g) => g.until > w.tick);
  existing.push({ pos: { ...pos }, until: w.tick + Math.round(20 * frozenValue(h, 'P', 'GraveDuration')) });
  graves.set(h, existing.slice(-frozenValue(h, 'P', 'YorickPassiveGhoulMax')));
  h.stacks.graves = Math.min(frozenValue(h, 'P', 'YorickPassiveGhoulMax'), existing.length);
}
function walker(w: RiftWorld, h: Hero, pos: Vec2) {
  if (
    w.deployables.filter((d) => d.hp && d.owner === h && d.castSlot === 'Q' && d.kind === 'pet').length >=
    frozenValue(h, 'P', 'YorickPassiveGhoulMax')
  )
    return;
  const ghoul = w.deploy(h, 'pet', pos, Math.round(frozenCalculation(h, 'P', 'YorickPassiveGhoulHealth')), 3600, 'mist_walker');
  ghoul.castSlot = 'Q';
  ghoul.damage = Math.round(frozenCalculation(h, 'P', 'YorickPassiveGhoulDamage'));
  ghoul.period = 20;
  ghoul.range = 125;
}
interface MaidenRoute {
  roads: readonly Vec2[];
  next: number;
  entry?: Vec2;
}
const maidens = new WeakMap<Hero, Deployable>(),
  routes = new WeakMap<Deployable, MaidenRoute>();
export const yorick: ChampionHooks = {
  tick(_w, h) {
    const d = maidens.get(h);
    if (d && !d.hp) {
      maidens.delete(h);
      h.skills.R.stage = 0;
      delete h.skills.R.recastUntil;
    }
  },
  companion(w, d) {
    const route = routes.get(d);
    if (!route) return;
    const target = w.space.nearest(
      d.position,
      550,
      (u) =>
        u.side !== null &&
        u.side !== d.side &&
        (u.type === 'minion' || u.type === 'hero' || (u.type === 'structure' && vulnerable(u))) &&
        w.fog.visible(d.side, u),
    );
    if (target) {
      if (distance2(d.position, target.position) > (d.range + target.radius) ** 2) w.walkUnit(d, target.position, 20);
      else if (w.tick >= d.nextAttack) {
        w.damage(d, target, d.damage, d.damageType, 'attack');
        d.nextAttack = w.tick + d.period;
      }
    } else {
      const goal = route.entry ?? route.roads[route.next]!;
      w.walkUnit(d, goal, 20);
      if (distance2(d.position, goal) <= 40 ** 2) {
        if (route.entry) delete route.entry;
        else route.next = Math.max(0, Math.min(route.roads.length - 1, route.next + (d.side === 'blue' ? 1 : -1)));
      }
    }
    return true;
  },
  nearbyDeath(w, h, u) {
    if (u.type === 'hero') {
      dig(w, h, u.position);
      return;
    }
    h.stacks.shepherd = (h.stacks.shepherd ?? 0) + 1;
    const interval = frozenCalculation(h, 'P', 'YorickPassiveSpawnThreshold');
    if (h.stacks.shepherd % interval === 0) dig(w, h, u.position);
  },
  attackRelease(w, h, u) {
    if (h.empower?.token.slot === 'Q') {
      h.stacks.lastRitesTarget = u.index;
      h.stacks.lastRitesUntil = w.tick + 5;
      heal(
        w,
        h,
        h,
        (frozenCalculation(h, 'Q', 'QHeal') + (frozenValue(h, 'Q', 'MissingHealthRatio') * (h.maxHp - h.hp)) / 100) *
          (u.type === 'hero' ? 1 : 1 - frozenValue(h, 'Q', 'HealReduction') / 100),
      );
    }
  },
  kill(w, h, u) {
    if (h.stacks.lastRitesTarget === u.index && (h.stacks.lastRitesUntil ?? 0) >= w.tick) dig(w, h, u.position);
  },
  cast(w, h, s) {
    if (s === 'Q') {
      const nearby = (graves.get(h) ?? []).filter((g) => g.until > w.tick);
      if (nearby.length >= 3) {
        for (const g of nearby) walker(w, h, g.pos);
        graves.delete(h);
        h.stacks.graves = 0;
      }
    }
  },
  primitive(c) {
    const { w, h, p, token } = c;
    if ((!token.slot && p.id === 'P27') || (token.slot === 'Q' && p.id === 'P27')) return true;
    if (token.slot === 'R' && p.id === 'P27') {
      const old = w.deployables.find((d) => d.hp && d.owner === h && d.castSlot === 'R' && d.kind === 'pet');
      if (old) {
        if (!routes.has(old)) {
          const sorted = LANES.map((lane) => ({
            lane,
            road: RIFT_MAP_SPEC.lanes[lane].waypoints,
            projection: projectPointToPolyline(old.position, RIFT_MAP_SPEC.lanes[lane].waypoints),
          })).sort((a, b) => a.projection.distanceSquared - b.projection.distanceSquared);
          const lane = sorted[0]!;
          old.lane = lane.lane;
          old.target = null;
          routes.set(old, {
            roads: lane.road,
            next: lane.projection.segmentIndex + (old.side === 'blue' ? 1 : 0),
            entry: lane.projection.point,
          });
        }
        h.skills.R.stage = 0;
        delete h.skills.R.recastUntil;
        return true;
      }
      const maiden = w.deploy(h, 'pet', h.position, Math.round(frozenCalculation(h, 'R', 'YorickBigGhoulHealth')), Infinity, 'mist_maiden');
      maiden.castSlot = 'R';
      maidens.set(h, maiden);
      h.skills.R.stage = 1;
      h.skills.R.recastUntil = Number.MAX_SAFE_INTEGER;
      maiden.range = 350;
      maiden.period = 20;
      maiden.damageType = 'magic';
      maiden.damage = Math.round(frozenCalculation(h, 'R', 'YorickBigGhoulDamage'));
      for (let i = 0; i < frozenValue(h, 'R', 'RGhoulNumbers'); i++) walker(w, h, h.position);
      return true;
    }
  },
  hit(w, h, u, t) {
    if (t.slot !== 'E') return;
    u.marks.mourning_mist = {
      stacks: 1,
      maxStacks: 1,
      sourceSeat: h.seatId,
      expiresTick: w.tick + Math.round(20 * frozenValue(h, 'E', 'MarkDuration')),
    };
    slow(w, u, Math.round(20 * frozenValue(h, 'E', 'SlowDuration')), Math.round(10000 * frozenValue(h, 'E', 'SlowAmount')));
    for (const d of w.deployables)
      if (d.hp && d.owner === h && d.kind === 'pet') {
        d.target = u;
        if (d.castSlot === 'Q' && distance2(d.position, u.position) <= frozenValue(h, 'E', 'MarkRange') ** 2) {
          w.place(d, w.nav.landing(d.position, u.position, true));
          w.damage(d, u, d.damage, 'physical', 'attack');
        }
      }
  },
  attack(w, h, u) {
    const maiden = w.deployables.find((d) => d.hp && d.owner === h && d.castSlot === 'R' && distance2(d.position, u.position) <= 400 ** 2);
    if (maiden && h.hookReady <= w.tick) {
      w.damage(
        h,
        u,
        Math.min(
          u.type === 'monster' ? frozenValue(h, 'R', 'RMarkMaxDamage') : Infinity,
          (u.maxHp * frozenValue(h, 'R', 'RMarkDamagePercent')) / 100,
        ),
        'magic',
        'effect',
      );
      h.hookReady = w.tick + 40;
    }
  },
  death(w, h) {
    for (const d of w.deployables) if (d.owner === h && d.castSlot === 'R') d.hp = 0;
  },
};
interface Satchel {
  d: Deployable;
  token: CastToken;
  rank: number;
}
const satchels = new WeakMap<Hero, Satchel>();
function detonate(w: RiftWorld, h: Hero, bag: Satchel) {
  if (satchels.get(h) !== bag) return;
  satchels.delete(h);
  h.skills.W.stage = 0;
  delete h.skills.W.recastUntil;
  bag.d.hp = 0;
  const pos = bag.d.position,
    p = h.spec.kit.W.primitives.find((p) => p.id === 'P04');
  if (!p) return;
  for (const u of w.enemiesIn(h, pos, p.radius))
    if (w.skills.hit(h, u, p.damage, bag.rank, bag.token)) {
      forceMove(w, h, u, toward(pos, u.position, Math.sqrt(distance2(pos, u.position)) + frozenValue(h, 'W', 'KnockbackDistance')), 8);
    }
  if (distance2(h.position, pos) <= p.radius ** 2)
    forceMove(w, h, h, toward(pos, h.position, Math.sqrt(distance2(h.position, pos)) + frozenValue(h, 'W', 'KnockbackDistanceAlly')), 8);
  for (const u of w.turrets)
    if (
      u.side !== h.side &&
      u.hp &&
      vulnerable(u) &&
      u.hp / u.maxHp <= frozenValue(h, 'W', 'TurretDestroyPercent', bag.rank) &&
      distance2(u.position, pos) <= (p.radius + u.radius) ** 2
    )
      w.damage(h, u, u.hp, 'true', 'execute');
}
export const ziggs: ChampionHooks = {
  cast(w, h) {
    h.hookReady = Math.max(w.tick, h.hookReady - Math.round(20 * frozenCalculation(h, 'P', 'SpellCdr')));
  },
  attack(w, h, u) {
    if (h.hookReady > w.tick) return;
    w.damage(h, u, frozenCalculation(h, 'P', u.type === 'structure' ? 'StructureDamage' : 'TotalDamage'), 'magic', 'effect');
    h.hookReady = w.tick + Math.round(20 * frozenValue(h, 'P', 'cooldownTime'));
  },
  primitive(c) {
    const { w, h, token, aim, p, rank } = c;
    if (token.slot === 'W') {
      if (!first(c)) return true;
      const old = satchels.get(h);
      if (old) detonate(w, h, old);
      else {
        const duration = Math.round(20 * frozenValue(h, 'W', 'BombDuration')),
          pos = placement(h.position, aim, p.range),
          d = w.deploy(h, 'shadow', pos, 1, duration),
          bag = { d, token, rank };
        d.castSlot = 'W';
        satchels.set(h, bag);
        h.skills.W.stage = 1;
        h.skills.W.recastUntil = w.tick + duration;
        w.later(duration, () => detonate(w, h, bag));
      }
      return true;
    }
    if (token.slot === 'Q' && p.id === 'P04') {
      const first = placement(h.position, aim, 850),
        travel = Math.sqrt(distance2(h.position, first));
      const centers = [
        first,
        toward(h.position, first, travel * (1 + frozenValue(h, 'Q', 'MaxRangeFirstBounce') / frozenValue(h, 'Q', 'MaxRange'))),
        toward(
          h.position,
          first,
          travel *
            (1 +
              (frozenValue(h, 'Q', 'MaxRangeFirstBounce') + frozenValue(h, 'Q', 'MaxRangeSecondBounce')) / frozenValue(h, 'Q', 'MaxRange')),
        ),
      ];
      const bounce = (i: number) => {
        const center = centers[i]!;
        if (
          i === 2 ||
          w
            .enemiesIn(h, center, frozenValue(h, 'Q', 'BombTriggerRange'))
            .some((u) => u.type === 'hero' || u.type === 'minion' || u.type === 'monster')
        ) {
          for (const u of w.enemiesIn(h, center, p.radius)) w.skills.hit(h, u, p.damage, rank, token);
        } else w.later(5, () => bounce(i + 1));
      };
      w.later(p.detonationTicks, () => bounce(0));
      return true;
    }
    if (token.slot === 'E' && p.id === 'P19') {
      const pos = placement(h.position, aim, p.range),
        mines: Vec2[] = [pos],
        contacts = new Set<Unit>();
      for (let i = 0; i < 10; i++) {
        const a = (2 * Math.PI * i) / 10;
        const r = i % 2 ? 230 : 135;
        mines.push(point(pos.x + r * Math.cos(a), pos.y + r * Math.sin(a)));
      }
      const expires = w.tick + Math.round(20 * frozenValue(h, 'E', 'MineDuration'));
      const sense = () => {
        for (let i = mines.length - 1; i >= 0; i--) {
          const m = mines[i]!;
          const near = w
            .enemiesIn(h, m, frozenValue(h, 'E', 'TriggerRange'))
            .filter((u) => u.type === 'hero' || u.type === 'minion' || u.type === 'monster');
          if (!near.length) continue;
          mines.splice(i, 1);
          for (const u of near) {
            w.skills.hit(h, u, p.damage, rank, token, contacts.has(u) ? frozenValue(h, 'E', 'SubsequentMineDamageMod') : 1);
            contacts.add(u);
            slow(w, u, Math.round(20 * frozenValue(h, 'E', 'SlowDuration')), Math.round(-10000 * frozenValue(h, 'E', 'Slow')));
          }
        }
        if (mines.length && w.tick + 3 < expires) w.later(3, sense);
      };
      w.later(5, sense);
      return true;
    }
    if (token.slot === 'R' && p.id === 'P04') {
      const pos = placement(h.position, aim, p.range);
      w.later(p.detonationTicks, () => {
        for (const u of w.enemiesIn(h, pos, p.radius))
          w.skills.hit(
            h,
            u,
            p.damage,
            rank,
            token,
            distance2(u.position, pos) <= frozenValue(h, 'R', 'EmpoweredRadius') ** 2 ? 1 : frozenValue(h, 'R', 'OuterRingModifier'),
          );
      });
      return true;
    }
  },
};
