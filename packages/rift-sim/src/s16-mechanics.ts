import { LOL_S16_CONSTANTS } from '@arena/protocol';
import type { HardControlKind } from '@arena/protocol';
import { controlDuration, slow } from './combat.js';
import type { Hit } from './combat.js';
import { blackShield, face, refresh } from './entities.js';
import type { Hero, Unit } from './entities.js';
import { fleetMovement, onImmobilize } from './keystones.js';
import { distance2 } from './navigation.js';
import type { RiftWorld } from './world.js';

export function followBerserk(
  w: RiftWorld,
  h: Hero,
  moveTo: (target: Unit['position']) => void,
) {
  const t = w.tick;
  let victim: Unit | undefined;
  let bestD2 = Infinity;
  for (const ally of w.teams[h.side]) {
    if (ally === h || !ally.hp || ally.stasis > t || w.untargetableFrom(ally, h)) continue;
    const d2 = distance2(h.position, ally.position);
    if (d2 <= 1400 ** 2 && d2 < bestD2) { victim = ally; bestD2 = d2; }
  }
  if (!victim) {
    for (const m of w.minions) {
      if (m.side !== h.side || !m.hp) continue;
      const d2 = distance2(h.position, m.position);
      if (d2 <= 1000 ** 2 && d2 < bestD2) { victim = m; bestD2 = d2; }
    }
  }
  if (!victim) {
    for (const e of w.enemiesIn(h, h.position, 1200)) {
      if (!e.hp || !w.fog.visibleTo(h, e)) continue;
      const d2 = distance2(h.position, e.position);
      if (d2 < bestD2) { victim = e; bestD2 = d2; }
    }
  }
  if (!victim) { h.direction = h.destination = null; h.path = []; return; }
  face(h, victim.position);
  if (distance2(h.position, victim.position) <= (h.stats.attackRange + victim.radius) ** 2) {
    h.direction = h.destination = null; h.path = [];
    if (!h.attackAt && h.nextAttack <= t) w.skills.cast(h, { slot: 'AA', targetUnitId: victim.id });
  } else moveTo(victim.position);
}

