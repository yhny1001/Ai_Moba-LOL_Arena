import {
  decodeReplayChunk,
  EpicMonsterSchema,
  ITEM_CATALOG,
  RIFT_MAP_SPEC,
  SEAT_IDS,
  SKILL_SLOTS,
  roleOf,
  sideOf,
  type HighlightMarker,
  type ItemId,
  type ReplayFrameChunk,
  type ReplayFrameState,
  type SeatId,
  type Vec2,
  type VideoExportRequest,
} from '@arena/protocol';
import { latest, type ReplayIndex } from '../services/replayIndex.js';
import { announcementRanks, announcementTrack, type Announcement } from './announcer.js';

export type BoardMode = 'auto' | 'equipment' | 'detail';
export interface BoardSelection {
  view: 'equipment' | 'detail';
  seat: SeatId;
  reason?: 'epic' | 'spike';
}

type Window = { tick: number; end: number };
type Spotlight = Window & { seat: SeatId; reason: 'epic' | 'spike' };
const opening = 1800, finale = 120, review = 100, buildWindow = 110, cycleTicks = 960;
const epicMonsters = new Set<string>(EpicMonsterSchema.options), abilities = new Set<string>(SKILL_SLOTS);
const headlineTags = new Set<Announcement['tag']>(['ACE', 'PENTA KILL', 'QUADRA KILL', 'TRIPLE KILL',
  'OBJECTIVE STOLEN', 'BARON SLAIN', 'ELDER SLAIN', 'DRAGON SOUL']);

function calmWindows(index: ReplayIndex) {
  const busy: Window[] = [];
  for (const e of index.actions) {
    if (e.kind === 'kill' || e.kind === 'epic_objective') {
      busy.push({ tick: e.tick - 30, end: e.tick + review });
    } else if (e.kind === 'cast' && e.slot !== 'WARD') {
      const target = index.replay.entities[index.ids.get(e.targetId ?? '') ?? -1];
      // Unit-targeted farming is quiet. Reserve untargeted combat spells for the live action.
      if (target?.kind === 'monster' && epicMonsters.has(target.monsterKind)) busy.push({ tick: e.tick, end: e.tick + 20 });
      else if ((target?.kind === 'hero' && sideOf(target.seatId) !== sideOf(e.seatId)) || (!e.targetId && abilities.has(e.slot)))
        busy.push({ tick: e.tick, end: e.tick + 30 });
    }
  }
  const calm: Window[] = [], end = index.replay.header.durationTicks - finale;
  let tick = opening;
  for (const range of busy.sort((a, b) => a.tick - b.tick)) {
    const quietEnd = Math.min(range.tick, end);
    if (tick < quietEnd) calm.push({ tick, end: quietEnd });
    tick = Math.max(tick, range.end);
  }
  if (tick < end) calm.push({ tick, end });
  return calm;
}

function corePurchases(index: ReplayIndex) {
  const buyers = new Map<number, SeatId[]>();
  for (const seat of SEAT_IDS) {
    let owned = new Map<ItemId, number>();
    for (const row of index.stats[seat]) {
      const counts = new Map<ItemId, number>();
      let bought = false;
      for (const slot of row.inventory) {
        if (!slot || ITEM_CATALOG[slot.itemId].gold < 2200) continue;
        const count = (counts.get(slot.itemId) ?? 0) + 1;
        counts.set(slot.itemId, count);
        if (count > (owned.get(slot.itemId) ?? 0)) bought = true;
      }
      if (bought) buyers.set(row.tick, [...buyers.get(row.tick) ?? [], seat]);
      owned = counts;
    }
  }
  return [...buyers].map(([tick, seats]) => ({ tick, seats })).sort((a, b) => a.tick - b.tick);
}

function chooseCarry(index: ReplayIndex, tick: number, seats: readonly SeatId[], previous?: SeatId) {
  const side = previous && sideOf(previous) === 'blue' ? 'red' : 'blue';
  return seats.filter(id => id !== previous).map(seat => {
    const stats = latest(index.stats[seat], tick), role = roleOf(seat);
    const gold = stats?.earned ?? stats?.inventory.reduce((sum, s) => sum + (s ? ITEM_CATALOG[s.itemId].gold : 0), stats.gold) ?? 0;
    return { seat, preferred: sideOf(seat) === side, carry: role === 'mid' || role === 'bot', gold };
  }).sort((a, b) => Number(b.preferred) - Number(a.preferred) || Number(b.carry) - Number(a.carry) || b.gold - a.gold)[0]?.seat;
}

