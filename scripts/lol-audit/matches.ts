import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { LOL_PRIMARY_ROLE_OVERRIDES } from '../../packages/hero-catalog/src/lol/role-pool.js';
import { LANE_ROLES, SEAT_IDS, TICK_RATE_HZ, sideOf, roleOf } from '../../packages/protocol/src/index.js';
import type { SeatId } from '../../packages/protocol/src/index.js';
import { auditCatalog, createAuditFixtureRunner } from '../../packages/scrim-runner/src/balance-audit.js';
import type { AuditMatch } from '../../packages/scrim-runner/src/balance-audit.js';
import { bySeat, gameSeedFor } from '../../packages/scrim-runner/src/common.js';
import { frozenLolSnapshot } from '../../packages/scrim-runner/src/lol-priors.js';

const seed = 162301;
function median(values: number[]) {
  const sorted = [...values].sort((a,b)=>a-b);
  const m = Math.floor(sorted.length/2);
  return sorted.length % 2 ? sorted[m]! : (sorted[m-1]!+sorted[m]!)/2;
}
// Treat both sides of one seeded fixture as one independent matchup. Tied pairs
// provide no sign for the exact two-sided test.
export function mirrorWinProbability(wins: number, losses: number) {
  const n = wins+losses;
  if (!n) return 1;
  let term = 2 ** -n, tail = term;
  for (let k=1;k<=Math.min(wins,losses);k++) {
    term *= (n-k+1)/k;
    tail += term;
  }
  return Math.min(1,2*tail);
}
type Lineup = Record<SeatId,string>;
const primary = (h: ReturnType<typeof frozenLolSnapshot>['champions'][number]) => LOL_PRIMARY_ROLE_OVERRIDES[h.slug] ?? h.lane;
export function matchSchedule(full: boolean): Lineup[] {
  const champions = frozenLolSnapshot().champions;
  const result: Lineup[] = [];
  for (let rotation = 0; rotation < (full ? 2 : 1); rotation++) {
    const lanes = new Map(LANE_ROLES.map((role, r) => {
      const pool = champions.filter(h => primary(h) === role).map(h => h.slug).sort();
      for (let i = pool.length - 1; i > 0; i--) {
        const j = gameSeedFor(seed + r + rotation * 10,i,true) % (i + 1);
        [pool[i], pool[j]] = [pool[j]!, pool[i]!];
      }
      return [role,pool] as const;
    }));
    const pairs = full ? Math.ceil(Math.max(...[...lanes.values()].map(p => p.length))/2) : 1;
    for (let pair = 0; pair < pairs; pair++) result.push(bySeat(seat => {
      const pool = lanes.get(roleOf(seat))!;
      return pool[(2 * pair + Number(sideOf(seat) === 'red')) % pool.length]!;
    }));
  }
  return result;
}

type Job = { index: number; lineup: Lineup };
async function playGames(schedule: Lineup[]) {
  const count = schedule.length * 2;
  const matches: AuditMatch[] = [];
  const children = [];
  let next = 0, finished = 0;
  try {
    const pending = [];
    for (let i = 0; i < Math.min(4,availableParallelism(),count); i++) {
      const worker = fork(fileURLToPath(import.meta.url),['--lol-audit-match-worker'],{stdio:['ignore','ignore','inherit','ipc']});
      children.push(worker);
      pending.push(new Promise<void>((resolve,reject) => {
        const dispatch = () => {
          if (next >= count) { worker.disconnect(); return; }
          const index = next++;
          worker.send({index,lineup:schedule[Math.floor(index/2)]!} satisfies Job);
        };
        worker.on('message',(m: AuditMatch) => {
          matches[m.index] = m;
          const noDamage=SEAT_IDS.filter(s=>m.seats[s].damageToChampions===0).map(s=>m.seats[s].championId);
          process.stderr.write('LoL audit match '+(++finished)+'/'+count+' completed (fixture '+m.index+', '+m.ticks+
            ' ticks, nexus='+m.nexusDestroyed+', faults='+m.faults+', zeroDamage='+noDamage.join(',')+').\n');
          dispatch();
        });
        worker.once('error',reject);
        worker.once('exit',(code,signal) => code === 0 ? resolve() : reject(new Error('Match worker exited '+(signal ?? code))));
        dispatch();
      }));
    }
    await Promise.all(pending);
  } finally { for (const child of children) if (child.exitCode === null) child.kill(); }
  if (matches.filter(Boolean).length !== count) throw new Error('Incomplete match schedule');
  return matches;
}

