import {
  COMMS_BOARD_TTL_TICKS,
  COMMS_COOLDOWN_TICKS,
  COMMS_MAX_ACTIVE_CONTRACTS,
  COMMS_PING_MAX_PER_WINDOW,
  COMMS_PING_WINDOW_TICKS,
  COMMS_PLAN_TTL_TICKS,
  COMMS_RESPONSE_WINDOW_TICKS,
  seatsForSide,
  sideOf,
} from '@arena/protocol';
import type { CommsOperation, CommsView, ReplayEvent, SeatId, Side, Vec2 } from '@arena/protocol';
import { bySeat } from './common.js';
import type { emptyMetrics } from './telemetry.js';

type Contract = NonNullable<CommsView['activeContract']>;
type Message = CommsView['inbox'][number];
type Bill = ReturnType<typeof emptyMetrics>['comms'];

function boardMessageTtl(m: Message): number {
  return m.operation.kind === 'PING' && m.operation.pingKind === 'PLAN' ? COMMS_PLAN_TTL_TICKS : COMMS_BOARD_TTL_TICKS;
}

export class TeamBus {
  private active: Record<Side, Contract[]> = { blue: [], red: [] };
  private next = bySeat(() => 0);
  private mail: Message[] = [];
  private board: Record<Side, Message[]> = { blue: [], red: [] };
  private pingTicks: Record<SeatId, number[]> = bySeat(() => []);
  constructor(
    private bill: (id: SeatId) => Bill,
    private emit: (event: ReplayEvent) => void,
  ) {}

