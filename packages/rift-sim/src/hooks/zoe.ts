import { frozenCalculation, frozenDamage, frozenValue } from '../frozen-numbers.js';
import { resolveItemSpec } from '@arena/protocol';
import type { ItemId, SummonerSpell, Vec2 } from '@arena/protocol';
import { nextImpact } from '../entities.js';
import type { CastToken, Deployable, Hero, Unit } from '../entities.js';
import { activate } from '../combat.js';
import { activeIndex } from '../shop.js';
import { distance2, toward } from '../navigation.js';
import { hardControl } from '../s16-mechanics.js';
import type { Missile } from '../skills.js';
import type { RiftWorld } from '../world.js';
import { first, packet, placement } from './m4-a-effects.js';
import type { ChampionHooks, Part } from './types.js';

type Shard = { spell: SummonerSpell } | { item: ItemId };
const ground = new WeakMap<Deployable, Shard>(),
  held = new WeakMap<Hero, Shard>();
const stars = new WeakMap<Hero, { missile: Missile; start: Vec2; expires: number }>();
function drop(w: RiftWorld, h: Hero, pos: Vec2, shard: Shard, minion = false) {
  const d = w.deploy(
    h,
    'orb',
    pos,
    1,
    Math.round(20 * frozenValue(h, 'P', minion ? 'WPickupDurationMinion' : 'WPickupDurationChampion')),
    'spell_shard',
  );
  ground.set(d, shard);
}
function forgetShard(h: Hero) {
  const current = held.get(h);
  if (current) delete h.stacks['spellShard_' + ('spell' in current ? current.spell : current.item)];
  held.delete(h);
  h.stacks.spellShard = 0;
}
function throwShards(w: RiftWorld, h: Hero, token: CastToken, target: Unit | null) {
  h.fast = w.tick + Math.round(20 * frozenValue(h, 'W', 'MSDuration'));
  h.fastBps = Math.round(10000 * frozenValue(h, 'W', 'MovementSpeed'));
  const bolt: Part<'P01'> = {
    ...h.spec.kit.W.primitives[0]!,
    id: 'P01',
    kind: 'LINEAR_BLOCKABLE_SHOT',
    width: 40,
    range: 650,
    projectileSpeed: 80,
    blockedByMinions: true,
    canPierceTerrain: true,
    damage: frozenDamage(h, 'W', 'MissileDamageTooltip', 1, 'magic'),
  };
  for (let i = 0; i < 3; i++)
    w.later(i * 4, () => {
      const victim =
        target?.hp && target.side !== h.side && distance2(h.position, target.position) <= 650 ** 2
          ? target
          : w.enemiesIn(h, h.position, 650)[0];
      if (victim && h.hp) w.skills.launch(h, bolt, victim.position, h.skills.W.rank, nextImpact(token)).homing = victim;
    });
}
export const zoe: ChampionHooks = {
  tick(w, h) {
    const cast = h.lastCast;
    if (
      h.skills.W.rank &&
      cast &&
      (cast.slot === 'SUMMONER_1' || cast.slot === 'SUMMONER_2') &&
      cast.tick >= w.tick - 1 &&
      h.stacks.shardSummonerTick !== cast.tick
    ) {
      h.stacks.shardSummonerTick = cast.tick;
      // S16 summoner bolts apply W spell effects without a manual W attempt to credit.
      throwShards(w, h, { slot: 'W', hit: h.lolRules, opening: null }, h.target);
    }
  },
  death(_w, h) {
    stars.delete(h);
    forgetShard(h);
  },
  canCast(_w, h, slot) {
    return slot !== 'W' || held.has(h);
  },
  otherActive(w, h, caster, slot) {
    if (caster.side === h.side) return;
    if (slot === 'SUMMONER_1' || slot === 'SUMMONER_2')
      drop(w, h, caster.position, { spell: caster.summoners[slot === 'SUMMONER_1' ? 0 : 1].spell });
    else if (slot === 'ITEM_ACTIVE') {
      if (caster.lastActivatedItem) drop(w, h, caster.position, { item: caster.lastActivatedItem });
    }
  },
  minionSpawn(_w, h, minion) {
    if (minion.side !== h.side && minion.index % 5 === 0) minion.spellShardCarrier = true;
  },
  nearbyDeath(w, h, u) {
    if (u.type === 'minion' && u.side !== h.side && u.spellShardCarrier) {
      const options = ['heal', 'barrier', 'ghost', 'exhaust', 'ignite'] as const;
      drop(w, h, u.position, { spell: options[Math.floor(u.index / 5) % options.length]! }, true);
    }
  },
  companion(w, d) {
    if (d.variant !== 'spell_shard') return;
    const shard = ground.get(d),
      h = d.owner;
    if (shard && h.hp && distance2(d.position, h.position) <= 125 ** 2) {
      forgetShard(h);
      held.set(h, shard);
      h.stacks['spellShard_' + ('spell' in shard ? shard.spell : shard.item)] = 1;
      h.stacks.spellShard = 1;
      d.hp = 0;
    }
    return true;
  },
  primitive(c) {
    if (!c.token.slot) {
      if (c.p.id !== 'P29') return;
      const { w, h, p, token, rank } = c;
      h.empower = {
        p: { ...p, onHitDamage: packet(frozenCalculation(h, 'P', 'PassiveDamage')) },
        left: p.attacks,
        until: w.tick + p.durationTicks,
        rank,
        token,
      };
      return true;
    }
    if (!first(c)) return true;
    const { w, h, p, token, target, aim, rank } = c;
    switch (token.slot) {
      case 'Q': {
        if (p.id !== 'P01' && p.id !== 'P02') break;
        const star = stars.get(h);
        const state = h.skills.Q;
        if (token.stage && star && star.expires > w.tick) {
          stars.delete(h);
          state.stage = 0;
          delete state.recastUntil;
          const m = star.missile;
          if (m.seen.size) break;
          const start = placement(star.start, m.position, m.range);
          m.range = m.distance;
          const next = w.skills.launch(h, p, aim, rank, token, 800, undefined, start);
          const traveled = Math.sqrt(distance2(star.start, start));
          const expiry = w.tick + Math.ceil(next.range / next.speed);
          const scale = () => {
            next.power = Math.min(
              frozenCalculation(h, 'Q', 'MaxDamageTooltip') / frozenCalculation(h, 'Q', 'TotalDamageTooltip'),
              1 + (traveled + next.distance + next.speed) / p.range,
            );
            if (!next.seen.size && w.tick < expiry) w.later(1, scale);
          };
          scale();
        } else {
          const m = w.skills.launch(h, p, aim, rank, token, 800);
          const expires = w.tick + 20;
          stars.set(h, { missile: m, start: { ...h.position }, expires });
          state.stage = 1;
          state.recastUntil = expires;
          w.later(20, () => {
            if (stars.get(h)?.missile === m) {
              stars.delete(h);
              state.stage = 0;
              delete state.recastUntil;
            }
          });
        }
        break;
      }
      case 'E': {
        delete token.tether;
        if (p.id !== 'P01') break;
        let range = p.range,
          wall = false;
        for (let n = 25; n <= range && n <= 3500; n += 25) {
          const blocked = !w.nav.isWalkable(toward(h.position, aim, n));
          if (blocked) {
            wall = true;
            range += 25;
          } else if (wall) break;
        }
        token.onImpact = (u) => {
          w.later(Math.round(20 * frozenValue(h, 'E', 'DrowsyDuration')), () => {
            if (!u.hp) return;
            hardControl(w, h, u, 'stun', Math.round(20 * frozenValue(h, 'E', 'SleepDuration')));
            const until = u.stunned;
            if (until <= w.tick) return;
            const prior = u.afterHit;
            const wake: NonNullable<typeof u.afterHit> = (world, source, dealt, kind) => {
              prior?.(world, source, dealt, kind);
              if (!source || source.side === u.side || dealt <= 0) return;
              if (u.afterHit === wake) u.afterHit = prior;
              if (u.stunned === until) u.stunned = w.tick;
              if (u.hp && w.tick < until)
                w.damage(h, u, Math.min(dealt, Math.round(frozenCalculation(h, 'E', 'BreakDamageTooltip', u))), 'true', 'effect');
            };
            u.afterHit = wake;
            w.later(Math.round(20 * frozenValue(h, 'E', 'SleepDuration')), () => {
              if (u.afterHit === wake) u.afterHit = prior;
            });
          });
        };
        w.skills.launch(h, { ...p, canPierceTerrain: true }, aim, rank, token, range);
        break;
      }
      case 'R': {
        const origin = { ...h.position };
        w.place(h, w.nav.landing(origin, placement(origin, aim, 575), true));
        h.rooted = Math.max(h.rooted, w.tick + 20);
        w.later(20, () => {
          if (h.hp) {
            h.dash = null;
            w.place(h, origin);
          }
        });
        break;
      }
      case 'W': {
        const shard = held.get(h);
        if (!shard) break;
        if ('spell' in shard) {
          const original = h.summoners[0];
          h.summoners[0] = { spell: shard.spell, cooldownTicks: 0 };
          try {
            activate(w, h, { slot: 'SUMMONER_1' }, target, aim);
          } finally {
            h.summoners[0] = original;
          }
        } else {
          const original = h.inventory,
            active = resolveItemSpec(shard.item, h.lolRules).active;
          if (active) {
            const group = activeIndex(h, active.kind),
              cooldown = w.itemActiveUntil[group]!;
            h.inventory = [{ itemId: shard.item, cooldownTicks: 0 }, null, null, null, null, null];
            w.itemActiveUntil[group] = 0;
            try {
              activate(w, h, { slot: 'ITEM_ACTIVE' }, target, aim);
            } finally {
              h.inventory = original;
              w.itemActiveUntil[group] = cooldown;
            }
          }
        }
        forgetShard(h);
        throwShards(w, h, token, target);
      }
    }
    return true;
  },
};
