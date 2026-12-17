import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { packMatchReplay, unpackMatchReplay } from '../packages/protocol/src/index.js';
import type { MatchSimulationOutput, RiftMatchSimulator } from '../packages/protocol/src/index.js';
import type { CoachInput, EvolutionProvider } from '../packages/scrim-runner/src/index.js';
import { jsonFile, readJson } from '../packages/scrim-runner/src/storage.js';

// The public series is atomic. Preserve paid decisions and completed games across a later CLI failure.
export function checkpointFinals(dir: string, provider: EvolutionProvider, simulator: RiftMatchSimulator,
  completedCoachCalls: number, callLimit: number) {
  mkdirSync(dir, { recursive: true });
  let pending = 0;
  async function decision<T>(name: string, input: CoachInput, draft: { history: unknown; selections: readonly { championId: string }[] },
    choose: () => Promise<T>): Promise<T> {
    const path = join(dir, 'g' + input.gameNumber + '-' + name + '.json');
    const context = [input.seed, input.side, draft.history, draft.selections.map(s => s.championId),
      input.reports.map(m => [m.matchId, m.durationTicks, m.winner])];
    if (existsSync(path)) {
      const saved = await readJson<{ context: unknown; value: T }>(path);
      assert.deepEqual(saved.context, context, 'Finals coach checkpoint belongs to a different fixture');
      return saved.value;
    }
    if (completedCoachCalls + pending >= callLimit) throw new Error('Reached the finals coach call limit of ' + callLimit);
    pending++;
    try {
      const value = await choose();
      completedCoachCalls++;
      await jsonFile(path, { context, value });
      return value;
    } finally { pending--; }
  }
  const coach: EvolutionProvider = {
    name: provider.name,
    evolveSeat: input => provider.evolveSeat(input),
    selectChampion: input => decision('turn-' + input.step.step, input, input.state, () => provider.selectChampion(input)),
    createPlaybook: input => decision('book-' + input.side, input, input.draft, () => provider.createPlaybook(input)),
  };
  const matches: RiftMatchSimulator = {
    runMatch(request) {
      const path = join(dir, request.matchId);
      const context = [request.seed, request.catalogVersion ?? null, request.seatMeta ?? null,
        request.participants ?? null, request.draft, request.playbooks];
      if (existsSync(path)) {
        const saved = JSON.parse(readFileSync(join(path, 'result.json'), 'utf8')) as {
          context: unknown; output: Omit<MatchSimulationOutput, 'replay'>;
        };
        assert.deepEqual(saved.context, context, 'Finals simulation checkpoint belongs to a different fixture');
        const manifest = JSON.parse(readFileSync(join(path, 'manifest.json'), 'utf8'));
        const bytes = readFileSync(join(path, 'frames.bin'));
        const frames = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        return { ...saved.output, replay: unpackMatchReplay(manifest, frames) };
      }
      const result = simulator.runMatch(request);
      const { replay, ...output } = result;
      assert.ok(replay);
      const { manifest, frameData } = packMatchReplay(replay);
      const stage = mkdtempSync(join(dir, '.game-'));
      try {
        writeFileSync(join(stage, 'manifest.json'), JSON.stringify(manifest));
        writeFileSync(join(stage, 'frames.bin'), frameData);
        writeFileSync(join(stage, 'result.json'), JSON.stringify({ context, output }));
        renameSync(stage, path);
      } finally { rmSync(stage, { recursive: true, force: true }); }
      return result;
    },
  };
  return { coaches: { blue: coach, red: coach }, simulator: matches };
}
