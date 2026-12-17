import { LOL_CATALOG } from '../../packages/hero-catalog/src/index.js';
import { SEAT_IDS, WORKSPACE_FILE_LIMIT_BYTES, WORKSPACE_LIMIT_BYTES, type MatchScrimTelemetry } from '../../packages/protocol/src/index.js';
import { createLolBaselineWorkspace } from '../../packages/sandbox/src/index.js';
import { aggregateBatchTelemetry, buildEvolutionPrompt, matchDiagnostics } from '../../packages/scrim-runner/src/index.js';
import { bySeat, opponent } from '../../packages/scrim-runner/src/common.js';
import type { AuditMatchResult } from './match.js';

export function measurePromptBudget(matches: readonly AuditMatchResult[]) {
  const { files } = createLolBaselineWorkspace(LOL_CATALOG);
  const baseBytes = Buffer.byteLength(files['base.js']!);
  const maxFileBytes = Math.max(...Object.values(files).map(source => Buffer.byteLength(source, 'utf8')));
  const workspaceBytes = Object.values(files).reduce((sum, source) => sum + Buffer.byteLength(source, 'utf8'), 0);
  const seats = matches.flatMap(game => {
    const match: MatchScrimTelemetry = {
      scope: 'match', campaignId: 'audit-166', matchId: 'audit-' + game.seed,
      generation: 1, durationTicks: game.ticks, winner: game.winner,
      seats: bySeat(id => {
        const s = game.final.seats[id];
        return { ...s.bill, earned: s.earned, damageDealt: s.damageDealt, jungleCs: s.jungleCs, visionScore: s.visionScore };
      }),
    };
    const stats = aggregateBatchTelemetry([match]).seats;
    const diagnostics = matchDiagnostics(match, {events: game.objectives, economySamples: []});
    for (const id of SEAT_IDS) {
      const s = game.final.seats[id];
      const enemy = game.final.seats[opponent(id)];
      const allied = game.final.teams[s.team], opposing = game.final.teams[enemy.team];
      Object.assign(diagnostics[id], {
        keystone:s.keystone, junglePet:s.junglePet ?? undefined,
        opponentItemsBuilt:enemy.inventory.flatMap(i => i ? [i.itemId] : []),
        finalGoldDiff:allied.earned - opposing.earned, combatActiveItemCasts:game.final.forensics[id].itemActives,
        teamKills:{allied:allied.kills, enemy:opposing.kills}, finalCs:s.cs, finalLevel:s.level,
        kills:s.kills, deaths:s.deaths, assists:s.assists, itemsBuilt:s.inventory.flatMap(i => i ? [i.itemId] : []),
      });
    }
    return SEAT_IDS.map(seatId => {
      const telemetry = stats[seatId];
      const prompt = buildEvolutionPrompt({seatId, generation:1, files, telemetry, faults:match.seats[seatId].faults,
        catalog:LOL_CATALOG, matches:[diagnostics[seatId]], lastMatch:match, lastMatchDiagnostics:diagnostics,
        topChampions:telemetry.heroProficiency.map(h => ({...h, kit:LOL_CATALOG.find(c => c.slug === h.championId)?.kit})),
        unreachableFiles:[]}, {pruneHeroFiles:true});
      return {seed:game.seed, seatId, bytes:Buffer.byteLength(prompt, 'utf8')};
    });
  });
  const maximum = seats.length ? Math.max(...seats.map(s => s.bytes)) : null;
  return {baseBytes, baseLimit:WORKSPACE_FILE_LIMIT_BYTES, maxFileBytes, workspaceBytes, workspaceLimitExclusive:WORKSPACE_LIMIT_BYTES + 1,
    workspaceLimit:WORKSPACE_LIMIT_BYTES, maximum, promptLimit:null, seats,
    passed:maximum !== null && maxFileBytes <= WORKSPACE_FILE_LIMIT_BYTES && workspaceBytes <= WORKSPACE_LIMIT_BYTES};
}
