import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOL_CATALOG, appendCompletedGameToFearlessHistory, createDraftState, getCurrentDraftStep, recommendRunePage, requireLolChampion } from '@arena/hero-catalog';
import {
  CoachPlaybookSchema, DRAFT_STEPS, LockedDraftSchema, SEAT_IDS, SeatAssignmentSchema, draftStepsFor, isLegalRunePage, roleOf, seatsForSide, sideOf,
} from '@arena/protocol';
import type { SeatId, Side } from '@arena/protocol';
import { createRiftSimulator } from '@arena/rift-sim';
import { createDefaultPlaybook } from '@arena/sandbox';
import { StubEvolutionProvider, draftGame } from '../src/index.js';
import { bySeat } from '../src/common.js';
import type { BpMode } from '../src/index.js';
import {
  buildCompactChampionIndex,
  createEmptyCoachMemory,
  createHttpWarRoomClient,
  formatCoachDebriefForSeat,
  formatCodeReviewForSeat,
  runHeadCoachCodeReview,
  runPostBo5CoachDebrief,
  runPreDraftCoinTossAndSelection,
  runWarRoomDraft,
  summarizeDossier,
  summarizeMemory,
} from '../src/bp-war-room.js';
import type { SeatDraftDossier, WarRoomChatClient } from '../src/bp-war-room.js';

function makeDossiers(side: Side): SeatDraftDossier[] {
  return seatsForSide(side).map((seatId) => ({
    seatId,
    role: roleOf(seatId),
    displayName: `${side.toUpperCase()}-${seatId}`,
    modelId: 'test/deepseek-v4.1-flash',
    specialists: roleOf(seatId) === 'top' ? ['gragas', 'aatrox'] : roleOf(seatId) === 'mid' ? ['gragas', 'orianna'] : ['thresh'],
    topChampions: [{ championId: 'gragas', games: 3, wins: 2 }],
  }));
}

const macroReviewEvidence = ['兵线到塔和塔锁转移','两路接线者','放弃资源后的交换','同时持有增益','清眼后是否暴露','目击记录与再抓时机','大招交出与重新进场','侧口掩护与停打时机','合法锚点与实际到达','打断后重按的时间和位移'];

