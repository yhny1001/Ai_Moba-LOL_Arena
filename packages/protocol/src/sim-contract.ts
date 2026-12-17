import type {
  ChampionSpec,
  CoachPlaybook,
  FamilyId,
  LockedDraft,
  LolChampionSpec,
  MatchInitContext,
  MatchReplayPackage,
  MatchScrimTelemetry,
  SeatId,
  Side,
  TickAction,
  TickContext,
} from './index.js';

/** Runtime callback provided by @arena/sandbox (or test stubs) to drive all 10 isolated seats per tick. */
export interface SeatControllerMap {
  /** The host can resolve static SDK lookups against the exact catalog used for this match. */
  onMatchStart?(seatId: SeatId, init: MatchInitContext, publicCatalog?: readonly LolChampionSpec[]): { elapsedMs: number; error?: string };
  onTick(seatId: SeatId, ctx: TickContext): {
    action: TickAction;
    elapsedMs: number;
    fuelUsed?: number;
    timedOut?: boolean;
    error?: string;
    faultKind?: 'syntax' | 'runtime' | 'memory' | 'timeout';
  };
}

export interface MatchSeatMetadata {
  readonly trainingSeat: SeatId;
  readonly version: string;
}

export interface MatchSimulationRequest {
  readonly matchId: string;
  readonly campaignId?: string;
  readonly generation?: number;
  readonly seriesId?: string;
  readonly gameNumber?: number;
  readonly seed: number;
  readonly maxTicks?: number;
  readonly catalog: readonly ChampionSpec[];
  readonly catalogVersion?: string;
  readonly participants?: Partial<Record<SeatId, { readonly family: FamilyId; readonly modelId: string }>>;
  readonly draft: LockedDraft;
  readonly playbooks: Readonly<Record<Side, CoachPlaybook>>;
  readonly seatMeta?: Readonly<Record<SeatId, MatchSeatMetadata>>;
  readonly seats: SeatControllerMap;
  /** Optional frame capture toggle: false in ultra-fast scrims if only telemetry is needed, true when recording replays. */
  readonly recordReplay?: boolean;
}

export interface MatchSimulationOutput {
  readonly matchId: string;
  readonly winner: Side;
  readonly durationTicks: number;
  readonly finalStateHash: string;
  readonly telemetry: MatchScrimTelemetry;
  readonly replay?: MatchReplayPackage;
}

export interface RiftMatchSimulator {
  runMatch(request: MatchSimulationRequest): MatchSimulationOutput;
}
