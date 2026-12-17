import { numberAt, powerAt, ticksAt } from './m4-b-roster-common.js';
import { roleOf } from '@arena/protocol';
import { setMark } from '../advanced.js';
import { slow } from '../combat.js';
import { airborne } from '../displacement.js';
import { distance2, toward } from '../navigation.js';
import { carry, dash, hasPassenger, intentAim, stacks, throwPassenger } from './m4-b-combat.js';
import type { ChampionHooks } from './types.js';
import type { Hero, Unit } from '../entities.js';
import type { RiftWorld } from '../world.js';

function oath(w: RiftWorld, h: Hero) {
  const paired = w.teams[h.side].find(
    (u) => u !== h && roleOf(u.seatId) === (roleOf(h.seatId) === 'support' ? 'bot' : 'support')
  );
  return (
    paired ??
    w.teams[h.side]
      .filter((u) => u !== h)
      .sort((a, b) => distance2(a.position, h.position) - distance2(b.position, h.position))[0]
  );
}
function soulMarked(w: RiftWorld, kalista: Hero, attacker: Hero, target: Unit) {
  if (!kalista.hp || !kalista.skills.W.rank || !target.hp || target.type === 'structure' || target.type === 'ward') return;
  const key = 'soul_marked_' + kalista.seatId,
    cooldown = key + '_lock';
  if (target.marks[cooldown]) return;
  const mark = target.marks[key];
  if (!mark || mark.payload === attacker.index) {
    setMark(w, kalista, target, key, 1, 1, ticksAt(kalista, 'W', 'MarkDuration'), attacker.index);
    return;
  }
  delete target.marks[key];
  setMark(w, kalista, target, cooldown, 1, 1, ticksAt(kalista, 'W', 'PerTargetCooldown'));
  const damage = numberAt(kalista, 'W', 'MaxHealthDamage') * target.maxHp;
  w.damage(
    kalista,
    target,
    target.type === 'hero' ? damage : Math.min(numberAt(kalista, 'W', 'MaximumMonsterDamage'), damage),
    'magic',
    'proc'
  );
}
export const kalista: ChampionHooks = {
  init(w, h) {
    const ally = oath(w, h);
    if (!ally) return;
    const original = ally.hooks?.attackImpact;
    ally.hooks = {
      ...ally.hooks,
      attackImpact(world, attacker, target, released) {
        original?.(world, attacker, target, released);
        soulMarked(world, h, attacker, target);
      },
    };
  },
  attackRelease(w, h) {
    const aim = intentAim(w, h);
    if (aim) dash(w, h, toward(h.position, aim, 250), 250, 4, { slot: null, hit: false, opening: null }, true);
  },
  attackImpact(w, h, u) {
    soulMarked(w, h, h, u);
    if (u.hp && u.type !== 'structure') stacks(w, h, u, 'rend', numberAt(h, 'E', 'MaxSpears'), 80);
  },
  hit(w, h, u, t) {
    if (u.hp && t.slot === 'Q') stacks(w, h, u, 'rend', numberAt(h, 'E', 'MaxSpears'), 80);
  },
  canCast(w, h, slot) {
    if (slot === 'R' && hasPassenger(h)) return true;
    const ally = slot === 'R' && oath(w, h);
    return slot !== 'R' || (!!ally && ally.hp > 0 && distance2(ally.position, h.position) <= 1100 ** 2);
  },
  cast(w, h, slot, _u, _token, aim) {
    if (slot === 'Q') {
      const move = intentAim(w, h);
      if (move) dash(w, h, toward(h.position, move, 250), 250, 4, _token, true);
    }
    if (slot === 'E') {
      const key = 'rend_' + h.seatId;
      let reset = false;
      for (const u of w.enemiesIn(h, h.position, 1100)) {
        const count = u.marks[key]?.stacks;
        if (!count) continue;
        delete u.marks[key];
        const damage = powerAt(h, 'E', 'NormalDamage', u) + (count - 1) * powerAt(h, 'E', 'AdditionalDamage', u);
        const monsterMod =
          u.type === 'monster' && ['elemental_dragon', 'elder_dragon', 'baron', 'herald', 'voidgrubs'].includes(u.kind)
            ? numberAt(h, 'E', 'EpicMonsterDamageMod')
            : 1;
        w.damage(h, u, damage * monsterMod, 'physical', 'spell', false, _token);
        w.skills.landed(h, u, _token);
        if (u.hp)
          slow(
            w,
            u,
            Math.round(10000 * (numberAt(h, 'E', 'SlowAmount') + h.stats.abilityPower * numberAt(h, 'E', 'SlowAPRatio'))),
            ticksAt(h, 'E', 'SlowDuration'),
            h
          );
        else reset = true;
      }
      if (reset) {
        h.skills.E.cooldownTicks = 0;
        h.mana = Math.min(h.maxMana, h.mana + numberAt(h, 'E', 'ManaRefund'));
      }
    }
    if (slot === 'R') {
      if (hasPassenger(h)) {
        throwPassenger(h, aim);
        return;
      }
      const ally = oath(w, h);
      if (ally)
        carry(w, h, ally, 'fate_call', 80, aim, 900, () => {
          for (const u of w.enemiesIn(h, ally.position, 250)) airborne(w, u, ticksAt(h, 'R', 'KnockupDuration'), h);
        });
    }
  },
  primitive({ w, h, p, token, aim }) {
    if (token.slot === 'W' && p.id === 'P27' && p.command.kind === 'spawn') {
      const scout = w.deploy(h, 'beacon', h.position, 1, p.command.durationTicks ?? w.maxTicks);
      const origin = { ...h.position };
      let legs = 0;
      const patrol = (to: typeof aim) => {
        if (!scout.hp || scout.expires <= w.tick) return;
        const length = Math.sqrt(distance2(scout.position, to));
        w.place(scout, toward(scout.position, to, Math.min(20, length)));
        for (const enemy of w.enemiesIn(h, scout.position, scout.visionRadius)) {
          if (enemy.type === 'hero')
            enemy.revealedUntil = Math.max(enemy.revealedUntil, w.tick + ticksAt(h, 'W', 'MarkDuration'));
        }
        if (length <= 20 && ++legs >= 6) {
          scout.hp = 0;
          return;
        }
        w.later(1, () => patrol(length <= 20 ? (to === origin ? aim : origin) : to));
      };
      patrol(aim);
      return true;
    }
    return token.slot === 'R' || token.slot === 'E';
  },
};
