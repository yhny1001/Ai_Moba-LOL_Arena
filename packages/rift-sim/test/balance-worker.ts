import { parentPort } from 'node:worker_threads';
import { setImmediate } from 'node:timers/promises';
import type { LockedDraft } from '@arena/protocol';
import { CHAMPION_CATALOG, generateHeuristicPlaybook } from '../../hero-catalog/dist/index.js';
import { WORKSPACE_TEMPLATES, createMatchSeatController } from '../../sandbox/dist/index.js';
import { bySeat, opposite, type SynchronousSeatController } from '../dist/entities.js';
import { RiftWorld } from '../dist/world.js';

export interface Game { id: number; seed: number; draft: LockedDraft }
const roster = bySeat(() => WORKSPACE_TEMPLATES.pro_tactician);

async function play({ id, seed, draft }: Game) {
  const seats = createMatchSeatController(roster);
  try {
    const playbooks = { blue: generateHeuristicPlaybook('blue', draft), red: generateHeuristicPlaybook('red', draft) };
    const input = { matchId: 'mirror-' + id, seed, draft, playbooks, catalog: CHAMPION_CATALOG, recordReplay: false };
    const initial = bySeat<ReturnType<typeof seats.onMatchStart>>(() => ({ action: {}, elapsedMs: 0 }));
    const frame = bySeat<ReturnType<typeof seats.onTick>>(() => ({ action: {}, elapsedMs: 0 }));
    let peakFuel = 0;
    const live = {
      ...seats,
      onMatchStart: (seat, init) => initial[seat] = seats.onMatchStart(seat, init),
      onTick(seat, ctx) {
        const reply = seats.onTick(seat, ctx);
        peakFuel = Math.max(peakFuel, reply.fuelUsed ?? 0);
        if (id === 0) frame[seat] = reply;
        return reply;
      },
    } satisfies SynchronousSeatController;
    const w = new RiftWorld({ ...input, seats: live });
    // Reuse the first game's actual VM decisions, including any faults, to advance an independent world.
    const replaySeats = {
      contextLifetime: 'callback',
      onMatchStart: seat => initial[seat],
      onTick: seat => frame[seat],
    } satisfies SynchronousSeatController;
    const replayed = id === 0 ? new RiftWorld({ ...input, seats: replaySeats }) : null;
    while (w.step()) {
      if (replayed && !replayed.step()) throw new Error('Second simulation stopped early at tick ' + replayed.tick);
      // Give V8 a task boundary for incremental collection between complete simulation frames.
      if (w.tick % 256 === 0) await setImmediate();
    }
    if (replayed?.step()) throw new Error('Second simulation continued after tick ' + w.tick);
    const { winner, durationTicks: tick } = w.output();
    const nexus = w.units.get(opposite(winner) + '-nexus')!.hp === 0 && w.units.get(winner + '-nexus')!.hp > 0;
    const epics = w.events.filter(e => e.kind === 'epic_objective').length;
    const kills = w.events.filter(e => e.kind === 'kill' && e.killer !== null).length;
    const deaths = w.heroList.reduce((sum, hero) => sum + hero.deaths, 0);
    const decisions = w.heroList.reduce((sum, hero) => sum + hero.bill.cpu.steps, 0);
    const idleGold = w.heroList.filter(h => h.gold >= 2000 && h.inventory.filter(Boolean).length <= 4)
      .map(h => ({ seat: h.seatId, gold: h.gold, inventory: h.inventory }));
    const faults = w.heroList.flatMap(h => h.bill.faults.map(fault => ({ seat: h.seatId, ...fault })));
    const repeat = replayed && { winner: replayed.winner, tick: replayed.tick, hash: replayed.finalStateHash };
    return { id, winner, tick, peakFuel, hash: w.finalStateHash, repeat, nexus, epics, kills, deaths, decisions, idleGold, faults };
  } finally {
    await seats.close();
  }
}

export type GameResult = Awaited<ReturnType<typeof play>>;
const port = parentPort!;
port.on('message', async (job: Game | null) => {
  if (job) port.postMessage(await play(job));
  else port.close();
});
