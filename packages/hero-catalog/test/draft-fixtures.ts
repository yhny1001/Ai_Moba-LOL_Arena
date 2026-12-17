import { DRAFT_STEPS, seatsForSide } from '@arena/protocol';
import type { LolChampionSpec, Side } from '@arena/protocol';
import { CHAMPION_CATALOG, applyDraftSelection, createDraftState, lockDraft } from '../src/index.js';

export const blueFive = ['qwen_bastion', 'haiku_wind', 'opus_arbiter', 'astra_ranger', 'kimi_moon'] as const;
export const redFive = ['maverick_titan', 'r1_abyss', 'codex_forger', 'flash_bolt', 'grok_hook'] as const;

export function prefix(blue: readonly string[], red: readonly string[], turns = 20, catalog: readonly LolChampionSpec[] = CHAMPION_CATALOG) {
  const reserved = new Set([...blue, ...red]);
  const bans = catalog.filter(h => !reserved.has(h.slug)).map(h => h.slug);
  let state = createDraftState(), b = 0, r = 0, ban = 0;
  for (const step of DRAFT_STEPS.slice(0, turns)) {
    const id = step.action === 'ban' ? bans[ban++]! : step.side === 'blue' ? blue[b++]! : red[r++]!;
    state = applyDraftSelection(state, id, catalog);
  }
  return state;
}

export function sealed(blue: readonly string[] = blueFive, red: readonly string[] = redFive, catalog: readonly LolChampionSpec[] = CHAMPION_CATALOG) {
  const map = (side: Side, ids: readonly string[]) => Object.fromEntries(seatsForSide(side).map((seat, i) => [seat, ids[i]!]));
  return lockDraft(prefix(blue, red, 20, catalog), { catalog, blueSeatMap: map('blue', blue), redSeatMap: map('red', red) });
}
