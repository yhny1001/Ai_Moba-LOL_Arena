import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const vite = join(dirname(createRequire(import.meta.url).resolve('vite/package.json')), 'bin/vite.js');
const children = new Set();
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
}

function start(directory, args) {
  const child = spawn(process.execPath, args, {
    cwd: join(root, directory), stdio: 'inherit', detached: process.platform !== 'win32',
  });
  children.add(child);
  child.once('error', error => {
    console.error(error.message);
    stop(1);
  });
  child.once('close', (code, signal) => {
    children.delete(child);
    stop(code ?? (signal ? 1 : 0));
  });
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
start('apps/arena-server', ['--conditions=development', '--import', 'tsx', 'src/main.ts']);
start('apps/arena-web', [vite]);
