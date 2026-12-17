// Run from the repository root with packages/sim/node_modules/.bin/tsx tools/build-broadcast-records.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { POINTS } from '../apps/web/src/map/layout.ts';
import { locName } from '../apps/web/src/text/names.ts';
import { projectBroadcastRecord } from '../apps/web/src/replay/broadcast-projection.mjs';

const archive = [
  ['fixtures/matches/rift-v1.4-showcase.jsonl', '离线策略实战'],
  ['runs/arena-dota-v12-run/dpsk-v4-flash-v14-live/match.jsonl', '模型推理实战'],
  ['fixtures/matches/rift-v1.5-showcase.jsonl', '离线策略实战'],
];
const root = new URL('../', import.meta.url);
const records = archive.map(([source, sourceType]) => {
  const rows = readFileSync(new URL(source, root), 'utf8').trim().split(/\r?\n/).map(row => JSON.parse(row));
  const [header] = rows;
  const label = source.startsWith('runs/') ? header.matchId + '/match.jsonl' : source;
  return projectBroadcastRecord({header, turns: rows.slice(1, -1), footer: rows.at(-1)}, label, sourceType);
});
const output = '// Public projection of project replays. Regenerate with tools/build-broadcast-records.mjs.\nexport default [\n'
  + records.map(record => {
    const { frames, ...metadata } = record;
    return JSON.stringify(metadata).slice(0, -1) + ',"frames":[\n' + frames.map(f => JSON.stringify(f)).join(',\n') + '\n]}';
  }).join(',\n') + '\n];\n';
writeFileSync(new URL('apps/web/public/broadcast/record-snapshot.js', root), output);

const mapPoints = Object.fromEntries(Object.entries(POINTS).map(([id, point]) => [id, { ...point, name: locName(id) }]));
writeFileSync(new URL('apps/web/public/broadcast/map-points.json', root), JSON.stringify(mapPoints, null, 2) + '\n');
