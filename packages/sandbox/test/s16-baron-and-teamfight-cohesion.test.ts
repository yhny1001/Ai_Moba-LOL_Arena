import { expect, it, vi } from 'vitest';
import { DRAFT_STEPS, LOL_XP_CUMULATIVE_BY_LEVEL, RIFT_MAP_SPEC } from '@arena/protocol';
import type { ItemId, SeatControllerMap, SeatId, TickAction } from '@arena/protocol';
import { applyDraftSelection, createDraftState, generateHeuristicPlaybook, lockDraft, LOL_CATALOG, runHeuristicDraft } from '../../hero-catalog/src/index.js';
import { RiftWorld } from '../../rift-sim/src/world.js';
import { bySeat, experience, refresh } from '../../rift-sim/src/entities.js';
import { spawnMinion, updateBattlefield } from '../../rift-sim/src/battlefield.js';
import { buy } from '../../rift-sim/src/shop.js';
import { smiteDamage } from '../../rift-sim/src/combat.js';
import { createLolBaselineWorkspace, SeatWorkspace, createMatchSeatController } from '../src/index.js';

const workspace = createLolBaselineWorkspace(LOL_CATALOG);
const lineup = ['darius', 'kindred', 'lux', 'vayne', 'thresh', 'malphite', 'lee_sin', 'orianna', 'caitlyn', 'leona'];
const builds: ItemId[][] = [
  ['black_cleaver', 'plated_steelcaps', 'sterak_gage'], ['kraken_slayer', 'berserker_greaves', 'infinity_edge'],
  ['luden_echo', 'sorcerer_shoes', 'amp_tome'], ['kraken_slayer', 'berserker_greaves', 'infinity_edge'],
  ['locket', 'boots'],
];
const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
function fixture(slugs = lineup, active = (id: SeatId) => id.startsWith('B'), strategy = workspace) {
  const vm = createMatchSeatController(bySeat(() => strategy));
  const orders = bySeat(() => ({ intent: '', action: {} as TickAction, enemyNear: false }));
  const redRetreat = { active: false };
  const seats: SeatControllerMap = {
    ...vm, onTick(id, ctx) {
      if (redRetreat.active && ['R1', 'R2', 'R3'].includes(id)) {
        const home = RIFT_MAP_SPEC.bases.red.fountain.center, here = ctx.self.position, gap = distance(here, home);
        const targetPos = { x: Math.round(here.x + 390 * (home.x - here.x) / gap), y: Math.round(here.y + 390 * (home.y - here.y) / gap) };
        return { action: { move: { mode: 'path_to', target: home }, ...(!ctx.self.summoners[0].cooldownTicks && { instantCast: { slot: 'SUMMONER_1', targetPos } }) }, elapsedMs: 0 };
      }
      const reply = active(id) ? vm.onTick(id, ctx) : { action: {}, elapsedMs: 0 };
      orders[id].intent = reply.action.intentTag ?? '';
      orders[id].action = reply.action;
      const baron = ctx.sense.monsters.find(m => m.kind === 'baron' && (m.hp ?? 0) > 0);
      orders[id].enemyNear = !!baron && ctx.sense.visibleEnemies.some(e => e.hp && Math.min(distance(e.position, baron.position), distance(e.position, ctx.self.position)) <= 1600);
      return reply;
    }
  };
  const next = { blue: 0, red: 5 };
  const bans = LOL_CATALOG.filter(s => !slugs.includes(s.slug));
  let state = createDraftState({ fearlessDraft: false }), ban = 0;
  for (const s of DRAFT_STEPS) state = applyDraftSelection(state, s.action === 'ban' ? bans[ban++]!.slug : slugs[next[s.side]++]!, LOL_CATALOG);
  const assignments = bySeat((_, i) => ({ championId: slugs[i]!, summonerSpells: i % 5 === 1 ? ['flash', 'smite'] as const : ['flash', 'cleanse'] as const }));
  const draft = lockDraft(state, { catalog: LOL_CATALOG, assignments });
  const playbooks = { blue: generateHeuristicPlaybook('blue', draft, LOL_CATALOG), red: generateHeuristicPlaybook('red', draft, LOL_CATALOG) };
  const w = new RiftWorld({ matchId: 's16-cohesion', seed: 16231, catalog: LOL_CATALOG, draft, playbooks, seats, recordReplay: false });
  return { w, vm, orders, redRetreat };
}

