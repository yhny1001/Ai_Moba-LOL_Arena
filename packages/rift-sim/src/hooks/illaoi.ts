import { numberAt, powerAt, ticksAt } from './m4-b-roster-common.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { heal } from '../combat.js';
import type { Hero, Unit } from '../entities.js';
import { distance2, point, toward } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import { dash, line } from './m4-b-combat.js';
import type { ChampionHooks } from './types.js';

function tentacle(w: RiftWorld, h: Hero, pos: Unit['position']) {
  const arm = w.deploy(h, 'orb', pos, 2, 1200, 'tentacle', numberAt(h, 'P', 'PassiveTentacleLength'));
  arm.receiveHit = (_world, source, _amount, kind) => {
    if (kind !== 'attack' || source?.type !== 'hero' || source.side === h.side) return 0;
    arm.hp = Math.max(0, arm.hp - 1);
    return 1;
  };
  return arm;
}
function slam(w: RiftWorld, h: Hero, target: Unit) {
  for (const d of w.deployables) {
    if (
      d.owner !== h ||
      !d.hp ||
      d.variant !== 'tentacle' ||
      distance2(d.position, target.position) > numberAt(h, 'P', 'PassiveTentacleLength') ** 2
    )
      continue;
    const end = toward(d.position, target.position, numberAt(h, 'P', 'PassiveTentacleLength'));
    w.later((h.stacks.ascended ?? 0) > w.tick ? 5 : 12, () => {
      if (!d.hp || !h.hp) return;
      let champion = false;
      for (const u of line(w, h, d.position, end, numberAt(h, 'P', 'PassiveTentacleWidth') / 2)) {
        w.damage(h, u, frozenCalculation(h, 'Q', 'TentacleDamageTotal', u), 'physical');
        champion ||= u.type === 'hero';
      }
      if (champion) heal(w, h, h, (h.maxHp - h.hp) * numberAt(h, 'P', 'MissingHPPercentHeal'));
    });
  }
}
export const illaoi: ChampionHooks = {
  tick(w, h) {
    if (w.tick < h.hookReady) return;
    h.hookReady = w.tick + 20;
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6,
        p = point(h.position.x + 360 * Math.cos(a), h.position.y + 360 * Math.sin(a));
      if (!w.nav.hitsSolidSegment(h.position.x, h.position.y, p.x, p.y)) continue;
      const pos = w.nav.landing(h.position, p);
      if (
        w.deployables.some(
          (d) => d.hp && d.variant === 'tentacle' && distance2(pos, d.position) < numberAt(h, 'P', 'SpawnDensity') ** 2
        )
      )
        continue;
      tentacle(w, h, pos);
      h.hookReady = w.tick + Math.round(20 * frozenCalculation(h, 'P', 'SpawnCD'));
      break;
    }
  },
  attackReach(w, h) {
    if ((h.stacks.slam ?? 0) > w.tick) return h.stats.attackRange + 225;
  },
  attackRelease(w, h, u) {
    if ((h.stacks.slam ?? 0) <= w.tick || distance2(h.position, u.position) <= (h.stats.attackRange + u.radius) ** 2) return;
    dash(w, h, u.position, h.stats.attackRange + 225, 4, { slot: 'W', hit: false, opening: null }, true);
    return 'on_landing';
  },
  attackImpact(w, h, u) {
    if ((h.stacks.slam ?? 0) > w.tick) {
      h.stacks.slam = 0;
      const raw = Math.max(numberAt(h, 'W', 'WMinDamage'), u.maxHp * frozenCalculation(h, 'W', 'HealthPercentTotal'));
      w.damage(h, u, u.type === 'monster' ? Math.min(raw, numberAt(h, 'W', 'MonsterDamageCap')) : raw, 'physical');
      slam(w, h, u);
    }
  },
  cast(w, h, slot, _u, _t, aim) {
    if (slot === 'W') {
      h.nextAttack = 0;
      h.stacks.slam = w.tick + ticksAt(h, 'W', 'BuffDuration');
      if ((h.stacks.ascended ?? 0) > w.tick) h.skills.W.cooldownTicks = ticksAt(h, 'W', 'CooldownDuringR');
    }
    if (slot === 'E') {
      const victim = line(w, h, h.position, toward(h.position, aim, 950), 55)[0];
      if (victim?.type !== 'hero') return;
      const spirit = w.deploy(
        h,
        'orb',
        toward(h.position, victim.position, 120),
        victim.hp,
        ticksAt(h, 'E', 'SpiritDuration'),
        'spirit'
      );
      spirit.side = victim.side;
      spirit.afterHit = (_w, _source, dealt) => {
        if (victim.hp) w.damage(h, victim, dealt * frozenCalculation(h, 'E', 'EchoPercent'), 'true');
      };
      slam(w, h, spirit);
    }
    if (slot === 'R') {
      h.stacks.ascended = w.tick + ticksAt(h, 'R', 'Duration');
      for (const u of w.enemiesIn(h, h.position, numberAt(h, 'R', 'BuffRadius'))) {
        w.damage(h, u, powerAt(h, 'R', 'DamageCalc', u), 'physical');
        if (u.type === 'hero') tentacle(w, h, u.position);
      }
    }
  },
  primitive({ token }) {
    return token.slot === 'R' || token.slot === 'E' || token.slot === 'W';
  },
};
