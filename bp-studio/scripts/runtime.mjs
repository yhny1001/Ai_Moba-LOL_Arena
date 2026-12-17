import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

export const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '');
export const tmp = path.join(root, '.cache/tmp');
export async function runtime({ softwareRaster = false } = {}) {
  await mkdir(tmp, { recursive: true });
  process.env.TMPDIR = tmp;
  process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.cache/browsers');
  // Playwright resolves its driver and temp directories during module initialization.
  const { chromium } = await import('playwright');
  const profile = await mkdtemp(path.join(tmp, 'chromium-'));
  const executable = process.env.BP_CHROMIUM ?? process.env.CHROME_PATH;
  let local;
  if (!executable && !existsSync(process.env.PLAYWRIGHT_BROWSERS_PATH)) {
    const chrome = {
      darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      win32: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    }[process.platform];
    if (chrome && existsSync(chrome)) local = chrome;
  }
  let browser;
  try {
    browser = await chromium.launchPersistentContext(profile, {
      headless: true,
      executablePath: executable ?? local,
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
      acceptDownloads: false,
      locale: 'zh-CN',
      args: [
        ...(softwareRaster ? ['--disable-gpu', '--disable-gpu-compositing'] : []),
        '--disable-breakpad',
        '--disable-crash-reporter',
        '--disable-background-networking',
        '--autoplay-policy=no-user-gesture-required',
      ],
    });
  } catch (e) {
    await rm(profile, { recursive: true, force: true });
    throw e;
  }
  return {
    browser,
    close: async () => {
      try {
        await browser.close();
      } finally {
        await rm(profile, { recursive: true, force: true });
      }
    },
  };
}
export async function privateServer(dev = false) {
  await mkdir(tmp, { recursive: true });
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts', ...(dev ? ['--dev'] : [])], {
    cwd: root,
    env: { ...process.env, PORT: '0', TMPDIR: tmp },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let errors = '';
  child.stderr?.on('data', (b) => {
    errors = (errors + b).slice(-1600);
  });
  const address = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(Error('本地导播服务启动超时'));
    }, 35000);
    child.once('message', (v) => {
      clearTimeout(timer);
      resolve('http://127.0.0.1:' + v.port);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(Error('本地服务退出 ' + code + ' ' + errors));
    });
    child.once('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
  return {
    address,
    close: async () => {
      if (child.exitCode === null && child.signalCode === null) {
        const closed = once(child, 'exit');
        child.kill();
        await closed;
      }
    },
  };
}
export async function openOverlay(browser, address) {
  const page = await browser.newPage();
  await page.goto(address + '/overlay?render=1');
  await page.waitForFunction(() => Boolean(window.__BP_RENDER_DRIVER__));
  return page;
}
