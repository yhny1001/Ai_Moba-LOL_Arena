import { channelControlled } from './channel.js';
import { numberAt, ticksAt, powerAt } from './m4-b-roster-common.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { setMark } from '../advanced.js';
import { shield } from '../combat.js';
import { grantGold, nextImpact, opposite } from '../entities.js';
import type { CastToken, Hero, Unit } from '../entities.js';
import { distance2, point, toward } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import { line, stacks } from './m4-b-combat.js';
import type { ChampionHooks } from './types.js';

function mark(w: RiftWorld, h: Hero, u: Unit) {
  if (!u.hp || u.type === 'structure') return;
  if (
    stacks(w, h, u, 'dirty_fighting', numberAt(h, 'P', 'MaxStacks'), ticksAt(h, 'P', 'DebuffDuration')) <
    numberAt(h, 'P', 'MaxStacks')
  )
    return;
  delete u.marks['dirty_fighting_' + h.seatId];
  w.damage(h, u, frozenCalculation(h, 'P', 'PassiveProcDamage', u), 'magic');
  if (u.type === 'hero' && w.tick >= h.hookReady) {
    shield(w, h, h, frozenCalculation(h, 'P', 'TotalShieldAmount'), ticksAt(h, 'P', 'ShieldDuration'));
    h.hookReady = w.tick + Math.round(20 * frozenCalculation(h, 'P', 'PassiveCooldown'));
  }
}
function boomerang(w: RiftWorld, h: Hero, aim: Hero['position'], token: CastToken) {
  const origin = { ...h.position };
  let pos = origin,
    end = toward(origin, aim, 850),
    returning = false;
  const touched = new Set<number>();
  const fly = () => {
    if (!h.hp) return;
    if (returning) end = h.position;
    const dist = Math.sqrt(distance2(pos, end)),
      next = toward(pos, end, Math.min(100, dist));
    for (const u of line(w, h, pos, next, 55)) {
      if (touched.has(u.index) || u.type === 'structure') continue;
      touched.add(u.index);
      w.damage(
        h,
        u,
        powerAt(h, 'Q', 'FinalDamage', u) * (u.type === 'minion' ? numberAt(h, 'Q', 'SecondaryTargetDamage') : 1),
        'physical',
        'spell',
        false,
        token
      );
      w.skills.landed(h, u, token);
      mark(w, h, u);
      if (!returning) end = toward(origin, aim, Math.sqrt(distance2(origin, end)) + numberAt(h, 'Q', 'ExtensionDistance'));
    }
    pos = next;
    if (distance2(pos, end) < 4) {
      if (returning) return;
      returning = true;
      touched.clear();
    }
    w.later(1, fly);
  };
  fly();
}
const aims = new WeakMap<Hero, { start: number; release: () => void }>();
export const akshan: ChampionHooks = {
  canCast(w, h, slot) {
    const aim = aims.get(h);
    return !aim || (slot === 'R' && w.tick - aim.start >= ticksAt(h, 'R', 'MinimumChannelDuration'));
  },
  attackImpact(w, h, u) {
    mark(w, h, u);
    w.later(3, () => {
      if (
        !h.hp ||
        !u.hp ||
        distance2(h.position, u.position) > (h.stats.attackRange + numberAt(h, 'P', 'SecondAutoFlexedAttackRange')) ** 2
      )
        return;
      w.damage(
        h,
        u,
        h.stats.attackDamage *
          numberAt(h, h.skills.W.rank ? 'W' : 'P', h.skills.W.rank ? 'PassiveSecondAutoRatio' : 'SecondAutoADRatio'),
        'physical'
      );
      mark(w, h, u);
    });
  },
  championDeath(w, h, victim, killer, assists) {
    if (!killer) return;
    const takedown = victim.side !== h.side && (killer === h || assists.includes(h.seatId));
    if (takedown) h.skills.E.cooldownTicks = Math.min(ticksAt(h, 'E', 'ResetCooldownToSet'), h.skills.E.cooldownTicks);
    if (!h.skills.W.rank) return;
    const key = (ally: Hero) => 'scoundrel_' + h.seatId + '_' + ally.seatId;
    if (victim.side === h.side && killer.side !== h.side) {
      killer.stacks[key(victim)] = w.tick + ticksAt(h, 'W', 'VengeanceDuration');
      setMark(w, h, killer, key(victim), 1, 1, ticksAt(h, 'W', 'VengeanceDuration'));
      return;
    }
    if (
      !takedown ||
      (killer !== h && w.tick - (victim.contributors.get(h.seatId) ?? -10000) > ticksAt(h, 'W', 'RecentlyDamagedWindow'))
    )
      return;
    let rewarded = false;
    for (const ally of w.teams[h.side]) {
      if ((victim.stacks[key(ally)] ?? 0) <= w.tick) continue;
      if (!ally.hp) ally.respawnAt = Math.max(1, w.tick);
      rewarded = true;
    }
    if (rewarded) {
      grantGold(h, numberAt(h, 'W', 'GoldReward'));
      for (const foe of w.teams[opposite(h.side)])
        for (const ally of w.teams[h.side]) {
          delete foe.stacks[key(ally)];
          delete foe.marks[key(ally)];
        }
    }
  },
  cast(w, h, slot, u, token, aim) {
    if (slot === 'Q') boomerang(w, h, aim, token);
    if (slot === 'E') {
      const origin = { ...h.position },
        end = toward(origin, aim, 800);
      let anchor;
      for (let r = 25; r <= 800; r += 25) {
        const p = toward(origin, end, r);
        if (w.nav.hitsSolidWall(p.x, p.y)) {
          anchor = p;
          break;
        }
      }
      if (!anchor) return;
      const wall = anchor,
        radius = Math.sqrt(distance2(origin, wall));
      let angle = Math.atan2(origin.y - wall.y, origin.x - wall.x);
      const dir = w.moveIntent(h);
      const side = dir && (origin.x - wall.x) * dir.y - (origin.y - wall.y) * dir.x < 0 ? -1 : 1;
      const start = w.tick;
      const swing = () => {
        if (!h.hp || h.stunned > w.tick || w.tick - start > ticksAt(h, 'E', 'AnchorLifetime')) return;
        angle += (side * 45) / Math.max(40, radius);
        const to = point(wall.x + radius * Math.cos(angle), wall.y + radius * Math.sin(angle));
        if (
          !w.nav.clear(h.position, to) ||
          w.teams[opposite(h.side)].some((x) => x.hp && distance2(x.position, to) < (h.radius + x.radius) ** 2)
        )
          return;
        w.place(h, to);
        if ((w.tick - start) % ticksAt(h, 'E', 'AttackFrequency') === 0) {
          const targets = w
            .enemiesIn(h, to, 650)
            .filter((x) => x.type !== 'structure')
            .sort(
              (a, b) =>
                Number(!!b.marks['dirty_fighting_' + h.seatId]) - Number(!!a.marks['dirty_fighting_' + h.seatId]) ||
                distance2(to, a.position) - distance2(to, b.position)
            );
          const target = targets[0];
          if (target) {
            const bolt = h.spec.kit.E.primitives.find((p) => p.id === 'P01');
            if (bolt) {
              const missile = w.skills.launch(h, bolt, target.position, h.skills.E.rank, {
                ...nextImpact(token),
                onImpact: (victim) => mark(w, h, victim),
              });
              missile.homing = target;
            }
          }
        }
        w.later(1, swing);
      };
      swing();
    }
    if (slot === 'R') {
      const charging = aims.get(h);
      if (charging) {
        charging.release();
        return;
      }
      const channel = h.spec.kit.R.primitives.find((p) => p.id === 'P11');
      if (!channel) return;
      const victim =
        u?.type === 'hero' && u.side !== h.side
          ? u
          : line(w, h, h.position, toward(h.position, aim, channel.range), channel.width / 2).find(
              (v) => v.type === 'hero' && w.fog.visible(h.side, v)
            );
      if (!victim || distance2(h.position, victim.position) > channel.range ** 2) return;
      const rank = h.skills.R.rank;
      const bolt = { ...channel, id: 'P01' as const, kind: 'LINEAR_BLOCKABLE_SHOT' as const, blockedByMinions: true as const };
      const start = w.tick,
        count = numberAt(h, 'R', 'NumberOfBullets');
      const clear = () => {
        aims.delete(h);
        h.skills.R.stage = 0;
        delete h.skills.R.recastUntil;
        delete h.skills.R.activeUntil;
      };
      function fire(index: number, loaded: number) {
        if (!h.hp || !victim?.hp || channelControlled(h, w.tick)) return;
        const missile = w.skills.launch(h, bolt, victim.position, rank, nextImpact(token));
        missile.homing = victim;
        missile.interceptUnits = 'champion_minion_structure';
        missile.impactPower = (target) => 1 + (numberAt(h, 'R', 'MaxIncrease') - 1) * (1 - target.hp / target.maxHp);
        if (index + 1 < loaded) w.later(ticksAt(h, 'R', 'CastTimePerBullet'), () => fire(index + 1, loaded));
      }
      const release = () => {
        clear();
        const loaded = Math.max(1, Math.min(count, Math.floor((count * (w.tick - start)) / channel.maxChargeTicks)));
        fire(0, loaded);
      };
      aims.set(h, { start, release });
      h.skills.R.stage = 1;
      h.skills.R.recastUntil = h.skills.R.activeUntil = start + channel.maxChargeTicks + 1;
      function charge() {
        if (!aims.has(h)) return;
        if (!h.hp || !victim?.hp || channelControlled(h, w.tick)) {
          clear();
          return;
        }
        if (w.tick < start + channel!.maxChargeTicks) w.later(1, charge);
        else release();
      }
      w.later(1, charge);
    }
  },
  primitive({ token }) {
    return token.slot === 'Q' || token.slot === 'E' || token.slot === 'R';
  },
};
