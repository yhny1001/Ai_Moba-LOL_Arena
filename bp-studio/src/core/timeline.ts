import { catalog, lanes, type Side } from './catalog';
import { identityOrder, type Session, type Step } from './session';

export const easeMs = 450;
export const HOVER_PULSE_HZ = 1.35;
export const SWAP_HIGHLIGHT_MS = 850;
export const SWAP_SLIDE_MS = 650;
export const SWAP_TOTAL_MS = SWAP_HIGHLIGHT_MS + SWAP_SLIDE_MS; // 1500ms
export const SWAP_FLASH_MS = 280;
export const FINAL_FADE_OUT_MS = 800;

const clamp = (v: number) => Math.max(0, Math.min(1, v));

/** Deterministic 1.35 Hz sinusoidal pulse in [0, 1] for S16 hover/active breathing */
export function pulseWave(tMs: number): number {
  return 0.5 + 0.5 * Math.sin((tMs / 1000) * 2 * Math.PI * HOVER_PULSE_HZ);
}

export const holdEnd = (s: Session) => easeMs + s.lockShowcaseSeconds * 1000;
export const swapDelay = (s: Session) => holdEnd(s) + easeMs;
export function scriptCount(s: Session) {
  const missing = s.steps.findIndex((v) => !v.champion && !v.skip);
  return missing < 0 ? s.steps.length : missing;
}
export function cueTimes(s: Session) {
  const interval = s.stepSeconds * 1000;
  const locks = Array.from({ length: scriptCount(s) }, (_, i) => (i + 1) * interval);
  const last = locks.at(-1) ?? 0;
  const swap = last + swapDelay(s),
    final = swap + s.swapSeconds * 1000;
  return {
    locks,
    swap,
    final,
    durationMs: locks.length === 20 ? final + 2000 : last + Math.max(swapDelay(s), interval),
  };
}
export function currentTime(s: Session, now: number) {
  const t = s.transport;
  const value = t.atMs + (t.running ? Math.max(0, now - t.anchorMs) * s.speed : 0);
  return t.mode === 'script' ? Math.min(value, cueTimes(s).durationMs) : value;
}
// Solve the x coordinate of cubic-bezier(0.22,1,0.36,1), then sample y.
export function ease(p: number) {
  if (p <= 0 || p >= 1) return clamp(p);
  let lo = 0,
    hi = 1;
  for (let i = 0; i < 16; i++) {
    const t = (lo + hi) / 2,
      u = 1 - t;
    if (3 * u * u * t * 0.22 + 3 * u * t * t * 0.36 + t * t * t < p) lo = t;
    else hi = t;
  }
  return 1 - Math.pow(1 - (lo + hi) / 2, 3);
}
export function visualBanIndex(side: Side, index: number) {
  return side === 'blue' ? index : 4 - index;
}
export function slotIndex(steps: Step[], i: number) {
  const step = steps[i]!;
  return steps.slice(0, i).filter((v) => v.side === step.side && v.action === step.action).length;
}
export function isUnavailable(s: Session, slug: string, cursor: number) {
  return (
    Object.values(s.seriesBans).some((group) => group.includes(slug)) ||
    s.steps.slice(0, cursor).some((v) => v.champion === slug)
  );
}
// With five positions, trying all 120 permutations gives a global lane match.
export function settleOrder(s: Session, side: Side): number[] {
  const picks = s.steps.filter((v) => v.side === side && v.action === 'pick').map((v) => v.champion);
  if (s.assignments[side].length === 5) {
    const exact = s.assignments[side].map((v) => picks.indexOf(v.champion));
    if (exact.every((i) => i >= 0) && new Set(exact).size === 5) return exact;
  }
  let best = [0, 1, 2, 3, 4],
    score = -Infinity;
  function visit(order: number[], total: number) {
    if (order.length === 5) {
      if (total > score) {
        score = total;
        best = order;
      }
      return;
    }
    const slot = order.length;
    for (let i = 0; i < 5; i++)
      if (!order.includes(i)) {
        const role = catalog.get(picks[i] ?? '')?.lanes.indexOf(lanes[slot]!) ?? -1;
        visit([...order, i], total + (role === 0 ? 100 : role > 0 ? 35 : 0) + (slot === i ? 1 : 0));
      }
  }
  visit([], 0);
  return best;
}
export function finalOrder(s: Session) {
  return s.order ?? { blue: settleOrder(s, 'blue'), red: settleOrder(s, 'red') };
}
export type Cell = {
  champion: string | null;
  done: boolean;
  active: boolean;
  hover: boolean;
  grow: number;
  emphasis: number;
};
export type ActiveSwapState = {
  side: Side;
  from: number;
  to: number;
  stage: 'highlight' | 'slide';
  highlightProgress: number;
  slideProgress: number;
  fromChampion: string | null;
  toChampion: string | null;
};
export type SwapFlashState = {
  side: Side;
  slots: [number, number];
  intensity: number;
};
const cell = (): Cell => ({ champion: null, done: false, active: false, hover: false, grow: 1, emphasis: 0 });
function cells() {
  return { blue: Array.from({ length: 5 }, cell), red: Array.from({ length: 5 }, cell) };
}
export function frameAt(s: Session, t: number, mode = s.transport.mode) {
  const script = mode === 'script',
    cues = cueTimes(s);
  const locks = script ? cues.locks.filter((at) => at <= t) : s.desk.locks.filter((at) => at <= t);
  const cursor = locks.length,
    next = s.steps[cursor];
  const swapAt = cursor === 20 ? locks[19]! + swapDelay(s) : Infinity;
  const finalAt = script ? cues.final : (s.desk.revealAt ?? Infinity);
  const phase =
    !script && !s.desk.started
      ? 'setup'
      : cursor < 20
        ? 'draft'
        : t < swapAt
          ? 'showcase'
          : t < finalAt
            ? 'swap'
            : 'final';
  const picks = cells(),
    bans = cells();
  const records: { index: number; side: Side; slot: number; time: number }[] = [];
  for (let i = 0; i < cursor; i++) {
    const v = s.steps[i]!,
      slot = slotIndex(s.steps, i);
    const c = (v.action === 'pick' ? picks : bans)[v.side][slot]!;
    c.done = true;
    c.champion = v.champion;
    if (v.action === 'pick' && v.champion) records.push({ index: i, side: v.side, slot, time: locks[i]! });
  }
  if (phase === 'draft' && next) {
    const grid = next.action === 'pick' ? picks : bans;
    const slot = slotIndex(s.steps, cursor);
    grid[next.side][slot]!.active = true;
    const pair = s.steps[cursor + 1];
    if (next.action === 'pick' && pair?.action === 'pick' && pair.side === next.side)
      grid[next.side][slot + 1]!.active = true;
    const preview = script
      ? cues.locks[cursor] !== undefined && cues.locks[cursor] - t < Math.min(850, s.stepSeconds * 320)
        ? next.champion
        : null
      : s.desk.hover;
    if (preview) {
      grid[next.side][slot]!.hover = true;
      grid[next.side][slot]!.champion = preview;
    }
  }
  if (phase !== 'swap' && phase !== 'final')
    records.forEach((r, k) => {
      const age = t - r.time;
      const replacement = records.slice(k + 1).find((l) => l.side === r.side);
      const close = Math.min(holdEnd(s), replacement ? replacement.time - r.time : Infinity);
      if (age >= close + easeMs) return;
      const value = ease(Math.min(age, close) / easeMs) * (1 - ease(Math.max(0, age - close) / easeMs));
      picks[r.side][r.slot]!.grow = 1 + 2 * value;
      picks[r.side][r.slot]!.emphasis = value;
    });

  let activeSwap: ActiveSwapState | null = null;
  let swapFlash: SwapFlashState | null = null;
  const scriptedSwaps = !script && s.desk.swaps && s.desk.swaps.length > 0 ? s.desk.swaps : null;

  let displayOrder = identityOrder();
  if (phase === 'swap' || phase === 'final') {
    if (scriptedSwaps) {
      const curOrder = identityOrder();
      for (const sw of scriptedSwaps) {
        if (t >= sw.atMs + SWAP_TOTAL_MS) {
          const arr = curOrder[sw.side];
          [arr[sw.from], arr[sw.to]] = [arr[sw.to]!, arr[sw.from]!];
          if (t < sw.atMs + SWAP_TOTAL_MS + SWAP_FLASH_MS) {
            const raw = 1 - (t - (sw.atMs + SWAP_TOTAL_MS)) / SWAP_FLASH_MS;
            swapFlash = {
              side: sw.side,
              slots: [sw.from, sw.to],
              intensity: clamp(raw),
            };
          }
        } else if (t >= sw.atMs) {
          const elapsed = t - sw.atMs;
          const arr = curOrder[sw.side];
          const fromChamp = picks[sw.side][arr[sw.from]!]?.champion ?? null;
          const toChamp = picks[sw.side][arr[sw.to]!]?.champion ?? null;
          if (elapsed < SWAP_HIGHLIGHT_MS) {
            activeSwap = {
              side: sw.side,
              from: sw.from,
              to: sw.to,
              stage: 'highlight',
              highlightProgress: clamp(elapsed / SWAP_HIGHLIGHT_MS),
              slideProgress: 0,
              fromChampion: fromChamp,
              toChampion: toChamp,
            };
          } else {
            activeSwap = {
              side: sw.side,
              from: sw.from,
              to: sw.to,
              stage: 'slide',
              highlightProgress: 1,
              slideProgress: ease((elapsed - SWAP_HIGHLIGHT_MS) / SWAP_SLIDE_MS),
              fromChampion: fromChamp,
              toChampion: toChamp,
            };
          }
          break;
        }
      }
      displayOrder = curOrder;
    } else {
      displayOrder =
        phase === 'final'
          ? finalOrder(s)
          : (s.order ?? (script ? finalOrder(s) : identityOrder()));
    }
  }

  const displayedPicks = {
    blue: displayOrder.blue.map((i) => picks.blue[i]!),
    red: displayOrder.red.map((i) => picks.red[i]!),
  };
  const finalArrangement = s.order ?? { blue: settleOrder(s, 'blue'), red: settleOrder(s, 'red') };
  const arranged = {
    blue: finalArrangement.blue.map((i) => picks.blue[i]!),
    red: finalArrangement.red.map((i) => picks.red[i]!),
  };

  const countdown = script ? s.stepSeconds : s.countdownSeconds;
  const remaining = phase === 'draft' ? Math.max(0, countdown * 1000 - (t - (locks.at(-1) ?? 0))) : 0;

  // Preparation / final gold bar countdown: smoothly burns from 100% at swapAt down to 0% at prepEnd
  const prepEndMs =
    !script && s.desk.prepEndAt != null
      ? s.desk.prepEndAt
      : script
        ? cues.durationMs
        : Number.isFinite(swapAt)
          ? swapAt + 60_000
          : Infinity;
  const prepDurationMs = Number.isFinite(swapAt) && Number.isFinite(prepEndMs) ? Math.max(1, prepEndMs - swapAt) : 60_000;
  const prepRemainingMs =
    phase === 'swap' || phase === 'final' ? Math.max(0, prepEndMs - t) : prepDurationMs;
  const prepProgress =
    phase === 'swap' || phase === 'final' ? clamp(prepRemainingMs / prepDurationMs) : 1;

  const fadeOut =
    !script && s.desk.prepEndAt != null && t >= s.desk.prepEndAt - FINAL_FADE_OUT_MS
      ? (() => {
          const u = clamp((t - (s.desk.prepEndAt - FINAL_FADE_OUT_MS)) / FINAL_FADE_OUT_MS);
          return u * u * (3 - 2 * u);
        })()
      : 0;

  return {
    phase,
    cursor,
    next,
    picks: phase === 'swap' || phase === 'final' ? displayedPicks : picks,
    arranged,
    bans,
    activeSwap,
    swapFlash,
    remaining,
    progress: clamp(remaining / (countdown * 1000)),
    prepRemainingMs,
    prepProgress,
    fadeOut,
    reveal: phase === 'final' ? clamp((t - finalAt) / 850) : -1,
    t,
    locks,
    durationMs: cues.durationMs,
  };
}
export type Frame = ReturnType<typeof frameAt>;
export function exportMode(s: Session): 'desk' | 'script' {
  // A finished live take retains the operator's real lock and reveal times.
  return s.transport.mode === 'desk' && s.desk.started && s.desk.locks.length > 0 ? 'desk' : 'script';
}
export function exportDuration(s: Session) {
  if (exportMode(s) === 'script') return cueTimes(s).durationMs;
  if (s.desk.prepEndAt != null) return s.desk.prepEndAt;
  return (s.desk.revealAt ?? (s.desk.locks.at(-1) ?? 0) + swapDelay(s)) + 2000;
}
export function emptyDraft(s: Session) {
  s.desk = { started: false, hover: null, locks: [], revealAt: null };
  s.order = null;
  s.transport = { mode: 'desk', running: false, atMs: 0, anchorMs: 0 };
}
