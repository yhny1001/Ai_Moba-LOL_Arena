import {
  COMMS_BOARD_TTL_TICKS,
  COMMS_COOLDOWN_TICKS,
  COMMS_MAX_ACTIVE_CONTRACTS,
  COMMS_PING_MAX_PER_WINDOW,
  COMMS_PING_WINDOW_TICKS,
  COMMS_PLAN_TTL_TICKS,
  COMMS_RESPONSE_WINDOW_TICKS,
  LOL_S16_CONSTANTS,
  SEAT_IDS,
  seatsForSide,
} from '@arena/protocol';
import type { ActiveContract, CommsOperation, CommsView, ContractState, SeatId, Side } from '@arena/protocol';
import { bySeat, opposite } from './entities.js';
import type { Hero, Monster } from './entities.js';
import { distance2 } from './navigation.js';
import { pitMonsterRetired } from './s16-epics.js';
import type { RiftWorld } from './world.js';

type CommsMessage = CommsView['inbox'][number];
type LockedContract = Extract<ActiveContract, { status: 'LOCKED_CONTRACT' }>;

function boardMessageTtl(m: CommsMessage): number {
  return m.operation.kind === 'PING' && m.operation.pingKind === 'PLAN' ? COMMS_PLAN_TTL_TICKS : COMMS_BOARD_TTL_TICKS;
}

const PIT_AND_STRUCTURE_INTENTS = new Set([
  'START_BARON', 'CONTEST_DRAGON', 'CONTEST_GRUBS', 'CONTEST_HERALD',
  'PUSH_TOWER', 'SPLIT_PUSH', 'DEFEND_STRUCTURE',
]);
const V2_INTENTS = new Set([
  'DISENGAGE', 'DEFEND_STRUCTURE', 'GROUP', 'SPLIT_PUSH',
  'SETUP_VISION', 'CONTEST_GRUBS', 'CONTEST_HERALD', 'COUNTER_GANK',
]);
const V2_REJECT_REASONS = new Set(['LANE_PRIORITY', 'OBJECTIVE_CONFLICT', 'BETTER_OPTION']);

export class TeamBus {
  readonly slots: Record<Side, ActiveContract[]> = { blue: [], red: [] };
  readonly contracts: Record<Side, CommsView['activeContract']> = { blue: null, red: null };
  readonly completed: ContractState[] = [];
  readonly next = bySeat(() => 0);
  v2Touched = false;
  private readonly inbox: Record<Side, CommsMessage[]> = { blue: [], red: [] };
  private readonly board: Record<Side, CommsMessage[]> = { blue: [], red: [] };
  private readonly pingTicks: Record<SeatId, number[]> = bySeat(() => []);
  private readonly aliveAtPushLock: Record<Side, Set<Monster>> = { blue: new Set(), red: new Set() };
  private readonly views = Array<CommsView | undefined>(10);
  private busHashA = 0;
  private busHashB = 0;
  private hashDirty = true;

  constructor(private readonly world: RiftWorld) {}

  private invalidateSide(side: Side) {
    this.contracts[side] = this.slots[side][0] ?? null;
    const base = side === 'blue' ? 0 : 5;
    for (let i = base; i < base + 5; i++) this.views[i] = undefined;
    this.hashDirty = true;
  }

  hasBoardMessages(): boolean {
    return this.board.blue.length > 0 || this.board.red.length > 0;
  }

  view(h: Hero): CommsView {
    return this.views[h.index] ??= {
      activeContract: this.contracts[h.side],
      activeContracts: [...this.slots[h.side]],
      nextInitiationTick: this.next[h.seatId],
      inbox: this.inbox[h.side],
      board: this.board[h.side],
    };
  }

