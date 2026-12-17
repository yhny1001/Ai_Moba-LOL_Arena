import { parentPort, workerData } from 'node:worker_threads';
import { LOL_CATALOG } from '../packages/hero-catalog/src/index.js';
import { probeSeatWorkspaceLiveSim } from './seat-preflight-gates.js';

parentPort.postMessage(await probeSeatWorkspaceLiveSim({ ...workerData, catalog: LOL_CATALOG }));
