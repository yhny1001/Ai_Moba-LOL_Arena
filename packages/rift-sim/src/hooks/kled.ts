import { close, numberAt, open, ticksAt } from './m4-b-roster-common.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { baseStat, isGroveCamp, nextImpact, refresh, setStasis } from '../entities.js';
import { distance2, point, segmentDistance2, toward } from '../navigation.js';
import { dash } from './m4-b-combat.js';
import { packet } from './m4-a-effects.js';
import { hastedCooldownTicks, shield, slow, useQuicksilver } from '../combat.js';
import { setMark } from '../advanced.js';
import { displaceFromSpell, forceMove } from '../displacement.js';
import type { ChampionHooks, CastEffect } from './types.js';
import type { Hero, Unit } from '../entities.js';
import type { RiftWorld } from '../world.js';

const joust = new WeakMap<Hero, Unit>();

function changeMount(w: RiftWorld, h: Hero, mounted: boolean) {
  const q = h.skills.Q;
  if (mounted) {
    h.stacks.riderHp ??= h.stacks.riderMax!;
    h.alternateKit = undefined;
    h.chargeSlots = h.chargeSlots.filter(k => k !== 'Q');
    delete q.charges;
    delete q.maxCharges;
    delete q.rechargeTicks;
    q.cooldownTicks = Math.max(0, (h.stacks.trapReady ?? 0) - w.tick);
  } else {
    delete h.stacks.riderHp;
    h.stacks.trapReady = w.tick + q.cooldownTicks;
    const kit = h.spec.kit;
    const shot = kit.Q.primitives[0]!;
    if (shot.id !== 'P01') throw new Error('Invalid mounted Bear Trap');
    const pistol: typeof kit.Q = { ...kit.Q, name: '随身手枪', description: '向前发射五发弹丸并后退，命中英雄回复勇气。',
      charges: 2, rechargeTicksByRank: [360, 320, 280, 240, 200], cooldownTicksByRank: [60, 60, 60, 60, 60],
      castRangeByRank: [700, 700, 700, 700, 700],
      primitives: [{ ...shot, id: 'P02', kind: 'LINEAR_PIERCING_SHOT', range: 700, castDelayTicks: 5, projectileSpeed: 150,
        width: 80, blockedByMinions: false, heroesOnly: false, damageFalloffBps: 0, damage: { ...packet(frozenCalculation(h, 'Q', 'DismountedQDamage')), type: 'physical' } }] };
    h.alternateKit = { ...kit, Q: pistol };
    q.charges = q.maxCharges = 2;
    q.cooldownTicks = 0;
    h.chargeSlots.push('Q');
    close(h, 'E');
    joust.delete(h);
    h.dash = null;
  }
  h.stacks.dismounted = mounted ? 0 : 1;
  h.mana = h.counter = h.stacks.halfCourage = 0;
  refresh(h, w.tick);
}

function courage(w: RiftWorld, h: Hero, n: number) {
  if (!h.hp || !h.stacks.dismounted || h.stacks.riderHp || (h.stacks.remountReady ?? 0) > w.tick) return;
  const halves = 2*n + (h.stacks.halfCourage ?? 0);
  h.stacks.halfCourage = halves % 2;
  h.mana = h.counter = Math.min(100, h.counter + Math.floor(halves/2));
  if (h.counter < 100) return;
  // Skaarl takes damage immediately, even while the rider still has Pocket Pistol.
  h.stacks.riderHp = h.hp;
  h.hp += Math.round((h.maxHp - h.stacks.riderMax!) * frozenCalculation(h, 'P', 'SkaarlRemountHealth'));
  h.stacks.remountReady = w.tick + ticksAt(h, 'P', 'MountCD');
  w.later(ticksAt(h,'P','MountReturnTime'), () => {
    if (!h.hp || !h.stacks.dismounted || !h.stacks.riderHp) return;
    changeMount(w,h,true);
    h.castLockUntil = Math.max(h.castLockUntil,w.tick + ticksAt(h,'P','RemountDashDuration'));
    w.emit({ kind: 'transform', tick: w.tick, position: h.position, seatId: h.seatId, formId: 'skaarl', active: true });
  });
}

