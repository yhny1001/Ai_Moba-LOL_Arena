import { describe, expect, it } from 'vitest';
import { LOL_S16_CONSTANTS, PlayerObservationSchema, SenseSnapshotSchema } from '@arena/protocol';
import { updateBattlefield } from '../src/battlefield.js';
import { advance, controller, lolArena } from './fixtures.js';

describe('vision public and intel layers (zero fog leak)', () => {
  it('tracks unknown -> empty (no timer) vs witnessed respawning -> alive/unknown across fog', () => {
    const { w, h, other } = lolArena('garen', 'darius', 'lee_sin');
    const camp = w.monsters.find(m => m.id === 'red-gromp')!;
    const far = { x: 2000, y: 2000 };
    for (const ally of w.teams.blue) w.place(ally, far);
    for (const enemy of w.teams.red) w.place(enemy, { x: 14500, y: 14500 });
    w.tick = 600;
    updateBattlefield(w);
    w.fog.refresh();

    // Before blue ever saw red-gromp, intel is unknown and monsters hides HP and timer.
    expect(w.observation('B1').sense.intel?.camps['red-gromp']).toEqual({ state: 'unknown', lastSeenAliveTick: null });

    // Blue walks near red-gromp, sees it alive, then leaves into fog.
    w.place(h, camp.home);
    w.fog.refresh();
    const aliveSeenTick = w.tick;
    expect(w.observation('B1').sense.intel?.camps['red-gromp']).toEqual({ state: 'alive', hp: camp.maxHp, maxHp: camp.maxHp });
    w.place(h, far);
    w.fog.refresh();
    expect(w.observation('B1').sense.intel?.camps['red-gromp']).toEqual({ state: 'unknown', lastSeenAliveTick: aliveSeenTick });

    // Enemy R2 kills red-gromp inside fog: blue still sees unknown (no leak).
    w.tick = 700;
    w.place(other, camp.home);
    w.damage(other, camp, 99999, 'true');
    w.fog.refresh();
    expect(camp.hp).toBe(0);
    expect(w.observation('B1').sense.intel?.camps['red-gromp']).toEqual({ state: 'unknown', lastSeenAliveTick: aliveSeenTick });
    expect(w.observation('B1').sense.monsters.find(m => m.id === 'red-gromp')?.respawnTicksRemaining).toBeNull();
    // Red (killer side) has exact respawning timer even after R2 leaves vision.
    w.place(other, { x: 14500, y: 14500 });
    w.fog.refresh();
    const expectedRespawn = 700 + LOL_S16_CONSTANTS.monsters.campRespawnTicks;
    expect(w.observation('R2').sense.intel?.camps['red-gromp']).toEqual({ state: 'respawning', respawnTick: expectedRespawn });
    expect(w.observation('R2').sense.monsters.find(m => m.id === 'red-gromp')?.respawnTicksRemaining).toBe(expectedRespawn - 700);

    // Blue walks past the empty camp at tick 750: sees empty with NO timer!
    w.tick = 750;
    w.place(h, camp.home);
    w.fog.refresh();
    expect(w.observation('B1').sense.intel?.camps['red-gromp']).toEqual({
      state: 'empty',
      lastSeenAliveTick: aliveSeenTick,
      firstSeenEmptyTick: 750,
    });
    expect(w.observation('B1').sense.monsters.find(m => m.id === 'red-gromp')?.respawnTicksRemaining).toBeNull();

    // Revisiting at tick 780 keeps original firstSeenEmptyTick, and leaving preserves empty.
    w.tick = 780;
    w.fog.refresh();
    expect(w.observation('B1').sense.intel?.camps['red-gromp']).toEqual({
      state: 'empty',
      lastSeenAliveTick: aliveSeenTick,
      firstSeenEmptyTick: 750,
    });
    w.place(h, far);
    w.fog.refresh();
    expect(w.observation('B1').sense.intel?.camps['red-gromp']).toEqual({
      state: 'empty',
      lastSeenAliveTick: aliveSeenTick,
      firstSeenEmptyTick: 750,
    });

    // When camp respawns in fog at expectedRespawn, red's respawning expires -> unknown (preserving lastSeenAliveTick).
    w.tick = expectedRespawn;
    updateBattlefield(w);
    w.fog.refresh();
    expect(camp.hp).toBeGreaterThan(0);
    expect(w.observation('R2').sense.intel?.camps['red-gromp']).toEqual({ state: 'unknown', lastSeenAliveTick: 700 });
    expect(w.observation('B1').sense.intel?.camps['red-gromp']).toEqual({
      state: 'empty',
      lastSeenAliveTick: aliveSeenTick,
      firstSeenEmptyTick: 750,
    });

    // When red gains vision of respawned camp, it turns alive.
    w.place(other, camp.home);
    w.fog.refresh();
    expect(w.observation('R2').sense.intel?.camps['red-gromp']).toEqual({ state: 'alive', hp: camp.maxHp, maxHp: camp.maxHp });
  });

  it('publishes epic timers, dragons, soul, teamBuffs, killFeed (no coords), respawn ticks, and structures', () => {
    const { w, h, e, ally, other } = lolArena('garen', 'darius', 'lee_sin');
    const farBlue = { x: 1800, y: 1800 };
    const farRed = { x: 14200, y: 14200 };
    for (const hero of w.teams.blue) w.place(hero, farBlue);
    for (const hero of w.teams.red) w.place(hero, farRed);
    w.fog.refresh();

    // Tick 0: public epics show initial not_spawned status without any HP.
    const pub0 = w.observation('B1').sense.public!;
    expect(pub0.epics.find(ep => ep.kind === 'elemental_dragon')).toMatchObject({ kind: 'elemental_dragon', status: 'not_spawned', respawnTick: 6000 });
    expect(pub0.epics.find(ep => ep.kind === 'elder_dragon')).toEqual({ kind: 'elder_dragon', status: 'not_spawned' });
    for (const ep of pub0.epics) expect('hp' in ep).toBe(false);

    // Enemy kills dragon in blue's fog: blue still gets exact respawnTick publicly, but NO HP!
    w.tick = 6000;
    updateBattlefield(w);
    const dragon = w.monsters.find(m => m.kind === 'elemental_dragon')!;
    w.fog.refresh();
    expect(w.observation('B1').sense.monsters.find(m => m.id === dragon.id)?.hp).toBeNull();
    expect(w.observation('B1').sense.public?.epics.find(ep => ep.kind === 'elemental_dragon')?.status).toBe('alive');

    w.place(other, dragon.home);
    w.damage(other, dragon, 99999, 'true');
    w.fog.refresh();
    const blueDragonMonster = w.observation('B1').sense.monsters.find(m => m.id === dragon.id)!;
    const redDragonMonster = w.observation('R2').sense.monsters.find(m => m.id === dragon.id)!;
    expect(blueDragonMonster.hp).toBeNull();
    expect(blueDragonMonster.respawnTicksRemaining).toBe(6000);
    expect(redDragonMonster.respawnTicksRemaining).toBe(6000);
    expect(w.observation('B1').sense.public?.dragons).toEqual({ blue: 0, red: 1 });
    expect(w.observation('B1').sense.public?.epics.find(ep => ep.kind === 'elemental_dragon')).toMatchObject({
      kind: 'elemental_dragon',
      status: 'respawning',
      respawnTick: 12000,
    });

    // Kill Baron on blue side; verify teamBuffs tracks living holders and removes dead holders.
    w.tick = 24000;
    updateBattlefield(w);
    const baron = w.monsters.find(m => m.kind === 'baron')!;
    w.place(ally, baron.home);
    w.damage(ally, baron, 99999, 'true');
    w.fog.refresh();
    const baronPublic = w.observation('R1').sense.public!;
    expect(baronPublic.teamBuffs).toHaveLength(1);
    expect(baronPublic.teamBuffs[0]!.side).toBe('blue');
    expect(baronPublic.teamBuffs[0]!.kind).toBe('baron');
    expect(baronPublic.teamBuffs[0]!.holders).toContain('B2');
    expect(w.observation('B1').self.buffs).toContainEqual({ kind: 'baron', remainingTicks: LOL_S16_CONSTANTS.monsters.baron.buffTicks });

    // Kill R1 and verify killFeed (no position) + enemyRespawnTicks + survivor buffs.
    w.place(h, e.position);
    w.damage(h, e, 99999, 'true');
    w.fog.refresh();
    const b1Obs = w.observation('B1');
    expect(b1Obs.sense.public?.killFeed).toEqual([{ tick: 24000, killer: 'B1', victim: 'R1', assists: [] }]);
    expect('position' in b1Obs.sense.public!.killFeed[0]!).toBe(false);
    expect(b1Obs.sense.public?.enemyRespawnTicks.R1).toBeGreaterThan(0);
    expect(w.observation('R2').sense.public?.enemyRespawnTicks.R1).toBeUndefined();

    // Destroy red mid lane structures (in fog of B1) and verify structureFeed + inhibitors.
    for (const id of ['red-mid-outer', 'red-mid-inner', 'red-mid-inhibitor', 'red-mid-crystal']) {
      w.damage(ally, w.units.get(id)!, 99999, 'true');
    }
    w.fog.refresh();
    const afterInh = w.observation('B1');
    expect(afterInh.sense.public?.structureFeed).toContainEqual({ id: 'red-mid-crystal', side: 'red', tick: 24000 });
    expect(afterInh.sense.public?.inhibitors).toEqual([{ id: 'red-mid-crystal', respawnTick: 30000 }]);
    expect(PlayerObservationSchema.safeParse(afterInh).success).toBe(true);
    expect(SenseSnapshotSchema.safeParse(afterInh.sense).success).toBe(true);
  });

  it('records enemyCasts only when visible, tags summoner spell, and excludes CD estimation', () => {
    const { w, h, e } = lolArena('lux', 'ahri', 'lee_sin');
    w.place(h, { x: 1800, y: 1800 });
    for (const ally of w.teams.blue) w.place(ally, { x: 1800, y: 1800 });
    w.place(e, { x: 14000, y: 14000 });
    w.fog.refresh();

    // Cast Q and flash (SUMMONER_1) in fog -> blue must NOT record anything in enemyCasts.
    w.tick = 10;
    expect(w.skills.cast(e, { slot: 'Q', targetPos: { x: 13800, y: 14000 } })).toBe(true);
    expect(w.skills.cast(e, { slot: 'SUMMONER_1', targetPos: { x: 13600, y: 14000 } })).toBe(true);
    w.fog.refresh();
    expect(w.observation('B1').sense.intel?.enemyCasts.R1).toBeUndefined();

    // Move R1 into blue's vision and cast W + SUMMONER_2 -> blue records both with spell tag.
    w.tick = 20;
    w.place(e, { x: 2000, y: 1800 });
    w.fog.refresh();
    expect(w.skills.cast(e, { slot: 'W', targetPos: { x: 1800, y: 1800 } })).toBe(true);
    expect(w.skills.cast(e, { slot: 'SUMMONER_2', targetPos: { x: 1800, y: 1800 } })).toBe(true);
    w.fog.refresh();
    const casts = w.observation('B1').sense.intel?.enemyCasts.R1;
    expect(casts).toEqual([
      { slot: 'W', tick: 20 },
      { slot: 'SUMMONER_2', tick: 20, spell: e.summoners[1].spell },
    ]);
    for (const c of casts!) expect('cooldownTicks' in c).toBe(false);
  });

  it('keeps stateHash deterministic across twin runs with intel/public updates', () => {
    const run = () => {
      const { w } = lolArena('garen', 'darius', 'lee_sin');
      const ctrl = controller((id, ctx) => {
        if (ctx.tick === 10 && id === 'R1') return { cast: { slot: 'Q', targetPos: ctx.self.position } };
        if (ctx.tick === 605 && id === 'B2') {
          const camp = ctx.sense.monsters.find(m => m.id === 'blue-gromp');
          if (camp) return { move: { mode: 'path_to', target: camp.position }, cast: { slot: 'AA', targetUnitId: camp.id } };
        }
        return {};
      });
      advance(w, 650, ctrl);
      return {
        hash: w.finalStateHash,
        intel: w.observation('B1').sense.intel,
        pub: w.observation('B1').sense.public,
      };
    };
    const first = run();
    const second = run();
    expect(first.hash).toBe(second.hash);
    expect(first.intel).toEqual(second.intel);
    expect(first.pub).toEqual(second.pub);
  });
});
