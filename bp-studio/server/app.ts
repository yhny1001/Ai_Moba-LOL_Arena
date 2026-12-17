import express from 'express';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import { StudioStore } from './store';
import { importRequest, listBuiltInSeries, loadSeries, resolveBuiltInSeries, root } from './import-series';
import { compileEdit } from './ai';
import { RenderJobs } from './render-jobs';

export function createApp(
  store = new StudioStore(),
  notify = () => {},
  aiFetch: typeof fetch = fetch,
  aiEnv: NodeJS.ProcessEnv = process.env,
) {
  const app = express(),
    jobs = new RenderJobs();
  let lastImport: { id: string; request: ReturnType<typeof importRequest.parse> } | undefined;
  let importNumber = 0;
  app.disable('x-powered-by');
  app.use(express.json({ limit: '24mb' }));
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'bp-studio' }));
  app.get('/api/series-list', async (_req, res) => res.json({ items: await listBuiltInSeries() }));
  app.get('/api/session', (_req, res) => res.json(store.get()));
  app.put('/api/session', (req, res) => {
    const result = store.set(req.body?.session ?? req.body);
    notify();
    res.json(result);
  });
  app.patch('/api/session', (req, res) => {
    const result = store.patch(req.body);
    notify();
    res.json(result);
  });
  app.post('/api/action', (req, res) => {
    const result = store.action(req.body);
    notify();
    res.json(result);
  });
  app.post('/api/import-series', async (req, res) => {
    let input = importRequest.parse(req.body);
    if (!input.series && !input.seriesPath && store.state.source) {
      if (lastImport?.id === store.state.source.id) input = { ...lastImport.request, ...input };
      else if (await resolveBuiltInSeries(store.state.source.id))
        input.seriesPath = store.state.source.id;
    }
    const number = ++importNumber;
    const s = await loadSeries(input, store.state);
    if (number !== importNumber) {
      res.status(409).json({ error: '已选择另一局' });
      return;
    }
    const result = store.set(s);
    lastImport = { id: s.source!.id, request: input };
    notify();
    res.json(result);
  });
  app.get('/api/presets/:preset/:game', async (req, res) => {
    const resolved = await resolveBuiltInSeries(req.params.preset);
    if (!resolved) throw Error('未知正赛编号');
    res.json(await loadSeries({ seriesPath: req.params.preset, gameNumber: Number(req.params.game) }));
  });
  app.post('/api/ai/edit', async (req, res) => {
    const revision = store.revision;
    const { patch, summary } = await compileEdit(req.body, store.state, aiFetch, aiEnv);
    if (revision !== store.revision) {
      res.status(409).json({ error: '处理指令期间导播状态已变化，请重新提交' });
      return;
    }
    const updated = store.patch(patch);
    notify();
    res.json({ ...updated, summary });
  });
  const mediaTypes: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
  };
  app.get('/api/local-media', async (req, res) => {
    const src = req.query.path;
    if (typeof src !== 'string') throw Error('缺少素材路径');
    const file = await realpath(src.startsWith('file://') ? fileURLToPath(src) : path.resolve(root, src));
    const session = store.state;
    const selected = [
      session.stageBackdrop.src,
      ...session.stageBackdrop.shots.map((v) => v.src),
      session.teams.blue.logo,
      session.teams.red.logo,
    ];
    if (!file.startsWith(root + path.sep) && !selected.includes(src))
      throw Error('该文件未被配置为当前播出素材');
    if (!Object.values(mediaTypes).includes(path.extname(file).slice(1).toLowerCase().replace('jpeg', 'jpg')))
      throw Error('不支持的媒体文件类型');
    res.sendFile(file, { dotfiles: 'allow' });
  });
  app.post('/api/media', express.raw({ type: Object.keys(mediaTypes), limit: '384mb' }), async (req, res) => {
    const ext = mediaTypes[req.get('content-type')?.split(';')[0] ?? ''];
    if (!ext || !Buffer.isBuffer(req.body) || !req.body.length)
      throw Error('请选择 PNG、JPEG、WebP、GIF、MP4、WebM 或 MOV 素材');
    const name = randomUUID() + '.' + ext,
      dir = path.join(root, 'public/media');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, name), req.body, { flag: 'wx' });
    res.json({ src: '/media/' + name });
  });
  app.post('/api/render', async (req, res) =>
    res.status(202).json(await jobs.start(req.body ?? {}, store.state)),
  );
  app.get('/api/render/:id', (req, res) => {
    const j = jobs.jobs.get(req.params.id);
    if (!j) {
      res.status(404).json({ error: '未找到导出任务' });
      return;
    }
    res.json(j);
  });
  app.get('/api/render/:id/file', (req, res) => {
    const j = jobs.jobs.get(req.params.id);
    if (j?.status !== 'done') {
      res.status(404).end();
      return;
    }
    res.download(path.join(root, j.file));
  });
  app.use('/api', (_req, res) => res.status(404).json({ error: '接口不存在' }));
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const error =
      err instanceof ZodError
        ? err.issues
            .slice(0, 4)
            .map((v) => String(v.path.join('.')) + ' ' + v.message)
            .join(' / ')
        : err instanceof Error
          ? err.message
          : '请求失败';
    res.status(400).json({ error });
  });
  app.use(express.static(path.join(root, 'public'), { index: false }));
  app.use(['/assets', '/cdragon', '/media'], (req, res, next) => {
    if (req.baseUrl === '/assets' && existsSync(path.join(root, 'dist/assets', req.path))) return next();
    res.sendStatus(404);
  });
  return app;
}
