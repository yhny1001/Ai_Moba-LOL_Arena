import { expect, it } from 'vitest';
import { DRAFT_STEPS, SEAT_FUEL_STEPS, SEAT_IDS, SKILL_SLOTS } from '@arena/protocol';
import type { PlayerObservation, SeatControllerMap, SeatId } from '@arena/protocol';
import { RiftWorld } from '@arena/rift-sim';
import { experience } from '../../rift-sim/src/entities.js';
import {
  applyDraftSelection, createDraftState, generateHeuristicPlaybook, getLegalDraftCandidates, lockDraft, LOL_M1_CATALOG,
} from '../../hero-catalog/src/index.js';
import { createLolBaselineWorkspace, createMatchSeatController, SeatRuntime } from '../src/index.js';

const bySeat = <T>(f: (id: SeatId, i: number) => T) =>
  Object.fromEntries(SEAT_IDS.map((id, i) => [id, f(id, i)])) as Record<SeatId,T>;
const idle: SeatControllerMap = { onTick: () => ({ action: {}, elapsedMs: 0 }) };

function riverFight(lineup: readonly string[], seats: SeatControllerMap) {
  const catalog = LOL_M1_CATALOG, next = { blue: 0, red: 5 };
  let state = createDraftState({ fearlessDraft: false });
  for (const step of DRAFT_STEPS) {
    const slug = step.action === 'pick' ? lineup[next[step.side]++]! :
      getLegalDraftCandidates(state, catalog).find(h => !catalog.includes(h))!.slug;
    state = applyDraftSelection(state, slug, catalog);
  }
  const assignments = bySeat((_, i) => ({ championId: lineup[i]!, summonerSpells: i % 5 === 1 ?
    ['flash', 'smite'] as const : ['flash','ignite'] as const }));
  const draft = lockDraft(state, { catalog, assignments });
  const playbooks = { blue: generateHeuristicPlaybook('blue', draft, catalog), red: generateHeuristicPlaybook('red', draft, catalog) };
  const w = new RiftWorld({ matchId: 'bridge', seed: 16231, draft, catalog, playbooks, seats, recordReplay: false });
  for (const [i, h] of w.heroList.entries()) {
    w.place(h, { x: i < 5 ? 7550 : 7900, y: 7820 + i % 5 * 80 });
    experience(h, 4150, w.tick); // Use the catalog's normal ranks, stats and resource cap.
  }
  w.fog.refresh();
  return w;
}

// Embed only this seat's already filtered reference values. The controller compares the whole
// v2 subtree inside the VM, then acts on the live SDK. Include explicit undefined properties.
function probe(obs: PlayerObservation) {
  const fields = ['resourceType','resource','maxResource','marks','airborneTicks','stacks','transformedUntil','skills'] as const;
  const heroes = [obs.self, ...obs.allies, ...obs.sense.visibleEnemies];
  const select = (h: typeof heroes[number]) => Object.fromEntries(fields.filter(k => Object.hasOwn(h,k))
    .map(k => [k, h[k as keyof typeof h]]));
  const expected = { heroes: heroes.map(select), companions: obs.sense.companions };
  const encoded = JSON.stringify(expected, (_, v: unknown) => v === undefined ? '#undefined' : v);
  return { 'index.js': `const expected = ${encoded}, fields = ${JSON.stringify(fields)};
    function check(value, reference) {
      if (reference === '#undefined' ? value === undefined : value === reference) return;
      if (!value || typeof value !== 'object' || !Object.isFrozen(value)) throw Error('expected frozen data: '+JSON.stringify(reference));
      if (Object.keys(value).length !== Object.keys(reference).length) throw Error('different fields');
      for (const key of Object.keys(reference)) {
        if (!Object.hasOwn(value,key)) throw Error('missing field '+key);
        check(value[key],reference[key]);
      }
    }
    let held;
    function checkSnapshot(view) {
      const heroes = [view.self,...view.allies,...view.sense.visibleEnemies];
      if (heroes.length !== expected.heroes.length) throw Error('visibility');
      for (let i=0;i<heroes.length;i++) {
        const h = heroes[i], ref = expected.heroes[i];
        if (!Object.isFrozen(h)) throw Error('mutable hero');
        for (const key of fields) {
          if (Object.hasOwn(h,key) !== Object.hasOwn(ref,key)) throw Error('field presence: '+key);
          if (Object.hasOwn(ref,key)) check(h[key],ref[key]);
        }
      }
      check(view.sense.companions, expected.companions);
    }
    exports.createAgent = () => ({onTick(c) {
      if (held) checkSnapshot(held);
      if (c.tick === ${obs.tick}) checkSnapshot(c);
      const victim = c.sense.visibleEnemies.find(e => e.id === 'R1');
      if (c.self.seatId[0] === 'B' && (c.sense.visibleEnemies.some(e => e.id === 'R5') ||
          c.sense.companions.some(d => d.owner === 'R5') || c.math.canExecute('R','R5'))) throw Error('fog boundary');
      if (victim?.marks.hemorrhage) {
        try { victim.marks.hemorrhage.stacks = 99; } catch {}
        if (victim.marks.hemorrhage.stacks === 99) throw Error('mutable mark');
      }
      if (c.tick === ${obs.tick}) held = c;
      if (c.tick === ${obs.tick} && c.self.seatId === 'B5') {
        const shadow = c.sense.companions.find(d => d.kind === 'shadow' && d.side === 'red');
        if (!shadow || !c.math.canExecute('R',shadow.id)) throw Error('visible companion execute estimate');
      }
      const suspend = c.self.championId === 'yasuo' && victim?.airborneTicks > 0;
      const execute = c.self.championId === 'pyke' && victim && c.math.canExecute('R',victim.id);
      return suspend || execute ? {cast:{slot:'R',targetUnitId:victim.id},intentTag:execute?'execute':'suspend'} : {};
    }});` };
}

