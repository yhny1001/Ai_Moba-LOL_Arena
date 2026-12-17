import {
  DRAFT_STEPS,
  DraftStateSchema,
  CoachPlaybookSchema,
  getFearlessLockedPool,
  seatsForSide,
} from '@arena/protocol';
import type { ChampionSpec, LolChampionSpec, DraftSelection, FearlessHistory, Side } from '@arena/protocol';
import type { CoachInput, EvolutionProvider } from './providers.js';
import { CHAMPION_CATALOG, getLegalDraftCandidates, lockDraft } from '@arena/hero-catalog';

// Ten picks and ten distinct bans must fit even during the twelve-kit M1 exhibition.
export function exhibitionBanPool(catalog: readonly LolChampionSpec[]) {
  if (catalog.length < 10 || catalog.length >= 20 || !catalog.every(h => h.lolPatch || h.lolChampionKey)) return;
  const playable = new Set(catalog.map(h => h.slug));
  return CHAMPION_CATALOG.filter(h => !playable.has(h.slug));
}

export async function draftGame(
  catalog: readonly LolChampionSpec[],
  coaches: Readonly<Record<Side, EvolutionProvider>>,
  input: Omit<CoachInput, 'side'>,
  history: FearlessHistory = [],
  fearlessDraft = true,
) {
  const { gameNumber } = input;
  const reserve = exhibitionBanPool(catalog);
  const locked = getFearlessLockedPool(history, fearlessDraft),
    used = new Set<string>(),
    selections: DraftSelection[] = [];
  for (const step of DRAFT_STEPS) {
    const state = DraftStateSchema.parse({ gameNumber, fearlessDraft, history, selections });
    const available = reserve && step.action === 'ban' ? getLegalDraftCandidates(state, reserve) :
      catalog.filter((h) => !used.has(h.slug) && (step.action === 'ban' || !locked.has(h.slug)));
    const championId = await coaches[step.side].selectChampion({ ...input, side: step.side, step, state, available, catalog });
    if (!available.some((h) => h.slug === championId)) throw new Error('Illegal pick or ban on turn ' + step.step);
    selections.push({ ...step, championId });
    used.add(championId);
  }
  // M1.2 widens lockDraft's type to include prototype-free LoL kits. Only playable IDs can be picked above.
  const lockPool = reserve ? [...catalog, ...reserve] : catalog;
  const draft = lockDraft({ gameNumber, fearlessDraft, history, selections }, { catalog: lockPool as readonly ChampionSpec[] });
  async function coach(side: Side) {
    const result = CoachPlaybookSchema.parse(await coaches[side].createPlaybook({ ...input, side, draft, catalog }));
    if (!result.seatDirectives[seatsForSide(side)[0]]) throw new Error('Misassigned coach playbook');
    return result;
  }
  const [blue, red] = await Promise.allSettled([coach('blue'), coach('red')]);
  if (blue.status === 'rejected') throw blue.reason;
  if (red.status === 'rejected') throw red.reason;
  return { draft, playbooks: { blue: blue.value, red: red.value } };
}
