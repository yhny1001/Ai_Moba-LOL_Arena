import { createServer } from 'node:http';
import path from 'node:path';
import express from 'express';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { WebSocketServer, WebSocket } from 'ws';
import { createApp } from './app';
import { historyFile, populateStats, root } from './import-series';
import { StudioStore } from './store';

const store = new StudioStore();
if (existsSync(historyFile))
  populateStats(store.state, JSON.parse(await readFile(historyFile, 'utf8')), { blue: 'red', red: 'blue' });
const wss = new WebSocketServer({ noServer: true });
function broadcast() {
  const message = JSON.stringify(store.get());
  for (const client of wss.clients) if (client.readyState === WebSocket.OPEN) client.send(message);
}
const app = createApp(store, broadcast);
const server = createServer(app);
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/ws') return;
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.on('error', () => ws.terminate());
    ws.send(JSON.stringify(store.get()));
  });
});
if (process.argv.includes('--dev') || !existsSync(path.join(root, 'dist/index.html'))) {
  const { createServer: createVite } = await import('vite');
  const vite = await createVite({
    server: { middlewareMode: true, hmr: { server, path: '/vite-hmr' } },
    appType: 'spa',
  });
  app.use(vite.middlewares);
} else {
  app.use(express.static(path.join(root, 'dist')));
  app.get(['/', '/director', '/overlay'], (_req, res) => res.sendFile(path.join(root, 'dist/index.html')));
}
server.listen(Number(process.env.PORT ?? 4399), '127.0.0.1', () => {
  const address = server.address();
  if (!address || typeof address === 'string') return;
  console.log('BP Studio  http://127.0.0.1:' + address.port + '/director');
  process.send?.({ port: address.port });
});
if (process.send) process.on('disconnect', () => process.exit(0));