  pruneBoard(tick: number) {
    for (const side of ['blue', 'red'] as const) {
      const list = this.board[side];
      if (!list.length) continue;
      const kept = list.filter(m => tick < m.tick + boardMessageTtl(m));
      if (kept.length !== list.length) {
        this.board[side] = kept;
        this.invalidateSide(side);
      }
    }
  }
  private readonly announcedRespawn = new Map<Monster, number>();
  private epicAvailable(side: Side, m: Monster) {
    const w = this.world, t = w.tick;
    if (!w.lolRules || w.fog.visible(side, m)) return m.hp > 0 && !pitMonsterRetired(w, m);
    const announced = this.announcedRespawn.get(m);
    if (announced !== undefined && t < announced) return false;
    const rules = LOL_S16_CONSTANTS.monsters;
    if (m.kind === 'herald' || m.kind === 'voidgrubs') return t >= rules[m.kind].spawnTick && t < rules[m.kind].retireTick;
    if (m.kind === 'baron') return t >= rules.baron.spawnTick;
    if (m.kind === 'elder_dragon') return announced !== undefined;
    return m.kind === 'elemental_dragon' && t >= 6000 && !w.soul.blue && !w.soul.red;
  }
  private isEpic(m: Monster) {
    return this.world.pitMonsters.includes(m) || m.kind === 'elemental_dragon' || m.kind === 'elder_dragon';
  }

  closeFrame(tick: number) {
    for (const side of ['blue', 'red'] as const) {
      const sideSlots = this.slots[side];
      const boardList = this.board[side];
      if (!sideSlots.length && !this.inbox[side].length && !boardList.length) continue;
      let changed = false;
      const remaining: ActiveContract[] = [];
      for (const c of sideSlots) {
        if (c.status === 'PENDING' && tick === c.openedTick + COMMS_RESPONSE_WINDOW_TICKS) {
          const h = this.world.heroes[c.initiator];
          h.bill.comms.proposalsTimedOut++;
          this.completed.push({ ...c, status: 'ABORTED', abortedTick: tick, reason: 'TIMEOUT' });
          this.world.emit({ kind: 'contract_aborted', tick, position: h.position, proposalId: c.proposalId, side, reason: 'TIMEOUT' });
          changed = true;
        } else if (!this.world.lolRules && c.status === 'LOCKED_CONTRACT' && tick >= c.executeTick + 36) {
          changed = true;
        } else {
          remaining.push(c);
        }
      }
      if (changed) {
        this.slots[side].length = 0;
        this.slots[side].push(...remaining);
      }
      if (this.inbox[side].length) {
        this.inbox[side] = [];
        changed = true;
      }
      if (boardList.length) {
        const kept = boardList.filter(m => tick < m.tick + boardMessageTtl(m));
        if (kept.length !== boardList.length) {
          this.board[side] = kept;
          changed = true;
        }
      }
      if (changed) this.invalidateSide(side);
    }
  }

  creditTargetKill(side: Side, targetId: string) {
    const w = this.world, m = w.units.get(targetId);
    if (w.lolRules && m?.type === 'monster' && this.isEpic(m)) {
      const delay = m.kind === 'baron' ? LOL_S16_CONSTANTS.monsters.baron.respawnTicks :
        m.kind === 'elemental_dragon' ? 6000 : m.kind === 'elder_dragon' ? 7200 : Infinity;
      this.announcedRespawn.set(m, w.tick + delay);
      if (m.kind === 'elemental_dragon' && w.dragons[side] === 3) {
        this.announcedRespawn.set(w.monsters.find(camp => camp.kind === 'elder_dragon')!, w.tick + 7200);
      }
    }
    for (const c of this.slots[side]) {
      if (c.request.kind === 'PROPOSE' && c.request.targetId === targetId) {
        const prev = this.next[c.initiator];
        const nextVal = Math.min(prev, this.world.tick);
        if (nextVal !== prev) {
          this.next[c.initiator] = nextVal;
          this.invalidateSide(side);
        }
      }
    }
  }

