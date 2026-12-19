import { describe, expect, it } from 'vitest';
import { RiftWorld } from '../src/world.js';
import { createMatchSeatController, WORKSPACE_TEMPLATES } from '../../sandbox/src/index.js';
import { basicAttack } from '../src/combat.js';
import { bySeat, refresh } from '../src/entities.js';
import { distance2 } from '../src/navigation.js';
import { advance, controller, statParityArena } from './fixtures.js';

describe('S16 authentic champion passives & two-stage recast lifecycles', () => {
  it('does not spend or refresh a passive when Resonating Strike is rejected', () => {
    const { w, h, e } = statParityArena('lee_sin', 'darius');
    expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
    advance(w, 15);
    const entry = h.recasts.Q;
    expect(entry?.target).toBe(e);
    h.mana = 24;
    h.counter = 0;
    const ready = h.hookReady, exposed = h.exposed;
    expect(w.skills.cast(h, { slot: 'Q' })).toBe(false);
    expect(h.recasts.Q).toBe(entry);
    expect([h.counter, h.hookReady, h.mana, h.exposed]).toEqual([0, ready, 24, exposed]);
    h.mana = 25;
    expect(w.skills.cast(h, { slot: 'Q' })).toBe(true);
    expect([h.counter, h.hookReady, h.mana]).toEqual([2, w.tick + 60, 0]);
    expect(h.dash?.track).toBe(e);
  });

  it('checks who saw Wind Slash before the recast breaks stealth', () => {
    const { w, h, e } = statParityArena('riven', 'lux');
    expect(w.skills.cast(h, { slot: 'R' })).toBe(true);
    advance(w, 12);
    h.stealth = w.tick + 100;
    w.fog.refresh();
    expect(w.fog.visibleTo(e, h)).toBe(false);
    expect(w.skills.cast(h, { slot: 'R', targetPos: e.position })).toBe(true);
    w.fog.refresh();
    const visible = w.observation(e.seatId).sense.visibleEnemies.find(v => v.id === h.id);
    expect(visible).toBeDefined();
    expect(visible?.observedCasts).not.toContainEqual({ slot: 'R', tick: w.tick });
  });

  it.each([true, false])('removes a dead Lissandra’s E during missile resolution (claw launched first: %s)', (first) => {
    const { w, h, e } = statParityArena('lissandra', 'ahri');
    w.place(e, { x: 7520, y: 8000 });
    w.fog.refresh();
    h.hp = 1;
    const claw = () => expect(w.skills.cast(h, { slot: 'E', targetPos: { x: 8400, y: 8000 } })).toBe(true);
    const shot = () => w.skills.launch(e, null, h.position, 1, { slot: null, hit: false, opening: null }, undefined, h);
    if (first) claw();
    shot();
    if (!first) claw();
    const survivor = w.skills.launch(e, null, { x: 6800, y: 8000 }, 1, { slot: null, hit: false, opening: null });
    advance(w, 1);
    expect(h.hp).toBe(0);
    expect(w.skills.missiles.map(m => m.id)).toEqual([survivor.id]);
    expect(survivor.distance).toBe(survivor.speed);
  });

  it('keeps a missile launched on range end and starts its flight on the next tick', () => {
    const { w, h } = statParityArena('lissandra', 'ahri');
    const launch = (range: number) => w.skills.launch(h, null, { x: 8400, y: 8000 }, 1,
      { slot: null, hit: false, opening: null }, range);
    const first = launch(1);
    const other = launch(800);
    first.onRangeEnd = () => { launch(800); };
    advance(w, 1);
    expect(w.skills.missiles.map(m => m.distance)).toEqual([other.speed, 0]);
    advance(w, 1);
    expect(w.skills.missiles.map(m => m.distance)).toEqual([other.speed * 2, other.speed]);
  });

  it('Lissandra E tracks the decelerating claw in real time with on_finish CD, W roots, R supports self-stasis/heal, and kills spawn Frozen Thralls', () => {
    const { w, h, e, other } = statParityArena('lissandra', 'ahri');
    h.items = { abilityPower: 200 };
    refresh(h, w.tick);
    w.place(h, { x: 7200, y: 8000 });
    w.place(e, { x: 8050, y: 8000 });
    w.fog.refresh();

    // Cast E1 toward enemy 850u away: CD must stay 0 during flight (on_finish), and tick-1 recast moves only ~60u instead of 1050u.
    expect(w.skills.cast(h, { slot: 'E', targetPos: { x: 8225, y: 8000 } })).toBe(true);
    expect(h.skills.E.cooldownTicks).toBe(0);
    expect(h.skills.E.recastUntil).toBeGreaterThan(w.tick);
    advance(w, 1);
    expect(h.skills.E.cooldownTicks).toBe(0);
    expect(w.skills.cast(h, { slot: 'E' })).toBe(true);
    expect(h.position.x - 7200).toBeGreaterThanOrEqual(45);
    expect(h.position.x - 7200).toBeLessThanOrEqual(90);
    expect(h.skills.E.cooldownTicks).toBeGreaterThan(200);
    expect(w.deployables.filter((d) => d.hp > 0 && d.owner === h && d.companionKind === 'shadow' && !d.variant)).toHaveLength(0);

    // Full flight E1 -> E2 after 22 ticks blinks > 850u, and un-recast E1 starts cooldown on expiry.
    w.place(h, { x: 7200, y: 8000 });
    h.skills.E.cooldownTicks = 0;
    h.mana = h.maxMana;
    expect(w.skills.cast(h, { slot: 'E', targetPos: { x: 8225, y: 8000 } })).toBe(true);
    advance(w, 22);
    expect(h.skills.E.cooldownTicks).toBe(0);
    expect(w.skills.cast(h, { slot: 'E' })).toBe(true);
    expect(h.position.x - 7200).toBeGreaterThan(850);
    expect(h.skills.E.cooldownTicks).toBeGreaterThan(200);

    // W AoE root freezes nearby enemies without needing a unit target.
    w.place(e, { x: h.position.x + 220, y: h.position.y });
    expect(w.skills.cast(h, { slot: 'W' })).toBe(true);
    advance(w, 2);
    expect(e.rooted).toBeGreaterThan(w.tick);

    // R self-cast enters 2.5s (50t) stasis, heals missing HP, and damages nearby enemies in 550 Dark Ice.
    h.hp = Math.floor(h.maxHp * 0.3);
    const lowHp = h.hp;
    const foeBeforeR = e.hp;
    expect(w.skills.cast(h, { slot: 'R', targetUnitId: h.id })).toBe(true);
    expect(h.stasis).toBe(w.tick + 50);
    expect(h.hp).toBeGreaterThan(lowHp);
    advance(w, 2);
    expect(e.hp).toBeLessThan(foeBeforeR);

    // Passive Iceborn Subjugation: nearby enemy champion death spawns a spirit Frozen Thrall that slows and shatters after 80 ticks.
    advance(w, 55);
    w.place(other, { x: e.position.x + 120, y: e.position.y });
    other.hp = other.maxHp;
    w.damage(h, e, 99999, 'true');
    const thrall = w.deployables.find((d) => d.hp > 0 && d.owner === h && d.variant === 'spirit');
    expect(thrall).toBeDefined();
    const otherHp = other.hp;
    advance(w, 81);
    expect(thrall!.hp).toBe(0);
    expect(other.hp).toBeLessThan(otherHp);
  });

  it('prevents sandbox Lissandra AI from blinking on frame 1 of E1 until the flying claw reaches her target', async () => {
    const { w, h, e } = statParityArena('lissandra', 'ahri');
    const seatsVm = createMatchSeatController(bySeat(() => WORKSPACE_TEMPLATES.lol_baseline));
    try {
      // Start the seats with the full roster used in a real match, then drive the prepared spell scenario.
      const boot = new RiftWorld({ ...w.request, matchId: 'm1-mechanics', seats: seatsVm });
      expect(boot.heroes[h.seatId].bill.faults).toEqual([]);
      w.tick = 20000;
      h.gold = 0;
      for (const s of ['B2', 'B3', 'B4', 'B5'] as const) {
        w.place(w.heroes[s], { x: 7100, y: 8000 });
      }
      w.place(h, { x: 7200, y: 8000 });
      w.place(e, { x: 7950, y: 8000 });
      h.skills.Q.cooldownTicks = 100;
      h.skills.W.cooldownTicks = 100;
      h.skills.R.cooldownTicks = 100;
      w.fog.refresh();

      let cast1Tick: number | null = null;
      let recastTick: number | null = null;
      let maxReachedX = h.position.x;
      const seats = controller((id, obs) => {
        maxReachedX = Math.max(maxReachedX, h.position.x);
        if (id !== h.seatId) return {};
        const step = seatsVm.onTick(id, obs);
        if (step.faultKind) throw new Error(`${step.faultKind}: ${step.error}`);
        const act = step.action;
        if (act.cast?.slot === 'E') {
          if ((obs.self.skills.E.recastUntil ?? 0) > obs.tick) {
            recastTick ??= obs.tick;
          } else {
            cast1Tick ??= obs.tick;
          }
        }
        return act;
      });
      advance(w, 25, seats);
      maxReachedX = Math.max(maxReachedX, h.position.x);
      expect(cast1Tick).not.toBeNull();
      expect(recastTick).not.toBeNull();
      expect(recastTick! - cast1Tick!).toBeGreaterThanOrEqual(7);
      expect(maxReachedX).toBeGreaterThan(7580);
    } finally {
      await seatsVm.close();
    }
  });

  it('Anivia Q detonates at the live flying sphere position with on_finish CD, doubles Chilled E damage, and revives via Eggnivia', () => {
    const { w, h, e } = statParityArena('anivia', 'zed');
    h.items = { abilityPower: 120 };
    refresh(h, w.tick);
    w.place(h, { x: 7200, y: 8000 });
    w.place(e, { x: 7650, y: 8000 });
    w.fog.refresh();

    // Unchilled E baseline damage.
    const hp0 = e.hp;
    expect(w.skills.cast(h, { slot: 'E', targetUnitId: e.id })).toBe(true);
    advance(w, 12);
    const unchilledDmg = hp0 - e.hp;
    expect(unchilledDmg).toBeGreaterThan(20);

    // Fire Q1 toward (8300, 8000); locked for first 3 ticks, cooldown deferred until Q2 detonation near e at ~tick+10.
    e.hp = e.maxHp;
    h.skills.E.cooldownTicks = 0;
    h.mana = h.maxMana;
    expect(w.skills.cast(h, { slot: 'Q', targetPos: { x: 8300, y: 8000 } })).toBe(true);
    expect(h.skills.Q.cooldownTicks).toBe(0);
    advance(w, 1);
    expect(w.skills.cast(h, { slot: 'Q' })).toBe(false); // minRecastTicks lockout
    advance(w, 9); // 10 ticks * 42.5 u/tick ~ 425u -> right on top of e at 7650
    expect(w.skills.cast(h, { slot: 'Q' })).toBe(true);
    expect(e.stunned).toBeGreaterThan(w.tick);
    expect(e.marks.anivia_chilled).toBeDefined();
    expect(h.skills.Q.cooldownTicks).toBeGreaterThan(150);

    // Chilled E deals ~2x damage.
    const hpBeforeChilledE = e.hp;
    expect(w.skills.cast(h, { slot: 'E', targetUnitId: e.id })).toBe(true);
    advance(w, 12);
    const chilledDmg = hpBeforeChilledE - e.hp;
    expect(chilledDmg).toBeGreaterThanOrEqual(Math.floor(unchilledDmg * 1.85));

    // Fatal damage triggers Eggnivia rebirth instead of death, then revives after 120 ticks.
    w.damage(e, h, 99999, 'true');
    expect(h.hp).toBeGreaterThan(0);
    expect(h.stacks.eggnivia_until).toBeGreaterThan(w.tick);
    expect(h.deaths).toBe(0);
    advance(w, 122);
    expect(h.stacks.eggnivia_until).toBeUndefined();
    expect(h.hp).toBeGreaterThan(0);
  });

  it('queues mid-flight Q2/E2 until arrival on Gragas & Lux, ferments Gragas barrel up to 150%, and starts cooldown on_finish', () => {
    // Gragas mid-flight Q2 queues detonation on arrival (0 damage on tick+1) vs 2s fermented barrel (1.5x damage).
    const fast = statParityArena('gragas', 'zed');
    fast.w.place(fast.h, { x: 7200, y: 8000 });
    fast.w.place(fast.e, { x: 7980, y: 8000 });
    fast.w.fog.refresh();
    expect(fast.w.skills.cast(fast.h, { slot: 'Q', targetPos: { x: 7980, y: 8000 } })).toBe(true);
    expect(fast.h.skills.Q.cooldownTicks).toBe(0);
    advance(fast.w, 1);
    // Barrel is still in flight (~780u / 50 = 16 ticks); pressing Q accepts the arrival detonation queue without hurting e early.
    expect(fast.w.skills.cast(fast.h, { slot: 'Q' })).toBe(true);
    expect(fast.e.hp).toBe(fast.e.maxHp);
    advance(fast.w, 17);
    const unfermentedDmg = fast.e.maxHp - fast.e.hp;
    expect(unfermentedDmg).toBeGreaterThan(30);
    expect(fast.h.skills.Q.cooldownTicks).toBeGreaterThan(100);

    const aged = statParityArena('gragas', 'zed');
    aged.w.place(aged.h, { x: 7200, y: 8000 });
    aged.w.place(aged.e, { x: 7980, y: 8000 });
    aged.w.fog.refresh();
    expect(aged.w.skills.cast(aged.h, { slot: 'Q', targetPos: { x: 7980, y: 8000 } })).toBe(true);
    advance(aged.w, 55); // 12t flight + >40t (2.0s) fermentation
    expect(aged.w.skills.cast(aged.h, { slot: 'Q' })).toBe(true);
    const fermentedDmg = aged.e.maxHp - aged.e.hp;
    expect(fermentedDmg).toBeGreaterThanOrEqual(Math.floor(unfermentedDmg * 1.45));

    // Lux mid-flight E2 also waits for singularity arrival before exploding and starting CD.
    const luxScene = statParityArena('lux', 'zed');
    luxScene.w.place(luxScene.h, { x: 7000, y: 8000 });
    luxScene.w.place(luxScene.e, { x: 7900, y: 8000 });
    luxScene.w.fog.refresh();
    expect(luxScene.w.skills.cast(luxScene.h, { slot: 'E', targetPos: { x: 7900, y: 8000 } })).toBe(true);
    expect(luxScene.h.skills.E.cooldownTicks).toBe(0);
    advance(luxScene.w, 2);
    expect(luxScene.w.skills.cast(luxScene.h, { slot: 'E' })).toBe(false);
    expect(luxScene.e.hp).toBe(luxScene.e.maxHp);
    advance(luxScene.w, 16);
    expect(luxScene.e.hp).toBeLessThan(luxScene.e.maxHp);
    expect(luxScene.h.skills.E.cooldownTicks).toBeGreaterThan(120);
  });

  it('enforces mandatory minimum recast lockouts on Jax E (20t), Sion W (60t + shield break cancel), and Akali R (50t)', () => {
    // Jax E: 1s lockout, dodges attacks, stacks Relentless Assault AS, starts CD on_finish.
    const jaxScene = statParityArena('jax', 'caitlyn');
    const baseAs = jaxScene.h.stats.attacksPerThousandTicks;
    basicAttack(jaxScene.w, jaxScene.h, jaxScene.e);
    expect(jaxScene.h.stacks.relentless_assault).toBe(1);
    expect(jaxScene.h.stats.attacksPerThousandTicks).toBeGreaterThan(baseAs);

    expect(jaxScene.w.skills.cast(jaxScene.h, { slot: 'E' })).toBe(true);
    expect(jaxScene.h.skills.E.cooldownTicks).toBe(0);
    advance(jaxScene.w, 5);
    expect(jaxScene.w.skills.cast(jaxScene.h, { slot: 'E' })).toBe(false); // locked < 20t
    const jaxHp = jaxScene.h.hp;
    basicAttack(jaxScene.w, jaxScene.e, jaxScene.h);
    expect(jaxScene.h.hp).toBe(jaxHp); // dodged!
    expect(jaxScene.h.stacks.counter_strike_dodges).toBeGreaterThanOrEqual(1);
    advance(jaxScene.w, 16); // now >= 20t
    expect(jaxScene.w.skills.cast(jaxScene.h, { slot: 'E' })).toBe(true);
    expect(jaxScene.e.stunned).toBeGreaterThan(jaxScene.w.tick);
    expect(jaxScene.h.skills.E.cooldownTicks).toBeGreaterThan(200);

    // Sion W: 3s (60t) lockout, breaking shield closes recast immediately; fatal damage triggers zombie passive.
    const sionScene = statParityArena('sion', 'zed');
    expect(sionScene.w.skills.cast(sionScene.h, { slot: 'W' })).toBe(true);
    expect(sionScene.h.shield).toBeGreaterThan(0);
    advance(sionScene.w, 15);
    expect(sionScene.w.skills.cast(sionScene.h, { slot: 'W' })).toBe(false); // < 60t lockout
    sionScene.w.damage(sionScene.e, sionScene.h, sionScene.h.shield + 50, 'true');
    expect(sionScene.h.skills.W.recastUntil ?? 0).toBeLessThanOrEqual(sionScene.w.tick);
    sionScene.w.damage(sionScene.e, sionScene.h, 99999, 'true');
    expect(sionScene.h.hp).toBeGreaterThan(0); // Glory in Death zombie active!

    // Akali R: 5t R1 windup -> 2.5s (50t) mandatory lockout between R1 and R2 execute.
    const akaliScene = statParityArena('akali', 'lux');
    akaliScene.e.hp = Math.floor(akaliScene.e.maxHp * 0.45);
    expect(akaliScene.w.skills.cast(akaliScene.h, { slot: 'R', targetUnitId: akaliScene.e.id })).toBe(true);
    advance(akaliScene.w, 5);
    expect(akaliScene.h.skills.R.recastReadyAt).toBe(akaliScene.w.tick + 50);
    advance(akaliScene.w, 15);
    expect(akaliScene.w.skills.cast(akaliScene.h, { slot: 'R', targetPos: akaliScene.e.position })).toBe(false);
    advance(akaliScene.w, 36);
    const hpBeforeR2 = akaliScene.e.hp;
    expect(akaliScene.w.skills.cast(akaliScene.h, { slot: 'R', targetPos: akaliScene.e.position })).toBe(true);
    advance(akaliScene.w, 8);
    expect(akaliScene.e.hp).toBeLessThan(hpBeforeR2);
  });

  it('executes Ornn incoming/redirected R ram + Brittle, Camille wall hookshot -> dive, Riven R2 Wind Slash, and Swain E return pull + Soul Fragments', () => {
    // Ornn W Brittle + AA proc, and R1 far spawn -> R2 headbutt redirect knockup when ram arrives within 440u.
    const ornnScene = statParityArena('ornn', 'darius');
    expect(ornnScene.w.skills.cast(ornnScene.h, { slot: 'W', targetPos: ornnScene.e.position })).toBe(true);
    advance(ornnScene.w, 16);
    expect(ornnScene.e.marks.ornn_brittle).toBeDefined();
    basicAttack(ornnScene.w, ornnScene.h, ornnScene.e);
    expect(ornnScene.e.marks.ornn_brittle).toBeUndefined();

    expect(ornnScene.w.skills.cast(ornnScene.h, { slot: 'R', targetPos: ornnScene.e.position })).toBe(true);
    // Ram starts ~2500u away at 52.5 u/tick -> reaches <= 440u of Ornn around tick 40..48.
    let redirected = false;
    for (let i = 0; i < 60; i++) {
      advance(ornnScene.w, 1);
      if ((ornnScene.h.skills.R.recastUntil ?? 0) > ornnScene.w.tick) {
        const { w, h } = ornnScene;
        const ready = (w.tickContext(h.seatId).self.skills.R.recastReadyAt ?? 0) <= w.tick;
        redirected = w.skills.cast(h, { slot: 'R', targetPos: ornnScene.e.position });
        expect(redirected).toBe(ready);
        if (redirected) break;
      }
    }
    expect(redirected).toBe(true);
    advance(ornnScene.w, 15);
    expect(ornnScene.e.airborneUntil).toBeGreaterThan(0);

    // Camille Adaptive Defenses shield on AA + E1 terrain hookshot -> E2 wall dive stun + on_finish CD.
    const camScene = statParityArena('camille', 'darius');
    basicAttack(camScene.w, camScene.h, camScene.e);
    expect(camScene.h.shield).toBeGreaterThan(0);
    camScene.w.nav.addWall({ x: 7600, y: 7650 }, { x: 7850, y: 7650 }, 80);
    expect(camScene.w.skills.cast(camScene.h, { slot: 'E', targetPos: { x: 7700, y: 7650 } })).toBe(true);
    expect(camScene.h.skills.E.cooldownTicks).toBe(0);
    advance(camScene.w, 12);
    expect(camScene.h.skills.E.recastUntil).toBeGreaterThan(camScene.w.tick);
    expect(camScene.w.skills.cast(camScene.h, { slot: 'E', targetPos: camScene.e.position })).toBe(true);
    advance(camScene.w, 10);
    expect(camScene.e.stunned).toBeGreaterThan(0);
    expect(camScene.h.skills.E.cooldownTicks).toBeGreaterThan(180);

    // Riven R1 +20% AD -> 10t lockout -> R2 Wind Slash cone execute.
    const rivScene = statParityArena('riven', 'lux');
    const baseAd = rivScene.h.stats.attackDamage;
    expect(rivScene.w.skills.cast(rivScene.h, { slot: 'R' })).toBe(true);
    expect(rivScene.h.stats.attackDamage).toBeGreaterThan(baseAd);
    advance(rivScene.w, 3);
    expect(rivScene.w.skills.cast(rivScene.h, { slot: 'R', targetPos: rivScene.e.position })).toBe(false);
    advance(rivScene.w, 9);
    const luxHp = rivScene.e.hp;
    expect(rivScene.w.skills.cast(rivScene.h, { slot: 'R', targetPos: rivScene.e.position })).toBe(true);
    expect(rivScene.h.stacks.runic_blade).toBe(2);
    rivScene.w.fog.refresh();
    const seen = rivScene.w.observation(rivScene.e.seatId).sense.visibleEnemies.find(v => v.id === rivScene.h.id);
    expect(seen?.observedCasts).toContainEqual({ slot: 'R', tick: rivScene.w.tick });
    const waves = rivScene.w.skills.missiles.filter(m => m.owner === rivScene.h && m.token.slot === 'R');
    expect(waves).toHaveLength(3);
    expect(new Set(waves.map(m => m.seen)).size).toBe(1);
    advance(rivScene.w, 8);
    expect(rivScene.e.hp).toBeLessThan(luxHp);

    // Swain E outbound -> return root -> E2 yank + +12 permanent max HP Soul Fragment.
    const swainScene = statParityArena('swain', 'lux');
    const baseMaxHp = swainScene.h.maxHp;
    swainScene.w.place(swainScene.e, { x: 8150, y: 8000 });
    expect(swainScene.w.skills.cast(swainScene.h, { slot: 'E', targetPos: swainScene.e.position })).toBe(true);
    let pulled = false;
    for (let i = 0; i < 40; i++) {
      advance(swainScene.w, 1);
      if ((swainScene.h.skills.E.recastUntil ?? 0) > swainScene.w.tick) {
        const beforeDist2 = distance2(swainScene.h.position, swainScene.e.position);
        pulled = swainScene.w.skills.cast(swainScene.h, { slot: 'E' });
        advance(swainScene.w, 8);
        expect(distance2(swainScene.h.position, swainScene.e.position)).toBeLessThan(beforeDist2);
        break;
      }
    }
    expect(pulled).toBe(true);
    expect(swainScene.h.stacks.soul_fragments).toBeGreaterThanOrEqual(1);
    expect(swainScene.h.maxHp).toBeGreaterThanOrEqual(baseMaxHp + 12);
  });

  it('auto-pulls on Amumu Q (with 3s inter-charge CD & Cursed Touch), midpoint-pulls/wall-refunds on Nautilus Q, and auto-dashes on Leona E + Sunlight', () => {
    // Amumu Q auto-dashes onto hit target, sets 60t inter-charge lockout on 2nd charge, and converts 10% magic dmg into bonus true dmg.
    const amu = statParityArena('amumu', 'darius');
    amu.w.place(amu.e, { x: 8150, y: 8000 });
    amu.w.fog.refresh();
    expect(amu.h.skills.Q.charges).toBe(2);
    expect(amu.w.skills.cast(amu.h, { slot: 'Q', targetPos: amu.e.position })).toBe(true);
    expect(amu.h.skills.Q.charges).toBe(1);
    expect(amu.h.skills.Q.cooldownTicks).toBe(60);
    advance(amu.w, 16);
    expect(distance2(amu.h.position, amu.e.position)).toBeLessThan(180 ** 2);
    expect(amu.e.stunned).toBeGreaterThan(0);

    // Nautilus passive roots on AA; Q pulls both units toward midpoint, and terrain hit refunds 50% CD.
    const naut = statParityArena('nautilus', 'lux');
    basicAttack(naut.w, naut.h, naut.e);
    expect(naut.e.rooted).toBeGreaterThan(naut.w.tick);
    naut.w.place(naut.h, { x: 7400, y: 8000 });
    naut.w.place(naut.e, { x: 8000, y: 8000 });
    expect(naut.w.skills.cast(naut.h, { slot: 'Q', targetPos: naut.e.position })).toBe(true);
    advance(naut.w, 16);
    expect(naut.h.position.x).toBeGreaterThan(7550);
    expect(naut.e.position.x).toBeLessThan(7880);

    naut.w.place(naut.e, { x: 8600, y: 8000 });
    naut.h.skills.Q.cooldownTicks = 0;
    naut.h.mana = naut.h.maxMana;
    naut.w.nav.addWall({ x: 7500, y: 7600 }, { x: 7900, y: 7600 }, 80);
    const fullCd = naut.h.spec.kit.Q.cooldownTicksByRank[0]!;
    expect(naut.w.skills.cast(naut.h, { slot: 'Q', targetPos: { x: 7700, y: 7600 } })).toBe(true);
    advance(naut.w, 12);
    expect(naut.h.skills.Q.cooldownTicks).toBeLessThanOrEqual(Math.ceil(fullCd * 0.55));

    // Leona E pierces to the last enemy hero hit and applies Sunlight, which ally damage consumes.
    const leo = statParityArena('leona', 'lux', 'ezreal');
    leo.w.place(leo.h, { x: 7300, y: 8000 });
    leo.w.place(leo.e, { x: 7600, y: 8000 });
    leo.w.place(leo.other, { x: 7850, y: 8000 });
    leo.w.fog.refresh();
    expect(leo.w.skills.cast(leo.h, { slot: 'E', targetPos: leo.other.position })).toBe(true);
    advance(leo.w, 22);
    expect(distance2(leo.h.position, leo.other.position)).toBeLessThan(150 ** 2);
    expect(leo.other.marks.sunlight).toBeDefined();
    leo.w.damage(leo.ally, leo.other, 10, 'physical');
    expect(leo.other.marks.sunlight).toBeUndefined();
  });

  it('activates role-defining passives across Fiora, Jarvan IV, Zac, Draven, Xayah, Smolder, Zyra, and Seraphine', () => {
    // Fiora spawns a directional Vital and procs bonus true damage + heal when striking from the matching quadrant.
    const fio = statParityArena('fiora', 'sion');
    advance(fio.w, 12);
    const quad = fio.e.marks.fiora_vital?.payload ?? 0;
    expect(quad).toBeGreaterThanOrEqual(0);
    const offsets = [
      { x: 0, y: -150 }, // N
      { x: 150, y: 0 },  // E
      { x: 0, y: 150 },  // S
      { x: -150, y: 0 }, // W
    ] as const;
    for (const off of offsets) {
      if (!fio.e.marks.fiora_vital) break;
      fio.w.place(fio.h, { x: fio.e.position.x + off.x, y: fio.e.position.y + off.y });
      fio.h.hp = Math.floor(fio.h.maxHp * 0.6);
      const beforeHeal = fio.h.hp;
      basicAttack(fio.w, fio.h, fio.e);
      if (!fio.e.marks.fiora_vital) {
        expect(fio.h.hp).toBeGreaterThan(beforeHeal);
        break;
      }
    }
    expect(fio.e.marks.fiora_vital).toBeUndefined();

    // Jarvan IV E+Q flag-and-drag dashes Jarvan to his Demacian Standard and knocks up enemies along the path.
    const j4 = statParityArena('jarvan_iv', 'lux');
    j4.w.place(j4.h, { x: 7400, y: 8000 });
    j4.w.place(j4.e, { x: 7650, y: 8000 });
    expect(j4.w.skills.cast(j4.h, { slot: 'E', targetPos: { x: 7900, y: 8000 } })).toBe(true);
    advance(j4.w, 2);
    expect(j4.w.skills.cast(j4.h, { slot: 'Q', targetPos: { x: 7900, y: 8000 } })).toBe(true);
    advance(j4.w, 12);
    expect(j4.h.position.x).toBeGreaterThan(7750);
    expect(j4.e.airborneUntil).toBeGreaterThan(0);

    // Zac spawns goo chunks on ability hits and divides into bloblets on fatal damage instead of dying immediately.
    const zacScene = statParityArena('zac', 'darius');
    expect(zacScene.w.skills.cast(zacScene.h, { slot: 'W' })).toBe(true);
    advance(zacScene.w, 2);
    expect(zacScene.w.deployables.some((d) => d.hp > 0 && d.owner === zacScene.h && d.variant === 'spell_shard')).toBe(true);
    zacScene.w.damage(zacScene.e, zacScene.h, 99999, 'true');
    expect(zacScene.h.deaths).toBe(0);
    expect(zacScene.h.hp).toBeGreaterThan(0);

    // Draven Q drops a Spinning Axe shard on attack impact; catching it refreshes W and increments Adoration, and kills cash in bonus gold.
    const drv = statParityArena('draven', 'lux');
    drv.h.skills.W.cooldownTicks = 120;
    expect(drv.w.skills.cast(drv.h, { slot: 'Q' })).toBe(true);
    basicAttack(drv.w, drv.h, drv.e);
    const axe = drv.w.deployables.find((d) => d.hp > 0 && d.owner === drv.h && d.variant === 'spell_shard');
    expect(axe).toBeDefined();
    drv.w.place(drv.h, axe!.position);
    advance(drv.w, 2);
    expect(drv.h.skills.W.cooldownTicks).toBe(0);
    expect(drv.h.stacks.adoration).toBeGreaterThanOrEqual(1);
    drv.h.stacks.adoration = 40;
    const goldBefore = drv.h.gold;
    drv.w.damage(drv.h, drv.e, 99999, 'true');
    expect(drv.h.gold - goldBefore).toBeGreaterThanOrEqual(400); // kill gold + >=140 Adoration bounty

    // Xayah Q + Clean Cuts attacks plant >=3 feathers behind target, and E Bladecaller recalls them to root for 1.25s.
    const xay = statParityArena('xayah', 'darius');
    xay.w.place(xay.h, { x: 7400, y: 8000 });
    xay.w.place(xay.e, { x: 7700, y: 8000 });
    expect(xay.w.skills.cast(xay.h, { slot: 'Q', targetPos: xay.e.position })).toBe(true);
    advance(xay.w, 8);
    basicAttack(xay.w, xay.h, xay.e);
    advance(xay.w, 12);
    const feathers = xay.w.deployables.filter((d) => d.hp > 0 && d.owner === xay.h && d.variant === 'spell_shard');
    expect(feathers.length).toBeGreaterThanOrEqual(3);
    expect(xay.w.skills.cast(xay.h, { slot: 'E' })).toBe(true);
    advance(xay.w, 12);
    expect(xay.e.rooted).toBeGreaterThan(0);

    // Smolder at 225 Dragon Practice stacks burns and executes low-HP champions below threshold.
    const smo = statParityArena('smolder', 'lux');
    smo.h.stacks.dragon_practice = 230;
    smo.e.hp = Math.floor(smo.e.maxHp * 0.06);
    expect(smo.w.skills.cast(smo.h, { slot: 'Q', targetUnitId: smo.e.id })).toBe(true);
    advance(smo.w, 15);
    expect(smo.e.hp).toBe(0);

    // Zyra W plants a seed and Q sprouts it into a Thorn Spitter plant turret (variant: 'brush', never untagged pet / fakeTibbers).
    const zyr = statParityArena('zyra', 'zed');
    expect(zyr.w.skills.cast(zyr.h, { slot: 'W', targetPos: { x: 7750, y: 8000 } })).toBe(true);
    expect(zyr.w.skills.cast(zyr.h, { slot: 'Q', targetPos: { x: 7750, y: 8000 } })).toBe(true);
    advance(zyr.w, 18);
    const plant = zyr.w.deployables.find((d) => d.hp > 0 && d.owner === zyr.h && d.companionKind === 'turret');
    expect(plant).toBeDefined();
    expect(plant!.variant).toBe('brush');

    // Seraphine spawns primed at 2/3 Echo stacks (and re-primes every 3rd basic spell), double-casting E to slow then root!
    const sera = statParityArena('seraphine', 'zed');
    const zedBeforeEchoE = sera.e.hp;
    expect(sera.w.skills.cast(sera.h, { slot: 'E', targetPos: sera.e.position })).toBe(true);
    advance(sera.w, 25);
    expect(sera.e.hp).toBeLessThan(zedBeforeEchoE);
    // Unslowed target gets slowed by E1 and rooted by the automatic Echo E2!
    expect(sera.e.rooted).toBeGreaterThan(0);
  });

  it('executes authentic behavioral CC (slowed Charm walk, Berserk friendly-fire kill credit, Fear flee, Sleep wake burst, Nearsight) and exposes Fiora/Akali micro coordinates', () => {
    // 1) Ahri E applies slowed Charm (-65% MS) and makes enemy walk harmlessly toward Ahri instead of freezing in place.
    const ahr = statParityArena('ahri', 'lux');
    ahr.w.place(ahr.h, { x: 7400, y: 8000 });
    ahr.w.place(ahr.e, { x: 7850, y: 8000 });
    ahr.w.fog.refresh();
    const baseLuxMs = ahr.e.stats.moveSpeed;
    expect(ahr.w.skills.cast(ahr.h, { slot: 'E', targetPos: ahr.e.position })).toBe(true);
    advance(ahr.w, 12);
    expect(ahr.e.tauntMode).toBe('charm');
    expect(ahr.w.observation(ahr.e.seatId).self.charmedTicks).toBeGreaterThan(0);
    expect(ahr.e.stats.moveSpeed).toBeLessThan(Math.round(baseLuxMs * 0.5));
    const xOnCharmHit = ahr.e.position.x;
    advance(ahr.w, 16);
    expect(ahr.e.position.x).toBeLessThan(xOnCharmHit - 25);
    expect(ahr.e.position.x).toBeGreaterThan(7520);

    // 2) Rakan R charms touched enemies on contact and grants +75% burst haste on first champion touched;
    //    Seraphine R extends range by +1200 through allied champions to charm distant enemies beyond 1200u!
    const rak = statParityArena('rakan', 'zed');
    rak.w.place(rak.h, { x: 7600, y: 8000 });
    rak.w.place(rak.e, { x: 7710, y: 8000 });
    expect(rak.w.skills.cast(rak.h, { slot: 'R' })).toBe(true);
    advance(rak.w, 4);
    expect(rak.e.tauntMode).toBe('charm');
    expect(rak.h.fastBps).toBeGreaterThanOrEqual(7500);

    const enc = statParityArena('seraphine', 'lux', 'ezreal');
    enc.w.place(enc.h, { x: 7000, y: 8000 });
    enc.w.place(enc.ally, { x: 7850, y: 8000 });
    enc.w.place(enc.e, { x: 8700, y: 8000 }); // 1700u away (> 1200u base R range)
    enc.w.fog.refresh();
    expect(enc.w.skills.cast(enc.h, { slot: 'R', targetPos: enc.ally.position })).toBe(true);
    advance(enc.w, 40);
    expect(enc.e.tauntMode).toBe('charm');
    expect(enc.e.position.x).toBeLessThan(8700);

    // 3) Renata Glasc R Hostile Takeover berserks enemy Caitlyn (+100% AS) into attacking & killing her own teammate, crediting Renata!
    const ren = statParityArena('renata_glasc', 'caitlyn', 'braum');
    ren.w.place(ren.h, { x: 7300, y: 8000 });
    ren.w.place(ren.e, { x: 7650, y: 8000 });
    ren.w.place(ren.other, { x: 7820, y: 8000 });
    ren.other.hp = 40;
    ren.other.shield = 0;
    const baseCaitAs = ren.e.stats.attacksPerThousandTicks;
    ren.w.fog.refresh();
    expect(ren.w.skills.cast(ren.h, { slot: 'R', targetPos: ren.e.position })).toBe(true);
    let sawBerserk = false;
    for (let i = 0; i < 36; i++) {
      advance(ren.w, 1);
      if (ren.e.tauntMode === 'berserk') {
        sawBerserk = true;
        expect(ren.e.stats.attacksPerThousandTicks).toBeGreaterThan(baseCaitAs);
        expect(ren.w.observation(ren.e.seatId).self.berserkedTicks).toBeGreaterThan(0);
      }
    }
    expect(sawBerserk).toBe(true);
    expect(ren.other.hp).toBe(0);
    expect(ren.h.kills).toBe(1);
    expect(ren.e.kills).toBe(0);

    // 4) Hecarim R fears enemies at destination (-60% MS fleeing away from Hecarim).
    const hec = statParityArena('hecarim', 'lux');
    hec.w.place(hec.h, { x: 7000, y: 8000 });
    hec.w.place(hec.e, { x: 7900, y: 8000 });
    hec.w.fog.refresh();
    expect(hec.w.skills.cast(hec.h, { slot: 'R', targetPos: { x: 7850, y: 8000 } })).toBe(true);
    advance(hec.w, 20);
    expect(hec.e.tauntMode).toBe('fear');
    expect(hec.w.observation(hec.e.seatId).self.fearedTicks).toBeGreaterThan(15);
    const xAfterFear = hec.e.position.x;
    advance(hec.w, 10);
    expect(hec.e.position.x).toBeGreaterThan(xAfterFear);

    // 5) Lillia Q applies Dream Dust -> R applies 1.5s Drowsy then Sleep -> allied spell hit wakes target & procs bonus magic damage!
    const lil = statParityArena('lillia', 'sion');
    lil.w.place(lil.h, { x: 7600, y: 8000 });
    lil.w.place(lil.e, { x: 7950, y: 8000 });
    expect(lil.w.skills.cast(lil.h, { slot: 'Q' })).toBe(true);
    advance(lil.w, 8);
    expect(lil.e.marks.dream_dust).toBeDefined();
    expect(lil.w.skills.cast(lil.h, { slot: 'R' })).toBe(true);
    advance(lil.w, 15);
    expect(lil.e.stunned).toBeLessThanOrEqual(lil.w.tick); // still Drowsy, not yet Asleep
    advance(lil.w, 24);
    expect(lil.e.stunned).toBeGreaterThan(lil.w.tick + 15); // now Asleep!
    const hpAsleep = lil.e.hp;
    lil.w.damage(lil.ally, lil.e, 20, 'magic', 'spell');
    expect(lil.e.stunned).toBeLessThanOrEqual(lil.w.tick); // woken immediately!
    expect(hpAsleep - lil.e.hp).toBeGreaterThan(60); // includes wake-up burst beyond the 20 raw magic hit

    // 6) Graves W Smoke Screen applies Nearsight (250u vision cap) to enemies inside the smoke cloud.
    const grv = statParityArena('graves', 'caitlyn');
    grv.w.place(grv.h, { x: 7300, y: 8000 });
    grv.w.place(grv.e, { x: 7900, y: 8000 });
    grv.w.fog.refresh();
    expect(grv.w.observation(grv.e.seatId).sense.visibleEnemies.some((v) => v.id === grv.h.id)).toBe(true);
    expect(grv.w.skills.cast(grv.h, { slot: 'W', targetPos: grv.e.position })).toBe(true);
    advance(grv.w, 3);
    grv.w.fog.refresh();
    const blindedObs = grv.w.observation(grv.e.seatId);
    expect(blindedObs.self.nearsightedTicks).toBeGreaterThan(0);
    expect(blindedObs.sense.visibleEnemies.some((v) => v.id === grv.h.id)).toBe(false);

    // 7) Fiora Vital quadrant (.payload 0..3) and Akali Assassin's Mark ring center (self.stacks.akali_ring_x/y) are exposed in PlayerObservation.
    const fioObsScene = statParityArena('fiora', 'darius');
    advance(fioObsScene.w, 40);
    fioObsScene.w.fog.refresh();
    const fioObs = fioObsScene.w.observation(fioObsScene.h.seatId);
    const foeVital = fioObs.sense.visibleEnemies.find((v) => v.id === fioObsScene.e.id)?.marks?.fiora_vital;
    expect(foeVital?.payload).toBeDefined();
    expect(foeVital!.payload!).toBeGreaterThanOrEqual(0);
    expect(foeVital!.payload!).toBeLessThanOrEqual(3);

    const akaScene = statParityArena('akali', 'darius');
    akaScene.w.place(akaScene.h, { x: 7600, y: 8000 });
    akaScene.w.place(akaScene.e, { x: 7820, y: 8000 });
    expect(akaScene.w.skills.cast(akaScene.h, { slot: 'Q', targetPos: akaScene.e.position })).toBe(true);
    advance(akaScene.w, 6);
    const akaObs = akaScene.w.observation(akaScene.h.seatId);
    expect(akaObs.self.stacks?.akali_ring_x).toBe(akaScene.e.position.x);
    expect(akaObs.self.stacks?.akali_ring_y).toBe(akaScene.e.position.y);
    akaScene.w.place(akaScene.h, { x: 7000, y: 8000 }); // step >500u outside ring
    advance(akaScene.w, 2);
    const akaOutObs = akaScene.w.observation(akaScene.h.seatId);
    expect(akaOutObs.self.stacks?.akali_ring_x).toBeUndefined();
    expect(akaOutObs.self.stacks?.swinging_kama_until).toBeGreaterThan(akaScene.w.tick);
  });
});
