// Uses the same target keys and v1 choices as the match studio's avatar settings.
const families = ['gemini', 'grok', 'claude', 'gpt', 'muse', 'glm', 'qwen', 'dpsk', 'kimi', 'seed'];
const presets = new Set(families.map(family => 'avatars/' + family + '.png'));
const stubFamilies = {B1:'gemini', B2:'grok', B3:'claude', B4:'gpt', B5:'muse', R1:'glm', R2:'qwen', R3:'dpsk', R4:'kimi', R5:'seed'};

function readChoices() {
  try {
    const saved = JSON.parse(localStorage.getItem('ai-moba.avatars.v1'));
    return saved?.version === 1 && saved.choices && typeof saved.choices === 'object' && !Array.isArray(saved.choices)
      ? saved.choices : {};
  } catch {
    return {};
  }
}

function validUpload(src) {
  if (typeof src !== 'string' || src.length > 1_500_000) return false;
  const match = /^data:image\/(png|jpeg|webp);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(src);
  if (!match || match[2].length % 4) return false;
  try {
    const bytes = atob(match[2]);
    if (btoa(bytes) !== match[2]) return false;
    if (match[1] === 'png') return bytes.startsWith('\x89PNG\r\n\x1a\n');
    if (match[1] === 'jpeg') return bytes.startsWith('\xff\xd8\xff');
    return bytes.startsWith('RIFF') && bytes.slice(8, 12) === 'WEBP';
  } catch {
    return false;
  }
}

export async function loadPlayerFaces(archive) {
  const cache = new Map();
  const choices = readChoices();
  const byFamily = Object.create(null);
  const byPlayer = Object.create(null);

  function decode(src) {
    if (!cache.has(src)) {
      const img = new Image();
      img.src = src;
      cache.set(src, img.decode().then(() => img, () => null));
    }
    return cache.get(src);
  }
  async function preset(file) {
    if (!presets.has(file)) return null;
    const src = '../assets/' + file;
    return await decode(src.replace('.png', '-native.png')) ?? await decode(src);
  }
  await Promise.all(families.map(async family => {
    byFamily[family] = await preset('avatars/' + family + '.png');
  }));

  const players = new Map();
  for (const game of archive) {
    for (const p of game.players) players.set(p.playerId, p);
  }
  await Promise.all(Array.from(players.values(), async p => {
    const identityKey = 'avatars/model-' + encodeURIComponent(p.playerId) + '.png';
    const familyFile = p.family ? 'avatars/' + p.family + '.png' : null;
    const key = p.avatarKey || familyFile || identityKey;
    const fallback = /^stub-summoner-v1-([BR][1-5])$/.exec(p.playerId);
    const ownFile = p.avatarDefault || familyFile || (fallback ? 'avatars/' + stubFamilies[fallback[1]] + '.png' : null);
    const choice = choices[key];
    let image = null;
    if (choice?.kind === 'preset') image = await preset(choice.file);
    if (choice?.kind === 'upload' && validUpload(choice.dataUrl)) image = await decode(choice.dataUrl);
    byPlayer[p.playerId] = image ?? await preset(ownFile);
  }));
  return { byPlayer, byFamily };
}
