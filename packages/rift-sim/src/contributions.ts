import type { CombatContribution, SeatId } from '@arena/protocol';
import type { Hero, Unit } from './entities.js';

type Disable = 'stunned' | 'rooted' | 'suppressed' | 'airborneUntil' | 'taunted' | 'polymorphed' | 'forcedMove';
type Claim = { source: SeatId; field: Disable; until: number };

function expiry(h: Hero, field: Disable) {
  if (field !== 'forcedMove') return h[field];
  const move = h.forcedMove;
  return move?.hostile ? move.start + move.ticks : 0;
}

/** Replay-only accounting. Never writes to a hero, event stream or gameplay hash. */
export class CombatLog {
  readonly entries: CombatContribution[] = [];
  private readonly active = new Map<Hero, Claim[]>();
  private readonly last = new Map<Hero, CombatContribution>();
  private readonly blocked = new WeakMap<Hero['temporaryShields'][number], number>();

  record(tick: number, source: SeatId, target: Hero, kind: CombatContribution['kind'], amount: number) {
    if (source === target.seatId || amount <= 0) return;
    const entry = { tick, kind, source, target: target.seatId, position: { ...target.position }, amount,
      ...(kind === 'damage' && { hp: target.hp, maxHp: target.maxHp }) };
    this.entries.push(entry);
    return entry;
  }

  blockedControl(tick: number, target: Hero, layer: Hero['temporaryShields'][number]) {
    // Multi-part CC and repeated zone checks can hit the same shield more than once.
    if (this.blocked.get(layer) === layer.expires) return;
    this.blocked.set(layer, layer.expires);
    this.record(tick, layer.source, target, 'block', 1);
  }

  control(source: Hero, target: Unit, field: Disable) {
    if (target.type !== 'hero' || source.side === target.side || !target.hp) return;
    const claims = this.active.get(target) ?? [];
    const until = expiry(target, field);
    if (field !== 'forcedMove' && claims.some(c => c.field === field && c.until >= until)) return;
    claims.push({ source: source.seatId, field, until });
    this.active.set(target, claims);
  }

  capture(tick: number) {
    for (const [target, claims] of this.active) {
      // Count the actual disabled frames. Cleanse, death and an early wall collision
      // end a claim. On overlap the first disable owns the frame, never both.
      const live = target.hp ? claims.filter(c => c.until > tick && expiry(target, c.field) > tick &&
        (c.field !== 'forcedMove' || target.forcedMove?.source.seatId === c.source)) : [];
      if (!live.length) { this.active.delete(target); continue; }
      this.active.set(target, live);
      // A hostile carry or knockback can make its victim untargetable in flight.
      const first = target.stasis > tick ? live.find(c => c.field === 'forcedMove' || c.field === 'suppressed') : live[0];
      if (!first) continue;
      const prior = this.last.get(target);
      if (prior?.source === first.source && prior.tick + prior.amount === tick) prior.amount++;
      else this.last.set(target, this.record(tick, first.source, target, 'control', 1)!);
    }
  }
}