function trap({w, h, token, rank, p, aim, origin}: CastEffect) {
  if (p.id !== 'P01') return;
  const m = w.skills.launch(h, p, aim, rank, token, undefined, undefined, origin);
  m.onContact = u => {
    const catches = u.type === 'hero' || u.type === 'monster';
    const factor = u.type === 'minion' ? numberAt(h, 'Q', 'MinionDamageMultiplier') : 1;
    if (w.skills.hit(h, u, p.damage, rank, token, factor) && u.hp && catches) {
      const ticks = ticksAt(h, 'Q', 'TetherPopTime');
      const range2 = (token.tether?.breakRadius ?? 1000) ** 2;
      const connected = () => h.hp && u.hp && distance2(h.position, u.position) <= range2;
      setMark(w, h, u, 'bear_trap', 1, 1, ticks, undefined, current => {
        if (!current || !connected()) return;
        if (!w.skills.hit(h, u, p.damage, rank, nextImpact(token), numberAt(h, 'Q', 'TetherPopDamageMultiplier')) || !u.hp) return;
        displaceFromSpell(w, h, u, toward(u.position, h.position, Math.min(250, Math.sqrt(distance2(h.position, u.position)))), 5);
        slow(w, u, Math.round(-10000 * numberAt(h, 'Q', 'SlowAmount')), ticksAt(h, 'Q', 'SlowDuration'), h);
      });
      const mark = u.marks.bear_trap!;
      const check = () => {
        if (u.marks.bear_trap !== mark) return;
        if (!connected()) delete u.marks.bear_trap;
        else if (w.tick < mark.expiresTick - 1) w.later(1, check);
      };
      w.later(1, check);
    }
    return catches ? 'stop' : 'pierce';
  };
}

function pistol({w, h, token, rank, p, aim, origin}: CastEffect) {
  if (p.id !== 'P02') return;
  const dir = Math.atan2(aim.y - origin.y, aim.x - origin.x);
  const struck = new Set<number>();
  const damage = { ...packet(frozenCalculation(h, 'Q', 'DismountedQDamage')), type: 'physical' as const };
  for (let i = -2; i <= 2; i++) {
    const angle = dir + i * Math.PI / 36;
    const end = point(origin.x + p.range * Math.cos(angle), origin.y + p.range * Math.sin(angle));
    const m = w.skills.launch(h, p, end, rank, token, p.range, undefined, origin);
    m.onContact = u => {
      if (w.skills.hit(h, u, damage, rank, token, struck.has(u.index) ? 0.2 : 1)) {
        struck.add(u.index);
        if (u.type === 'hero') courage(w, h, numberAt(h, 'Q', 'CouragePerPellet'));
        else if (u.type === 'monster' && !isGroveCamp(u)) courage(w,h,numberAt(h,'Q','CouragePerPellet')/2);
      }
      return u.type === 'hero' ? 'stop' : 'pierce';
    };
  }
  dash(w, h, toward(origin, aim, -300), 300, 6, token);
}

function charge({w, h, token, rank, p, aim, origin}: CastEffect) {
  if (p.id !== 'P20') return;
  const range = numberAt(h, 'R', 'TOOLTIPRange');
  const distance = Math.min(range, Math.sqrt(distance2(origin, aim)));
  const ticks = Math.max(1, Math.ceil(distance / 75));
  dash(w, h, aim, range, ticks, token, true);
  const run = h.dash!;
  run.unstoppable = run.collideHeroes = true;
  const started = w.tick;
  const shieldCap = frozenCalculation(h, 'R', 'MaximumShield');
  const trail = () => {
    if (h.dash !== run || !h.hp) return;
    const elapsed = w.tick - started + 1;
    if (elapsed <= 40) {
      const remaining = h.temporaryShields.find(x => x.effect === 'kled_charge')?.amount ?? 0;
      const delta = Math.round(shieldCap * elapsed / 40) - Math.round(shieldCap * (elapsed - 1) / 40);
      shield(w, h, h, remaining + delta, run.remaining + 40, 'kled_charge');
    }
    for (const ally of w.teams[h.side]) {
      if (ally === h || !ally.hp || segmentDistance2(ally.position, origin, h.position) > 250 ** 2) continue;
      ally.fastBps = Math.max(ally.fast > w.tick ? ally.fastBps : 0, Math.min(6500, 1000 + elapsed * 150));
      ally.fast = Math.max(ally.fast, w.tick + 20);
    }
    w.later(1, trail);
  };
  trail();
  run.landing = () => {
    const u = w.enemiesIn(h, h.position, h.radius + 2).filter(e => e.type === 'hero')
      .sort((a,b) => distance2(h.position,a.position) - distance2(h.position,b.position))[0];
    if (!u) return;
    const power = Math.min(1, Math.sqrt(distance2(origin, h.position)) / (75 * ticksAt(h, 'R', 'SecondsToMaxPower')));
    const pct = frozenCalculation(h, 'R', 'MinimumDamageTooltip') * (1 - power) + frozenCalculation(h, 'R', 'MaximumChargeDamage') * power;
    if (w.skills.hit(h, u, packet(pct * u.maxHp), rank, token))
      displaceFromSpell(w, h, u, toward(u.position, h.position, -150), p.knockupTicks);
  };
}

