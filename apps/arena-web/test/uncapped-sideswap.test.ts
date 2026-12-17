import { matchReport } from '../src/hud/matchReport.js';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LANES, MatchReplayPackageSchema, packMatchReplay, projectPointToPolyline, RIFT_MAP_SPEC, SEAT_IDS, SIDES, sideOf, SKILL_SLOTS } from '@arena/protocol';
import type { HighlightMarker, SeatId, Side, Vec2 } from '@arena/protocol';
import { CATALOG, clock } from '../src/data/catalog.js';
import { minionAt, waveMinions, WAVE_PERIOD } from '../src/data/demo-lanes.js';
import { createDemoReplay, DURATION, FIRST_BLOOD, objectiveSchedules } from '../src/data/demo-replay.js';
import { fullDraft } from '../src/data/draft.js';
import { batches, generations, resolveCampaignWorkspaceSeat, resolveOfflineWorkspaceSnapshot, snapshot } from '../src/data/scrim-campaign.js';
import {
  computePastMatchPoints, computeSeriesSquadScore, sidesForGameNumber, sidesForReplay, teamsForMapSides, tournamentName, winningSquadOfGame, WORLDS_SERIES,
} from '../src/data/teams.js';
import type { GameResult } from '../src/data/teams.js';
import { AnalyticsDrawer, chartTimeTicks, GlobalAnnouncements, Scoreboard, selectTimelineAnchors } from '../src/hud/BroadcastHud.js';
import { ArenaClient } from '../src/services/arenaClient.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { DraftStudioView } from '../src/views/DraftStudioView.js';
import { ScrimEvolutionLabView } from '../src/views/ScrimEvolutionLabView.js';

const home = { blue: 'blue', red: 'red' } as const, away = { blue: 'red', red: 'blue' } as const;
const replay = createDemoReplay(), index = new ReplayIndex(replay);
const distance = (a: Vec2, b: Vec2) => Math.hypot(b.x - a.x, b.y - a.y);
const angleTo = (a: Vec2, b: Vec2) => (360 + Math.atan2(b.x - a.x, a.y - b.y) * 180 / Math.PI) % 360;
const angleError = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

function scoreboard(idx: ReplayIndex, sides?: Record<Side, Side>, t = 0) {
  const score = { ...idx.score(t), kills: { blue: 38, red: 45 }, gold: { blue: 5000, red: 4000 } };
  return renderToStaticMarkup(React.createElement(Scoreboard, { index: idx, score, t, sides, past: { blue: 2, red: 1 } }));
}
function wing(markup: string, side: Side) {
  return markup.split('class="score-team ' + side + '"')[1]!.split(side === 'blue' ? 'class="score-core"' : 'class="score-tail"')[0]!;
}

