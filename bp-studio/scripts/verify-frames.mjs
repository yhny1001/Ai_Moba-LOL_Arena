import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { openOverlay, privateServer, root, runtime } from './runtime.mjs';

const dir = path.join(root, 'out/verify');
await mkdir(dir, { recursive: true });
const server = await privateServer(),
  driver = await runtime();
const errors = [];
function watch(p) {
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (e) => {
    if (e.type() === 'error') errors.push(e.text());
  });
}
const address = server.address;
async function request(route, body, method = 'POST') {
  const res = await fetch(address + route, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const v = await res.json();
  assert.ok(res.ok, v.error);
  return v;
}
async function capture(p, name) {
  await p.screenshot({ path: path.join(dir, name + '.png'), omitBackground: true });
  console.log(name);
}
try {
  const p = await openOverlay(driver.browser, address);
  watch(p);
  const imported = await request('/api/import-series', { seriesPath: 'bo5-01', gameNumber: 4 });
  const s = imported.session;
  const seek = (t) => p.evaluate((t) => window.__BP_RENDER_DRIVER__.seek(t), t);
  const load = () => p.evaluate((s) => window.__BP_RENDER_DRIVER__.setSession(s), s);
  await load();
  await seek(32000);
  const alpha = await sharp(await p.screenshot({ omitBackground: true }))
    .extract({ left: 0, top: 0, width: 1920, height: 660 })
    .ensureAlpha()
    .extractChannel(3)
    .raw()
    .toBuffer();
  assert.equal(
    alpha.some((a) => a !== 0),
    false,
  );
  s.stageBackdrop = {
    ...s.stageBackdrop,
    mode: 'image',
    src: '/assets/shot_01_arena.webp',
    blurPx: 18,
    dimOpacity: 0.39,
    showTopHeader: true,
  };
  const exampleTeams = {
    blue: { ...s.teams.blue, coach: 'AABB' },
    red: { ...s.teams.red, coach: '周屿' },
  };
  await p.evaluate((s) => window.__BP_RENDER_DRIVER__.setSession(s), { ...s, teams: exampleTeams });
  await seek(20700);
  assert.equal(await p.locator('.series-group').count(), 5);
  assert.equal(await p.locator('.series-faces img').count(), 30);
  assert.equal(await p.locator('.ban-wing.red .ban-cell').last().getAttribute('data-ban'), 'red-0');
  await capture(p, 'verify_01_ban_and_series_ban');
  await load();
  await seek(76700);
  assert.ok(await p.locator('[data-slot="blue-4"]').evaluate((el) => el.getBoundingClientRect().width > 320));
  assert.match(await p.locator('.lock-caption').innerText(), /WIN .*PICK .*BAN/);
  await capture(p, 'verify_02_accordion_lock_expand');
  const firstPass = await p.screenshot({ omitBackground: true });
  await seek(3800);
  await seek(76700);
  assert.ok(
    firstPass.equals(await p.screenshot({ omitBackground: true })),
    'Seeking back must reproduce the same pixels',
  );
  s.showSummonerSpells = true;
  await load();
  await seek(imported.timeline.final + 1200);
  const widths = await p
    .locator('.pick-slot')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
  assert.ok(widths.every((n) => Math.abs(n - 160) < 0.05));
  assert.equal(
    await p.locator('.track>div').evaluate((el) => getComputedStyle(el).backgroundColor),
    'rgb(226, 193, 142)',
  );
  assert.equal(await p.locator('[data-slot="blue-2"]').getAttribute('data-champion'), 'vel_koz');
  await capture(p, 'verify_03_final_swap_gold_reveal');
  s.scene = 'recap';
  s.stageBackdrop.blurPx = 5;
  s.stageBackdrop.showTopHeader = false;
  await load();
  await seek(imported.timeline.final + 1200);
  assert.equal(await p.locator('.recap-team img').count(), 10);
  assert.equal(await p.locator('.recap-bans img').count(), 10);
  await capture(p, 'verify_04_bp_recap_bar');
  const desk = await driver.browser.newPage();
  watch(desk);
  await request(
    '/api/session',
    { stageBackdrop: { mode: 'transparent', blurPx: 0, dimOpacity: 0, showTopHeader: false } },
    'PATCH',
  );
  await request('/api/action', { type: 'seek-step', step: 12 });
  await desk.goto(address + '/director');
  await desk.getByRole('textbox', { name: '搜索英雄' }).waitFor();
  const live = desk.frameLocator('iframe');
  await live.locator('.series-faces img').first().waitFor();
  const blueCoach = desk.getByRole('textbox', { name: '蓝方主教练' });
  const redCoach = desk.getByRole('textbox', { name: '红方主教练' });
  await blueCoach.fill('Coach： COACH: ' + exampleTeams.blue.coach);
  await blueCoach.press('Enter');
  await live.locator('.ban-wing.blue').getByText('COACH: AABB', { exact: true }).waitFor();
  await redCoach.fill(exampleTeams.red.coach);
  await redCoach.press('Tab');
  await live.locator('.ban-wing.red').getByText('COACH: 周屿', { exact: true }).waitFor();
  await desk.evaluate(() => document.fonts.ready);
  await live.locator('.stage').evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((img) => img.decode()));
  });
  assert.ok(await desk.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.ok(
    await desk
      .locator('.hero-grid button')
      .first()
      .evaluate((el) => el.clientHeight >= 60),
  );
  await capture(desk, 'verify_05_director_desk');
  // Drive the normal keyboard and swap paths with the same WebSocket and HTTP services as OBS.
  await request('/api/action', { type: 'seek-step', step: 21 });
  await desk.getByRole('button', { name: '自动归位' }).click();
  await desk.locator('.seat.blue').nth(0).click();
  await redCoach.fill('');
  await redCoach.press('Enter');
  await live.locator('.ban-wing.red .coach').waitFor({ state: 'detached' });
  assert.equal(await desk.locator('.seat.blue.chosen').count(), 1);
  await desk.locator('.seat.blue').nth(1).click();
  await desk.getByRole('button', { name: '完成交换' }).click();
  await live.locator('.pick-slot.revealed').first().waitFor();
  const state = (await (await fetch(address + '/api/session')).json()).session;
  assert.equal(state.order.blue[0], 1);
  await request('/api/action', { type: 'reset' });
  await desk.getByRole('button', { name: '开始 BP' }).click();
  const input = desk.getByRole('textbox', { name: '搜索英雄' });
  await desk.getByText('第 01 / 20 步').waitFor();
  await input.fill('jiuwei');
  await input.press('Enter');
  await desk.getByText('已预选 阿狸').waitFor();
  await input.press('Enter');
  await live.locator('[data-ban="blue-0"] img').waitFor();
  assert.equal((await (await fetch(address + '/api/session')).json()).session.steps[0].champion, 'ahri');
  await desk.getByText('第 02 / 20 步').waitFor();
  await input.fill('nami');
  await input.press('Enter');
  await input.press('Enter');
  await live.locator('[data-ban="red-0"] img').waitFor();
  assert.equal((await (await fetch(address + '/api/session')).json()).session.steps[1].champion, 'nami');
  await desk.getByRole('button', { name: '撤回', exact: true }).click();
  await desk.getByRole('button', { name: '重做', exact: true }).click();
  await desk.getByRole('button', { name: '正赛剧本', exact: true }).click();
  await desk.getByRole('button', { name: 'GAME 2', exact: true }).click();
  await live.getByText('GAME 2', { exact: true }).waitFor();

  // Verify BO1 import + hidden GAME 1 label + Style B blue silk stage backdrop
  const bo1Imported = await request('/api/import-series', { seriesPath: 'bo1-r1', gameNumber: 1 });
  const bo1Session = {
    ...bo1Imported.session,
    stageBackdrop: {
      ...bo1Imported.session.stageBackdrop,
      mode: 'image',
      src: '/assets/s16_blue_silk_roster_stage.png',
      blurPx: 0,
      dimOpacity: 0,
      showTopHeader: false,
    },
  };
  await p.evaluate((sess) => window.__BP_RENDER_DRIVER__.setSession(sess), bo1Session);
  await p.evaluate((t) => window.__BP_RENDER_DRIVER__.seek(t), 48500);
  assert.equal(await p.locator('.game-label').count(), 0);
  assert.equal(await p.locator('.win-boxes i').count(), 0);
  assert.equal(await p.locator('.series-ban').count(), 0);
  await capture(p, 'verify_06_bo1_blue_silk_stage');

  // Verify manual BO1 button on Director hides GAME label & score steppers
  await desk.getByRole('button', { name: 'BO1', exact: true }).click();
  await desk.getByText('BO1 · 单场决胜').waitFor();
  await live.locator('.game-label').waitFor({ state: 'detached' });

  assert.deepEqual(errors, []);
  console.log('1920×1080 · alpha, geometry, keyboard, swap, WebSocket and browser console verified');
} finally {
  await driver.close();
  await server.close();
}
