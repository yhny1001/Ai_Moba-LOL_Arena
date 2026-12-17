// Staging only the selected takes keeps unrelated broadcasts and full replays out of the bundle.
import {existsSync, mkdirSync, linkSync, readFileSync, readdirSync, unlinkSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const dest = root + 'out/clash-work/public/';
const source = root + 'out/clash-work/';
for (const folder of ['fonts', 'art', 'battle']) mkdirSync(dest + folder, {recursive: true});
function put(src, path) {
  if (existsSync(dest + path)) unlinkSync(dest + path);
  linkSync(src, dest + path);
}
for (const p of ['anton.ttf', 'rajdhani-semibold.ttf', 'rajdhani-bold.ttf'])
  put(root + 'public/fonts/' + p, 'fonts/' + p);
for (const [code, name] of [
  ['us', 'aml'],
  ['cn', 'cnl'],
])
  put(root + 'public/game2/identity/emblem_' + code + '.png', 'art/' + name + '.png');
for (const name of readdirSync(root + 'public/clash/art').filter((n) => n.endsWith('.png')))
  put(root + 'public/clash/art/' + name, 'art/' + name);
const takes = [];
const index = (id) => (id[0] === 'B' ? 0 : 5) + Number(id.slice(1)) - 1;
for (const key of [
  'reign',
  'comeback',
  'gemini',
  'glm',
  'grok',
  'qwen',
  'muse',
  'seed',
  'mid',
  'claude',
  'deepseek',
  'edge',
  'burst',
  'kimi',
  'answer',
  'rival',
  'strike',
]) {
  const path = source + 'shots/' + key;
  const {players, ledger, events, from} = JSON.parse(readFileSync(path + '.json', 'utf8'));
  // Three of the source cameras finish a pan at the beginning. Keep the portrait on screen until they settle.
  const trim = {glm: 15, seed: 87, claude: 84}[key] || 0;
  const focus =
    {
      reign: 'gpt',
      comeback: 'deepseek',
      mid: 'claude',
      edge: 'gpt',
      burst: 'gpt',
      answer: 'gpt',
      rival: 'gpt',
      strike: 'deepseek',
    }[key] || key;
  const seat = players.findIndex((p) => p.toLowerCase() === focus);
  const news = events
    .filter((e) => e.kind === 'kill' || e.kind === 'epic_objective')
    .map((e) => ({
      tick: e.tick,
      f: ledger.findIndex((m) => m[0] >= e.tick) - trim,
      actor: index(e.killer ?? e.slayer),
      target: e.victim ? index(e.victim) : -1,
      assists: (e.assists ?? []).map(index),
      stolen: e.stolen || false,
    }));
  takes.push({key, from: from + trim, trim, players, focus, seat, ledger: ledger.slice(trim), news});
  put(path + '.mp4', 'battle/' + key + '.mp4');
}
writeFileSync(
  dest + 'cut.json',
  JSON.stringify({
    takes,
    captions: JSON.parse(readFileSync(source + 'captions.json', 'utf8')),
    images: readdirSync(dest + 'art')
      .filter((n) => n.endsWith('.png'))
      .map((n) => n.split('.')[0]),
  }),
);
put(source + 'mix.m4a', 'mix.m4a');