function pit(active?: (id: SeatId) => boolean, slugs = lineup, equipment = builds) {
  const { w, vm, redRetreat, orders } = fixture(slugs, active);
  const m = w.monsters.find(u => u.kind === 'baron')!;
  const at = (dx: number, dy = 0) => ({ x: m.home.x + dx, y: m.home.y + dy });
  w.tick = 24000;
  for (const [i, h] of w.heroList.entries()) {
    // Solo lanes 13, jungle/bot 12, support 10. Carries have up to two finished items plus boots.
    const level = [13, 12, 13, 12, 10][i % 5]!;
    experience(h, LOL_XP_CUMULATIVE_BY_LEVEL[level - 1]!, w.tick);
    if (h.side === 'blue') {
      h.gold = 8500;
      for (const item of equipment[i]!) expect(buy(h, item, w.tick), item).toBe(true);
      h.gold = 100;
      w.place(h, at([100, 660, -480, -450, 145][i]!, [60, 0, 50, -120, -70][i]!));
    } else w.place(h, RIFT_MAP_SPEC.bases.red.fountain.center);
    h.hp = h.maxHp; h.mana = h.maxMana;
  }
  updateBattlefield(w); w.fog.refresh();
  expect(m.hp).toBe(m.maxHp); expect(m.hp).toBeGreaterThan(17000);
  w.bus.deliver(w.heroes.B1, { kind: 'PROPOSE', intent: 'START_BARON', targetId: m.id, rallyPos: m.home, etaTicks: 0, invitedSeats: ['B2', 'B3', 'B4', 'B5'] });
  return { w, vm, m, at, redRetreat, orders };
}

it.each(['uncontested', 'wall', 'peel', 'lateContest', 'secure'] as const)('executes a full-health 20-minute Baron call (%s)', async mode => {
  const { w, vm, m, at, redRetreat, orders } = pit(), jungler = w.heroes.B2;
  try {
    const actual = w.damage.bind(w), attacks = new Set<string>(), spellTicks = new Set<number>();
    let executeDistance = Infinity, locked = false, exposed = false, peeled = false;
    const preExposedTokens = new WeakSet<object>();
    const spellSeats = new Set<SeatId>(), focusSeats = new Set<SeatId>();
    let visibleFrames = 0;
    const tagHistory = bySeat(() => [] as string[]);
    const postContactAttacks = new Set<SeatId>(); let contactTick = Infinity;
    const proposal = w.bus.contracts.blue!.proposalId;
    vi.spyOn(w, 'damage').mockImplementation((...args) => {
      const [src, dst, , type, hit, , cast] = args, before = dst.hp;
      const dealt = actual(...args);
      if (src?.type === 'hero' && src.side === 'blue' && dealt > 0) {
        if (dst === m && hit === 'attack') { attacks.add(src.seatId); if (exposed) postContactAttacks.add(src.seatId); }
        if (dst === m && cast?.slot && ['Q', 'W', 'E'].includes(cast.slot)) {
          spellTicks.add(w.tick);
          spellSeats.add(src.seatId);
        }
        if (dst === m && src === jungler && type === 'true' && !dst.hp && before <= smiteDamage(jungler, w.tick))
          executeDistance = distance(jungler.position, m.position);
        if (dst.type === 'hero' && dst.side === 'red' && exposed && !(cast && preExposedTokens.has(cast.credit ?? cast))) peeled = true;
      }
      return dealt;
    });
    expect(distance(jungler.position, m.home)).toBeGreaterThan(550);
    for (let n = 0; n < 600 && m.hp; n++) {
      // Darius's passive armor penetration shifts the 18% crossing ahead of the team's finishing volley.
      // Keep that contest and exercise the committed finish at two Smites of remaining health.
      const entryHp = mode === 'secure' ? smiteDamage(jungler, w.tick) * 2 : m.maxHp * (mode === 'lateContest' ? .18 : .8);
      if (!exposed && mode !== 'uncontested' && m.hp <= entryHp) {
        if (mode === 'secure') expect(m.hp).toBeGreaterThan(smiteDamage(jungler, w.tick));
        exposed = true; contactTick = w.tick;
        for (const p of w.projectiles) preExposedTokens.add(p.token.credit ?? p.token);
        for (const [i, h] of w.teams.red.slice(0, mode === 'wall' ? 2 : 3).entries()) w.place(h, at(mode === 'wall' ? 1430 : 450, i * 55));
        if (mode === 'wall') {
          for (const enemy of w.teams.red.slice(0, 2)) {
            expect(w.nav.isWalkable(enemy.position)).toBe(true);
            expect(w.nav.clear(m.home, enemy.position)).toBe(false);
          }
        }
        w.fog.refresh();
      }
      w.step();
      if (mode === 'peel' && peeled && focusSeats.size === 5) redRetreat.active = true;
      if (exposed && w.teams.blue.some(h => orders[h.seatId].enemyNear)) visibleFrames++;
      for (const h of w.teams.blue) {
        const { action, enemyNear } = orders[h.seatId];
        if (exposed && enemyNear) {
          if (action.intentTag === '集火英雄' || [action.cast, action.instantCast].some(c => c?.targetUnitId === 'R2')) focusSeats.add(h.seatId);
          for (const c of [action.cast, action.instantCast]) if (c && ['Q', 'W', 'E', 'R'].includes(c.slot))
            expect(c.targetUnitId).not.toBe(m.id);
        }
      }
      for (const h of w.teams.blue) {
        expect(h.recallAt, h.seatId + ' recalled at tick ' + w.tick).toBe(0);
        const history = tagHistory[h.seatId];
        if (h.intent && h.intent !== history.at(-1)) history.push(h.intent);
      }
      const c = w.bus.contracts.blue;
      if (m.hp) {
        expect(c?.proposalId).toBe(proposal);
        if (c?.status === 'LOCKED_CONTRACT') locked = true;
        if (locked) expect(c?.status).toBe('LOCKED_CONTRACT');
      }
    }
    expect(m.hp).toBe(0); expect(locked).toBe(true); expect(w.bus.contracts.blue).toBeNull();
    expect(w.events.some(e => e.kind === 'cast' && e.tick === w.tick && e.slot === 'SUMMONER_2' && e.seatId === 'B2' && e.targetId === m.id)).toBe(true);
    expect(executeDistance).toBeLessThanOrEqual(550);
    expect(attacks.size).toBe(5);
    if (mode === 'uncontested') {
      expect(spellTicks.size).toBeGreaterThanOrEqual(6);
      expect([...spellSeats]).toEqual(expect.arrayContaining(['B1', 'B5']));
    }
    if (mode === 'wall') expect(postContactAttacks.size).toBe(5);
    if (mode === 'peel') expect(focusSeats.size).toBe(5);
    if (mode !== 'uncontested') expect(visibleFrames).toBeGreaterThan(0);
    if (mode !== 'uncontested') expect(contactTick).toBeLessThan(w.tick);
    for (const h of w.teams.blue) {
      const history = tagHistory[h.seatId];
      expect(history).not.toContain('等待队友');
      expect(history).toContain('争夺史诗资源');
      expect(history.slice(history.indexOf('争夺史诗资源'))).not.toContain('推线');
    }
    expect(peeled).toBe(mode === 'peel' || mode === 'lateContest');
    if (mode === 'lateContest') {
      expect(focusSeats.has('B2')).toBe(true);
      const history = tagHistory.B2;
      expect(history.lastIndexOf('争夺史诗资源')).toBeGreaterThan(history.lastIndexOf('集火英雄'));
    }
    expect(w.heroList.flatMap(h => h.bill.faults)).toEqual([]);
    console.info('Baron', mode, (w.tick - 24000) / 20, 's, Smite distance', executeDistance, 'spell ticks', spellTicks.size, 'seats', [...spellSeats], 'visible frames', visibleFrames);
  } finally { await vm.close(); }
});

