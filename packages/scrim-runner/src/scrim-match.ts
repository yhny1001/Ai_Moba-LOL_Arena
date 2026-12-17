import { gzipSync } from 'node:zlib';
import { packMatchReplay, MatchScrimTelemetrySchema, SEAT_IDS } from '@arena/protocol';
import type { ScrimSimulationRequest, ScrimSimulator } from './simulator.js';
import { createMatchSeatController } from '@arena/sandbox';
import { matchDiagnostics, nexusFinish } from './diagnostics.js';
import type { SeatFiles } from './generation.js';
import { createActionReview } from './action-review.js';
import { bySeat } from './common.js';

export type ScrimMatchInput = Omit<ScrimSimulationRequest, 'seats'> & {
  files: SeatFiles;
  retainReplay?: boolean;
  retainOrders?: boolean;
};

export async function runScrimMatch({ files, retainReplay, retainOrders, ...request }: ScrimMatchInput, simulator: ScrimSimulator) {
  const seats = createMatchSeatController(files);
  // Private post-match evidence. Keep the same callback lifetime and never retain the
  // borrowed observation. Each line pairs a resulting frame with commands in SEAT_IDS order.
  const chunks: Uint8Array[] = [];
  const reviews = bySeat(() => createActionReview());
  let lines = '';
  const flush = () => {
    if (lines) chunks.push(gzipSync(lines, { level: 1 }));
    lines = '';
  };
  if (retainOrders) {
    const decide = seats.onTick;
    const orders: unknown[] = [];
    let count = 0;
    seats.onTick = (id, ctx) => {
      const reply = decide(id, ctx);
      reviews[id].observe(ctx, reply.action);
      orders[SEAT_IDS.indexOf(id)] = [reply.action, reply.fuelUsed];
      // The Rift alternates red-first and blue-first execution each tick.
      if (++count === SEAT_IDS.length) {
        const tick = ctx.tick + 1;
        lines += JSON.stringify([tick, orders]) + '\n';
        count = 0;
        if (tick % 256 === 0) flush();
      }
      return reply;
    };
  }
  try {
    const match = simulator.runMatch({ ...request, seats, recordReplay: true });
    const report = MatchScrimTelemetrySchema.parse(match.telemetry);
    if (retainReplay && !match.replay) throw new Error('Missing representative replay');
    if (retainOrders) flush();
    return {
      ...(retainReplay && match.replay && { replay: packMatchReplay(match.replay) }),
      ...(retainOrders && { orders: { data: Buffer.concat(chunks), finalStateHash: match.finalStateHash,
        byPhysicalSeat: bySeat(s => reviews[s].windows()) } }),
      report, diagnostics: matchDiagnostics(report, match.replay), finish: match.replay ? nexusFinish(match.replay) : null,
    };
  } finally {
    await seats.close();
  }
}
