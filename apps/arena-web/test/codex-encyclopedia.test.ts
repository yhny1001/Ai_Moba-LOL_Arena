import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMonsterRig } from '@arena/voxkit';
import { abilityArt, Icon, img, itemArt, spellNames } from '../src/hud/art.js';
import { bySeat, CATALOG, S16_CATALOG } from '../src/data/catalog.js';
import { BottomScoreboard, readHudSeat, skillArt } from '../src/hud/BottomScoreboard.js';
import { DraftStudioView } from '../src/views/DraftStudioView.js';
import { HeroDossier } from '../src/views/CodexEncyclopediaView.js';
import { createDemoReplay } from '../src/data/demo-replay.js';
import { announcementTrack } from '../src/hud/announcer.js';
import { matchReport, serializeMatchReportJson } from '../src/hud/matchReport.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { describe, expect, it, vi } from 'vitest';
import { CHAMPION_CLASS_COUNTS, ITEM_CATALOG, ITEM_IDS, KEYSTONE_CATALOG, LOL_S16_ITEM_IDS, PowerSpikeSchema, SEAT_IDS, SKILL_SLOTS, SummonerSpellSchema, defaultRunePage } from '@arena/protocol';
import type { ChampionClass, ItemId, ReplayHeader } from '@arena/protocol';
import { aggregateMeta, draftMatch, filterHeroes, loadMetaHistory, offlineHeroes, offlineMeta, recipeFor, replayMatch, sortMeta } from '../src/data/metaStats.js';
import { fullDraft } from '../src/data/draft.js';
import { batches, generations } from '../src/data/scrim-campaign.js';
import { ArenaClient, DEFAULT_SERVER } from '../src/services/arenaClient.js';
import type { HotfixMode, LiveData } from '../src/services/arenaClient.js';

describe('hero dossier index', () => {
  it('indexes all 64 heroes and combines class, spike and primitive predicates', () => {
    expect(filterHeroes(offlineHeroes, {})).toHaveLength(64);
    for (const [role, count] of Object.entries(CHAMPION_CLASS_COUNTS)) {
      const roleFilter = role as ChampionClass;
      expect(filterHeroes(offlineHeroes, { role: roleFilter })).toHaveLength(count);
      for (const spike of PowerSpikeSchema.options) for (const primitive of ['P17','P18','P19'] as const) {
        const expected = offlineHeroes.filter(h => h.class === role && h.powerSpike === spike &&
          (SKILL_SLOTS.some(slot => h.kit[slot].primitives.map(p => p.id).includes(primitive)) ||
          h.kit.passive.effect.kind === 'primitive' && h.kit.passive.effect.primitive.id === primitive));
        expect(filterHeroes(offlineHeroes, { role: roleFilter, spike, primitive })).toEqual(expected);
      }
    }
    expect((['P17','P18','P19'] as const).map(primitive => filterHeroes(offlineHeroes, { primitive }).length)).toEqual([5,13,11]);
  });
  it('matches Chinese names, titles, slugs and case-insensitive model IDs', () => {
    const hero = offlineHeroes[0]!;
    for (const query of [hero.name, hero.slug.toUpperCase(), hero.title, '  ' + hero.prototype.modelId.toUpperCase() + ' ']) {
      expect(filterHeroes(offlineHeroes, { query })).toEqual([hero]);
    }
    expect(filterHeroes(offlineHeroes, { query: 'missing-codex-hero' })).toEqual([]);
  });
  it('indexes passive primitive effects and retains the full ranked kit', () => {
    const onlyPassive = offlineHeroes.find(h => {
      const effect = h.kit.passive.effect;
      return effect.kind === 'primitive' && SKILL_SLOTS.every(s => !h.kit[s].primitives.some(p => p.id === effect.primitive.id));
    })!;
    const effect = onlyPassive.kit.passive.effect;
    expect(effect.kind).toBe('primitive');
    if (effect.kind === 'primitive') expect(filterHeroes(offlineHeroes, { primitive: effect.primitive.id })).toContain(onlyPassive);
    for (const h of offlineHeroes) {
      expect(new Set(h.skillOrder)).toEqual(new Set(['Q','W','E']));
      for (const s of SKILL_SLOTS) {
        expect(h.kit[s].cooldownTicksByRank).toHaveLength(s === 'R' ? 3 : 5);
        expect(h.kit[s].manaCostByRank).toHaveLength(h.kit[s].cooldownTicksByRank.length);
      }
    }
  });
});

