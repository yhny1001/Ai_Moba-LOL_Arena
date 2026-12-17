import { expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { availableParallelism, freemem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { CS_SAMPLE_TICK, DRAFT_STEPS, LANES, SEAT_IDS, mirrorLane, mirrorPoint, readReplaySnapshot } from '@arena/protocol';
import type { FearlessHistory, LockedDraft } from '@arena/protocol';
import { HeuristicDraftCoach, lockDraft, createDraftState,
  applyDraftSelection, appendCompletedGameToFearlessHistory } from '../../hero-catalog/src/index.js';
import { EMERGENCY_MAX_TICKS, RiftWorld, headingFromDelta } from '../src/index.js';
import { bySeat, opposite } from '../src/entities.js';
import { spawnMinion, spawnWave, towerTarget, updateBattlefield } from '../src/battlefield.js';
import { distance2 } from '../src/navigation.js';
import { advance, arena, controller, request } from './fixtures.js';
import type { Game, GameResult } from './balance-worker.js';

let firstGame: GameResult | undefined;

function swapDraft(draft: LockedDraft): LockedDraft {
  const history = draft.history.map(g => ({ gameNumber: g.gameNumber, picks: { blue: g.picks.red, red: g.picks.blue } }));
  let state = createDraftState({ history });
  for (const step of DRAFT_STEPS) {
    const taken = state.selections.filter(s => s.action === step.action && s.side === step.side).length;
    const choices = draft.selections.filter(s => s.action === step.action && s.side === opposite(step.side));
    state = applyDraftSelection(state, choices[taken]!.championId);
  }
  return lockDraft(state, { assignments: bySeat((_, i) => draft.assignments[SEAT_IDS[(i + 5) % 10]!]) });
}

function pairedGames() {
  const games: Game[] = [];
  // The second BO5 coach scouts the first series' picks. Fearless history restarts for each series.
  for (let series = 0; series < 2; series++) {
    let history: FearlessHistory = [];
    const previous = games.filter(g => g.id % 2 === 0).flatMap(g => g.draft.selections.filter(s => s.action === 'pick'));
    const opponentExposure = { blue: previous.filter(s => s.side === 'red').map(s => s.championId),
      red: previous.filter(s => s.side === 'blue').map(s => s.championId) };
    for (let game = 1; game <= 5; game++) {
      const { lockedDraft: draft } = new HeuristicDraftCoach({ history, opponentExposure }).run();
      const pair = series * 5 + game - 1, seed = 1 + pair;
      games.push({ id: 2 * pair, seed, draft }, { id: 2 * pair + 1, seed, draft: swapDraft(draft) });
      if (game < 5) history = appendCompletedGameToFearlessHistory(history, draft);
    }
  }
  return games;
}

async function playGames(games: Game[]) {
  // Compile once. The worker isolates then load production ESM without a TypeScript loader per core.
  const packages = fileURLToPath(new URL('../../', import.meta.url));
  const compiler = createRequire(import.meta.url).resolve('typescript/bin/tsc');
  execFileSync(process.execPath, [compiler, '-b', 'hero-catalog', 'sandbox'], { cwd: packages });
  const workers: Worker[] = [], results: GameResult[] = [];
  // Each game owns ten VMs. Leave room for their heaps when a shared runner is under memory pressure.
  const memorySlots = Math.max(1, Math.floor(freemem() / (512 * 1024 ** 2)));
  const concurrency = Math.min(10, Math.max(1, availableParallelism() - 1), memorySlots, games.length);
  let next = 0;
  try {
    await Promise.all(Array.from({ length: concurrency }, () => new Promise<void>((resolve, reject) => {
      const worker = new Worker(new URL('./balance-worker.ts', import.meta.url), {
        execArgv: ['--experimental-strip-types'],
      });
      workers.push(worker);
      const dispatch = () => worker.postMessage(games[next++] ?? null);
      worker.on('message', (game: GameResult) => {
        process.stdout.write(`Mirror game ${game.id + 1}: ${game.winner}, ${(game.tick / 1200).toFixed(2)} min, ${game.kills} kills, ${game.deaths} deaths, ${game.epics} epics, ${game.faults.length} faults, peak fuel ${game.peakFuel}\n`);
        for (const { seat, tick, kind, stack } of game.faults)
          process.stdout.write(`  ${seat} tick ${tick} ${kind}: ${stack}\n`);
        results[game.id] = game;
        dispatch();
      });
      worker.once('error', reject);
      worker.once('exit', code => code ? reject(new Error('Balance worker exited with code ' + code)) : resolve());
      dispatch();
    })));
    return results;
  } finally {
    await Promise.all(workers.map(worker => worker.terminate()));
  }
}

it('finishes 20 uncapped pro_tactician games with paired rosters, competitive sides and contested objectives', async () => {
  const games = pairedGames();
  expect(new Set(games.filter(g => g.id % 2 === 0).map(g => SEAT_IDS.map(id => g.draft.assignments[id].championId).join(','))).size).toBe(10);
  const start = performance.now();
  const results = await playGames(games);
  expect(results).toHaveLength(20);
  firstGame = results[0];
  const decisions = results.reduce((total, game) => total + game.decisions, 0);
  process.stdout.write(`${decisions} VM seat decisions in ${((performance.now() - start) / 1000).toFixed(2)} s\n`);
  const times = results.map(r => r.tick).sort((a, b) => a - b);
  const min = times[0]!, median = (times[9]! + times[10]!) / 2, max = times[19]!;
  const blueWins = results.filter(r => r.winner === 'blue').length, epics = results.reduce((n, r) => n + r.epics, 0) / 20;
  const kills = results.map(r => r.kills).sort((a,b) => a-b);
  const medianKills = (kills[9]! + kills[10]!) / 2;
  process.stdout.write(`Blue wins ${blueWins}/20 | min/median/max ${[min, median, max].map(t => (t / 1200).toFixed(2)).join('/')} min | ${kills[0]}/${medianKills}/${kills[19]} kills | avgEpics ${epics.toFixed(2)}\n`);
  for (const game of results) {
    expect(game.decisions).toBe(SEAT_IDS.length * game.tick);
    if (game.tick >= 36000) expect.soft(game.idleGold, 'late-game shopping game ' + (game.id + 1)).toEqual([]);
    expect.soft(game.faults, 'sandbox faults game ' + (game.id + 1)).toEqual([]);
  }
  expect(results.every(r => r.nexus && r.tick < EMERGENCY_MAX_TICKS)).toBe(true);
  expect(results.every(r => r.kills >= 16 && r.kills <= 85 && r.deaths < 90)).toBe(true);
  expect(medianKills).toBeGreaterThanOrEqual(30); expect(medianKills).toBeLessThanOrEqual(62);
  expect(min).toBeGreaterThanOrEqual(24000); expect(max).toBeLessThanOrEqual(72000);
  expect(median).toBeGreaterThanOrEqual(27*1200); expect(median).toBeLessThanOrEqual(42*1200);
  expect(epics).toBeGreaterThanOrEqual(3);
  expect(blueWins).toBeGreaterThanOrEqual(6); expect(blueWins).toBeLessThanOrEqual(14);
}, 60 * 60 * 1000);

it('repeats an uncapped pro match exactly given the same seed and seat decisions', async () => {
  const game = firstGame ?? (await playGames(pairedGames().slice(0, 1)))[0]!;
  expect(game.nexus).toBe(true);
  expect(game.tick).toBeLessThan(EMERGENCY_MAX_TICKS);
  expect(game.repeat).toEqual({ hash: game.hash, winner: game.winner, tick: game.tick });
  process.stdout.write(`Identical inputs: ${game.winner}, ${game.tick} ticks, hash ${game.hash}\n`);
}, 15 * 60 * 1000);

it('reserves finite tick budgets for explicit requests and settles stalled games at the emergency guard', () => {
  for (const maxTicks of [undefined, 0, -1, NaN, Infinity, -Infinity])
    expect(new RiftWorld(request({ maxTicks })).maxTicks).toBe(EMERGENCY_MAX_TICKS);
  const bounded = new RiftWorld(request({ maxTicks: 4.9 }));
  while (bounded.step()) { /* exhaust the four-tick sample */ }
  expect(bounded.tick).toBe(4);
  const guard = new RiftWorld(request());
  // Record the required ten-minute CS sample before jumping to the guard.
  guard.tick = CS_SAMPLE_TICK - 1;
  guard.step();
  guard.tick = EMERGENCY_MAX_TICKS - 1;
  expect(guard.step()).toBe(true);
  expect(guard.step()).toBe(false);
  expect(guard.tick).toBe(EMERGENCY_MAX_TICKS);
  for (const id of ['blue-nexus', 'red-nexus']) expect(guard.units.get(id)!.hp).toBeGreaterThan(0);
  expect(['blue', 'red']).toContain(guard.winner);
  expect(guard.output()).toMatchObject({ durationTicks: EMERGENCY_MAX_TICKS, winner: guard.winner });
});

it.each([1, 2])('updates both shields before simultaneous lethal attacks on tick %i', tick => {
  const w = arena(), blue = w.heroes.B1, red = w.heroes.R1;
  w.place(red, { x: blue.position.x + 100, y: blue.position.y }); w.fog.refresh();
  for (const [hero, foe] of [[blue, red], [red, blue]] as const) {
    hero.hp = 1; hero.shield = 2000; hero.shieldUntil = tick; hero.attackAt = tick; hero.attackTarget = foe;
  }
  w.tick = tick - 1;
  const reads: { seat: string; tick: number; blueHp: number; redHp: number }[] = [];
  w.step(controller((seat, ctx) => {
    reads.push({ seat, tick: ctx.tick, blueHp: blue.hp, redHp: red.hp });
    return {};
  }));
  expect(new Set(reads.map(r => r.seat)).size).toBe(10);
  expect(reads.every(r => r.tick === tick - 1 && r.blueHp === 1 && r.redHp === 1)).toBe(true);
  expect([blue.hp > 0, red.hp > 0]).toEqual(tick & 1 ? [false, true] : [true, false]);
});

it('records model headings and snapshots the aim of a stationary unit-targeted auto-attack', () => {
  expect([[0,-1],[1,0],[0,1],[-1,0],[100,100],[-100,-100]].map(([x,y]) => headingFromDelta(x!,y!)))
    .toEqual([0,90,180,270,135,315]);
  const w = arena({ recordReplay: true }), h = w.heroes.B1, e = w.heroes.R1;
  w.place(h, { x: 7700, y: 8100 }); w.place(e, { x: 7800, y: 7900 }); advance(w, 1);
  const snapshot = () => readReplaySnapshot(w.output().replay!.frames.chunks, w.tick);
  expect([snapshot().get(h.index)!.headingDeg, snapshot().get(e.index)!.headingDeg]).toEqual([135, 315]);
  const aim = { x: 7840, y: 8100 };
  w.place(e, aim); w.fog.refresh();
  advance(w, 1, controller(id => id === h.id ? { cast: { slot: 'AA', targetUnitId: e.id } } : {}));
  expect(h.velocity).toEqual({ x: 0, y: 0 });
  expect(snapshot().get(h.index)).toMatchObject({ headingDeg: 90, pose: 'attack' });
  w.place(e, { x: 7800, y: 8200 }); advance(w, 3);
  expect(snapshot().get(h.index)).toMatchObject({ headingDeg: 135, pose: 'attack' });
  expect(w.events.find(event => event.kind === 'cast')).toMatchObject({ slot: 'AA', targetId: e.id, targetPos: aim });
});

it('mirrors each formation slot, speed roll and walkable waypoint across waves', () => {
  const w = new RiftWorld(request());
  for (const wave of [1, 2, 3]) {
    w.tick = wave * 600;
    const start = w.minions.length; spawnWave(w);
    const units = w.minions.slice(start);
    expect(units[0]!.side).toBe(wave & 1 ? 'red' : 'blue');
    for (const lane of LANES) {
      const blue = units.filter(m => m.side === 'blue' && m.lane === lane);
      const red = units.filter(m => m.side === 'red' && m.lane === mirrorLane(lane));
      for (const [i, m] of blue.entries()) {
        const other = red[i]!;
        expect(other.position).toEqual(mirrorPoint(m.position));
        expect(other.speed).toBe(m.speed);
        expect(other.waypoints.slice().reverse()).toEqual(m.waypoints.map(mirrorPoint));
        expect([m.position, ...m.waypoints].every(p => w.nav.isWalkable(p))).toBe(true);
      }
    }
  }
  w.nav.addWall({ x: 7800, y: 8000 }, { x: 8200, y: 8000 }, 220);
  const start = w.minions.length; spawnWave(w);
  for (const m of w.minions.slice(start)) expect(m.waypoints.every(p => w.nav.isWalkable(p))).toBe(true);
});

it('alternates equal-distance tower and spatial target ties', () => {
  const w = arena(), tower = w.turrets.find(t => t.id === 'blue-mid-outer')!, { x, y } = tower.position;
  const left = spawnMinion(w, 'red', 'mid', 'melee', { x: x - 50, y });
  const right = spawnMinion(w, 'red', 'mid', 'melee', { x: x + 50, y });
  for (const tick of [0, 1]) {
    w.tick = tick;
    const target = tick ? right : left;
    expect(towerTarget(w, tower)).toBe(target);
    expect(w.space.nearest(tower.position, 50, u => u.type === 'minion', 'red', Boolean(tick & 1))).toBe(target);
    expect(w.enemiesIn(w.heroes.B1, tower.position, 50)[0]).toBe(target);
  }
});

it.each(['blue', 'red'] as const)('steers the %s wave from the enemy Nexus waypoint to the surviving gate', side => {
  const w = arena(), foe = opposite(side);
  w.tick = 36001;
  const nexus = w.units.get(foe + '-nexus')!, gate = w.units.get(foe + '-gate-2')!;
  w.units.get(foe + '-mid-crystal')!.hp = w.units.get(foe + '-gate-1')!.hp = 0;
  const minion = spawnMinion(w, side, 'mid', 'super', nexus.position);
  minion.waypoint = side === 'blue' ? minion.waypoints.length - 1 : 0;
  const distance = distance2(minion.position, gate.position);
  expect(distance).toBeGreaterThan(750 ** 2);
  for (let i = 0; i < 12; i++) { w.tick++; updateBattlefield(w); }
  expect(minion.target).toBe(gate);
  expect(distance2(minion.position, gate.position)).toBeLessThan(distance);
});

it('keeps first-wave melee bodies apart and shows their ten-tick attack swings at the wave clash', () => {
  const w = new RiftWorld(request());
  w.tick = 599; w.step();
  const melee = w.minions.filter(m => m.side === 'blue' && m.lane === 'mid' && m.kind === 'melee');
  let samples = 0;
  while (w.tick < 1199) {
    w.step();
    if (melee.some(m => !m.hp) || !melee.some(m => m.target?.type === 'minion' && m.lastAttackTick > 0)) continue;
    for (const [i, m] of melee.entries()) {
      for (const other of melee.slice(i + 1)) expect(distance2(m.position, other.position)).toBeGreaterThanOrEqual(35 ** 2);
      if (!m.velocity.x && !m.velocity.y && m.target?.hp && w.tick < m.lastAttackTick + 10) {
        samples++; expect(m.pose).toBe('attack');
      }
    }
  }
  expect(samples).toBeGreaterThan(10);
});

it('separates active allies and keeps recalling heroes, opponents and fountain occupants in place', () => {
  const w = new RiftWorld(request()), { B1: a, B2: b, R1: enemy } = w.heroes, p = { x: 8000, y: 8000 };
  for (const h of [a, b, enemy]) w.place(h, p);
  b.recallAt = 200; w.step();
  expect([a.position, b.position, enemy.position]).toEqual([p, p, p]);
  b.recallAt = 0; w.step();
  expect(distance2(a.position, b.position)).toBe(60 ** 2);
  expect(enemy.position).toEqual(p); expect(w.heroes.R2.position).toEqual(w.heroes.R3.position);
});

it('reduces unsupported siege damage by 66% on towers, inhibitors and the Nexus', () => {
  const w = arena(), h = w.heroes.B1;
  w.tick = 16800;
  for (const id of ['red-mid-outer','red-mid-inner','red-mid-inhibitor','red-mid-crystal','red-gate-1','red-gate-2','red-nexus']) {
    const s = w.structures.find(s => s.id === id)!, p = s.position;
    const near = { x: p.x - 900, y: p.y }, far = { x: p.x - 901, y: p.y };
    const minion = spawnMinion(w, h.side, 'mid', 'melee', far);
    const base = 100 * (100 + s.resistance);
    for (const type of ['physical', 'magic'] as const) {
      s.hp = s.maxHp;
      // Keep the structure alive for every measurement, including the final Nexus.
      expect(w.damage(h, s, base / 10, type)).toBe(340);
      w.place(minion, near); expect(w.damage(h, s, base / 10, type)).toBe(1000);
      w.place(minion, far);
    }
    const herald = w.deploy(h, 'herald', near, 500, 100);
    expect(w.damage(h, s, base / 10, 'physical')).toBe(1000);
    w.damage(w.heroes.R1, herald, herald.hp, 'true'); w.damage(w.heroes.R1, minion, minion.hp, 'true');
    expect(w.damage(h, s, 100, 'true')).toBe(100);
    w.damage(h, s, s.hp, 'true');
  }
});

it('heats turret shots to 140%, 180% and 220% and resets on a minion volley', () => {
  const w = arena(), h = w.heroes.B1, s = w.structures.find(t => t.id === 'red-mid-outer')!;
  w.place(h, { x: s.position.x - 200, y: s.position.y }); w.fog.refresh();
  h.stats.armor = 0; h.hp = h.maxHp = 5000;
  for (const [i, expected] of [160, 224, 288, 352, 352].entries()) {
    const hp = h.hp;
    w.tick = 1 + 20 * i; updateBattlefield(w);
    expect(hp - h.hp).toBe(expected); expect(s.heading).toBe(270);
  }
  const m = spawnMinion(w, 'blue', 'mid', 'super', s.position), hp = m.hp;
  const inRange = { ...h.position };
  expect(towerTarget(w, s)).toBe(h);
  w.place(h, { x: s.position.x - 900, y: s.position.y }); w.fog.refresh();
  w.tick += 20; updateBattlefield(w);
  expect(hp - m.hp).toBe(145); expect(m.incomingTowerDamagePerTick).toBe(Math.ceil(145 / 20));
  w.damage(w.heroes.R1, m, m.hp, 'true');
  w.place(h, inRange); w.fog.refresh();
  const before = h.hp; w.tick += 20; updateBattlefield(w); expect(before - h.hp).toBe(160);
});

it('strengthens late waves, halves wave-clear damage in the Baron aura and preserves turret damage', () => {
  const w = arena(), blue = w.heroes.B1, red = w.heroes.R1, p = blue.position;
  const opening = spawnMinion(w, 'blue', 'mid', 'siege', p);
  w.tick = 42000;
  const siege = spawnMinion(w, 'blue', 'mid', 'siege', p);
  expect(siege.maxHp).toBeGreaterThan(opening.maxHp * 2);
  expect(siege.attackDamage).toBeGreaterThan(opening.attackDamage * 2);
  expect(siege.siegeMultiplier).toBeGreaterThan(opening.siegeMultiplier);
  const clear = w.damage(red, siege, 220, 'physical');
  blue.baronBuff = w.tick + 3600;
  expect(w.damage(red, siege, 220, 'physical')).toBe(clear / 2);
  const tower = w.turrets.find(s => s.side === 'red')!;
  expect(w.damage(tower, siege, 220, 'physical')).toBe(clear);
  expect(w.damage(red, siege, 100, 'true')).toBe(100);
});

it('applies Elder true-damage burn, executes at exactly 20% and opens longer late respawn windows', () => {
  const w = arena(), h = w.heroes.B1, e = w.heroes.R1;
  w.tick = 38400; e.level = 18; e.hp -= 100; h.elderBuff = w.tick + 3000;
  w.damage(h, e, 1, 'true', 'attack');
  expect(e.burns).toMatchObject([{ amount: 37, remaining: 3, magic: false }]);
  const before = e.hp; advance(w, 20);
  expect(e.hp).toBe(before + 2 - 37);
  e.maxHp = 1000; e.hp = 201;
  w.damage(h, e, 1, 'true'); expect(e.hp).toBe(0);
  const respawnDelay = e.respawnAt - w.tick; expect(respawnDelay).toBeGreaterThanOrEqual(800);
  w.tick = 54000; e.hp = e.maxHp;
  w.damage(h, e, e.hp, 'true');
  expect(e.respawnAt - w.tick).toBeGreaterThan(respawnDelay);
  expect(e.respawnAt - w.tick).toBe(65 * 20);
});