it('secures Baron immediately at the outer edge of Smite range', async () => {
  const { w, vm, m, at } = pit();
  try {
    const h = w.heroes.B2;
    w.place(h, at(525)); m.hp = smiteDamage(h, w.tick); w.fog.refresh();
    w.step();
    expect(w.events).toContainEqual(expect.objectContaining({ kind: 'cast', seatId: 'B2', slot: 'SUMMONER_2', targetId: m.id }));
    expect(m.hp).toBe(0);
  } finally { await vm.close(); }
});

it('reduces rapid intent reversals in the same ten-seat natural match', async () => {
  const seats = createMatchSeatController(bySeat(() => workspace));
  try {
    const { lockedDraft: draft, playbooks } = runHeuristicDraft({ catalog: LOL_CATALOG });
    // Identical seed, draft and ten independent seat VMs as db4c5be1.
    const w = new RiftWorld({ matchId: 's16-cohesion', seed: 16231, catalog: LOL_CATALOG, draft, playbooks, seats, recordReplay: false });
    while (w.step()) { /* simulate to nexus destruction */ }
    const history = bySeat(() => [] as { tick: number; intentTag: string }[]);
    let flips = 0, waits = 0, intents = 0;
    for (const e of w.events) if (e.kind === 'intent') {
      intents++;
      const list = history[e.seatId], a = list.at(-2), b = list.at(-1);
      if (a && b && a.intentTag === e.intentTag && b.intentTag !== e.intentTag && e.tick - a.tick <= 45) {
        flips++;
        if ([a.intentTag, b.intentTag].sort().join('|') === ['推线', '等待队友'].sort().join('|')) waits++;
      }
      list.push(e);
    }
    process.stdout.write('Natural match ' + JSON.stringify({ticks: w.tick, intents, flips, waits,
      flipsPer1000: 1000 * flips / intents, waitsPer1000: 1000 * waits / intents}) + '\n');
    expect(w.structures.some(s => s.kind === 'nexus' && !s.hp)).toBe(true);
    expect(w.heroList.flatMap(h => h.bill.faults)).toEqual([]);
    const previous = { intents: 4650, flips: 473, waits: 223 };
    expect(flips).toBeLessThan(previous.flips);
    expect(waits).toBeLessThan(previous.waits);
    expect(flips / intents).toBeLessThanOrEqual(.81 * previous.flips / previous.intents);
    expect(waits / intents).toBeLessThanOrEqual(.50 * previous.waits / previous.intents);
  } finally { await seats.close(); }
}, 10 * 60 * 1000);

