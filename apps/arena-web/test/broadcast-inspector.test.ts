import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { InstancedMesh, Matrix4 } from 'three';
import type { MatchReplayPackage } from '@arena/protocol';
import { bySeat, CATALOG, S16_CATALOG } from '../src/data/catalog.js';
import { createDemoReplay } from '../src/data/demo-replay.js';
import { generations, snapshot } from '../src/data/scrim-campaign.js';
import { tournamentName } from '../src/data/teams.js';
import { ArenaClient, type Campaign, type Game } from '../src/services/arenaClient.js';
import { moduleBadges, readSeatCode, resolveSeatCode } from '../src/hud/CodeCausalDrawer.js';
import { CodeReader } from '../src/hud/CodeReader.js';
import { Icon } from '../src/hud/art.js';
import { highlightLabel, highlightTitle } from '../src/hud/BroadcastHud.js';
import { commentaryTrack, shutdownBadge } from '../src/hud/commentary.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { TacticalCommsFx } from '../src/stage/effects.js';
import { world } from '../src/stage/island.js';
import { HeroDossier } from '../src/views/CodexEncyclopediaView.js';

const replay = createDemoReplay();
const sides = { blue: 'red', red: 'blue' } as const;
const campaign: Campaign = { id: 'cup-lab', provider: 'stub', currentGeneration: 8, generations };
const base = snapshot(7, 'R3');
const fix = { ...base, version: 'hf-01', summary: '调整进场时机' };
const game: Game = { matchId: 'cup-2', gameNumber: 2, winner: 'blue', sides, draft: replay.header.draft,
  source: { campaignId: campaign.id, generation: 7, trainingSeats: { B3: 'R3' } }, hotfixes: { R3: fix } };

describe('broadcast workspace provenance', () => {
  it('opens the recorded game workspace instead of a stale training snapshot after swapping sides', async () => {
    const roster = { ...replay.header.roster, B3: { ...replay.header.roster.B3, workspaceVersion: fix.version } };
    const archived = { ...game, hotfixes: undefined, archiveSeries: 'cup' };
    const context = resolveSeatCode('B3', roster, sides, [archived], game.matchId, campaign);
    const fetcher = vi.fn(async () => Response.json(fix));
    const client = new ArenaClient('http://localhost', fetcher);
    expect(await readSeatCode(client, context, fix.version, 'B3')).toEqual(fix);
    expect(fetcher).toHaveBeenCalledWith('http://localhost/api/series/cup/games/2/seats/R3', expect.anything());
    await expect(readSeatCode(client, context, 'wrong-version', 'B3')).rejects.toThrow('版本不一致');
    client.dispose();
  });

  it('uses the original squad seat for the patch and retrieves its exact training snapshot', async () => {
    const roster = { ...replay.header.roster, B3: { ...replay.header.roster.B3, workspaceVersion: fix.version } };
    const context = resolveSeatCode('B3', roster, sides, [game], game.matchId, campaign);
    expect(context).toMatchObject({ trainingSeat: 'R3', hotfix: fix, activeFix: fix,
      base: { campaignId: campaign.id, seat: 'R3', generation: 7 } });
    expect(resolveSeatCode('R3', roster, sides, [game], game.matchId, campaign).hotfix).toBeUndefined();
    const fetcher = vi.fn(async () => Response.json(base)), client = new ArenaClient('http://localhost', fetcher);
    expect(await readSeatCode(client, context, fix.version, 'B3')).toEqual(base);
    expect(fetcher).toHaveBeenCalledWith('http://localhost/api/campaigns/cup-lab/generations/7/seats/R3', expect.anything());
    const later = { ...game, gameNumber: 4, matchId: 'cup-4', hotfixes: {} };
    const carried = resolveSeatCode('B3', roster, sides, [game, later], later.matchId, campaign);
    expect(carried.activeFix).toBe(fix);
    expect(carried.hotfix).toBeUndefined();
    expect(await readSeatCode(undefined, context, base.version, 'B3')).toEqual(base);
    client.dispose();
  });

  it('derives missing hotfix badges from reachable files and respects published diagnostics', () => {
    const files = { 'index.js': "require('./base')", 'base.js': "require('./heroes/ash_marshal')",
      'heroes/ash_marshal.js': '', 'heroes/snow_courier.js': '' };
    expect(moduleBadges({ files }, 'ash_marshal')).toEqual({ count: 3, strategy: 'heroes/ash_marshal.js' });
    expect(moduleBadges({ files }, 'snow_courier')).toEqual({ count: 3, strategy: '通用策略' });
    expect(moduleBadges({ files, activeModuleCount: 2, specialistChampions: [] }, 'ash_marshal'))
      .toEqual({ count: 2, strategy: '通用策略' });
  });
});

