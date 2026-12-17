import { Worker } from 'node:worker_threads';
import type { MatchSimulationOutput } from '@arena/protocol';
import type { SeriesFixture } from '@arena/scrim-runner';

export function backgroundFixture(request: SeriesFixture, signal: AbortSignal): Promise<MatchSimulationOutput> {
  signal.throwIfAborted();
  const source = import.meta.url.endsWith('.ts');
  const entry = new URL(source ? './series-worker.ts' : './series-worker.js', import.meta.url);
  // Development runs directly from TypeScript, production starts the compiled ESM worker.
  const worker = source
    ? new Worker("require('tsx/esm/api').tsImport(" + JSON.stringify(entry.href) + ", " + JSON.stringify(import.meta.url) + ")",
      { eval: true, workerData: request, execArgv: ['--conditions=development'] })
    : new Worker(entry, { workerData: request });
  const abort = () => { void worker.terminate(); };
  signal.addEventListener('abort', abort, { once: true });
  return new Promise<MatchSimulationOutput>((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error('Series worker exited before delivering a result (' + code + ')')));
  }).finally(() => signal.removeEventListener('abort', abort));
}
