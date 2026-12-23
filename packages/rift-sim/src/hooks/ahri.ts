import { hardControl } from '../s16-mechanics.js';
import { setMark } from '../advanced.js';
import { heal, mitigated } from '../combat.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import type { Hero } from '../entities.js';
import { nextImpact, refresh, skillPower } from '../entities.js';
import { distance2, point } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import { ticksAt } from './m4-b-roster-common.js';
import type { CastEffect, ChampionHooks, Part } from './types.js';

function foxFire({ w, h, rank, token }: CastEffect, p: Part<'P01'>) {
  const start = w.tick - p.castDelayTicks;
  const expires = start + ticksAt(h, 'W', 'FlameDuration');
  const normalRange = frozenValue(h, 'W', 'AcquisitionRange', rank);
  const priorityRange = p.range;
  const radius = frozenValue(h, 'W', 'OrbitRadius', rank);
  const freeAt = start + ticksAt(h, 'W', 'SecondaryDelay');
  const bonus = frozenValue(h, 'W', 'MinionBonusDamageMultiplier', rank);
  const low = frozenValue(h, 'W', 'MinionBonusDamageThreshold', rank);
  const repeat = frozenValue(h, 'W', 'RepeatDamageMod', rank);
  const hit = new Set<number>();
  const seek = () => {
    if (!h.hp || w.tick >= expires) return;
    const choices = [];
    for (const u of w.enemiesIn(h, h.position, priorityRange)) {
      if (u.type === 'ward' || !w.fog.visibleTo(h, u)) continue;
      const distance = distance2(h.position, u.position);
      const last = u === h.attackTarget && w.tick - h.lastAttack <= 60;
      const charmed = u.type === 'hero' && u.tauntMode === 'charm' && u.tauntSource === h && u.taunted > w.tick;
      if (!last && !charmed && distance > (normalRange + u.radius) ** 2) continue;
      const power = skillPower(h, p.damage, rank, u) * (u.type === 'minion' && u.hp <= low * u.maxHp ? bonus : 1);
      const execute = u.type === 'minion' && u.hp <= mitigated(h, u, power, 'magic', w.tick);
      const priority = charmed ? 0 : u.type === 'hero' ? 1 : execute ? 2 : last ? 3 : 4;
      if (priority < 4 || w.tick >= freeAt) choices.push({ u, distance, priority });
    }
    choices.sort((a, b) => a.priority - b.priority || a.distance - b.distance || a.u.index - b.u.index);
    if (!choices.length) { w.later(1, seek); return; }
    const primary = choices[0]!;
    for (let i = 0; i < 3; i++) {
      const target = primary.priority <= 1 ? primary.u : choices[i % choices.length]!.u;
      const angle = 2 * Math.PI * i / 3;
      const from = point(h.position.x + radius * Math.cos(angle), h.position.y + radius * Math.sin(angle));
      const flame = w.skills.launch(h, p, target.position, rank, nextImpact(token), undefined, undefined, from);
      flame.homing = target;
      flame.impactPower = u => {
        const factor = hit.has(u.index) ? repeat : 1;
        hit.add(u.index);
        return factor * (u.type === 'minion' && u.hp <= low * u.maxHp ? bonus : 1);
      };
    }
  };
  seek();
}