describe('alternating BO5 squads', () => {
  it.each([1, 2, 3, 4, 5])('labels map sides, match points and gold lead in Game %i', gameNumber => {
    const even = gameNumber % 2 === 0;
    const expected = even ? away : home;
    const r = createDemoReplay(fullDraft(gameNumber), 7, { durationTicks: 600, seriesId: WORLDS_SERIES });
    expect(r.header.winner).toBe(gameNumber === 5 ? 'blue' : 'red');
    expect(r.header.roster.B1.family).toBe(even ? 'glm' : 'gemini');
    expect(sidesForReplay(r)).toEqual(expected);
    // Explicit series metadata also works on legacy replays which kept seats in their home order.
    const other = createDemoReplay(r.header.draft, 7, { durationTicks: 600, seriesId: WORLDS_SERIES, swapSides: !even });
    const meta = sidesForReplay(other, { sides: expected });
    expect(meta).toBe(expected);
    for (const markup of [scoreboard(new ReplayIndex(r)), scoreboard(new ReplayIndex(other), meta)]) {
      for (const side of SIDES) {
        const name = expected[side] === 'blue' ? 'AML' : 'CNL';
        const team = wing(markup, side);
        expect(team).toContain('<strong>' + name + '</strong>');
        expect(team).toContain('<small>' + name + ' <i>');
        expect(team).toContain('src="/assets/icons/crest_' + name.toLowerCase() + '.png"');
      }
      expect(wing(markup, 'blue')).toContain('◆◆◇');
      expect(wing(markup, 'red')).toContain('◆◇◇');
      expect(markup).toContain((even ? 'CNL' : 'AML') + ' +1.0k');
    }
    const exhibition = new ReplayIndex({ ...r, header: { ...r.header, seriesId: undefined } });
    for (const markup of [scoreboard(exhibition), scoreboard(exhibition, expected)]) {
      expect(wing(markup, 'blue')).toContain(even ? '绯烬赤焰' : '湛蓝星潮');
      expect(wing(markup, 'blue')).toContain(even ? 'EMBER' : 'ASTRA');
      expect(wing(markup, 'red')).toContain(even ? '湛蓝星潮' : '绯烬赤焰');
      expect(wing(markup, 'red')).toContain(even ? 'ASTRA' : 'EMBER');
      for (const side of SIDES) expect(wing(markup, side)).toContain('src="/assets/icons/crest_' + expected[side] + '.png"');
    }
  });

  it('shows the credited squad crest in both the announcement banner and feed after a side swap', () => {
    const markup = renderToStaticMarkup(React.createElement(GlobalAnnouncements, {
      index, t: 20, teams: teamsForMapSides(WORLDS_SERIES, away),
      track: [{ id: 0, tick: 20, side: 'blue', tag: 'FIRST TOWER', title: '一血塔', detail: '', icon: 'turret', assists: [] }],
    }));
    expect(markup.match(/src="\/assets\/icons\/crest_cnl\.png"/g)).toHaveLength(2);
  });

  it('projects only earlier squad wins onto the current sides, using each historical game’s metadata', () => {
    const games: GameResult[] = [
      { gameNumber: 1, winner: 'blue', winningSquad: 'red' },
      { gameNumber: 2, winner: 'blue', sides: home },
      { gameNumber: 3, winner: 'red' },
      { gameNumber: 4, winner: 'red' },
      { gameNumber: 5, winner: 'blue' },
    ];
    expect(games.map(winningSquadOfGame)).toEqual(['red', 'blue', 'red', 'blue', 'blue']);
    expect(computeSeriesSquadScore(games)).toEqual({ blue: 3, red: 2 });
    const points = [{ blue: 0, red: 0 }, { blue: 1, red: 0 }, { blue: 1, red: 1 }, { blue: 2, red: 1 }, { blue: 2, red: 2 }];
    for (const live of [true, false]) {
      for (const [i, expected] of points.entries()) {
        expect(computePastMatchPoints({ currentGameNumber: i + 1, currentSides: sidesForGameNumber(i + 1), games, live })).toEqual(expected);
      }
    }
  });

  it.each([2, 4])('resolves a blue GLM workspace to the red training seat in Game %i', game => {
    const r = createDemoReplay(fullDraft(game), 7, { durationTicks: 0 });
    const version = r.header.roster.B1.workspaceVersion;
    expect(version).toBe('R1-g7');
    expect(resolveCampaignWorkspaceSeat({ generations }, version)).toEqual({ generation: 7, seat: 'R1' });
    expect(resolveOfflineWorkspaceSnapshot(version, 'B1')).toEqual(snapshot(7, 'R1'));
    expect(resolveOfflineWorkspaceSnapshot('R1-archive-g3', 'B1')).toEqual(snapshot(3, 'R1'));
    expect(resolveOfflineWorkspaceSnapshot('unknown', 'B1')).toEqual(snapshot(0, 'B1'));
    expect(resolveCampaignWorkspaceSeat({ generations }, 'unknown')).toBeUndefined();
  });
  it('finds an opaque workspace version without using a seat prefix or a generation index', () => {
    const g = generations[7]!;
    const record = { ...g, seats: { ...g.seats, R4: { ...g.seats.R4, version: 'ae81bc24' } } };
    expect(resolveCampaignWorkspaceSeat({ generations: [record] }, 'ae81bc24')).toEqual({ generation: 7, seat: 'R4' });
  });

  it('reads optional series, game and campaign metadata through the client and renders the recorded draft', async () => {
    const draft = fullDraft(2), r = createDemoReplay(draft, 0, { durationTicks: 0, seriesId: WORLDS_SERIES });
    const packed = packMatchReplay(r);
    const game = { draft, gameNumber: 2, matchId: r.header.matchId, sides: away, winner: 'red', winningSquad: 'blue' };
    const series = { id: WORLDS_SERIES, winner: 'blue', score: { blue: 1, red: 0 }, games: [game] };
    const campaign = { id: 'cup', provider: 'stub', currentGeneration: 0, generations: [], maxTicks: 0, gamesPerGeneration: 8 };
    const routes: Record<string, unknown> = { catalog: { champions: CATALOG }, campaigns: [campaign], 'campaigns/cup': campaign,
      series: [series], ['series/' + series.id]: series, ['replays/' + game.matchId]: packed.manifest };
    const client = new ArenaClient('http://arena.local', async url => {
      const path = new URL(String(url)).pathname.slice(5);
      return path.endsWith('/frames') ? new Response(new Uint8Array(packed.frameData)) : Response.json(routes[path]);
    });
    const data = await client.connect();
    expect(data.series).toMatchObject(series);
    expect(data.campaign).toMatchObject(campaign);
    const markup = renderToStaticMarkup(React.createElement(DraftStudioView, {
      live: true, series: data.series, replayGame: 2, cursor: { game: 2, selections: [] }, archive: {},
      launch: () => {}, remember: () => {},
    }));
    const blue = markup.split('class="draft-wing blue"')[1]!.split('class="draft-wing red"')[0]!;
    expect(blue).toContain('<b>CNL</b>');
    expect(blue.match(/src="\/assets\/icons\/crest_cnl\.png"/g)).toHaveLength(2);
    const red = markup.split('class="draft-wing red"')[1]!.split('class="champion-pool"')[0]!;
    expect(red).toContain('<b>AML</b>');
    expect(red.match(/src="\/assets\/icons\/crest_aml\.png"/g)).toHaveLength(2);
    expect(blue).toContain('GLM');
    expect(blue).not.toContain('Gemini');
    expect(markup).toContain('class="series-score"');
    expect(markup).toMatch(/class="win-tag red"[^>]*>AML</);
    client.dispose();
  });
});

