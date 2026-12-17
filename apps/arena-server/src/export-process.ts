import { spawn } from 'node:child_process';
import { basename } from 'node:path';
import type { Writable } from 'node:stream';

/** Every capture process belongs to a job signal, including Chrome's GPU and renderer children. */
export function startTool(binary: string, args: string[], signal: AbortSignal, processGroup = false) {
  signal.throwIfAborted();
  const grouped = processGroup && process.platform !== 'win32';
  const child = spawn(binary, args, { stdio: 'pipe', detached: grouped });
  let stderr = '', closed = false, stopping = false, spawnError: Error | undefined;
  child.stderr.setEncoding('utf8').on('data', (part: string) => { stderr = (stderr + part).slice(-4096); });
  // An early encoder exit is reported by done (including its diagnostic) and by pending write callbacks.
  child.stdin.on('error', () => {});
  const kill = () => {
    if (closed || stopping) return;
    stopping = true;
    // Chrome helpers can inherit a pipe even after the process group exits.
    child.stdin.destroy();
    child.stdout.destroy();
    child.stderr.destroy();
    if (!child.pid) return;
    try {
      if (grouped) process.kill(-child.pid, 'SIGKILL');
      else child.kill('SIGKILL');
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
  };
  signal.addEventListener('abort', kill, { once: true });
  const done = new Promise<void>((resolve, reject) => {
    child.once('error', error => { spawnError = error; });
    child.once('close', (code, reason) => {
      closed = true;
      signal.removeEventListener('abort', kill);
      if (signal.aborted) reject(signal.reason);
      else if (spawnError) reject(spawnError);
      else if (code !== 0) reject(Error(basename(binary) + ' (' + (code ?? reason) + ') ' + stderr.trim()));
      else resolve();
    });
  });
  // A browser/encoder can exit while its owner is awaiting an independent CDP command.
  void done.catch(() => {});
  return { child, done, stop: async () => { kill(); await done.catch(() => {}); } };
}

export function ffmpeg(args: string[], signal: AbortSignal) {
  return startTool(process.env.FFMPEG_PATH || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], signal, true);
}

export function writePipe(stream: Writable, data: Uint8Array, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const closed = () => finish(Error('Encoder input closed during write'));
    const abort = () => { cleanup(); reject(signal!.reason); };
    function cleanup() {
      signal?.removeEventListener('abort', abort);
      stream.off('error', finish);
      stream.off('close', closed);
    }
    function finish(error?: unknown) {
      cleanup();
      if (error != null) reject(error);
      else resolve();
    }
    if (stream.destroyed || stream.writableEnded) return closed();
    signal?.addEventListener('abort', abort, { once: true });
    stream.once('error', finish);
    stream.once('close', closed);
    // Node also emits 'error' after a failed write callback. Keep its listener
    // installed through that emission, including on a standalone Writable.
    try { stream.write(data, error => error ? queueMicrotask(() => finish(error)) : finish()); }
    catch (error) { finish(error); }
  });
}