  endResolution(tick: number) {
    for (const side of ['blue', 'red'] as const) {
      const sideSlots = this.slots[side];
      if (!sideSlots.length) continue;
      let changed = false;
      const remaining: ActiveContract[] = [];
      for (const c of sideSlots) {
        const req = c.request;
        if (c.status === 'LOCKED_CONTRACT' && req.kind === 'PROPOSE' && req.intent === 'PUSH_TOWER') {
          for (const m of this.aliveAtPushLock[side]) if (!this.epicAvailable(side, m)) this.aliveAtPushLock[side].delete(m);
        }
        const target = req.kind === 'PROPOSE' && req.targetId ? this.world.units.get(req.targetId) : undefined;
        const targetGone = req.kind === 'PROPOSE' && req.targetId &&
          (target?.type === 'monster' && this.isEpic(target) ? !this.epicAvailable(side, target) : !target?.hp);
        if (targetGone || (c.status === 'LOCKED_CONTRACT' && this.shouldExpireLocked(side, c, tick))) {
          changed = true;
        } else {
          remaining.push(c);
        }
      }
      if (changed) {
        sideSlots.length = 0;
        sideSlots.push(...remaining);
        this.invalidateSide(side);
      }
    }
  }

  private epicFor(side: Side, intent: string, targetId?: string): Monster | undefined {
    if (intent !== 'START_BARON' && intent !== 'CONTEST_DRAGON' && intent !== 'CONTEST_GRUBS' && intent !== 'CONTEST_HERALD') return;
    return this.world.monsters.find(m => (!targetId || m.id === targetId) &&
      (intent === 'START_BARON' ? ['baron', 'herald', 'voidgrubs'].includes(m.kind)
        : intent === 'CONTEST_GRUBS' ? m.kind === 'voidgrubs'
        : intent === 'CONTEST_HERALD' ? m.kind === 'herald'
        : (m.kind === 'elemental_dragon' || m.kind === 'elder_dragon')) &&
      this.epicAvailable(side, m));
  }

