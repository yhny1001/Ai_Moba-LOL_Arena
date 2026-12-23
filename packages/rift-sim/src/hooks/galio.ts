import { magicShield, s16CombatOps } from '../combat.js';
import { s16OnControlApplied } from '../s16-items.js';
import { airborne } from '../displacement.js';
import { isEpicMonster, nextImpact, setStasis, skillPower } from '../entities.js';
import type { CastToken } from '../entities.js';
import { watchChannel } from './channel.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { distance2, point, toward } from '../navigation.js';
import { onRuneMobility } from '../rune-effects.js';
import { hardControl } from '../s16-mechanics.js';
import { line } from './m4-b-combat.js';
import { ticksAt } from './m4-b-roster-common.js';
import type { CastEffect, ChampionHooks, Part } from './types.js';

export const GALIO_ARRIVAL_TICKS = 55;
const smashRefunds = new WeakSet<CastToken>();

function windsOfWar({ w, h, aim, origin, rank, token }: CastEffect, p: Part<'P02'>) {
  const zone = h.spec.kit.Q.primitives.find(v => v.id === 'P19');
  if (!zone) return;
  const distance = Math.sqrt(distance2(origin, aim));
  const center = distance > p.range ? toward(origin, aim, p.range) : { ...aim };
  const dx = distance ? (aim.x - origin.x) / distance : 1;
  const dy = distance ? (aim.y - origin.y) / distance : 0;
  const steps = Math.ceil(Math.hypot(Math.min(distance, p.range), 250) / p.projectileSpeed);
  const seen = new Set<number>();
  let arrived = 0;
  const converge = () => {
    if (++arrived !== 2) return;
    const field = w.skills.field(h, 'P19', center, { shape: 'circle', center, radius: zone.radius }, w.tick + zone.durationTicks);
    const cap = frozenValue(h, 'Q', 'SuperQMonsterMaxDamage', rank);
    field.slot = 'Q';
    field.impact = w.tick + 1;
    field.zone = {       spec: zone, rank, token: nextImpact(token), factor: u =>
        u.type === 'monster' ? Math.min(1, cap / Math.max(1, skillPower(h, zone.damage, rank, u))) : 1     };
    w.skills.addZone(field);
    const start = w.tick;
    function drift() {
      if (w.tick >= field.expires) return;
      const travel = (w.tick - start) * 50 / 20;
      field.position = point(center.x + dx * travel, center.y + dy * travel);
      w.later(1, drift);
    }
    w.later(1, drift);
  };
  // Two quadratic paths share the initial hit list. A wind wall can prevent convergence.
  for (const side of [-250, 250]) {
    const at = (t: number) => {
      const offset = side * (1 - t * t);
      return point(origin.x + (center.x - origin.x) * t - dy * offset,
        origin.y + (center.y - origin.y) * t + dx * offset);
    };
    const m = w.skills.launch(h, p, at(1 / steps), rank, token, steps * p.projectileSpeed, undefined, at(0));
    m.seen = seen;
    let i = 0;
    const steer = () => {
      if (i === steps) return;
      const next = at(++i / steps);
      const x = next.x - m.position.x, y = next.y - m.position.y;
      m.speed = Math.max(1, Math.ceil(Math.hypot(x, y)));
      m.dx = x / m.speed;
      m.dy = y / m.speed;
      m.range = m.distance + m.speed + (steps - i) * p.projectileSpeed;
    };
    steer();
    m.onTravel = steer;
    m.onRangeEnd = converge;
  }
}

