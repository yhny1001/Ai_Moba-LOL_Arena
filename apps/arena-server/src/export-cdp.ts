import { access, constants } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import type { HighlightMarker, ReplayHeader, VideoExportRequest } from '@arena/protocol';
import { startTool } from './export-process.js';

type CaptureMeta = Pick<ReplayHeader, 'matchId' | 'durationTicks' | 'tickRateHz'> & { highlights: HighlightMarker[]; hitstopTicks: number[] };
interface CaptureViewport { width: number; height: number; deviceScaleFactor?: number }
const cssViewports = {
  compact: { width: 1280, height: 720 },
  balanced: { width: 1440, height: 810 },
  native: { width: 1920, height: 1080 },
};

export function captureViewport({ resolution, uiScale = 'compact' }: Pick<VideoExportRequest, 'resolution' | 'uiScale'>) {
  return resolution === '1080p'
    ? { ...cssViewports[uiScale], deviceScaleFactor: 2 }
    : { ...cssViewports.compact, deviceScaleFactor: 1 };
}

export async function chromeBinary() {
  const winCandidates = process.platform === 'win32'
    ? [
        process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
        process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ]
    : [];
  const candidates = [process.env.CHROME_PATH, ...winCandidates, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium', ...(process.env.PATH ?? '').split(delimiter)
      .flatMap(dir => ['google-chrome', 'chromium', 'chromium-browser', 'chrome.exe'].map(name => join(dir, name)))];
  for (const file of candidates) {
    if (!file) continue;
    try { await access(file, constants.X_OK); return file; } catch { /* Try the next installed binary. */ }
  }
  throw Error('找不到 Chrome 或 Chromium，请设置 CHROME_PATH');
}

function connect(endpoint: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const socket = new WebSocket(endpoint, { perMessageDeflate: false, handshakeTimeout: 15000 });
  let next = 0;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (e: Error) => void }>();
  const close = () => socket.terminate();
  signal.addEventListener('abort', close, { once: true });
  const closed = () => Error('Chrome 调试连接已关闭');
  function fail(error: Error) {
    for (const p of pending.values()) p.reject(error);
    pending.clear();
  }
  const opened = new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.on('error', error => { reject(error); fail(error); });
    socket.once('close', () => {
      signal.removeEventListener('abort', close);
      const error = signal.aborted ? signal.reason : closed();
      reject(error);
      fail(error);
    });
  });
  socket.on('message', bytes => {
    const message = JSON.parse(bytes.toString());
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(Error(message.error.message));
    else request.resolve(message.result);
  });
  async function call<T>(method: string, params: object = {}, sessionId?: string, timeout = 60000): Promise<T> {
    await opened;
    signal.throwIfAborted();
    if (socket.readyState !== WebSocket.OPEN) throw Error('Chrome 调试连接已关闭');
    const id = ++next;
    return new Promise<T>((resolve, reject) => {
      const timer = timeout ? setTimeout(() => { pending.delete(id); reject(Error(method + ' 超时')); }, timeout) : undefined;
      pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value as T); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  return { call, close };
}

export async function captureTarget({ call }: Pick<ReturnType<typeof connect>, 'call'>, targetId: string, url: string,
  { width, height, deviceScaleFactor = 1 }: CaptureViewport, signal: AbortSignal) {
  const { sessionId } = await call<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
  const page = <T>(method: string, params?: object, timeout?: number) => call<T>(method, params, sessionId, timeout);
  async function evaluate<T>(expression: string, timeout?: number): Promise<T> {
    const response = await page<{ result: { value: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>(
      'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeout);
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result.value;
  }
  await Promise.all([page('Page.enable'), page('Runtime.enable'),
    page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false })]);
  const navigation = await page<{ errorText?: string }>('Page.navigate', { url });
  if (navigation.errorText) throw Error('导出页面载入失败 · ' + navigation.errorText);
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    const state = await evaluate<{ meta?: CaptureMeta; error?: string }>(
      '({meta: window.__ARENA_EXPORT__?.meta, error: document.querySelector(".stage-loading[role=alert]")?.textContent || ' +
      '(document.querySelector(".stage-loading")?.textContent.match(/^战场渲染未就绪.*/)||[])[0]})');
    if (state?.error) throw Error(state.error);
    if (state?.meta) return { meta: state.meta, evaluate, screenshot: async () => {
      const { data } = await page<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: 98 });
      return Buffer.from(data, 'base64');
    } };
    await delay(100, undefined, { signal });
  }
  throw Error('等待导出桥就绪超时');
}

async function openBrowser(binary: string, profile: string, url: string, viewport: CaptureViewport,
  signal: AbortSignal, software: boolean) {
  const gpu = software ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    : process.platform === 'darwin' ? ['--use-gl=angle', '--use-angle=metal'] : [];
  // Incremental HUD rasterization can retain different edge pixels on workers joining a shot.
  const chrome = startTool(binary, ['--headless=new', '--enable-gpu', ...gpu, '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-updater-scheduler', '--disable-crashpad-for-testing',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows', '--disable-partial-raster', '--disable-gpu-vsync', '--disable-frame-rate-limit',
    '--mute-audio', '--hide-scrollbars', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank'], signal, true);
  let connection: ReturnType<typeof connect> | undefined;
  const close = async () => { connection?.close(); await chrome.stop(); };
  try {
    const endpoint = await new Promise<string>((yes, no) => {
      let buffer = '';
      const timer = setTimeout(() => finish(Error('Chrome 调试端口启动超时')), 30000);
      function finish(error?: Error, value?: string) {
        clearTimeout(timer);
        chrome.child.stderr.off('data', read);
        if (error) no(error); else yes(value!);
      }
      function read(part: string) {
        buffer = (buffer + part).slice(-8192);
        const match = /DevTools listening on (ws:\/\/[^\s]+)\s/.exec(buffer);
        if (match) finish(undefined, match[1]);
      }
      chrome.child.stderr.on('data', read);
      void chrome.done.then(() => finish(Error('Chrome 已退出')), error => finish(error));
    });
    connection = connect(endpoint, signal);
    const browser = connection;
    const { targetInfos } = await browser.call<{ targetInfos: { type: string; targetId: string }[] }>('Target.getTargets');
    const targetId = targetInfos.find(t => t.type === 'page')?.targetId;
    if (!targetId) throw Error('Chrome 无可用页面');
    const first = await captureTarget(browser, targetId, url, viewport, signal);
    return { first, close, async openWorker() {
      const { targetId } = await browser.call<{ targetId: string }>('Target.createTarget', { url: 'about:blank', newWindow: true });
      return captureTarget(browser, targetId, url, viewport, signal);
    } };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function openCaptureBrowser(binary: string, profile: string, url: string, width: number, height: number,
  signal: AbortSignal, deviceScaleFactor?: number) {
  const viewport = { width, height, deviceScaleFactor };
  try { return await openBrowser(binary, profile, url, viewport, signal, false); }
  catch (error) {
    signal.throwIfAborted();
    if (!/WebGL|GPU|GL context|context lost/i.test(String(error))) throw error;
    return openBrowser(binary, profile + '-software', url, viewport, signal, true);
  }
}
