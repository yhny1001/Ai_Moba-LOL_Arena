import { modelOptionsFromEnv } from './model-config.js';
import { startArenaServer } from './index.js';

const server = await startArenaServer({
  ...await modelOptionsFromEnv(process.env),
  port: Number(process.env.PORT ?? 3001),
});
console.log('Arena listening on ' + server.url);
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    void server.close();
  });
