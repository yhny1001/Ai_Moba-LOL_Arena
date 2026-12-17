import { describe, expect, it } from 'vitest';
import {
  COMMS_BOARD_TTL_TICKS,
  COMMS_PING_MAX_PER_WINDOW,
  COMMS_PING_WINDOW_TICKS,
  COMMS_PLAN_TTL_TICKS,
  MatchScrimTelemetrySchema,
  PlayerObservationSchema,
  SEAT_IDS,
} from '@arena/protocol';
import type { CommsOperation } from '@arena/protocol';
import { updateBattlefield } from '../src/battlefield.js';
import { advance, arena, controller, statParityArena } from './fixtures.js';

const rally = { x: 8000, y: 8000 };

describe('comms v2 protocol and TeamBus', () => {
  it('rate-limits PINGs to 4 per 100-tick sliding window, drops excess silently, and skips initiation cooldown', () => {
    const w = arena();
    const pings: CommsOperation[] = [
      { kind: 'PING', pingKind: 'ENEMY_MISSING', seatId: 'R3' },
      { kind: 'PING', pingKind: 'SUMMONER_DOWN', seatId: 'R3', spell: 'flash', estReadyTick: 6000 },
      { kind: 'PING', pingKind: 'DANGER', pos: rally },
      { kind: 'PING', pingKind: 'ON_MY_WAY', pos: rally, etaTicks: 20 },
      { kind: 'PING', pingKind: 'RETREAT', pos: rally },
      { kind: 'PING', pingKind: 'VISION_HERE', pos: rally },
    ];
    const seats = controller((id, ctx) => {
      if (id !== 'B1') return {};
      if (ctx.tick < 5) return { commsOp: pings[ctx.tick]! };
      if (ctx.tick === 99) return { commsOp: pings[5]! };
      if (ctx.tick === 100) return { commsOp: pings[5]! };
      return {};
    });

    advance(w, 6, seats);
    // Ticks 0..3 -> delivered at ticks 1..4 (4 accepted). Tick 4 -> delivered at tick 5 (5th, dropped).
    expect(w.heroes.B1.bill.comms.pingsSent).toMatchObject({
      ENEMY_MISSING: 1, SUMMONER_DOWN: 1, DANGER: 1, ON_MY_WAY: 1, RETREAT: 0, VISION_HERE: 0,
    });
    expect(w.heroes.B1.bill.comms.pingsDropped).toBe(1);
    expect(w.bus.next.B1).toBe(0);
    expect(w.bus.view(w.heroes.B2).board).toHaveLength(COMMS_PING_MAX_PER_WINDOW);

    // Advance to tick 99 -> delivered at tick 100 (100 - 1 = 99 < 100, still 4 in window -> dropped!)
    advance(w, 94, seats); // w.tick becomes 100
    expect(w.heroes.B1.bill.comms.pingsDropped).toBe(2);
    expect(w.heroes.B1.bill.comms.pingsSent.VISION_HERE).toBe(0);

    // Advance 1 more tick: ctx.tick === 100 -> delivered at tick 101 (101 - 1 = 100, oldest expired -> accepted!)
    advance(w, 1, seats);
    expect(w.heroes.B1.bill.comms.pingsSent.VISION_HERE).toBe(1);
    expect(w.heroes.B1.bill.comms.pingsDropped).toBe(2);
    expect(w.bus.next.B1).toBe(0);
    expect(COMMS_PING_WINDOW_TICKS).toBe(100);
    expect(MatchScrimTelemetrySchema.parse(w.output().telemetry).seats.B1.comms.pingsDropped).toBe(2);
  });

  it('maintains 200-tick rolling board TTL and 1200-tick same-seat PLAN replacement', () => {
    const w = arena();
    const seats = controller((id, ctx) => {
      if (id === 'B1' && ctx.tick === 0) return { commsOp: { kind: 'PING', pingKind: 'DANGER', pos: rally } };
      if (id === 'B1' && ctx.tick === 1) return { commsOp: { kind: 'PING', pingKind: 'PLAN', intent: 'SPLIT_PUSH', targetPos: rally } };
      if (id === 'B2' && ctx.tick === 2) return { commsOp: { kind: 'PING', pingKind: 'PLAN', intent: 'GROUP', targetPos: rally } };
      if (id === 'B1' && ctx.tick === 10) return { commsOp: { kind: 'PING', pingKind: 'PLAN', intent: 'SETUP_VISION', targetPos: rally, etaTicks: 30 } };
      return {};
    });

    advance(w, 12, seats);
    // B1's tick-1 PLAN (delivered at tick 2) should be replaced by B1's tick-10 PLAN (delivered at tick 11),
    // while B2's PLAN (delivered at tick 3) and B1's DANGER (delivered at tick 1) remain.
    const boardAt12 = w.bus.view(w.heroes.B3).board;
    expect(boardAt12.map(m => [m.from, m.operation.kind === 'PING' ? m.operation.pingKind : m.operation.kind, m.tick])).toEqual([
      ['B1', 'DANGER', 1],
      ['B2', 'PLAN', 3],
      ['B1', 'PLAN', 11],
    ]);
    expect(w.bus.view(w.heroes.B3).inbox).toHaveLength(0);

    // Advance to tick 200: DANGER (tick 1) is still on board (1 + 200 = 201 > 200)
    advance(w, COMMS_BOARD_TTL_TICKS - 12); // w.tick === 200
    expect(w.bus.view(w.heroes.B3).board.some(m => m.operation.kind === 'PING' && m.operation.pingKind === 'DANGER')).toBe(true);
    // Advance 1 tick to 201: DANGER expires; both PLANs remain
    advance(w, 1);
    const boardAt201 = w.bus.view(w.heroes.B3).board;
    expect(boardAt201.some(m => m.operation.kind === 'PING' && m.operation.pingKind === 'DANGER')).toBe(false);
    expect(boardAt201.map(m => m.from)).toEqual(['B2', 'B1']);

    // Advance to tick 1202: B2's PLAN (tick 3) is still present; at tick 1203 it expires
    advance(w, COMMS_PLAN_TTL_TICKS + 2 - 201); // w.tick === 1202
    expect(w.bus.view(w.heroes.B3).board.map(m => m.from)).toEqual(['B2', 'B1']);
    advance(w, 1); // w.tick === 1203
    expect(w.bus.view(w.heroes.B3).board.map(m => m.from)).toEqual(['B1']);
    advance(w, 8); // w.tick === 1211
    expect(w.bus.view(w.heroes.B3).board).toEqual([]);
  });

  it('supports up to 2 concurrent contracts per side, rejects a 3rd, and routes ACK/REJECT by proposalId', () => {
    const w = arena();
    let p1 = '';
    let p2 = '';
    const seats = controller((id, ctx) => {
      if (ctx.tick === 0) {
        if (id === 'B1') return { commsOp: { kind: 'PROPOSE', intent: 'GANK', rallyPos: rally, etaTicks: 10, invitedSeats: ['B4'] } };
        if (id === 'B2') return { commsOp: { kind: 'PROPOSE', intent: 'GROUP', rallyPos: rally, etaTicks: 15, invitedSeats: ['B5'] } };
      }
      if (ctx.tick === 1) {
        p1 = ctx.comms.activeContracts[0]!.proposalId;
        p2 = ctx.comms.activeContracts[1]!.proposalId;
        if (id === 'B3') return { commsOp: { kind: 'PROPOSE', intent: 'PUSH_TOWER', rallyPos: rally, etaTicks: 10, invitedSeats: ['B4'] } };
        if (id === 'B4') return { commsOp: { kind: 'ACK', proposalId: p1, readyInTicks: 2 } };
        if (id === 'B5') return { commsOp: { kind: 'REJECT', proposalId: p2, reason: 'LANE_PRIORITY' } };
      }
      return {};
    });

    advance(w, 2, seats);
    const view = w.bus.view(w.heroes.B3);
    expect(view.activeContracts).toHaveLength(1);
    expect(view.activeContract).toEqual(view.activeContracts[0]);
    expect(view.activeContract).toMatchObject({ proposalId: p1, status: 'LOCKED_CONTRACT' });
    // B3's 3rd proposal was ignored because 2 slots were occupied when step ran
    expect(w.heroes.B3.bill.comms.proposalsSent).toBe(0);
    expect(w.heroes.B5.bill.comms.rejectsSent.LANE_PRIORITY).toBe(1);
    for (const id of SEAT_IDS) expect(PlayerObservationSchema.safeParse(w.observation(id)).success).toBe(true);
  });

  it('processes COUNTER by rejecting with BETTER_OPTION and opening a new proposal when slot & cooldown allow', () => {
    const w = arena();
    const seats = controller((id, ctx) => {
      if (ctx.tick === 0 && id === 'B1') {
        return { commsOp: { kind: 'PROPOSE', intent: 'PUSH_TOWER', rallyPos: rally, etaTicks: 10, invitedSeats: ['B2', 'B3'] } };
      }
      const first = ctx.comms.activeContracts[0];
      if (ctx.tick === 1 && id === 'B2' && first?.status === 'PENDING') {
        return { commsOp: { kind: 'COUNTER', proposalId: first.proposalId, intent: 'COUNTER_GANK', rallyPos: { x: 6500, y: 6500 }, etaTicks: 8 } };
      }
      const second = ctx.comms.activeContracts[1];
      if (ctx.tick === 2 && id === 'B1' && second?.status === 'PENDING') {
        return { commsOp: { kind: 'ACK', proposalId: second.proposalId, readyInTicks: 2 } };
      }
      return {};
    });

    advance(w, 3, seats);
    expect(w.heroes.B2.bill.comms.countersSent).toBe(1);
    expect(w.heroes.B2.bill.comms.rejectsSent.BETTER_OPTION).toBe(1);
    expect(w.heroes.B2.bill.comms.proposalsSent).toBe(1);
    expect(w.heroes.B1.bill.comms.rejectsReceived).toBe(1);
    expect(w.bus.next.B2).toBe(62);
    // Slot 0 is still PENDING (B3 hasn't answered B1's proposal), Slot 1 is LOCKED_CONTRACT (B2's counter accepted by B1)
    const active = w.bus.view(w.heroes.B3).activeContracts;
    expect(active).toHaveLength(2);
    expect(active[0]).toMatchObject({ initiator: 'B1', status: 'PENDING' });
    expect(active[0]!.responses).toEqual([{ kind: 'REJECT', seatId: 'B2', tick: 2, reason: 'BETTER_OPTION' }]);
    expect(active[1]).toMatchObject({
      initiator: 'B2',
      status: 'LOCKED_CONTRACT',
      request: { kind: 'PROPOSE', intent: 'COUNTER_GANK', invitedSeats: ['B1', 'B3'] },
    });

    // When responder is on cooldown or slots are full, COUNTER rejects with BETTER_OPTION without exceeding 2 slots or bypassing cooldown
    const w2 = arena();
    const seats2 = controller((id, ctx) => {
      if (ctx.tick === 0) {
        if (id === 'B1') return { commsOp: { kind: 'PROPOSE', intent: 'GANK', rallyPos: rally, etaTicks: 10, invitedSeats: ['B2', 'B3'] } };
        if (id === 'B2') return { commsOp: { kind: 'PROPOSE', intent: 'GROUP', rallyPos: rally, etaTicks: 10, invitedSeats: ['B4'] } };
      }
      const p1 = ctx.comms.activeContracts[0];
      if (ctx.tick === 1 && id === 'B2' && p1?.status === 'PENDING') {
        return { commsOp: { kind: 'COUNTER', proposalId: p1.proposalId, intent: 'DISENGAGE', rallyPos: rally, etaTicks: 5 } };
      }
      return {};
    });
    advance(w2, 2, seats2);
    expect(w2.heroes.B2.bill.comms.countersSent).toBe(1);
    expect(w2.heroes.B2.bill.comms.rejectsSent.BETTER_OPTION).toBe(1);
    expect(w2.heroes.B2.bill.comms.proposalsSent).toBe(1); // Only the tick-0 proposal, not the blocked counter-proposal
    expect(w2.bus.view(w2.heroes.B1).activeContracts).toHaveLength(2);
  });

  it('expires and completes new intent contracts deterministically (grubs, herald, defend, disengage, setup_vision, group)', () => {
    // 1. CONTEST_GRUBS & CONTEST_HERALD resolve targetId and close on kill
    const { w, h } = statParityArena('lux', 'zed');
    const grubs = w.monsters.find(m => m.kind === 'voidgrubs')!;
    w.tick = grubs.respawnAt; updateBattlefield(w);
    w.bus.deliver(h, { kind: 'PROPOSE', intent: 'CONTEST_GRUBS', rallyPos: grubs.home, etaTicks: 0, invitedSeats: ['B2'] });
    expect(w.bus.contracts.blue?.request).toMatchObject({ targetId: grubs.id });
    w.step();
    w.bus.deliver(w.heroes.B2, { kind: 'ACK', proposalId: w.bus.contracts.blue!.proposalId, readyInTicks: 0 });
    w.later(1, () => w.damage(h, grubs, 1000000, 'true'));
    w.step();
    expect(w.bus.contracts.blue).toBeNull();
    expect(w.bus.next.B1).toBe(w.tick);

    // 2. SETUP_VISION closes early once an allied ward is placed near rallyPos
    const { w: wVis } = statParityArena('lux', 'zed');
    wVis.bus.deliver(wVis.heroes.B1, { kind: 'PROPOSE', intent: 'SETUP_VISION', rallyPos: wVis.heroes.B1.position, etaTicks: 0, invitedSeats: ['B2'] });
    wVis.tick++;
    wVis.bus.deliver(wVis.heroes.B2, { kind: 'ACK', proposalId: wVis.bus.contracts.blue!.proposalId, readyInTicks: 0 });
    wVis.deploy(wVis.heroes.B1, 'stealth', wVis.heroes.B1.position, 3, 1800);
    wVis.bus.endResolution(wVis.tick);
    expect(wVis.bus.contracts.blue).toBeNull();

    // 3. DEFEND_STRUCTURE stays active while enemies threaten, expires after grace when threat clears
    const { w: wDef } = statParityArena('lux', 'zed');
    const tower = wDef.structures.find(s => s.id === 'blue-mid-outer')!;
    wDef.place(wDef.heroes.B1, tower.position);
    wDef.place(wDef.heroes.R1, { x: tower.position.x + 500, y: tower.position.y });
    wDef.bus.deliver(wDef.heroes.B1, { kind: 'PROPOSE', intent: 'DEFEND_STRUCTURE', targetId: tower.id, rallyPos: tower.position, etaTicks: 0, invitedSeats: ['B2'] });
    wDef.tick++;
    wDef.bus.deliver(wDef.heroes.B2, { kind: 'ACK', proposalId: wDef.bus.contracts.blue!.proposalId, readyInTicks: 0 });
    wDef.tick += 65;
    wDef.bus.endResolution(wDef.tick);
    expect(wDef.bus.contracts.blue?.status).toBe('LOCKED_CONTRACT');
    wDef.place(wDef.heroes.R1, { x: 14000, y: 14000 });
    wDef.bus.endResolution(wDef.tick);
    expect(wDef.bus.contracts.blue).toBeNull();

    // 4. DISENGAGE completes once participants have cleared enemies after grace window
    const { w: wDis } = statParityArena('lux', 'zed');
    wDis.place(wDis.heroes.B1, { x: 7000, y: 7000 });
    wDis.place(wDis.heroes.B2, { x: 7000, y: 7100 });
    wDis.place(wDis.heroes.R1, { x: 7400, y: 7000 });
    wDis.bus.deliver(wDis.heroes.B1, { kind: 'PROPOSE', intent: 'DISENGAGE', rallyPos: { x: 3000, y: 3000 }, etaTicks: 0, invitedSeats: ['B2'] });
    wDis.tick++;
    wDis.bus.deliver(wDis.heroes.B2, { kind: 'ACK', proposalId: wDis.bus.contracts.blue!.proposalId, readyInTicks: 0 });
    wDis.tick += 25;
    wDis.bus.endResolution(wDis.tick);
    expect(wDis.bus.contracts.blue?.status).toBe('LOCKED_CONTRACT');
    wDis.place(wDis.heroes.R1, { x: 12000, y: 12000 });
    wDis.bus.endResolution(wDis.tick);
    expect(wDis.bus.contracts.blue).toBeNull();
  });

  it('enforces strict cross-team isolation and deterministic stateHash across identical seeds', () => {
    const runMatch = (injectExtraPing: boolean) => {
      const w = arena({ seed: 998877 });
      const seats = controller((id, ctx) => {
        if (ctx.tick === 0 && id === 'B1') return { commsOp: { kind: 'PROPOSE', intent: 'GANK', rallyPos: rally, etaTicks: 10, invitedSeats: ['B2'] } };
        if (ctx.tick === 0 && id === 'R1') return { commsOp: { kind: 'PING', pingKind: 'PLAN', intent: 'GROUP', targetPos: rally } };
        if (ctx.tick === 1 && id === 'R2') {
          // Cross-team hijack attempt must be ignored
          const blueId = 'blue-1-B1';
          return { commsOp: { kind: 'ACK', proposalId: blueId, readyInTicks: 0 } };
        }
        if (ctx.tick === 1 && id === 'B2') return { commsOp: { kind: 'PING', pingKind: 'ASSIST_ME', targetId: 'R1' } };
        if (injectExtraPing && ctx.tick === 2 && id === 'B1') return { commsOp: { kind: 'PING', pingKind: 'DANGER', pos: rally } };
        return {};
      });
      advance(w, 6, seats);
      return w;
    };

    const w1 = runMatch(false);
    const w2 = runMatch(false);
    const w3 = runMatch(true);

    expect(w1.finalStateHash).toBe(w2.finalStateHash);
    expect(w1.finalStateHash).not.toBe(w3.finalStateHash);

    // Cross-team isolation checks
    const blueView = w1.bus.view(w1.heroes.B3);
    const redView = w1.bus.view(w1.heroes.R3);
    expect(blueView.activeContracts.every(c => c.initiator.startsWith('B'))).toBe(true);
    expect(blueView.board.every(m => m.from.startsWith('B'))).toBe(true);
    expect(redView.activeContracts).toHaveLength(0);
    expect(redView.board.every(m => m.from.startsWith('R'))).toBe(true);
    expect(w1.bus.contracts.blue?.status).toBe('PENDING'); // Red's ACK attempt didn't lock Blue's contract
    for (const id of SEAT_IDS) expect(PlayerObservationSchema.safeParse(w1.observation(id)).success).toBe(true);
  });
});
