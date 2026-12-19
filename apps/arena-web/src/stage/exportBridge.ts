import type { ChampionProfile } from '../data/champion-profile.js';
import { SeatIdSchema, type ExportAudioPlan, type ExportAudioSegment, type MatchReplayPackage, type SeatId } from '@arena/protocol';
export type { ExportAudioPlan, ExportAudioSegment } from '@arena/protocol';
import { weaponTiles } from '../data/weapon-icons.js';
import { clamp } from '../data/catalog.js';
import { resolveBoard } from '../hud/autoBoard.js';
import type { ReplayIndex } from '../services/replayIndex.js';
import type { Battlefield, StageFrame } from './battlefield.js';
import { replayCinematics } from './timeline.js';

import type { AudioOptions } from './exportAudioPlan.js';
import type { WarmFrame } from './exportCheckpoints.js';
import type { PlanningRequest } from './exportPlanner.worker.js';
export { extractAudioPlan } from './exportAudioPlan.js';

type Champions = Readonly<Record<SeatId, ChampionProfile>>;
export function exportSettings(query: URLSearchParams) {
  if (query.get('export') !== '1') return;
  const board = query.get('board'), camera = query.get('camera');
  const seat = SeatIdSchema.safeParse(query.get('seat')).data;
  const zoom = Number(query.get('zoom')?.trim() || NaN);
  return {
    replay: query.get('replay') || 'demo', seriesId: query.get('seriesId'), campaignId: query.get('campaignId'),
    clean: query.get('hud') === 'clean',
    board: board === 'detail' || board === 'equipment' ? board : 'auto',
    camera: seat && board === 'detail' ? 'follow' : camera === 'aerial' || camera === 'follow' ? camera : 'auto',
    seat, zoom: Number.isFinite(zoom) ? clamp(zoom, .45, 2.2) : undefined,
  } as const;
}
type ExportSettings = NonNullable<ReturnType<typeof exportSettings>>;

interface FrameOptions { resetCamera?: boolean; finaleSeconds?: number; cinematicStrength?: number; preRoll?: boolean }
export interface ArenaExportBridge {
  meta: Pick<MatchReplayPackage['header'], 'matchId' | 'durationTicks' | 'tickRateHz'> & Pick<MatchReplayPackage, 'highlights'> & { hitstopTicks: number[] };
  terminate(): void;
  stepTo(tick: number, dtSec: number, opts?: FrameOptions): Promise<void>;
  prepareChunks(segments: readonly ExportAudioSegment[], fps: number, starts: readonly number[]): void;
  checkpoint(start: number): Promise<WarmFrame[]>;
  warmUp(frames: WarmFrame[]): Promise<void>;
  extractAudioPlan(segments: readonly ExportAudioSegment[], opts?: AudioOptions): Promise<ExportAudioPlan>;
}
declare global {
  interface Window { __ARENA_EXPORT__?: ArenaExportBridge }
}

function nonnegative(n: number) { return Number.isFinite(n) && n >= 0; }

export async function prepareExportAssets(field: Battlefield, champions: Champions) {
  // The sky and ten rigs are constructed synchronously. The map and skill textures, fonts and
  // CSS background atlases have separate browser loading lifecycles.
  const backgrounds = new Set(['/assets/ui/surface_tile.webp']);
  for (const hero of Object.values(champions)) {
    const atlas = weaponTiles.get(hero.weaponId);
    if (atlas) backgrounds.add(atlas.url);
  }
  const [terrain] = await Promise.all([field.texturesReady, document.fonts.ready, ...[...backgrounds].map(url => {
    const image = new Image();
    image.src = url;
    return image.decode();
  })]);
  if (!terrain) throw Error('战场地形或技能贴图载入失败');
}