  private shouldExpireLocked(side: Side, c: LockedContract, tick: number): boolean {
    const w = this.world;
    if (c.request.kind === 'SOS') {
      const threat = w.units.get(c.request.threatId);
      return !w.heroes[c.initiator].hp || !threat?.hp || tick >= c.executeTick + 60;
    }
    const { intent, tactic, targetId, rallyPos, anchorSeat } = c.request;
    if (anchorSeat !== undefined && !w.heroes[anchorSeat].hp) return true;
    if (tactic !== undefined && !PIT_AND_STRUCTURE_INTENTS.has(intent)) {
      return tick >= c.executeTick + 100;
    }
    const target = targetId ? w.units.get(targetId) : undefined;
    if (intent === 'START_BARON' || intent === 'CONTEST_DRAGON' || intent === 'CONTEST_GRUBS' || intent === 'CONTEST_HERALD' ||
        intent === 'PUSH_TOWER' || intent === 'SPLIT_PUSH') {
      if (tick >= c.executeTick + 900) return true;
      if (tick < c.executeTick + 80) return false;
      const anchor = target?.type === 'monster' ? target.home : target?.position ?? rallyPos;
      const alliesPresent = w.teams[side].some(a => a.hp > 0 && distance2(a.position, anchor) <= 1500 ** 2);
      const towerIntent = intent === 'PUSH_TOWER' || intent === 'SPLIT_PUSH';
      if (!alliesPresent || (!towerIntent && target?.type !== 'monster')) return true;
      if (target?.type === 'monster') {
        if (w.lolRules && !w.fog.visible(side, target)) return false;
        const patience = LOL_S16_CONSTANTS.monsters.patienceTicks;
        if (w.activeMonsters.has(target) && (target.disengagedAt < 0 || tick - target.disengagedAt < patience)) return false;
        const nearby = (h: Hero) => h.hp > 0 && distance2(h.position, anchor) <= 1500 ** 2;
        return !w.teams[side].some(a => nearby(a) && w.teams[opposite(side)].some(e => nearby(e) &&
          Math.max(a.contributors.get(e.seatId) ?? -Infinity, e.contributors.get(a.seatId) ?? -Infinity) > tick - patience));
      }
      return false;
    }
    if (intent === 'DEFEND_STRUCTURE') {
      if (tick >= c.executeTick + 600) return true;
      if (tick < c.executeTick + 60) return false;
      const anchor = target?.position ?? rallyPos;
      const enemiesNear = w.teams[opposite(side)].some(e => e.hp > 0 && distance2(e.position, anchor) <= 1800 ** 2);
      const alliesNear = w.teams[side].some(a => a.hp > 0 && distance2(a.position, anchor) <= 1800 ** 2);
      return !enemiesNear || !alliesNear;
    }
    if (intent === 'DISENGAGE') {
      if (!w.heroes[c.initiator].hp || tick >= c.executeTick + 100) return true;
      if (tick < c.executeTick + 20) return false;
      const participants = [c.initiator, ...c.responses.filter(r => r.kind === 'ACK').map(r => r.seatId)];
      const foes = w.teams[opposite(side)];
      return !participants.some(seat => {
        const ally = w.heroes[seat];
        return ally.hp > 0 && foes.some(e => e.hp > 0 && distance2(ally.position, e.position) <= 1200 ** 2);
      });
    }
    if (intent === 'GROUP') {
      if (tick >= c.executeTick + 240) return true;
      if (tick < c.executeTick + 40) return false;
      const alliesAtRally = w.teams[side].filter(a => a.hp > 0 && distance2(a.position, rallyPos) <= 1400 ** 2).length;
      if (alliesAtRally < 2) return true;
      if (tick < c.executeTick + 120) return false;
      const participants = [c.initiator, ...c.responses.filter(r => r.kind === 'ACK').map(r => r.seatId)];
      return participants.every(seat => {
        const ally = w.heroes[seat];
        return !ally.hp || (distance2(ally.position, rallyPos) <= 1000 ** 2 && Math.max(ally.lastCombat, ally.lastDamage) < tick - 40);
      });
    }
    if (intent === 'SETUP_VISION') {
      if (tick >= c.executeTick + 160) return true;
      if (tick < c.executeTick) return false;
      return w.deployables.some(d =>
        d.type === 'ward' && d.side === side && d.hp > 0 && (d.born ?? 0) >= c.openedTick && distance2(d.position, rallyPos) <= 1200 ** 2);
    }
    if (intent === 'COUNTER_GANK') {
      if (tick >= c.executeTick + 120) return true;
      return !w.heroes[c.initiator].hp && tick >= c.executeTick + 20;
    }
    return tick >= c.executeTick + 60;
  }

  private pushBoardMessage(side: Side, message: CommsMessage) {
    if (message.operation.kind === 'PING' && message.operation.pingKind === 'PLAN') {
      this.board[side] = this.board[side].filter(
        m => !(m.from === message.from && m.operation.kind === 'PING' && m.operation.pingKind === 'PLAN'),
      );
    }
    this.board[side] = [...this.board[side], message];
  }

  private recordPushLock(side: Side) {
    const w = this.world;
    const alive = this.aliveAtPushLock[side];
    alive.clear();
    for (const m of w.monsters) {
      if (this.isEpic(m) && this.epicAvailable(side, m)) alive.add(m);
    }
  }

