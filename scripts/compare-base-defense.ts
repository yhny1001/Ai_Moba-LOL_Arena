/**
 * Base-defense metrics for replays (fix plan 1, section 3 step 4): how the losing side spent attacks on
 * minions in the final 73 seconds, how many enemy minions piled onto its high ground, and how fast the Nexus fell.
 *
 * Usage: node --conditions=development --import tsx scripts/compare-base-defense.ts <seriesId> [seriesId...]
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  decodeReplayChunk, pointInPolygon, RIFT_MAP_SPEC, SKILL_SLOTS, unpackMatchReplay,
  type ReplayFrameState, type Side,
} from '../packages/protocol/src/index.js';

const SERIES_DIR = resolve('data/showcase/series');
const FINAL_WINDOW_TICKS = 73 * 20;
const SPELL_TAGS = ['技能补刀', '技能清兵', '技能守家清兵', '脱离兵线围攻'] as const;
const clock = (tick: number) => `${Math.floor(tick / 1200)}:${String(Math.floor(tick / 20) % 60).padStart(2, '0')}`;

function analyze(seriesId: string) {
  const replays = join(SERIES_DIR, seriesId, 'replays');
  const matchDir = join(replays, readdirSync(replays).sort()[0]!);
  const replay = unpackMatchReplay(JSON.parse(readFileSync(join(matchDir, 'manifest.json'), 'utf8')),
    new Uint8Array(readFileSync(join(matchDir, 'frames.bin'))));
  const { header, entities, events } = replay, end = header.durationTicks;
  const winner = header.winner, loser: Side = winner === 'blue' ? 'red' : 'blue';
  const index = new Map(entities.map((e, i) => [e.id, i]));
  const minionSide = (id: string | undefined) => {
    const e = id === undefined ? undefined : entities[index.get(id) ?? -1];
    return e?.kind === 'minion' ? e.side : undefined;
  };
  const highland = RIFT_MAP_SPEC.bases[loser].highland.polygon;
  const nexus = index.get(loser + '-nexus')!;
  const current = new Map<number, ReplayFrameState>();
  const sides = { blue: 0, red: 0 } as Record<Side, number>;
  const spellCastsOnMinions = { ...sides }, tags = { blue: {} as Record<string, number>, red: {} as Record<string, number> };
  const finalWindow = { aa: 0, spells: 0 };
  let peakInBase = 0, peakTick = 0, endInBase = 0, nexusFirstHit: number | undefined;
  let next = 0;

  // A ground-targeted spell counts against minions only when no enemy champion stands near the aim point.
  const enemyMinionNear = (side: Side, x: number, y: number) => {
    let minion = false;
    for (const [i, s] of current) {
      const e = entities[i]!, near = s.hp > 0 && Math.hypot(s.x - x, s.y - y) <= 250;
      if (!near) continue;
      if (e.kind === 'hero' && (e.seatId[0] === 'B' ? 'blue' : 'red') !== side) return false;
      if (e.kind === 'minion' && e.side !== side) minion = true;
    }
    return minion;
  };
  for (const chunk of replay.frames.chunks) {
    let tick = chunk.startTick;
    for (const changes of decodeReplayChunk(chunk, replay.frames.encoding)) {
      for (const c of changes) {
        if (c.kind === 'remove') current.delete(c.entity);
        else current.set(c.entity, c.kind === 'spawn' ? c.state : { ...current.get(c.entity)!, ...c.state });
      }
      for (; next < events.length && events[next]!.tick <= tick; next++) {
        const ev = events[next]!;
        const side: Side = 'seatId' in ev && typeof ev.seatId === 'string' && ev.seatId[0] === 'B' ? 'blue' : 'red';
        if (ev.kind === 'intent' && (SPELL_TAGS as readonly string[]).includes(ev.intentTag))
          tags[side][ev.intentTag] = (tags[side][ev.intentTag] ?? 0) + 1;
        if (ev.kind !== 'cast') continue;
        const onMinion = minionSide(ev.targetId) !== undefined && minionSide(ev.targetId) !== side ||
          !ev.targetId && ev.targetPos !== undefined && enemyMinionNear(side, ev.targetPos.x, ev.targetPos.y);
        if (!onMinion) continue;
        const spell = (SKILL_SLOTS as readonly string[]).includes(ev.slot);
        if (spell) spellCastsOnMinions[side]++;
        if (side === loser && ev.tick >= end - FINAL_WINDOW_TICKS) {
          if (ev.slot === 'AA') finalWindow.aa++;
          else if (spell) finalWindow.spells++;
        }
      }
      if (tick % 20 === 0 || tick === end) {
        let inBase = 0;
        for (const [i, s] of current) {
          const e = entities[i]!;
          if (e.kind === 'minion' && e.side === winner && s.hp > 0 && pointInPolygon(s, highland)) inBase++;
        }
        if (inBase > peakInBase) { peakInBase = inBase; peakTick = tick; }
        if (tick === end) endInBase = inBase;
      }
      const hp = current.get(nexus)?.hp;
      if (nexusFirstHit === undefined && hp !== undefined && hp < 5500) nexusFirstHit = tick;
      tick++;
    }
  }
  const gates = events.filter(e => e.kind === 'structure_destroyed' && e.structureId.startsWith(loser + '-gate-'));
  const lastGate = gates.at(-1)?.tick;
  return {
    series: seriesId, winner, duration: clock(end), loser,
    loserFinal73s: finalWindow,
    spellCastsOnMinions: spellCastsOnMinions,
    spellIntents: tags,
    winnerMinionsOnLoserHighGround: { peak: peakInBase, peakAt: clock(peakTick), atEnd: endInBase },
    nexusSecondsFromFirstHit: nexusFirstHit === undefined ? null : +((end - nexusFirstHit) / 20).toFixed(1),
    nexusSecondsAfterLastGateTurret: lastGate === undefined ? null : +((end - lastGate) / 20).toFixed(1),
  };
}

for (const id of process.argv.slice(2)) console.log(JSON.stringify(analyze(id)));