describe('6-person BP War Room & Head Coach Debrief', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('refuses real war-room model calls when ARENA_OFFLINE=1', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async () => { calls++; return new Response(null, { status: 500 }); });
    const client = createHttpWarRoomClient({
      bindings: { R1: { model: 'z-ai/glm-5.4', baseUrl: 'https://r1.invalid/v1', apiKeyEnv: 'TEST_WAR_ROOM_KEY', stream: true } },
    });
    vi.stubEnv('TEST_WAR_ROOM_KEY', 'fixture-value');
    vi.stubEnv('ARENA_OFFLINE', '1');
    await expect(client.complete({ slot: 'R1', side: 'red', speaker: 'R1', operation: 'bp_discuss', messages: [{ role: 'user', content: 'test' }] }))
      .rejects.toThrow(/ARENA_OFFLINE=1 blocked war-room model API/);
    expect(calls).toBe(0);
  });

  it('builds a compact 166-champion index with flex markers', () => {
    const idx = buildCompactChampionIndex(LOL_CATALOG);
    const lines = idx.split('\n');
    expect(lines.length).toBe(LOL_CATALOG.length);
    expect(idx).toContain('gragas:');
    expect(idx).toContain('skarner:');
    expect(idx).toContain('*'); // flex marker present
  });

  it('runs coach_only with no player calls, preserving intermission, all 20 fearless decisions and both playbooks', async () => {
    const mode: BpMode = 'coach_only';
    const stub = new StubEvolutionProvider({ catalog: LOL_CATALOG });
    const coaches = { blue: stub, red: stub };
    const g1 = await draftGame(LOL_CATALOG, coaches, { gameNumber: 1, seed: 17, reports: [] });
    const history = appendCompletedGameToFearlessHistory([], g1.draft);
    const input = { gameNumber: 2, seed: 19, reports: [] };
    const expected = await draftGame(LOL_CATALOG, coaches, input, history);
    const calls: Array<{ operation: string; slot: string }> = [];
    const seenDossiers: string[] = [];
    let step = 0;
    const client: WarRoomChatClient = {
      async complete({ slot, side, operation, messages }) {
        calls.push({ slot, operation });
        let reply: object = {};
        if (operation === 'bp_decide') {
          const { championId } = expected.draft.selections[step++]!;
          seenDossiers.push(messages[0]!.content);
          reply = { championId };
        } else if (operation === 'bp_lock') {
          const seats = seatsForSide(side);
          reply = {
            seatAssignments: Object.fromEntries(seats.map(s => [s, expected.draft.assignments[s].championId])),
            loadouts: Object.fromEntries(seats.map(s => [s, expected.draft.assignments[s]])),
            playbook: expected.playbooks[side],
          };
        }
        return { content: JSON.stringify(reply), model: 'local-test', baseUrl: '', usedFallback: false, latencyMs: 0 };
      },
    };
    const { draft, playbooks, voiceRoomLog } = await runWarRoomDraft({
      mode, catalog: LOL_CATALOG, client, fallbackCoaches: coaches, input, history,
      dossiers: { blue: makeDossiers('blue'), red: makeDossiers('red') },
      coachSlots: { blue: 'coach:chn', red: 'coach:usa' }, squadNames: { blue: 'CHN', red: 'USA' },
      playerSlots: Object.fromEntries(SEAT_IDS.map(s => [s, s])) as Record<SeatId, string>,
      priorSeriesSummary: 'G1 completed', playerConfirmLoadout: true,
    });
    for (const op of ['bp_wish', 'bp_discuss', 'bp_clash', 'bp_loadout_confirm']) {
      expect(calls.filter(c => c.operation === op)).toHaveLength(0);
    }
    for (const slot of ['coach:chn', 'coach:usa']) {
      expect(calls.filter(c => c.slot === slot).map(c => c.operation)).toEqual([
        'bp_intermission', ...Array<string>(10).fill('bp_decide'), 'bp_lock',
      ]);
    }
    expect(voiceRoomLog.summary).toMatchObject({ totalCalls: 24, totalClashes: 0, fallbackTurns: 0 });
    expect(voiceRoomLog.wishlists).toEqual({ blue: [], red: [] });
    expect(voiceRoomLog.turns.every(t => !t.huddleTrigger && !t.clashes.length && !t.pitches.length)).toBe(true);
    expect(seenDossiers.every(text => text.includes('专精=[gragas,aatrox]') && text.includes('gragas:2W/3G'))).toBe(true);
    expect(draft.selections).toMatchObject(DRAFT_STEPS);
    expect(LockedDraftSchema.parse(draft).selections).toEqual(expected.draft.selections);
    for (const side of ['blue', 'red'] as const) {
      expect(voiceRoomLog.distributions[side]).toMatchObject({ fallbackUsed: false, playerTweaks: [] });
      expect(CoachPlaybookSchema.parse(playbooks[side]).priorityTargets).toEqual(expected.playbooks[side].priorityTargets);
    }
  });

  it('runs a strict 20-step War Room BP with disagreement clash, flex resolution, fog isolation, and real rift-sim loadouts', async () => {
    const stub = new StubEvolutionProvider({ catalog: LOL_CATALOG });
    const bluePicksOrder = ['gragas', 'lee_sin', 'orianna', 'caitlyn', 'thresh'];
    const redPicksOrder = ['aatrox', 'skarner', 'ahri', 'jinx', 'lulu'];
    const blueBansOrder = ['darius', 'yasuo', 'zed', 'vayne', 'pyke'];
    const redBansOrder = ['malphite', 'lux', 'jayce', 'ezreal', 'nautilus'];
    let bPick = 0, rPick = 0, bBan = 0, rBan = 0;
    let injectedIllegalOnce = false;
    const redSeenPrompts: string[] = [];
    const tacticalPrompts: Array<{ side: Side; speaker: string; operation: string; text: string }> = [];

    const mockClient: WarRoomChatClient = {
      async complete({ side, speaker, operation, messages }) {
        const lastMsg = messages.at(-1)?.content ?? '';
        tacticalPrompts.push({ side, speaker, operation, text: lastMsg });
        if (side === 'red') redSeenPrompts.push(messages.map((m) => m.content).join('\n'));

        if (operation === 'bp_wish') {
          const isBlueTop = speaker === 'B1';
          return {
            content: JSON.stringify({
              wantPicks: isBlueTop ? ['gragas', 'aatrox'] : ['orianna'],
              wantBans: ['darius'],
              flexOffers: ['gragas'],
              resourceDemand: isBlueTop ? 'strong_side' : 'weak_side_ok',
              pitch: isBlueTop ? 'BLUE_SECRET_PHRASE_42 我要酒桶打上路压制！' : '听主教练安排。',
            }),
            model: 'mock/deepseek-v4.1-flash',
            baseUrl: 'https://openrouter.ai/api/v1',
            usedFallback: false,
            latencyMs: 12,
            totalTokens: 120,
            costUsd: 0.0001,
          };
        }

        if (operation === 'bp_discuss') {
          if (side === 'blue' && speaker === 'B1') {
            return {
              content: JSON.stringify({
                stance: 'flex_claim',
                championId: 'gragas',
                flexRoles: ['top', 'mid'],
                reason: '先抢酒桶当摇摆位，我想拿去打上路！',
              }),
              model: 'mock/b1',
              baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
              usedFallback: false,
              latencyMs: 10,
              totalTokens: 100,
              costUsd: 0,
            };
          }
          if (side === 'blue' && speaker === 'B3') {
            return {
              content: JSON.stringify({
                stance: 'object',
                championId: 'orianna',
                flexRoles: ['mid', 'top'],
                reason: '反对直接锁死上路酒桶，如果对面拿刺客我中单也要酒桶摇摆！',
              }),
              model: 'mock/b3',
              baseUrl: 'https://openrouter.ai/api/v1',
              usedFallback: false,
              latencyMs: 10,
              totalTokens: 100,
              costUsd: 0.0002,
            };
          }
          return {
            content: JSON.stringify({ speak: false }),
            model: 'mock/player',
            baseUrl: 'https://openrouter.ai/api/v1',
            usedFallback: false,
            latencyMs: 8,
            totalTokens: 80,
            costUsd: 0.0001,
          };
        }

        if (operation === 'bp_clash') {
          return {
            content: JSON.stringify({
              stance: speaker === 'B1' ? 'compromise' : 'insist',
              championId: 'gragas',
              message: speaker === 'B1' ? '行，先当上中摇摆，10人亮完听教练分！' : '同意先摇摆，等对面中单亮了再定。',
            }),
            model: 'mock/clash',
            baseUrl: 'https://openrouter.ai/api/v1',
            usedFallback: false,
            latencyMs: 9,
            totalTokens: 90,
            costUsd: 0.0001,
          };
        }

        if (operation === 'bp_decide') {
          // Test in-thread illegal slug repair on Blue's first ban!
          if (side === 'blue' && bBan === 0 && !injectedIllegalOnce) {
            injectedIllegalOnce = true;
            return {
              content: JSON.stringify({ championId: 'not_a_real_champion', coachCall: '误报测试' }),
              model: 'mock/coach-blue',
              baseUrl: 'https://openrouter.ai/api/v1',
              usedFallback: false,
              latencyMs: 11,
              totalTokens: 150,
              costUsd: 0.0005,
            };
          }
          const isPick = lastMsg.includes('PICK');
          const slug = side === 'blue'
            ? (isPick ? bluePicksOrder[bPick++]! : blueBansOrder[bBan++]!)
            : (isPick ? redPicksOrder[rPick++]! : redBansOrder[rBan++]!);
          const isFlex = slug === 'gragas';
          return {
            content: JSON.stringify({
              championId: slug,
              intendedRoles: isFlex ? ['top', 'mid'] : undefined,
              lockedSeat: isFlex ? null : undefined,
              isFlex,
              addressedDisagreement: isFlex ? '裁决先抢酒桶作上中摇摆，留待最终对位分发。' : '',
              coachCall: `锁定 ${slug}！`,
            }),
            model: side === 'blue' ? 'mock/opus-5.5' : 'mock/deepseek-v4.1-flash',
            baseUrl: 'https://openrouter.ai/api/v1',
            usedFallback: false,
            latencyMs: 15,
            totalTokens: 200,
            costUsd: 0.0003,
          };
        }

        if (operation === 'bp_lock') {
          if (side === 'blue') {
            return {
              content: JSON.stringify({
                // Resolve flex gragas -> B1 top, orianna -> B3 mid, plus custom ghost + legacy phase_rush (-> stormraiders_surge) + gustwalker!
                seatAssignments: { B1: 'gragas', B2: 'lee_sin', B3: 'orianna', B4: 'caitlyn', B5: 'thresh' },
                loadouts: {
                  B1: { summonerSpells: ['flash', 'ghost'], keystone: 'phase_rush' },
                  B2: { summonerSpells: ['flash', 'smite'], keystone: 'conqueror', junglePet: 'gustwalker' },
                  B3: { summonerSpells: ['flash', 'teleport'], keystone: 'summon_aery' },
                  B4: { summonerSpells: ['flash', 'heal'], keystone: 'lethal_tempo' },
                  B5: { summonerSpells: ['flash', 'ignite'], keystone: 'aftershock' },
                },
                playbook: {
                  level1Plan: 'late_ward_river',
                  strongSide: 'top',
                  weakSide: 'bot',
                  teamfightStyle: 'front_to_back',
                  objectiveFocus: 'herald_plates_first',
                  priorityTargets: ['R4', 'R3', 'R2', 'R1', 'R5'],
                  seatDirectives: {
                    B1: { laningPosture: 'aggressive_trade', recommendedCounterStat: 'anti_heal' },
                    B2: { laningPosture: 'fast_push_roam', recommendedCounterStat: 'armor_pen' },
                    B3: { laningPosture: 'safe_farm', recommendedCounterStat: 'zhonya_rush' },
                    B4: { laningPosture: 'freeze_near_tower', recommendedCounterStat: 'qss_tenacity' },
                    B5: { laningPosture: 'fast_push_roam', recommendedCounterStat: 'anti_shield' },
                  },
                },
                distributionRationale: '酒桶给 B1 上路对抗剑魔并带疾跑+风暴掠夺者之涌，B2 盲僧绿/蓝宠控巢虫。',
              }),
              model: 'mock/opus-5.5',
              baseUrl: 'https://openrouter.ai/api/v1',
              usedFallback: false,
              latencyMs: 20,
              totalTokens: 350,
              costUsd: 0.001,
            };
          }
          return {
            content: JSON.stringify({
              seatAssignments: { R1: 'aatrox', R2: 'skarner', R3: 'ahri', R4: 'jinx', R5: 'lulu' },
              loadouts: {
                R1: { summonerSpells: ['flash', 'teleport'], keystone: 'conqueror',
                  // Illegal: secondary path equals the primary path -> replaced by the recommended page.
                  runes: { primaryTree: 'precision', keystone: 'conqueror', primary: ['triumph', 'legend_alacrity', 'last_stand'],
                    secondaryTree: 'precision', secondary: ['coup_de_grace', 'cut_down'], shards: ['adaptive_force', 'health_scaling', 'health'] } },
                R2: { summonerSpells: ['flash', 'smite'], keystone: 'aftershock', junglePet: 'mosstomper' },
                // Model-style casing and a missing primaryTree are tolerated; the page itself is legal.
                R3: { summonerSpells: ['flash', 'ignite'], runes: { keystone: 'Electrocute', primary: ['cheap_shot', 'grisly_mementos', 'ultimate_hunter'],
                  secondaryTree: 'sorcery', secondary: ['manaflow_band', 'gathering_storm'], shards: ['adaptive_force', 'adaptive_force', 'health'] } },
                // Rune page keystone mismatches the loadout keystone -> recommended page for lethal_tempo.
                R4: { summonerSpells: ['flash', 'cleanse'], keystone: 'lethal_tempo', runes: { primaryTree: 'precision', keystone: 'press_the_attack',
                  primary: ['triumph', 'legend_alacrity', 'coup_de_grace'], secondaryTree: 'inspiration', secondary: ['biscuit_delivery', 'cosmic_insight'],
                  shards: ['attack_speed', 'adaptive_force', 'health_scaling'] } },
                R5: { summonerSpells: ['flash', 'exhaust'], keystone: 'guardian' },
              },
              playbook: createDefaultPlaybook('red'),
              distributionRationale: '斯卡纳绿宠抗伤，金克丝带净化防锤石控制。',
            }),
            model: 'mock/deepseek-v4.1-flash',
            baseUrl: 'https://openrouter.ai/api/v1',
            usedFallback: false,
            latencyMs: 18,
            totalTokens: 320,
            costUsd: 0.0001,
          };
        }

        // coach_debrief
        for (const evidence of macroReviewEvidence) expect(messages.map(m => m.content).join(" ")).toContain(evidence);
        return {
          content: JSON.stringify({
            accountabilityAudit: 'B1 上轮要求修补刀已达标，B2 前 14 分回城仍偏高需继续整改。',
            teamDiagnosis: '上半区巢虫控制到位，下路需要加强真眼视野。',
            voiceRoomAudit: 'B1 主动争取酒桶摇摆后实战兑现良好。',
            seatDirectives: Object.fromEntries(seatsForSide(side).map((s) => [s, `请 ${s} 加强河道视野与团战站位。`])),
            nextMemory: {
              mustBanOpponents: ['skarner'],
              trustedComps: ['gragas+orianna 摇摆体系'],
              teamWeaknesses: ['下路 10 分钟前缺真眼'],
              playerTrustNotes: Object.fromEntries(seatsForSide(side).map((s) => [s, '表现稳定'])),
              seriesNotes: ['G1 巢虫节奏奏效'],
            },
          }),
          model: 'mock/coach',
          baseUrl: 'https://openrouter.ai/api/v1',
          usedFallback: false,
          latencyMs: 25,
          totalTokens: 400,
          costUsd: 0.0005,
        };
      },
    };

    const result = await runWarRoomDraft({
      mode: 'team_scrim',
      catalog: LOL_CATALOG,
      client: mockClient,
      fallbackCoaches: { blue: stub, red: stub },
      input: { gameNumber: 1, seed: 42, reports: [] },
      history: [],
      dossiers: { blue: makeDossiers('blue'), red: makeDossiers('red') },
      squadNames: { blue: 'USA', red: 'CHN' },
      coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
      playerSlots: Object.fromEntries(SEAT_IDS.map((s) => [s, s])) as Record<SeatId, string>,
      coachMemories: { blue: createEmptyCoachMemory(), red: createEmptyCoachMemory() },
    });

    // 1. All 20 steps complete, 0 fallback turns (illegal slug auto-repaired!)
    expect(result.draft.selections).toHaveLength(20);
    expect(result.voiceRoomLog.summary.fallbackTurns).toBe(0);
    expect(result.voiceRoomLog.summary.totalDisagreements).toBeGreaterThan(0);
    expect(result.voiceRoomLog.summary.totalClashes).toBeGreaterThan(0);
    expect(result.voiceRoomLog.summary.totalSilentSeats ?? 0).toBeGreaterThan(0);
    expect(result.voiceRoomLog.turns.some((t) => (t.silentSeats?.length ?? 0) >= 3)).toBe(true);
    expect(result.voiceRoomLog.summary.flexPicks.some((f) => f.championId === 'gragas' && f.finalSeat === 'B1')).toBe(true);

    for (const side of ['blue', 'red'] as const) {
      const team = tacticalPrompts.filter(p => p.side === side);
      const picks = team.filter(p => p.operation === 'bp_decide' && p.text.includes('轮 PICK'));
      for (const heading of ['队友原语搭配', '敌阵原语反制']) {
        expect(picks.some(p => p.text.includes(`[${heading}] `))).toBe(true);
        const pitch = team.find(p => p.operation === 'bp_discuss' && p.text.includes(`[${heading}] `));
        expect(pitch).toBeDefined();
        const role = roleOf(pitch!.speaker as SeatId);
        expect(pitch!.text.split(`[${heading}] `)[1]!.split('\n')[0]).toMatch(new RegExp(`^[a-z_]+\\(${role}, \\d+\\)`));
      }
      const ban = team.find(p => p.operation === 'bp_decide' && p.text.includes('[敌方原语组合拆解] '));
      expect(ban?.text).toContain('轮 BAN');
      const lock = team.find(p => p.operation === 'bp_lock')!.text;
      expect(lock).toContain('[本局阵容原语级跨英雄协同执行矩阵]');
      expect(lock).toContain('loadouts.<席位>.runes');
      expect(lock).toContain('sorcery(巫术): 基石=summon_aery/arcane_comet/stormraiders_surge/deathfire_touch; 第1行=axiom_arcanist/manaflow_band/nimbus_cloak');
      expect(lock).toContain('shards[0] 进攻=adaptive_force/attack_speed/ability_haste');
      expect(lock).not.toContain('phase_rush');
      const matrix = JSON.parse(lock.split('按已锁席位和摇摆预分路推演：')[1]!.split('\n')[0]!);
      expect(matrix.emergentCombosZh.length).toBeGreaterThan(0);
      expect(matrix.structuralWarningsZh).toEqual(expect.any(Array));
      expect(matrix.counterStats).toEqual(Object.fromEntries(seatsForSide(side).map(seat => [seat, expect.any(String)])));
      expect(matrix).toMatchObject({ teamfightStyle: expect.any(String), objectiveFocus: expect.any(String), strongSide: expect.any(String) });
    }

    // 2. Fog isolation: Red NEVER saw Blue's secret voice-room phrase!
    expect(redSeenPrompts.some((p) => p.includes('BLUE_SECRET_PHRASE_42'))).toBe(false);

    // 3. Coach-chosen flex assignments, summoners, keystones, rune pages, junglePet enter LockedDraft & rift-sim!
    expect(result.draft.assignments.B1).toEqual({
      championId: 'gragas',
      summonerSpells: ['flash', 'ghost'],
      keystone: 'stormraiders_surge',
      runes: recommendRunePage('top', requireLolChampion('gragas'), 'stormraiders_surge'),
    });
    for (const seat of SEAT_IDS) {
      const { keystone, runes } = result.draft.assignments[seat];
      expect(isLegalRunePage(runes), seat).toBe(true);
      expect(runes?.keystone, seat).toBe(keystone);
      expect(result.voiceRoomLog.distributions[sideOf(seat)].loadouts[seat]?.runes, seat).toEqual(runes);
      expect(result.playbooks[sideOf(seat)].seatDirectives[seat]?.runes, seat).toEqual(runes);
    }
    expect(result.draft.assignments.R1.runes).toEqual(recommendRunePage('top', requireLolChampion('aatrox'), 'conqueror'));
    expect(result.draft.assignments.R3).toMatchObject({ keystone: 'electrocute', runes: {
      primaryTree: 'domination', keystone: 'electrocute', primary: ['cheap_shot', 'grisly_mementos', 'ultimate_hunter'],
      secondaryTree: 'sorcery', secondary: ['manaflow_band', 'gathering_storm'], shards: ['adaptive_force', 'adaptive_force', 'health'] } });
    expect(result.draft.assignments.R4.runes).toEqual(recommendRunePage('bot', requireLolChampion('jinx'), 'lethal_tempo'));
    expect(result.draft.assignments.B2.junglePet).toBe('gustwalker');
    expect(result.draft.assignments.R2.junglePet).toBe('mosstomper');
    expect(result.playbooks.blue.strongSide).toBe('top');
    expect(result.playbooks.blue.objectiveFocus).toBe('herald_plates_first');

    // Verify rift-sim actually boots with these exact loadouts on tick 0!
    let b1Self: { keystone?: string; summoners: readonly { spell: string }[] } | undefined;
    let b2Pet: string | undefined;
    const sim = createRiftSimulator();
    sim.runMatch({
      matchId: 'war-room-verify',
      seed: 42,
      catalog: LOL_CATALOG,
      draft: result.draft,
      playbooks: result.playbooks,
      seats: {
        onMatchStart: () => ({ action: {}, elapsedMs: 0 }),
        onTick: (seat, ctx) => {
          if (ctx.tick === 0 && seat === 'B1') b1Self = { keystone: ctx.self.keystone, summoners: ctx.self.summoners };
          if (ctx.tick === 0 && seat === 'B2') b2Pet = ctx.self.junglePet;
          return { action: {}, elapsedMs: 0 };
        },
      },
      recordReplay: false,
      maxTicks: 5,
    });
    expect(b1Self?.keystone).toBe('stormraiders_surge');

    // Archived drafts / seat JSON from before V26.09 still parse: phase_rush -> stormraiders_surge.
    expect(SeatAssignmentSchema.parse({ championId: 'gragas', summonerSpells: ['flash', 'ghost'], keystone: 'phase_rush' }).keystone)
      .toBe('stormraiders_surge');
    const legacyDraft = JSON.parse(JSON.stringify(result.draft).replaceAll('stormraiders_surge', 'phase_rush')) as {
      assignments: Record<SeatId, { runes?: unknown }>;
    };
    for (const seat of SEAT_IDS) delete legacyDraft.assignments[seat].runes;
    expect(JSON.stringify(legacyDraft)).toContain('"keystone":"phase_rush"');
    expect(LockedDraftSchema.parse(legacyDraft).assignments.B1.keystone).toBe('stormraiders_surge');
    expect(b1Self?.summoners.map((s) => s.spell)).toEqual(['flash', 'ghost']);
    expect(b2Pet).toBe('gustwalker');

    // 4. Post-BO5 coach debrief & persistent memory (including previous-round accountability audit)
    const debriefs = await runPostBo5CoachDebrief({
      bo5: 2,
      client: mockClient,
      coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
      squadNames: { blue: 'USA', red: 'CHN' },
      seriesWinner: 'USA',
      seriesScore: { usa: 3, chn: 1 },
      seriesReportText: 'G1 USA win',
      previousMemories: { blue: createEmptyCoachMemory(), red: createEmptyCoachMemory() },
      previousDirectives: { blue: { B1: '把 10 分补刀提升到 55 以上' }, red: { R3: '立刻修掉泉水门口折返 1301 次' } },
    });
    expect(debriefs.blue.fallbackUsed).toBe(false);
    expect(debriefs.blue.accountabilityAudit).toContain('B1');
    expect(debriefs.blue.nextMemory.mustBanOpponents).toContain('skarner');
    const seatBrief = formatCoachDebriefForSeat(debriefs.blue, 'B1');
    expect(seatBrief).toContain('Previous-Round Accountability Audit');
    expect(seatBrief).toContain('P0 DIRECTIVE FOR YOUR SEAT (B1, top)');
  });

  it('enforces 3-tier SSE timeouts (preserves active reasoning streams, fails over fast on first-event stall) and omits reasoning_effort on Claude', async () => {
    process.env.TEST_WAR_ROOM_KEY = 'dummy-test-key';
    const capturedBodies: Record<string, unknown>[] = [];
    const encoder = new TextEncoder();

    const makeSseResponse = (chunks: Array<{ delayMs: number; payload: string }>, signal?: AbortSignal | null) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          let elapsed = 0;
          const timers: ReturnType<typeof setTimeout>[] = [];
          const onAbort = () => {
            for (const t of timers) clearTimeout(t);
            controller.error(new Error('aborted'));
          };
          signal?.addEventListener('abort', onAbort, { once: true });
          for (const ch of chunks) {
            elapsed += ch.delayMs;
            timers.push(
              setTimeout(() => {
                if (signal?.aborted) return;
                controller.enqueue(encoder.encode(`data: ${ch.payload}\n\n`));
              }, elapsed),
            );
          }
          timers.push(
            setTimeout(() => {
              if (signal?.aborted) return;
              controller.enqueue(encoder.encode('data: [DONE]\n\n'));
              controller.close();
            }, elapsed + 5),
          );
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    };

    // Case 1: Active reasoning stream exceeds firstEventTimeoutMs (90ms) in total duration (175ms),
    // but emits reasoning_content every 35ms (< idleTimeoutMs 120ms) -> MUST succeed without aborting!
    const streamingFetch: typeof fetch = async (_input, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return makeSseResponse(
        [
          { delayMs: 20, payload: JSON.stringify({ choices: [{ delta: { reasoning_content: 'step1 ' } }] }) },
          { delayMs: 35, payload: JSON.stringify({ choices: [{ delta: { reasoning_content: 'step2 ' } }] }) },
          { delayMs: 35, payload: JSON.stringify({ choices: [{ delta: { reasoning_content: 'step3 ' } }] }) },
          { delayMs: 35, payload: JSON.stringify({ choices: [{ delta: { reasoning_content: 'step4 ' } }] }) },
          { delayMs: 35, payload: JSON.stringify({ choices: [{ delta: { content: '{"speak":false}' } }] }) },
        ],
        init?.signal,
      );
    };

    const activeClient = createHttpWarRoomClient({
      bindings: {
        R1: { model: 'z-ai/glm-5.4', baseUrl: 'https://r1.invalid/v1', apiKeyEnv: 'TEST_WAR_ROOM_KEY', stream: true },
      },
      fetch: streamingFetch,
      firstEventTimeoutMs: 90,
      idleTimeoutMs: 120,
      timeoutMs: 2_000,
    });
    const res1 = await activeClient.complete({
      slot: 'R1',
      side: 'red',
      speaker: 'R1',
      operation: 'bp_discuss',
      messages: [{ role: 'user', content: 'test' }],
    });
    expect(res1.content).toBe('{"speak":false}');
    expect(res1.usedFallback).toBe(false);

    // Case 2: Primary Opus 5.5 route stalls BEFORE first event -> fails over immediately to fallback route,
    // and neither request sends reasoning_effort!
    let callIdx = 0;
    const stallThenOkFetch: typeof fetch = async (_input, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      const idx = callIdx++;
      if (idx === 0) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('first-event aborted')), { once: true });
        });
      }
      return makeSseResponse(
        [{ delayMs: 10, payload: JSON.stringify({ choices: [{ delta: { content: '{"championId":"orianna"}' } }] }) }],
        init?.signal,
      );
    };

    const coachClient = createHttpWarRoomClient({
      bindings: {
        'coach:usa': {
          model: 'anthropic/claude-opus-5.5',
          baseUrl: 'https://r1.invalid/v1',
          apiKeyEnv: 'TEST_WAR_ROOM_KEY',
          useJsonObjectFormat: false,
          stream: true,
          fallbacks: [
            {
              model: 'anthropic/claude-opus-5-5',
              baseUrl: 'https://r1.invalid/v1',
              apiKeyEnv: 'TEST_WAR_ROOM_KEY',
              useJsonObjectFormat: false,
              stream: true,
            },
          ],
        },
      },
      fetch: stallThenOkFetch,
      firstEventTimeoutMs: 80,
      idleTimeoutMs: 150,
      timeoutMs: 2_000,
    });
    const res2 = await coachClient.complete({
      slot: 'coach:usa',
      side: 'blue',
      speaker: 'coach',
      operation: 'bp_decide',
      messages: [{ role: 'user', content: 'test' }],
      reasoningEffort: 'low',
    });
    expect(res2.usedFallback).toBe(true);
    expect(res2.model).toBe('anthropic/claude-opus-5-5');
    // Verify Claude requests omitted reasoning_effort AND default calls pass a generous 64000 max_tokens ceiling
    // (avoiding Anthropic proxy silent 4096 defaults and never truncating deep reasoning)
    expect(capturedBodies[0]?.max_tokens).toBe(64_000);
    expect(capturedBodies[1]?.max_tokens).toBe(64_000);
    expect(capturedBodies[1]?.reasoning_effort).toBeUndefined();
    expect(capturedBodies[2]?.reasoning_effort).toBeUndefined();
    delete process.env.TEST_WAR_ROOM_KEY;
  });

  it('runs Game 2 parallel bp_intermission fast-pivot with fearless pool alert, strict fog isolation, and 3-point injection', async () => {
    const stub = new StubEvolutionProvider({ catalog: LOL_CATALOG });
    const g1History = [
      {
        gameNumber: 1,
        picks: {
          blue: ['gragas', 'lee_sin', 'orianna', 'caitlyn', 'thresh'] as const,
          red: ['aatrox', 'skarner', 'ahri', 'jinx', 'lulu'] as const,
        },
      },
    ];
    const bluePicksOrder = ['gnar', 'vi', 'syndra', 'ezreal', 'nautilus'];
    const redPicksOrder = ['ornn', 'jarvan_iv', 'viktor', 'ashe', 'braum'];
    const blueBansOrder = ['darius', 'yasuo', 'zed', 'vayne', 'pyke'];
    const redBansOrder = ['malphite', 'lux', 'jayce', 'sivir', 'leona'];
    let bPick = 0, rPick = 0, bBan = 0, rBan = 0;

    const callOrder: string[] = [];
    const seenPrompts: Record<`${Side}_${'intermission' | 'wish' | 'decide' | 'lock'}`, string[]> = {
      blue_intermission: [],
      red_intermission: [],
      blue_wish: [],
      red_wish: [],
      blue_decide: [],
      red_decide: [],
      blue_lock: [],
      red_lock: [],
    };

    const mockClient: WarRoomChatClient = {
      async complete({ side, speaker, operation, messages }) {
        callOrder.push(`${operation}:${side}:${speaker}`);
        const full = messages.map((m) => m.content).join('\n');
        const key = `${side}_${operation.replace('bp_', '')}`;
        if (Object.hasOwn(seenPrompts, key)) seenPrompts[key as keyof typeof seenPrompts].push(full);

        if (operation === 'bp_intermission') {
          const isBlue = side === 'blue';
          return {
            content: JSON.stringify({
              lastGameRootCause: isBlue ? 'BLUE_ROOT_CAUSE_G1: 下路换血受阻' : 'RED_ROOT_CAUSE_G1: 龙前30s视野落后',
              fearlessPoolAlert: isBlue ? '对手已交剑魔，重点按死杰斯' : '对手已交酒桶，本局抢奥恩开团',
              banAdjustments: isBlue ? ['jayce', 'darius'] : ['malphite', 'lux'],
              exploitEnemyWeakness: isBlue ? 'BLUE_EXPLOIT_SECRET: 针对红方打野高频回城打上中强侧' : 'RED_EXPLOIT_SECRET: 压制蓝方下路换血',
              protectOwnWeakness: isBlue ? 'BLUE_PROTECT_SECRET: 下路转弱侧拿EZ保命' : 'RED_PROTECT_SECRET: 上路拿奥恩抗压',
              playbookPivot: {
                strongSide: isBlue ? 'top' : 'bot',
                weakSide: isBlue ? 'bot' : 'top',
                objectiveFocus: isBlue ? 'herald_plates_first' : 'dragon_soul_first',
                teamfightStyle: 'front_to_back',
                seatPostureHints: isBlue ? { B1: 'aggressive_trade', B4: 'safe_farm' } : { R1: 'safe_farm', R4: 'aggressive_trade' },
              },
              lockerRoomCall: isBlue ? 'BLUE_LOCKER_CALL_99: 这局保上打巢虫，EZ弱侧稳发育！' : 'RED_LOCKER_CALL_88: 这局抢小龙视野，奥恩抗压！',
            }),
            model: isBlue ? 'mock/opus-5.5' : 'mock/deepseek-v4.1-flash',
            baseUrl: 'https://openrouter.ai/api/v1',
            usedFallback: false,
            latencyMs: 14,
            totalTokens: 220,
            costUsd: 0.0004,
          };
        }

        if (operation === 'bp_wish') {
          return {
            content: JSON.stringify({
              wantPicks: side === 'blue' ? ['ezreal'] : ['ornn'],
              wantBans: ['jayce'],
              flexOffers: [],
              resourceDemand: 'weak_side_ok',
              pitch: '收到教练局间定调，执行弱侧稳发育。',
            }),
            model: 'mock/player',
            baseUrl: 'https://openrouter.ai/api/v1',
            usedFallback: false,
            latencyMs: 8,
            totalTokens: 90,
            costUsd: 0.0001,
          };
        }

        if (operation === 'bp_discuss') {
          return {
            content: JSON.stringify({ speak: false }),
            model: 'mock/player',
            baseUrl: 'https://openrouter.ai/api/v1',
            usedFallback: false,
            latencyMs: 5,
            totalTokens: 50,
            costUsd: 0.0001,
          };
        }

        if (operation === 'bp_decide') {
          const lastMsg = messages.at(-1)?.content ?? '';
          const isPick = lastMsg.includes('PICK');
          const slug = side === 'blue'
            ? (isPick ? bluePicksOrder[bPick++]! : blueBansOrder[bBan++]!)
            : (isPick ? redPicksOrder[rPick++]! : redBansOrder[rBan++]!);
          return {
            content: JSON.stringify({ championId: slug, isFlex: false, coachCall: `锁定 ${slug}` }),
            model: 'mock/coach',
            baseUrl: 'https://openrouter.ai/api/v1',
            usedFallback: false,
            latencyMs: 10,
            totalTokens: 120,
            costUsd: 0.0002,
          };
        }

        return {
          content: JSON.stringify({
            seatAssignments: side === 'blue'
              ? { B1: 'gnar', B2: 'vi', B3: 'syndra', B4: 'ezreal', B5: 'nautilus' }
              : { R1: 'ornn', R2: 'jarvan_iv', R3: 'viktor', R4: 'ashe', R5: 'braum' },
            loadouts: side === 'blue'
              ? {
                  B1: { summonerSpells: ['flash', 'teleport'], keystone: 'grasp_of_the_undying' },
                  B2: { summonerSpells: ['flash', 'smite'], keystone: 'conqueror', junglePet: 'gustwalker' },
                  B3: { summonerSpells: ['flash', 'teleport'], keystone: 'arcane_comet' },
                  B4: { summonerSpells: ['flash', 'barrier'], keystone: 'press_the_attack' },
                  B5: { summonerSpells: ['flash', 'ignite'], keystone: 'aftershock' },
                }
              : {
                  R1: { summonerSpells: ['flash', 'teleport'], keystone: 'grasp_of_the_undying' },
                  R2: { summonerSpells: ['flash', 'smite'], keystone: 'conqueror', junglePet: 'mosstomper' },
                  R3: { summonerSpells: ['flash', 'teleport'], keystone: 'summon_aery' },
                  R4: { summonerSpells: ['flash', 'cleanse'], keystone: 'lethal_tempo' },
                  R5: { summonerSpells: ['flash', 'exhaust'], keystone: 'guardian' },
                },
            playbook: createDefaultPlaybook(side),
            distributionRationale: '落实局间纠偏战术板。',
          }),
          model: 'mock/coach',
          baseUrl: 'https://openrouter.ai/api/v1',
          usedFallback: false,
          latencyMs: 12,
          totalTokens: 200,
          costUsd: 0.0003,
        };
      },
    };

    const res = await runWarRoomDraft({
      mode: 'team_scrim',
      catalog: LOL_CATALOG,
      client: mockClient,
      fallbackCoaches: { blue: stub, red: stub },
      input: { gameNumber: 2, seed: 99, reports: [] },
      history: g1History,
      dossiers: { blue: makeDossiers('blue'), red: makeDossiers('red') },
      squadNames: { blue: 'USA', red: 'CHN' },
      coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
      playerSlots: Object.fromEntries(SEAT_IDS.map((s) => [s, s])) as Record<SeatId, string>,
      coachMemories: { blue: createEmptyCoachMemory(), red: createEmptyCoachMemory() },
      priorSeriesSummary: '=== 刚打完的 G1 局间60秒快诊卡 ===\nG1: USA WIN (35.3m) | B2回城32次 | R3仅1眼',
      previousPlaybooks: {
        blue: createDefaultPlaybook('red'), // intentionally test opposite-side swap compatibility!
        red: createDefaultPlaybook('blue'),
      },
    });

    // 1. bp_intermission runs BEFORE bp_wish for both sides
    const firstWishIdx = callOrder.findIndex((c) => c.startsWith('bp_wish:'));
    const intermissionIndices = callOrder.map((c, idx) => (c.startsWith('bp_intermission:') ? idx : -1)).filter((i) => i >= 0);
    expect(intermissionIndices).toHaveLength(2);
    expect(intermissionIndices.every((i) => i < firstWishIdx)).toBe(true);

    // 2. Intermission prompts receive Fearless remaining specialist alert & previous swapped playbook cleanly
    expect(seenPrompts.blue_intermission[0]).toContain('无畏征召已锁不可再选英雄 (10个)');
    expect(seenPrompts.blue_intermission[0]).toContain('已锁=[gragas,aatrox]');
    expect(seenPrompts.blue_intermission[0]).toContain('席位姿态=[');

    // 3. 3-point injection: Blue plan injected into Blue wish, decide, lock; NEVER leaked to Red!
    expect(seenPrompts.blue_wish.every((p) => p.includes('BLUE_LOCKER_CALL_99'))).toBe(true);
    expect(seenPrompts.blue_decide[0]).toContain('BLUE_EXPLOIT_SECRET');
    expect(seenPrompts.blue_lock[0]).toContain('BLUE_PROTECT_SECRET');
    expect(seenPrompts.red_wish.some((p) => p.includes('BLUE_LOCKER_CALL_99') || p.includes('BLUE_EXPLOIT_SECRET'))).toBe(false);
    expect(seenPrompts.red_decide.some((p) => p.includes('BLUE_LOCKER_CALL_99') || p.includes('BLUE_PROTECT_SECRET'))).toBe(false);
    expect(seenPrompts.red_lock.some((p) => p.includes('BLUE_EXPLOIT_SECRET'))).toBe(false);

    // 4. Persisted cleanly in BpVoiceRoomLog archive
    expect(res.voiceRoomLog.intermissionPlans?.blue.fallbackUsed).toBe(false);
    expect(res.voiceRoomLog.intermissionPlans?.red.fallbackUsed).toBe(false);
    expect(res.voiceRoomLog.intermissionPlans?.blue.playbookPivot.strongSide).toBe('top');
    expect(res.voiceRoomLog.intermissionPlans?.red.lockerRoomCall).toContain('RED_LOCKER_CALL_88');
  });

  it('requests format correction only after an actual malformed coach reply', async () => {
    const calls: Record<string, number> = {};
    const client: WarRoomChatClient = {
      async complete({ operation, side }) {
        const key = operation + '/' + side;
        const n = calls[key] = (calls[key] ?? 0) + 1;
        if (side === 'red') throw new Error('Receipt unresolved');
        return { model: 'fixture', baseUrl: 'offline', usedFallback: false, latencyMs: 0,
          content: n === 1 ? 'invalid' : '{}' };
      },
    };
    const params = { bo5: 28, client, coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
      squadNames: { blue: 'USA', red: 'CHN' } } as const;
    const summaries = await runPostBo5CoachDebrief({ ...params, seriesWinner: 'CHN', seriesScore: { usa: 0, chn: 3 },
      seriesReportText: 'test', previousMemories: { blue: createEmptyCoachMemory(), red: createEmptyCoachMemory() } });
    const reviews = await runHeadCoachCodeReview({ ...params, seats: ['B5','R5'],
      workspacesBySeat: bySeat(() => ({ 'index.js': 'module.exports = {};' })), seatVodSummaries: bySeat(() => '') });
    expect(calls).toEqual({ 'coach_debrief/blue': 2, 'coach_debrief/red': 1,
      'coach_code_review/blue': 2, 'coach_code_review/red': 1 });
    expect([summaries.blue, summaries.red, reviews.B5, reviews.R5].map(r => r.fallbackUsed)).toEqual([false, true, false, true]);
  });

  it('runs symmetric team-internal Head Coach per-seat code review with strict fog isolation', async () => {
    const seenBySlot: Record<string, string[]> = { 'coach:usa': [], 'coach:chn': [] };
    const workspaces = bySeat((s) => ({
      'index.js': `// SECRET_${s}_INDEX_CODE\nmodule.exports = () => {};`,
      'teamfight.js': `// SECRET_${s}_TEAMFIGHT_CODE\nconst width = 18;`,
      'roles.js': `// SKIP_ME_ROLES`,
      'heroes/ashe.js': `// SKIP_ME_HERO`,
    }));
    const vodSummaries = Object.fromEntries(SEAT_IDS.map((s) => [s, `VOD summary for ${s}`])) as Record<SeatId, string>;

    const mockClient: WarRoomChatClient = {
      async complete({ slot, operation, messages }) {
        expect(operation).toBe('coach_code_review');
        const text = messages.map((m) => m.content).join('\n');
        seenBySlot[slot]!.push(text);
        return {
          content: JSON.stringify({
            bugs: [
              {
                file: 'teamfight.js',
                lines: 'L2',
                severity: 'P0',
                symptom: 'Dodges homing basic attacks',
                category: 'control',
                rootCause: 'Missing width > 18 filter',
                exactFixSteps: 'Add s.geometry.width > 18 check before sidestepping.',
              },
            ],
            keepWorking: 'Keep ward placement.',
            codeReviewDirective: 'Fix teamfight.js L2 width > 18 filter immediately.',
          }),
          model: slot === 'coach:usa' ? 'mock/opus-5.5' : 'mock/deepseek-v4.1-flash',
          baseUrl: 'https://openrouter.ai/api/v1',
          usedFallback: false,
          latencyMs: 15,
          totalTokens: 300,
          costUsd: 0.001,
        };
      },
    };

    const reviews = await runHeadCoachCodeReview({
      bo5: 9,
      client: mockClient,
      coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
      squadNames: { blue: 'USA', red: 'CHN' },
      workspacesBySeat: workspaces,
      seatVodSummaries: vodSummaries,
    });

    for (const prompt of seenBySlot['coach:usa']!) for (const evidence of macroReviewEvidence) expect(prompt).toContain(evidence);
    expect(seenBySlot['coach:usa']).toHaveLength(5);
    expect(seenBySlot['coach:chn']).toHaveLength(5);
    for (const prompt of [...seenBySlot['coach:usa']!, ...seenBySlot['coach:chn']!]) {
      expect(prompt).toContain('inRecast');
      expect(prompt).toContain('pokeReady');
      expect(prompt).toContain('没有证据时允许 bugs 为空');
    }
    // Strict fog isolation: USA coach NEVER sees any Red seat source; CHN coach NEVER sees any Blue seat source
    expect(seenBySlot['coach:usa']!.join('\n')).toContain('SECRET_B4_TEAMFIGHT_CODE');
    expect(seenBySlot['coach:usa']!.join('\n')).not.toContain('SECRET_R4_');
    expect(seenBySlot['coach:chn']!.join('\n')).toContain('SECRET_R4_TEAMFIGHT_CODE');
    expect(seenBySlot['coach:chn']!.join('\n')).not.toContain('SECRET_B4_');
    // Skips roles.js and heroes/*.js
    expect(seenBySlot['coach:chn']!.join('\n')).not.toContain('SKIP_ME_ROLES');
    expect(seenBySlot['coach:chn']!.join('\n')).not.toContain('SKIP_ME_HERO');

    expect(reviews.R4.fallbackUsed).toBe(false);
    expect(reviews.R4.reviewedFiles).toEqual(['index.js', 'teamfight.js']);
    const formatted = formatCodeReviewForSeat(reviews.R4);
    expect(formatted).toContain('HEAD COACH LINE-BY-LINE CODE REVIEW');
    expect(formatted).toContain('teamfight.js (L2)');
    expect(formatted).toContain('[control, P0]');
    expect(formatted).toContain('Hypothesis');
    expect(formatted).toContain('width > 18');
    expect(formatted).toContain('Write your own patches');
  });

  it('runs 2026 coin toss First Selection split for both side-first and draft-order-first branches', async () => {
    const scoutingBrief = 'SCOUT_BRIEF_MARKER_V8_V7_V6: blue=55% red=45%';
    const dossiersBySquad = { USA: makeDossiers('blue'), CHN: makeDossiers('red') };

    // Branch A: USA wins coin toss -> picks Map Side BLUE; CHN gets Draft Order -> picks FIRST_PICK -> Red First Pick!
    const seenPromptsA: Record<string, string> = {};
    const clientA: WarRoomChatClient = {
      async complete({ slot, operation, messages }) {
        expect(operation).toBe('bp_first_selection');
        const text = messages.map((m) => m.content).join('\n');
        seenPromptsA[slot] = text;
        const reply =
          slot === 'coach:usa'
            ? { choiceType: 'side', mapSide: 'blue', rationale: 'USA_RATIONALE_BLUE_55PCT' }
            : { draftOrder: 'first_pick', rationale: 'CHN_RATIONALE_RED_FIRST_PICK' };
        return {
          content: JSON.stringify(reply),
          model: slot === 'coach:usa' ? 'mock/opus-5.5' : 'mock/deepseek-v4.1-flash',
          baseUrl: 'https://openrouter.ai/api/v1',
          usedFallback: false,
          latencyMs: 10,
          totalTokens: 200,
          costUsd: 0.002,
        };
      },
    };
    const resA = await runPreDraftCoinTossAndSelection({
      client: clientA,
      coachSlots: { USA: 'coach:usa', CHN: 'coach:chn' },
      coinWinner: 'USA',
      scoutingBrief,
      dossiersBySquad,
    });
    expect(resA).toMatchObject({
      coinWinner: 'USA',
      coinLoser: 'CHN',
      blueSquad: 'USA',
      redSquad: 'CHN',
      firstPickSquad: 'CHN',
      firstPickSide: 'red',
    });
    expect(resA.winnerDecision.fallbackUsed).toBe(false);
    expect(resA.loserDecision.fallbackUsed).toBe(false);
    expect(seenPromptsA['coach:usa']).toContain('SCOUT_BRIEF_MARKER_V8_V7_V6');
    expect(seenPromptsA['coach:chn']).toContain('USA_RATIONALE_BLUE_55PCT');
    expect(seenPromptsA['coach:chn']).toContain('SCOUT_BRIEF_MARKER_V8_V7_V6');

    // Branch B: CHN wins coin toss -> picks Draft Order SECOND_PICK (5th pick counter); USA gets Map Side -> picks RED -> CHN Blue + USA Red First Pick!
    const clientB: WarRoomChatClient = {
      async complete({ slot }) {
        const reply =
          slot === 'coach:chn'
            ? { choiceType: 'draft_order', draftOrder: 'second_pick', rationale: 'CHN wants 5th pick counter' }
            : { mapSide: 'red', rationale: 'USA picks red side with first pick' };
        return {
          content: JSON.stringify(reply),
          model: 'mock/coach',
          baseUrl: 'https://openrouter.ai/api/v1',
          usedFallback: false,
          latencyMs: 10,
          totalTokens: 150,
          costUsd: 0.001,
        };
      },
    };
    const resB = await runPreDraftCoinTossAndSelection({
      client: clientB,
      coachSlots: { USA: 'coach:usa', CHN: 'coach:chn' },
      coinWinner: 'CHN',
      scoutingBrief,
      dossiersBySquad,
      matchPurpose: 'scrim_lab',
    });
    expect(resB).toMatchObject({
      coinWinner: 'CHN',
      coinLoser: 'USA',
      blueSquad: 'CHN',
      redSquad: 'USA',
      firstPickSquad: 'USA',
      firstPickSide: 'red',
    });
  });

  it('runs a red-first 20-step War Room BP (firstPickSide = red) with scoutingBrief injection and passes LockedDraftSchema', async () => {
    const redSteps = draftStepsFor('red');
    expect(redSteps[0]).toEqual({ step: 1, round: 1, action: 'ban', side: 'red' });
    expect(redSteps[6]).toEqual({ step: 7, round: 1, action: 'pick', side: 'red' });
    expect(redSteps[19]).toEqual({ step: 20, round: 2, action: 'pick', side: 'blue' });
    expect(getCurrentDraftStep(createDraftState({ firstPickSide: 'red' }))).toEqual(redSteps[0]);

    const stub = new StubEvolutionProvider({ catalog: LOL_CATALOG });
    const coaches = { blue: stub, red: stub };
    const redPicks = ['aatrox', 'skarner', 'ahri', 'jinx', 'lulu'];
    const bluePicks = ['gragas', 'lee_sin', 'orianna', 'caitlyn', 'thresh'];
    const redBans = ['malphite', 'lux', 'jayce', 'ezreal', 'nautilus'];
    const blueBans = ['darius', 'yasuo', 'zed', 'vayne', 'pyke'];
    let rp = 0, bp = 0, rb = 0, bb = 0;
    const seenSystemPrompts: Record<Side, string[]> = { blue: [], red: [] };

    const client: WarRoomChatClient = {
      async complete({ side, operation, messages }) {
        if (operation === 'bp_decide') {
          seenSystemPrompts[side].push(messages[0]?.content ?? '');
          const isPick = (messages.at(-1)?.content ?? '').includes('PICK');
          const championId =
            side === 'red'
              ? isPick
                ? redPicks[rp++]!
                : redBans[rb++]!
              : isPick
                ? bluePicks[bp++]!
                : blueBans[bb++]!;
          return {
            content: JSON.stringify({ championId, coachCall: `${side} ${isPick ? 'pick' : 'ban'} ${championId}` }),
            model: 'mock/coach',
            baseUrl: 'https://openrouter.ai/api/v1',
            usedFallback: false,
            latencyMs: 5,
          };
        }
        if (operation === 'bp_lock') {
          const picks = side === 'red' ? redPicks : bluePicks;
          const seats = seatsForSide(side);
          return {
            content: JSON.stringify({
              seatAssignments: Object.fromEntries(seats.map((s, i) => [s, picks[i]!])),
              loadouts: {},
              playbook: createDefaultPlaybook(side),
              distributionRationale: 'red-first test lock',
            }),
            model: 'mock/coach',
            baseUrl: 'https://openrouter.ai/api/v1',
            usedFallback: false,
            latencyMs: 5,
          };
        }
        return { content: '{}', model: 'mock/coach', baseUrl: '', usedFallback: false, latencyMs: 1 };
      },
    };

    const { draft, voiceRoomLog } = await runWarRoomDraft({
      mode: 'coach_only',
      catalog: LOL_CATALOG,
      client,
      fallbackCoaches: coaches,
      input: { gameNumber: 1, seed: 42, reports: [] },
      history: [],
      firstPickSide: 'red',
      scoutingBrief: 'SCOUT_BRIEF_RED_FIRST_CHECK',
      dossiers: { blue: makeDossiers('blue'), red: makeDossiers('red') },
      coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
      squadNames: { blue: 'USA', red: 'CHN' },
      playerSlots: Object.fromEntries(SEAT_IDS.map((s) => [s, s])) as Record<SeatId, string>,
    });

    expect(draft.firstPickSide).toBe('red');
    expect(voiceRoomLog.firstPickSide).toBe('red');
    expect(draft.selections).toMatchObject(redSteps);
    expect(LockedDraftSchema.parse(draft).firstPickSide).toBe('red');
    expect(seenSystemPrompts.blue[0]).toContain('SCOUT_BRIEF_RED_FIRST_CHECK');
    expect(seenSystemPrompts.blue[0]).toContain('BP后选后手（五楼康特权）');
    expect(seenSystemPrompts.red[0]).toContain('SCOUT_BRIEF_RED_FIRST_CHECK');
    expect(seenSystemPrompts.red[0]).toContain('BP先选先Ban（一抢权）');
  });

  it('propagates scrim_lab briefs across bp_first_selection, bp_wish, bp_discuss, bp_clash and bp_decide with strict double-blind fog', async () => {
    const blueDossiers: SeatDraftDossier[] = makeDossiers('blue').map((d) => ({
      ...d,
      privateScrimNote: d.seatId === 'B1' ? 'BLUE_PRIV_B1_REST_MALPHITE' : 'BLUE_PRIV_COMMON',
      restedChampions: d.seatId === 'B1' ? ['malphite'] : [],
    }));
    const redDossiers: SeatDraftDossier[] = makeDossiers('red').map((d) => ({
      ...d,
      privateScrimNote: d.seatId === 'R1' ? 'RED_PRIV_R1_REST_MALPHITE' : 'RED_PRIV_COMMON',
      restedChampions: d.seatId === 'R1' ? ['malphite'] : [],
    }));
    const teamScrimBriefsBySquad = {
      USA: 'USA_PRIVATE_SCRIM_BOARD_777',
      CHN: 'CHN_PRIVATE_SCRIM_BOARD_888',
    };

    const coinPrompts: Record<string, string> = {};
    const coinClient: WarRoomChatClient = {
      async complete({ slot, messages }) {
        coinPrompts[slot] = messages.map((m) => m.content).join('\n');
        const reply =
          slot === 'coach:usa'
            ? { choiceType: 'side', mapSide: 'blue', rationale: 'USA scrim test' }
            : { draftOrder: 'second_pick', rationale: 'CHN scrim test' };
        return { content: JSON.stringify(reply), model: 'mock', baseUrl: '', usedFallback: false, latencyMs: 5 };
      },
    };
    await runPreDraftCoinTossAndSelection({
      client: coinClient,
      coachSlots: { USA: 'coach:usa', CHN: 'coach:chn' },
      coinWinner: 'USA',
      scoutingBrief: 'PUBLIC_SCOUT_ONLY',
      teamScrimBriefsBySquad,
      dossiersBySquad: { USA: blueDossiers, CHN: redDossiers },
      matchPurpose: 'scrim_lab',
    });
    expect(coinPrompts['coach:usa']).toContain('USA_PRIVATE_SCRIM_BOARD_777');
    expect(coinPrompts['coach:usa']).toContain('BLUE_PRIV_B1_REST_MALPHITE');
    expect(coinPrompts['coach:usa']).not.toContain('CHN_PRIVATE_SCRIM_BOARD_888');
    expect(coinPrompts['coach:usa']).not.toContain('RED_PRIV_R1_REST_MALPHITE');
    expect(coinPrompts['coach:chn']).toContain('CHN_PRIVATE_SCRIM_BOARD_888');
    expect(coinPrompts['coach:chn']).toContain('RED_PRIV_R1_REST_MALPHITE');
    expect(coinPrompts['coach:chn']).not.toContain('USA_PRIVATE_SCRIM_BOARD_777');
    expect(coinPrompts['coach:chn']).not.toContain('BLUE_PRIV_B1_REST_MALPHITE');

    const stub = new StubEvolutionProvider({ catalog: LOL_CATALOG });
    const bluePicks = ['gwen', 'viego', 'aurora', 'corki', 'braum'];
    const redPicks = ['camille', 'nidalee', 'jayce', 'sivir', 'thresh'];
    const blueBans = ['darius', 'yasuo', 'zed', 'vayne', 'pyke'];
    const redBans = ['aatrox', 'lux', 'akali', 'ezreal', 'nautilus'];
    let bp = 0, rp = 0, bb = 0, rb = 0;
    const seen = {
      blue_wish: [] as string[],
      red_wish: [] as string[],
      blue_discuss: [] as string[],
      red_discuss: [] as string[],
      blue_clash: [] as string[],
      blue_decide: [] as string[],
      red_decide: [] as string[],
    };
    let b1PickDiscussPrompt = '';

    const client: WarRoomChatClient = {
      async complete({ side, speaker, operation, messages }) {
        const text = messages.map((m) => m.content).join('\n');
        if (operation === 'bp_wish') {
          seen[`${side}_wish`].push(text);
          return {
            content: JSON.stringify({
              wantPicks: speaker === 'B1' ? ['gwen'] : ['aurora'],
              wantBans: [],
              flexOffers: [],
              resourceDemand: 'strong_side',
              pitch: 'scrim wish',
            }),
            model: 'mock',
            baseUrl: '',
            usedFallback: false,
            latencyMs: 2,
          };
        }
        if (operation === 'bp_discuss') {
          seen[`${side}_discuss`].push(text);
          if (side === 'blue' && speaker === 'B1' && text.includes('PICK') && !b1PickDiscussPrompt) {
            b1PickDiscussPrompt = text;
          }
          if (side === 'blue' && (speaker === 'B1' || speaker === 'B3') && text.includes('Step 7/20')) {
            return {
              content: JSON.stringify({
                speak: true,
                stance: speaker === 'B1' ? 'propose' : 'object',
                championId: speaker === 'B1' ? 'gwen' : 'aurora',
                reason: 'scrim debate',
              }),
              model: 'mock',
              baseUrl: '',
              usedFallback: false,
              latencyMs: 2,
            };
          }
          return { content: JSON.stringify({ speak: false }), model: 'mock', baseUrl: '', usedFallback: false, latencyMs: 1 };
        }
        if (operation === 'bp_clash') {
          if (side === 'blue') seen.blue_clash.push(text);
          return {
            content: JSON.stringify({ stance: 'compromise', championId: 'gwen', message: 'clash reply' }),
            model: 'mock',
            baseUrl: '',
            usedFallback: false,
            latencyMs: 2,
          };
        }
        if (operation === 'bp_decide') {
          seen[`${side}_decide`].push(text);
          const isPick = (messages.at(-1)?.content ?? '').includes('PICK');
          const championId =
            side === 'blue' ? (isPick ? bluePicks[bp++]! : blueBans[bb++]!) : isPick ? redPicks[rp++]! : redBans[rb++]!;
          return {
            content: JSON.stringify({ championId, coachCall: `lock ${championId}` }),
            model: 'mock',
            baseUrl: '',
            usedFallback: false,
            latencyMs: 2,
          };
        }
        if (operation === 'bp_lock') {
          const picks = side === 'blue' ? bluePicks : redPicks;
          const seats = seatsForSide(side);
          return {
            content: JSON.stringify({
              seatAssignments: Object.fromEntries(seats.map((s, i) => [s, picks[i]!])),
              loadouts: {},
              playbook: createDefaultPlaybook(side),
              distributionRationale: 'scrim lock',
            }),
            model: 'mock',
            baseUrl: '',
            usedFallback: false,
            latencyMs: 2,
          };
        }
        return { content: JSON.stringify({ changed: false, note: 'ok' }), model: 'mock', baseUrl: '', usedFallback: false, latencyMs: 1 };
      },
    };

    await runWarRoomDraft({
      mode: 'tournament_bo5',
      catalog: LOL_CATALOG,
      client,
      fallbackCoaches: { blue: stub, red: stub },
      input: { gameNumber: 1, seed: 99, reports: [] },
      history: [],
      scoutingBrief: 'PUBLIC_SCOUT_ONLY',
      teamScrimBriefs: { blue: teamScrimBriefsBySquad.USA, red: teamScrimBriefsBySquad.CHN },
      matchPurpose: 'scrim_lab',
      dossiers: { blue: blueDossiers, red: redDossiers },
      coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
      squadNames: { blue: 'USA', red: 'CHN' },
      playerSlots: Object.fromEntries(SEAT_IDS.map((s) => [s, s])) as Record<SeatId, string>,
    });

    // 1. Full continuity: bp_discuss & bp_clash receive own scrim brief, own privateScrimNote & wishlist reminder; rested champ excluded from PICK candidates!
    expect(b1PickDiscussPrompt).toContain('USA_PRIVATE_SCRIM_BOARD_777');
    expect(b1PickDiscussPrompt).toContain('BLUE_PRIV_B1_REST_MALPHITE');
    expect(b1PickDiscussPrompt).toContain('你赛前请愿想练=[gwen]');
    const candLine = b1PickDiscussPrompt.split('\n').find((l) => l.startsWith('重点候选:')) ?? '';
    expect(candLine).not.toContain('malphite');
    expect(seen.blue_clash.length).toBeGreaterThan(0);
    expect(seen.blue_clash.every((p) => p.includes('BLUE_PRIV_'))).toBe(true);

    // 2. Strict double-blind fog across ALL phases (wish, discuss, clash, decide)
    const allBlue = [...seen.blue_wish, ...seen.blue_discuss, ...seen.blue_clash, ...seen.blue_decide].join('\n');
    const allRed = [...seen.red_wish, ...seen.red_discuss, ...seen.red_decide].join('\n');
    expect(allBlue).toContain('USA_PRIVATE_SCRIM_BOARD_777');
    expect(allBlue).not.toContain('CHN_PRIVATE_SCRIM_BOARD_888');
    expect(allBlue).not.toContain('RED_PRIV_');
    expect(allRed).toContain('CHN_PRIVATE_SCRIM_BOARD_888');
    expect(allRed).not.toContain('USA_PRIVATE_SCRIM_BOARD_777');
    expect(allRed).not.toContain('BLUE_PRIV_');
  });

  it('enforces double-blind restedChampions on coach_only pick turns while keeping rested champions legal to ban', async () => {
    const blueDossiers: SeatDraftDossier[] = makeDossiers('blue').map((d) => ({
      ...d,
      restedChampions: d.seatId === 'B1' ? ['malphite'] : [],
      privateScrimNote: d.seatId === 'B1' ? 'BLUE_REST_MALPHITE_NOTE' : undefined,
    }));
    const redDossiers: SeatDraftDossier[] = makeDossiers('red').map((d) => ({
      ...d,
      restedChampions: d.seatId === 'R2' ? ['zac'] : [],
      privateScrimNote: d.seatId === 'R2' ? 'RED_REST_ZAC_NOTE' : undefined,
    }));
    const stub = new StubEvolutionProvider({ catalog: LOL_CATALOG });
    const bluePicks = ['gwen', 'viego', 'aurora', 'corki', 'braum'];
    const redPicks = ['camille', 'nidalee', 'jayce', 'sivir', 'thresh'];
    const blueBans = ['zac', 'yasuo', 'zed', 'vayne', 'pyke'];
    const redBans = ['malphite', 'lux', 'akali', 'ezreal', 'nautilus'];
    let bp = 0, rp = 0, bb = 0, rb = 0;
    const bluePickUserMsgs: string[] = [];
    const redPickUserMsgs: string[] = [];
    let blueSys = '', redSys = '';

    const client: WarRoomChatClient = {
      async complete({ side, operation, messages }) {
        if (operation === 'bp_decide') {
          const sys = messages[0]?.content ?? '';
          const last = messages.at(-1)?.content ?? '';
          if (side === 'blue') blueSys = sys;
          else redSys = sys;
          const isBan = last.includes('BAN');
          if (!isBan) {
            if (side === 'blue') bluePickUserMsgs.push(last);
            else redPickUserMsgs.push(last);
          }
          const slug = isBan
            ? (side === 'blue' ? blueBans[bb++]! : redBans[rb++]!)
            : (side === 'blue' ? bluePicks[bp++]! : redPicks[rp++]!);
          return { content: JSON.stringify({ championId: slug, coachCall: 'ok' }), model: 'mock', baseUrl: '', usedFallback: false, latencyMs: 1 };
        }
        return { content: JSON.stringify({}), model: 'mock', baseUrl: '', usedFallback: false, latencyMs: 1 };
      },
    };

    const { draft } = await runWarRoomDraft({
      mode: 'coach_only',
      catalog: LOL_CATALOG,
      client,
      fallbackCoaches: { blue: stub, red: stub },
      input: { gameNumber: 1, seed: 101, reports: [] },
      history: [],
      dossiers: { blue: blueDossiers, red: redDossiers },
      coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
      squadNames: { blue: 'USA', red: 'CHN' },
      playerSlots: Object.fromEntries(SEAT_IDS.map((s) => [s, s])) as Record<SeatId, string>,
    });

    // Blue can ban Red's rested 'zac' and Red can ban Blue's rested 'malphite'
    expect(draft.selections.some((s) => s.side === 'blue' && s.action === 'ban' && s.championId === 'zac')).toBe(true);
    expect(draft.selections.some((s) => s.side === 'red' && s.action === 'ban' && s.championId === 'malphite')).toBe(true);
    // Double-blind system prompt & pick pool exclusion
    expect(blueSys).toContain('BLUE_REST_MALPHITE_NOTE');
    expect(blueSys).not.toContain('RED_REST_ZAC_NOTE');
    expect(redSys).toContain('RED_REST_ZAC_NOTE');
    expect(redSys).not.toContain('BLUE_REST_MALPHITE_NOTE');
    const bluePickAvail = bluePickUserMsgs[0]!.split('\n').find((l) => l.startsWith('合法可选 slug')) ?? '';
    expect(bluePickAvail).not.toContain('malphite');
  });

  it('remaps CoachMemory playerTrustNotes to swapped physical seats, equips bp_discuss with ban/pick threat order without alphabetical truncation, runs team_scrim loadout confirm, and preserves fine-grained CoachPlaybook fields', async () => {
    // 1. Side-swapped CoachMemory remapping (USA playing on Red R1..R5 while memory stores training B1..B5)
    const swappedRedDossiers: SeatDraftDossier[] = seatsForSide('red').map((physSeat, idx) => {
      const trainSeat = seatsForSide('blue')[idx]!;
      return {
        seatId: physSeat,
        role: roleOf(physSeat),
        displayName: `Model(${trainSeat})`,
        modelId: 'mock/player',
        specialists: roleOf(physSeat) === 'bot' ? ['zeri', 'xayah'] : ['orianna'],
        topChampions: roleOf(physSeat) === 'bot'
          ? [{ championId: 'zeri', games: 4, wins: 4, kda: 6.2 }]
          : [{ championId: 'zac', games: 5, wins: 4, kda: 4.5 }],
        struggledChampions: roleOf(physSeat) === 'bot' ? [{ championId: 'draven', games: 3, wins: 0 }] : [],
      };
    });
    const usaMem = {
      ...createEmptyCoachMemory(),
      playerTrustNotes: { B1: '弱侧抗压极稳', B4: '后期走A零失误' },
    };
    const memText = summarizeMemory(usaMem, swappedRedDossiers);
    expect(memText).toContain('R1(Model(B1)):弱侧抗压极稳');
    expect(memText).toContain('R4(Model(B4)):后期走A零失误');

    // 2. Full team_scrim verification of bp_discuss (BAN & PICK), bp_loadout_confirm, and fine-grained CoachPlaybook
    const stub = new StubEvolutionProvider({ catalog: LOL_CATALOG });
    const blueBans = ['darius', 'renekton', 'thresh', 'yasuo', 'zed'];
    const redBans = ['malphite', 'lux', 'jayce', 'ezreal', 'nautilus'];
    const bluePicks = ['ornn', 'vi', 'orianna', 'zeri', 'nami'];
    const redPicks = ['sett', 'zac', 'ahri', 'xayah', 'rakan'];
    let bb = 0, rb = 0, bp = 0, rp = 0;
    const discussPrompts: Array<{ side: Side; speaker: string; text: string }> = [];
    const loadoutConfirmPrompts: Array<{ side: Side; speaker: string; text: string }> = [];
    const res0Runes = () => recommendRunePage('support', requireLolChampion('rakan'), 'guardian');

    const client: WarRoomChatClient = {
      async complete({ side, speaker, operation, messages }) {
        const last = messages.at(-1)?.content ?? '';
        if (operation === 'bp_wish') {
          return {
            content: JSON.stringify({ wantPicks: ['zeri'], wantBans: ['zac'], flexOffers: [], resourceDemand: 'protect_carry', pitch: '保下路发育' }),
            model: 'mock', baseUrl: '', usedFallback: false, latencyMs: 1,
          };
        }
        if (operation === 'bp_discuss') {
          discussPrompts.push({ side, speaker, text: last });
          return { content: JSON.stringify({ speak: false }), model: 'mock', baseUrl: '', usedFallback: false, latencyMs: 1 };
        }
        if (operation === 'bp_decide') {
          const isBan = last.includes('BAN');
          const slug = isBan
            ? (side === 'blue' ? blueBans[bb++]! : redBans[rb++]!)
            : (side === 'blue' ? bluePicks[bp++]! : redPicks[rp++]!);
          return { content: JSON.stringify({ championId: slug, coachCall: `锁 ${slug}` }), model: 'mock', baseUrl: '', usedFallback: false, latencyMs: 1 };
        }
        if (operation === 'bp_lock') {
          if (side === 'blue') {
            return {
              content: JSON.stringify({
                seatAssignments: { B1: 'ornn', B2: 'vi', B3: 'orianna', B4: 'zeri', B5: 'nami' },
                loadouts: {
                  B1: { summonerSpells: ['flash', 'teleport'], keystone: 'grasp_of_the_undying' },
                  B2: { summonerSpells: ['flash', 'smite'], keystone: 'conqueror', junglePet: 'mosstomper' },
                  B3: { summonerSpells: ['flash', 'teleport'], keystone: 'phase_rush' },
                  B4: { summonerSpells: ['flash', 'heal'], keystone: 'lethal_tempo' },
                  B5: { summonerSpells: ['flash', 'exhaust'], keystone: 'summon_aery' },
                },
                playbook: {
                  level1Plan: 'late_ward_river',
                  jungleOpeningPlan: 'level3_gank_strong_side',
                  earlyObjectiveTrade: 'steal_one_grub_and_disengage',
                  strongSide: 'bot',
                  weakSide: 'top',
                  objectiveFocus: 'dragon_soul_first',
                  teamfightStyle: 'dive_backline',
                  primaryEngageSeat: 'B2',
                  protectedCarrySeat: 'B4',
                  priorityTargets: ['R4', 'R3', 'R5', 'R2', 'R1'],
                  seatDirectives: {
                    B1: { laningPosture: 'freeze_near_tower', comboRole: 'secondary_followup', ultDiscipline: 'follow_ally_cc_or_engage' },
                    B2: { laningPosture: 'fast_push_roam', comboRole: 'primary_engage', ultDiscipline: 'on_cooldown_pick' },
                    B3: { laningPosture: 'fast_push_roam', comboRole: 'payload_enabler', ultDiscipline: 'follow_ally_cc_or_engage' },
                    B4: { laningPosture: 'aggressive_trade', comboRole: 'cleanup_carry', ultDiscipline: 'execute_low_hp' },
                    B5: { laningPosture: 'aggressive_trade', comboRole: 'peel_warden', ultDiscipline: 'counter_enemy_dive' },
                  },
                },
                distributionRationale: '蔚满血带发条球冲阵，巢虫分抢1只即撤转控龙魂。',
              }),
              model: 'mock', baseUrl: '', usedFallback: false, latencyMs: 1,
            };
          }
          return {
            content: JSON.stringify({
              seatAssignments: { R1: 'sett', R2: 'zac', R3: 'ahri', R4: 'xayah', R5: 'rakan' },
              playbook: {
                ...createDefaultPlaybook('red'),
                // Intentionally pass an invalid cross-side seat & typo enum to verify graceful field-level sanitization!
                primaryEngageSeat: 'B1',
                jungleOpeningPlan: 'not_an_enum',
              },
            }),
            model: 'mock', baseUrl: '', usedFallback: false, latencyMs: 1,
          };
        }
        if (operation === 'bp_loadout_confirm') {
          loadoutConfirmPrompts.push({ side, speaker, text: last });
          if (speaker === 'B4') {
            return {
              content: JSON.stringify({
                keep: false,
                summonerSpells: ['flash', 'cleanse'],
                keystone: 'fleet_footwork',
                note: '对面扎克洛狐狸强控多，我改带净化和迅捷步法。',
              }),
              model: 'mock', baseUrl: '', usedFallback: false, latencyMs: 1,
            };
          }
          if (speaker === 'B5') {
            // Rune-page-only tweak: keeps summon_aery, swaps the secondary path to inspiration.
            return {
              content: JSON.stringify({
                keep: false,
                runes: { primaryTree: 'sorcery', keystone: 'summon_aery', primary: ['manaflow_band', 'transcendence', 'scorch'],
                  secondaryTree: 'inspiration', secondary: ['biscuit_delivery', 'cosmic_insight'], shards: ['ability_haste', 'health_scaling', 'health_scaling'] },
                note: '副系换启迪拿饼干。',
              }),
              model: 'mock', baseUrl: '', usedFallback: false, latencyMs: 1,
            };
          }
          if (speaker === 'R5') {
            // Illegal page (two secondary runes from the same row) is ignored.
            return {
              content: JSON.stringify({
                keep: false,
                runes: { ...res0Runes(), secondary: ['bone_plating', 'second_wind'] },
                note: '乱改一下。',
              }),
              model: 'mock', baseUrl: '', usedFallback: false, latencyMs: 1,
            };
          }
          return { content: JSON.stringify({ keep: true, note: '确认配置' }), model: 'mock', baseUrl: '', usedFallback: false, latencyMs: 1 };
        }
        return { content: JSON.stringify({}), model: 'mock', baseUrl: '', usedFallback: false, latencyMs: 1 };
      },
    };

    const blueDossiers: SeatDraftDossier[] = seatsForSide('blue').map((seatId) => ({
      seatId,
      role: roleOf(seatId),
      displayName: `USA-${seatId}`,
      modelId: 'mock',
      specialists: roleOf(seatId) === 'bot' ? ['zeri', 'vayne'] : ['orianna'],
      topChampions: roleOf(seatId) === 'bot'
        ? [{ championId: 'zeri', games: 5, wins: 4, kda: 5.5 }]
        : [{ championId: 'orianna', games: 4, wins: 3, kda: 4.1 }],
      struggledChampions: roleOf(seatId) === 'bot' ? [{ championId: 'draven', games: 3, wins: 0 }] : [],
    }));

    const res = await runWarRoomDraft({
      mode: 'team_scrim',
      catalog: LOL_CATALOG,
      client,
      fallbackCoaches: { blue: stub, red: stub },
      input: { gameNumber: 1, seed: 303, reports: [] },
      history: [],
      dossiers: { blue: blueDossiers, red: swappedRedDossiers },
      coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
      squadNames: { blue: 'USA', red: 'CHN' },
      playerSlots: Object.fromEntries(SEAT_IDS.map((s) => [s, s])) as Record<SeatId, string>,
      coachMemories: { blue: createEmptyCoachMemory(), red: usaMem },
    });

    // Fix 1 verified: B4 PICK discuss has win-rate red/black record & late-alphabet bot carries ('zeri', 'xayah', 'varus'); BAN discuss has opponent threats & combo-break
    const b4PickDiscuss = discussPrompts.find((p) => p.speaker === 'B4' && p.text.includes('PICK'))!.text;
    expect(b4PickDiscuss).toContain('✅高胜率红榜=[zeri:4W/5G(KDA 5.5)]');
    expect(b4PickDiscuss).toContain('🚫连败慎选=[draven:0W/3G]');
    expect(b4PickDiscuss).toContain('zeri');
    expect(b4PickDiscuss).toContain('varus');

    const blueBanDiscuss = discussPrompts.find((p) => p.side === 'blue' && p.text.includes('BAN'))!.text;
    expect(blueBanDiscuss).toContain('[对手未锁路高危红榜]');
    expect(blueBanDiscuss).toContain('[敌方原语组合拆解]');
    expect(blueBanDiscuss).toContain('zac');

    // Fix 3 verified: bp_loadout_confirm ran in team_scrim for all 10 seats, showed playbook context, and applied B4's cleanse + fleet_footwork tweak
    expect(loadoutConfirmPrompts).toHaveLength(10);
    const b4Confirm = loadoutConfirmPrompts.find((p) => p.speaker === 'B4')!.text;
    expect(b4Confirm).toContain('前期资源=steal_one_grub_and_disengage');
    expect(b4Confirm).toContain('连招职责=cleanup_carry');
    expect(res.draft.assignments.B4.summonerSpells).toEqual(['flash', 'cleanse']);
    expect(res.draft.assignments.B4.keystone).toBe('fleet_footwork');
    expect(res.playbooks.blue.seatDirectives.B4?.keystone).toBe('fleet_footwork');
    // Keystone-only tweak re-derives the recommended page for the new keystone.
    expect(res.draft.assignments.B4.runes).toEqual(recommendRunePage('bot', requireLolChampion('zeri'), 'fleet_footwork'));
    expect(b4Confirm).toContain('当前符文页: 主系 precision(精密)[lethal_tempo |');
    expect(b4Confirm).toContain('resolve(坚决): 基石=grasp_of_the_undying/aftershock/guardian');
    // Legacy phase_rush from the coach is normalized to stormraiders_surge with a matching page.
    expect(res.draft.assignments.B3).toMatchObject({ keystone: 'stormraiders_surge', runes: { primaryTree: 'sorcery', keystone: 'stormraiders_surge' } });
    expect(res.draft.assignments.B5.runes).toMatchObject({ keystone: 'summon_aery', secondaryTree: 'inspiration', secondary: ['biscuit_delivery', 'cosmic_insight'] });
    expect(res.voiceRoomLog.distributions.blue.playerTweaks.find(t => t.seatId === 'B5')?.changed).toBe(true);
    expect(res.draft.assignments.R5.runes).toEqual(res0Runes());
    expect(res.voiceRoomLog.distributions.red.playerTweaks.find(t => t.seatId === 'R5')?.changed).toBe(false);

    // Fix 4 verified: fine-grained playbook fields preserved & invalid cross-side/typo fields gracefully sanitized
    expect(res.playbooks.blue).toMatchObject({
      jungleOpeningPlan: 'level3_gank_strong_side',
      earlyObjectiveTrade: 'steal_one_grub_and_disengage',
      primaryEngageSeat: 'B2',
      protectedCarrySeat: 'B4',
    });
    expect(res.playbooks.blue.seatDirectives.B2?.comboRole).toBe('primary_engage');
    expect(res.playbooks.blue.seatDirectives.B5?.ultDiscipline).toBe('counter_enemy_dive');
    expect(CoachPlaybookSchema.safeParse(res.playbooks.red).success).toBe(true);
    expect(res.playbooks.red.primaryEngageSeat).not.toBe('B1');
  });

  it('formats Pillar 1 dominance cards (counterBlades, falseComfortTraps, archetypeProfiles) and strictly isolates privateCodeProfile', () => {
    const b1: SeatDraftDossier = {
      seatId: 'B1',
      role: 'top',
      displayName: 'Gemini(B1)',
      modelId: 'google/gemini-4-neon',
      specialists: ['fiora', 'renekton', 'darius', 'shen'],
      topChampions: [
        { championId: 'renekton', games: 8, wins: 4, avgCsDiff10: 19.1, avgTradeNetHp: 2182, counterGames: 2, counterWins: 1 },
        { championId: 'fiora', games: 3, wins: 2, avgCsDiff10: 16.0, avgTradeNetHp: 637, counterGames: 3, counterWins: 2 },
        // Even if shen is accidentally passed in topChampions, falseComfortTraps must filter it out of the red list
        { championId: 'shen', games: 10, wins: 5, avgCsDiff10: -31.1, avgTradeNetHp: -3515 },
      ],
      counterBlades: [
        { championId: 'darius', games: 4, wins: 1, avgCsDiff10: 18.8, avgTradeNetHp: 2995, blindGames: 2, blindWins: 0, counterGames: 2, counterWins: 1 },
      ],
      falseComfortTraps: [
        { championId: 'shen', games: 10, wins: 5, avgCsDiff10: -31.1, avgTradeNetHp: -3515 },
      ],
      archetypeProfiles: [
        { archetype: '战士', games: 48, wins: 22, avgCsDiff10: 4.1, avgTradeNetHp: 453, dpm: 824 },
        { archetype: '坦克', games: 28, wins: 10, avgCsDiff10: -7.8, avgTradeNetHp: -166, dpm: 742 },
      ],
      privateCodeProfile: 'SECRET_B1_CODE_FIORA_4900B',
    };

    const ownView = summarizeDossier([b1], { includePrivate: true });
    expect(ownView).toContain('✅真实统治力红榜=[renekton:4W/8G|10m刀差+19.1|换血+2182|后手1/2, fiora:2W/3G|10m刀差+16.0|换血+637|后手2/3]');
    expect(ownView).not.toContain('✅真实统治力红榜=[renekton:4W/8G|10m刀差+19.1|换血+2182|后手1/2, fiora:2W/3G|10m刀差+16.0|换血+637|后手2/3, shen');
    expect(ownView).toContain('🗡️强压制后手刀(对线猛,忌先手盲亮,宜留康特/强侧)=[darius:1W/4G|10m刀差+18.8|换血+2995|后手1/2]');
    expect(ownView).toContain('⚠️伪高胜率坐牢陷阱(躺赢刷胜场但对线大劣,禁盲锁抗压)=[shen:5W/10G|10m刀差-31.1|换血-3515]');
    expect(ownView).toContain('📊流派对线底色=[战士(48G):刀差+4.1/换血+453/46%WR ; 坦克(28G):刀差-7.8/换血-166/36%WR]');
    expect(ownView).toContain('🧬代码性格(仅本队可见): SECRET_B1_CODE_FIORA_4900B');

    const oppView = summarizeDossier([b1], { includePrivate: false });
    expect(oppView).not.toContain('SECRET_B1_CODE_FIORA_4900B');
    expect(oppView).not.toContain('🧬代码性格');
  });

  it('runs 4-pillar coach_only draft with 1-turn pre-draft player pitch and blueprint frontline pre-allocation without mid-draft chatter', async () => {
    const stub = new StubEvolutionProvider({ catalog: LOL_CATALOG });
    const coaches = { blue: stub, red: stub };
    const input = { gameNumber: 1, seed: 202629, reports: [] };
    const expected = await draftGame(LOL_CATALOG, coaches, input, []);
    const calls: Array<{ slot: string; operation: string }> = [];
    const wishPromptsBySeat: Partial<Record<SeatId, string>> = {};
    const bluePickDecidePrompts: string[] = [];
    let stepIdx = 0;

    const client: WarRoomChatClient = {
      async complete({ slot, side, speaker, operation, messages }) {
        calls.push({ slot, operation });
        const promptText = messages.map((m) => m.content).join('\n');
        let reply: object = {};
        if (operation === 'bp_wish') {
          wishPromptsBySeat[speaker as SeatId] = promptText;
          if (speaker === 'B1') {
            reply = {
              wantPicks: ['renekton', 'gwen'],
              counterOnlyPicks: ['fiora', 'darius'],
              avoidPicks: ['shen', 'ornn'],
              wantBans: ['camille'],
              flexOffers: [],
              resourceDemand: 'strong_side',
              pitch: '我有4.9KB剑姬和鳄鱼专精，给我留后手打强侧，拒绝拿慎坐牢！',
            };
          } else {
            reply = {
              wantPicks: ['sejuani', 'nautilus'],
              counterOnlyPicks: [],
              avoidPicks: [],
              wantBans: ['zac'],
              flexOffers: [],
              resourceDemand: 'objective_control',
              pitch: '我可以先拿前排垫底座。',
            };
          }
        } else if (operation === 'bp_blueprint') {
          reply =
            side === 'blue'
              ? {
                  coreAxis: 'TOP_CARRY_131',
                  strongSide: 'top',
                  counterPickSeat: 'B1',
                  frontlineProviderSeats: ['B2', 'B5'],
                  earlyPicksPlan: '前三手B2+B5先锁硬坦开团底座，第19手给B1拿战士压制',
                  banFocus: ['camille', 'zac'],
                  rationale: '释放B1战士压制力，杜绝五楼抓上单补肉盾',
                }
              : {
                  coreAxis: 'BOT_HYPER_FRONT2BACK',
                  strongSide: 'bot',
                  counterPickSeat: 'R1',
                  frontlineProviderSeats: ['R2', 'R5'],
                  earlyPicksPlan: '野辅前排保下核，R1留五楼康特',
                  banFocus: ['renekton'],
                  rationale: '稳健前排团战',
                };
        } else if (operation === 'bp_decide') {
          const sel = expected.draft.selections[stepIdx++]!;
          if (side === 'blue' && sel.action === 'pick') bluePickDecidePrompts.push(promptText);
          reply = { championId: sel.championId, coachCall: '按蓝图执行' };
        } else if (operation === 'bp_lock') {
          const seats = seatsForSide(side);
          reply = {
            seatAssignments: Object.fromEntries(seats.map((s) => [s, expected.draft.assignments[s].championId])),
            loadouts: Object.fromEntries(seats.map((s) => [s, expected.draft.assignments[s]])),
            playbook: expected.playbooks[side],
          };
        }
        return { content: JSON.stringify(reply), model: 'mock-4pillar', baseUrl: '', usedFallback: false, latencyMs: 5 };
      },
    };

    const privateNotes = bySeat((s) => `STRICT_PRIVATE_NOTE_FOR_${s}`);
    const { voiceRoomLog } = await runWarRoomDraft({
      mode: 'coach_only',
      enablePreDraftPitch: true,
      enablePreDraftBlueprint: true,
      catalog: LOL_CATALOG,
      client,
      fallbackCoaches: coaches,
      input,
      history: [],
      dossiers: { blue: makeDossiers('blue'), red: makeDossiers('red') },
      playerPrivateNotes: privateNotes,
      coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
      squadNames: { blue: 'USA', red: 'CHN' },
      playerSlots: Object.fromEntries(SEAT_IDS.map((s) => [s, s])) as Record<SeatId, string>,
    });

    // 10 pre-draft wishes + 2 blueprints + 20 decisions + 2 locks = 34 calls; ZERO mid-draft chatter
    expect(calls.filter((c) => c.operation === 'bp_wish')).toHaveLength(10);
    expect(calls.filter((c) => c.operation === 'bp_blueprint')).toHaveLength(2);
    for (const op of ['bp_discuss', 'bp_clash', 'bp_loadout_confirm']) {
      expect(calls.filter((c) => c.operation === op)).toHaveLength(0);
    }

    // Strict per-seat private note isolation during Phase 0 pitch
    for (const s of SEAT_IDS) {
      expect(wishPromptsBySeat[s]).toContain(`STRICT_PRIVATE_NOTE_FOR_${s}`);
      for (const other of SEAT_IDS) {
        if (other !== s) expect(wishPromptsBySeat[s]).not.toContain(`STRICT_PRIVATE_NOTE_FOR_${other}`);
      }
    }

    // B1 counterOnlyPicks & avoidPicks captured and surfaced to USA coach alongside Blueprint frontline pre-allocation
    const b1Wish = voiceRoomLog.wishlists.blue.find((w) => w.seatId === 'B1')!;
    expect(b1Wish.counterOnlyPicks).toEqual(['fiora', 'darius']);
    expect(b1Wish.avoidPicks).toEqual(['shen', 'ornn']);
    expect(voiceRoomLog.blueprints?.blue).toMatchObject({
      coreAxis: 'TOP_CARRY_131',
      strongSide: 'top',
      counterPickSeat: 'B1',
      frontlineProviderSeats: ['B2', 'B5'],
      fallbackUsed: false,
    });
    expect(bluePickDecidePrompts[0]).toContain('[本局你已锁定的建队主轴蓝图');
    expect(bluePickDecidePrompts[0]).toContain('核心主轴: TOP_CARRY_131 | 预设强侧: top | 预留后手康特席位: B1(top)');
    expect(bluePickDecidePrompts[0]).toContain('🛡️建队主轴前置令(TOP_CARRY_131)');
    expect(bluePickDecidePrompts[0]).toContain('后手康特刀=[fiora,darius]');
    expect(bluePickDecidePrompts[0]).toContain('🚫禁盲拿[shen(队员拒拿),ornn(队员拒拿)]');
  });
});