it.each(['karthus', 'katarina', 'miss_fortune', 'malzahar', 'fiddlesticks'])('%s keeps its R channel on the second decision frame', async slug => {
  const { w, vm, orders } = fixture([slug, ...lineup.slice(1, 5), 'sion', ...lineup.slice(6)], id => id === 'B1');
  try {
    const h = w.heroes.B1, target = w.heroes.R1;
    w.tick = 24000;
    target.runeFx = undefined;
    refresh(target, w.tick);
    for (const u of w.heroList) {
      experience(u, LOL_XP_CUMULATIVE_BY_LEVEL[u === h ? 10 : 15]!, w.tick);
      w.place(u, RIFT_MAP_SPEC.bases[u.side].fountain.center);
    }
    w.place(h, { x: 7700, y: 8000 });
    for (const [i, u] of w.teams.red.slice(0, 3).entries()) w.place(u, { x: 7950, y: 8000 + 35 * i });
    for (const [i, u] of w.teams.blue.slice(1).entries()) w.place(u, { x: 7600, y: 8050 + i * 30 });
    for (const slot of ['Q', 'W', 'E'] as const) h.skills[slot].cooldownTicks = 400;
    w.fog.refresh();
    const hits: number[] = [], beam: number[] = [];
    const apply = w.skills.hit.bind(w.skills);
    vi.spyOn(w.skills, 'hit').mockImplementation((...args) => {
      const before = target.hp, result = apply(...args);
      if (args[0] === h && args[1] === target && args[4].slot === 'R' && target.hp < before) {
        hits.push(w.tick);
        if (slug === 'malzahar' && args[5] === .1) beam.push(w.tick);
      }
      return result;
    });
    let castTick = 0;
    for (let n = 0; n < 100 && !castTick; n++) {
      w.step();
      if (w.events.some(e => e.kind === 'cast' && e.seatId === 'B1' && e.slot === 'R')) castTick = w.tick;
    }
    expect(castTick, `${slug}: ${h.intent}`).toBeGreaterThan(0);
    const start = { ...h.position };
    w.step();
    expect(orders.B1.action.move?.mode).toBe('stop');
    expect(orders.B1.action.cast).toBeUndefined();
    expect(w.fog.self(h).castLockTicksRemaining).toBeGreaterThan(0);
    expect(h.position).toEqual(start);
    for (let i = 0; i < 135; i++) w.step();
    console.info('R waves', slug, hits.map(t => t - castTick));
    if (slug === 'karthus') expect(hits).toEqual([castTick + 60]);
    if (slug === 'katarina') expect(hits).toHaveLength(15);
    if (slug === 'miss_fortune') expect(hits).toHaveLength(14);
    if (slug === 'malzahar') expect(beam).toEqual(Array.from({ length: 10 }, (_, i) => castTick + i * 5));
    if (slug === 'fiddlesticks') expect(hits).toHaveLength(20);
    expect(h.bill.faults).toEqual([]);
  } finally { await vm.close(); }
});

it('stays outside 860 at an uncovered turret for 120 ticks without reversing course repeatedly', async () => {
  const { w, vm } = fixture(lineup, id => id === 'B3');
  try {
    const h = w.heroes.B3, tower = w.structures.find(s => s.id === 'red-mid-outer')!;
    w.tick = 18005;
    for (const u of w.heroList) {
      experience(u, LOL_XP_CUMULATIVE_BY_LEVEL[9]!, w.tick);
      w.place(u, RIFT_MAP_SPEC.bases[u.side].fountain.center);
    }
    const home = RIFT_MAP_SPEC.bases.blue.fountain.center, span = distance(home, tower.position);
    w.place(h, { x: Math.round(tower.position.x + 900 * (home.x - tower.position.x) / span), y: Math.round(tower.position.y + 900 * (home.y - tower.position.y) / span) });
    w.fog.refresh();
    let extreme = distance(h.position, tower.position), direction = 0, turns = 0;
    for (let i = 0; i < 120; i++) {
      w.step();
      const d = distance(h.position, tower.position);
      expect(d).toBeGreaterThan(860);
      if ((direction >= 0 && d >= extreme) || (direction <= 0 && d <= extreme)) {
        if (!direction) direction = Math.sign(d - extreme);
        extreme = d;
      } else if (Math.abs(d - extreme) > 80) { turns++; direction = -direction; extreme = d; }
    }
    expect(turns).toBeLessThanOrEqual(1);
    const intents = w.events.flatMap(e => e.kind === 'intent' && e.seatId === h.seatId ? [e.intentTag] : []);
    expect(intents.length).toBeGreaterThan(0);
    expect(intents).not.toContain('脱离防御塔');
    expect(h.bill.faults).toEqual([]);
  } finally { await vm.close(); }
});

it('leaves regroup immediately when two allies arrive and stays with the grouped engagement', async () => {
  const { w, vm, orders } = fixture(lineup, id => id === 'B3');
  try {
    w.tick = 18005;
    const h = w.heroes.B3;
    for (const u of w.heroList) {
      experience(u, LOL_XP_CUMULATIVE_BY_LEVEL[10]!, w.tick);
      w.place(u, RIFT_MAP_SPEC.bases[u.side].fountain.center);
    }
    w.place(h, { x: 7550, y: 7900 });
    for (const [i, u] of w.teams.red.slice(0, 3).entries()) w.place(u, { x: 8000, y: 7900 + i * 60 });
    w.fog.refresh(); w.step(); expect(h.intent).toBe('等待队友');
    for (const [i, u] of w.teams.blue.slice(0, 2).entries()) w.place(u, { x: h.position.x - 100, y: h.position.y + i * 60 });
    w.fog.refresh();
    for (let i = 0; i < 45; i++) { w.step(); expect(orders.B3.intent).not.toBe('等待队友'); }
    expect(h.bill.faults).toEqual([]);
  } finally { await vm.close(); }
});

