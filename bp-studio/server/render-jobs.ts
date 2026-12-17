import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { root } from './import-series';
import { sessionSchema } from '../src/core/session';

const options = z.strictObject({
  format: z.enum(['prores4444', 'webm-alpha', 'mp4']).default('prores4444'),
  fps: z.number().int().min(1).max(120).default(60),
  from: z.number().nonnegative().optional(),
  to: z.number().positive().optional(),
  duration: z.number().positive().optional(),
  scene: z.enum(['bp', 'recap']).optional(),
  preset: z
    .string()
    .min(1)
    .max(120)
    .optional(),
  session: sessionSchema.optional(),
});
type Job = {
  id: string;
  status: 'rendering' | 'done' | 'failed';
  frames: number;
  totalFrames: number;
  file: string;
  error?: string;
};
export class RenderJobs {
  jobs = new Map<string, Job>();
  async start(raw: unknown, session: unknown) {
    const o = options.parse(raw);
    if (o.preset && o.session) throw Error('请选择预设或会话快照');
    if (o.to !== undefined && o.to <= (o.from ?? 0)) throw Error('结束时间必须大于起始时间');
    if (o.to !== undefined && o.duration !== undefined) throw Error('请选择结束时间或时长');
    if ([...this.jobs.values()].some((v) => v.status === 'rendering')) throw Error('已有视频正在导出');
    const id = randomUUID(),
      ext = { prores4444: 'mov', 'webm-alpha': 'webm', mp4: 'mp4' }[o.format];
    const file = 'out/bp-' + id + '.' + ext;
    const job: Job = { id, status: 'rendering', frames: 0, totalFrames: 0, file };
    this.jobs.set(id, job);
    const dir = path.join(root, '.cache/jobs', id);
    try {
      await mkdir(dir, { recursive: true });
      const args = ['scripts/render-video.mjs', '--out', file, '--format', o.format, '--fps', String(o.fps)];
      if (o.preset) args.push('--preset', o.preset);
      else {
        const f = path.join(dir, 'session.json');
        await writeFile(f, JSON.stringify(o.session ?? session), { mode: 0o600 });
        args.push('--session-file', f);
      }
      for (const k of ['from', 'to', 'duration', 'scene'] as const)
        if (o[k] !== undefined) args.push('--' + k, String(o[k]));
      const child = spawn(process.execPath, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
      child.stdout?.resume();
      child.stderr?.resume();
      child.on('message', (m: unknown) => {
        if (typeof m === 'object' && m && 'frames' in m && 'total' in m) {
          job.frames = Number(m.frames);
          job.totalFrames = Number(m.total);
        }
      });
      child.on('error', () => {
        job.status = 'failed';
        job.error = '无法启动渲染进程';
      });
      child.on('message', (m: unknown) => {
        if (typeof m === 'object' && m && 'error' in m) job.error = String(m.error);
      });
      child.on('close', (code) => {
        job.status = code === 0 ? 'done' : 'failed';
        if (code !== 0) job.error ??= '视频渲染失败';
        void rm(dir, { recursive: true, force: true });
      });
    } catch (e) {
      this.jobs.delete(id);
      await rm(dir, { recursive: true, force: true });
      throw e;
    }
    return job;
  }
}
