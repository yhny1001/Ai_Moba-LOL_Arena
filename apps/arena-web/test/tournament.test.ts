import { describe, expect, it } from 'vitest';
import {
  BatchScrimTelemetrySchema,
  ChampionCatalogSchema,
  CHAMPION_CLASS_COUNTS,
  DRAFT_STEPS,
  LockedDraftSchema,
  MatchReplayPackageSchema,
  readReplaySnapshot,
  RIFT_MAP_SPEC,
  ScrimGenerationRecordSchema,
  SEAT_IDS,
  SKILL_SLOTS,
} from '@arena/protocol';
import { weaponTiles } from '../src/data/weapon-icons.js';
import { CATALOG_WEAPONS, WEAPON_IDS } from '@arena/voxkit';
import { CATALOG } from '../src/data/catalog.js';
import { available, finalDraft, fullDraft, historyFor, nextPick } from '../src/data/draft.js';
import { createDemoReplay, DURATION, FIRST_BLOOD, OPENING_TICK } from '../src/data/demo-replay.js';
import { batches, generations, snapshot } from '../src/data/scrim-campaign.js';
import { latest, ReplayIndex } from '../src/services/replayIndex.js';
const replay = createDemoReplay();
describe('offline tournament contracts', () => {
  it('pairs each of the 64 prototypes with a unique mesh and covers every primitive', () => {
    expect(ChampionCatalogSchema.safeParse(CATALOG).success).toBe(true);
    expect(new Set(CATALOG.map((c) => c.weaponId))).toEqual(new Set(WEAPON_IDS));
    const exhibition = [...weaponTiles].filter(([, tile]) => tile.url === '/assets/weapons/atlas.webp');
    expect(exhibition.map(([id]) => id)).toEqual(WEAPON_IDS);
    expect(new Set(weaponTiles.keys())).toEqual(new Set([...WEAPON_IDS, ...CATALOG_WEAPONS.keys()]));
    expect(new Set(CATALOG.flatMap((c) => SKILL_SLOTS.flatMap((s) => c.kit[s].primitives.map((p) => p.id)))).size).toBe(
      16,
    );
    for (const [role, count] of Object.entries(CHAMPION_CLASS_COUNTS))
      expect(CATALOG.filter((c) => c.class === role)).toHaveLength(count);
  });
  it('locks five legal drafts and preserves manual selections when entering the replay', () => {
    for (let game = 1; game <= 5; game++) expect(LockedDraftSchema.safeParse(fullDraft(game)).success).toBe(true);
    expect(finalDraft.history).toHaveLength(4);
    expect(finalDraft.selections).toHaveLength(20);
    const opening = finalDraft.selections.slice(0, 6),
      newId = CATALOG.find(
        (c) =>
          available(5, opening, c.slug) && !Object.values(finalDraft.assignments).some((a) => a.championId === c.slug),
      )!.slug;
    const changed = fullDraft(5, [...opening, { ...DRAFT_STEPS[6]!, championId: newId }]);
    expect(nextPick(5, opening)).toEqual(finalDraft.selections[6]);
    expect(changed.assignments.B1.championId).toBe(newId);
    expect(createDemoReplay(changed).header.roster.B1.championId).toBe(newId);
    const earlier = createDemoReplay(fullDraft(1), 7);
    expect(earlier.header.winner).toBe('red');
    expect(earlier.header.roster.B2.workspaceVersion).toBe('B2-g7');
    expect(earlier.events).toContainEqual(
      expect.objectContaining({ kind: 'structure_destroyed', structureId: 'blue-nexus', creditedSide: 'red' }),
    );
  });
  it('carries player-authored picks into later Fearless locks', () => {
    const opening = fullDraft(1).selections.slice(0, 6);
    const custom = fullDraft(1, [...opening, { ...DRAFT_STEPS[6]!, championId: 'opus_arbiter' }]);
    const history = historyFor(2, { 1: custom });
    expect(history[0]!.picks.blue).toContain('opus_arbiter');
    const second = fullDraft(2, [], history);
    expect(available(2, second.selections.slice(0, 6), 'opus_arbiter', history)).toBe(false);
    expect(Object.values(second.assignments).every((a) => a.championId !== 'opus_arbiter')).toBe(true);
  });
  it.each(generations.map((g) => [g.generation] as const))(
    'validates telemetry, ancestry and reconstructible files for gen %i',
    (g) => {
      const record = generations[g]!,
        batch = batches[g]!;
      expect(ScrimGenerationRecordSchema.safeParse(record).success).toBe(true);
      expect(BatchScrimTelemetrySchema.safeParse(batch).success).toBe(true);
      for (const id of SEAT_IDS) {
        const now = snapshot(g, id),
          old = g ? snapshot(g - 1, id) : undefined;
        expect(Object.keys(now.files)).toHaveLength(6);
        for (const f of now.changedFiles) {
          const lines = f.unifiedDiff.trimEnd().split('\n').slice(3);
          expect(
            lines
              .filter((l) => l[0] !== '+')
              .map((l) => l.slice(1))
              .join('\n'),
          ).toBe(old?.files[f.path]?.trimEnd() ?? '');
          expect(
            lines
              .filter((l) => l[0] !== '-')
              .map((l) => l.slice(1))
              .join('\n'),
          ).toBe(now.files[f.path]!.trimEnd());
        }
      }
    },
  );
  it('exposes the timeout, pruning, hook sampling and PROPOSE/ACK milestones', () => {
    expect(batches[6]!.seats.B2.cpu).toMatchObject({ peakMs: 11.6, timeoutCount: 17 });
    expect(snapshot(6, 'B2').expression).toBe('shock');
    expect(batches[7]!.seats.B2).toMatchObject({ cpu: { peakMs: 4.2 }, wins: 24, losses: 8 });
    expect(snapshot(7, 'B2').expression).toBe('smug');
    expect(snapshot(3, 'B3').changedFiles.find((f) => f.path === 'matchups/index.js')?.unifiedDiff).toContain(
      '+  if (ctx.math.isBlockedByMinion',
    );
    for (const id of ['R2', 'R3'] as const) expect(snapshot(9, id).files['comms.js']).toContain('kind: "ACK"');
  });
  it('validates and decodes every tick of the 31-minute binary package', () => {
    const result = MatchReplayPackageSchema.safeParse(replay);
    expect(result.success, result.success ? '' : JSON.stringify(result.error.issues.slice(0, 4))).toBe(true);
    expect(replay.header.durationTicks).toBe(DURATION);
    expect(replay.frames.chunks.reduce((s, c) => s + c.tickCount, 0)).toBe(37201);
    expect(replay.economySamples).toHaveLength(187);
    expect(replay.entities.filter((e) => e.kind === 'skillshot')).toHaveLength(16);
    const other = createDemoReplay();
    for (const idx of [0, 15, 165, 186])
      expect(other.frames.chunks[idx]!.data).toEqual(replay.frames.chunks[idx]!.data);
    expect(replay.frames.chunks.reduce((s, c) => s + c.data.byteLength, 0)).toBeLessThan(6_000_000);
  }, 20000);
  it('seeks permanent lane plates and both respawning gate turrets only for revised S16 recordings', () => {
    const position = RIFT_MAP_SPEC.center;
    const events = [
      { kind: 'turret_plate', tick: 16800, position, structureId: 'red-mid-inner', platesRemaining: 3, creditedSide: 'blue' },
      ...['red-gate-1','red-gate-2'].map(structureId => ({
        kind: 'structure_destroyed' as const, tick: 17000, position, structureId, creditedSide: 'blue' as const,
      })),
    ] as const;
    const old = new ReplayIndex({ ...replay, events });
    const revised = new ReplayIndex({ ...replay, header: { ...replay.header, s16RulesVersion: 2 }, events });
    expect(old.structure('blue-top-outer', 16800).plates).toBe(0);
    expect(old.structure('red-mid-inner', 16800).plates).toBe(0);
    expect(revised.structure('blue-top-outer', 16800).plates).toBe(5);
    expect(revised.structure('blue-bot-inhibitor', 16800).plates).toBe(5);
    expect(revised.structure('red-mid-inner', 16800).plates).toBe(3);
    expect(revised.structure('red-mid-inner', 16799).plates).toBe(5);
    for (const id of ['red-gate-1','red-gate-2']) {
      expect(revised.structure(id, 20600)).toMatchObject({ plates: 0, destroyed: false });
      expect(revised.structure(id, 20599)).toMatchObject({ destroyed: true, respawnAt: 20600 });
      expect(old.structure(id, 20600).destroyed).toBe(true);
    }
    expect(revised.item('world_atlas').stats.healthRegenBps).toBe(5000);
    expect(old.item('world_atlas').stats.healthRegenBps).toBeUndefined();
  });
  it('seeks through first blood, respawn, five plates, inhibitors and six-item builds', () => {
    const idx = new ReplayIndex(replay),
      frames = (t: number) => readReplaySnapshot(replay.frames.chunks, t);
    expect(FIRST_BLOOD - OPENING_TICK).toBe(90);
    expect(frames(FIRST_BLOOD).get(idx.heroes.R3)?.hp).toBe(0);
    expect(frames(FIRST_BLOOD - 1).get(idx.heroes.R3)!.hp).toBeGreaterThan(0);
    expect(frames(FIRST_BLOOD + 140).get(idx.heroes.R3)!.hp).toBeGreaterThan(0);
    expect(idx.score(FIRST_BLOOD).kills.blue).toBe(1);
    expect(idx.score(FIRST_BLOOD - 1).kills.blue).toBe(0);
    expect(idx.plates.filter((p) => p.structureId === 'red-mid-outer').map((p) => p.platesRemaining)).toEqual([
      4, 3, 2, 1, 0,
    ]);
    expect(idx.structure('red-mid-outer', 0)).toEqual({ plates: 5, destroyed: false });
    expect(idx.structure('red-mid-crystal', 31000).destroyed).toBe(true);
    expect(idx.structure('red-mid-crystal', 35500).destroyed).toBe(false);
    const crystal = idx.ids.get('red-mid-crystal')!;
    expect(frames(31000).get(crystal)?.hp).toBe(0);
    expect(frames(35500).get(crystal)!.hp).toBeGreaterThan(0);
    const superId = replay.entities.findIndex(
      (e) => e.kind === 'minion' && e.minionKind === 'super' && e.side === 'blue' && e.lane === 'mid',
    );
    expect(Array.from({ length: 12 }, (_, i) => 30400 + i * 50).some((t) => frames(t).has(superId))).toBe(true);
    expect(frames(20000).has(superId)).toBe(false);
    for (const id of SEAT_IDS) {
      expect(latest(idx.stats[id], 0)?.level).toBe(1);
      const s = latest(idx.stats[id], DURATION)!;
      expect(s.level).toBe(18);
      expect(s.inventory.filter(Boolean)).toHaveLength(6);
    }
    expect(new Set(idx.objectives.flatMap((e) => (e.element ? [e.element] : []))).size).toBe(4);
    expect(idx.objectives.some((e) => e.stolen)).toBe(true);
    expect(idx.tactics.some((e) => e.kind === 'contract_aborted')).toBe(true);
    expect(idx.tactics.some((e) => e.kind === 'contract_locked')).toBe(true);
    expect(idx.frame(DURATION)[idx.heroes.B3]).toMatchObject(frames(DURATION).get(idx.heroes.B3)!);
    const ace = replay.highlights.find((h) => h.kind === 'ace')!;
    expect(
      SEAT_IDS.filter((id) => id.startsWith('R')).every((id) => frames(ace.tick).get(idx.heroes[id])?.hp === 0),
    ).toBe(true);
    const start = idx.frame(0)[idx.heroes.B1];
    expect(start?.x).toBe(RIFT_MAP_SPEC.bases.blue.fountain.center.x);
  });
});