it('keeps a retreating pair together after the enemy carry flashes until a third ally joins', async () => {
  const { w, vm } = fixture(lineup, id => id === 'B3');
  try {
    w.tick = 18005;
    for (const u of w.heroList) w.place(u, RIFT_MAP_SPEC.bases[u.side].fountain.center);
    const h = w.heroes.B3;
    w.place(h, { x: 7550, y: 7900 });
    w.place(w.heroes.B4, { x: 7450, y: 7950 });
    w.place(w.heroes.R2, { x: 7800, y: 7900 });
    w.place(w.heroes.R5, { x: 7850, y: 8000 });
    w.place(w.heroes.R4, { x: 8300, y: 7900 });
    w.fog.refresh();
    const ctx = w.tickContext('B3');
    const enemies = ctx.sense.visibleEnemies.map(e => e.seatId === 'R4' ?
      { ...e, observedCasts: [{ slot:'SUMMONER_1' as const, tick:w.tick, summonerSpell:'flash' as const }] } : e);
    expect(enemies).toHaveLength(3);
    const first = vm.onTick('B3', { ...ctx, sense:{ ...ctx.sense, visibleEnemies:enemies } });
    expect(first.error).toBeUndefined();
    expect(first.action.intentTag).toBe('等待队友');
    expect(first.action.move).not.toEqual({ mode:'path_to', target:w.heroes.R4.position });
    w.place(w.heroes.B5, { x: 7450, y: 7850 });
    w.tick++;
    w.fog.refresh();
    const grouped = vm.onTick('B3', w.tickContext('B3'));
    expect(grouped.error).toBeUndefined();
    expect(grouped.action.intentTag).toBe('集火英雄');
  } finally { await vm.close(); }
});

it('moves an opposing jungler into the pit to steal a Baron opened by five enemies', async () => {
  let steal = false;
  const { w, vm, m, at } = pit(id => id.startsWith('B') || id === 'R2' && steal);
  try {
    const jungler = w.heroes.R2;
    w.heroes.B2.summoners[1].cooldownTicks = 1000;
    for (let i = 0; i < 600 && m.hp; i++) {
      if (!steal && m.hp <= smiteDamage(jungler, w.tick) * 2) {
        steal = true; w.place(jungler, at(780)); w.fog.refresh();
        expect(distance(jungler.position, m.position)).toBeGreaterThan(550);
      }
      w.step();
    }
    expect(steal).toBe(true);
    expect(m.hp).toBe(0);
    expect(w.events).toContainEqual(expect.objectContaining({ kind: 'cast', seatId: 'R2', slot: 'SUMMONER_2', targetId: m.id, tick: w.tick }));
    expect(w.events).toContainEqual(expect.objectContaining({ kind: 'epic_objective', slayer: 'R2', stolen: true, tick: w.tick }));
    expect(distance(jungler.position, m.position)).toBeLessThanOrEqual(550);
    expect(w.bus.contracts.blue).toBeNull();
    console.info('Stolen Baron', (w.tick - 24000) / 20, 's, Smite distance', distance(jungler.position, m.position));
  } finally { await vm.close(); }
});

it('weaves short-cooldown damaging spells from all five roles into an engaged Baron', async () => {
  const champions = ['darius', 'karthus', 'cassiopeia', 'ezreal', 'karma', ...lineup.slice(5)];
  const equipment: ItemId[][] = [
    builds[0]!, ['liandry_mask', 'sorcerer_shoes', 'shadowflame'], ['seraphs_embrace', 'liandry_mask'],
    ['trinity_force', 'lucidity_boots', 'muramana'], ['luden_echo', 'lucidity_boots', 'amp_tome'],
  ];
  const { w, vm, m } = pit(undefined, champions, equipment);
  try {
    const hitTicks = bySeat(() => new Set<number>());
    const slots = bySeat(() => new Set<string>());
    const actual = w.damage.bind(w);
    vi.spyOn(w, 'damage').mockImplementation((...args) => {
      const [hero, target, , , hit, , token] = args;
      const wasEngaged = m.hp < m.maxHp;
      const dealt = actual(...args);
      const slot = token?.slot;
      if (hero?.type === 'hero' && hero.side === 'blue' && target === m && wasEngaged && dealt > 0 &&
          hit === 'spell' && slot && slot !== 'R' &&
          hero.spec.kit[slot].cooldownTicksByRank[hero.skills[slot].rank - 1]! <= 180) {
        hitTicks[hero.seatId].add(w.tick);
        slots[hero.seatId].add(slot);
      }
      return dealt;
    });
    for (let i = 0; i < 600 && m.hp; i++) w.step();
    console.info('Short-CD Baron hits', (w.tick - 24000) / 20, 's', w.teams.blue.map(h => [h.seatId, h.spec.slug, [...slots[h.seatId]], hitTicks[h.seatId].size]));
    for (const h of w.teams.blue) expect(hitTicks[h.seatId].size, h.spec.slug).toBeGreaterThanOrEqual(2);
    expect(m.hp).toBe(0);
    expect(w.heroList.flatMap(h => h.bill.faults)).toEqual([]);
  } finally { await vm.close(); }
});