if (process.argv[2] === '--lol-audit-match-worker') {
  const play = createAuditFixtureRunner('lol',seed);
  process.on('message',async (job: Job) => process.send!(await play(job.index, job.lineup)));
}

export async function runMatches(full: boolean) {
  const catalog = auditCatalog('lol');
  const schedule = matchSchedule(full);
  const matches = await playGames(schedule);
  const violations: string[] = [];
  const samples = matches.flatMap(m => {
    if (!m.nexusDestroyed) violations.push('Match '+m.index+' ended with the enemy Nexus alive.');
    if (m.faults) violations.push('Match '+m.index+' seatFaults='+m.faults);
    return SEAT_IDS.map(seat => {
      const h = m.seats[seat], side = sideOf(seat);
      const teamDamage = SEAT_IDS.filter(s => sideOf(s) === side).reduce((sum,s) => sum+m.seats[s].damageToChampions,0);
      return { ...h, game:m.index, minutes:m.ticks / (60*TICK_RATE_HZ), won:m.nexusDestroyed ? Number(m.winner === side) : null,
        share: teamDamage ? h.damageToChampions/teamDamage : null };
    });
  });
  const average = (a: number[]) => a.length ? a.reduce((s,v) => s+v,0)/a.length : null;
  function distribution(values: number[]) {
    if (!values.length) return null;
    const ordered = [...values].sort((a,b)=>a-b);
    const quantile = (p:number) => {
      const i=(ordered.length-1)*p, lo=Math.floor(i), hi=Math.ceil(i);
      return ordered[lo]! + (ordered[hi]!-ordered[lo]!)*(i-lo);
    };
    return {min:ordered[0]!,p25:quantile(.25),median:quantile(.5),p75:quantile(.75),max:ordered.at(-1)!};
  }
  function metrics(s: typeof samples) {
    const valid = s.flatMap(v => v.won === null ? [] : [v.won]);
    const total = (f: (v: typeof s[number]) => number) => s.reduce((n,v) => n+f(v),0);
    const kills = total(v => v.kills), deaths = total(v => v.deaths), assists = total(v => v.assists!);
    return { games:s.length, distinctMatches:new Set(s.map(v => v.game)).size, mirrorPairs:new Set(s.map(v => Math.floor(v.game/2))).size,
      completedSamples:valid.length, wins:valid.reduce((a,b) => a+b,0), winRate:average(valid), kills,deaths,assists,
      kda:s.length ? (kills+assists)/Math.max(1,deaths) : null, dpm:average(s.map(v => v.damageToChampions/v.minutes)),
      damageShare:average(s.flatMap(v => v.share === null ? [] : [v.share])), durationMinutes:average(s.map(v => v.minutes)),
      distributions:{dpm:distribution(s.map(v=>v.damageToChampions/v.minutes)),
        kda:distribution(s.map(v=>(v.kills+v.assists!)/Math.max(1,v.deaths))),
        minutes:distribution(s.map(v=>v.minutes)),
        damageShare:distribution(s.flatMap(v=>v.share===null ? [] : [v.share]))},
      seatFaults:total(v => v.faults!) };
  }
  const frozen = new Map(frozenLolSnapshot().champions.map(h => [h.slug,h]));
  const rows = catalog.map(h => {
    const src = frozen.get(h.slug)!;
    const m = metrics(samples.filter(s => s.championId === h.slug));
    if (full && m.mirrorPairs < 2) violations.push(h.slug+' has fewer than two mirror pairs');
    if (m.dpm === 0) violations.push(h.slug+' dealt zero champion damage across '+m.games+' appearances');
    const pairs = new Map<number,number>();
    for (const entry of samples) if (entry.championId === h.slug && entry.won !== null) {
      const pair = Math.floor(entry.game/2);
      pairs.set(pair,(pairs.get(pair) ?? 0) + (entry.won ? 1 : -1));
    }
    const signs = [...pairs.values()];
    const wonPairs = signs.filter(s=>s>0).length, lostPairs = signs.filter(s=>s<0).length;
    return {slug:h.slug,class:h.class,lane:primary(src),milestone:src.milestone,...m,
      wonPairs,lostPairs,splitPairs:signs.length-wonPairs-lostPairs,winProbability:mirrorWinProbability(wonPairs,lostPairs)};
  });
  const groups = (key: 'class'|'milestone'|'lane') => Object.fromEntries([...new Set(rows.map(r => r[key]))].map(name => {
    const members = new Set(rows.filter(r => r[key] === name).map(r => r.slug));
    return [name, metrics(samples.filter(s => members.has(s.championId)))];
  }));
  // Compare to other champions played in the same seat role with the same baseline.
  // Require both a large absolute fold difference and a robust distribution outlier.
  const balanceOutliers: {slug:string; metric:string; observed:number; reference:number}[] = [];
  if (full) {
    for (const row of rows) {
      if (row.dpm === null || row.dpm <= 0) continue;
      const peers = rows.filter(r=>r.slug!==row.slug && r.lane===row.lane && r.dpm!==null && r.dpm>0).map(r=>Math.log(r.dpm!));
      if (peers.length < 5) continue;
      const middle=median(peers), spread=1.4826*median(peers.map(v=>Math.abs(v-middle)));
      const discrepancy=Math.abs(Math.log(row.dpm)-middle);
      if (discrepancy>Math.log(3) && discrepancy>4*spread) {
        balanceOutliers.push({slug:row.slug,metric:'DPM by lane',observed:row.dpm,reference:Math.exp(middle)});
      }
    }
    const probabilities = [...rows].sort((a,b)=>a.winProbability-b.winProbability);
    for (const [i,row] of probabilities.entries()) {
      const threshold = .05/(probabilities.length-i);
      if (row.winProbability>threshold) break;
      balanceOutliers.push({slug:row.slug,metric:'mirrored win sign test',observed:row.winProbability,reference:threshold});
    }
    for (const out of balanceOutliers) violations.push(out.slug+' '+out.metric+' '+out.observed+' reference '+out.reference);
  }
  const extremes = rows.filter(r => r.games > 0).flatMap(r => {
    const alerts: string[] = [];
    if (r.winRate === 1 || r.winRate === 0) alerts.push('All Nexus results identical in this small sample');
    if (r.damageShare !== null && r.damageShare >= 0.6) alerts.push('At least 60% of allied champion damage');
    if (r.damageShare !== null && r.damageShare <= 0.02) alerts.push('At most 2% of allied champion damage');
    if (r.seatFaults > 0) alerts.push('Seat fault recorded');
    return alerts.length ? [{slug:r.slug, games:r.games, mirrorPairs:r.mirrorPairs, winRate:r.winRate, damageShare:r.damageShare, alerts}] : [];
  });
  return {rows,violations,summary:{full,covered:rows.filter(r => r.games).length,total:rows.length,matches:matches.length,
    mirrorPairs:schedule.length,nexusFinishes:matches.filter(m => m.nexusDestroyed).length,seatFaults:matches.reduce((s,m) => s+m.faults,0),
    extremes, balanceOutliers, byClass:groups('class'),byMilestone:groups('milestone'),byLane:groups('lane'),
    interpretation:'Games in each mirror pair use identical lineups and seed with sides exchanged. Small correlated samples describe this baseline and do not estimate population win rates. DPM flags require a threefold lane-median difference and four scaled log-MADs. Win flags use a two-sided paired sign test with Holm familywise alpha .05. Group games count seat appearances. KDA uses summed kills and assists divided by max(1, summed deaths). Damage share is the mean fraction of allied champion damage.',
    fixtures:matches.map(m => ({index:m.index,seed:gameSeedFor(seed,Math.floor(m.index/2),true),winner:m.nexusDestroyed ? m.winner : null,ticks:m.ticks,hash:m.finalStateHash,seatFaults:m.faults,lineup:bySeat(seat => m.seats[seat].championId),
      seats:bySeat(seat=>{const h=m.seats[seat];return {champion:h.championId,kills:h.kills,deaths:h.deaths,assists:h.assists,
        damageToChampions:h.damageToChampions,seatFaults:h.faults};})}))}};
}