  deliver(h: Hero, op: CommsOperation) {
    const w = this.world, tick = w.tick, side = h.side, ledger = h.bill.comms;
    if (op.kind === 'PING') {
      this.v2Touched = true;
      const cutoff = tick - COMMS_PING_WINDOW_TICKS;
      const recent = this.pingTicks[h.seatId].filter(t => t > cutoff);
      this.pingTicks[h.seatId] = recent;
      if (recent.length >= COMMS_PING_MAX_PER_WINDOW) {
        ledger.pingsDropped++;
        this.hashDirty = true;
        return;
      }
      recent.push(tick);
      ledger.pingsSent[op.pingKind]++;
      const message: CommsMessage = { tick, from: h.seatId, proposalId: 'ping-' + side + '-' + tick + '-' + h.seatId, operation: op };
      this.inbox[side] = [...this.inbox[side], message];
      this.pushBoardMessage(side, message);
      w.emit({ kind: 'comms', tick, position: h.position, message });
      this.invalidateSide(side);
      return;
    }

    const sideSlots = this.slots[side];
    let proposalId: string;
    if (op.kind === 'PROPOSE' || op.kind === 'SOS') {
      const epic = w.lolRules && op.kind === 'PROPOSE' ? this.epicFor(side, op.intent, op.targetId) : undefined;
      if (epic && op.kind === 'PROPOSE' && !op.targetId) op = { ...op, targetId: epic.id };
      const preemptIdx = w.lolRules && (op.kind === 'SOS' || (epic && !this.aliveAtPushLock[side].has(epic)))
        ? sideSlots.findIndex(c => c.status === 'LOCKED_CONTRACT' && c.request.kind === 'PROPOSE' &&
            c.request.intent === 'PUSH_TOWER' && tick >= c.executeTick + 60)
        : -1;
      if ((preemptIdx < 0 && (sideSlots.length >= COMMS_MAX_ACTIVE_CONTRACTS || sideSlots.some(c => c.initiator === h.seatId))) || tick < this.next[h.seatId]) return;
      if (op.kind === 'PROPOSE' && op.anchorSeat !== undefined && w.heroes[op.anchorSeat]?.side !== side) return;
      const invited = op.kind === 'PROPOSE'
        ? [...op.invitedSeats]
        : seatsForSide(side).filter(id => id !== h.seatId && w.heroes[id].hp > 0 && distance2(h.position, w.heroes[id].position) <= 3500 ** 2);
      if (!invited.length || new Set(invited).size !== invited.length ||
          invited.some(id => !w.heroes[id] || w.heroes[id].side !== side || id === h.seatId)) return;
      proposalId = side + '-' + tick + '-' + h.seatId;
      const pending: ActiveContract = {
        status: 'PENDING', initiator: h.seatId, openedTick: tick, proposalId, responses: [],
        request: { ...op, invitedSeats: invited },
      };
      if (preemptIdx >= 0) sideSlots[preemptIdx] = pending;
      else sideSlots.push(pending);
      if (sideSlots.length > 1 || (op.kind === 'PROPOSE' && V2_INTENTS.has(op.intent))) this.v2Touched = true;
      this.next[h.seatId] = tick + COMMS_COOLDOWN_TICKS;
      if (op.kind === 'PROPOSE') ledger.proposalsSent++; else ledger.sosSent++;
      for (const id of invited) w.heroes[id].bill.comms.invitationsReceived++;
    } else {
      const targetProposalId = op.proposalId;
      const idx = sideSlots.findIndex(c => c.proposalId === targetProposalId);
      if (idx < 0) return;
      const c = sideSlots[idx]!;
      if (c.status !== 'PENDING' || tick <= c.openedTick || tick > c.openedTick + COMMS_RESPONSE_WINDOW_TICKS ||
          !c.request.invitedSeats.includes(h.seatId) || c.responses.some(r => r.seatId === h.seatId)) return;
      proposalId = c.proposalId;
      const origin = w.heroes[c.initiator];
      if (op.kind === 'ACK') {
        const response: ContractState['responses'][number] = { kind: 'ACK', seatId: h.seatId, tick, readyInTicks: op.readyInTicks };
        const responses = [...c.responses, response];
        ledger.acksSent++;
        origin.bill.comms.acksReceived++;
        origin.bill.comms.contractsLocked++;
        ledger.contractsLocked++;
        const executeTick = Math.max(tick + op.readyInTicks, c.openedTick + (c.request.kind === 'PROPOSE' ? c.request.etaTicks : 0));
        const contract: LockedContract = { ...c, status: 'LOCKED_CONTRACT', responses, lockedTick: tick, executeTick };
        if (w.lolRules && c.request.kind === 'PROPOSE' && c.request.intent === 'PUSH_TOWER') this.recordPushLock(side);
        sideSlots[idx] = contract;
        this.completed.push(contract);
        w.emit({ kind: 'contract_locked', tick, position: h.position, contract });
      } else if (op.kind === 'REJECT') {
        if (V2_REJECT_REASONS.has(op.reason)) this.v2Touched = true;
        const response: ContractState['responses'][number] = { kind: 'REJECT', seatId: h.seatId, tick, reason: op.reason };
        const responses = [...c.responses, response];
        ledger.rejectsSent[op.reason]++;
        origin.bill.comms.rejectsReceived++;
        if (responses.length === c.request.invitedSeats.length) {
          sideSlots.splice(idx, 1);
          this.completed.push({ ...c, responses, status: 'ABORTED', abortedTick: tick, reason: 'ALL_REJECTED' });
          w.emit({ kind: 'contract_aborted', tick, position: origin.position, proposalId, side, reason: 'ALL_REJECTED' });
        } else {
          sideSlots[idx] = { ...c, responses };
        }
      } else {
        this.v2Touched = true;
        const response: ContractState['responses'][number] = { kind: 'REJECT', seatId: h.seatId, tick, reason: 'BETTER_OPTION' };
        const responses = [...c.responses, response];
        ledger.countersSent++;
        ledger.rejectsSent.BETTER_OPTION++;
        origin.bill.comms.rejectsReceived++;
        if (responses.length === c.request.invitedSeats.length) {
          sideSlots.splice(idx, 1);
          this.completed.push({ ...c, responses, status: 'ABORTED', abortedTick: tick, reason: 'ALL_REJECTED' });
          w.emit({ kind: 'contract_aborted', tick, position: origin.position, proposalId, side, reason: 'ALL_REJECTED' });
        } else {
          sideSlots[idx] = { ...c, responses };
        }
        if (sideSlots.length < COMMS_MAX_ACTIVE_CONTRACTS && !sideSlots.some(slot => slot.initiator === h.seatId) && tick >= this.next[h.seatId]) {
          const counterInvited = [c.initiator, ...c.request.invitedSeats].filter(id => id !== h.seatId && w.heroes[id]?.side === side);
          if (counterInvited.length > 0 && new Set(counterInvited).size === counterInvited.length) {
            const epic = w.lolRules ? this.epicFor(side, op.intent, op.targetId) : undefined;
            const targetId = op.targetId ?? epic?.id;
            const counterProposalId = side + '-' + tick + '-' + h.seatId;
            sideSlots.push({
              status: 'PENDING', initiator: h.seatId, openedTick: tick, proposalId: counterProposalId, responses: [],
              request: {
                kind: 'PROPOSE', intent: op.intent, rallyPos: op.rallyPos, etaTicks: op.etaTicks,
                invitedSeats: counterInvited, ...(targetId !== undefined && { targetId }),
              },
            });
            this.next[h.seatId] = tick + COMMS_COOLDOWN_TICKS;
            ledger.proposalsSent++;
            for (const id of counterInvited) w.heroes[id].bill.comms.invitationsReceived++;
          }
        }
      }
    }
    const message: CommsMessage = { tick, from: h.seatId, proposalId, operation: op };
    this.inbox[side] = [...this.inbox[side], message];
    this.pushBoardMessage(side, message);
    w.emit({ kind: 'comms', tick, position: h.position, message });
    this.invalidateSide(side);
  }

