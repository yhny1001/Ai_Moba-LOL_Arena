import { expect } from 'vitest';
import { DRAFT_STEPS, SKILL_SLOTS } from '@arena/protocol';
import type { KeystoneId, SeatId, SkillSlot, TickAction, Vec2 } from '@arena/protocol';
import { LOL_CATALOG, applyDraftSelection, createDraftState, generateHeuristicPlaybook, lockDraft } from '../../hero-catalog/src/index.js';
import { bySeat, refresh } from '../src/entities.js';
import type { Hero, Unit } from '../src/entities.js';
import { RiftWorld } from '../src/index.js';
import type { SynchronousSeatController } from '../src/index.js';
type Cast = NonNullable<TickAction['cast']>;
const idle: SynchronousSeatController = { contextLifetime: 'callback', onTick: () => ({ action: {}, elapsedMs: 0 }) };
export const slugs = LOL_CATALOG.map((h) => h.slug);
export function world(lineup: string[], seed = 16231, keystone?: KeystoneId) {
  const bans = slugs.filter((s) => !lineup.includes(s)),
    index = { blue: 0, red: 5 };
  let state = createDraftState({ fearlessDraft: false });
  for (const step of DRAFT_STEPS) {
    const id = step.action === 'ban' ? bans.shift()! : lineup[index[step.side]++]!;
    state = applyDraftSelection(state, id, LOL_CATALOG);
  }
  const assignments = bySeat((_, i) => ({
    championId: lineup[i]!,
    ...(keystone && { keystone }),
    summonerSpells: i % 5 === 1 ? (['flash', 'smite'] as const) : (['flash', 'heal'] as const),
  }));
  const draft = lockDraft(state, { assignments, catalog: LOL_CATALOG });
  const playbooks = {
    blue: generateHeuristicPlaybook('blue', draft, LOL_CATALOG),
    red: generateHeuristicPlaybook('red', draft, LOL_CATALOG),
  };
  const w = new RiftWorld({ matchId: 'lol-catalog', seed, draft, playbooks, catalog: LOL_CATALOG, seats: idle, recordReplay: false });
  if (!keystone || keystone === 'unsealed_spellbook') {
    for (const hero of w.heroList) {
      hero.runeFx = undefined;
      refresh(hero, 0);
    }
  }
  return w;
}
export function step(w: RiftWorld, ticks: number, actions: Partial<Record<SeatId, TickAction>> = {}) {
  const seats: SynchronousSeatController = { contextLifetime: 'callback', onTick: (id) => ({ action: actions[id] ?? {}, elapsedMs: 0 }) };
  for (let i = 0; i < ticks; i++) w.step(seats);
}
export function place(w: RiftWorld, h: Unit, x: number, y = 8000) {
  w.place(h, { x, y });
  w.fog.refresh();
}
export function duel(slug: string, enemy = 'ezreal', keystone?: KeystoneId) {
  const rest = slugs.filter((s) => s !== slug && s !== enemy);
  const w = world([slug, ...rest.splice(0, 4), enemy, ...rest.splice(0, 4)], 16231, keystone);
  const h = w.heroes.B1,
    e = w.heroes.R1;
  place(w, h, 7600);
  place(w, e, 7700);
  for (const slot of SKILL_SLOTS) h.skills[slot].rank = 1;
  e.items = { ...e.items, health: 4000 };
  refresh(e, w.tick);
  return { w, h, e };
}
export function cast(w: RiftWorld, h: Hero, slot: Cast['slot'], u?: Unit, pos?: Vec2) {
  expect(w.skills.cast(h, { slot, targetUnitId: u?.id, targetPos: pos ?? u?.position }), h.spec.slug + ' ' + slot + ' @' + w.tick).toBe(
    true
  );
}
export function windup(h: Hero, slot: SkillSlot) {
  return h.spec.kit[slot].primitives.reduce((n, p) => n + p.castDelayTicks, 0);
}