it('preserves live marks, forms, charges, companions and fog on retained and borrowed RiftWorld snapshots', async () => {
  const w = riverFight(['darius','malphite','yasuo','orianna','pyke','aatrox','lee_sin','zed','caitlyn','thresh'], idle);
  const { B1: darius, B2: malphite, B3: yasuo, R1: victim, R3: zed, R4: cait, R5: hidden } = w.heroes;
  w.place(darius, {x:7740,y:7820});
  w.place(yasuo, {x:6650,y:8000});
  w.place(hidden, {x:12500,y:8100});
  hidden.hp = 1;
  w.fog.refresh();
  expect(w.skills.cast(victim,{slot:'R'})).toBe(true);
  expect(w.skills.cast(zed,{slot:'W',targetPos:{x:8050,y:8100}})).toBe(true);
  expect(w.skills.cast(cait,{slot:'W',targetPos:{x:8140,y:8150}})).toBe(true);
  expect(w.skills.cast(hidden,{slot:'W',targetPos:hidden.position})).toBe(true);
  expect(w.skills.cast(darius,{slot:'AA',targetUnitId:victim.id})).toBe(true);
  const workspace = createLolBaselineWorkspace(LOL_M1_CATALOG), opener = new SeatRuntime(workspace);
  try {
    const {action,error} = opener.onTick(w.tickContext('B2'));
    expect(error).toBeUndefined();
    expect(action.cast?.slot).toBe('R');
    expect(w.skills.cast(malphite,action.cast!)).toBe(true);
  } finally { await opener.close(); }
  for (let i = 0; i < 9; i++) w.step();

  const before = w.observation('B3').sense.visibleEnemies.find(e => e.id === victim.id)!;
  expect(before.marks?.hemorrhage).toMatchObject({sourceSeat:'B1',stacks:1});
  expect(before.airborneTicks).toBeGreaterThan(0);
  expect(before.transformedUntil).toBeGreaterThan(w.tick);
  expect(w.observation('R3').self).toMatchObject({resourceType:'energy',maxResource:200,skills:{W:{stage:1}}});
  const trap = w.observation('R4').self.skills.W;
  expect(trap.charges).toBe(trap.maxCharges! - 1);
  expect(trap.rechargeTicks).toBeGreaterThan(0);
  expect(w.observation('B3').sense.companions!.map(c => c.kind).sort()).toEqual(['orb','shadow','trap']);
  const shadow = w.observation('B5').sense.companions!.find(d => d.kind === 'shadow')!;
  expect(w.tickContext('B5').math.canExecute!('R',shadow.id)).toBe(true);
  expect(w.tickContext('B5').math.canExecute!('R',victim.id)).toBe(false);
  // Pyke's real X ignores shields. A fallback estimate against HP + shield gives the opposite answer.
  victim.hp = 120; victim.shield = 900; w.fog.refresh();
  expect(w.tickContext('B5').math.canExecute!('R',victim.id)).toBe(true);
  const follow = new SeatRuntime(workspace);
  try {
    const {action,error} = follow.onTick(w.fog.borrowed(yasuo));
    expect(error).toBeUndefined();
    expect(action.cast).toMatchObject({slot:'R',targetUnitId:victim.id});
  } finally { await follow.close(); }
  const seats = createMatchSeatController(bySeat(id => probe(w.observation(id))));
  try {
    for (const id of SEAT_IDS) {
      const result = seats.onTick(id,w.tickContext(id));
      expect(result.error).toBeUndefined();
      if (id === 'B5') expect(result.action.intentTag).toBe('execute');
      if (id === 'B3') expect(result.action.intentTag).toBe('suspend');
    }
    expect(w.step(seats)).toBe(true);
    expect(w.heroList.flatMap(h => h.bill.faults)).toEqual([]);
    expect(w.events.filter(e => e.kind === 'cast' && e.slot === 'R' && e.tick === w.tick)
      .map(e => e.kind === 'cast' && e.seatId).sort()).toEqual(['B3','B5']);
    expect(victim.airborneUntil - w.tick).toBeGreaterThan(before.airborneTicks!);
    // The previous borrowed snapshot remains intact after the world changes and a new callback begins.
    expect(seats.onTick('B3',w.fog.borrowed(yasuo)).error).toBeUndefined();
    expect(victim.marks.hemorrhage?.stacks).toBe(1);
    for (let i = 0; i < 10; i++) w.step();
    expect(w.events).toContainEqual(expect.objectContaining({kind:'kill',killer:'B5',victim:'R1'}));
  } finally { await seats.close(); }
});