export const galio: ChampionHooks = {
  beforeDamage(w,h,_source,amount) {
    if (amount > 0) h.stacks.durandReady = w.tick + Math.round(20*frozenCalculation(h,'W','PassiveShieldOOCTimer'));
  },
  tick(w,h) {
    if (!h.hp || !h.skills.W.rank || w.tick < (h.stacks.durandReady ?? 0)) return;
    const amount = Math.round(frozenCalculation(h,'W','TotalPassiveShield'));
    if (!h.temporaryShields.some(s=>s.source===h.seatId && s.effect==='W' && s.amount>=amount))
      magicShield(w,h,h,amount,360000,'W');
  },
  incomingMultiplier(w,h,_source,_hit,type) {
    if (type === 'true' || (h.charge?.slot !== 'W' && (h.stacks.durandGuard ?? 0) <= w.tick)) return 10000;
    const dr = frozenCalculation(h,'W',type === 'magic' ? 'MagicDamageReduction' : 'PhysicalDamageReduction');
    return Math.max(0,10000-Math.round(dr*10000));
  },
  attackImpact(w,h,target) {
    if (h.passiveAt > w.tick || target.type === 'structure' || target.type === 'ward') return;
    h.passiveAt = w.tick + Math.round(20 * frozenCalculation(h,'P','PassiveCooldownModified'));
    const damage = Math.round(frozenCalculation(h,'P','TotalDamage'));
    for (const u of w.enemiesIn(h,target.position,250)) {
      if (u !== target && u.type !== 'structure' && u.type !== 'ward') w.damage(h,u,damage,'magic','effect');
    }
  },
  hit(w,h,u,token) {
    if (u.type !== 'hero' && !(u.type === 'monster' && isEpicMonster(u.kind))) return;
    const cast = token.credit ?? token;
    if (smashRefunds.has(cast)) return;
    smashRefunds.add(cast);
    h.passiveAt = Math.max(w.tick, h.passiveAt - ticksAt(h, 'P', 'ChargeRatePerHit'));
  },
  canCast(_w,h,slot,target) {
    if (h.charge || h.dash?.token.slot === 'E') return false;
    return slot !== 'R' || (target?.type === 'hero' && target.side === h.side && target !== h);
  },
  cast(w,h,slot,ally,token) {
    if (slot !== 'R' || !ally) return;
    // Hero's Entrance targets the area selected at cast start, even if the ally moves or dies.
    token.origin = {...ally.position};
    delete token.unitTarget;
    const end = w.tick + GALIO_ARRIVAL_TICKS;
    watchChannel(w, h, token, w.tick + 25, false, () => {
      if (h.castLockUntil === end) h.castLockUntil = w.tick;
    });
    w.later(25, () => {
      token.checkChannel?.();
      if (token.cancelled || !h.hp) return;
      h.skills.R.activeUntil = end;
      setStasis(w, h, end);
    });
    const radius = h.spec.kit.R.primitives[0]!.radius;
    const value = Math.round(frozenCalculation(h,'W','TotalPassiveShield'));
    for (const u of w.teams[h.side]) if (u.hp && distance2(u.position,token.origin) <= radius**2)
      magicShield(w,h,u,value,ticksAt(h,'R','TemporaryWShieldDuration'),'R');
  },
  primitive(c) {
    const { w, h, p, rank, token, aim, origin } = c;
    if (token.slot === 'Q') {
      if (p.id === 'P02') windsOfWar(c, p);
      return true;
    }
    if (token.slot === 'E' && p.id === 'P20') {
      const from = { ...origin };
      const dir = distance2(from,aim) ? aim : point(from.x + 1000*Math.sin(h.heading*Math.PI/180), from.y - 1000*Math.cos(h.heading*Math.PI/180));
      const end = w.nav.landing(from,toward(from,dir,p.range),false);
      const retreat = w.nav.landing(from,toward(from,dir,-150),false);
      const launch = () => {
        if (!h.hp || h.stasis > w.tick) return;
        const remaining = Math.max(1, Math.ceil(p.dashTicks * Math.sqrt(distance2(from, end)) / p.range));
        h.dash = { end, rank, token, remaining, through: false, hit: new Set(),
          onStep(start, to) {
            const d = h.dash;
            if (!d) return;
            for (const u of line(w, h, start, to, p.radius / 2)) {
              if (d.hit.has(u.index) || u.type === 'ward' || u.type === 'structure') continue;
              if ((u.position.x-from.x)*(dir.x-from.x)+(u.position.y-from.y)*(dir.y-from.y) < 0) continue;
              d.hit.add(u.index);
              if (u.type === 'hero') {
                d.remaining = 0;
                if (w.skills.hit(h,u,p.damage,rank,token)) airborne(w,u,p.knockupTicks,h);
                break;
              }
              w.skills.hit(h,u,p.damage,rank,token,0.8);
            }
          }
        };
      };
      h.dash = { end: retreat, remaining: 6, through: false, hit: new Set(), rank, token, landing: launch };
      onRuneMobility(h,w.tick);
      return true;
    }
    if (token.slot === 'W' && p.id === 'P06') {
      h.stacks.durandGuard = w.tick + ticksAt(h,'W','DRLingerDuration');
      if (p.control.kind === 'taunt') {
        for (const u of w.enemiesIn(h,origin,p.range)) {
          if (u.type !== 'hero' || !w.skills.hit(h,u,p.damage,rank,token)) continue;
          hardControl(w,h,u,'taunt',p.control.durationTicks);
          if (u.tauntSource === h && u.taunted > w.tick) s16OnControlApplied(w,h,u,s16CombatOps);
        }
      }
      return true;
    }
    if (token.slot !== 'R') return;
    if (p.id !== 'P16' || !token.origin) return true;
    const blast = h.spec.kit.R.primitives.find(a => a.id === 'P04');
    if (!blast) return true;
    w.place(h,w.nav.landing(h.position,token.origin,true));
    onRuneMobility(h,w.tick);
    for (const u of w.enemiesIn(h,token.origin,p.radius)) {
      if (w.skills.hit(h,u,blast.damage,rank,token)) airborne(w,u,Math.round(20*frozenValue(h,'R','StunDurationOuter')),h);
    }
    return true;
  },
};