export function createExportBridge(index: ReplayIndex, champions: Champions, field: Battlefield, settings: ExportSettings,
  root: HTMLElement, resetOverlay: () => void, present: (view: StageFrame, t: number, dt: number, strength: number) => void): ArenaExportBridge {
  const { matchId, durationTicks, tickRateHz } = index.replay.header;
  const lifetime = new AbortController();
  const decoded = new Set<string>();
  let resetLayers = false;
  const stepTo: ArenaExportBridge['stepTo'] = async (tick, dtSec, { resetCamera = false, finaleSeconds, cinematicStrength = 0, preRoll = false } = {}) => {
    lifetime.signal.throwIfAborted();
    if (!nonnegative(tick) || tick > durationTicks || !nonnegative(dtSec) ||
        (finaleSeconds !== undefined && !nonnegative(finaleSeconds)) || !nonnegative(cinematicStrength) || cinematicStrength > 1)
      throw new RangeError('Invalid export frame');
    if (resetCamera) {
      field.resetPresentation();
      resetLayers = true;
    }
    if (settings.zoom !== undefined) field.presentation.framing.zoom = settings.zoom;
    const seat = resolveBoard(settings.board, index, tick, settings.seat, settings.camera).seat;
    const frame = index.frame(tick), clock = { cinematic: true, cinematicStrength, finaleSeconds, offline: true };
    if (preRoll) {
      field.warmFraming(tick, dtSec, settings.camera, seat, frame, clock);
      return;
    }
    if (resetLayers) {
      resetLayers = false;
      resetOverlay();
      // Rebuild the HUD's paint layers at a cut. Chromium can otherwise reuse
      // partially rasterized edges from the previous shot. Both changes occur
      // in this task, before the scene or the compositor can paint a frame.
      const display = root.style.display;
      root.style.display = 'none';
      void root.offsetWidth;
      root.style.display = display;
    }
    const view = field.draw(tick, dtSec, settings.camera, seat, frame, clock);
    present(view, tick, dtSec, cinematicStrength);
    // A seek can introduce a previously unseen portrait, item or ceremony image.
    // CDP requests the composited surface after this commit and decode.
    const fresh = [...root.querySelectorAll('img')].filter(img => !img.complete || !decoded.has(img.src));
    await Promise.all(fresh.map(async img => { await img.decode(); decoded.add(img.src); }));
  };
  type Checkpoint = { promise: Promise<WarmFrame[]>; resolve: (f: WarmFrame[]) => void; reject: (e: Error) => void };
  const checkpoints = new Map<number, Checkpoint>();
  const workers = new Map<Worker, (error: Error) => void>();
  const finish = (worker: Worker) => {
    workers.delete(worker);
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    worker.terminate();
  };
  const startWorker = (segments: readonly ExportAudioSegment[], fps: number, fail: (e: Error) => void,
    starts?: readonly number[], includeAudio?: boolean) => {
    lifetime.signal.throwIfAborted();
    const canvas = root.querySelector('canvas')!;
    const request: PlanningRequest = { replay: settings.replay === 'demo' ? undefined : index.replay, champions, segments, starts,
      options: { fps, includeAudio, camera: settings.camera, board: settings.board, seat: settings.seat, zoom: settings.zoom,
        width: canvas.clientWidth, height: canvas.clientHeight } };
    const worker = new Worker(new URL('./exportPlanner.worker.ts', import.meta.url), { type: 'module' });
    const reject = (error: Error) => { finish(worker); fail(error); };
    workers.set(worker, reject);
    worker.onerror = event => reject(Error(event.message));
    worker.onmessageerror = () => reject(Error('Invalid export worker message'));
    try { worker.postMessage(request); } catch (error) { finish(worker); throw error; }
    return worker;
  };
  return {
    meta: { matchId, durationTicks, tickRateHz, highlights: index.replay.highlights, hitstopTicks: replayCinematics(index,undefined,champions).marks.map(m => m.tick) },
    stepTo,
    terminate() {
      lifetime.abort();
      for (const reject of workers.values()) reject(lifetime.signal.reason);
      checkpoints.clear();
    },
    prepareChunks(segments, fps, starts) {
      if (!starts.length) return;
      const pending = new Map<number, Checkpoint>();
      const worker = startWorker(segments, fps, error => { for (const entry of pending.values()) entry.reject(error); }, starts);
      for (const start of starts) {
        let resolve!: (frames: WarmFrame[]) => void, reject!: (e: Error) => void;
        const promise = new Promise<WarmFrame[]>((yes, no) => { resolve = yes; reject = no; });
        void promise.catch(() => {});
        const entry = { promise, resolve, reject };
        checkpoints.set(start, entry);
        pending.set(start, entry);
      }
      worker.onmessage = ({ data }) => {
        pending.get(data.start)?.resolve(data.frames);
        pending.delete(data.start);
        if (!pending.size) finish(worker);
      };
    },
    async checkpoint(start) {
      lifetime.signal.throwIfAborted();
      return checkpoints.get(start)!.promise;
    },
    async warmUp(frames) {
      lifetime.signal.throwIfAborted();
      resetLayers = true;
      for (const { state, tick, dt, cinematicStrength, finaleSeconds } of frames) {
        lifetime.signal.throwIfAborted();
        field.presentation.restore(state);
        await stepTo(tick, dt, { cinematicStrength, finaleSeconds });
      }
    },
    extractAudioPlan(segments, opts) {
      return new Promise<ExportAudioPlan>((resolve, reject) => {
        const worker = startWorker(segments, opts?.fps ?? 60, reject, undefined, opts?.includeAudio);
        worker.onmessage = ({ data }) => { finish(worker); resolve(data); };
      });
    },
  };
}
