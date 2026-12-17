// From the repo root with the arena viewer and local replay API running.
// node --conditions=development --import tsx worlds-pv/scripts/capture-pulse.mts
import {openCaptureBrowser, chromeBinary} from '../../apps/arena-server/src/export-cdp.ts';
import {shots, tickAt} from './live-shots.mts';
import {clash} from './clash-shots.mts';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {unpackMatchReplay, SEAT_IDS, FAMILIES, RIFT_MAP_SPEC} from '../../packages/protocol/src/index.ts';
import {ReplayIndex, latest} from '../../apps/arena-web/src/services/replayIndex.ts';
import {bySeat, resolveChampion, S16_CATALOG} from '../../apps/arena-web/src/data/catalog.ts';
import {resolveBoard} from '../../apps/arena-web/src/hud/autoBoard.ts';
import {CombatCues} from '../../apps/arena-web/src/stage/combatCues.ts';
import {BroadcastFraming} from '../../apps/arena-web/src/stage/broadcastFraming.ts';

const isClash = process.argv.includes('--clash');
const dir = resolve('worlds-pv/out', isClash ? 'clash-work' : 'live-work', 'shots');
mkdirSync(dir, {recursive: true});
const args = process.argv.slice(2).filter((a) => a !== '--clash');
for (const [key, shot] of Object.entries(isClash ? clash : shots)) {
  if (args.length && !args.includes(key)) continue;
  const root =
    'root' in shot
      ? resolve(shot.root)
      : resolve('data/showcase/series', shot.series, 'replays', shot.series + '-game-1');
  const match = root.split('/').at(-1)!;
  const manifest = JSON.parse(readFileSync(resolve(root, 'manifest.json'), 'utf8'));
  const index = new ReplayIndex(unpackMatchReplay(manifest, readFileSync(resolve(root, 'frames.bin'))));
  const roster = manifest.header.roster;
  const champs = bySeat((id) => resolveChampion(roster[id].championId, S16_CATALOG)!);
  const base = bySeat((id) => champs[id].baseStats.health);
  const combat = new CombatCues(index, base, champs),
    framing = new BroadcastFraming(index, combat, champs);
  framing.camera.aspect = 16 / 9;
  framing.camera.updateProjectionMatrix();
  const players = SEAT_IDS.map((id) => FAMILIES[roster[id].family as keyof typeof FAMILIES].displayName);
  const from = tickAt(shot, 0),
    frameCount = shot.ramp[shot.ramp.length - 1][0];
  const events = manifest.events.filter(
    (e: {kind: string; tick: number}) =>
      e.tick >= from &&
      e.tick < tickAt(shot, frameCount) &&
      ['kill', 'epic_objective', 'structure_destroyed', 'cast', 'missile_hit'].includes(e.kind),
  );
  const units = ['baron', 'elemental-dragon', 'red-nexus', 'blue-nexus'].map((id) =>
    manifest.entities.findIndex((e: {id: string}) => e.id === id),
  );
  const ledger = [],
    shorts = [];
  for (let f = -180; f < frameCount; f++) {
    const tick = tickAt(shot, f);
    const states = index.frame(tick);
    const view = framing.sample(tick, 1 / 60, 'auto', resolveBoard('auto', index, tick, 'B3').seat, states, {
      cinematic: true,
      cinematicStrength: 0,
      offline: true,
    });
    if (f < 0) continue;
    const center = [],
      edges = [],
      dead = [];
    const playerStates = SEAT_IDS.map((id, j) => {
      const st = states[index.heroes[id]],
        max = latest(index.stats[id], tick)?.maxHp || base[id];
      const alive = !!(st && st.hp > 0 && st.pose !== 'dead');
      const pv = st && view.projectViewport(st, 0.4);
      if (!alive) dead.push(players[j]);
      else if (pv?.inView)
        (Math.abs(pv.ndcX) <= 0.65 && Math.abs(pv.ndcY) <= 0.68 ? center : edges).push(players[j]);
      return [
        alive ? Math.round(Math.min(1000, (1000 * st!.hp) / max)) : 0,
        Math.round(((st?.x || 0) * 1000) / RIFT_MAP_SPEC.width),
        Math.round(((st?.y || 0) * 1000) / RIFT_MAP_SPEC.height),
        pv ? Math.round((1 + pv.ndcX) * 960) : -1,
        pv ? Math.round((1 - pv.ndcY) * 540) : -1,
      ];
    });
    const hp = units.map((i) => Math.round(states[i]?.hp ?? 0));
    ledger.push([Math.round(tick * 100) / 100, playerStates, hp]);
    if (f % 30 === 0 || view.jumped)
      shorts.push({f, sec: (f + shot.from) / 60, tick, center, edges, dead, hp, desired: framing.desired});
  }
  writeFileSync(
    resolve(dir, key + '.json'),
    JSON.stringify({key, match, players, from: shot.from, ledger, events, shorts}),
  );
  console.log(key, match, frameCount, players.join(','), new Date().toISOString());
  const url = new URL('http://127.0.0.1:5173');
  url.search = new URLSearchParams({
    export: '1',
    replay: match,
    ...(!isClash ? {seriesId: shot.series} : {}),
    hud: 'full',
    board: 'auto',
    camera: 'auto',
    exportApi: 'http://127.0.0.1:3001',
  }).toString();
  const controller = new AbortController();
  const profile = mkdtempSync(resolve(tmpdir(), 'arena-pulse-'));
  const b = await openCaptureBrowser(await chromeBinary(), profile, url.href, 1280, 720, controller.signal, 2);
  const p = b.first;
  try {
    if (p.meta.matchId !== match) throw Error('Mismatched replay ' + p.meta.matchId);
    await p.evaluate(
      `(()=>{let style=document.createElement('style');style.textContent='.broadcast-dock,.seat-stack,.broadcast-edition,.ann-feed,.score-wrap,.broadcast-stories,.live-combat-feed,.map-desk{display:none!important}.world-label{filter:drop-shadow(0 1px 2px #00152399)}';document.head.append(style)})()`,
    );
    await p.evaluate(
      `(async()=>{let a=window.__ARENA_EXPORT__;for(let i=-180;i<0;i++)await a.stepTo(${from}+i/3,1/60,{resetCamera:i===-180,preRoll:true});})()`,
    );
    const enc = spawn(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-y',
        '-f',
        'image2pipe',
        '-framerate',
        '60',
        '-vcodec',
        'mjpeg',
        '-i',
        'pipe:0',
        '-an',
        '-vf',
        'scale=out_color_matrix=bt709:in_range=full:out_range=tv,format=yuv420p',
        '-c:v',
        'h264_videotoolbox',
        '-b:v',
        '80M',
        '-g',
        '60',
        '-color_primaries',
        'bt709',
        '-color_trc',
        'bt709',
        '-colorspace',
        'bt709',
        '-movflags',
        '+faststart',
        resolve(dir, key + '.mp4'),
      ],
      {stdio: ['pipe', 'ignore', 'inherit']},
    );
    const done = once(enc, 'close');
    try {
      for (let f = 0; f < frameCount; f++) {
        await p.evaluate('window.__ARENA_EXPORT__.stepTo(' + tickAt(shot, f) + ',1/60)');
        const buf = await p.screenshot();
        if (!enc.stdin.write(buf)) await once(enc.stdin, 'drain');
        if (f % 120 === 0) console.log(key, f, '/', frameCount);
      }
    } finally {
      enc.stdin.end();
    }
    if ((await done)[0] !== 0) throw Error('Could not encode ' + key);
  } finally {
    await b.close();
    controller.abort();
    rmSync(profile, {recursive: true});
  }
  console.log('finished', key);
}
