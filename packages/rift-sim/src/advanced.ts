import { SKILL_SLOTS, freezeData } from '@arena/protocol';
import type { SkillSlot, UnitMark, Vec2 } from '@arena/protocol';
import { canReceiveOnHit, controlDuration, hastedCooldownTicks, heal, revealOpening, slow, unitSpellCallForHelp } from './combat.js';
import { onRuneAttackReset } from './keystones.js';
import { onRuneMobility } from './rune-effects.js';
import { hardControl } from './s16-mechanics.js';
import { commandCompanion, companions, swapWith } from './companions.js';
import { airborne, airborneTicks, forceMove } from './displacement.js';
import { activeKit, opposite, refresh, skillPower } from './entities.js';
import type { CastToken, DamageSpec, Hero, Mutable, Recast, Unit } from './entities.js';
import type { CastEffect, Part } from './hooks/types.js';
import { distance2, segmentDistance2, toward } from './navigation.js';
import type { RiftWorld } from './world.js';

export function setMark(w: RiftWorld, h: Hero, u: Unit, id: string, stacks: number, max: number, ticks: number, payload?: number,
  expire?: (current: boolean) => void, finalPulse?: () => void) {
  const mark: Mutable<UnitMark> = { stacks, maxStacks: max, expiresTick: w.tick + ticks, sourceSeat: h.seatId, ...(payload !== undefined && { payload }) };
  u.marks[id] = mark;
  w.later(ticks, () => {
    const current = u.marks[id] === mark;
    if (current) {
      finalPulse?.();
      if (u.marks[id] === mark) delete u.marks[id];
    }
    expire?.(current);
  });
  return mark;
}
export function procMark(w: RiftWorld, h: Hero, u: Unit, id: string, stacks: number) {
  w.emit({ kind: 'mark_proc', tick: w.tick, position: u.position, markId: id, sourceSeat: h.seatId, targetId: u.id, stacks });
}
type Targeting = Hero['spec']['kit'][SkillSlot]['targeting'];
export function damageFromMark(w: RiftWorld, h: Hero, u: Unit, power: number, type: DamageSpec['type'], targeting: Targeting | null) {
  // The cast checked the champion's spell shield when it applied the mark. A passive proc has no cast.
  const dealt = w.damage(h, u, power, type, 'effect', targeting !== null);
  if (dealt > 0 && targeting === 'unit' && u.type === 'hero' && u.side !== h.side) unitSpellCallForHelp(w, h, u);
}
export function stackMark(w: RiftWorld, h: Hero, u: Unit, p: Part<'P22'>, rank: number, slot: SkillSlot | null, gained = 1, finalPulse?: () => void) {
  if (!u.hp || u.side === h.side || u.type === 'structure') return;
  const prior = u.marks[p.markId], count = prior?.sourceSeat === h.seatId && (!h.lolRules || prior.expiresTick > w.tick) ? prior.stacks : 0;
  const stacks = Math.min(p.maxStacks, count + gained);
  setMark(w, h, u, p.markId, stacks, p.maxStacks, p.durationTicks, undefined, undefined, finalPulse);
  if (p.trigger === 'max_stacks' ? stacks < p.maxStacks : p.trigger !== slot) return;
  const e = p.effect;
  if (e.kind !== 'buff') delete u.marks[p.markId];
  if (count < p.maxStacks || e.kind !== 'buff') procMark(w, h, u, p.markId, stacks);
  if (e.kind === 'damage') damageFromMark(w, h, u, skillPower(h, e.damage, rank, u), e.damage.type,
    h.lolRules && slot ? activeKit(h)[slot].targeting : null);
  else if (e.kind === 'heal') heal(w, h, h, e.amount);
  else if (e.kind === 'buff') {
    const buff = setMark(w, h, h, e.buffId, 1, 1, e.durationTicks);
    refresh(h, w.tick);
    w.later(e.durationTicks, () => { if (!h.marks[e.buffId] || h.marks[e.buffId] === buff) refresh(h, w.tick); });
  } else if (w.lolRules) hardControl(w, h, u, e.kind, e.durationTicks);
  else if (e.kind === 'stun') u.stunned = Math.max(u.stunned, w.tick + controlDuration(u, e.durationTicks));
  // Debuffs gained on a proc modify subsequent hits, not the damage that triggered them.
  h.hooks?.markProc?.(w, h, u, p.markId);
}
export function openRecast(w: RiftWorld, h: Hero, p: Part<'P23'>, token: CastToken, target: Unit | null, pos: Vec2, rank: number) {
  const slot = token.slot;
  if (!slot || token.opened) return;
  token.opened = true;
  const readyAt = w.tick + (p.minRecastTicks ?? 0);
  const onClose = h.lolRules && p.cooldownMode === 'on_finish' ? () => {
    const baseCd = activeKit(h)[slot].cooldownTicksByRank[Math.max(0, rank - 1)]!;
    if (!h.skills[slot].cooldownTicks) {
      h.skills[slot].cooldownTicks = hastedCooldownTicks(w, h, slot, baseCd, w.tick);
    }
  } : undefined;
  const state = h.skills[slot], entry: Recast = { p, token, target, point: { ...pos }, rank, readyAt, onClose };
  const windowTicks = activeKit(h)[slot].recastWindowTicks ?? p.windowTicks;
  state.recastUntil = w.tick + windowTicks; state.stage = 1; h.recasts[slot] = entry;
  if (p.minRecastTicks) state.recastReadyAt = readyAt;
  else delete state.recastReadyAt;
  if (p.trigger === 'hit' && target) setMark(w, h, target, h.spec.slug + '_' + slot.toLowerCase(), 1, 1, windowTicks);
  w.later(windowTicks, () => {
    if (h.recasts[slot] !== entry) return;
    if (p.autoDetonateOnExpire && h.hp > 0) followup(w, h, slot, entry, undefined, true);
    else closeRecast(h, slot);
  });
}
export function closeRecast(h: Hero, slot: SkillSlot) {
  const prev = h.recasts[slot];
  delete h.recasts[slot]; delete h.skills[slot].recastUntil; delete h.skills[slot].recastReadyAt; h.skills[slot].stage = 0;
  prev?.onClose?.();
}
export function followup(w: RiftWorld, h: Hero, slot: SkillSlot, entry: Recast, aim?: Vec2, forced = false): boolean {
  const f = entry.p.followup, { target, rank } = entry;
  if (!forced && w.tick < entry.readyAt) return false;
  if (h.lolRules && (!h.hp || (!forced && (h.stasis > w.tick ||
      ((f.kind === 'swap' || f.kind === 'dash_to_mark') && (h.rooted > w.tick || w.skills.grounded(h))))))) return false;
  if (f.kind === 'dash_to_mark' && (!target?.hp || (!forced && w.skills.grounded(h)) ||
      (f.maxRange !== undefined && distance2(h.position, target.position) > f.maxRange ** 2))) return false;
  if (f.kind === 'swap' && f.anchor === 'companion' && !entry.token.anchor?.hp) return false;
  const cost = forced ? 0 : (h.hooks?.recastCost?.(slot, h) ?? 0);
  if (h.mana < cost) return false;
  h.mana -= cost;
  const token: CastToken = h.lolRules ? { slot, hit: false, rank, stage: 1, caster: h, opening: aim ? revealOpening(w, h) : null,
    anchor: entry.token.anchor, origin: entry.token.origin, credit: aim ? undefined : entry.token } : entry.token;
  // Valid manual recasts notify the champion once. Ornn and Gragas can consume the entry here.
  if (aim && h.lolRules) {
    h.hooks?.cast?.(w, h, slot, target, token, aim);
    if (h.recasts[slot] !== entry) return true;
  }
  const tracked = entry.token.recastMissile;
  if (tracked) {
    entry.token.recastMissile = undefined;
    tracked.distance = tracked.range;
    tracked.expires = w.tick;
    w.skills.removeMissile(tracked);
  }
  const point = { ...entry.point };
  closeRecast(h, slot);
  if (f.kind === 'dash_to_mark' && target) {
    if (h.lolRules && activeKit(h)[slot].targeting === 'unit') token.unitTarget = target;
    h.dash = {
      end: { ...target.position }, track: h.lolRules && h.hooks?.channelGrove && slot === 'Q' ? undefined : target, remaining: f.dashTicks, through: true, rank, token, hit: new Set(),
      landing: () => { if (target.hp && f.damage) w.skills.hit(h, target, f.damage, rank, token, h.hooks?.recastHitMultiplier?.(target) ?? 1); }
    };
  } else if (f.kind === 'swap') {
    if (f.anchor === 'companion' && token.anchor) {
      if (entry.p.trackMissile) {
        w.place(h, w.nav.landing(h.position, token.anchor.position, true));
        token.anchor.hp = 0;
      } else {
        swapWith(w, h, token.anchor);
      }
    } else w.place(h, w.nav.landing(h.position, token.origin ?? point, true));
    if (h.lolRules) onRuneMobility(h, w.tick);
  } else if (f.kind === 'detonate') {
    if (h.lolRules) entry.token.cancelled = true;
    w.skills.endFields(h, slot);
    for (const u of w.enemiesIn(h, point, f.radius)) {
      const landed = w.skills.hit(h, u, f.damage, rank, token);
      if (landed && f.control && u.hp) {
        if (w.lolRules) hardControl(w, h, u, f.control.kind, f.control.durationTicks);
        else if (f.control.kind === 'stun') u.stunned = Math.max(u.stunned, w.tick + controlDuration(u, f.control.durationTicks));
      }
    }
  }
  return true;
}
function switchKit(w: RiftWorld, h: Hero, kit: Hero['spec']['kit']) {
  if (activeKit(h) === kit) return;
  h.alternateKit = kit === h.spec.kit ? undefined : freezeData(kit);
  h.chargeSlots = SKILL_SLOTS.filter(slot => kit[slot].charges !== undefined);
  for (const slot of SKILL_SLOTS) {
    closeRecast(h, slot);
    const state = h.skills[slot], max = kit[slot].charges;
    delete state.activeUntil;
    if (max === undefined) {
      delete state.maxCharges; delete state.charges; delete state.rechargeTicks;
    } else {
      state.maxCharges = max; state.charges = Math.min(state.charges ?? max, max);
      state.rechargeTicks = state.charges < max ? state.rechargeTicks : 0;
      if (h.lolRules && state.charges < max && !state.rechargeTicks) {
        const recharge = kit[slot].rechargeTicksByRank ?? kit[slot].cooldownTicksByRank;
        state.rechargeTicks = hastedCooldownTicks(w, h, slot, recharge[Math.max(0, state.rank - 1)]!, w.tick);
      }
    }
  }
}
export function endForm(w: RiftWorld, h: Hero) {
  if (!h.form) return;
  const { p, slot } = h.form; h.form = null;
  if (h.lolRules && slot) w.skills.endFollowingZones(h, slot);
  switchKit(w, h, h.hooks?.formKit?.(w, h, false) ?? h.spec.kit);
  if (slot) delete h.skills[slot].activeUntil;
  refresh(h, w.tick);
  w.emit({ kind: 'transform', tick: w.tick, position: h.position, seatId: h.seatId, formId: p.formId, active: false, gear: p.transformGear });
}
export function airTarget(w: RiftWorld, h: Hero, target: Unit | null, range: number) {
  const valid = (u: Unit) => u.type === 'hero' && u.side !== h.side && u.hp &&
    (u.airborneUntil > w.tick || (h.lolRules && u.forcedMove?.hostile)) && (!h.lolRules || w.fog.seesHero(h.side, u)) &&
    u.stasis <= w.tick && !w.untargetableFrom(u, h) && distance2(h.position, u.position) <= range * range;
  return target ? (valid(target) ? target : undefined) : w.teams[opposite(h.side)].find(valid);
}
type Shape = Part<'P24'>['stages'][number]['geometry'];
// The catalog also uses P20 for ordinary knock-up dashes on basic abilities.
const interruptibleCharges = new Set(['camille', 'galio', 'gragas', 'ornn', 'pantheon', 'rakan', 'rell', 'sejuani', 'skarner', 'vi', 'zac']);
export function insideStage(shape: Shape, origin: Vec2, aim: Vec2, u: Unit) {
  const pos = u.position;
  switch (shape.shape) {
    case 'line': return segmentDistance2(pos, origin, toward(origin, aim, shape.range)) <= (shape.width / 2 + u.radius) ** 2;
    case 'circle': return distance2(pos, shape.forwardOffset ? toward(origin, aim, shape.forwardOffset) : origin) <= (shape.radius + u.radius) ** 2;
    case 'ring': return distance2(pos, origin) <= (shape.radius + u.radius) ** 2 && distance2(pos, origin) >= shape.innerRadius ** 2;
    case 'cone': {
      const dx = aim.x - origin.x, dy = aim.y - origin.y, x = pos.x - origin.x, y = pos.y - origin.y;
      return x * x + y * y <= (shape.range + u.radius) ** 2 && x * dx + y * dy >= Math.sqrt((x * x + y * y) * (dx * dx + dy * dy)) * Math.cos(shape.angleDeg * Math.PI / 360);
    }
  }
}
export function stagedStrike(c: CastEffect, p: Part<'P24'>, multiplier = 1) {
  const { w, h, aim, origin, rank, token } = c, stage = p.stages[token.stage ?? 0]!;
  const g = stage.geometry, reach = 'range' in g ? g.range : g.radius + (g.shape === 'circle' ? g.forwardOffset ?? 0 : 0);
  for (const u of w.enemiesIn(h, origin, reach)) {
    if (!insideStage(g, origin, aim, u)) continue;
    const sweet = stage.sweetSpot && insideStage(stage.sweetSpot.geometry, origin, aim, u) ? stage.sweetSpot : undefined;
    if (w.skills.hit(h, u, stage.damage, rank, token, multiplier * (sweet?.damageMultiplierBps ?? 10000) / 10000))
      airborne(w, u, sweet?.knockupTicks ?? stage.knockupTicks ?? 0, h);
  }
}
export function nextStage(w: RiftWorld, h: Hero, slot: SkillSlot, p: Part<'P24'>, index: number, canRecast: boolean) {
  const state = h.skills[slot];
  state.stage = (index + 1) % p.stages.length;
  const until = w.tick + p.resetTicks;
  if (!state.stage) { delete state.recastUntil; delete state.activeUntil; return; }
  state.activeUntil = until;
  if (canRecast) state.recastUntil = until;
  w.later(p.resetTicks, () => {
    if (state.activeUntil === until) { state.stage = 0; delete state.activeUntil; delete state.recastUntil; }
  });
}
export function advanced(c: CastEffect, placement: Vec2) {
  const { w, h, p, origin, target, token, rank } = c, slot = token.slot;
  switch (p.id) {
    case 'P20': {
      const impact = () => {
        for (const u of w.enemiesIn(h, h.position, p.radius)) {
          if (!w.skills.hit(h,u,p.damage,rank,token,1,p.secondaryDamage)) continue;
          airborne(w,u,p.knockupTicks,h);
        }
      };
      h.dash = {
        end: w.nav.landing(origin, placement, true), remaining: p.dashTicks, through: true, hit: new Set(), rank, token,
        unstoppable: !h.lolRules || slot === 'R' || !interruptibleCharges.has(h.spec.slug), collideHeroes: true, landing: impact
      };
      if (h.lolRules) onRuneMobility(h, w.tick);
      break;
    }
    case 'P21': {
      const center = p.center === 'self' ? origin : p.center === 'companion' ? companions(w, h, 'orb')[0]?.position ?? origin : placement;
      for (const u of w.enemiesIn(h, center, p.radius)) if (w.skills.hit(h, u, p.damage, rank, token)) {
        if (w.lolRules && p.control) hardControl(w, h, u, p.control.kind, p.control.durationTicks);
        airborne(w, u, p.knockupTicks, h); forceMove(w, h, u, center, p.pullTicks);
      }
      break;
    }
    case 'P22':
      if (target && !w.skills.resisted(target, token)) {
        if (p.attackTrigger === 'marked') setMark(w,h,target,p.markId,0,p.maxStacks,p.durationTicks);
        else if (!p.attackTrigger) stackMark(w,h,target,p,rank,slot);
      }
      break;
    case 'P23':
      if (p.trigger !== 'hit' && (p.trigger !== 'deploy' || token.anchor?.hp)) openRecast(w, h, p, token, target, p.trackMissile ? origin : placement, rank);
      else if (p.trigger === 'hit') token.recast = p;
      break;
    case 'P24':
      stagedStrike(c, p);
      if (slot) nextStage(w, h, slot, p, token.stage ?? 0, true);
      break;
    case 'P25':
      if (target?.hp && target.side !== h.side && w.skills.hit(h, target, p.damage, rank, token)) {
        if (p.pathKnockupTicks) airborne(w, target, p.knockbackTicks, h);
        forceMove(w, h, target, toward(target.position, origin, -p.knockbackDistance), p.knockbackTicks, p, rank,
          h.lolRules && slot !== null && activeKit(h)[slot].targeting === 'unit');
      }
      break;
    case 'P26': {
      const u = airTarget(w, h, target, p.range);
      if (u && (h.lolRules || !w.skills.resisted(u, token))) {
        w.place(h, w.nav.landing(origin, u.position, true));
        if (h.lolRules) onRuneMobility(h, w.tick);
        if (h.lolRules) {
          for (const foe of w.teams[opposite(h.side)]) {
            if (!foe.hp || (foe.airborneUntil <= w.tick && !foe.forcedMove?.hostile) ||
                distance2(u.position, foe.position) > 400 ** 2 || w.skills.resisted(foe, token)) continue;
            const remaining = airborneTicks(foe, w.tick);
            foe.forcedMove = null; w.displaced.delete(foe);
            airborne(w, foe, remaining + p.suspendTicks, h);
            w.skills.hit(h, foe, p.damage, rank, token);
          }
          if (h.spec.slug === 'yasuo') { closeRecast(h, 'Q'); delete h.skills.Q.activeUntil; }
        } else { airborne(w, u, u.airborneUntil - w.tick + p.suspendTicks); w.skills.hit(h, u, p.damage, rank, token); }
      }
      break;
    }
    case 'P27': commandCompanion(c, p, token.recast?.trackMissile && p.command.kind === 'spawn' ? origin : placement); break;
    case 'P28': {
      if (h.form) { const toggle = !p.durationTicks && h.form.p.formId === p.formId; endForm(w, h); if (toggle) break; }
      if (h.hooks?.formKit) switchKit(w, h, h.hooks.formKit(w, h, true));
      else if (p.skillSetId) {
        const alternate = w.request.catalog.find(spec => spec.slug === p.skillSetId);
        if (!alternate) throw new Error('Missing transformation skill set ' + p.skillSetId);
        switchKit(w, h, alternate.kit);
      }
      const until = p.durationTicks ? w.tick + p.durationTicks : Number.MAX_SAFE_INTEGER;
      h.form = { p, until, slot }; if (slot) h.skills[slot].activeUntil = until;
      refresh(h, w.tick);
      w.emit({ kind: 'transform', tick: w.tick, seatId: h.seatId, position: h.position, formId: p.formId, active: true, gear: p.transformGear });
      break;
    }
    case 'P29':
      h.nextAttack = h.attackRemainder = 0; h.empower = { p, left: p.attacks, until: w.tick + p.durationTicks, rank, token };
      if (h.lolRules) onRuneAttackReset(h, w.tick);
      if (slot) h.skills[slot].activeUntil = h.empower.until;
      break;
    case 'P30': {
      if (!target?.hp || target.side === h.side || w.skills.resisted(target, token)) break;
      const targeting = h.lolRules && slot ? activeKit(h)[slot].targeting : null;
      const mark = setMark(w, h, target, p.markId, 1, 1, p.durationTicks, 0, current => {
        if (!w.recordingMarks.delete(recording) || !current || !target.hp) return;
        procMark(w, h, target, p.markId, 1);
        damageFromMark(w, h, target, skillPower(h, p.damage, rank, target) +
          Math.floor((mark.payload ?? 0) * p.recordedDamageBps / 10000), p.damage.type, targeting);
      });
      const recording = { source: h, target, mark };
      w.recordingMarks.add(recording);
      break;
    }
  }
}
export function releaseAttack(w: RiftWorld, h: Hero, spendAmmo: boolean, target: Unit) {
  const e = h.empower && h.empower.until > w.tick && (!h.empower.championsOnly || target.type === 'hero') ? h.empower : null;
  if (e && !--e.left) { h.empower = null; if (e.token.slot) delete h.skills[e.token.slot].activeUntil; }
  const fourth = h.spec.resourceType === 'ammo' && h.maxMana === 4 && h.mana === 1;
  if (spendAmmo && h.spec.resourceType === 'ammo' && h.mana && !--h.mana) h.reloadUntil = w.tick + 40;
  const attack = { empower: e, fourth };
  return h.spec.slug === 'jinx' ? { ...attack, fishbones: h.form?.p.formId === 'fishbones' } : attack;
}
export function consumeEmpower(w: RiftWorld, h: Hero, u: Unit, e: NonNullable<Hero['empower']>) {
  const d = e.p.onHitDamage;
  if (d) w.damage(h, u, skillPower(h, d, e.rank, u), d.type, 'effect');
  const control = e.p.control;
  if (control && (!w.lolRules || canReceiveOnHit(u, w.tick))) {
    if (control.kind === 'slow') slow(w, u, control.slowBps, control.durationTicks);
    else if (w.lolRules) hardControl(w, h, u, control.kind, control.durationTicks);
    else if (control.kind === 'stun') u.stunned = Math.max(w.lolRules ? u.stunned : 0, w.tick + controlDuration(u, control.durationTicks));
  }
  w.skills.landed(h, u, e.token);
}