describe('interactive item recipes', () => {
  it('traverses both directions for all 60 items and reconstructs every price down to the leaves', () => {
    expect(ITEM_IDS).toHaveLength(60);
    function total(id: ItemId, ancestors: ItemId[]): number {
      expect(ancestors).not.toContain(id);
      const item = ITEM_CATALOG[id], { buildsFrom, buildsInto, combineFee } = recipeFor(id);
      expect(buildsFrom.map(i => i.id)).toEqual(item.recipe);
      expect(buildsInto).toEqual(ITEM_IDS.filter(parent => ITEM_CATALOG[parent].recipe.includes(id)));
      expect(combineFee).toBe(item.gold - item.recipe.reduce((sum, part) => sum + ITEM_CATALOG[part].gold, 0));
      expect(combineFee).toBeGreaterThanOrEqual(0);
      return combineFee + buildsFrom.reduce((sum, part) => sum + total(part.id, [...ancestors,id]), 0);
    }
    for (const id of ITEM_IDS) expect(total(id, [])).toBe(ITEM_CATALOG[id].gold);
    expect(recipeFor('infinity_edge').combineFee).toBe(625);
    expect(recipeFor('bf_sword').buildsFrom.map(p => p.id)).toEqual(['long_sword','long_sword']);
    expect(recipeFor('bf_sword').combineFee).toBe(600);
    expect(recipeFor('amp_tome').buildsInto).toContain('deathcap');
  });
});