describe('showcase labels', () => {
  it('labels published tournaments while preserving custom IDs', () => {
    expect(tournamentName('worlds-s2-grand-finals')).toBe('Worlds S2 总决赛');
    expect(tournamentName('worlds-s2-invitational-scrim')).toBe('Worlds S2 邀请赛训练营');
    expect(tournamentName('worlds-custom-scrim')).toBe('worlds-custom-scrim');
  });

  it('names the archived evaluation generation when the latest revision has no replay of its own', () => {
    const client = new ArenaClient('http://arena.local');
    const markup = renderToStaticMarkup(React.createElement(ScrimEvolutionLabView, {
      catalog: CATALOG, client, campaign: { id: 'cup', provider: 'stub', currentGeneration: 1,
        generations: [{ ...generations[0]!, representativeReplayId: 'cup-first' }, generations[1]!] },
      train: () => {}, bo5: () => {}, watchReplay: () => {}, busy: false,
    }));
    expect(markup).toContain('观看 Gen 0 训练赛回放');
    expect(markup).toContain('次采样');
    expect(markup).not.toContain('8.0 ms 红线');
    client.dispose();
  });
});

describe('uncapped broadcast time', () => {
  it('shows the scrim end rule and missing CS samples without adding a row to the ten-seat roster', () => {
    const batch = batches[0]!;
    const evaluation = { ...batch, matchIds: [], seats: {
      ...batch.seats, B2: { ...batch.seats.B2, wins: 0, losses: 0, csAt10Min: { samples: 0, total: 0 } },
    } };
    const client = new ArenaClient('http://arena.local');
    for (const maxTicks of [0, 63960]) {
      const markup = renderToStaticMarkup(React.createElement(ScrimEvolutionLabView, {
        catalog: CATALOG, client, campaign: { id: 'cup', provider: 'stub', currentGeneration: 0, maxTicks,
          generations: [{ ...generations[0]!, evaluation }] }, train: () => {}, bo5: () => {}, busy: false,
      }));
      expect(markup).toContain(maxTicks ? '53:18 限时' : '推平水晶终局');
      expect(markup.match(/class="lab-seat /g)).toHaveLength(10);
      expect(markup).toMatch(/class="cs-panel".*?<strong>—<\/strong>/);
      expect(markup).not.toMatch(/NaN|Infinity/);
    }
    client.dispose();
  });
  it.each([[56800, '47:20'], [63960, '53:18']] as const)('encodes, validates and seeks a %i-tick match through Nexus destruction', (durationTicks, end) => {
    const r = createDemoReplay(fullDraft(4), 12, { durationTicks, seriesId: WORLDS_SERIES });
    const result = MatchReplayPackageSchema.safeParse(r);
    expect(result.success, result.error?.message).toBe(true);
    expect(clock(durationTicks)).toBe(end);
    expect(r.frames.chunks.reduce((n, c) => n + c.tickCount, 0)).toBe(durationTicks + 1);
    expect(r.economySamples.map(s => s.tick)).toEqual(Array.from({ length: Math.floor(durationTicks / 200) + 1 }, (_, i) => i * 200));
    const long = new ReplayIndex(r);
    for (const seat of SEAT_IDS) expect(long.stats[seat].at(-1)?.tick).toBe(durationTicks);
    expect(long.structures.at(-1)).toMatchObject({ tick: durationTicks, structureId: 'blue-nexus' });
    expect(long.frame(durationTicks)[long.ids.get('blue-nexus')!]?.hp).toBe(0);
    expect(long.kills.at(-1)!.tick).toBeGreaterThan(durationTicks - 1200);
    const late = objectiveSchedules.get(r)!.filter(o => o.claim > DURATION);
    expect(new Set(late.map(o => o.monster))).toEqual(new Set(['baron', 'elder_dragon']));
    expect(scoreboard(long, undefined, late[0]!.spawn)).toContain('存活');
    expect(scoreboard(long, undefined, late[0]!.spawn - 400)).toContain('00:20');
    const chart = renderToStaticMarkup(React.createElement(AnalyticsDrawer, { index: long, t: durationTicks, selected: 'B1', seek: () => {}, close: () => {} }));
    expect(chart).toContain('CNL − AML');
    expect(chart.match(/class="time-grid"/g)).toHaveLength(chartTimeTicks(durationTicks).length);
    for (const tick of chartTimeTicks(durationTicks)) expect(chart).toContain('>' + clock(tick) + '</text>');
  }, 30000);

  it('spreads chart labels across short, regulation and extended games', () => {
    for (const [span, minutes] of [[3000, 1], [12 * 1200, 3], [28 * 1200, 5], [51100, 10], [63960, 10], [75 * 1200, 15]] as const) {
      const ticks = chartTimeTicks(span);
      expect(ticks[0]).toBe(0);
      expect(ticks[1]).toBe(minutes * 1200);
      expect(ticks.at(-1)!).toBeLessThanOrEqual(span);
      expect(ticks.length).toBeLessThanOrEqual(7);
    }
    expect(chartTimeTicks(0)).toEqual([0]);
    expect(scoreboard(index, undefined, 122500)).toContain('102:05');
  });

  it('spaces pins from the last accepted marker, retaining the highest priority in a cluster', () => {
    const marker = (tick: number, kind: HighlightMarker['kind']): HighlightMarker => ({
      tick, kind, startTick: tick, endTick: tick, focusSeats: [], position: { x: 0, y: 0 },
    });
    const dense = [marker(100, 'contract'), marker(120, 'dragon'), marker(140, 'baron'), marker(160, 'steal'),
      marker(1480, 'teamfight'), marker(1490, 'tower'), marker(1500, 'ace')];
    for (let t = 1550; t < 60000; t += 95) dense.push(marker(t, 'solo_kill'));
    const anchors = selectTimelineAnchors(dense, 60000);
    expect(anchors.slice(0, 2)).toEqual([dense[3], dense[6]]);
    expect(anchors.length).toBeGreaterThan(20);
    expect(anchors.every((m, i) => m.kind !== 'tower' && (!i || m.tick - anchors[i - 1]!.tick >= 1320))).toBe(true);
  });
});

describe('battlefield formations and attacks', () => {
  it('marches along each lane, then faces across separate melee and ranged ranks', () => {
    for (const lane of LANES) {
      for (const side of SIDES) {
        const other = side === 'blue' ? 'red' : 'blue';
        const unit = (team: Side, slot: number, t: number) => index.frame(t)[index.ids.get([team, lane, slot].join('-'))!]!;
        const march = unit(side, 1, 70), next = unit(side, 1, 80);
        expect(march.pose).toBe('move');
        expect(angleError(march.headingDeg, angleTo(march, next))).toBeLessThan(2);
        if (lane === 'mid') expect(march.headingDeg).toBe(side === 'blue' ? 135 : 315);
        else expect(Math.min(...[0, 90, 180, 270].map(angle => angleError(angle, march.headingDeg)))).toBeLessThan(5);
        // The fifth wave clashes along each road (curved outer corners have chord slightly shorter than arclength).
        const clash = 4 * WAVE_PERIOD + 370;
        for (const slot of [0, 1, 2]) {
          const front = unit(side, slot, clash), enemy = unit(other, slot, clash), ranged = unit(side, slot + 3, clash);
          expect(front.pose).toBe('attack');
          expect(Math.abs(distance(front, enemy) - 560)).toBeLessThan(18);
          expect(Math.abs(distance(front, ranged) - 540)).toBeLessThan(18);
          for (const minion of [front, ranged]) expect(angleError(minion.headingDeg, angleTo(minion, enemy))).toBeLessThan(2);
        }
        for (const slot of [0, 1, 3, 4]) {
          expect(Math.abs(distance(unit(side, slot, clash), unit(side, slot + 1, clash)) - 300)).toBeLessThan(4);
        }
      }
    }
  });

  it.each(['top', 'bot'] as const)('keeps the rear ranks on the %s road and aims around its bend', lane => {
    const points = RIFT_MAP_SPEC.lanes[lane].waypoints;
    const middle = (points.length - 1) / 2, bend = points[middle]!;
    const length = points.slice(1).reduce((sum, p, i) => sum + distance(points[i]!, p), 0);
    for (const offset of [-600, 0, 600]) {
      const front = 0.5 + offset / length;
      const ranks = SIDES.flatMap(side => [0, 3].map(first =>
        waveMinions.slice(first, first + 3).map(minion => minionAt(lane, side, minion, 370, front))));
      for (const [i, rank] of ranks.entries()) {
        for (const other of ranks.slice(i + 1)) {
          const gaps = rank.flatMap(a => other.map(b => distance(a, b)));
          expect(Math.min(...gaps)).toBeGreaterThan(320);
        }
      }
    }
    // The symmetric road curves smoothly around its midpoint. Move the front 140 units beyond the midpoint.
    for (const side of SIDES) {
      const sign = side === 'blue' ? 1 : -1, other = side === 'blue' ? 'red' : 'blue';
      const front = 0.5 + sign * 140 / length;
      const unit = (team: Side, slot: number) => minionAt(lane, team, waveMinions[slot]!, 370, front);
      let prevDist = 0;
      for (const [slot, back] of [[1, 280], [4, 820], [6, 1220], [7, 1580]] as const) {
        const p = unit(side, slot);
        const chord = distance(bend, p);
        expect(chord).toBeGreaterThan(prevDist);
        expect(chord).toBeLessThanOrEqual(back - 140 + 1);
        expect(chord).toBeGreaterThan((back - 140) * 0.88);
        expect(Math.sqrt(projectPointToPolyline(p, points).distanceSquared)).toBeLessThan(2);
        prevDist = chord;
      }
      for (const slot of waveMinions.keys()) {
        const p = unit(side, slot), target = unit(other, slot < 6 ? slot % 3 : 1);
        expect(angleError(p.headingDeg, angleTo(p, target))).toBeLessThan(1.5);
      }
      const marching = minionAt(lane, side, waveMinions[7]!, 349, front);
      expect(marching.pose).toBe('move');
      const segIdx = projectPointToPolyline(marching, points).segmentIndex;
      const segStart = side === 'blue' ? points[segIdx]! : points[segIdx + 1]!;
      const segEnd = side === 'blue' ? points[segIdx + 1]! : points[segIdx]!;
      expect(angleError(marching.headingDeg, angleTo(segStart, segEnd))).toBeLessThan(2);
      const spawn = side === 'blue' ? points[0]! : points.at(-1)!;
      expect(minionAt(lane, side, waveMinions[7]!, 0, front)).toMatchObject(spawn);
    }
  });

  it('loses HP in combat and removes individual minions in order, including the third-wave siege minion', () => {
    const ids = Array.from({ length: 7 }, (_, n) => index.ids.get('blue-mid-' + n)!);
    expect(index.frame(100)[ids[6]!]).toBeUndefined();
    expect(index.frame(700)[ids[6]!]).toBeUndefined();
    expect(ids.every(i => index.frame(1300)[i]?.pose === 'move')).toBe(true);
    for (const [slot, death] of [420, 445, 470, 495, 520, 545, 565].entries()) {
      const id = ids[slot]!, t = 1200 + death;
      expect(index.frame(t - 1)[id]!.hp).toBeLessThan(index.frame(1550)[id]!.hp);
      expect(index.frame(t)[id]).toBeUndefined();
      if (slot < 6) expect(index.frame(t)[ids[slot + 1]!]!.hp).toBeGreaterThan(0);
    }
  });

  it('has both squads aim and exchange normal attacks and skills at a contested Baron', () => {
    const tick = 1338 * 20, start = tick - 135, end = tick - 10;
    for (const t of [start, start + 60, end]) {
      const states = index.frame(t);
      const heroes = SEAT_IDS.map(id => states[index.heroes[id]]!);
      for (const [i, hero] of heroes.entries()) {
        expect(hero.x).toBeGreaterThanOrEqual(950);
        expect(hero.y).toBeGreaterThanOrEqual(950);
        expect(hero.x).toBeLessThanOrEqual(15050);
        expect(hero.y).toBeLessThanOrEqual(15050);
        for (const other of heroes.slice(i + 1)) expect(distance(hero, other)).toBeGreaterThan(650);
      }
    }
    for (const side of SIDES) {
      const casts = index.window(index.actions, start, end).filter(e => e.kind === 'cast')
        .filter(e => sideOf(e.seatId) === side && SEAT_IDS.includes(e.targetId as SeatId));
      expect(casts.filter(e => e.slot === 'AA').length).toBeGreaterThan(4);
      expect(casts.some(e => SKILL_SLOTS.some(s => s === e.slot))).toBe(true);
      for (const e of casts) {
        const frame = index.frame(e.tick), actor = frame[index.heroes[e.seatId]]!, target = frame[index.ids.get(e.targetId!)!]!;
        expect(actor.pose).toBe(e.slot === 'AA' ? 'attack' : 'cast');
        expect(angleError(actor.headingDeg, angleTo(actor, target))).toBeLessThan(1);
      }
    }
    const beat = FIRST_BLOOD - 18;
    expect(index.window(index.casts.B3, beat - 8, beat - 1)).toHaveLength(0);
    expect(index.window(index.actions, beat - 1, beat + 2).filter(e => e.kind === 'cast' && e.targetId === 'R3')).toHaveLength(1);
  });
});

it('values legacy inventory and prefers earned and attributed damage in new snapshots', () => {
  const base=index.stats.B1[0]!;
  const ids=Object.keys(index.stats) as SeatId[];
  expect(index.score(0).gold).toEqual({blue:2500,red:2500});
  const events=ids.map(seatId=>({...base,earned:undefined,seatId,tick:1200,gold:170,
    inventory:[{itemId:'sheen' as const,cooldownTicks:0},null,null,null,null,null]}));
  const old=new ReplayIndex({...replay,events});
  expect(old.score(1200).gold).toEqual({blue:5350,red:5350});
  const exact=new ReplayIndex({...replay,events:events.map(e=>({...e,earned:1800,damageDealt:640}))});
  expect(exact.score(1200).gold).toEqual({blue:9000,red:9000});
  expect(exact.damage(1200).estimated).toBe(false); expect(exact.damage(1200).rows.every(r=>r.n===640)).toBe(true);
});

it('awards MVP to a winning map seat and retains exact total damage at the final tick', () => {
  const end = replay.header.durationTicks;
  const stats = SEAT_IDS.map((seatId, i) => ({
    ...index.stats[seatId].at(-1)!,
    seatId,
    tick: end,
    earned: 1000 + i,
    damageDealt: 701 + i * 1234,
  }));
  const report = matchReport(
    new ReplayIndex({ ...replay, header: { ...replay.header, winner: 'red' }, events: stats }),
  );
  expect(report.rows.map((row) => row.damage)).toEqual(stats.map((s) => s.damageDealt));
  expect(report.mvp.id).toBe('R5');
  expect(report.estimated).toBe(false);
});
