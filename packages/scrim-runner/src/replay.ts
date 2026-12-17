import {
  ECONOMY_SAMPLE_INTERVAL_TICKS,
  FAMILY_IDS,
  MatchReplayPackageSchema,
  REPLAY_FRAME_ENCODING,
  RIFT_MAP_ID,
  SEAT_IDS,
  TICK_RATE_HZ,
} from '@arena/protocol';
import type {
  HighlightMarker,
  MatchReplayPackage,
  MatchSimulationRequest,
  ReplayEvent,
  ReplayFrameChange,
  ReplayFrameChunk,
  ReplayFrameState,
  Side,
} from '@arena/protocol';
import { encodeReplayChunk } from '@arena/protocol';
import { bySeat } from './common.js';

type Entity = MatchReplayPackage['entities'][number];
export interface FrameEntity {
  spec: Entity;
  state: ReplayFrameState;
}

export class ReplayRecorder {
  private entities: Entity[] = [];
  private indices = new Map<string, number>();
  private live = new Map<number, ReplayFrameState>();
  private frames: ReplayFrameChange[][] = [];
  private chunks: ReplayFrameChunk[] = [];
  private events: ReplayEvent[] = [];
  private highlights: HighlightMarker[] = [];
  private economySamples: { tick: number; goldDiff: number; experienceDiff: number }[] = [];
  constructor(
    private request: Omit<MatchSimulationRequest,'catalog'>,
    private duration: number,
  ) {}
  event(e: ReplayEvent) {
    this.events.push(e);
    if (e.kind === 'kill' || e.kind === 'contract_locked') {
      this.highlights.push({
        kind:
          e.kind === 'kill'
            ? this.highlights.some((h) => h.kind === 'first_blood')
              ? 'solo_kill'
              : 'first_blood'
            : 'contract',
        tick: e.tick,
        startTick: Math.max(0, e.tick - 24),
        endTick: Math.min(this.duration, e.tick + 24),
        position: e.position,
        focusSeats: e.kind === 'kill' ? [e.victim, ...(e.killer ? [e.killer] : [])] : [e.contract.initiator],
      });
    }
  }
  economy(tick: number, goldDiff: number, experienceDiff: number) {
    if (tick % ECONOMY_SAMPLE_INTERVAL_TICKS === 0) this.economySamples.push({ tick, goldDiff, experienceDiff });
  }
  capture(tick: number, entities?: FrameEntity[]) {
    const first = !this.frames.length;
    const changes: ReplayFrameChange[] = [];
    if (entities) {
      const next = new Map<number, ReplayFrameState>();
      for (const { spec, state } of entities) {
        let i = this.indices.get(spec.id);
        if (i === undefined) {
          i = this.entities.length;
          this.indices.set(spec.id, i);
          this.entities.push(spec);
        }
        next.set(i, state);
        const old = this.live.get(i);
        if (first || !old) changes.push({ kind: 'spawn', entity: i, state });
        else {
          const delta = Object.fromEntries(
            Object.entries(state).filter(([key, value]) => old[key as keyof ReplayFrameState] !== value),
          );
          if (Object.keys(delta).length) changes.push({ kind: 'update', entity: i, state: delta });
        }
      }
      if (!first) for (const i of this.live.keys()) if (!next.has(i)) changes.push({ kind: 'remove', entity: i });
      this.live = next;
    } else if (first) for (const [entity, state] of this.live) changes.push({ kind: 'spawn', entity, state });
    changes.sort((a, b) => a.entity - b.entity);
    this.frames.push(changes);
    if (this.frames.length === 200 || tick === this.duration) {
      this.chunks.push(encodeReplayChunk(tick + 1 - this.frames.length, this.frames));
      this.frames = [];
    }
  }
  finish(winner: Side): MatchReplayPackage {
    const r = this.request;
    return MatchReplayPackageSchema.parse({
      header: {
        version: 1,
        mapId: RIFT_MAP_ID,
        tickRateHz: TICK_RATE_HZ,
        matchId: r.matchId,
        seriesId: r.seriesId,
        catalogVersion: 'contract-v1',
        seed: BigInt.asUintN(64, BigInt(r.seed)).toString(),
        durationTicks: this.duration,
        winner,
        draft: r.draft,
        playbooks: r.playbooks,
        roster: bySeat((id) => {
          const seat = r.seatMeta?.[id]?.trainingSeat ?? id;
          return {
            family: r.participants?.[id]?.family ?? FAMILY_IDS[SEAT_IDS.indexOf(seat)],
            modelId: r.participants?.[id]?.modelId ?? 'seat/' + seat,
            championId: r.draft.assignments[id].championId,
            workspaceVersion: r.seatMeta?.[id]?.version ?? 'v0',
          };
        }),
      },
      entities: this.entities,
      events: this.events.sort((a, b) => a.tick - b.tick),
      highlights: this.highlights,
      economySamples: this.economySamples,
      frames: { encoding: REPLAY_FRAME_ENCODING, chunks: this.chunks },
    });
  }
}