it.each([true,false])('uses the Herald eye on an escorted push only when healthy (%s)', async healthy => {
  const {w,vm}=fixture(lineup,id=>id==='B2');
  try {
    w.tick=19001;
    const h=w.heroes.B2, turret=w.turrets.find(s=>s.id==='red-mid-outer')!;
    expect(buy(h,'dorans_blade',w.tick)).toBe(true);
    h.heraldEye=true; h.wardCharges=0;
    const approach={x:turret.position.x-900,y:turret.position.y-900};
    w.place(h,approach); h.hp=healthy ? h.maxHp : Math.round(h.maxHp*0.10);
    for(const u of w.teams.red) w.place(u,RIFT_MAP_SPEC.bases.red.fountain.center);
    spawnMinion(w,'blue','mid','melee',{x:approach.x+200,y:approach.y+200});
    w.fog.refresh(); w.step();
    expect(h.heraldEye).toBe(!healthy);
    expect(w.deployables.some(d=>d.kind==='herald' && d.owner===h && d.lane==='mid')).toBe(healthy);
  } finally { await vm.close(); }
});

it('secures an epic monster before using the carried Herald', async () => {
  const {w,vm,m,at}=pit(id=>id==='B2');
  try {
    const h=w.heroes.B2; h.heraldEye=true;
    w.place(h,at(450)); m.hp=smiteDamage(h,w.tick); w.fog.refresh(); w.step();
    expect(m.hp).toBe(0);
    expect(h.heraldEye).toBe(true);
    expect(w.deployables.some(d=>d.kind==='herald')).toBe(false);
  } finally { await vm.close(); }
});

it('places a control ward while keeping the Herald eye for a push', async () => {
  const { w, vm } = fixture(lineup, id => id === 'B5');
  try {
    w.tick = 2000;
    const h = w.heroes.B5;
    expect(buy(h, 'control_ward', w.tick)).toBe(true);
    h.heraldEye = true;
    h.wardCharges = 0;
    w.place(h, RIFT_MAP_SPEC.pits.dragon.center);
    w.fog.refresh();
    w.step();
    expect(h.heraldEye).toBe(true);
    expect(w.deployables.some(d => d.owner === h && d.kind === 'control')).toBe(true);
  } finally { await vm.close(); }
});

it('keeps a contested wave retreat across a single retreat step, then advances when the threat leaves', async () => {
  const slugs = [...lineup]; slugs[2] = 'vel_koz'; slugs[7] = 'ziggs';
  // Exercise the fallback used when the lane specialist yields a disputed, unripe wave.
  const strategy = SeatWorkspace.fromFiles({ ...workspace.files, 'index.js': `
    const macro = require('./macro'), base = require('./base');
    exports.createAgent = () => ({ onTick(ctx) {
      const order = macro(ctx,ctx.playbook);
      order.laneAction = undefined;
      order.waveState = 'EVEN';
      return base(ctx,order);
    } });
  ` });
  const { w, vm, orders } = fixture(slugs, id => id === 'R3', strategy);
  try {
    w.tick = 8683;
    const caster = w.heroes.R3, rival = w.heroes.B3;
    for (const h of w.heroList) w.place(h, RIFT_MAP_SPEC.bases[h.side].fountain.center);
    for (const h of [caster,rival]) experience(h,LOL_XP_CUMULATIVE_BY_LEVEL[6]!,w.tick);
    caster.hp = Math.floor(caster.maxHp * 0.58);
    spawnMinion(w, 'red', 'mid', 'ranged', { x: 8970, y: 9084 });
    spawnMinion(w, 'red', 'mid', 'ranged', { x: 9051, y: 9049 });
    spawnMinion(w, 'blue', 'mid', 'ranged', { x: 8625, y: 8629 });
    const wave = spawnMinion(w, 'blue', 'mid', 'ranged');
    wave.hp = 211; w.place(wave, { x: 8675, y: 8612 });
    for (const [x, y, ex, ey] of [[9124,9019,8624,8710],[9135,9029,8633,8696]] as const) {
      w.place(caster, { x, y }); w.place(rival, { x: ex, y: ey });
      w.fog.refresh(); w.step();
      expect(orders.R3.intent).toBe('等待队友');
    }
    w.place(rival, RIFT_MAP_SPEC.bases.blue.fountain.center);
    w.fog.refresh(); w.step();
    expect(orders.R3.action.move?.mode).toBe('path_to');
    expect(orders.R3.intent).not.toBe('等待队友');
  } finally { await vm.close(); }
});