it('formats highlight jumps with exact time and seats, and announces all positive bounties', () => {
  expect(highlightLabel({ ...replay.highlights[0]!, tick: 1240, kind: 'ace', focusSeats: ['R1','B2'] }))
    .toBe('01:02 · 团灭 · R1 / B2');
  const kill = replay.events.find(e => e.kind === 'kill')!;
  const index = new ReplayIndex({ ...replay, events: [
    { ...kill, killer: 'R3', victim: 'B1', streak: 4, tick: 20, bountyGold: 300 },
    { ...kill, killer: 'B2', victim: 'R3', tick: 400, bountyGold: 450 },
  ] });
  expect(shutdownBadge(0)).toBeUndefined();
  expect(shutdownBadge(300)).toBe('赏金 +300g');
  expect(shutdownBadge(450)).toBe('赏金 +450g');
  expect(commentaryTrack(index)[0]?.line).toContain('300 金赏金');
  expect(commentaryTrack(index)[1]?.line).toContain('终结对手的 4 连杀');
  expect(commentaryTrack(index)[1]).toMatchObject({ label: '赏金终结', line: expect.stringContaining('450 金赏金') });
});

it.each([['heal', '治疗'], ['barrier', '屏障'], ['exhaust', '虚弱']])('renders the %s spell as a painted icon image', (spell, name) => {
  const badge = renderToStaticMarkup(createElement(Icon, { name: 'spell_' + spell, size: 22 }));
  expect(badge).toContain('aria-label="' + name + '"');
  expect(badge).toContain('/assets/icons/spell_' + spell + '.png');
});

it('renders empowerment on the moving owner and the control field at the recorded center until despawn', () => {
  const owner = replay.entities.find(e => e.kind === 'hero' && e.seatId === 'B1')!;
  const center = { x: 9500, y: 10500 }, position = { x: 5000, y: 6000 };
  const field = { kind: 'skillshot', owner: 'B1', geometry: { shape: 'circle', center, radius: 800 } };
  // Feed future wire records directly to the renderer while this branch still has the original protocol enum.
  const entities: MatchReplayPackage['entities'] = JSON.parse(JSON.stringify([owner,
    { ...field, id: 'buff', primitiveId: 'P18' }, { ...field, id: 'zone', primitiveId: 'P19' }]));
  const index = new ReplayIndex({ ...replay, entities, events: [] });
  const fx = new TacticalCommsFx(), champions = bySeat(() => CATALOG[0]!);
  const mesh = (shape: string) => fx.root.children.find((o): o is InstancedMesh =>
    o instanceof InstancedMesh && o.geometry.type === shape)!;
  const state = { ...new ReplayIndex(replay).frame(0).find(Boolean)!, ...position, shield: 0, pose: 'idle' as const };
  try {
    for (const tick of [1, 99, 30]) {
      fx.update(index, tick, [{ ...state, x: position.x + tick }, state, state], champions, [], []);
      expect(mesh('OctahedronGeometry').count).toBe(4);
      expect(mesh('CylinderGeometry').count).toBe(0);
      expect((fx.root.getObjectByName('factionRing') as InstancedMesh).count).toBe(1);
      const matrix = new Matrix4();
      mesh('TorusGeometry').getMatrixAt(0, matrix);
      expect(matrix.elements[12]).toBeCloseTo(world({ ...position, x: position.x + tick }).x);
      mesh('CircleGeometry').getMatrixAt(0, matrix);
      expect(matrix.elements[12]).toBeCloseTo(world(center).x);
    }
    fx.update(index, 100, [state], champions, [], []);
    expect(fx.root.children.every(o => o instanceof InstancedMesh && o.count === 0)).toBe(true);
  } finally { fx.dispose(); }
});