/** Each shot stays with one hero until the desk returns to equipment. Live playback,
 * seeks and independent capture workers all look up the same half-open intervals. */
function spotlights(index: ReplayIndex) {
  const calm = calmWindows(index), buyers = corePurchases(index);
  const headlines = new Map<number, { seat: SeatId; rank: number }>();
  for (const row of announcementTrack(index.replay)) {
    const tags = [row.tag, ...(row.secondaryTags ?? [])];
    const rank = Math.max(0, ...tags.filter(tag => headlineTags.has(tag)).map(tag => announcementRanks[tag]));
    if (!rank) continue;
    const seat = row.actor ?? row.assists[0] ?? index.window(index.kills, row.tick - 200, row.tick)
      .reverse().find(k => k.killer && sideOf(k.killer) === row.side)?.killer;
    const tick = row.tick + review;
    if (seat && rank > (headlines.get(tick)?.rank ?? 0)) headlines.set(tick, { seat, rank });
  }
  const seats = SEAT_IDS.filter(id => index.heroes[id] >= 0 || index.stats[id].length);
  const shots: Spotlight[] = [];
  let nextMacro = opening, lastMacro = -Infinity, usedPurchase = -Infinity;
  for (const gap of calm) {
    // A build card may yield its last second to an incoming fight. Skip shorter gaps entirely.
    for (let tick = gap.tick; tick + buildWindow - 20 <= gap.end; tick++) {
      const epic = headlines.get(tick), previous = shots.at(-1);
      if (epic && tick + review > gap.end) continue;
      if (!epic && previous && tick < previous.end + review) continue;
      const purchase = latest(buyers, tick);
      const fresh = purchase && purchase.tick > usedPurchase && tick - purchase.tick <= 600 ? purchase : undefined;
      const macro = tick >= nextMacro && tick - lastMacro >= 300;
      if (!epic && !fresh && !macro) continue;
      const buyer = fresh && chooseCarry(index, tick, fresh.seats, previous?.seat);
      const seat = epic?.seat ?? buyer ?? (macro ? chooseCarry(index, tick, seats, previous?.seat) : undefined);
      if (!seat || seat === previous?.seat) continue;
      const end = epic ? tick + review : Math.min(tick + buildWindow, gap.end);
      shots.push({ tick, end, seat, reason: epic ? 'epic' : 'spike' });
      if (fresh?.seats.includes(seat)) usedPurchase = fresh.tick;
      // Keep the broadcast cadence when a fight postpones a check-in. Separate catch-up shots, too.
      if (macro) { nextMacro += cycleTicks; lastMacro = tick; }
      tick = end - 1;
    }
  }
  return shots;
}

const tracks = new WeakMap<ReplayIndex, Spotlight[]>();
export function resolveAutoBoard(index: ReplayIndex, t: number, defaultSeat: SeatId): BoardSelection {
  if (t >= opening && t < index.replay.header.durationTicks - finale) {
    let track = tracks.get(index);
    if (!track) { track = spotlights(index); tracks.set(index, track); }
    const shot = latest(track, t);
    if (shot && t < shot.end) return { view: 'detail', seat: shot.seat, reason: shot.reason };
  }
  return { view: 'equipment', seat: defaultSeat };
}

export function resolveBoard(mode: BoardMode, index: ReplayIndex, tick: number, selected: SeatId = 'B3',
  exportCamera?: VideoExportRequest['camera']): BoardSelection {
  if (mode === 'auto' && exportCamera === 'follow') return { view: 'detail', seat: selected };
  return mode === 'auto' ? resolveAutoBoard(index, tick, selected) : { view: mode, seat: selected };
}

const GATHER_SCAN_START_TICK = 240;
const GATHER_RADIUS = 3300;
const GATHER_PRE_TICKS = 10;
const GATHER_HOLD_TICKS = 65;
const GATHER_MERGE_GAP_TICKS = 40;
const EPIC_PIT_GATHER_RADIUS_SQ = 1850 * 1850;
const GATHER_CAMERA_RADIUS_SQ = 5200 * 5200;
const GATHER_CENTER_DEDUP_SQ = 650 * 650;
const COMPACT_HERO_INDICES = Object.fromEntries(SEAT_IDS.map((seat, idx) => [seat, idx])) as Readonly<Record<SeatId, number>>;
const teamfightHighlightKinds = new Set<HighlightMarker['kind']>(['teamfight', 'ace', 'multi_kill']);