it('keeps a losing retreat when the farm handoff supplies only a forward path and allows a ready attack', async () => {
  const slugs = [...lineup]; slugs[2] = 'vel_koz'; slugs[7] = 'ziggs';
  // Exercise the fallback used when the lane specialist yields a disputed, unripe wave.
  const strategy = SeatWorkspace.fromFiles({ ...workspace.files, 'index.js': `
    const macro = require('./macro'), base = require('./base');
    exports.createAgent = () => ({ onTick(ctx) {
      const order = macro(ctx,ctx.playbook);
      order.laneAction = ctx.tick === 8684 ? () => ({move:{mode:'path_to',target:order.focus.position},intentTag:'等待补刀'}) :
        ctx.tick === 8685 ? () => ({move:{mode:'stop'},cast:{slot:'AA',targetUnitId:order.wave[0].id},intentTag:'补刀'}) : undefined;
      order.waveState = 'EVEN';
      return base(ctx,order);
    } });
  ` });
  const { w, vm, orders } = fixture(slugs, id => id === 'R3', strategy);
  try {
    w.tick = 8683;
    const caster = w.heroes.R3, rival = w.heroes.B3;
    for (const h of w.heroList) w.place(h, RIFT_MAP_SPEC.bases[h.side].fountain.center);
    for (const h of [caster,rival]) experience(h,LOL_XP_CUMULATIVE_BY_LEVEL[6]!,w.tick);
    caster.hp = Math.floor(caster.maxHp * 0.58);
    spawnMinion(w, 'red', 'mid', 'ranged', { x: 8970, y: 9084 });
    spawnMinion(w, 'red', 'mid', 'ranged', { x: 9051, y: 9049 });
    spawnMinion(w, 'blue', 'mid', 'ranged', { x: 8625, y: 8629 });
    const wave = spawnMinion(w, 'blue', 'mid', 'ranged');
    wave.hp = 211; w.place(wave, { x: 8675, y: 8612 });
    for (const [x, y, ex, ey] of [[9124,9019,8624,8710],[9135,9029,8633,8696]] as const) {
      w.place(caster, { x, y }); w.place(rival, { x: ex, y: ey });
      w.fog.refresh(); w.step();
      expect(orders.R3.intent).toBe('等待队友');
    }
    w.place(wave,{x:caster.position.x-90,y:caster.position.y});
    w.fog.refresh(); w.step();
    expect(orders.R3.action.cast?.slot).toBe('AA');
  } finally { await vm.close(); }
});

it('keeps a normal spell windup stationary while using legal instant Smite on an executable epic', async () => {
  const {w,vm,m,at}=pit(id=>id==='B2');
  try {
    const h=w.heroes.B2;
    w.place(h,at(206)); h.castLockUntil=w.tick+12;
    const lock=h.castLockUntil, position={...h.position}, damage=smiteDamage(h,w.tick);
    m.hp=damage+1; w.fog.refresh(); w.step();
    expect(h.summoners[1].cooldownTicks).toBe(0);
    m.hp=damage-3; h.suppressed=w.tick+3; w.step();
    expect(h.summoners[1].cooldownTicks).toBe(0);
    h.suppressed=0; w.step();
    expect(w.events).toContainEqual(expect.objectContaining({kind:'cast',seatId:'B2',slot:'SUMMONER_2',targetId:m.id}));
    expect(h.position).toEqual(position);
    expect(h.castLockUntil).toBe(lock);
    expect(m.hp).toBe(0);
  } finally {await vm.close();}
});

it('farms after an unaided dragon attempt exhausted its health budget and returns with help or an executable dragon', async () => {
  const {w,vm,orders}=fixture(lineup,id=>id==='B2');
  try {
    w.tick=7000;
    updateBattlefield(w);
    const dragon=w.monsters.find(m=>m.kind==='elemental_dragon')!;
    const h=w.heroes.B2;
    h.gold=1000; expect(buy(h,'dorans_ring',w.tick)).toBe(true);
    w.place(h,{x:dragon.home.x+200,y:dragon.home.y});
    const bear=w.heroes.B1;
    for (const ally of w.heroList) if (ally!==h) w.place(ally,RIFT_MAP_SPEC.bases[ally.side].fountain.center);
    const step=()=>{w.fog.refresh();w.step();return orders.B2.action;};
    dragon.hp=dragon.maxHp; h.hp=h.maxHp;
    expect(step().intentTag).toBe('争夺史诗资源');
    h.hp=Math.floor(h.maxHp*0.15); dragon.hp=Math.floor(dragon.maxHp*0.78);
    expect(['脱战补给','重整补给']).toContain(step().intentTag);
    h.hp=h.maxHp; dragon.hp=dragon.maxHp;
    const retry=step();
    expect(retry.intentTag).not.toBe('争夺史诗资源');
    w.place(bear,{x:dragon.home.x+300,y:dragon.home.y});bear.hp=bear.maxHp;
    expect(step().intentTag).toBe('争夺史诗资源');
    w.place(bear,RIFT_MAP_SPEC.bases.blue.fountain.center);
    dragon.hp=smiteDamage(h,w.tick);h.summoners[1].cooldownTicks=0;
    expect(step().instantCast).toMatchObject({slot:'SUMMONER_2',targetUnitId:dragon.id});
    expect(dragon.hp).toBe(0);
  } finally {await vm.close();}
});