function rush(w: RiftWorld, h: Hero, casts: number, until: number, cooldownEnd: number) {
  const r = h.skills.R;
  setMark(w, h, h, 'spirit_rush', casts, 3, until - w.tick, cooldownEnd, (current) => {
    if (current) {
      r.stage = 0;
      delete r.recastUntil;
      delete r.recastReadyAt;
      delete r.activeUntil;
    }
  });
  r.activeUntil = until;
  r.stage = 3 - casts;
  if (casts) {
    r.recastUntil = until;
    r.recastReadyAt = h.hookReady;
    r.stage = Math.max(1, r.stage);
  } else {
    delete r.recastUntil;
    delete r.recastReadyAt;
  }
}
function takedowns(w: RiftWorld, h: Hero) {
  const gained = h.kills + h.assists - h.counter;
  if (!gained) return;
  h.counter += gained;
  heal(w, h, h, gained * frozenCalculation(h, 'P', 'ChampionHeal'));
  const m = h.marks.spirit_rush;
  if (m && m.expiresTick > w.tick) rush(w, h, Math.min(3, m.stacks + gained), m.expiresTick + 200 * gained, m.payload!);
}
export const ahri: ChampionHooks = {
  canCast(w, h, slot) {
    const mark = h.marks.spirit_rush;
    return slot !== 'R' || !mark || mark.expiresTick <= w.tick || (mark.stacks > 0 && w.tick >= h.hookReady);
  },
  cast(w, h, slot) {
    if (slot !== 'R') return;
    const m = h.marks.spirit_rush,
      cd = m?.payload ?? w.tick + h.skills.R.cooldownTicks;
    h.skills.R.cooldownTicks = Math.max(0, cd - w.tick);
    h.hookReady = w.tick + 20;
    rush(w, h, (m?.stacks ?? 3) - 1, m?.expiresTick ?? w.tick + 300, cd);
  },
  kill(w, h, u) {
    if (!h.hp || (u.type !== 'minion' && u.type !== 'monster')) return;
    const stacks = (h.stacks.essenceTheft ?? 0) + 1;
    if (stacks < frozenValue(h, 'P', 'MaxStacks')) { h.stacks.essenceTheft = stacks; return; }
    h.stacks.essenceTheft = 0;
    heal(w, h, h, frozenCalculation(h, 'P', 'MinionHeal'));
  },
  tick(w, h) {
    takedowns(w, h);
    if (h.stacks.foxHasteUntil) {
      if (h.stacks.foxHasteUntil <= w.tick) delete h.stacks.foxHasteUntil;
      refresh(h, w.tick);
    }
  },
  stats(h, tick) {
    const left = (h.stacks.foxHasteUntil ?? 0) - tick;
    if (left > 0) h.stats.moveSpeed += Math.round(h.stats.moveSpeed * frozenValue(h, 'W', 'MovementSpeed') * left / ticksAt(h, 'W', 'MovementSpeedDuration'));
  },
  hit(w, h, u, token) {
    if (token.slot === 'E') {
      const dur = Math.round(20 * frozenValue(h, 'E', 'CharmDuration', token.rank));
      hardControl(w, h, u, h.lolRules && u.type === 'hero' ? 'charm' : 'stun', dur);
    }
  },
  primitive(c) {
    const { w, h, p, rank, token, aim, origin } = c;
    if (token.slot === null) {
      takedowns(w, h);
      return true;
    }
    if (p.id === 'P02' && token.slot === 'Q') {
      const outgoing = w.skills.launch(h, p, aim, rank, token, undefined, undefined, origin);
      outgoing.onRangeEnd = end => {
        const dist = Math.ceil(Math.sqrt(distance2(end, h.position)));
        if (!h.hp || !dist) return;
        const back = w.skills.launch(h, { ...p, damage: { ...p.damage, type: 'true' } }, h.position, rank, nextImpact(token), dist, undefined, end);
        back.returnToCaster = true;
      };
      return true;
    }
    if (p.id === 'P01' && token.slot === 'W') {
      foxFire(c, p);
      return true;
    }
    if (p.id === 'P18' && token.slot === 'W') {
      h.stacks.foxHasteUntil = w.tick + ticksAt(h, 'W', 'MovementSpeedDuration');
      refresh(h, w.tick);
      return true;
    }
    if (p.id === 'P04' && token.slot === 'R' && h.dash) {
      h.dash.landing = () => {
        const targets = w
          .enemiesIn(h, h.position, p.radius)
          .filter(u => u.type !== 'ward' && w.fog.visibleTo(h, u))
          .sort(
            (a, b) =>
              Number(b.type === 'hero') - Number(a.type === 'hero') ||
              distance2(a.position, h.position) - distance2(b.position, h.position) ||
              a.index - b.index
          );
        for (const u of targets.slice(0, 3)) w.skills.hit(h, u, p.damage, rank, token);
      };
      return true;
    }
  },
};