const scratchAliveX = new Float64Array(SEAT_IDS.length);
const scratchAliveY = new Float64Array(SEAT_IDS.length);
const scratchAliveBlue = new Uint8Array(SEAT_IDS.length);

function isNearEpicPit(x: number, y: number): boolean {
  const dragon = RIFT_MAP_SPEC.pits.dragon.center;
  const ddx = x - dragon.x, ddy = y - dragon.y;
  if (ddx * ddx + ddy * ddy <= EPIC_PIT_GATHER_RADIUS_SQ) return true;
  const baron = RIFT_MAP_SPEC.pits.baron.center;
  const bdx = x - baron.x, bdy = y - baron.y;
  return bdx * bdx + bdy * bdy <= EPIC_PIT_GATHER_RADIUS_SQ;
}

function findGatheringCenter(
  states: readonly (ReplayFrameState | undefined)[],
  heroIndices: Readonly<Record<SeatId, number>>,
  radius = GATHER_RADIUS,
): Vec2 | undefined {
  let aliveCount = 0;
  let totalBlue = 0, totalRed = 0;
  for (const seat of SEAT_IDS) {
    const idx = heroIndices[seat];
    const state = idx >= 0 ? states[idx] : undefined;
    if (!state || state.hp <= 0 || state.pose === 'dead') continue;
    const isBlue = sideOf(seat) === 'blue';
    if (isBlue) totalBlue++;
    else totalRed++;
    scratchAliveX[aliveCount] = state.x;
    scratchAliveY[aliveCount] = state.y;
    scratchAliveBlue[aliveCount] = isBlue ? 1 : 0;
    aliveCount++;
  }
  if (aliveCount < 4 || totalBlue < 2 || totalRed < 2) return undefined;
  const radiusSq = radius * radius;
  let bestCount = 0;
  let bestCenter: Vec2 | undefined;
  for (let i = 0; i < aliveCount; i++) {
    const ax = scratchAliveX[i]!, ay = scratchAliveY[i]!;
    let blue = 0, red = 0, sumX = 0, sumY = 0;
    for (let j = 0; j < aliveCount; j++) {
      const mx = scratchAliveX[j]!, my = scratchAliveY[j]!;
      const dx = mx - ax, dy = my - ay;
      if (dx * dx + dy * dy <= radiusSq) {
        if (scratchAliveBlue[j]) blue++;
        else red++;
        sumX += mx;
        sumY += my;
      }
    }
    const count = blue + red;
    if (blue < 2 || red < 2 || count < 4) continue;
    const cx = sumX / count, cy = sumY / count;
    if (count >= 5 || (count === 4 && isNearEpicPit(cx, cy))) {
      if (count > bestCount) {
        bestCount = count;
        bestCenter = { x: cx, y: cy };
      }
    }
  }
  return bestCenter;
}

export function isTeamfightGathering(
  states: readonly (ReplayFrameState | undefined)[],
  heroIndices: Readonly<Record<SeatId, number>>,
  radius = GATHER_RADIUS,
): boolean {
  return findGatheringCenter(states, heroIndices, radius) !== undefined;
}

function hasSpatialFrames(chunks: readonly ReplayFrameChunk[], slotByEntity: ReadonlyMap<number, number>): boolean {
  if (!chunks.length || !slotByEntity.size) return false;
  if (chunks.length > 1 || chunks[0]!.startTick > 0 || chunks[0]!.tickCount > 1) return true;
  const firstFrame = decodeReplayChunk(chunks[0]!).next().value;
  if (!firstFrame) return false;
  let firstX: number | undefined, firstY: number | undefined;
  for (const c of firstFrame) {
    if (!slotByEntity.has(c.entity) || c.kind === 'remove' || c.state.x === undefined || c.state.y === undefined) continue;
    if (firstX === undefined) {
      firstX = c.state.x;
      firstY = c.state.y;
    } else if (c.state.x !== firstX || c.state.y !== firstY) {
      return true;
    }
  }
  return false;
}

type CollapseWindow = { start: number; end: number; centers: Vec2[] };
const collapseWindows = new WeakMap<ReplayIndex, CollapseWindow[]>();

function appendWindowCenter(centers: Vec2[], point: Vec2) {
  for (const c of centers) {
    const dx = c.x - point.x, dy = c.y - point.y;
    if (dx * dx + dy * dy <= GATHER_CENTER_DEDUP_SQ) return;
  }
  centers.push(point);
}

