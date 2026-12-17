import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { Writable } from 'node:stream';
import { getEventListeners } from 'node:events';
import { expect, it, vi } from 'vitest';
import type { ExportAudioPlan, ExportAudioSegment, VideoExportJob, VideoExportRequest } from '@arena/protocol';
import { mixAudioBlocks, renderAudioTrack } from '../src/audio-render.js';
import { curateExportSegments, scheduleRenderChunks, splitRenderChunks } from '../src/export-plan.js';
import * as processTools from '../src/export-process.js';
import * as cdp from '../src/export-cdp.js';
import { startArenaServer } from '../src/index.js';
import * as video from '../src/video-export.js';

const header = { durationTicks: 2000, tickRateHz: 20 } as const;
const request: VideoExportRequest = { replayId: 'demo', mode: 'full', fps: 60, resolution: '1080p',
  speed: 1, hud: 'full', board: 'auto', audio: true, previewSeconds: 2 };

it.each([
  ['1080p', undefined, 1280, 720, 2], ['1080p', 'compact', 1280, 720, 2],
  ['1080p', 'balanced', 1440, 810, 2], ['1080p', 'native', 1920, 1080, 2],
  ['720p', undefined, 1280, 720, 1], ['720p', 'balanced', 1280, 720, 1], ['720p', 'native', 1280, 720, 1],
] as const)('sets the CSS viewport and device scale for %s with UI scale %s', (resolution, uiScale, width, height, deviceScaleFactor) => {
  expect(cdp.captureViewport({ resolution, uiScale })).toEqual({ width, height, deviceScaleFactor });
});

it.each([undefined, 2])('sends device scale %s and quality 98 to the attached CDP target', async deviceScaleFactor => {
  const jpeg = Buffer.from('frame'), sent = vi.fn();
  const replies: Record<string, unknown> = {
    'Target.attachToTarget': { sessionId: 'worker-session' }, 'Page.navigate': {},
    'Runtime.evaluate': { result: { value: { meta: { ...header, matchId: 'demo', highlights: [], hitstopTicks: [] } } } },
    'Page.captureScreenshot': { data: jpeg.toString('base64') },
  };
  const connection = { async call<T>(method: string, params?: object, sessionId?: string) {
    sent(method, params, sessionId);
    return replies[method] as T;
  } };
  const page = await cdp.captureTarget(connection, 'worker', 'about:blank',
    { width: 1280, height: 720, deviceScaleFactor }, new AbortController().signal);
  expect(await page.screenshot()).toEqual(jpeg);
  expect(sent).toHaveBeenCalledWith('Emulation.setDeviceMetricsOverride',
    { width: 1280, height: 720, deviceScaleFactor: deviceScaleFactor ?? 1, mobile: false }, 'worker-session');
  expect(sent).toHaveBeenCalledWith('Page.captureScreenshot', { format: 'jpeg', quality: 98 }, 'worker-session');
});

it.each([30, 60] as const)('downsamples the 1080p master with libx264 and reserves hardware encoding for 720p at %i fps', fps => {
  for (const platform of ['darwin', 'linux'] as const) {
    expect(video.videoEncoders({ resolution: '1080p', fps }, platform)).toEqual({
      software: ['-vf', 'scale=1920:1080:flags=lanczos', '-c:v', 'libx264', '-threads', '2', '-preset', 'fast', '-crf', '14'],
      hardware: undefined,
    });
    expect(video.videoEncoders({ resolution: '720p', fps }, platform)).toEqual({
      software: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18'],
      hardware: platform === 'darwin' ? ['-c:v', 'h264_videotoolbox', '-b:v', fps === 60 ? '8M' : '6M'] : undefined,
    });
  }
});