it('drives all twelve real M1 kits in ten VMs and produces all six v3 effects in river fights', async () => {
  const workspace = createLolBaselineWorkspace(LOL_M1_CATALOG);
  const drafts = [
    ['darius','lee_sin','yasuo','vayne','thresh','malphite','pyke','orianna','caitlyn','lux'],
    ['aatrox','pyke','zed','caitlyn','lux','darius','lee_sin','yasuo','vayne','thresh'],
  ];
  const effects = ['airborne','missile_blocked','mark_proc','transform','emote','missile_hit'];
  const events = new Set<string>(), casters = new Set<string>(), companions = new Set<string>();
  let peak = 0;
  for (const lineup of drafts) {
    const seats = createMatchSeatController(bySeat(() => workspace));
    try {
      const w = riverFight(lineup, seats);
      if (lineup[0] === 'darius') {
        const { B1: darius, B4: vayne, R4: caitlyn, R5: lux } = w.heroes;
        w.place(darius, { x: lux.position.x - 100, y: lux.position.y });
        // A wounded opponent within trap range and outside net range gives Caitlyn an opening before the first wave.
        w.place(caitlyn, { x: 8050, y: 8240 });
        vayne.hp = Math.floor(vayne.maxHp * 0.45);
        lux.hp = 140;
      } else {
        // Lux opens from spell range behind her frontline, outside the opposing Flay.
        w.place(w.heroes.B5, { x: 6970, y: 8020 });
        // Put Vayne and her opponent in Condemn range of a real bot-lane wall.
        w.place(w.heroes.R4, { x: 11720, y: 3780 });
        w.place(w.heroes.B4, { x: 11820, y: 3340 });
      }
      w.fog.refresh();
      for (let i = 0; i < 240; i++) {
        w.step();
        for (const d of w.deployables) if (d.companionKind) companions.add(d.companionKind);
        for (const h of w.heroList) peak = Math.max(peak, h.fuelUsed ?? 0);
      }
      expect(w.heroList.flatMap(h => h.bill.faults)).toEqual([]);
      for (const e of w.events) {
        events.add(e.kind);
        if (e.kind === 'cast' && SKILL_SLOTS.some(slot => slot === e.slot)) casters.add(w.heroes[e.seatId].spec.slug);
      }
    } finally { await seats.close(); }
  }
  expect([...casters].sort()).toEqual(LOL_M1_CATALOG.map(h => h.slug).sort());
  expect([...companions].sort()).toEqual(['lantern','orb','shadow','trap']);
  for (const kind of effects) expect(events.has(kind),kind).toBe(true);
  expect(peak).toBeGreaterThan(0);
  expect(peak).toBeLessThan(SEAT_FUEL_STEPS / 4);
}, 60000);