it('decides late low-health resupply before a passive wave approach while preserving ready attacks', async () => {
  const strategy = workspace.withFile('index.js', `const macro=require('./macro'),base=require('./base');
    exports.createAgent=()=>({onTick(ctx) {
      const order=macro(ctx,ctx.playbook), creep=order.wave[0];
      order.laneAction=()=>ctx.tick===19262 ? {move:{mode:'stop'},cast:{slot:'AA',targetUnitId:creep.id},intentTag:'补刀'} :
        {move:{mode:'path_to',target:creep.position},intentTag:'等待补刀'};
      return base(ctx,order);
    }});`);
  const {w,vm,orders}=fixture(lineup,id=>id==='R3',strategy);
  try {
    w.tick=19261;
    for (const h of w.heroList) w.place(h,RIFT_MAP_SPEC.bases[h.side].fountain.center);
    const h=w.heroes.R3;
    w.place(h,{x:9373,y:9302});
    w.place(w.heroes.B3,{x:8550,y:8490});
    h.hp=Math.floor(h.maxHp*.38);
    spawnMinion(w,'blue','mid','siege',{x:9200,y:9100});
    const decide=()=>{w.fog.refresh();w.step();return orders.R3.action;};
    expect(decide().intentTag).toBe('脱战补给');
    expect(decide().cast?.slot).toBe('AA');
    h.hp=h.maxHp;
    expect(decide().intentTag).toBe('等待补刀');
  } finally {await vm.close();}
});

it('reserves each living carry for its own full wave before a distant ordinary dragon', async () => {
  const strategy = workspace.withFile('index.js', `const macro=require('./macro'),jungle=require('./jungle');
    exports.createAgent=()=>({onTick(ctx) {
      const o=macro(ctx,ctx.playbook);
      return {intentTag:[o.lane,o.farmFirst,jungle(ctx,o)?.kind || 'wave'].join('/')};
    }});`);
  const { w, vm, orders } = fixture(lineup, id => id.startsWith('B'), strategy);
  try {
    w.tick = 19000;
    const pit = RIFT_MAP_SPEC.pits.dragon.center;
    updateBattlefield(w);
    const dragon = w.monsters.find(m => m.kind === 'elemental_dragon')!;
    dragon.hp = Math.floor(dragon.maxHp / 2);
    w.place(w.heroes.B2, pit);
    for (const [seat, lane] of [['B1','top'],['B3','mid'],['B4','bot']] as const) {
      w.place(w.heroes[seat], { x: pit.x - 2600, y: pit.y });
      const site = w.turrets.find(t => t.id === 'blue-' + lane + '-outer')!;
      for (let i=0; i<3; i++) spawnMinion(w, 'red', lane, 'melee', { x: site.position.x + 250, y: site.position.y + 70*i });
    }
    w.fog.refresh(); w.step();
    expect([orders.B1.intent, orders.B3.intent, orders.B4.intent]).toEqual(['top/true/wave','mid/true/wave','bot/true/wave']);
    w.place(w.heroes.B4, { x: pit.x - 1000, y: pit.y });
    w.fog.refresh(); w.step();
    expect(orders.B4.intent).toBe('bot/true/elemental_dragon');
  } finally { await vm.close(); }
});

it('holds an uncrashed wave with health or a potion and finishes a critical retreat after reaching shelter', async () => {
  const strategy = workspace.withFile('index.js', `const macro=require('./macro'),base=require('./base');
    exports.createAgent=()=>({onTick(ctx) {return base(ctx,macro(ctx,ctx.playbook));}});`);
  const { w, vm, orders } = fixture(lineup, id => id === 'B3', strategy);
  try {
    w.tick = 5000;
    const h=w.heroes.B3, foe=w.heroes.R3;
    const lane={x:7200,y:7200};
    w.place(h,lane); w.place(foe,{x:7900,y:7900});
    spawnMinion(w,'red','mid','melee',{x:7350,y:7350});
    h.gold=1800;
    const step=()=>{ w.fog.refresh(); w.step(); return orders.B3.action; };
    h.hp=Math.ceil(h.maxHp*0.21);
    expect(step().intentTag).not.toMatch(/补给|回城/);
    h.potionUntil=w.tick+80; h.hp=Math.ceil(h.maxHp*0.16);
    expect(step().intentTag).not.toMatch(/补给|回城/);
    h.hp=Math.floor(h.maxHp*0.12);
    expect(step()).toMatchObject({intentTag:'脱战补给',move:{mode:'path_to'}});
    w.place(foe,RIFT_MAP_SPEC.bases.red.fountain.center);
    w.place(h,{x:5300,y:5300}); h.hp=Math.ceil(h.maxHp*0.39); w.tick+=65;
    expect(step().move?.mode).toBe('recall');
    expect(step().move).toBeUndefined();
  } finally { await vm.close(); }
});
