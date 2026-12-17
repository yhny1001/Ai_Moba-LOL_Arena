import { describe, expect, it } from 'vitest';
import { champions, catalog, searchHeroes, sides } from '../src/core/catalog';
import { applyPatch, freshSession, standardSteps, type Session } from '../src/core/session';
import { change } from '../src/core/actions';
import {
  cueTimes,
  easeMs,
  frameAt,
  isUnavailable,
  pulseWave,
  settleOrder,
  swapDelay,
  SWAP_HIGHLIGHT_MS,
  SWAP_TOTAL_MS,
  visualBanIndex,
} from '../src/core/timeline';
import { sampleParticleAt, STAGE_PARTICLES } from '../src/core/stage-fx';
import { StudioStore } from '../server/store';

function program(first: 'blue' | 'red' = 'blue'): Session {
  const s = freshSession();
  s.firstPick = first;
  s.steps = standardSteps(first).map((v, i) => ({ ...v, champion: champions[i]!.slug }));
  s.transport.mode = 'script';
  return s;
}
describe('2026 20-step draft', () => {
  it.each(sides)('runs both rounds relative to first picker %s', (first) => {
    const other = first === 'blue' ? 'red' : 'blue',
      v = standardSteps(first);
    expect(v).toHaveLength(20);
    expect(v.slice(0, 6).map((k) => k.side)).toEqual([first, other, first, other, first, other]);
    expect(v.slice(6, 12).map((k) => k.side)).toEqual([first, other, other, first, first, other]);
    expect(v.slice(12, 16).map((k) => k.side)).toEqual([other, first, other, first]);
    expect(v.slice(16).map((k) => k.side)).toEqual([other, first, first, other]);
    expect(v.map((k) => k.action)).toEqual([
      ...Array(6).fill('ban'),
      ...Array(6).fill('pick'),
      ...Array(4).fill('ban'),
      ...Array(4).fill('pick'),
    ]);
    expect(applyPatch(freshSession(), { firstPick: first }).steps).toEqual(v);
  });
  it('anchors red bans on the right and lights paired picks', () => {
    expect([0, 1, 2, 3, 4].map((i) => visualBanIndex('red', i))).toEqual([4, 3, 2, 1, 0]);
    expect(visualBanIndex('blue', 0)).toBe(0);
    const s = program(),
      f = frameAt(s, 28000);
    expect(f.picks.red.map((v) => v.active)).toEqual([true, true, false, false, false]);
    expect(frameAt(s, 36000).picks.blue.map((v) => v.active)).toEqual([false, true, true, false, false]);
  });
  it('rejects global bans in hover, manual lock and newly authored timelines', () => {
    const s = freshSession();
    s.seriesBans.MID = ['ahri'];
    const started = change(s, { type: 'start' }, 1000);
    expect(isUnavailable(started, 'ahri', 0)).toBe(true);
    for (const type of ['hover', 'lock'] as const)
      expect(() => change(started, { type, champion: 'ahri' }, 1500)).toThrow('SERIES BAN');
    const attempted = structuredClone(s.steps);
    attempted[0]!.champion = 'ahri';
    expect(() => applyPatch(s, { steps: attempted })).toThrow();
    const skipped = change(started, { type: 'empty-ban' }, 2000);
    expect(frameAt(skipped, 1000).bans.blue[0]).toMatchObject({ done: true, champion: null });
    expect(() => change(started, { type: 'skip-pick' }, 2000)).toThrow();
  });
  it('retains the lock through the hold, closes smoothly, then allows the swap', () => {
    const s = program(),
      tm = cueTimes(s),
      last = tm.locks[19]!;
    expect(frameAt(s, last).picks.red[4]!.grow).toBe(1);
    expect(frameAt(s, last + easeMs).picks.red[4]!.grow).toBe(3);
    expect(frameAt(s, last + easeMs + 500).picks.red[4]!.grow).toBe(3);
    expect(frameAt(s, tm.swap - 1).phase).toBe('showcase');
    expect(frameAt(s, tm.swap).phase).toBe('swap');
    const f = frameAt(s, tm.final);
    expect(f.phase).toBe('final');
    expect(f.picks.red.every((v) => v.grow === 1)).toBe(true);
    expect(frameAt(s, last + 160)).toEqual(frameAt(s, last + 160));
  });
  it('interpolates interrupted showcases independently per team', () => {
    const s = program();
    s.stepSeconds = 0.3;
    const t = cueTimes(s).locks[8]!;
    const prev = frameAt(s, t - 0.001).picks.red[0]!.grow;
    expect(frameAt(s, t).picks.red[0]!.grow).toBeCloseTo(prev, 3);
    expect(frameAt(s, t + 180).picks.red[0]!.grow).toBeLessThan(prev);
    expect(frameAt(s, t + 180).picks.red[1]!.grow).toBeGreaterThan(1);
    expect(frameAt(s, t + 180).picks.blue[0]!.grow).toBeGreaterThan(1);
  });
  it('matches all five lanes globally and preserves manual swaps on reveal', () => {
    let s = program();
    const blue = ['leona', 'ashe', 'ahri', 'lee_sin', 'gwen'];
    s.steps
      .filter((v) => v.side === 'blue' && v.action === 'pick')
      .forEach((v, i) => (v.champion = blue[i]!));
    expect(settleOrder(s, 'blue')).toEqual([4, 3, 2, 1, 0]);
    s = change(s, { type: 'seek-step', step: 21 }, 1000);
    s = change(s, { type: 'auto-settle' }, 1000);
    s = change(s, { type: 'swap', side: 'blue', from: 0, to: 4 }, 1050);
    s = change(s, { type: 'complete-swap' }, 1100);
    expect(s.order?.blue).toEqual([0, 3, 2, 1, 4]);
    expect(frameAt(s, s.desk.revealAt!).picks.blue[0]!.champion).toBe('leona');
  });
  it('waits for the last live accordion and restores undo / redo snapshots', () => {
    let now = 1000;
    const store = new StudioStore(() => now);
    store.action({ type: 'start' });
    for (let i = 0; i < 20; i++) {
      now += 1000;
      store.action({ type: 'lock', champion: champions[i]!.slug });
    }
    expect(store.get().frame.phase).toBe('showcase');
    expect(() => store.action({ type: 'complete-swap' })).toThrow();
    now += swapDelay(store.state);
    expect(store.get().frame.phase).toBe('swap');
    store.action({ type: 'complete-swap' });
    expect(store.get().frame.phase).toBe('final');
    store.action({ type: 'undo' });
    expect(store.get().frame.phase).toBe('swap');
    store.action({ type: 'redo' });
    expect(store.get().frame.phase).toBe('final');
  });
  it('pauses the script clock and preserves time when the playback speed changes', () => {
    let now = 500;
    const st = new StudioStore(() => now);
    st.set(program());
    st.action({ type: 'autoplay', playing: true });
    now += 4700;
    expect(st.get().frame.cursor).toBe(1);
    st.patch({ speed: 2 });
    expect(st.get().frame.t).toBe(4700);
    now += 250;
    expect(st.get().frame.t).toBe(5200);
    st.action({ type: 'autoplay', playing: false });
    now += 30000;
    expect(st.get().frame.t).toBe(5200);
  });
  it('indexes names, epithets, full and abbreviated pinyin and English identifiers', () => {
    expect(catalog.size).toBeGreaterThanOrEqual(168);
    for (const q of ['阿狸', '九尾', 'jiuwei', 'al', 'ali', 'Ahri'])
      expect(searchHeroes(q, 'MID').some((x) => x.slug === 'ahri')).toBe(true);
    for (const [slug, id] of Object.entries({
      lee_sin: 'LeeSin',
      vel_koz: 'Velkoz',
      kai_sa: 'Kaisa',
      kog_maw: 'KogMaw',
      wukong: 'MonkeyKing',
    }))
      expect(catalog.get(slug)?.id).toBe(id);
  });
  it('pulses at 1.35 Hz, animates pairwise swaps sequentially, and burns prep gold bar to 0%', () => {
    expect(Math.abs(pulseWave(100) - pulseWave(500))).toBeGreaterThan(0.6);
    expect(sampleParticleAt(STAGE_PARTICLES[0]!, 1000).y).not.toBe(
      sampleParticleAt(STAGE_PARTICLES[0]!, 1016.67).y,
    );

    const s = program();
    const bluePicks = ['darius', 'ahri', 'gragas', 'xayah', 'braum'];
    const redPicks = ['jarvan_iv', 'pantheon', 'malphite', 'ashe', 'nami'];
    let bi = 0,
      ri = 0;
    for (const st of s.steps) {
      if (st.action === 'pick') {
        st.champion = st.side === 'blue' ? bluePicks[bi++]! : redPicks[ri++]!;
      }
    }
    const locks = Array.from({ length: 20 }, (_, i) => (i + 1) * 5000);
    const swapStart = locks[19]! + swapDelay(s);
    s.transport.mode = 'desk';
    s.desk = {
      started: true,
      locks,
      hover: null,
      revealAt: swapStart + 35_000,
      prepEndAt: swapStart + 60_000,
      swaps: [
        { atMs: swapStart + 9_000, side: 'blue', from: 1, to: 2 },
        { atMs: swapStart + 20_000, side: 'red', from: 0, to: 2 },
        { atMs: swapStart + 31_000, side: 'red', from: 1, to: 2 },
      ],
    };

    // At swapStart: original pick order, 100% gold bar
    const f0 = frameAt(s, swapStart, 'desk');
    expect(f0.phase).toBe('swap');
    expect(f0.prepProgress).toBeCloseTo(1, 5);
    expect(f0.picks.blue.map((c) => c.champion)).toEqual(bluePicks);
    expect(f0.picks.red.map((c) => c.champion)).toEqual(redPicks);

    // Swap 1 highlight & slide
    const f1Hi = frameAt(s, swapStart + 9_200, 'desk');
    expect(f1Hi.activeSwap?.stage).toBe('highlight');
    expect(f1Hi.activeSwap?.side).toBe('blue');
    const f1SlideEarly = frameAt(s, swapStart + 9_000 + SWAP_HIGHLIGHT_MS + 130, 'desk');
    const f1SlideMid = frameAt(s, swapStart + 9_000 + SWAP_HIGHLIGHT_MS + 325, 'desk');
    expect(f1SlideEarly.activeSwap?.stage).toBe('slide');
    expect(f1SlideEarly.activeSwap?.slideProgress).toBeGreaterThan(0.2);
    expect(f1SlideEarly.activeSwap?.slideProgress).toBeLessThan(0.9);
    expect(f1SlideMid.activeSwap!.slideProgress).toBeGreaterThan(f1SlideEarly.activeSwap!.slideProgress);
    expect(f1SlideMid.activeSwap!.slideProgress).toBeLessThan(1);

    // After Swap 1 lands (+10.5s): blue 2 & 3 swapped, red still original
    const f1Done = frameAt(s, swapStart + 9_000 + SWAP_TOTAL_MS + 50, 'desk');
    expect(f1Done.picks.blue.map((c) => c.champion)).toEqual(['darius', 'gragas', 'ahri', 'xayah', 'braum']);
    expect(f1Done.picks.red.map((c) => c.champion)).toEqual(redPicks);
    expect(f1Done.swapFlash?.intensity).toBeGreaterThan(0.5);

    // After Swap 2 lands (+21.5s): red 1 & 3 swapped -> malphite top, pantheon mid, jarvan_iv 3rd
    const f2Done = frameAt(s, swapStart + 21_600, 'desk');
    expect(f2Done.picks.red.map((c) => c.champion)).toEqual([
      'malphite',
      'pantheon',
      'jarvan_iv',
      'ashe',
      'nami',
    ]);

    // After Swap 3 lands (+32.5s): red 2 & 3 swapped -> malphite, jarvan_iv, pantheon, ashe, nami
    const f3Done = frameAt(s, swapStart + 32_600, 'desk');
    expect(f3Done.picks.red.map((c) => c.champion)).toEqual([
      'malphite',
      'jarvan_iv',
      'pantheon',
      'ashe',
      'nami',
    ]);

    // Halfway gold bar = 50%, end = 0% + full black fadeOut
    expect(frameAt(s, swapStart + 30_000, 'desk').prepProgress).toBeCloseTo(0.5, 5);
    const fEnd = frameAt(s, swapStart + 60_000, 'desk');
    expect(fEnd.prepProgress).toBe(0);
    expect(fEnd.fadeOut).toBe(1);
  });
});
