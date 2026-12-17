import { DRAFT_STEPS, LockedDraftSchema, getFearlessLockedPool, seatsForSide, sideOf } from '@arena/protocol';
import type {
  CoachPlaybook,
  DraftSelection,
  FearlessHistory,
  LockedDraft,
  SeatAssignments,
  Side,
  SummonerSpell,
} from '@arena/protocol';
import { bySeat, CATALOG } from './catalog.js';

const finalPicks = [
  'qwen_bastion',
  'grok_hook',
  'sonnet_weaver',
  'o4_prism',
  'kimi_moon',
  'maverick_titan',
  'haiku_wind',
  'opus_arbiter',
  'flash_bolt',
  'codex_forger',
];
const earlier = CATALOG.map((h) => h.slug).filter((id) => !finalPicks.includes(id));
const games = Array.from({ length: 4 }, (_, g) => Array.from({ length: 10 }, (_, i) => earlier[i * 4 + g]!)).concat([
  finalPicks,
]);
type DraftPool = readonly { slug: string }[];
function plannedGames(pool: DraftPool) {
  if (pool === CATALOG) return games;
  return games.map((_, i) => pool.slice(((i + 1) % 5) * 10, ((i + 1) % 5 + 1) * 10).map(h => h.slug));
}
type Five = [string, string, string, string, string];
export type DraftArchive = Readonly<Partial<Record<number, LockedDraft>>>;
export interface DraftCursor {
  game: number;
  selections: readonly DraftSelection[];
}
export function historyFor(game: number, archive: DraftArchive = {}, pool: DraftPool = CATALOG): FearlessHistory {
  const used = new Set<string>();
  return plannedGames(pool).slice(0, game - 1).map((defaults, i) => {
    const saved = archive[i + 1],
      planned = saved
        ? [...seatsForSide('blue'), ...seatsForSide('red')].map((seat) => saved.assignments[seat].championId)
        : defaults;
    const ids = planned.map((preferred) => {
      const id = used.has(preferred)
        ? pool.find((h) => !used.has(h.slug) && !planned.includes(h.slug))!.slug
        : preferred;
      used.add(id);
      return id;
    });
    return { gameNumber: i + 1, picks: { blue: ids.slice(0, 5) as Five, red: ids.slice(5) as Five } };
  });
}
export function available(game: number, moves: readonly DraftSelection[], id: string, history = historyFor(game)) {
  const turn = DRAFT_STEPS[moves.length];
  return (
    !!turn &&
    !moves.some((s) => s.championId === id) &&
    (turn.action === 'ban' || !getFearlessLockedPool(history).has(id))
  );
}
export function nextPick(game: number, moves: readonly DraftSelection[], history = historyFor(game), pool: DraftPool = CATALOG): DraftSelection {
  const step = DRAFT_STEPS[moves.length]!,
    target = plannedGames(pool)[game - 1]!;
  const priority =
    step.action === 'ban'
      ? pool.map((h) => h.slug).filter((id) => !target.includes(id))
      : target.slice(step.side === 'blue' ? 0 : 5, step.side === 'blue' ? 5 : 10);
  const championId = [...priority, ...pool.map((h) => h.slug)].find((id) => available(game, moves, id, history))!;
  return { ...step, championId };
}
export function fullDraft(game = 5, prefix: readonly DraftSelection[] = [], history = historyFor(game), pool: DraftPool = CATALOG): LockedDraft {
  const selections = [...prefix];
  while (selections.length < 20) selections.push(nextPick(game, selections, history, pool));
  const spells: SummonerSpell[] = ['teleport', 'smite', 'ignite', 'cleanse', 'ignite'];
  const assignments: SeatAssignments = bySeat((seat, i) => ({
    championId: selections.filter((s) => s.action === 'pick' && s.side === sideOf(seat))[i % 5]!.championId,
    summonerSpells: ['flash', spells[i % 5]!],
  }));
  return LockedDraftSchema.parse({
    gameNumber: game,
    fearlessDraft: true,
    history,
    selections,
    assignments,
  });
}
function book(side: Side): CoachPlaybook {
  const blue = side === 'blue';
  return {
    level1Plan: blue ? 'late_ward_river' : 'invade_top_jungle',
    strongSide: blue ? 'mid' : 'top',
    weakSide: blue ? 'top' : 'bot',
    objectiveFocus: blue ? 'dragon_soul_first' : 'herald_plates_first',
    teamfightStyle: blue ? 'dive_backline' : 'front_to_back',
    priorityTargets: blue ? ['R4', 'R3'] : ['B4', 'B3'],
    seatDirectives: Object.fromEntries(
      seatsForSide(side).map((s, i) => [
        s,
        {
          laningPosture: ['freeze_near_tower', 'fast_push_roam', 'aggressive_trade', 'safe_farm', 'fast_push_roam'][i],
        },
      ]),
    ),
  };
}
export const playbooks = { blue: book('blue'), red: book('red') };
export const finalDraft = fullDraft();