export function clearTaunt(h: Hero, t?: number) {
  const hadMode = Boolean(h.tauntMode);
  if (h.tauntSource) {
    if (h.attackTarget === h.tauntSource || hadMode) { h.attackTarget = null; h.attackAt = 0; }
    h.direction = h.destination = null; h.path = [];
  }
  h.taunted = 0; h.tauntSource = null; h.tauntMode = undefined;
  if (hadMode && t !== undefined) refresh(h, t);
}
export function clearControl(h: Hero, t: number, quicksilver: boolean) {
  const slowedByPolymorph = h.polymorphed > t || Boolean(h.tauntMode && h.taunted > t);
  clearTaunt(h);
  h.blinded = h.polymorphed = 0;
  if (quicksilver) h.suppressed = 0;
  if (slowedByPolymorph) refresh(h, t);
}
export function hardControl(w: RiftWorld, source: Hero, u: Unit, kind: HardControlKind | 'root' | 'fear' | 'charm' | 'berserk', ticks: number) {
  if (!w.lolRules) {
    if (kind === 'stun') u.stunned = Math.max(u.stunned, w.tick + controlDuration(u, ticks));
    else if (kind === 'root' && u.type === 'hero') u.rooted = Math.max(u.rooted, w.tick + controlDuration(u, ticks));
    return;
  }
  if (!u.hp || ticks <= 0 || source.side === u.side || (u.type === 'hero' &&
      (u.stasis > w.tick || blackShield(u,w.tick,w) || u.hooks?.controlImmune?.(w,u) || w.untargetableFrom(u, source)))) return;
  const t = w.tick, until = t + (kind === 'suppress' ? ticks : controlDuration(u, ticks, t));
  if (kind === 'stun') u.stunned = Math.max(u.stunned, until);
  else if (kind === 'root' && u.type === 'hero') u.rooted = Math.max(u.rooted, until);
  else if (u.type === 'hero') {
    switch (kind) {
      case 'blind': u.blinded = Math.max(u.blinded, until); return;
      case 'fear':
      case 'charm':
      case 'taunt':
      case 'berserk':
        if (u.taunted > until) return;
        clearTaunt(u); u.taunted = until; u.tauntSource = source;
        if (kind !== 'taunt') u.tauntMode = kind;
        refresh(u, t);
        break;
      case 'suppress': u.suppressed = Math.max(u.suppressed, until); break;
      case 'polymorph': u.polymorphed = Math.max(u.polymorphed, until); refresh(u, t); break;
    }
    u.attackAt = u.recallAt = u.teleportStart = u.teleportAt = 0;
    u.teleportTarget = u.attackTarget = u.charge = null;
    if (!u.dash?.unstoppable) u.dash = null;
    u.direction = u.destination = null; u.path = [];
  } else return;
  w.recorder?.combat?.control(source, u, kind === 'stun' ? 'stunned' : kind === 'root' ? 'rooted' :
    kind === 'suppress' ? 'suppressed' : kind === 'polymorph' ? 'polymorphed' : 'taunted');
  onImmobilize(w, source, u);
}
export function onS16Movement(w: RiftWorld, h: Hero, dx: number, dy: number) {
  const t = w.tick;
  if (h.keystone === 'fleet_footwork') fleetMovement(h, dx, dy);
  if (h.junglePet === 'gustwalker') {
    const brush = w.nav.isBrush(h.position);
    if (brush && !h.inBrush) { h.gustwalkerUntil = t + 40; refresh(h, t); }
    h.inBrush = brush;
  }
  if (h.elixir === 'elixir_of_iron' && h.elixirUntil > t) for (const ally of w.teams[h.side]) {
    if (ally === h || !ally.hp || distance2(h.position, ally.position) > 450 ** 2) continue;
    const alreadyActive = ally.ironTrailUntil > t;
    ally.ironTrailUntil = t + 10;
    if (!alreadyActive) refresh(ally, t);
  }
}
export function mossShield(h: Hero) {
  const amount = 120 + 12 * h.level;
  h.shield += amount - h.mossShield; h.mossShield = amount;
}
export function onPetClear(h: Hero, t: number) {
  if (h.junglePet === 'scorchclaw') h.scorchclawReadyAt = t;
  if (h.junglePet === 'gustwalker') { h.gustwalkerUntil = t + 40; refresh(h, t); }
  if (h.junglePet === 'mosstomper') mossShield(h);
}
export function onS16MechanicHit(w: RiftWorld, h: Hero, u: Unit, dealt: number, hit: Hit) {
  const t = w.tick;
  if (u.type === 'structure' && u.kind === 'turret' && hit === 'attack' && w.voidgrubs[h.side] && u.hp) {
    const ready = h.voidgrubTurretReady ??= new Map();
    if ((ready.get(u.index) ?? 0) <= t) {
      ready.set(u.index, t + LOL_S16_CONSTANTS.monsters.voidgrubs.turretPeriodTicks);
      w.damage(h, u, LOL_S16_CONSTANTS.monsters.voidgrubs.turretDamagePerStack * w.voidgrubs[h.side], 'true', 'proc');
    }
  }
  if (!dealt) return;
  if (h.elixirUntil > t) {
    if (h.elixir === 'elixir_of_sorcery' && h.sorceryReadyAt <= t && (u.type === 'hero' || u.type === 'structure' && u.kind === 'turret')) {
      h.sorceryReadyAt = t + 100;
      w.damage(h, u, 25, 'true', 'proc');
    }
  }
  if (h.junglePet === 'scorchclaw' && h.scorchclawReadyAt <= t && u.type === 'hero' && u.hp && (hit === 'attack' || hit === 'spell')) {
    h.scorchclawReadyAt = t + 400;
    slow(w, u, 3000, 40, h);
    const total = Math.round(u.maxHp * 0.04), deaths = u.deaths;
    for (let i = 1; i <= 4; i++) {
      const part = Math.floor(i * total / 4) - Math.floor((i - 1) * total / 4);
      w.later(i * 20, () => {
        if (u.hp && u.deaths === deaths) w.damage(h, u, part, 'true', 'proc');
      });
    }
  }
}
