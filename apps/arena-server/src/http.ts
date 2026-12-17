import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export function localOrigin(origin: string | undefined) {
  if (!origin) return true;
  try {
    const url = new URL(origin);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      url.origin === origin
    );
  } catch {
    return false;
  }
}
export function json(res: ServerResponse, status: number, value: unknown) {
  const bytes = Buffer.from(JSON.stringify(value));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': bytes.length,
    'Cache-Control': 'no-store',
  });
  res.end(bytes);
}
export async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    const bytes = Buffer.from(part);
    size += bytes.length;
    if (size > 65536) throw new HttpError(413, 'Request body exceeds 64 KiB');
    parts.push(bytes);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}');
  } catch {
    throw new HttpError(400, 'Invalid JSON body');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Expected a JSON object');
  return body as Record<string, unknown>;
}
export async function sendFile(path: string, req: IncomingMessage, res: ServerResponse, contentType = 'application/octet-stream') {
  const { size } = await stat(path),
    range = req.headers.range;
  let start = 0,
    end = size - 1;
  res.setHeader('Accept-Ranges', 'bytes');
  if (size === 0) {
    res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': 0 });
    res.end();
    return;
  }
  if (range !== undefined) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const first = match?.[1],
      last = match?.[2];
    if (first) {
      start = Number(first);
      end = last ? Math.min(Number(last), size - 1) : size - 1;
    } else if (last) {
      start = Math.max(0, size - Number(last));
    }
    if ((!first && !last) || !Number.isSafeInteger(start) || start > end || start >= size) {
      res.setHeader('Content-Range', 'bytes */' + size);
      throw new HttpError(416, 'Unsatisfiable byte range');
    }
    res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  }
  res.writeHead(range ? 206 : 200, { 'Content-Type': contentType, 'Content-Length': end - start + 1 });
  await pipeline(createReadStream(path, { start, end }), res);
}
