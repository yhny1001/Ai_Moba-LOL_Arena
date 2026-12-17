import { parentPort, workerData } from 'node:worker_threads';
import { tsImport } from 'tsx/esm/api';

const { play } = await tsImport('./helpers.ts', import.meta.url);
const { events, draft, telemetry, clearedBuff, nexusHp, durationTicks, winner, finalStateHash } = await play(...workerData);
parentPort.postMessage({ events, draft, telemetry, clearedBuff, nexusHp, durationTicks, winner, finalStateHash });