export const kled: ChampionHooks = {
  init(w, h) {
    h.preventDeath = (world, self) => {
      if (!self.stacks.riderHp) return false;
      self.hp = self.stacks.riderHp;
      useQuicksilver(world,self);
      self.airborneUntil = 0;
      changeMount(world, self, false);
      const duration = ticksAt(self,'P','DismountInvulnWindow');
      const base = world.units.get(self.side + '-nexus')!;
      forceMove(world,self,self,toward(self.position,base.position,numberAt(self,'P','DismountDistanceBase')),duration);
      setStasis(world, self, world.tick + duration);
      for (const u of world.units.values()) if (u.target === self) u.target = null;
      world.emit({ kind: 'transform', tick: world.tick, position: self.position, seatId: self.seatId, formId: 'skaarl', active: false });
      return true;
    };
    refresh(h, w.tick);
  },
  stats(h) {
    // Percent-health effects see both pools. Only the mount can receive bonus health.
    const max = baseStat(h,'health');
    if (h.stacks.riderHp || !h.stacks.dismounted)
      h.stacks.riderHp = Math.min(max,(h.stacks.riderHp ?? max) + max - (h.stacks.riderMax ?? max));
    h.stacks.riderMax = max;
    h.stacks.skaarlBase = Math.round(frozenCalculation(h,'P','SkaarlHealth'));
    h.stats.health += h.stacks.skaarlBase;
    if (h.stacks.dismounted) {
      const resists = Math.round(frozenCalculation(h,'P','DismountedResistBonus') *
        (1 + (h.stacks.nearbyChampions ?? 0) * numberAt(h,'P','ResistBonusPerEnemy')));
      h.stats.armor += resists;
      h.stats.magicResist += resists;
      h.stats.attackRange += 125;
      h.stacks.attackPenalty = Math.round(10000 * frozenCalculation(h, 'P', 'DismountedAttackPenalty'));
      h.stats.moveSpeed -= numberAt(h, 'P', 'DismountedMSPenalty');
    }
  },
  moveSpeed(w, h, dx, dy) {
    if (!h.stacks.dismounted) return 0;
    const range = numberAt(h, 'P', 'DismountSpeedRadius');
    for (const enemy of w.teams[h.side === 'blue' ? 'red' : 'blue']) {
      if (enemy.hp && distance2(enemy.position, h.position) <= range ** 2 && w.fog.visibleTo(h, enemy) &&
          dx * (enemy.position.x - h.position.x) + dy * (enemy.position.y - h.position.y) > 0)
        return Math.round(frozenCalculation(h, 'P', 'DismountedMS'));
    }
    return 0;
  },
  bonusAttackSpeedBps(h) {
    return h.stacks.violent ? Math.round(10000 * numberAt(h, 'W', 'AttackSpeed')) : 0;
  },
  attackImpact(w, h, u) {
    const state = h.skills.W;
    if (state.cooldownTicks && !h.stacks.violent) {
      state.cooldownTicks = Math.max(0,state.cooldownTicks - ticksAt(h,'W',u.type === 'hero' ? 'ChampCooldownRefund' : 'NonChampCooldownRefund'));
    } else if (state.rank) {
      if (!h.stacks.violent) {
        h.stacks.violent = 4;
        state.activeUntil = w.tick + ticksAt(h, 'W', 'ActiveDuration');
        state.cooldownTicks = hastedCooldownTicks(w, h, 'W', ticksAt(h, 'W', 'WCooldown'), w.tick);
        refresh(h, w.tick);
        h.nextAttack = Math.min(h.nextAttack, w.tick + Math.ceil(1000 / h.stats.attacksPerThousandTicks));
      }
      if (!--h.stacks.violent) {
        delete state.activeUntil;
        refresh(h, w.tick);
        if (u.hp && u.type !== 'structure') {
          const damage = numberAt(h, 'W', 'BaseFlatDamage') + frozenCalculation(h, 'W', 'PercentDamage', u) * u.maxHp;
          w.damage(h, u, u.type === 'monster' ? Math.min(damage, numberAt(h, 'W', 'MonsterCap')) : damage, 'physical', 'effect');
        }
      }
    }
    if (u.type === 'hero') courage(w, h, numberAt(h, 'P', 'CourageVsChamps'));
    else if (u.type === 'structure' || (u.type === 'monster' && !isGroveCamp(u))) courage(w, h, numberAt(h, 'P', 'CourageVsOther'));
  },
  tick(w, h) {
    if (h.stacks.violent && w.tick >= (h.skills.W.activeUntil ?? 0)) {
      h.stacks.violent = 0;
      delete h.skills.W.activeUntil;
      refresh(h, w.tick);
    }
    const target = joust.get(h);
    if (target && (!h.skills.E.stage || !target.hp || distance2(h.position,target.position) > numberAt(h,'E','TetherRange') ** 2)) {
      close(h,'E');
      delete target.marks.jousting;
      joust.delete(h);
    }
    if (h.stacks.dismounted) {
      if (w.inFountain(h)) {
        changeMount(w,h,true);
        h.hp = Math.min(h.maxHp,h.hp + h.maxHp - h.stacks.riderMax!);
        h.stacks.riderHp = h.hp - (h.maxHp - h.stacks.riderMax!);
        h.stacks.remountReady = 0;
        w.emit({kind:'transform',tick:w.tick,position:h.position,seatId:h.seatId,formId:'skaarl',active:true});
        return;
      }
      const range = numberAt(h,'P','ResistBonusRange');
      const count = w.teams[h.side === 'blue' ? 'red' : 'blue'].filter(u=>u.hp && distance2(h.position,u.position)<=range**2 && w.fog.visibleTo(h,u)).length;
      if (count !== h.stacks.nearbyChampions) {
        h.stacks.nearbyChampions = count;
        refresh(h,w.tick);
      }
    }
  },
  kill(w, h, u) {
    if (u.type !== 'hero') courage(w, h, numberAt(h, 'P', 'CourageLastHit'));
  },
  championDeath(w, h, _victim, killer, assists) {
    if (killer === h || assists.includes(h.seatId)) courage(w, h, 20);
  },
  canCast(w, h, slot) {
    if (h.dash?.token.slot === 'R') return false;
    if (slot === 'W' || (h.stacks.dismounted && (slot === 'E' || slot === 'R'))) return false;
    if (slot !== 'E' || !h.skills.E.stage) return true;
    const u = joust.get(h);
    return !!u?.hp && !h.dash && distance2(h.position, u.position) <= numberAt(h, 'E', 'TetherRange') ** 2 && !w.untargetableFrom(u, h);
  },
  hit(w, h, u, token) {
    if (token.slot !== 'E' || token.stage || token.opened || h.stacks.dismounted) return;
    if (u.type === 'minion') {
      displaceFromSpell(w, h, u, h.position, 3);
    } else if ((u.type === 'hero' || u.type === 'monster') && u.hp) {
      token.opened = true;
      joust.set(h, u);
      open(w, h, 'E', ticksAt(h, 'E', 'RecastWindow'));
      if (u.type === 'hero') u.revealedUntil = Math.max(u.revealedUntil,h.skills.E.recastUntil!);
      if (h.dash) {
        const through = toward(u.position,token.origin ?? h.position,-numberAt(h,'E','PassthroughDistance'));
        h.dash.end = w.nav.landing(h.position,through,false);
        h.dash.remaining = Math.max(1,Math.ceil(Math.sqrt(distance2(h.position,h.dash.end))/110));
        h.dash.landing = () => {
          h.fastBps = Math.max(h.fast > w.tick ? h.fastBps : 0, Math.round(10000 * numberAt(h, 'E', 'MoveSpeed')));
          h.fast = Math.max(h.fast, w.tick + ticksAt(h, 'E', 'MoveSpeedDuration'));
        };
      }
      h.skills.E.recastReadyAt = w.tick + (h.dash?.remaining ?? 0) + 10;
      setMark(w, h, u, 'jousting', 1, 1, ticksAt(h, 'E', 'RecastWindow'));
    }
  },
  primitive(c) {
    const {w, h, p, token, rank} = c;
    if (token.slot === 'Q') {
      if (p.id === 'P02') pistol(c);
      else if (!h.stacks.dismounted) trap(c);
      return true;
    }
    if (p.id === 'P07' && token.stage) {
      const u = joust.get(h);
      close(h, 'E');
      joust.delete(h);
      if (!u?.hp) return true;
      delete u.marks.jousting;
      const end = toward(u.position, h.position, -numberAt(h, 'E', 'PassthroughDistance'));
      h.dash = { end: w.nav.landing(h.position, end, true), remaining: p.dashTicks, through: true, damage: p.damage, token, rank, hit: new Set() };
      return true;
    }
    if (p.id === 'P20') {
      charge(c);
      return true;
    }
  },
  death(w, h) {
    h.stacks.violent = h.stacks.remountReady = 0;
    delete h.skills.W.activeUntil;
    changeMount(w, h, true);
    joust.delete(h);
  },
};
