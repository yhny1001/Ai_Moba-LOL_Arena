import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinyin } from 'pinyin-pro';
import sharp from 'sharp';

const root = fileURLToPath(new URL('../', import.meta.url));
const cache = path.join(root, 'public/cdragon');
const manifestPath = path.join(root, 'src/data/champions-manifest.json');
const withVo = process.argv.includes('--with-vo');
const riot = 'https://ddragon.leagueoflegends.com';
const raw = 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global';
const spellIds = {
  flash: 'Flash',
  teleport: 'Teleport',
  smite: 'Smite',
  ignite: 'Dot',
  heal: 'Heal',
  exhaust: 'Exhaust',
  cleanse: 'Boost',
  barrier: 'Barrier',
  ghost: 'Haste',
};
const snapshot = JSON.parse(
  await readFile(path.join(root, '../packages/hero-catalog/data/lol-patch-16.23.1.snapshot.json')),
);
const byKey = new Map(snapshot.champions.map((c) => [String(c.key), c]));
async function bytes(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(22000) });
  if (!res.ok) throw Error(res.status + ' ' + url);
  return Buffer.from(await res.arrayBuffer());
}
async function json(url) {
  return JSON.parse((await bytes(url)).toString());
}
const [versions, runes] = await Promise.all([
  json(riot + '/api/versions.json'),
  json(raw + '/default/v1/champion-rune-recommendations.json'),
]);
const version = versions[0];
const data = (await json(riot + '/cdn/' + version + '/data/zh_CN/champion.json')).data;
const laneNames = {
  TOP: 'TOP',
  JUNGLE: 'JUG',
  MIDDLE: 'MID',
  BOTTOM: 'ADC',
  UTILITY: 'SUP',
  top: 'TOP',
  jungle: 'JUG',
  mid: 'MID',
  bot: 'ADC',
  support: 'SUP',
};
const recommended = new Map(
  runes.map((r) => [
    r.championId,
    r.runeRecommendations
      .filter((v) => v.mapId === 11 && laneNames[v.position])
      .sort((a, b) => Number(b.isDefaultPosition) - Number(a.isDefaultPosition)),
  ]),
);
const normalize = (s) => s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, '');
function searchTerms(s) {
  const words = pinyin(s, { toneType: 'none', type: 'array' });
  return [s, words.join(''), words.map((v) => v[0]).join('')].map(normalize);
}
const champions = Object.values(data).map((c) => {
  const snap = byKey.get(c.key);
  if (snap && snap.id.toLowerCase() !== c.id.toLowerCase()) throw Error('ID mismatch for ' + c.id);
  const slug = snap?.slug ?? c.id.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
  // The Chinese client catalog labels epithets as "name" and personal names as "title".
  const name = snap?.name ?? c.title;
  const title = snap?.title ?? c.name;
  const lanes = snap
    ? [snap.lane, ...snap.secondaryLanes].map((l) => laneNames[l])
    : [...new Set((recommended.get(Number(c.key)) ?? []).map((v) => laneNames[v.position]))];
  if (!lanes[0]) throw Error('Missing map position for ' + c.id);
  return {
    slug,
    id: c.id,
    key: Number(c.key),
    name,
    title,
    lanes,
    search: [
      ...new Set([
        normalize(c.id),
        normalize(slug),
        ...searchTerms(name),
        ...searchTerms(title),
        ...searchTerms(c.name),
        ...searchTerms(c.title),
      ]),
    ],
  };
});
for (const s of snapshot.champions)
  if (!champions.some((c) => c.slug === s.slug)) throw Error('Unmapped snapshot entry: ' + s.slug);
const manifest = {
  version,
  champions,
  idToSlug: Object.fromEntries(champions.map((c) => [c.id, c.slug])),
  slugToId: Object.fromEntries(champions.map((c) => [c.slug, c.id])),
};
const cdn = riot + '/cdn/' + version + '/img/';
const centered = (c) => [
  'https://cdn.communitydragon.org/latest/champion/' + c.key + '/splash-art/centered',
  riot + '/cdn/img/champion/centered/' + c.id + '_0.jpg',
  riot + '/cdn/img/champion/splash/' + c.id + '_0.jpg',
];
async function validate(data, ext) {
  if (ext === 'ogg') {
    if (data.toString('ascii', 0, 4) !== 'OggS') throw Error('Invalid Ogg');
  } else {
    const img = sharp(data, { failOn: 'warning' });
    const meta = await img.metadata();
    if (meta.format !== (ext === 'jpg' ? 'jpeg' : 'png') || !meta.width || !meta.height)
      throw Error('Invalid ' + ext);
    await img.raw().toBuffer();
  }
}
const probe = champions.find((c) => c.id === 'Ahri');
const reachable = await Promise.allSettled(
  centered(probe).map(async (url) => validate(await bytes(url), 'jpg')),
);
if (reachable.every((v) => v.status === 'rejected')) throw Error('All centered artwork endpoints failed');
for (const dir of ['square', 'centered', 'spells', ...(withVo ? ['vo'] : [])])
  await mkdir(path.join(cache, dir), { recursive: true });
const jobs = champions.flatMap((c) => [
  ['square/' + c.slug + '.png', [cdn + 'champion/' + c.id + '.png']],
  ['centered/' + c.slug + '.jpg', centered(c)],
  ...(withVo ? [['vo/' + c.slug + '.ogg', [raw + '/zh_cn/v1/champion-choose-vo/' + c.key + '.ogg']]] : []),
]);
for (const [spell, id] of Object.entries(spellIds))
  jobs.push(['spells/' + spell + '.png', [cdn + 'spell/Summoner' + id + '.png']]);
let next = 0,
  downloaded = 0,
  cached = 0;
const failures = [];
async function worker() {
  while (next < jobs.length) {
    const [file, urls] = jobs[next++];
    const dest = path.join(cache, file),
      ext = file.split('.').pop();
    try {
      await validate(await readFile(dest), ext);
      cached++;
      continue;
    } catch {
      /* Replace missing or incomplete assets atomically. */
    }
    let lastError;
    for (const url of [...urls, ...urls]) {
      try {
        const content = await bytes(url);
        await validate(content, ext);
        await writeFile(dest + '.part', content);
        await rename(dest + '.part', dest);
        downloaded++;
        lastError = null;
        break;
      } catch (e) {
        lastError = e.message;
      }
    }
    if (lastError) failures.push(file + ': ' + lastError);
  }
}
await Promise.all(Array.from({ length: 10 }, worker));
if (failures.length) throw Error(failures.join('\n'));
await writeFile(manifestPath + '.part', JSON.stringify(manifest, null, 2) + '\n');
await rename(manifestPath + '.part', manifestPath);
console.log(
  version +
    ' · ' +
    champions.length +
    ' champions · ' +
    byKey.size +
    ' snapshot mappings · ' +
    downloaded +
    ' downloaded · ' +
    cached +
    ' verified from cache',
);
