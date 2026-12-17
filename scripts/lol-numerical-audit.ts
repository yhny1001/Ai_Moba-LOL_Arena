import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runSource } from './lol-audit/source.js';
import { runMatches } from './lol-audit/matches.js';
import { DEFAULT_LOL_PATCH } from '../packages/protocol/src/index.js';

export async function numericalAudit(full: boolean) {
  const source = runSource();
  const matches = await runMatches(full);
  const { runTargets } = await import('./lol-audit/targets.js');
  const targets = runTargets();
  const bySlug = new Map(targets.rows.map(row => [row.slug, row]));
  const champions = matches.rows.map(row => {
    const target = bySlug.get(row.slug);
    const combos = target?.cases.flatMap(c => c.trials.filter(test => test.trial === 'combo')) ?? [];
    return {slug:row.slug, class:row.class, milestone:row.milestone,
      combo:combos.map(c => ({level:c.level,target:c.target,damage:c.damage60,percent:c.hpPercent})),
      matches:row.games, dpm:row.dpm, kda:row.kda, winRate:row.winRate, minutes:row.durationMinutes, damageShare:row.damageShare};
  });
  const violations = [...source.violations, ...targets.violations, ...matches.violations];
  return {patch:DEFAULT_LOL_PATCH,mode:full?'full-matches':'quick',champions,source,targets,matches,violations};
}

async function main() {
  const {values} = parseArgs({options:{json:{type:'string'}, 'full-matches':{type:'boolean'},quick:{type:'boolean'}}});
  if (values.quick && values['full-matches']) throw new Error('Choose --quick or --full-matches');
  const report=await numericalAudit(!!values['full-matches']);
  console.log('Patch %s | %s | source %d | targets %d | 5v5 %d champions in %d games | seat faults %d',
    report.patch,report.mode,report.source.rows.length,report.targets.rows.length,report.matches.summary.covered,
    report.matches.summary.matches,report.matches.summary.seatFaults);
  console.log('Source reconciliation', JSON.stringify(report.source.summary));
  console.log('Target combo completion',JSON.stringify(report.targets.summary.comboCompletion));
  console.log(['Hero','Class','Phase','L6 squishy/tank %','L13 squishy/tank %','games','DPM','KDA','minutes','damage %','win %'].join('\t'));
  const format = (n:number|null,scale=1) => n === null ? '—' : (n*scale).toFixed(1);
  for (const h of report.champions) {
    const burst = (level:number) => h.combo.filter(c=>c.level===level).map(c=>format(c.percent)).join('/');
    console.log([h.slug,h.class,h.milestone,burst(6),burst(13),h.matches,format(h.dpm),format(h.kda),format(h.minutes),
      format(h.damageShare,100),format(h.winRate,100)].join('\t'));
  }
  console.log(['Group','Name','seat appearances','DPM','KDA','minutes','damage %','win %'].join('\t'));
  const groups = [
    ['Class',report.matches.summary.byClass],
    ['Lane',report.matches.summary.byLane],
    ['Milestone',report.matches.summary.byMilestone],
  ] as const;
  for (const [kind,group] of groups) for (const [name,values] of Object.entries(group)) {
    console.log([kind,name,values.games,format(values.dpm),format(values.kda),format(values.durationMinutes),
      format(values.damageShare,100),format(values.winRate,100)].join('\t'));
  }
  console.log('Sample extremes',JSON.stringify(report.matches.summary.extremes));
  console.log('Confirmed balance outliers',JSON.stringify(report.matches.summary.balanceOutliers));
  console.log('Violations',report.violations.length);
  for (const item of report.violations) console.error(item);
  if (values.json) {
    const path=resolve(values.json), tmp=path+'.'+randomUUID()+'.tmp';
    await mkdir(dirname(path),{recursive:true});
    try { await writeFile(tmp,JSON.stringify(report)+'\n',{flag:'wx'}); await rename(tmp,path); }
    finally { await rm(tmp,{force:true}); }
    console.log('Report',path);
  }
  if (report.violations.length) process.exitCode=1;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch(err=>{console.error(err);process.exitCode=1;});
}
