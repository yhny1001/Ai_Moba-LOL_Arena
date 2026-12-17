import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { BatchScrimTelemetrySchema, SEAT_IDS, ScrimGenerationRecordSchema } from '@arena/protocol';
import { ScrimCampaignEngine } from '../src/index.js';

it('publishes 25 generations, resumes in a fresh engine to 55, and keeps every committed parent and diff', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-55-')),
    id = 'season';
  try {
    const engine = new ScrimCampaignEngine({ dataDir: dir });
    await engine.createCampaign({ id, gamesPerGeneration: 1, maxTicks: 7 });
    const advanced: number[] = [],
      evaluated: number[] = [];
    const events = (e: { type: string; generation: number }) => {
      if (e.type === 'generation_completed') advanced.push(e.generation);
      if (e.type === 'match_completed') evaluated.push(e.generation);
    };
    await engine.runCampaign(id, 25, events);
    await mkdir(join(dir, 'campaigns', id, 'generations', '.pending-interrupted'));
    const restored = new ScrimCampaignEngine({ dataDir: dir });
    expect((await restored.getCampaign(id)).currentGeneration).toBe(25);
    await restored.resumeCampaign(id, 55, events);
    expect(advanced).toEqual(Array.from({ length: 55 }, (_, i) => i + 1));
    expect(evaluated).toEqual(advanced.map((n) => n - 1));
    let parent: string | null = null;
    for (let g = 0; g <= 55; g++) {
      const record = ScrimGenerationRecordSchema.parse(await restored.generation(id, g));
      const seat = record.seats.B1;
      expect(record.previousGeneration).toBe(g ? g - 1 : null);
      expect(record.evaluation?.generation ?? null).toBe(g ? g - 1 : null);
      expect(seat.previousVersion).toBe(parent);
      parent = seat.version;
      if (g) expect(BatchScrimTelemetrySchema.safeParse(record.evaluation).success).toBe(true);
      for (const id of SEAT_IDS) expect(record.seats[id].changedFiles.length).toBeGreaterThan(0);
      const snap = await restored.seatSnapshot(id, g, 'B1');
      expect(snap.files['index.js']).toContain('createAgent');
      expect(snap.changedFiles).toEqual(seat.changedFiles);
    }
    const list = await restored.listCampaigns();
    expect(list.map((c) => [c.id, c.currentGeneration])).toEqual([[id, 55]]);
    await restored.resumeCampaign(id, 55);
    expect((await restored.getCampaign(id)).currentGeneration).toBe(55);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 240000);
