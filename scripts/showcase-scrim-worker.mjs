import { parentPort, workerData } from 'node:worker_threads';

const dev = process.execArgv.some(
  (arg, idx, arr) =>
    arg === '--conditions=development' ||
    arg.startsWith('--conditions=development,') ||
    (arg === '--conditions' && arr[idx + 1] === 'development'),
);
const [{ createRiftSimulator }, { runScrimMatch }] = await Promise.all([
  import(dev ? '../packages/rift-sim/src/index.ts' : '../packages/rift-sim/dist/index.js'),
  import(dev ? '../packages/scrim-runner/src/scrim-match.ts' : '../packages/scrim-runner/dist/scrim-match.js'),
]);

parentPort.postMessage(await runScrimMatch(workerData, createRiftSimulator()));
