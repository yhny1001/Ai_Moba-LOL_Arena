import { RiftWorld } from '@arena/rift-sim';
import { expect, it } from 'vitest';
import { LOL_CATALOG } from '../../hero-catalog/src/index.js';
import { spawnMinion } from '../../rift-sim/src/battlefield.js';
import { laneSafety, towerSafety } from '../src/lane-safety.js';
import { smokeTestWorkspace, smokeTestWorkspaceScenarios } from '../src/scenario.js';
import { lolArena } from '../../rift-sim/test/fixtures.js';
import { SeatRuntime, type SeatStep } from '../src/runner.js';

it('queries the current fog projection from the same borrowed context and drops removed decision helpers', async () => {
  const { w, h, e, ally } = lolArena('orianna', 'lux', 'malphite');
  w.place(ally, { x: 7800, y: 8000 });
  e.stunned = 9;
  e.marks.partial = { sourceSeat: 'B2', stacks: 2, maxStacks: 3, expiresTick: 90 };
  e.marks.hostile = { sourceSeat: 'R2', stacks: 1, maxStacks: 3, expiresTick: 90 };
  e.marks.expired = { sourceSeat: 'B2', stacks: 1, maxStacks: 3, expiresTick: 0 };
  w.fog.refresh();
  const ctx = w.fog.borrowed(h);
  const vm = new SeatRuntime({ 'tower-safety.js': towerSafety, 'lane-safety.js': laneSafety, 'index.js': `const { comboWindows } = require('./lane-safety');
    let previous, roster;
    exports.createAgent = () => ({ onMatchStart(init) {
      roster = init.roster;
      if (init.roster.B2.kit.R.name.length === 0 || init.roster.B2.summoners.length !== 2) throw Error('missing roster metadata');
    }, onTick(ctx) {
      const t = ctx.tactics, windows = comboWindows(ctx, roster);
      if ('synergyWith' in t || 'findComboWindows' in t) throw Error('removed host helper');
      if (previous) {
        if (windows.chainCcTargets.length || t.ccLockTicks('R1') || t.alliedMarksOn('R1').length) throw Error('fog');
        if (previous.position.x !== 7900) throw Error('old frame');
        return { intentTag: 'hidden' };
      }
      if (t.heroSpec('orianna').slug !== 'orianna' || t.heroSpec('missing') !== null) throw Error('catalog');
      if (ctx.sense.visibleEnemies[0].stunnedTicks !== 9 || t.ccLockTicks('R1') !== 9 || t.stasisTicks('R1') !== 0) throw Error('control');
      const marks = t.alliedMarksOn('R1');
      if (marks.length !== 1 || marks[0].remainingStacks !== 1) throw Error('marks');
      previous = windows.chainCcTargets[0];
      const spec = t.heroSpec('orianna');
      for (const value of [spec, spec.kit, spec.kit.Q.primitives, marks, marks[0]]) {
        if (!Object.isFrozen(value)) throw Error('tactics result must be deeply frozen');
      }
      if (!windows.vanguardAllies.some(a => a.seatId === 'B2')) throw Error('engage');
      return { commsOp: {kind:'PROPOSE', intent:'GANK', tactic:'CROSS_MAP_SYNC', invitedSeats:['B2'], anchorSeat:'B2',
        rallyPos:{x:7900,y:8000}, etaTicks:2, needTag:'BALL_OR_BUFF_DELIVERY'} };
    }});` });
  try {
    let start: SeatStep | undefined;
    new RiftWorld({ ...w.request, seats: { onTick: () => ({ action: {}, elapsedMs: 0 }),
      onMatchStart(seat, init, catalog) {
        if (seat !== h.seatId) return { elapsedMs: 0 };
        start = vm.onMatchStart(init, catalog);
        return start;
      } } });
    expect(start).toBeDefined();
    expect(start?.error).toBeUndefined();
    const result = vm.onTick(ctx);
    expect(result.error).toBeUndefined();
    expect(result.action.commsOp).toMatchObject({ intent: 'GANK', tactic: 'CROSS_MAP_SYNC', anchorSeat: 'B2', needTag: 'BALL_OR_BUFF_DELIVERY' });
    expect(result.fuelUsed).toBeLessThan(1500);
    w.tick++;
    w.place(e, { x: 14500, y: 14000 });
    w.fog.refresh();
    expect(vm.onTick(ctx)).toMatchObject({ action: { intentTag: 'hidden' } });
  } finally { await vm.close(); }
});

