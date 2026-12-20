import { BLUE_SEATS, RED_SEATS, SEAT_IDS, DRAFT_STEPS, SKILL_SLOTS, ChampionCatalogSchema, LockedDraftSchema, CoachPlaybookSchema } from '@arena/protocol';
import type { KeystoneId, ChampionSpec, LolChampionSpec, MatchSimulationRequest, SeatControllerMap, SeatId, TickAction, TickContext } from '@arena/protocol';
import { champion, lockedDraft, playbook, primitives } from '../../protocol/test/fixtures.js';
import { CHAMPION_CATALOG, LOL_CATALOG, applyDraftSelection, createDraftState, generateHeuristicPlaybook, lockDraft, runHeuristicDraft } from '../../hero-catalog/src/index.js';
import { RiftWorld, createBenchmarkSeatController } from '../src/index.js';
import { bySeat, refresh } from '../src/entities.js';
export const idle: SeatControllerMap = { onTick: () => ({ action: {}, elapsedMs: 0 }) };
export const controller = (fn: (id: SeatId, ctx: TickContext) => TickAction): SeatControllerMap =>
  ({ onTick: (id, ctx) => ({ action: fn(id, ctx), elapsedMs: 0 }) });
export const draft = LockedDraftSchema.parse(lockedDraft());
const books = { blue: CoachPlaybookSchema.parse(playbook('blue')), red: CoachPlaybookSchema.parse(playbook('red')) };
export const synthetic = SEAT_IDS.map((id, i) => ChampionCatalogSchema.element.parse({ ...champion, slug: draft.assignments[id].championId,
  weaponId: 'test_' + id, prototype: { ...champion.prototype, modelId: 'test/' + id }, baseStats: { ...champion.baseStats, attackRange: 180 },
  kit: { ...champion.kit, passive: { name: '平心', description: '测试基准', trigger: 'always', cooldownTicks: 0,
    effect: { kind: 'stat_bonus', stat: 'armor', durationTicks: 0, bonusBps: 0 } } }, powerSpike: i % 2 ? 'early' : 'late' }));
export function request(options: Partial<MatchSimulationRequest> = {}): MatchSimulationRequest {
  return { matchId: 'test', seed: 1234, draft, catalog: synthetic, playbooks: books, seats: idle, recordReplay: false, ...options };
}
const tournament = runHeuristicDraft();
export function benchmarkRequest(options: Partial<MatchSimulationRequest> = {}): MatchSimulationRequest {
  return request({ catalog: CHAMPION_CATALOG, draft: tournament.lockedDraft, playbooks: tournament.playbooks, seats: createBenchmarkSeatController(), ...options });
}
export function arena(options: Partial<MatchSimulationRequest> = {}) {
  const w = new RiftWorld(request(options));
  for (const [i, id] of [...BLUE_SEATS, ...RED_SEATS].entries()) w.place(w.heroes[id], { x: i < 5 ? 3500 : 12500, y: 8000 + i * 60 });
  w.place(w.heroes.B1, { x: 7600, y: 8000 }); w.place(w.heroes.R1, { x: 7900, y: 8000 }); w.fog.refresh();
  return w;
}
export function advance(w: RiftWorld, count: number, seats: SeatControllerMap = idle) {
  for (let i = 0; i < count; i++) if (!w.step(seats)) break;
}
export { primitives };
export const customize = (id: SeatId, patch: Partial<ChampionSpec>) => synthetic.map(h => h.slug === draft.assignments[id].championId ? { ...h, ...patch } : h);


export function lolArena(blue: string, red: string, ally?: string, patch?: Partial<LolChampionSpec>, keystone?: KeystoneId, stripRunes = false) {
  const catalog = patch ? LOL_CATALOG.map(h => h.slug === blue ? { ...h, ...patch } : h) : LOL_CATALOG;
  const rest = catalog.filter(h => ![blue, red, ally].includes(h.slug)).map(h => h.slug);
  const lineup = [blue, ally ?? rest.shift()!, ...rest.splice(0, 3), red, ...rest.splice(0, 4)];
  const bans = rest.length >= 10 ? rest : CHAMPION_CATALOG.map(h => h.slug);
  const assignments = bySeat((_, i) => ({ championId: lineup[i]!, ...(keystone && { keystone }), summonerSpells: i % 5 === 1 ? ['flash', 'smite'] as const : ['flash', 'cleanse'] as const }));
  let state = createDraftState({ fearlessDraft: false }), ban = 0;
  const picks = { blue: 0, red: 5 };
  for (const step of DRAFT_STEPS) {
    const id = step.action === 'ban' ? bans[ban++]! : lineup[picks[step.side]++]!;
    state = applyDraftSelection(state, id, catalog);
  }
  const draft = lockDraft(state, { catalog, assignments });
  const playbooks = { blue: generateHeuristicPlaybook('blue', draft, catalog), red: generateHeuristicPlaybook('red', draft, catalog) };
  const w = new RiftWorld({ matchId: 'm1-mechanics', seed: 16231, draft, playbooks, catalog, seats: idle, recordReplay: true });
  for (const [i, h] of w.heroList.entries()) {
    if (stripRunes) { h.runeFx = undefined; refresh(h, 0); }
    w.place(h, { x: i < 5 ? 3500 : 12500, y: 7950 + (i % 5) * 120 });
    for (const slot of SKILL_SLOTS) h.skills[slot].rank = 1;
  }
  const h = w.heroes.B1, e = w.heroes.R1;
  w.place(h, { x: 7600, y: 8000 }); w.place(e, { x: 7900, y: 8000 }); w.fog.refresh();
  return { w, h, e, ally: w.heroes.B2, other: w.heroes.R2 };
}

/** Isolate champion and item formulas which assert fixed, pre-rune combat stats. */
export function statParityArena(blue: string, red: string, ally?: string, patch?: Partial<LolChampionSpec>) {
  return lolArena(blue, red, ally, patch, 'unsealed_spellbook', true);
}

export function highHealthDuel(slug: string, enemy = 'ezreal') {
  const f = statParityArena(slug, enemy);
  for (const hero of [f.h, f.e, f.other]) {
    hero.items = { health: 5000, mana: 2000 };
    refresh(hero, f.w.tick);
    hero.hp = hero.maxHp;
    hero.mana = hero.maxMana;
  }
  return f;
}
