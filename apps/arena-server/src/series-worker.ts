import { parentPort, workerData } from 'node:worker_threads';
import { resolveMatchSimulator, runSeriesFixture } from '@arena/scrim-runner';
import type { SeriesFixture } from '@arena/scrim-runner';

const result = await runSeriesFixture(workerData as SeriesFixture, await resolveMatchSimulator());
parentPort!.postMessage(result, result.replay?.frames.chunks.map(c => c.data.buffer as ArrayBuffer) ?? []);