describe('S16 spectator catalog', () => {
  it('ships a distinct 64×64 PNG for each of the 169 item IDs', () => {
    expect(LOL_S16_ITEM_IDS).toHaveLength(169);
    const dir = new URL('../public/assets/items/', import.meta.url);
    const paths = LOL_S16_ITEM_IDS.map(id => img(itemArt(id)));
    expect(new Set(paths).size).toBe(169);
    expect(readdirSync(dir).filter(f => f.endsWith('.png')).sort()).toEqual(LOL_S16_ITEM_IDS.map(id => id + '.png').sort());
    const hashes = new Set<string>();
    for (const id of LOL_S16_ITEM_IDS) {
      const src = img(itemArt(id));
      expect(src).toBe('/assets/items/' + id + '.png');
      const png = readFileSync(new URL('../public' + src, import.meta.url));
      expect(png.subarray(0, 8).toString('hex'), id).toBe('89504e470d0a1a0a');
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], id).toEqual([64, 64]);
      hashes.add(createHash('sha256').update(png).digest('hex'));
    }
    expect(hashes.size).toBe(169);
  });

  it('ships official 64x64 Riot icons for all 9 summoner spells and all 166 S16 champions (P/Q/W/E/R)', () => {
    for (const name of new Set(Object.values(skillArt))) {
      const src = img(name);
      expect(src).toBe('/assets/icons/' + name + '.png');
      expect(existsSync(new URL('../public' + src, import.meta.url)), name).toBe(true);
    }
    expect(spellNames.ghost).toBe('疾跑');
    const spellHashes = new Set<string>();
    for (const spell of SummonerSpellSchema.options) {
      const name = 'spell_' + spell;
      const src = img(name);
      expect(src).toBe('/assets/icons/' + name + '.png');
      const png = readFileSync(new URL('../public' + src, import.meta.url));
      expect(png.subarray(0, 8).toString('hex'), name).toBe('89504e470d0a1a0a');
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], name).toEqual([64, 64]);
      spellHashes.add(createHash('sha256').update(png).digest('hex'));
      const html = renderToStaticMarkup(createElement(Icon, { name }));
      expect(html).toContain(src);
      expect(html).toContain('aria-label="' + spellNames[spell] + '"');
    }
    expect(spellHashes.size).toBe(SummonerSpellSchema.options.length);

    const abilityDir = new URL('../public/assets/abilities/', import.meta.url);
    const expectedAbilities = S16_CATALOG.flatMap(hero => (['P', ...SKILL_SLOTS] as const).map(slot => `${hero.slug}_${slot}.png`));
    expect(readdirSync(abilityDir).filter(f => f.endsWith('.png')).sort()).toEqual(expectedAbilities.sort());
    for (const hero of S16_CATALOG) {
      for (const slot of ['P', ...SKILL_SLOTS] as const) {
        const src = img(abilityArt(hero.slug, slot));
        expect(src).toBe(`/assets/abilities/${hero.slug}_${slot}.png`);
        const png = readFileSync(new URL('../public' + src, import.meta.url));
        expect(png.subarray(0, 8).toString('hex'), src).toBe('89504e470d0a1a0a');
        expect([png.readUInt32BE(16), png.readUInt32BE(20)], src).toEqual([64, 64]);
      }
    }

    const html = renderToStaticMarkup(createElement(Icon, { name: 'obj_voidgrubs' }));
    expect(html).toContain('/assets/icons/obj_herald.png');
    expect(html).toContain('aria-label="虚空巢虫"');
    expect(existsSync(new URL('../public' + img('obj_voidgrubs'), import.meta.url))).toBe(true);
  });

  it.each([['shen', 'E', 'taunt', '嘲讽'], ['galio', 'W', 'taunt', '嘲讽'], ['lulu', 'W', 'polymorph', '变形'],
    ['skarner', 'R', 'suppress', '压制']] as const)('displays the recorded control for %s %s', (slug, slot, kind, label) => {
    const hero = S16_CATALOG.find(h => h.slug === slug)!;
    const controls = hero.kit[slot].primitives.map(p => 'control' in p ? p.control?.kind :
      'controlKind' in p ? p.controlKind : 'effect' in p ? p.effect.kind : undefined);
    expect(controls).toContain(kind);
    expect(renderToStaticMarkup(createElement(HeroDossier, { hero }))).toMatch(new RegExp(label + ' [\\d.]+ 秒[^<]*</summary>'));
  });

  it('shows the drafted keystone and the per-seat playbook fallback in the HUD and recorded draft', () => {
    const original = fullDraft(1);
    const draft = { ...original, assignments: { ...original.assignments,
      B1: { ...original.assignments.B1, keystone: 'conqueror' as const, runes: defaultRunePage('conqueror', 'top') } } };
    const replay = createDemoReplay(draft, 1, { durationTicks: 200 });
    const blue = replay.header.playbooks.blue;
    // Unparsed archived playbooks may still carry the removed phase_rush id.
    const legacyPhaseRush = 'phase_rush' as unknown as 'stormraiders_surge';
    const playbooks = { ...replay.header.playbooks, blue: { ...blue, seatDirectives: {
      ...blue.seatDirectives, B1: { ...blue.seatDirectives.B1!, keystone: 'guardian' as const },
      B2: { ...blue.seatDirectives.B2!, keystone: legacyPhaseRush },
    } } };
    const index = new ReplayIndex({ ...replay, header: { ...replay.header, playbooks } });
    const seats = bySeat(id => readHudSeat(index, id, CATALOG.find(h => h.slug === draft.assignments[id].championId)!,
      undefined, [0, 0, 0], 0));
    expect([seats.B1.keystone, seats.B2.keystone, seats.R1.keystone]).toEqual(['conqueror', 'stormraiders_surge', undefined]);
    expect([seats.B1.secondaryTree, seats.B2.secondaryTree]).toEqual(['resolve', undefined]);
    const board = (mode: 'equipment' | 'detail') => renderToStaticMarkup(createElement(BottomScoreboard, {
      seats, tags: { blue: 'Blue', red: 'Red' }, selection: { seat: 'B1', view: mode }, choose: vi.fn(), mode,
      setMode: vi.fn(), collapsed: false, toggleCollapse: vi.fn(), children: null,
    }));
    expect(board('detail')).toContain('title="' + KEYSTONE_CATALOG.conqueror.nameZh + ' · ' + KEYSTONE_CATALOG.conqueror.summary);
    expect(board('detail')).toContain('title="副系 · 坚决">坚决</small>');
    expect(board('equipment')).toMatch(new RegExp('class="board-identity" title="[^"]*' + KEYSTONE_CATALOG.stormraiders_surge.nameZh));
    const cards = renderToStaticMarkup(createElement(DraftStudioView, {
      catalog: CATALOG, live: true, launch: vi.fn(), remember: vi.fn(), archive: {}, cursor: { game: 1, selections: [] },
      series: { id: 's16-keys', games: [{ gameNumber: 1, winner: 'blue', matchId: 's16-game', draft, playbooks }] },
    }));
    for (const key of ['conqueror', 'stormraiders_surge'] as const) expect(cards).toContain('>' + KEYSTONE_CATALOG[key].nameZh + '</small>');
    expect(cards).toContain('>坚决</small>');
    expect(cards).not.toContain('>' + KEYSTONE_CATALOG.guardian.nameZh + '</small>');
  });

  it('renders, announces and counts a voidgrubs brood as a single epic kill', () => {
    const rig = createMonsterRig('voidgrubs');
    expect(rig.root.name).toBe('voidgrubs');
    rig.dispose();
    const replay = createDemoReplay(fullDraft(1), 1, { durationTicks: 6400 });
    const event = { tick: 6100, kind: 'epic_objective', monster: 'voidgrubs', position: { x: 4400, y: 4000 },
      slayer: 'B2', creditedSide: 'blue', stolen: false } as const;
    const track = announcementTrack({ header: replay.header, events: [event, { ...event, tick: 6200, stolen: true }] });
    expect(track).toMatchObject([{ tag: 'VOIDGRUBS SLAIN', title: '虚空巢虫', icon: 'obj_herald' },
      { tag: 'OBJECTIVE STOLEN', title: '抢虚空巢虫' }]);
    const report = matchReport(new ReplayIndex({ ...replay, events: [...replay.events, event].sort((a, b) => a.tick - b.tick) }));
    expect([report.epics.blue.voidgrubs, report.epics.red.voidgrubs]).toEqual([1, 0]);
    expect(JSON.parse(serializeMatchReportJson(report, replay)).score.blue.voidgrubs).toBe(1);
  });
});

