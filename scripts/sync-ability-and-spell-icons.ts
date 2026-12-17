import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { DEFAULT_LOL_PATCH, SummonerSpellSchema, type SummonerSpell } from '../packages/protocol/src/index.js';
import { LOL_CATALOG } from '../packages/hero-catalog/src/index.js';

const cdn = 'https://ddragon.leagueoflegends.com/cdn';
const abilityOutput = new URL('../apps/arena-web/public/assets/abilities/', import.meta.url);
const iconOutput = new URL('../apps/arena-web/public/assets/icons/', import.meta.url);
const signature = Buffer.from('89504e470d0a1a0a', 'hex');
const endChunk = Buffer.from('0000000049454e44ae426082', 'hex');

const riotSummoners: Record<SummonerSpell, readonly [string, string]> = {
  flash: ['SummonerFlash', 'Flash'],
  smite: ['SummonerSmite', 'Smite'],
  teleport: ['SummonerTeleport', 'Teleport'],
  ignite: ['SummonerDot', 'Ignite'],
  exhaust: ['SummonerExhaust', 'Exhaust'],
  cleanse: ['SummonerBoost', 'Cleanse'],
  heal: ['SummonerHeal', 'Heal'],
  barrier: ['SummonerBarrier', 'Barrier'],
  ghost: ['SummonerHaste', 'Ghost'],
};

type DDragonImage = { full: string };
type DDragonChampion = {
  id: string;
  key: string;
  name: string;
  passive: { name: string; image: DDragonImage };
  spells: readonly { id: string; name: string; image: DDragonImage }[];
};
type DDragonChampionFull = { version: string; data: Record<string, DDragonChampion> };
type DDragonSummoner = { id: string; name: string; image: DDragonImage };
type DDragonSummonerData = { version: string; data: Record<string, DDragonSummoner | undefined> };

async function get(url: string) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${url}`);
      return response;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function fetchVerifiedPng(url: string, label: string) {
  const png = Buffer.from(await (await get(url)).arrayBuffer());
  if (
    png.length < 45 ||
    !png.subarray(0, 8).equals(signature) ||
    png.toString('ascii', 12, 16) !== 'IHDR' ||
    png.readUInt32BE(16) !== 64 ||
    png.readUInt32BE(20) !== 64 ||
    !png.subarray(-12).equals(endChunk)
  ) {
    throw new Error(`Invalid 64x64 PNG for ${label} at ${url}`);
  }
  return { png, sha256: createHash('sha256').update(png).digest('hex') };
}

const patch = DEFAULT_LOL_PATCH;
const [champFull, summonerData] = await Promise.all([
  (await get(`${cdn}/${patch}/data/en_US/championFull.json`)).json() as Promise<DDragonChampionFull>,
  (await get(`${cdn}/${patch}/data/en_US/summoner.json`)).json() as Promise<DDragonSummonerData>,
]);
if (champFull.version !== patch) throw new Error(`Unexpected championFull version ${champFull.version}`);
if (summonerData.version !== patch) throw new Error(`Unexpected summoner version ${summonerData.version}`);

const byKey = new Map<string, DDragonChampion>();
for (const entry of Object.values(champFull.data)) byKey.set(entry.key, entry);

interface DownloadJob {
  readonly label: string;
  readonly url: string;
  readonly dest: URL;
}

const jobs: DownloadJob[] = [];

// 1. All 9 official Summoner Spell icons -> apps/arena-web/public/assets/icons/spell_<spell>.png
for (const spell of SummonerSpellSchema.options) {
  const [riotId, expectedName] = riotSummoners[spell];
  const entry = summonerData.data[riotId];
  if (!entry || entry.name !== expectedName) {
    throw new Error(`Review summoner ${spell}: expected ${riotId}/${expectedName}, found ${entry?.id}/${entry?.name}`);
  }
  jobs.push({
    label: `spell_${spell}`,
    url: `${cdn}/${patch}/img/spell/${entry.image.full}`,
    dest: new URL(`spell_${spell}.png`, iconOutput),
  });
}

// 2. All 166 LoL champion P/Q/W/E/R icons -> apps/arena-web/public/assets/abilities/<slug>_<slot>.png
const slots = ['Q', 'W', 'E', 'R'] as const;
for (const champ of LOL_CATALOG) {
  const key = champ.lolChampionKey;
  if (!key) throw new Error(`Missing lolChampionKey for ${champ.slug}`);
  const entry = byKey.get(String(key));
  if (!entry || entry.spells.length < 4) {
    throw new Error(`Missing Data Dragon champion entry for ${champ.slug} (key ${key})`);
  }
  jobs.push({
    label: `${champ.slug}_P`,
    url: `${cdn}/${patch}/img/passive/${entry.passive.image.full}`,
    dest: new URL(`${champ.slug}_P.png`, abilityOutput),
  });
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i]!;
    const spell = entry.spells[i]!;
    jobs.push({
      label: `${champ.slug}_${slot}`,
      url: `${cdn}/${patch}/img/spell/${spell.image.full}`,
      dest: new URL(`${champ.slug}_${slot}.png`, abilityOutput),
    });
  }
}

await mkdir(abilityOutput, { recursive: true });
await mkdir(iconOutput, { recursive: true });

let written = 0;
let unchanged = 0;
const concurrency = 16;
for (let i = 0; i < jobs.length; i += concurrency) {
  const batch = jobs.slice(i, i + concurrency);
  const results = await Promise.all(
    batch.map(async job => {
      const { png } = await fetchVerifiedPng(job.url, job.label);
      const changed = !existsSync(job.dest) || !(await readFile(job.dest)).equals(png);
      if (changed) await writeFile(job.dest, png);
      return changed;
    }),
  );
  for (const changed of results) {
    if (changed) written++;
    else unchanged++;
  }
}

console.log(
  `Synced ${jobs.length} official Riot ${patch} PNGs ` +
    `(9 summoner spells + ${LOL_CATALOG.length}x5 champion abilities): ${written} written, ${unchanged} unchanged.`,
);