it('rejects a blocked pipe on abort, close or error and rejects already unusable pipes before writing', async () => {
  for (const cause of ['abort', 'close', 'error', 'already aborted', 'destroyed', 'ended'] as const) {
    const write = vi.fn(), stream = new Writable({ write });
    const controller = new AbortController(), error = Error(cause);
    if (cause === 'already aborted') controller.abort(error);
    if (cause === 'destroyed') stream.destroy();
    if (cause === 'ended') stream.end();
    const pending = processTools.writePipe(stream, Buffer.alloc(1), controller.signal);
    if (cause === 'abort') controller.abort(error);
    if (cause === 'close') stream.destroy();
    if (cause === 'error') stream.destroy(error);
    await expect(pending).rejects.toThrow(['close', 'destroyed', 'ended'].includes(cause) ? /closed/ : cause);
    expect(write).toHaveBeenCalledTimes(['abort', 'close', 'error'].includes(cause) ? 1 : 0);
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
    expect(stream.listenerCount('close') + stream.listenerCount('error')).toBe(0);
    stream.destroy();
  }
});

it.each([2, 3])('cancels %i browser groups with three blocked encoders within two seconds and removes their profiles', async browserCount => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-blocked-export-'));
  const children: ReturnType<typeof processTools.startTool>[] = [];
  const encoders: typeof children = [], profiles: string[] = [];
  const idle = (signal: AbortSignal) => {
    const tool = processTools.startTool(process.execPath, ['-e', 'setInterval(() => {}, 60000)'], signal, true);
    children.push(tool);
    return tool;
  };
  const page = { meta: { matchId: 'demo', durationTicks: 2000, tickRateHz: 20 as const, highlights: [], hitstopTicks: [] },
    evaluate: async <T>() => undefined as T, screenshot: async () => Buffer.alloc(8 * 1024 * 1024) };
  const openWorker = vi.fn(async () => page);
  const binary = vi.spyOn(cdp, 'chromeBinary').mockResolvedValue(process.execPath);
  const browser = vi.spyOn(cdp, 'openCaptureBrowser').mockImplementation(async (_binary, profile, _url, _w, _h, signal) => {
    const tool = idle(signal);
    profiles.push(basename(profile));
    await mkdir(profile);
    return { first: page, openWorker, close: tool.stop };
  });
  const encoder = vi.spyOn(processTools, 'ffmpeg').mockImplementation((_args, signal) => {
    const tool = idle(signal);
    encoders.push(tool);
    return tool;
  });
  const server = await startArenaServer({ port: 0, dataDir: dir, exportOutputDir: dir });
  try {
    vi.stubEnv('ARENA_EXPORT_WORKERS', '3');
    vi.stubEnv('ARENA_EXPORT_BROWSERS', String(browserCount));
    const url = server.url + '/api/exports';
    const accepted = await fetch(url, { method: 'POST', body: JSON.stringify({ ...request, audio: false }) });
    const { id } = await accepted.json() as VideoExportJob;
    await vi.waitFor(() => {
      expect(encoders).toHaveLength(3);
      expect(encoders.every(tool => tool.child.stdin.writableNeedDrain)).toBe(true);
    });
    expect(profiles).toEqual(Array.from({ length: browserCount }, (_, i) => 'chrome-' + i));
    for (const [, , , width, height, , ratio] of browser.mock.calls)
      expect([width, height, ratio]).toEqual([1280, 720, 2]);
    expect(openWorker).toHaveBeenCalledTimes(3 - browserCount);
    expect((await readdir(dir)).some(p => p.startsWith('.render-'))).toBe(true);
    const start = performance.now();
    const res = await fetch(url + '/' + id + '/cancel', { method: 'POST', signal: AbortSignal.timeout(2000) });
    expect(await res.json()).toMatchObject({ id, status: 'cancelled', stage: 'cancelled' });
    expect(performance.now() - start).toBeLessThan(2000);
    expect(await readdir(dir)).toEqual([]);
    for (const { child } of children) {
      const pid = child.pid!;
      expect(() => process.kill(pid, 0)).toThrow();
      if (process.platform !== 'win32') expect(() => process.kill(-pid, 0)).toThrow();
    }
  } finally {
    vi.unstubAllEnvs();
    await Promise.all(children.map(proc => proc.stop()));
    await server.close();
    binary.mockRestore(); browser.mockRestore(); encoder.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

it('assigns every output frame once and balances the early and late ranges across five workers', () => {
  const segments = [{ startTick: 0, endTick: 42107, speed: 1, outputStartSec: 0, finaleHoldSec: 4.5 }];
  const lanes = scheduleRenderChunks(segments, 60, 5);
  expect(lanes.map(l => l[0]!.startFrame)).toEqual([0, 120, 240, 360, 480]);
  const sizes = lanes.map(l => l.reduce((sum, c) => sum + c.endFrame - c.startFrame, 0));
  expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
  let next = 0;
  for (const chunk of lanes.flat().sort((a, b) => a.startFrame - b.startFrame)) {
    expect(chunk.startFrame).toBe(next);
    next = chunk.endFrame;
  }
  expect(next).toBe(splitRenderChunks(segments, 60, 1)[0]!.endFrame);
});

it('includes the full ceremony and bounds targeted previews in output seconds', () => {
  expect(curateExportSegments(header, [], { mode: 'full' })).toEqual([
    { startTick: 0, endTick: 2000, outputStartSec: 0, speed: 1, finaleHoldSec: 4.5 },
  ]);
  for (const [startTick, endTick] of [[800, 880], [1990, 2000]] as const) {
    expect(curateExportSegments(header, [], { mode: 'full', startTick, speed: 2, previewSeconds: 2 }))
      .toEqual([{ startTick, endTick, outputStartSec: 0, speed: 2, finaleHoldSec: 0 }]);
  }
});

it('sorts and pads peak ticks, merges gaps through 80 ticks, and appends the climax once', () => {
  const segments = curateExportSegments(header, [
    { kind: 'ace', tick: 1680 }, { kind: 'tower', tick: 501 }, { kind: 'first_blood', tick: 20 },
    { kind: 'dragon', tick: 260 }, { kind: 'contract', tick: 990 }, { kind: 'baron', tick: 1880 },
  ], { mode: 'highlights', speed: 2 });
  expect(segments.map(s => [s.startTick, s.endTick, s.outputStartSec, s.finaleHoldSec])).toEqual([
    [0, 330, 0, 0], [411, 571, 8.25, 0], [1590, 2000, 12.25, 4.5],
  ]);
  for (const durationTicks of [0, 42, 2000])
    expect(curateExportSegments({ ...header, durationTicks }, [], { mode: 'highlights' })).toEqual([
      { startTick: Math.max(0, durationTicks - 140), endTick: durationTicks, outputStartSec: 0, speed: 1, finaleHoldSec: 4.5 },
    ]);
});

it('maps the same half-open frame grid across worker boundaries, fractional cuts and held finale frames', () => {
  const segments: ExportAudioSegment[] = [
    { startTick: 10, endTick: 17, speed: 2, outputStartSec: 0 },
    { startTick: 70, endTick: 95, speed: 2, outputStartSec: .175, finaleHoldSec: 4.5 },
  ];
  const frames = (workers: number) => splitRenderChunks(segments, 30, workers).flatMap(chunk =>
    Array.from({ length: chunk.endFrame - chunk.startFrame }, (_, n) => [chunk.startFrame + n, chunk.frameAt(chunk.startFrame + n)] as const));
  const all = frames(1);
  expect(frames(4)).toEqual(all);
  expect(all.map(([i]) => i)).toEqual(Array.from({ length: 159 }, (_, i) => i));
  expect(all.filter(([, f]) => f.isCutBoundary).map(([i]) => i)).toEqual([0, 6]);
  expect(all[6]![1]).toMatchObject({ tick: 71, dtSec: 1/30 });
  expect(all[24]![1]).toMatchObject({ tick: 95, finaleSeconds: 0 });
  expect(all.at(-1)![1].finaleSeconds).toBeCloseTo(4.5 - 1/30);
  const preview = curateExportSegments(header, [], request);
  expect(splitRenderChunks(preview, 60, 1)[0]).toMatchObject({ startFrame: 0, endFrame: 120 });
});

it('keeps the same freeze, recovery and finale frame on every worker including a cut inside a freeze', () => {
  const segments = curateExportSegments(header, [], { mode: 'full', speed: 1 }, [31, 34, 320]);
  const chunks = splitRenderChunks(segments, 60, 4), serial = splitRenderChunks(segments, 60, 1)[0]!;
  for (const chunk of chunks)
    for (let i = chunk.startFrame; i < chunk.endFrame; i++) expect(chunk.frameAt(i)).toEqual(serial.frameAt(i));
  expect(serial.frameAt(93)).toMatchObject({ tick: 31, cinematicStrength: 0 });
  expect(serial.frameAt(99)).toMatchObject({ tick: 31, cinematicStrength: 1 });
  expect(serial.frameAt(108).tick).toBeCloseTo(31 + (.25 - .12) * 20 * .35);
  const preview = curateExportSegments(header, [], { mode: 'full', speed: 1, previewSeconds: 1.6 }, [31, 34]);
  expect(splitRenderChunks(preview, 60, 1)[0]!.endFrame).toBe(96);
  expect(preview[0]!.endTick).toBe(31);
});

it('serializes speech, replaces stale queued lines, retains the stereo hall and ducks BGM on a freeze', () => {
  const calls = ['welcome', 'champion_slain', 'killing_spree', 'ace', 'steal'];
  const cues = calls.map((name, i) => ({
    tSec: i * .01, layer: 'voice' as const, asset: 'voice/' + name + '.mp3', gain: 1, pan: 0, priority: i,
  }));
  const assets = new Map(cues.map((cue, i) => {
    const pcm = new Float32Array(2 * 4800);
    for (let j = 0; j < pcm.length; j += 2) pcm[j] = (i + 1) * .1;
    return [cue.asset, pcm];
  }));
  const voicePlan = { durationSec: 1, segmentCutsSec: [], bgmSamples: [], ambienceSegments: [], cues };
  const samples = Float32Array.from([...mixAudioBlocks(voicePlan, assets)].flatMap(block => Array.from(block)));
  const left = (sec: number) => samples[Math.round(48000 * sec) * 2]!;
  expect([left(.05), left(.15), left(.25), left(.35)]).toEqual([.092, .368, .46, 0].map(v => expect.closeTo(v, 5)));
  expect(samples[4801]).toBe(0);
  const bgm = { ...voicePlan, cues: [], bgmSamples: [{ tSec: 0, phase: 'early' as const, fight: 0 }],
    hitstopDucks: [{ tSec: .1, durationSec: .12 }] };
  const mix = [...mixAudioBlocks(bgm, new Map([['bgm/bgm_calm.mp3', new Float32Array([1, 1])]]))];
  expect(mix[0]![2 * 2400]).toBeCloseTo(.3);
  expect(mix[0]![2 * 8100]).toBeCloseTo(.3 * .36, 2);
});

it('mixes phase/fight beds, rift changes, centered ducking voice and panned impacts with cut and tail fades', () => {
  const plan: ExportAudioPlan = { durationSec: 4, segmentCutsSec: [3],
    bgmSamples: [{ tSec: 0, phase: 'early', fight: 0 }, { tSec: 1, phase: 'early', fight: 1 }],
    ambienceSegments: [{ startSec: 0, endSec: 1, asset: 'wind' }, { startSec: 1, endSec: 4, asset: 'fire' }],
    cues: [{ tSec: .25, layer: 'voice', asset: 'call', gain: 1, pan: -1 },
      { tSec: 2.9, layer: 'sfx', asset: 'hit', gain: 2, pan: 1 }] };
  const assets = new Map([['bgm/bgm_calm.mp3', .2], ['bgm/bgm_fight.mp3', .4], ['wind', .1], ['fire', .3],
    ['call', .1], ['hit', 1]].map(([name, level]) => [String(name), new Float32Array(48000).fill(Number(level))]));
  const samples = Float32Array.from(Array.from(mixAudioBlocks(plan, assets)).flatMap(block => Array.from(block)));
  const at = (sec: number, channel = 0) => samples[Math.round(sec * 48000) * 2 + channel]!;
  expect(samples.length).toBe(4 * 48000 * 2);
  expect(at(0)).toBeCloseTo(.2 * .30 + .1 * .24);
  expect(at(.5)).toBeCloseTo((.2 + .4) * Math.SQRT1_2 * .30 * .60 + .1 * .24 + .1 * .92, 4);
  expect(at(.5, 1)).toBe(at(.5));
  expect(at(1.75)).toBeCloseTo(.4 * .30 + (.1 + .3) * .24 * Math.SQRT1_2, 3);
  expect(at(2.95, 1)).toBeGreaterThan(.92);
  expect(at(2.95, 1)).toBeLessThanOrEqual(1);
  expect(at(3, 1)).toBe(0);
  expect(at(3.05, 1)).toBe(at(3.05));
  expect(samples.at(-1)).toBe(0);
});

const binary = process.env.FFMPEG_PATH || 'ffmpeg';
const hasFfmpeg = spawnSync(binary, ['-version']).status === 0;
it.skipIf(!hasFfmpeg || spawnSync('ffprobe', ['-version']).status !== 0)('joins supersampled JPEG chunks into a limited-range 1080p60 MP4', async () => {
  const jpeg = spawnSync(binary, ['-v', 'error', '-f', 'lavfi', '-i',
    'color=black:s=2560x1440,drawbox=x=iw/2:y=0:w=iw/2:h=ih:color=white:t=fill',
    '-frames:v', '1', '-threads', '1', '-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-f', 'image2pipe', 'pipe:1']);
  expect(jpeg.status, jpeg.stderr.toString()).toBe(0);
  const dir = await mkdtemp(join(tmpdir(), 'arena-master-'));
  const page = { meta: { ...header, matchId: 'demo', highlights: [], hitstopTicks: [] },
    evaluate: async <T>() => undefined as T, screenshot: async () => jpeg.stdout };
  const openWorker = vi.fn(async () => page);
  const chrome = vi.spyOn(cdp, 'chromeBinary').mockResolvedValue('chrome');
  const browser = vi.spyOn(cdp, 'openCaptureBrowser').mockResolvedValue({ first: page, openWorker, close: async () => {} });
  try {
    vi.stubEnv('ARENA_EXPORT_WORKERS', '2');
    vi.stubEnv('ARENA_EXPORT_BROWSERS', '1');
    const options = { id: 'test', outputDir: dir, apiUrl: 'http://localhost', signal: new AbortController().signal,
      onProgress: () => {}, outputFileName: 'R4-follow.mp4' };
    await expect(video.renderVideoExport(request, { ...options, outputFileName: '../master.mp4' })).rejects.toThrow(/filename/);
    const output = await video.renderVideoExport({ ...request, previewSeconds: .1, audio: false,
      camera: 'follow', seat: 'R4', zoom: .75 }, options);
    expect(output).toBe(join(dir, options.outputFileName));
    expect(Object.fromEntries(new URL(browser.mock.calls[0]![2]).searchParams)).toMatchObject({
      camera: 'follow', seat: 'R4', zoom: '0.75',
    });
    expect(openWorker).toHaveBeenCalledOnce();
    const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_streams', '-of', 'json', output], { encoding: 'utf8' });
    expect(probe.status, probe.stderr).toBe(0);
    expect(JSON.parse(probe.stdout).streams).toMatchObject([{ codec_name: 'h264', width: 1920, height: 1080,
      pix_fmt: 'yuv420p', color_range: 'tv', avg_frame_rate: '60/1', nb_frames: '6' }]);
    const frame = spawnSync(binary, ['-v', 'error', '-i', output, '-frames:v', '1', '-threads', '1', '-f', 'rawvideo', 'pipe:1'],
      { maxBuffer: 4 * 1024 * 1024 });
    expect(frame.status, frame.stderr.toString()).toBe(0);
    expect([frame.stdout[480], frame.stdout[1440]]).toEqual([16, 235]);
  } finally {
    vi.unstubAllEnvs();
    chrome.mockRestore(); browser.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

it.skipIf(!hasFfmpeg)('decodes referenced MP3s and encodes the stereo mix as AAC in audio.m4a', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-audio-'));
  try {
    await mkdir(join(dir, 'sfx'));
    expect(spawnSync(binary, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.18',
      join(dir, 'sfx/hit.mp3')]).status).toBe(0);
    const cue = { tSec: 0, layer: 'sfx' as const, asset: 'sfx/hit.mp3', gain: 32, pan: 1 };
    const output = await renderAudioTrack({ durationSec: .5, bgmSamples: [], ambienceSegments: [],
      cues: [cue, { ...cue, tSec: .2 }], segmentCutsSec: [] }, dir, new AbortController().signal, dir);
    const decoded = spawnSync(binary, ['-v', 'error', '-i', output, '-f', 'f32le', 'pipe:1']);
    expect(decoded.status).toBe(0);
    const pcm = new Float32Array(decoded.stdout.buffer, decoded.stdout.byteOffset, decoded.stdout.length / 4);
    let left = 0, right = 0, peak = 0;
    for (let i = 0; i < pcm.length; i += 2) {
      left += pcm[i]! ** 2; right += pcm[i + 1]! ** 2;
      peak = Math.max(peak, Math.abs(pcm[i]!), Math.abs(pcm[i + 1]!));
    }
    expect(right).toBeGreaterThan(1);
    expect(left).toBeLessThan(right * .01);
    expect(peak).toBeGreaterThan(.7);
    expect(peak).toBeLessThan(1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it.skipIf(!hasFfmpeg || spawnSync('ffprobe', ['-version']).status !== 0)('keeps every video frame with a short client audio plan', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-short-audio-'));
  const jpeg = spawnSync(binary, ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=64x64', '-frames:v', '1',
    '-threads', '1', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1']);
  const page = { meta: { ...header, matchId: 'demo', highlights: [], hitstopTicks: [] },
    evaluate: async <T>() => undefined as T, screenshot: async () => jpeg.stdout };
  const chrome = vi.spyOn(cdp, 'chromeBinary').mockResolvedValue('chrome');
  const browser = vi.spyOn(cdp, 'openCaptureBrowser').mockResolvedValue({ first: page, openWorker: async () => page, close: async () => {} });
  try {
    expect(jpeg.status, jpeg.stderr.toString()).toBe(0);
    const output = await video.renderVideoExport({ ...request, fps: 30, resolution: '720p', previewSeconds: 2.5,
      audioPlan: { durationSec: .25, bgmSamples: [], ambienceSegments: [], cues: [], segmentCutsSec: [] } }, {
      id: 'short', outputDir: dir, apiUrl: 'http://localhost', signal: new AbortController().signal, onProgress: () => {},
    });
    const probe = spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,duration,nb_read_frames',
      '-of', 'json', output], { encoding: 'utf8' });
    expect(probe.status, probe.stderr).toBe(0);
    const { streams } = JSON.parse(probe.stdout);
    expect(streams).toMatchObject([{ codec_type: 'video', nb_read_frames: '75' }, { codec_type: 'audio' }]);
    for (const stream of streams) expect(Math.abs(Number(stream.duration) - 2.5)).toBeLessThan(1 / 30);
  } finally { browser.mockRestore(); chrome.mockRestore(); await rm(dir, { recursive: true, force: true }); }
});

it.skipIf(!hasFfmpeg)('encodes all eight new shipped announcer recordings into an audible AAC track', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-announcer-'));
  const names = ['welcome', 'champion_slain', 'killing_spree', 'rampage', 'unstoppable', 'dominating', 'godlike', 'legendary'];
  try {
    const plan: ExportAudioPlan = { durationSec: names.length * 4, bgmSamples: [], ambienceSegments: [], segmentCutsSec: [],
      cues: names.map((name, i) => ({ tSec: i * 4, layer: 'voice', asset: 'voice/' + name + '.mp3', gain: 1, pan: 0 })) };
    const output = await renderAudioTrack(plan, dir, new AbortController().signal);
    const decoded = spawnSync(binary, ['-v', 'error', '-i', output, '-ac', '1', '-ar', '8000', '-f', 'f32le', 'pipe:1'],
      { maxBuffer: 2 * 1024 * 1024 });
    expect(decoded.status).toBe(0);
    const pcm = new Float32Array(decoded.stdout.buffer, decoded.stdout.byteOffset, decoded.stdout.length / 4);
    for (const [i, name] of names.entries()) {
      const voice = pcm.subarray(i * 32000, (i + 1) * 32000);
      expect(voice.some(sample => Math.abs(sample) > .1), name).toBe(true);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('validates export requests, serializes jobs, cancels, and serves completed byte ranges over HTTP', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-export-http-')), output = join(dir, 'test.mp4');
  const engine = vi.spyOn(video, 'renderVideoExport').mockImplementationOnce(async (_, { signal, onProgress }) => {
    onProgress({ stage: 'rendering', renderedFrames: 5, totalFrames: 120, percent: 4, effectiveFps: 20, etaSeconds: 5.75 });
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  }).mockImplementationOnce(async (_, { outputDir }) => {
    expect(outputDir).toBe(dir);
    await writeFile(output, '0123456789');
    return output;
  }).mockRejectedValueOnce(Error('encoder unavailable'));
  const server = await startArenaServer({ port: 0, dataDir: dir, exportOutputDir: dir });
  const base = server.url + '/api/exports';
  const post = (value: unknown, path = '') => fetch(base + path, { method: 'POST', body: JSON.stringify(value) });
  const status = async (id: string) => (await (await fetch(base + '/' + id)).json()) as VideoExportJob;
  const audioPlan: ExportAudioPlan = { durationSec: 2, bgmSamples: [], ambienceSegments: [], cues: [], segmentCutsSec: [] };
  try {
    for (const invalid of [{ fps: 25 }, { speed: 3 }, { resolution: '4k' }, { audio: 1 }, { previewSeconds: 0 },
      { hud: 'none' }, { mode: 'all' }, { board: 'none' }, { camera: 'free' }, { startTick: -1 },
      { replayId: '../x' }, { webUrl: 'https://example.org' }, { campaignId: '../x' }, { seriesId: [] }])
      expect((await post({ ...request, ...invalid })).status).toBe(400);
    const invalidPlan = await post({ ...request, audioPlan: { ...audioPlan,
      cues: [{ tSec: 0, layer: 'sfx', asset: 'sfx/skill_hit.mp3', gain: 1, pan: 2 }] } });
    expect(invalidPlan.status).toBe(400);
    expect(await invalidPlan.json()).toMatchObject({ error: expect.stringContaining('audioPlan.cues.0.pan') });
    expect(engine).not.toHaveBeenCalled();
    for (const path of ['/missing', '/missing/download']) expect((await fetch(base + path)).status).toBe(404);
    expect((await post({}, '/missing/cancel')).status).toBe(404);
    const accepted = await post(request);
    expect(accepted.status).toBe(202);
    const { id } = await accepted.json() as VideoExportJob;
    expect(await status(id)).toMatchObject({ status: 'running', renderedFrames: 5 });
    expect((await post(request)).status).toBe(409);
    expect((await fetch(base + '/' + id + '/download')).status).toBe(409);
    expect(await (await post({}, '/' + id + '/cancel')).json()).toMatchObject({ id, status: 'cancelled' });
    expect(await readdir(dir)).not.toContain('test.mp4');
    const complete = await (await post({ ...request, audioPlan, replayId: 's'.repeat(96) + '-game-1', webUrl: 'http://localhost:5174/' })).json() as VideoExportJob;
    await vi.waitFor(async () => expect(await status(complete.id)).toMatchObject({ status: 'completed', outputPath: output }));
    expect(engine.mock.calls[1]![0].audioPlan).toEqual(audioPlan);
    const url = base + '/' + complete.id + '/download';
    const range = await fetch(url, { headers: { Range: 'bytes=2-5' } });
    expect(range.status).toBe(206);
    expect(range.headers.get('content-type')).toBe('video/mp4');
    expect(range.headers.get('content-disposition')).toBe('attachment; filename="test.mp4"');
    expect(range.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(await range.text()).toBe('2345');
    expect(await (await fetch(url)).text()).toBe('0123456789');
    expect((await fetch(url, { headers: { Range: 'bytes=99-' } })).status).toBe(416);
    await writeFile(output, '');
    for (const headers of [undefined, { Range: 'bytes=0-' }]) {
      const empty = await fetch(url, { headers });
      expect(empty.status).toBe(200);
      expect(empty.headers.get('content-length')).toBe('0');
      expect(empty.headers.get('content-range')).toBeNull();
      expect((await empty.arrayBuffer()).byteLength).toBe(0);
    }
    const failed = await (await post(request)).json() as VideoExportJob;
    await vi.waitFor(async () => expect(await status(failed.id)).toMatchObject({ status: 'failed', error: 'encoder unavailable' }));
    expect((await (await fetch(base)).json() as VideoExportJob[]).map(j => j.id)).toEqual([failed.id, complete.id, id]);
  } finally { await server.close(); engine.mockRestore(); await rm(dir, { recursive: true, force: true }); }
});

it('removes the evicted MP4 while retaining the other 50 export jobs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-export-prune-'));
  const file = join(dir, 'first.mp4');
  await writeFile(file, 'first');
  const engine = vi.spyOn(video, 'renderVideoExport').mockResolvedValueOnce(file).mockRejectedValue(Error('failed'));
  const server = await startArenaServer({ port: 0, dataDir: dir, exportOutputDir: dir });
  try {
    const url = server.url + '/api/exports';
    const ids: string[] = [];
    for (let i = 0; i < 51; i++) {
      const res = await fetch(url, { method: 'POST', body: JSON.stringify(request) });
      expect(res.status).toBe(202);
      const { id } = await res.json() as VideoExportJob;
      ids.push(id);
      await vi.waitFor(async () => {
        const job = await (await fetch(url + '/' + id)).json() as VideoExportJob;
        expect(job.status).toBe(i === 0 ? 'completed' : 'failed');
      });
      if (i === 49) expect(await readdir(dir)).toContain('first.mp4');
    }
    expect((await (await fetch(url)).json() as VideoExportJob[]).map(j => j.id)).toEqual(ids.slice(1).reverse());
    expect(await readdir(dir)).not.toContain('first.mp4');
  } finally { await server.close(); engine.mockRestore(); await rm(dir, { recursive: true, force: true }); }
});

it('evicts prior-process MP4s by modification time at startup and on the next admission', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-export-restart-'));
  const names = Array.from({ length: 52 }, (_, i) => (51 - i) + '.mp4');
  const engine = vi.spyOn(video, 'renderVideoExport').mockRejectedValue(Error('fixture'));
  try {
    await Promise.all(names.map(async (name, i) => {
      const path = join(dir, name);
      await writeFile(path, 'old export');
      await utimes(path, 1000 + i, 1000 + i);
    }));
    await mkdir(join(dir, 'work.mp4'));
    await writeFile(join(dir, 'notes.txt'), 'keep');
    const server = await startArenaServer({ port: 0, dataDir: dir, exportOutputDir: dir });
    try {
      const listing = () => readdir(dir).then(files => files.sort());
      expect(await listing()).toEqual([...names.slice(2), 'work.mp4', 'notes.txt'].sort());
      const res = await fetch(server.url + '/api/exports', { method: 'POST', body: JSON.stringify(request) });
      expect(res.status).toBe(202);
      expect(await listing()).toEqual([...names.slice(3), 'work.mp4', 'notes.txt'].sort());
    } finally { await server.close(); }
  } finally { engine.mockRestore(); await rm(dir, { recursive: true, force: true }); }
});
