import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';
import { SEAT_IDS } from '../packages/protocol/src/index.js';
import { createAuditMatrix } from './audit-166/matrix.js';
import type { AuditMatchSpec } from './audit-166/matrix.js';
import type { AuditMatchResult } from './audit-166/match.js';
import type { buildAuditReport } from './audit-166/report.js';

type AuditReport = ReturnType<typeof buildAuditReport>;
type Job = { spec: AuditMatchSpec; path: string };

type JobReply = { seed: number; ticks: number; nexus: boolean } | { seed: number; error: string };

async function workerMain() {
  const { runAuditMatch } = await import('./audit-166/match.js');
  process.on('message', async (job: Job) => {
    try {
      const result = await runAuditMatch(job.spec);
      await writeFile(job.path + '.tmp', JSON.stringify(result));
      await rename(job.path + '.tmp', job.path);
      process.send!({ seed: result.seed, ticks: result.ticks, nexus: result.nexusDestroyed } satisfies JobReply);
    } catch (error) {
      const detail = error instanceof Error ? error.stack ?? error.message : String(error);
      process.send!({ seed: job.spec.seed, error: detail } satisfies JobReply);
    }
  });
}

async function runMatrix(matrix: AuditMatchSpec[], workers: number, workdir: string) {
  const children: ChildProcess[] = [];
  const failures = new Map<number, string>();
  let next = 0, completed = 0;
  const pathFor = (seed: number) => join(workdir, seed + '.json');
  try {
    await Promise.all(Array.from({ length: Math.min(workers, matrix.length) }, () => new Promise<void>((resolve, reject) => {
      const child = fork(new URL(import.meta.url), ['--match-worker'], {
        execArgv: ['--conditions=development', '--import', 'tsx'], stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      });
      children.push(child);
      let pending: AuditMatchSpec | undefined;
      const dispatch = () => {
        pending = matrix[next++];
        if (pending) child.send({ spec: pending, path: pathFor(pending.seed) } satisfies Job);
        else child.disconnect();
      };
      child.on('error', reject);
      child.once('exit', (code, signal) => {
        if (code === 0 && !pending) resolve();
        else reject(new Error('Worker exit ' + (signal ?? code) + ', seed ' + pending?.seed));
      });
      child.on('message', (message: JobReply) => {
        if (pending?.seed !== message.seed) { reject(new Error('Worker returned an unexpected seed')); return; }
        const progress = '[' + (++completed) + '/' + matrix.length + '] seed=' + message.seed;
        if ('error' in message) {
          failures.set(message.seed, message.error);
          console.error(progress + ' failed');
        } else console.log(progress + ' ticks=' + message.ticks + ' nexus=' + message.nexus);
        dispatch();
      });
      dispatch();
    })));
    assert.equal(completed, matrix.length);
    if (failures.size) {
      const details = matrix.filter(spec => failures.has(spec.seed))
        .map(spec => 'seed=' + spec.seed + '\n' + failures.get(spec.seed));
      throw new Error(failures.size + ' match(es) failed. Per-match files retained in ' + workdir + '\n' + details.join('\n'));
    }
    return await Promise.all(matrix.map(async spec => {
      const result: AuditMatchResult = JSON.parse(await readFile(pathFor(spec.seed), 'utf8'));
      assert.deepEqual(result.spec, spec);
      assert.equal(result.seed, spec.seed);
      SEAT_IDS.forEach((id, i) => {
        const { heroId, role, team } = result.final.seats[id];
        const seat = spec.seats[i]!;
        assert.deepEqual([heroId, role, team], [seat.heroId, seat.role, seat.team]);
      });
      return result;
    }));
  } finally {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    'out-prefix': { type: 'string' }, workers: { type: 'string' }, compare: { type: 'string' },
  } });
  const prefix = values['out-prefix'];
  if (!prefix || !isAbsolute(prefix)) throw new Error('Pass --out-prefix <absolute-path>');
  const workers = Number(values.workers ?? Math.min(6, Math.max(4, availableParallelism() - 1)));
  if (!Number.isSafeInteger(workers) || workers < 1) throw new Error('--workers must be a positive integer');
  const matrix = createAuditMatrix();
  const before: AuditReport | undefined = values.compare ? JSON.parse(await readFile(values.compare, 'utf8')) : undefined;
  if (before) assert.deepEqual(before.matches.map(m => m.spec), matrix, 'Comparison requires identical seeds, sides, picks and roles');
  await mkdir(dirname(prefix), { recursive: true });
  const workdir = await mkdtemp(join(tmpdir(), 'audit-166-'));
  console.log('Starting ' + matrix.length + ' matches with ' + Math.min(matrix.length, workers) + ' workers. Per-match files: ' + workdir);
  const { buildAuditReport, renderAuditMarkdown } = await import('./audit-166/report.js');
  const start = performance.now();
  const matches = await runMatrix(matrix, workers, workdir);
  if (before) matches.forEach((match, i) =>
    assert.deepEqual(match.assignments, before.matches[i]!.assignments, 'Comparison requires identical summoners, keystones and jungle pets'));
  const report = buildAuditReport(matches);
  const outputs = [['.json', JSON.stringify(report)], ['.md', renderAuditMarkdown(report, before)]] as const;
  for (const [ext, content] of outputs) {
    const path = prefix + ext;
    const temporary = path + '.' + process.pid + '.tmp';
    await writeFile(temporary, content + '\n');
    await rename(temporary, path);
  }
  await rm(workdir, { recursive: true });
  console.log('Wrote ' + prefix + '.{json,md} in ' + ((performance.now() - start) / 1000).toFixed(1) + ' s');
  const failed = report.roundTwoChecks.filter(c => c.mark !== 'PASS');
  if (failed.length || !report.promptBudget.passed || report.promptBudget.seats.length !== matrix.length * SEAT_IDS.length) {
    console.error('Round 2 acceptance failed.', failed.map(c => [c.label,c.stats[c.statistic],c.reference]),
      {promptBytes:report.promptBudget.maximum, baseBytes:report.promptBudget.baseBytes, workspaceBytes:report.promptBudget.workspaceBytes});
    process.exitCode = 1;
  }
  const coverage = report.coverage;
  if (matches.some(match => !match.nexusDestroyed || match.emergencyLimitReached)
      || coverage.primary !== coverage.catalog || coverage.qualifiedFlex !== coverage.extra
      || coverage.duplicateSeeds || coverage.duplicateHeroSeeds.length) {
    console.error('Audit did not complete the required matrix.', JSON.stringify(coverage));
    process.exitCode = 1;
  }
}

await (process.argv[2] === '--match-worker' ? workerMain() : main()).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