function buildCollapseWindows(index: ReplayIndex): CollapseWindow[] {
  const duration = index.replay.header.durationTicks;
  const raw: { start: number; end: number; center: Vec2 }[] = [];

  for (const h of index.replay.highlights) {
    if (!teamfightHighlightKinds.has(h.kind) || h.tick < GATHER_SCAN_START_TICK) continue;
    const start = Math.max(GATHER_SCAN_START_TICK, Math.min(h.startTick, h.tick - GATHER_PRE_TICKS));
    const end = Math.min(duration, Math.max(h.endTick, h.tick + GATHER_HOLD_TICKS));
    if (start <= end) raw.push({ start, end, center: { x: h.position.x, y: h.position.y } });
  }

  const slotByEntity = new Map<number, number>();
  SEAT_IDS.forEach((seat, slot) => {
    const entity = index.heroes[seat];
    if (entity >= 0) slotByEntity.set(entity, slot);
  });
  const { chunks } = index.replay.frames;

  if (duration >= GATHER_SCAN_START_TICK && hasSpatialFrames(chunks, slotByEntity)) {
    const heroStates = new Array<ReplayFrameState | undefined>(SEAT_IDS.length);
    let runStart: number | undefined;
    let runEnd = GATHER_SCAN_START_TICK;
    let runCenters: Vec2[] = [];

    const flushRun = () => {
      if (runStart === undefined) return;
      const start = Math.max(GATHER_SCAN_START_TICK, runStart - GATHER_PRE_TICKS);
      const end = Math.min(duration, runEnd + GATHER_HOLD_TICKS);
      for (const center of runCenters) {
        raw.push({ start, end, center });
      }
      runStart = undefined;
      runCenters = [];
    };

    let lastTick = -1;
    for (const chunk of chunks) {
      let tick = chunk.startTick;
      for (const changes of decodeReplayChunk(chunk)) {
        for (const c of changes) {
          const slot = slotByEntity.get(c.entity);
          if (slot === undefined) continue;
          if (c.kind === 'remove') heroStates[slot] = undefined;
          else if (c.kind === 'spawn') heroStates[slot] = c.state;
          else {
            const prev = heroStates[slot];
            if (prev) heroStates[slot] = { ...prev, ...c.state };
          }
        }
        lastTick = tick;
        if (tick >= GATHER_SCAN_START_TICK && tick <= duration) {
          const center = findGatheringCenter(heroStates, COMPACT_HERO_INDICES, GATHER_RADIUS);
          if (center) {
            if (runStart === undefined) runStart = tick;
            runEnd = tick;
            appendWindowCenter(runCenters, center);
          } else if (runStart !== undefined) {
            flushRun();
          }
        }
        if (tick >= duration) break;
        tick++;
      }
      if (lastTick >= duration) break;
    }

    if (lastTick >= 0 && lastTick < duration) {
      const center = findGatheringCenter(heroStates, COMPACT_HERO_INDICES, GATHER_RADIUS);
      if (center) {
        if (runStart === undefined) runStart = Math.max(GATHER_SCAN_START_TICK, lastTick + 1);
        runEnd = duration;
        appendWindowCenter(runCenters, center);
      }
    }
    if (runStart !== undefined) {
      flushRun();
    }
  }

  if (!raw.length) return [];
  raw.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: CollapseWindow[] = [{
    start: raw[0]!.start,
    end: raw[0]!.end,
    centers: [raw[0]!.center],
  }];
  for (let i = 1; i < raw.length; i++) {
    const cur = raw[i]!, prev = merged[merged.length - 1]!;
    if (cur.start - prev.end <= GATHER_MERGE_GAP_TICKS) {
      prev.end = Math.max(prev.end, cur.end);
      appendWindowCenter(prev.centers, cur.center);
    } else {
      merged.push({ start: cur.start, end: cur.end, centers: [cur.center] });
    }
  }
  return merged;
}

export function shouldAutoCollapseHud(index: ReplayIndex, tick: number, cameraFocus?: Vec2): boolean {
  if (tick < GATHER_SCAN_START_TICK) return false;
  let windows = collapseWindows.get(index);
  if (!windows) {
    windows = buildCollapseWindows(index);
    collapseWindows.set(index, windows);
  }
  let lo = 0, hi = windows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (windows[mid]!.start <= tick) lo = mid + 1;
    else hi = mid;
  }
  const hit = windows[lo - 1];
  if (!hit || tick > hit.end) return false;
  if (!cameraFocus) return true;
  return hit.centers.some((c) => {
    const dx = c.x - cameraFocus.x, dy = c.y - cameraFocus.y;
    return dx * dx + dy * dy <= GATHER_CAMERA_RADIUS_SQ;
  });
}