  private recomputeHash() {
    let a = 0x811c9dc5 | 0;
    let b = 0x9e3779b9 | 0;
    const mixNum = (n: number) => { a = Math.imul(a ^ n, 16777619); };
    const mixStr = (s: string) => {
      mixNum(s.length);
      for (let i = 0; i < s.length; i++) b = Math.imul(b ^ s.charCodeAt(i), 16777619);
    };
    const mixOp = (op: CommsOperation) => {
      mixStr(op.kind);
      switch (op.kind) {
        case 'PROPOSE':
          mixStr(op.intent); mixStr(op.tactic ?? ''); mixStr(op.targetId ?? '');
          mixNum(op.rallyPos.x); mixNum(op.rallyPos.y); mixNum(op.etaTicks);
          mixStr(op.anchorSeat ?? ''); mixStr(op.needTag ?? '');
          mixNum(op.invitedSeats.length);
          for (const s of op.invitedSeats) mixStr(s);
          break;
        case 'SOS':
          mixStr(op.threatId);
          break;
        case 'ACK':
          mixStr(op.proposalId); mixNum(op.readyInTicks);
          break;
        case 'REJECT':
          mixStr(op.proposalId); mixStr(op.reason);
          break;
        case 'COUNTER':
          mixStr(op.proposalId); mixStr(op.intent);
          mixNum(op.rallyPos.x); mixNum(op.rallyPos.y); mixNum(op.etaTicks);
          mixStr(op.targetId ?? '');
          break;
        case 'PING':
          mixStr(op.pingKind);
          switch (op.pingKind) {
            case 'ENEMY_MISSING': mixStr(op.seatId); break;
            case 'SUMMONER_DOWN': mixStr(op.seatId); mixStr(op.spell); mixNum(op.estReadyTick); break;
            case 'DANGER': case 'VISION_HERE': mixNum(op.pos.x); mixNum(op.pos.y); break;
            case 'ON_MY_WAY': mixNum(op.pos.x); mixNum(op.pos.y); mixNum(op.etaTicks); break;
            case 'RETREAT': mixNum(op.pos?.x ?? -1); mixNum(op.pos?.y ?? -1); break;
            case 'PLAN':
              mixStr(op.intent); mixNum(op.targetPos?.x ?? -1); mixNum(op.targetPos?.y ?? -1);
              mixStr(op.targetId ?? ''); mixNum(op.etaTicks ?? -1);
              break;
            case 'ASSIST_ME': mixStr(op.targetId ?? ''); break;
          }
          break;
      }
    };

    for (const side of ['blue', 'red'] as const) {
      const sideSlots = this.slots[side];
      mixNum(sideSlots.length);
      for (const c of sideSlots) {
        mixStr(c.proposalId); mixStr(c.status); mixStr(c.initiator); mixNum(c.openedTick);
        mixOp(c.request);
        mixNum(c.responses.length);
        for (const r of c.responses) {
          mixStr(r.seatId); mixStr(r.kind); mixNum(r.tick);
          if (r.kind === 'ACK') mixNum(r.readyInTicks); else mixStr(r.reason);
        }
        if (c.status === 'LOCKED_CONTRACT') { mixNum(c.lockedTick); mixNum(c.executeTick); }
      }
      const boardList = this.board[side];
      mixNum(boardList.length);
      for (const m of boardList) {
        mixNum(m.tick); mixStr(m.from); mixStr(m.proposalId);
        mixOp(m.operation);
      }
    }
    for (const seat of SEAT_IDS) {
      mixNum(this.next[seat]);
      mixNum(this.world.heroes[seat].bill.comms.pingsDropped);
      const pings = this.pingTicks[seat];
      mixNum(pings.length);
      for (const t of pings) mixNum(t);
    }
    this.busHashA = a;
    this.busHashB = b;
    this.hashDirty = false;
  }

  hashPair(): readonly [number, number] {
    if (this.hashDirty) this.recomputeHash();
    return [this.busHashA, this.busHashB];
  }
}