it('finds carries, distant fights, support targets and usable lanterns via contestant-side comboWindows', async () => {
  const { w, h, e, ally, other } = lolArena('shen', 'lux', 'jinx');
  w.place(ally, { x: 7850, y: 8000 });
  ally.hp = Math.floor(ally.maxHp / 2);
  w.place(other, { x: 9600, y: 8000 });
  w.place(w.heroes.B3, { x: 9700, y: 8000 });
  w.fog.refresh();
  const raw = w.fog.context(h);
  const vm = new SeatRuntime({ 'tower-safety.js': towerSafety, 'lane-safety.js': laneSafety, 'index.js': `const { comboWindows } = require('./lane-safety');
    exports.createAgent = () => ({ onTick(ctx) {
    const row = comboWindows(ctx);
    if (!row.tradingCarries.some(a => a.seatId === 'B2') || !row.globalSupportAllies.some(a => a.seatId === 'B2')) throw Error('carry');
    const far = row.crossMapTargets.find(a => a.enemyId === 'R2');
    if (!far || far.engagedAllies !== 1 || far.distance !== 2000) throw Error('cross map');
    if (row.lanternEscape?.lanternId !== 'live' || row.lanternEscape.pullTargetPos.x !== 7850) throw Error('lantern');
    return {intentTag:'found'};
  }});` });
  const lamp = { kind: 'lantern', owner: ally.seatId, side: ally.side, position: { ...h.position } } as const;
  try {
    expect(vm.onMatchStart({ matchId: 'support', seatId: h.seatId, championId: h.spec.slug,
      myHeroSpec: h.spec.kit, playbook: w.request.playbooks.blue }, LOL_CATALOG).error).toBeUndefined();
    expect(raw.sense.visibleEnemies.map(v => v.id)).toContain(e.id);
    const result = vm.onTick({ ...raw, sense: { ...raw.sense, companions: [
      { ...lamp, id: 'expired', expiresTick: raw.tick }, { ...lamp, id: 'far', position: {x: 8300, y: 8000} },
      { ...lamp, id: 'live', expiresTick: raw.tick + 1 },
    ] } });
    expect(result.error).toBeUndefined();
    expect(result.action.intentTag).toBe('found');
  } finally { await vm.close(); }
});

it('uses a locked target, current stasis, live lantern owners and full-health engagements', async () => {
  const { w, h, e, ally } = lolArena('shen', 'lux', 'jinx');
  w.place(ally, { x: 7870, y: 8000 });
  w.fog.refresh();
  const raw = w.fog.context(h);
  const carry = raw.allies.find(a => a.seatId === ally.seatId)!;
  const enemy = raw.sense.visibleEnemies.find(a => a.id === e.id)!;
  const close = { ...enemy, id: 'R2', seatId: 'R2' as const, position: { x: 7900, y: 8100 } };
  const far = { ...enemy, id: 'R3', seatId: 'R3' as const, position: { x: 10600, y: 8000 } };
  const vm = new SeatRuntime({ 'tower-safety.js': towerSafety, 'lane-safety.js': laneSafety, 'index.js': `const { comboWindows } = require('./lane-safety');
    exports.createAgent = () => ({ onTick(ctx) {
    const t = ctx.tactics, windows = comboWindows(ctx);
    if (!windows.tradingCarries.some(a => a.seatId === 'B2') || !windows.vanguardAllies.some(a => a.seatId === 'B2')) throw Error('full health carry');
    if (!windows.globalSupportAllies.some(a => a.seatId === 'B3')) throw Error('full health melee');
    if (windows.chainCcTargets.some(e => e.enemyId === 'R1') || t.stasisTicks('R1') !== 4) throw Error('stasis');
    const focused = windows.crossMapTargets.find(e => e.enemyId === 'R3');
    if (!focused || focused.engagedAllies !== 0) throw Error('locked target');
    if (windows.lanternEscape !== null) throw Error('dead lantern owner');
    return {intentTag:'found'};
  }});` });
  try {
    vm.onMatchStart({ matchId: 'locked', seatId: h.seatId, championId: h.spec.slug, myHeroSpec: h.spec.kit,
      playbook: raw.playbook }, LOL_CATALOG);
    const result = vm.onTick({ ...raw, allies: raw.allies.map(a => a.seatId === 'B3'
      ? { ...a, position: carry.position, stats: { ...a.stats, attackRange: 125 }, hp: a.maxHp }
      : a.seatId === 'B4' ? { ...a, hp: 0 } : a),
      comms: { ...raw.comms, activeContract: { status: 'LOCKED_CONTRACT', initiator: 'B1', proposalId: 'sync',
        openedTick: 0, lockedTick: 1, executeTick: 2, responses: [{kind:'ACK',seatId:'B2',tick:1,readyInTicks:1}],
        request: {kind:'PROPOSE',intent:'GANK',tactic:'CROSS_MAP_SYNC',rallyPos:far.position,invitedSeats:['B2'],targetId:far.id,etaTicks:2} } },
      sense: { ...raw.sense, visibleEnemies: [{ ...enemy, stunnedTicks: 12, stasisTicks: 4 }, close, far],
        companions: [{id:'dead-owner',kind:'lantern',side:'blue',owner:'B4',position:raw.self.position}] } });
    expect(result.error).toBeUndefined();
    expect(result.action.intentTag).toBe('found');
  } finally { await vm.close(); }
});