it('resolves S16 tournament titles, voidgrub highlight labels, grouped 41-file code tabs, and 2x LoL moveSpeed display', () => {
  expect(tournamentName('worlds-s16-s1')).toBe('Worlds S1 · 正式赛季');
  expect(tournamentName('worlds-s16-s1-bo5-01')).toBe('Worlds S1 · 第 1 轮 BO5');
  expect(tournamentName('worlds-s16-s1-gen0-showcase-bo1-opener')).toBe('Worlds S1 · 正式单场 (opener)');
  expect(tournamentName('worlds-s16-s1-gen2-showcase-bo1-clash')).toBe('Worlds S1G2 · 正式单场 (clash)');
  expect(tournamentName('worlds-s16-v10-hybrid-1bo5-bo5-01')).toBe('Worlds S16 · V10 第 1 轮 BO5');
  expect(tournamentName('worlds-s16-v10-hybrid-1bo5')).toBe('Worlds S16 · V10 进化训练营');
  expect(tournamentName('worlds-s16-v8-hybrid-5bo5-gen5-showcase-bo1-opus-scrimlab-r1')).toBe('Worlds S16 · V8G5 表演赛 (scrimlab-r1)');
  expect(tournamentName('worlds-custom-scrim')).toBe('worlds-custom-scrim');

  const grubEvent = {
    tick: 11336,
    kind: 'epic_objective' as const,
    monster: 'voidgrubs' as const,
    position: { x: 4400, y: 4000 },
    slayer: 'B2' as const,
    creditedSide: 'blue' as const,
    stolen: false,
  };
  const idx = new ReplayIndex({ ...replay, events: [...replay.events, grubEvent].sort((a, b) => a.tick - b.tick) });
  const grubMarker = { ...replay.highlights[0]!, tick: 11336, kind: 'dragon' as const, focusSeats: ['B2' as const] };
  expect(highlightTitle(grubMarker, idx)).toBe('虚空巢虫');
  expect(highlightLabel(grubMarker, idx)).toContain('虚空巢虫 · B2');

  const largeFiles: Record<string, string> = {};
  for (const core of ['index.js', 'base.js', 'lane-safety.js', 'tower-safety.js', 'shop.js', 'recall.js', 'survival.js', 'vision.js', 'macro.js', 'teamfight.js', 'jungle.js']) {
    largeFiles[core] = `// ${core}`;
  }
  largeFiles['heroes/ahri.js'] = '// ahri';
  largeFiles['archetypes/control_orb.js'] = '// orb';
  const readerHtml = renderToStaticMarkup(createElement(CodeReader, {
    snapshot: { ...base, files: largeFiles, changedFiles: [] },
    initial: 'base.js',
    featuredFile: 'heroes/ahri.js',
  }));
  expect(readerHtml).toContain('核心模块');
  expect(readerHtml).toContain('英雄专精');
  expect(readerHtml).toContain('流派模板');
  expect(readerHtml).toContain('title="heroes/ahri.js"');
  expect(readerHtml).toContain('★ ahri.js');

  const darius = S16_CATALOG.find(h => h.slug === 'darius')!;
  const dossierHtml = renderToStaticMarkup(createElement(HeroDossier, { hero: darius }));
  expect(dossierHtml).toContain('移速 MS</small><b>340</b>');
});