describe('multi-season hero statistics', () => {
  it('pools wins, bans and real kill events across seasons, retaining unknown KDA and unique match counts', () => {
    const draft = fullDraft(1), blue = draft.assignments.B1.championId, red = draft.assignments.R1.championId;
    const header = { matchId: 'season-1', winner: 'blue', draft } as ReplayHeader;
    const game = replayMatch(header, [{ killer: 'B1', victim: 'R1', assists: ['B2'] },
      { killer: null, victim: 'B1', assists: [] }]);
    const games = [game, draftMatch('season-1', draft, 'blue'), draftMatch('season-2', draft, 'red')];
    const stats = aggregateMeta(offlineHeroes, games);
    expect(stats).toMatchObject({ games: 2, draftGames: 2, replayGames: 1 });
    expect(stats.rows.find(r => r.hero === blue)).toMatchObject({ picks: 2, bans: 0, wins: 1, losses: 1, presence: 100, winrate: 50, kills: 1, deaths: 1, assists: 0, kda: 1, kdaGames: 1 });
    expect(stats.rows.find(r => r.hero === red)?.kda).toBe(0);
    expect(stats.rows.find(r => r.hero === draft.assignments.B2.championId)).toMatchObject({ assists: 1, deaths: 0, kda: 1 });
    expect(stats.rows.find(r => r.hero === draft.selections[0]!.championId)).toMatchObject({ bans: 2, picks: 0, winrate: null, kda: null, presence: 100 });
  });
  it('counts published scrim batches once and uses representative drafts to enrich existing appearances', () => {
    const batch = batches[0]!, example = draftMatch(batch.matchIds[0]!, fullDraft(1), 'red');
    const stats = aggregateMeta(offlineHeroes, [example], [batch, batch]);
    expect(stats.games).toBe(batch.matchIds.length);
    expect(stats.draftGames).toBe(1);
    expect(stats.rows.reduce((n, r) => n + r.picks, 0)).toBe(batch.matchIds.length * 10);
    expect(stats.rows.reduce((n, r) => n + r.wins, 0)).toBe(batch.matchIds.length * 5);
    for (const row of stats.rows) {
      const proficiency = SEAT_IDS.flatMap(id => batch.seats[id].heroProficiency.filter(h => h.championId === row.hero));
      expect(row.picks).toBe(proficiency.reduce((n, h) => n + h.games, 0));
      expect(row.wins).toBe(proficiency.reduce((n, h) => n + h.wins, 0));
    }
    expect(aggregateMeta(offlineHeroes, [], [batch]).rows[0]!.presence).toBeNull();
  });
  it('ranks the bundled Worlds archive by each requested metric', () => {
    expect(offlineMeta).toMatchObject({ games: 36, draftGames: 36, replayGames: 4 });
    expect(offlineMeta.rows.reduce((n, r) => n + r.bans, 0)).toBe(360);
    for (const key of ['presence','winrate','picks','bans'] as const) {
      const sorted = sortMeta(offlineMeta.rows, key).map(r => r[key] ?? -1);
      expect(sorted).toEqual([...sorted].sort((a,b) => b-a));
    }
  });
  it('loads older series and campaigns, preserving completed drafts when a replay is unavailable', async () => {
    const client = new ArenaClient(DEFAULT_SERVER), draft = fullDraft(1);
    const first = { matchId: 's1-game', winner: 'blue' as const, gameNumber: 1, draft };
    const live: LiveData = { catalog: offlineHeroes, series: { id: 's1', games: [first] },
      campaigns: [{ id: 'camp', currentGeneration: 1 }], competitions: [{ id: 's1' }, { id: 's2' }, { id: 'pending', running: true }] };
    vi.spyOn(client, 'campaign').mockResolvedValue({ id: 'camp', provider: 'stub', currentGeneration: 1, generations: [generations[1]!] });
    vi.spyOn(client, 'series').mockResolvedValue({ id: 's2', games: [{ ...first, matchId: 's2-game' }] });
    vi.spyOn(client, 'matchStats').mockRejectedValue(Error('missing'));
    const stats = await loadMetaHistory(client, live, new AbortController().signal);
    expect(stats.games).toBe(2 + generations[1]!.evaluation!.matchIds.length);
    expect(stats.draftGames).toBe(2);
    expect(stats.missing).toEqual(['s1-game','s2-game']);
    expect(client.series).toHaveBeenCalledTimes(1);
    expect(client.campaign).toHaveBeenCalledTimes(1);
  });
});