it('projects allied stacks on visible monsters and enemy minions only', async () => {
  const { w, h } = lolArena('shen', 'lux');
  const hostile = spawnMinion(w, 'red', 'mid', 'melee', h.position);
  const friendly = spawnMinion(w, 'blue', 'mid', 'melee', h.position);
  const [camp, hidden] = w.monsters;
  if (!camp || !hidden) throw Error('Expected two jungle camps');
  w.place(camp, h.position);
  w.place(hidden, { x: 14000, y: 14000 });
  camp.hp = camp.maxHp;
  for (const unit of [hostile, friendly, camp, hidden]) {
    unit.marks.partial = { sourceSeat: 'B3', stacks: 2, maxStacks: 5, expiresTick: 40 };
    unit.marks.foreign = { sourceSeat: 'R2', stacks: 1, maxStacks: 2, expiresTick: 30 };
  }
  w.fog.refresh();
  const vm = new SeatRuntime({ 'index.js': `exports.createAgent = () => ({ onTick(ctx) {
    const query = ctx.tactics.alliedMarksOn;
    for (const id of ${JSON.stringify([hostile.id, camp.id])}) {
      const rows = query(id);
      if (rows.length !== 1 || rows[0].markId !== 'partial' || rows[0].remainingStacks !== 3 ||
          rows[0].stacks !== 2 || rows[0].sourceSeat !== 'B3') throw Error('missing allied mark on '+id);
    }
    if (ctx.sense.monsters.find(m => m.id === ${JSON.stringify(hidden.id)}).hp !== null) throw Error('visible camp');
    if (query(${JSON.stringify(hidden.id)}).length || query(${JSON.stringify(friendly.id)}).length) throw Error('invalid target');
    return { intentTag: 'marks' };
  }});` });
  try {
    const step = vm.onTick(w.fog.borrowed(h));
    expect(step.error).toBeUndefined();
    expect(step.action.intentTag).toBe('marks');
  } finally { await vm.close(); }
});

it('keeps all ten smoke roster kits and champions consistent with the catalog and observations', () => {
  const workspace = { 'index.js': `let roster;
    exports.createAgent = () => ({ onMatchStart(init) {
      roster = init.roster;
      if (Object.keys(roster).length !== 10) throw Error('incomplete roster');
    }, onTick(ctx) {
      for (const row of Object.values(roster)) {
        const spec = ctx.tactics.heroSpec(row.championId);
        if (row.kit.R.name !== spec.kit.R.name || row.attackRange !== spec.baseStats.attackRange) throw Error('inconsistent roster');
      }
      for (const unit of [ctx.self, ...ctx.allies, ...ctx.sense.visibleEnemies])
        if (roster[unit.seatId].championId !== unit.championId) throw Error('inconsistent frame');
      return {};
    }});` };
  expect(smokeTestWorkspace(workspace, 2, { lolRules: true })).toMatchObject({ ok: true });
  expect(smokeTestWorkspaceScenarios(workspace, LOL_CATALOG.slice(0, 2))).toMatchObject({ ok: true, testedChampions: 2 });
});

