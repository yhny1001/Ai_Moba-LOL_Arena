import { canTargetCamp } from '../companions.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import type { CastToken, Deployable, Unit } from '../entities.js';
import { distance2 } from '../navigation.js';
import { hardControl } from '../s16-mechanics.js';
import { damage, first, packet, placement } from './m4-a-effects.js';
import type { ChampionHooks } from './types.js';

const laserCharge = new WeakMap<Deployable, number>();
const laserTargets = new WeakMap<Deployable, Unit>();
const upgraded = new WeakSet<CastToken>();
export const heimerdinger: ChampionHooks = {
  moveSpeed(w, h) {
    const near =
      w.turrets.some((d) => d.hp && d.side === h.side && distance2(d.position, h.position) <= 300 ** 2) ||
      w.deployables.some((d) => d.hp && d.owner === h && d.variant === 'hex_turret' && distance2(d.position, h.position) <= 300 ** 2);
    return near ? Math.round(h.stats.moveSpeed * frozenValue(h, 'P', 'MovementSpeed')) : 0;
  },
  cast(_w, h, slot, _target, token) {
    if (slot === 'R') h.stacks.upgrade = 1;
    else if (h.stacks.upgrade) {
      upgraded.add(token);
      h.stacks.upgrade = 0;
    }
  },
  hit(w, h, u, token) {
    if ((token.slot !== 'W' && token.slot !== 'E') || !u.hp) return;
    for (const d of w.deployables)
      if (d.hp && d.owner === h && d.variant === 'hex_turret' && distance2(d.position, u.position) <= 1100 ** 2) {
        d.target = u;
        const charge = (laserCharge.get(d) ?? 0) + (token.slot === 'E' ? 1 : 1 / frozenValue(h, 'W', 'Rockets'));
        if (charge >= 1) {
          laserTargets.set(d, u);
          laserCharge.set(d, 0);
        } else laserCharge.set(d, charge);
      }
  },
  primitive(c) {
    const { w, h, token, p, aim, rank } = c;
    if (!first(c)) return true;
    const empowered = upgraded.has(token);
    switch (token.slot) {
      case 'R':
        break;
      case 'Q': {
        const active = w.deployables.filter((d) => d.hp && d.owner === h && d.variant === 'hex_turret' && d.castSlot === 'Q');
        if (!empowered && active.length >= frozenValue(h, 'Q', 'MaxTurrets')) active[0]!.hp = 0;
        const d = w.deploy(
          h,
          'turret',
          placement(h.position, aim, 350),
          Math.round(empowered ? frozenCalculation(h, 'R', 'QUltTurretHealth') : frozenCalculation(h, 'Q', 'TurretHealth')),
          empowered ? 160 : Infinity,
          'hex_turret',
        );
        d.castSlot = empowered ? 'R' : 'Q';
        d.damage = Math.round(empowered ? frozenCalculation(h, 'R', 'QUltDamage') : frozenCalculation(h, 'Q', 'Damage'));
        d.damageType = 'magic';
        // 16.23 game/data/characters/heimert{yellow,blue}: basic and upgraded turret records.
        d.period = Math.round(20 / 1.25);
        d.range = empowered ? 650 : 550;
        if (empowered) {
          const resists = Math.round(frozenCalculation(h, 'R', 'RQTurretResists'));
          d.resists = { armor: resists, magicResist: resists };
        }
        break;
      }
      case 'W': {
        if (p.id !== 'P01' && p.id !== 'P02') return;
        const rockets = frozenValue(h, 'W', 'Rockets'),
          waves = empowered ? 4 : 1;
        const count = rockets * waves,
          hits = new Map<Unit, number>();
        const initial = empowered ? frozenCalculation(h, 'R', 'WUltDamage') : frozenCalculation(h, 'W', 'Damage');
        const repeat = empowered ? frozenCalculation(h, 'R', 'WUltExtraHitDamage') : frozenCalculation(h, 'W', 'ExtraHitDamage');
        const late = empowered ? frozenCalculation(h, 'R', '{f058914b}') : repeat;
        const minionRepeat = empowered ? initial : frozenCalculation(h, 'W', 'ExtraHitDamageMinions');
        const bolt = { ...p, damage: packet(initial) };
        for (let i = 0; i < count; i++)
          w.later(i * 2, () => {
            const missile = w.skills.launch(h, bolt, aim, rank, token);
            missile.impactPower = (u) => {
              const prior = hits.get(u) ?? 0;
              hits.set(u, prior + 1);
              const amount = !prior ? initial : u.type === 'minion' ? minionRepeat : prior < rockets ? repeat : late;
              return amount / bolt.damage.base;
            };
          });
        break;
      }
      case 'E': {
        const pos = placement(h.position, aim, 970);
        for (let i = 0; i < (empowered ? 3 : 1); i++)
          w.later(8 + 8 * i, () => {
            for (const u of w.enemiesIn(h, pos, empowered ? 300 : 230))
              if (w.skills.hit(h, u, damage(h, empowered ? 'R' : 'E', empowered ? 'EUltDamage' : 'Damage'), rank, token)) {
                if (distance2(u.position, pos) <= (empowered ? 230 : 135) ** 2)
                  hardControl(w, h, u, 'stun', Math.round(20 * frozenValue(h, 'E', 'StunDuration')));
                else {
                  u.slow = w.tick + Math.round(20 * frozenValue(h, 'E', 'SlowDuration'));
                  u.slowBps = Math.round(10000 * frozenValue(h, 'E', 'SlowPercent'));
                }
              }
          });
        break;
      }
    }
    return true;
  },
  companion(w, d) {
    if (d.variant !== 'hex_turret') return;
    const aimed = laserTargets.get(d);
    if (aimed && !canTargetCamp(w, d, aimed)) laserTargets.delete(d);
    else if (aimed?.hp && distance2(aimed.position, d.position) <= 1100 ** 2) {
      laserTargets.delete(d);
      w.damage(
        d,
        aimed,
        Math.round(d.castSlot === 'R' ? frozenCalculation(d.owner, 'R', 'QUltDamageBeam') : frozenCalculation(d.owner, 'Q', 'DamageBeam')),
        'magic',
        'spell',
      );
    }
  },
};