describe('configurator API contracts', () => {
  const response = (data: unknown) => Promise.resolve(Response.json(data));
  it('gets usage without a request body and preserves seat and coach counters', async () => {
    const usage = { provider: 'external_api', requests: 4, tokens: 100, usageBySlot: { B1: { requests: 3, tokens: 70 }, blue_coach: { requests: 1, tokens: 30 } } };
    const fetcher = vi.fn<typeof fetch>().mockImplementation(() => response(usage));
    expect(await new ArenaClient(DEFAULT_SERVER, fetcher).usage()).toEqual(usage);
    expect(fetcher).toHaveBeenCalledWith(DEFAULT_SERVER + '/api/usage', expect.objectContaining({ method: 'GET', body: undefined }));
  });
  it.each([0,12000,24000])('creates a configured campaign then runs the accepted ID with maxTicks=%i', async maxTicks => {
    const fetcher = vi.fn<typeof fetch>().mockImplementationOnce(() => response({ id: 'accepted' })).mockImplementationOnce(() => response({ status: 'running' }));
    const config = { id: 'requested', gamesPerGeneration: 8, maxTicks, templates: { blue: 'pro_tactician', red: 'rookie_brawler' } as const,
      recordRepresentativeReplay: false, seed: 0 };
    expect(await new ArenaClient(DEFAULT_SERVER, fetcher).launchCampaign(config)).toBe('accepted');
    expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method, JSON.parse(String(init?.body))])).toEqual([
      [DEFAULT_SERVER + '/api/campaigns', 'POST', { ...config, provider: 'stub' }],
      [DEFAULT_SERVER + '/api/campaigns/accepted/run', 'POST', { generations: 1 }],
    ]);
  });
  it.each<HotfixMode>(['off','loser','both'])('formats async BO5 flags and optional seeds for %s', async interGameHotfix => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(() => response({ status: 'running', seriesId: 's1' }));
    const config = { campaignId: 'spring', generation: 0, interGameHotfix, alternateSides: false, fearlessDraft: false,
      ...(interGameHotfix === 'both' && { seed: 0 }) };
    expect(await new ArenaClient(DEFAULT_SERVER, fetcher).launchSeries(config)).toBe('s1');
    const [url, init] = fetcher.mock.calls[0]!;
    expect([url, init?.method, JSON.parse(String(init?.body))]).toEqual([DEFAULT_SERVER + '/api/series', 'POST',
      { ...config, provider: 'stub', async: true, interGameHotfix: interGameHotfix === 'off' ? false : interGameHotfix }]);
  });
  it('reports partial campaign creation without retrying a write', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementationOnce(() => response({ id: 'new-camp' }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }));
    await expect(new ArenaClient(DEFAULT_SERVER, fetcher).launchCampaign({ id: 'new-camp', maxTicks: 0, gamesPerGeneration: 1,
      recordRepresentativeReplay: true, templates: { blue: 'v0_starter', red: 'v0_starter' } })).rejects.toThrow('new-camp 已创建');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
