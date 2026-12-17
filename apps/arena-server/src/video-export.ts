import { link, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { ExportAudioPlanSchema, TICK_RATE_HZ, VideoExportRequestSchema, type VideoExportJob, type VideoExportRequest } from '@arena/protocol';
import { renderAudioTrack } from './audio-render.js';
import { captureViewport, chromeBinary, openCaptureBrowser } from './export-cdp.js';
import { curateExportSegments, scheduleRenderChunks, splitRenderChunks, type RenderFrame } from './export-plan.js';
import { ffmpeg, writePipe } from './export-process.js';

export const ExportSubmissionSchema = VideoExportRequestSchema.extend({ audioPlan: ExportAudioPlanSchema.optional() });
type ExportSubmission = ReturnType<typeof ExportSubmissionSchema.parse>;
type Browser = Awaited<ReturnType<typeof openCaptureBrowser>>;
type Page = Browser['first'];
type Chunk = ReturnType<typeof splitRenderChunks>[number];
type Progress = Pick<VideoExportJob, 'stage' | 'renderedFrames' | 'totalFrames' | 'percent' | 'effectiveFps' | 'etaSeconds'>;
interface RenderOptions {
  id: string; outputDir: string; apiUrl: string; signal: AbortSignal;
  outputFileName?: string;
  /** Extend a preview reaching the Nexus through the in-engine shatter animation. */
  finaleHoldSec?: number;
  onProgress: (progress: Progress) => void;
}

function frameArgs(frame: RenderFrame) {
  return [frame.tick, frame.isCutBoundary ? 0 : frame.dtSec, { resetCamera: frame.isCutBoundary,
    finaleSeconds: frame.finaleSeconds, cinematicStrength: frame.cinematicStrength }];
}

/** Restore the same director, shadow and HUD state as uninterrupted playback. */
async function warmCamera(page: Page, chunk: Chunk, planner: Page, signal: AbortSignal) {
  signal.throwIfAborted();
  const first = chunk.frameAt(chunk.startFrame);
  if (first.isCutBoundary) return;
  const frames = await planner.evaluate('window.__ARENA_EXPORT__.checkpoint(' + chunk.startFrame + ')', 0);
  signal.throwIfAborted();
  await page.evaluate('window.__ARENA_EXPORT__.warmUp(' + JSON.stringify(frames) + ')');
}

class VideoEncoderError extends Error {}

export function videoEncoders({ resolution, fps }: Pick<VideoExportRequest, 'resolution' | 'fps'>, platform: NodeJS.Platform) {
  // Every 1080p viewport is supersampled. A 720p capture already has the delivery dimensions.
  const software = resolution === '1080p'
    ? ['-vf', 'scale=1920:1080:flags=lanczos', '-c:v', 'libx264', '-threads', '2', '-preset', 'fast', '-crf', '14']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18'];
  const hardware = resolution === '720p' && platform === 'darwin'
    ? ['-c:v', 'h264_videotoolbox', '-b:v', fps === 60 ? '8M' : '6M'] : undefined;
  return { software, hardware };
}

async function renderChunk(page: Page, chunk: Chunk, filename: string, fps: number,
  encoder: string[], signal: AbortSignal, advance: () => void, planner: Page) {
  // JPEG is full-range. Negotiate TV levels during conversion to H.264 4:2:0.
  const proc = ffmpeg(['-filter_threads', '1', '-threads', '1', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-framerate', String(fps), '-i', 'pipe:0',
    '-an', ...encoder, '-pix_fmt', 'yuv420p', '-color_range', 'tv', filename], signal);
  let writing = Promise.resolve();
  try {
    await warmCamera(page, chunk, planner, signal);
    for (let i = chunk.startFrame; i < chunk.endFrame; i++) {
      signal.throwIfAborted();
      const frame = chunk.frameAt(i);
      await page.evaluate('window.__ARENA_EXPORT__.stepTo(...' + JSON.stringify(frameArgs(frame)) + ')');
      const jpeg = await page.screenshot();
      await writing;
      writing = writePipe(proc.child.stdin, jpeg, signal).then(advance, error => { throw new VideoEncoderError(String(error)); });
      // The encoder can fail while Chrome is producing the next frame.
      void writing.catch(() => {});
    }
    await writing;
    proc.child.stdin.end();
    await proc.done.catch(error => { throw new VideoEncoderError(String(error)); });
  } finally {
    await proc.stop();
    await writing.catch(() => {});
  }
}

export async function renderVideoExport(request: ExportSubmission, options: RenderOptions): Promise<string> {
  const { fps, resolution } = request, { outputDir, onProgress } = options;
  if (options.outputFileName !== undefined && !/^[\p{L}\p{N}_. -]+\.mp4$/iu.test(options.outputFileName))
    throw new Error('Expected an MP4 filename without a directory');
  if (options.finaleHoldSec !== undefined && !(options.finaleHoldSec >= 0 && options.finaleHoldSec <= 4.5))
    throw new RangeError('Invalid finale hold');
  const url = new URL(request.webUrl ?? 'http://127.0.0.1:5173');
  url.search = new URLSearchParams({ export: '1', replay: request.replayId, hud: request.hud, board: request.board,
    camera: request.camera ?? 'auto', exportApi: options.apiUrl,
    ...(request.seat && { seat: request.seat }), ...(request.zoom !== undefined && { zoom: String(request.zoom) }),
    ...(request.seriesId && { seriesId: request.seriesId }), ...(request.campaignId && { campaignId: request.campaignId }) }).toString();
  const controller = new AbortController(), signal = AbortSignal.any([controller.signal, options.signal]);
  signal.throwIfAborted();
  await mkdir(outputDir, { recursive: true });
  const temp = await mkdtemp(join(outputDir, '.render-'));
  const tasks: Promise<unknown>[] = [];
  const browsers: Browser[] = [];
  let published: string | undefined;
  try {
    const binary = await chromeBinary();
    const { width, height, deviceScaleFactor } = captureViewport(request);
    async function openBrowser(index: number) {
      const browser = await openCaptureBrowser(binary, join(temp, 'chrome-' + index), url.href, width, height, signal, deviceScaleFactor);
      browsers.push(browser);
      return browser;
    }
    const primary = await openBrowser(0), first = primary.first;
    const meta = first.meta;
    if (meta.tickRateHz !== TICK_RATE_HZ || (request.replayId !== 'demo' && meta.matchId !== request.replayId))
      throw Error('导出页面与所选回放不符');
    const segments = curateExportSegments(meta, meta.highlights, request, meta.hitstopTicks);
    const last = segments.at(-1);
    if (options.finaleHoldSec && last?.endTick === meta.durationTicks) last.finaleHoldSec = options.finaleHoldSec;
    const totalFrames = splitRenderChunks(segments, fps, 1)[0]?.endFrame ?? 0;
    if (!totalFrames) throw Error('预览区间没有可导出的帧');
    const override = Number(process.env.ARENA_EXPORT_WORKERS);
    const workers = Number.isInteger(override) && override > 0 ? Math.min(8, override)
      : totalFrames < 240 ? 1 : Math.min(6, Math.max(1, Math.floor(cpus().length / 2)));
    const lanes = workers === 1 ? [splitRenderChunks(segments, fps, 1)] : scheduleRenderChunks(segments, fps, workers);
    const chunks = lanes.flat().sort((a, b) => a.startFrame - b.startFrame);
    // Each browser owns a CDP connection and a process group. The first page alone owns the planner.
    const requestedBrowsers = Number(process.env.ARENA_EXPORT_BROWSERS);
    const count = Math.min(lanes.length, Number.isInteger(requestedBrowsers) && requestedBrowsers > 0 ? requestedBrowsers : 2);
    const pool = Array.from({ length: count }, (_, i) => i ? openBrowser(i) : Promise.resolve(primary));
    const workerPages = lanes.map((_, i) => pool[i % count]!.then(browser => i < count ? browser.first : browser.openWorker()));
    tasks.push(...workerPages);
    for (const opening of workerPages) void opening.catch(error => controller.abort(error));
    let renderedFrames = 0, renderStart = 0;
    function progress(stage: Progress['stage']) {
      const elapsed = renderStart ? (performance.now() - renderStart) / 1000 : 0;
      const effectiveFps = elapsed ? renderedFrames / elapsed : 0;
      onProgress({ stage, totalFrames, renderedFrames, effectiveFps,
        percent: Math.min(99, Math.floor(renderedFrames / totalFrames * 100)),
        etaSeconds: effectiveFps ? (totalFrames - renderedFrames) / effectiveFps : null });
    }
    progress('preparing');
    const starts = chunks.filter(c => !c.frameAt(c.startFrame).isCutBoundary).map(c => c.startFrame);
    await first.evaluate('window.__ARENA_EXPORT__.prepareChunks(...' + JSON.stringify([segments, fps, starts]) + ')');
    const audio = request.audio === false ? undefined : (async () => {
      const plan = request.audioPlan ?? ExportAudioPlanSchema.parse(await first.evaluate<unknown>(
        'window.__ARENA_EXPORT__.extractAudioPlan(' + JSON.stringify(segments) + ',' + JSON.stringify({ fps }) + ')', 0));
      // The frame grid is authoritative, including hit stops and the finale hold.
      return renderAudioTrack({ ...plan, durationSec: totalFrames / fps }, temp, signal);
    })();
    async function capture(encoder: string[]) {
      const attempt = new AbortController(), rendering = AbortSignal.any([signal, attempt.signal]);
      renderedFrames = 0;
      renderStart = 0;
      const jobs = lanes.map(async (lane, i) => {
        const page = await workerPages[i]!;
        rendering.throwIfAborted();
        if (!renderStart) { renderStart = performance.now(); progress('rendering'); }
        for (const chunk of lane) {
          rendering.throwIfAborted();
          await renderChunk(page, chunk, join(temp, 'chunk-' + chunk.startFrame + '.mp4'), fps, encoder, rendering, () => {
            renderedFrames++;
            progress('rendering');
          }, first);
        }
      });
      try { await Promise.all(jobs); }
      finally { attempt.abort(); await Promise.allSettled(jobs); }
    }
    const video = (async () => {
      const { hardware, software } = videoEncoders(request, process.platform);
      if (hardware) {
        try { await capture(hardware); return; }
        catch (error) {
          signal.throwIfAborted();
          if (!(error instanceof VideoEncoderError)) throw error;
        }
      }
      // All chunks must use the same encoder, including after a hardware session failure.
      await capture(software);
    })();
    tasks.push(video);
    if (audio) tasks.push(audio);
    const [, audioPath] = await Promise.all([video, audio]);
    progress('muxing');
    const concat = join(temp, 'concat.txt');
    await writeFile(concat, chunks.map(c =>
      "file 'chunk-" + c.startFrame + ".mp4'\nduration " + ((c.endFrame - c.startFrame) / fps).toFixed(9)).join('\n') + '\n');
    const merged = join(temp, 'merged.mp4');
    await ffmpeg(['-f', 'concat', '-safe', '0', '-i', concat, ...(audioPath ? ['-i', audioPath] : []), '-map', '0:v:0',
      ...(audioPath ? ['-map', '1:a:0', '-c:a', 'copy'] : []), '-c:v', 'copy', '-movflags', '+faststart', merged], signal).done;
    signal.throwIfAborted();
    const matchId = VideoExportRequestSchema.shape.replayId.parse(meta.matchId);
    const filename = options.outputFileName ?? [matchId, request.mode, resolution, fps + 'fps', options.id.slice(0, 8)].join('-') + '.mp4';
    const target = resolve(outputDir, filename);
    // Publish a complete file atomically, without replacing an earlier export on an ID collision.
    await link(merged, target);
    published = target;
  } finally {
    controller.abort();
    await Promise.allSettled(tasks);
    await Promise.all(browsers.map(browser => browser.close()));
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
    if (options.signal.aborted && published) await rm(published, { force: true });
  }
  options.signal.throwIfAborted();
  return published;
}
