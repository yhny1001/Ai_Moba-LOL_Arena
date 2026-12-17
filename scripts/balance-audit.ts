import { fork } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { auditCatalog, createAuditFixtureRunner, summarizeBalance } from '../packages/scrim-runner/src/balance-audit.js';
import type { AuditCatalog, AuditMatch } from '../packages/scrim-runner/src/balance-audit.js';

interface Batch { catalog: AuditCatalog; seed: number; matches: number; start: number; stride: number }
async function work(job: Batch) {
  const play = createAuditFixtureRunner(job.catalog,job.seed);
  for (let i = job.start; i < job.matches; i += job.stride) {
    const game = await play(i);
    await new Promise<void>((resolve,reject) => process.send!(game,e => e ? reject(e) : resolve()));
  }
  process.disconnect();
}
function count(name: string, value: string, min: number) {
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min) throw new Error('Invalid --'+name+': '+value);
  return n;
}
async function main() {
  const { values } = parseArgs({options:{
    matches:{type:'string',default:'20'}, catalog:{type:'string',default:'legacy'},
    seed:{type:'string',default:'1'}, out:{type:'string'},
  }});
  const catalog = values.catalog;
  if (catalog !== 'lol' && catalog !== 'legacy') throw new Error('--catalog must be legacy or lol');
  const matches = count('matches',values.matches!,1), seed = count('seed',values.seed!,0);
  const roster = auditCatalog(catalog);
  const workers = [], results: AuditMatch[] = [];
  const stride = Math.min(matches,4,availableParallelism());
  try {
    const pending = [];
    for (let start = 0; start < stride; start++) {
      const child = fork(fileURLToPath(import.meta.url),['--audit-worker'],{stdio:['ignore','ignore','inherit','ipc']});
      workers.push(child);
      pending.push(new Promise<void>((resolve,reject) => {
        child.on('message',(game: AuditMatch) => { results[game.index] = game; });
        child.once('error',reject);
        child.once('exit',(code,signal) => code === 0 ? resolve() : reject(new Error('Audit worker exited: '+(signal ?? code))));
        child.send({catalog,seed,matches,start,stride} satisfies Batch);
      }));
    }
    await Promise.all(pending);
  } finally {
    for (const child of workers) if (child.exitCode === null && child.signalCode === null) child.kill();
  }
  if (results.filter(Boolean).length !== matches) throw new Error('Incomplete balance audit batch');
  const report = { catalog, seed, patch:roster[0]?.lolPatch,
    sampling:'Seeded role-matched picks; consecutive fixtures swap the same teams and seed. Rates are fractions of matches.',
    banPool:catalog === 'lol' && roster.length < 20 ? 'M1 exhibition reserve pool from hero-catalog' : 'Playable bench',
    policy:catalog === 'lol' ? 'lol_baseline' : 'pro_tactician', ...summarizeBalance(roster,results) };
  const json = JSON.stringify(report,null,2)+'\n';
  if (values.out) {
    await mkdir(dirname(values.out),{recursive:true});
    await writeFile(values.out,json,{flag:'wx'});
    console.log(`Wrote ${matches} matches, ${report.champions.length} champions and ${report.tuningSuggestions.length} alerts to ${values.out}`);
  } else process.stdout.write(json);
}
if (process.argv[2] === '--audit-worker' && process.send) {
  process.once('message',(job: Batch) => { work(job).catch(error => { console.error(error); process.exit(1); }); });
} else {
  await main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
}
