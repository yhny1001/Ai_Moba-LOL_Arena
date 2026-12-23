import { hardControl } from './s16-mechanics.js';
import type { CompanionKind, Vec2 } from '@arena/protocol';
import type { Deployable, Hero, Unit } from './entities.js';
import { shield } from './combat.js';
import { forceMove } from './displacement.js';
import { activeKit, channeling, face, isGroveCamp, opposite } from './entities.js';
import type { CastEffect, Part } from './hooks/types.js';
import { distance2, point, toward } from './navigation.js';
import type { RiftWorld } from './world.js';

export function canTargetCamp(w: RiftWorld, d: Deployable, u: Unit): boolean {
  if (!w.lolRules || u.type !== 'monster' || u.side !== null) return true;
  const owner = d.owner;
  if (d.variant === 'daisy' && isGroveCamp(u)) return false;
  return owner.hp > 0 && (u.hp < u.maxHp || owner.attackTarget === u || u.target === owner) &&
    distance2(owner.position, u.kind === 'scuttle' ? u.position : u.home) <= u.leashRadius ** 2;
}

export function companions(w: RiftWorld, h: Hero, kind: CompanionKind) {
  return w.deployables.filter(u => u.hp && u.owner === h && u.companionKind === kind);
}
export function swapWith(w: RiftWorld, h: Hero, d: Deployable) {
  const old = { ...h.position };
  w.place(h, w.nav.landing(old, d.position, true)); w.place(d, old);
  d.attachedTo = undefined; d.destination = undefined;
}
export function commandCompanion(c: CastEffect, p: Part<'P27'>, placement: Vec2) {
  const { w, h, target, token } = c, kind = p.companionKind, cmd = p.command;
  const owned = companions(w, h, kind);
  let d = owned[owned.length - 1];
  if (cmd.kind === 'spawn') {
    const sameSlot = owned.filter(u => u.castSlot === token.slot);
    for (const expired of sameSlot.slice(0, Math.max(0, sameSlot.length + 1 - cmd.maxActive))) expired.hp = 0;
  }
  if (cmd.kind === 'spawn' || (!d && (cmd.kind === 'attach' || cmd.kind === 'move'))) {
    d = w.deploy(h, kind, cmd.kind === 'spawn' ? placement : h.position, kind === 'pet' ? 500 : 100,
      cmd.kind === 'spawn' ? cmd.durationTicks ?? Infinity : Infinity);
    d.castSlot = token.slot;
    if (kind === 'pillar') d.wallCells = w.nav.addWall(d.position, d.position, p.width || 120);
    if (kind === 'pet') { d.range = 165; d.period = 20; d.damage = 50; d.damageType = 'magic'; }
  }
  if (!d) return;
  token.anchor = d;
  switch (cmd.kind) {
    case 'move': d.attachedTo = undefined; d.destination = { ...placement }; d.speed = cmd.speedPerTick; break;
    case 'attach': d.attachedTo = cmd.target === 'ally' && target?.side === h.side ? target : h; d.speed = 90; break;
    case 'swap': swapWith(w, h, d); break;
    case 'recall': d.attachedTo = h; d.destination = undefined; d.speed = 90; break;
  }
}
function lightLantern(w: RiftWorld, d: Deployable) {
  const h = d.owner, spell = d.castSlot && activeKit(h)[d.castSlot].primitives.find(p => p.id === 'P17');
  const rank = d.castSlot ? h.skills[d.castSlot].rank : 1;
  const radius = spell?.radius ?? 160, duration = spell?.durationTicks ?? 80;
  const amount = (spell ? spell.base + spell.perRank * (rank - 1) + h.stats.abilityPower * spell.abilityPowerBps / 10000 : 50) +
    (h.hooks?.lanternBonus?.(h) ?? 0);
  const shielded = d.seen ??= new Set();
  for (const ally of w.teams[h.side]) {
    if (!ally.hp || distance2(ally.position, d.position) > radius * radius) continue;
    if (!shielded.has(ally.index)) {
      shielded.add(ally.index);
      shield(w, h, ally, amount, duration, 'W'); shield(w, h, h, amount, duration, 'W');
    } else if (!w.lolRules) continue;
    if (ally !== h && !d.charged && (!w.lolRules || (ally.stasis <= w.tick && !channeling(ally, w.tick)))) {
      d.charged = true; forceMove(w, h, ally, h.position, 7);
    }
  }
}
export function advanceCompanion(w: RiftWorld, d: Deployable) {
  const kind = d.companionKind!;
  if (kind === 'shadow') d.heading = d.owner.heading;
  const tethered = w.lolRules && !d.variant && kind === 'orb' && d.owner.spec.slug !== 'syndra';
  if (tethered && distance2(d.position, d.owner.position) > 1350 ** 2) returnOrb(w, d);
  if (d.attachedTo && !d.attachedTo.hp) d.attachedTo = d.owner;
  const goal = d.attachedTo?.position ?? d.destination;
  if (goal && distance2(d.position, goal)) {
    const dist = Math.sqrt(distance2(d.position, goal));
    w.place(d, toward(d.position, goal, Math.min(dist, d.speed ?? dist)));
  }
  if (tethered && distance2(d.position, d.owner.position) > 1350 ** 2) returnOrb(w, d);
  else if (goal && !distance2(d.position, goal)) {
    d.destination = undefined;
    if (d.arrival) { const arrived = d.arrival; d.arrival = undefined; arrived(); }
  }
  if ((d.variant || kind === 'trap') && d.owner.hooks?.companion?.(w, d)) return;
  if (kind === 'lantern') lightLantern(w, d);
  if (kind === 'trap' && w.tick >= d.born! + 20) {
    const foes = w.teams[opposite(d.side)];
    for (let i = 0; i < foes.length; i++) {
      const foe = foes[w.tick & 1 ? foes.length - 1 - i : i]!;
      if (!foe.hp || foe.stasis > w.tick || distance2(d.position, foe.position) > (65 + foe.radius) ** 2) continue;
      hardControl(w, d.owner, foe, 'root', 30);
      foe.revealedUntil = Math.max(foe.revealedUntil, w.tick + 60);
      d.owner.hooks?.trapHit?.(w, d.owner, foe); d.hp = 0;
      break;
    }
  }
  if (kind === 'pet') {
    const owner = d.owner;
    const laneConvert = owner.spec.slug === 'belveth';
    const tibbers = owner.spec.slug === 'annie';
    if (tibbers && d.rageUntil) {
      const left = Math.max(0, d.rageUntil - w.tick);
      d.speed = 23 + Math.round(23 * left / 60);
      if (!left) { d.period = 20; delete d.rageUntil; }
    }
    if (w.lolRules && !laneConvert && !owner.hp) {
      // Un-varianted Tibbers gets a brief localized post-mortem rage burnout (~4s max) so he never outlives Annie's respawn.
      if (!d.variant) {
        d.hp = Math.max(0, d.hp - Math.max(1, Math.ceil(d.maxHp / 80)));
        if (!d.hp) return;
        const revenge = w.space.nearest(
          d.position,
          480,
          u => u.side !== d.side && u.type !== 'structure' && canTargetCamp(w, d, u) && w.fog.visible(d.side, u),
        );
        if (revenge) {
          if (distance2(d.position, revenge.position) > (d.range + revenge.radius) ** 2) w.walkUnit(d, revenge.position, d.speed ?? 26);
          else if (w.tick >= d.nextAttack) {
            face(d, revenge.position);
            w.damage(d, revenge, d.damage, d.damageType, 'attack');
            d.nextAttack = w.tick + d.period;
          }
        }
        if (tibbers) owner.hooks?.companion?.(w, d);
        return;
      }
      d.hp = 0;
      return;
    }
    if (w.lolRules && !laneConvert && distance2(d.position, owner.position) > 1350 ** 2) {
      d.target = null;
      if (tibbers) d.destination = undefined;
      w.place(d, w.nav.landing(owner.position, toward(owner.position, d.position, 140), true));
    }
    if (tibbers && d.destination) {
      owner.hooks?.companion?.(w, d);
      return;
    }
    if (tibbers && d.target && (!d.target.hp || w.untargetableFrom(d.target, owner) ||
        distance2(d.target.position, owner.position) > 1150 ** 2 || !w.fog.visible(d.side, d.target))) d.target = null;
    const target = (tibbers && d.target) || w.space.nearest(
      d.position,
      1000,
      u =>
        u.side !== d.side &&
        u.type !== 'structure' &&
        (!w.lolRules || laneConvert || distance2(u.position, owner.position) <= 1150 ** 2) &&
        canTargetCamp(w, d, u) &&
        w.fog.visible(d.side, u),
    );
    if (target) {
      if (distance2(d.position, target.position) > (d.range + target.radius) ** 2) w.walkUnit(d, target.position, tibbers ? d.speed ?? 23 : 23);
      else if (w.tick >= d.nextAttack) { face(d, target.position); w.damage(d, target, d.damage, d.damageType, 'attack'); d.nextAttack = w.tick + d.period; }
    } else if (owner.hp > 0 && distance2(d.position, owner.position) > 220 ** 2 && (!laneConvert || distance2(d.position, owner.position) <= 1350 ** 2)) {
      w.walkUnit(d, owner.position, 24);
    }
  }
  if (!d.variant && kind !== 'trap') d.owner.hooks?.companion?.(w, d);
}
export function returnOrb(w: RiftWorld, orb: Deployable) {
  orb.attachedTo = orb.owner; orb.destination = orb.arrival = undefined;
  w.place(orb, orb.owner.position);
}
export function cageCorners(center: Vec2, radius: number) {
  return Array.from({ length: 5 }, (_, i) => {
    const angle = (i * 2 / 5 - 0.5) * Math.PI;
    return point(center.x + Math.cos(angle) * radius, center.y + Math.sin(angle) * radius);
  });
}