  advance(tick: number, position: (id: SeatId) => Vec2) {
    this.mail = this.mail.filter((m) => m.tick >= tick);
    for (const side of ['blue', 'red'] as const) {
      this.board[side] = this.board[side].filter((m) => tick < m.tick + boardMessageTtl(m));
      const remaining: Contract[] = [];
      for (const c of this.active[side]) {
        if (c.status === 'PENDING' && tick > c.openedTick + COMMS_RESPONSE_WINDOW_TICKS) {
          this.bill(c.initiator).proposalsTimedOut++;
          this.emit({
            kind: 'contract_aborted',
            tick: c.openedTick + COMMS_RESPONSE_WINDOW_TICKS,
            position: position(c.initiator),
            proposalId: c.proposalId,
            side,
            reason: 'TIMEOUT',
          });
        } else if (c.status === 'LOCKED_CONTRACT' && tick > c.executeTick) {
          continue;
        } else {
          remaining.push(c);
        }
      }
      this.active[side] = remaining;
    }
  }
  view(id: SeatId, tick: number): CommsView {
    const side = sideOf(id);
    const contracts = this.active[side];
    return {
      activeContract: contracts[0] ?? null,
      activeContracts: [...contracts],
      nextInitiationTick: this.next[id],
      inbox: this.mail.filter((m) => m.tick === tick && sideOf(m.from) === side && m.from !== id),
      board: this.board[side].filter((m) => m.tick <= tick),
    };
  }
  private pushBoard(side: Side, message: Message) {
    if (message.operation.kind === 'PING' && message.operation.pingKind === 'PLAN') {
      this.board[side] = this.board[side].filter(
        (m) => !(m.from === message.from && m.operation.kind === 'PING' && m.operation.pingKind === 'PLAN'),
      );
    }
    this.board[side].push(message);
  }
  submit(id: SeatId, op: CommsOperation, tick: number, position: (id: SeatId) => Vec2) {
    const side = sideOf(id),
      sideContracts = this.active[side],
      b = this.bill(id);
    if (op.kind === 'PING') {
      const cutoff = tick - COMMS_PING_WINDOW_TICKS;
      const recent = this.pingTicks[id].filter((t) => t > cutoff);
      this.pingTicks[id] = recent;
      if (recent.length >= COMMS_PING_MAX_PER_WINDOW) {
        b.pingsDropped++;
        return;
      }
      recent.push(tick);
      b.pingsSent[op.pingKind]++;
      const message: Message = { from: id, tick, proposalId: 'ping-' + id + '-' + tick, operation: op };
      this.emit({ kind: 'comms', tick, position: position(id), message });
      const delivered = { ...message, tick: tick + 1 };
      this.mail.push(delivered);
      this.pushBoard(side, delivered);
      return;
    }
    let proposalId: string;
    if (op.kind === 'PROPOSE' || op.kind === 'SOS') {
      if (sideContracts.length >= COMMS_MAX_ACTIVE_CONTRACTS || sideContracts.some((c) => c.initiator === id) || tick < this.next[id]) return;
      const invited =
        op.kind === 'PROPOSE'
          ? op.invitedSeats
          : seatsForSide(side)
              .filter((s) => s !== id)
              .sort(
                (a, b) =>
                  Math.hypot(position(a).x - position(id).x, position(a).y - position(id).y) -
                  Math.hypot(position(b).x - position(id).x, position(b).y - position(id).y),
              )
              .slice(0, 2);
      if (!invited.length || invited.some((s) => s === id || sideOf(s) !== side)) return;
      proposalId = id + '-' + tick;
      this.next[id] = tick + COMMS_COOLDOWN_TICKS;
      sideContracts.push({
        proposalId,
        initiator: id,
        openedTick: tick,
        status: 'PENDING',
        request: { ...op, invitedSeats: invited },
        responses: [],
      });
      if (op.kind === 'SOS') b.sosSent++;
      else b.proposalsSent++;
      for (const seat of invited) this.bill(seat).invitationsReceived++;
    } else {
      const idx = sideContracts.findIndex((c) => c.proposalId === op.proposalId);
      if (idx < 0) return;
      const current = sideContracts[idx]!;
      if (
        current.status !== 'PENDING' ||
        tick <= current.openedTick ||
        !current.request.invitedSeats.includes(id) ||
        current.responses.some((r) => r.seatId === id)
      )
        return;
      proposalId = op.proposalId;
      if (op.kind === 'ACK') {
        const response = { kind: op.kind, readyInTicks: op.readyInTicks, seatId: id, tick };
        const responses = [...current.responses, response];
        const sender = this.bill(current.initiator);
        b.acksSent++;
        b.contractsLocked++;
        sender.acksReceived++;
        sender.contractsLocked++;
        const contract = {
          ...current,
          status: 'LOCKED_CONTRACT' as const,
          lockedTick: tick,
          responses,
          executeTick: Math.max(
            tick + op.readyInTicks,
            current.openedTick + (current.request.kind === 'PROPOSE' ? current.request.etaTicks : 0),
          ),
        };
        sideContracts[idx] = contract;
        this.emit({ kind: 'contract_locked', tick, position: position(id), contract });
      } else if (op.kind === 'REJECT') {
        const response = { kind: op.kind, reason: op.reason, seatId: id, tick };
        const responses = [...current.responses, response];
        b.rejectsSent[op.reason]++;
        this.bill(current.initiator).rejectsReceived++;
        if (responses.length === current.request.invitedSeats.length) {
          sideContracts.splice(idx, 1);
          this.emit({
            kind: 'contract_aborted',
            tick,
            position: position(id),
            proposalId,
            side,
            reason: 'ALL_REJECTED',
          });
        } else sideContracts[idx] = { ...current, responses };
      } else {
        const response = { kind: 'REJECT' as const, reason: 'BETTER_OPTION' as const, seatId: id, tick };
        const responses = [...current.responses, response];
        b.countersSent++;
        b.rejectsSent.BETTER_OPTION++;
        this.bill(current.initiator).rejectsReceived++;
        if (responses.length === current.request.invitedSeats.length) {
          sideContracts.splice(idx, 1);
          this.emit({
            kind: 'contract_aborted',
            tick,
            position: position(id),
            proposalId,
            side,
            reason: 'ALL_REJECTED',
          });
        } else sideContracts[idx] = { ...current, responses };
        if (sideContracts.length < COMMS_MAX_ACTIVE_CONTRACTS && !sideContracts.some((c) => c.initiator === id) && tick >= this.next[id]) {
          const invited = [current.initiator, ...current.request.invitedSeats].filter(
            (s) => s !== id && sideOf(s) === side,
          );
          if (invited.length && new Set(invited).size === invited.length) {
            this.next[id] = tick + COMMS_COOLDOWN_TICKS;
            sideContracts.push({
              proposalId: id + '-' + tick,
              initiator: id,
              openedTick: tick,
              status: 'PENDING',
              request: {
                kind: 'PROPOSE',
                intent: op.intent,
                rallyPos: op.rallyPos,
                etaTicks: op.etaTicks,
                invitedSeats: invited,
                ...(op.targetId !== undefined && { targetId: op.targetId }),
              },
              responses: [],
            });
            b.proposalsSent++;
            for (const seat of invited) this.bill(seat).invitationsReceived++;
          }
        }
      }
    }
    const message: Message = { from: id, tick, proposalId, operation: op };
    this.emit({ kind: 'comms', tick, position: position(id), message });
    const delivered = { ...message, tick: tick + 1 };
    this.mail.push(delivered);
    this.pushBoard(side, delivered);
  }
}