it('recognizes a full-health melee on-hit carry trading alongside a control tank', async () => {
  const { w, h, e, ally } = lolArena('shen', 'lux', 'master_yi');
  w.place(ally, e.position);
  w.fog.refresh();
  const frame = w.fog.context(h);
  const vm = new SeatRuntime({ 'tower-safety.js': towerSafety, 'lane-safety.js': laneSafety, 'index.js': `const { comboWindows } = require('./lane-safety');
    exports.createAgent = () => ({ onTick(ctx) {
    const { tradingCarries, vanguardAllies } = comboWindows(ctx);
    return { intentTag: [
      tradingCarries.some(a => a.seatId === 'B2'),
      tradingCarries.some(a => a.seatId === 'B3'),
      vanguardAllies.some(a => a.seatId === 'B3')
    ].join('/') };
  }});` });
  try {
    vm.onMatchStart({ matchId: 'melee', seatId: h.seatId, championId: h.spec.slug, myHeroSpec: h.spec.kit,
      playbook: frame.playbook }, LOL_CATALOG);
    const result = vm.onTick({ ...frame, allies: frame.allies.map(a => a.seatId === 'B3'
      ? { ...a, championId: 'malphite', stats: { ...a.stats, attackRange: 125 }, hp: a.maxHp, position: e.position } : a) });
    expect(ally.hp).toBe(ally.maxHp);
    expect(result.error).toBeUndefined();
    expect(result.action.intentTag).toBe('true/false/true');
  } finally { await vm.close(); }
});

it('normalizes shorthand tactic strings placed in PROPOSE.intent into intent=GANK + tactic', async () => {
  const { w, h } = lolArena('orianna', 'darius', 'jarvan_iv');
  const frame = w.fog.context(h);
  const vm = new SeatRuntime({ 'index.js': `exports.createAgent = () => ({ onTick() {
    return { commsOp: { kind: 'PROPOSE', intent: 'WOMBO_ENGAGE', invitedSeats: ['B2'], anchorSeat: 'B2',
      rallyPos: { x: 8000, y: 8000 }, etaTicks: 10, needTag: 'BALL_OR_BUFF_DELIVERY' } };
  }});` });
  try {
    vm.onMatchStart({ matchId: 'shorthand', seatId: h.seatId, championId: h.spec.slug, myHeroSpec: h.spec.kit,
      playbook: frame.playbook }, LOL_CATALOG);
    const result = vm.onTick(frame);
    expect(result.error).toBeUndefined();
    expect(result.action.commsOp).toEqual({
      kind: 'PROPOSE', intent: 'GANK', tactic: 'WOMBO_ENGAGE', invitedSeats: ['B2'], anchorSeat: 'B2',
      rallyPos: { x: 8000, y: 8000 }, etaTicks: 10, needTag: 'BALL_OR_BUFF_DELIVERY',
    });
  } finally { await vm.close(); }
});

it('prioritizes CoachPlaybook primaryEngageSeat and protectedCarrySeat in contestant comboWindows', async () => {
  const { w, h, e, ally } = lolArena('orianna', 'lux', 'jarvan_iv');
  w.place(ally, { x: e.position.x - 100, y: e.position.y });
  w.place(w.heroes.B3, { x: e.position.x - 200, y: e.position.y });
  w.place(w.heroes.B4, { x: e.position.x - 180, y: e.position.y });
  w.fog.refresh();
  const frame = w.fog.context(h);
  const playbook = {
    ...frame.playbook,
    primaryEngageSeat: 'B3' as const,
    protectedCarrySeat: 'B4' as const,
  };
  const vm = new SeatRuntime({ 'tower-safety.js': towerSafety, 'lane-safety.js': laneSafety, 'index.js': `const { comboWindows } = require('./lane-safety');
    exports.createAgent = () => ({ onTick(ctx) {
    const w = comboWindows(ctx);
    const topVanguard = w.vanguardAllies[0];
    const topCarry = w.tradingCarries[0];
    return { intentTag: [
      topVanguard?.seatId, Boolean(topVanguard?.isPrimaryEngage),
      topCarry?.seatId, Boolean(topCarry?.isProtectedCarry),
      ctx.playbook.primaryEngageSeat, ctx.playbook.protectedCarrySeat
    ].join('/') };
  }});` });
  try {
    vm.onMatchStart({ matchId: 'playbook-anchors', seatId: h.seatId, championId: h.spec.slug, myHeroSpec: h.spec.kit,
      playbook }, LOL_CATALOG);
    const result = vm.onTick({
      ...frame,
      playbook,
      allies: frame.allies.map(a =>
        a.seatId === 'B3'
          ? { ...a, championId: 'vi', stats: { ...a.stats, attackRange: 125 } }
          : a.seatId === 'B4'
            ? { ...a, championId: 'zeri', stats: { ...a.stats, attackRange: 550 } }
            : a,
      ),
    });
    expect(result.error).toBeUndefined();
    expect(result.action.intentTag).toBe('B3/true/B4/true/B3/B4');
  } finally { await vm.close(); }
});
