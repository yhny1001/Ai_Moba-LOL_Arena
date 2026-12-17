import { LANES, RIFT_MAP_SPEC, SIDES, roleOf, sideOf } from '@arena/protocol';
import type { ItemId, Lane, SeatId, TickAction, TickContext, Vec2 } from '@arena/protocol';
import type { SynchronousSeatController } from './entities.js';
import { bySeat, idleAction, opposite } from './entities.js';
import { distance2 } from './navigation.js';
const empty = { action: idleAction, elapsedMs: 0 };
const builds: Record<string, readonly ItemId[]> = {
  top: ['boots','sunfire_aegis','trinity_force','gargoyle_plate','sterak_gage','thornmail'],
  jungle: ['long_sword','ghostblade','ruined_blade','black_cleaver','guardian_angel','mercury_treads'],
  mid: ['amp_tome','luden_echo','zhonya_hourglass','deathcap','void_staff','sorcerer_shoes'],
  bot: ['long_sword','ruined_blade','berserker_greaves','infinity_edge','rapid_firecannon','bloodthirster'],
  support: ['boots','locket','redemption','ardent_censer','mercury_treads','gargoyle_plate'],
};
const sites = new Map(RIFT_MAP_SPEC.structures.map(s => [s.id, s]));
const objectives = Object.fromEntries(SIDES.map(side => [side, Object.fromEntries(LANES.map(lane => [lane,
  ['outer','inner','inhibitor','crystal'].map(tier => side + '-' + lane + '-' + tier)
    .concat(side + '-gate-1', side + '-gate-2', side + '-nexus')]))]));
const campRoute = ['blue_buff','gromp','wolves','red_buff','raptors','krugs'];
export function createBenchmarkSeatController(): SynchronousSeatController {
  const initial = (id: SeatId, index: number) => ({ index, role: roleOf(id), side: sideOf(id), destroyed: new Set<string>(), buy: 0,
    lastRecall: -10000, route: 1, lane: '' as string, camp: 0, attackId: '', nextAttack: 0, period: 30 });
  const memory = bySeat(initial);
  return {
    contextLifetime: 'callback',
    onMatchStart(id) { memory[id] = initial(id, memory[id].index); return { elapsedMs: 0 }; },
    onTick(id: SeatId, ctx: TickContext) {
      const mem = memory[id], t = ctx.tick;
      const contract = ctx.comms.activeContract;
      if (contract?.status === 'PENDING' && contract.openedTick === t && contract.request.invitedSeats.includes(id))
        return { elapsedMs: 0, action: { commsOp: { kind: 'ACK', proposalId: contract.proposalId, readyInTicks: 6 } } };
      // Re-evaluate the map once per second; a committed auto-attack and contract responses
      // still run on their exact tick between strategic decisions.
      if (t % 20 !== 0) {
        if (mem.attackId && t >= mem.nextAttack) {
          mem.nextAttack = t + mem.period;
          return { elapsedMs: 0, action: { cast: { slot: 'AA', targetUnitId: mem.attackId } } };
        }
        return empty;
      }
      mem.attackId = '';
      const h = ctx.self, { role, side, index } = mem, foe = opposite(side);
      if (!h.hp || h.recallTicksRemaining) return empty;
      const pos = h.position, fountain = RIFT_MAP_SPEC.bases[side].fountain.center;
      const a: { -readonly [K in keyof TickAction]?: TickAction[K] } = {};
      const inBase = distance2(pos, fountain) < 510 ** 2;
      if (inBase) {
        const item = builds[role]![mem.buy];
        if (item && ctx.shop.goldNeeded(item) <= h.gold) { a.shopOp = { op: 'buy', itemId: item }; mem.buy++; }
        if (h.hp < h.maxHp * 0.85 || h.mana < h.maxMana * 0.45) return { action: a, elapsedMs: 0 };
      }
      const enemies = ctx.sense.visibleEnemies;
      let enemyNear900 = false;
      for (let i = 0; i < enemies.length; i++) if (distance2(enemies[i]!.position, pos) < 810000) { enemyNear900 = true; break; }
      if (!inBase && t - mem.lastRecall > 900 && !enemyNear900 &&
          (h.hp < h.maxHp * 0.28 || (h.gold >= 3400 && mem.buy < 6))) {
        mem.lastRecall = t; return { action: { move: { mode: 'recall' } }, elapsedMs: 0 };
      }
      const structures = ctx.sense.structures;
      for (let i = 0, len = structures.length; i < len; i++) {
        const s = structures[i]!;
        if (s.side === foe) {
          if (!s.hp) mem.destroyed.add(s.id); else mem.destroyed.delete(s.id);
        }
      }
      const group = t >= 24500;
      const lane: Lane = group ? 'mid' : role === 'top' ? 'top' : role === 'mid' || role === 'jungle' ? 'mid' : 'bot';
      const road = RIFT_MAP_SPEC.lanes[lane].waypoints;
      if (mem.lane !== lane) { mem.route = 1; mem.lane = lane; }
      const order = objectives[foe]![lane]!;
      const nexusOpen = mem.destroyed.has(foe + '-gate-1') && mem.destroyed.has(foe + '-gate-2') &&
        (mem.destroyed.has(foe + '-top-crystal') || mem.destroyed.has(foe + '-mid-crystal') || mem.destroyed.has(foe + '-bot-crystal'));
      let siteId = foe + '-nexus';
      if (!nexusOpen) {
        for (let i = 0; i < order.length; i++) if (!mem.destroyed.has(order[i]!)) { siteId = order[i]!; break; }
      }
      const site = sites.get(siteId)!;
      let structure: typeof structures[number] | undefined;
      for (let i = 0, len = structures.length; i < len; i++) {
        const s = structures[i]!;
        if (s.id === siteId && s.hp > 0) { structure = s; break; }
      }
      const minions = ctx.sense.minions;
      let target: { id: string; position: Vec2; hp: number | null } | undefined;
      let objective = false, destination: Vec2 = site.position;
      const range = h.stats.attackRange, reach2 = (range + 26) * (range + 26);
      const baronRotation = t >= 24000 && t < 27000 && (role === 'mid' || role === 'support');
      if (baronRotation || role === 'jungle' && (!group || t < 27000)) {
        const camps = ctx.sense.monsters;
        const epic = t >= 24000 ? 'baron' : t >= 9600 && t < 16000 ? 'herald' : 'elemental_dragon';
        const boss = camps.find(m => m.kind === epic);
        const route = campRoute;
        let camp = camps.find(m => m.id === side + '-' + route[mem.camp % route.length]);
        if (camp?.hp === 0) { mem.camp++; camp = camps.find(m => m.id === side + '-' + route[mem.camp % route.length]); }
        const active = t >= 6000 && boss && boss.hp !== 0 ? boss : role === 'jungle' ? camp : undefined;
        if (active) {
          destination = active.position; objective = true;
          const defenders = active.kind === 'baron' && active.hp !== null && active.maxHp !== null && active.hp > active.maxHp * 0.65
            ? enemies.filter(e => distance2(e.position, active.position) <= 1350 ** 2) : [];
          if (defenders.length >= 2) target = defenders.reduce((a, b) => a.hp <= b.hp ? a : b);
          else if (active.hp) target = active;
        }
      }
      if (!objective) {
        let lastHp = Infinity;
        for (let i = 0, len = minions.length; i < len; i++) {
          const m = minions[i]!;
          if (m.side === foe && distance2(pos, m.position) <= reach2 && m.hp < lastHp) { target = m; lastHp = m.hp; }
        }
        let e: typeof enemies[number] | undefined;
        for (let i = 0; i < enemies.length; i++) if (distance2(pos, enemies[i]!.position) <= reach2) { e = enemies[i]; break; }
        if (e && (!target || e.hp < h.stats.attackDamage * 2 || target.hp! > h.stats.attackDamage * 2)) target = e;
        if (structure && distance2(pos, structure.position) <= reach2) {
          let escorted = group;
          if (!escorted) {
            for (let i = 0, len = minions.length; i < len; i++) {
              const m = minions[i]!;
              if (m.side === side && distance2(m.position, site.position) < 640000) { escorted = true; break; }
            }
          }
          if (escorted) target = structure;
        }
        if (group && distance2(pos, site.position) < 3610000 && structure && distance2(pos, structure.position) > reach2) target = structure;
        if (!target) {
          const next = road[side === 'blue' ? mem.route : road.length - 1 - mem.route]!;
          if (distance2(pos, next) < 202500 && mem.route < road.length - 1) mem.route++;
          if (!group && mem.route < road.length / 2 && distance2(pos, site.position) > 2890000) destination = next;
          if (!group) {
            for (let i = 0, len = minions.length; i < len; i++) {
              const m = minions[i]!;
              if (m.side === foe && distance2(pos, m.position) < 1210000) { target = m; break; }
            }
          }
        }
      }
      const visibleTarget = target && target.hp ? target : undefined;
      if (visibleTarget) {
        destination = visibleTarget.position;
        const inRange = distance2(pos, destination) <= reach2;
        if (inRange) {
          a.move = { mode: 'stop' }; mem.attackId = visibleTarget.id;
          mem.period = Math.max(4, Math.round(1000 / h.stats.attacksPerThousandTicks));
          mem.nextAttack = t + Math.max(1, h.attackCooldownTicks || mem.period);
        }
        const smite = objective && role === 'jungle' && !('seatId' in visibleTarget) && visibleTarget.hp! <= (h.smiteDamage ?? 490 + 28 * h.level) ?
          h.summoners.findIndex(spell => spell.spell === 'smite' && !spell.cooldownTicks) : -1;
        if (smite >= 0) a.cast = { slot: smite === 0 ? 'SUMMONER_1' : 'SUMMONER_2', targetUnitId: visibleTarget.id };
        else if (!h.attackCooldownTicks && inRange) a.cast = { slot: 'AA', targetUnitId: visibleTarget.id };
        else {
          const castSlots = ['R','Q','E','W'] as const;
          let slot: typeof castSlots[number] | undefined;
          const d2 = distance2(pos, destination);
          for (let i = 0; i < 4; i++) {
            const s = castSlots[i]!, p = ctx.myHeroSpec[s].primitives[0]!, r = p.range || p.radius || 450;
            if (h.skills[s].rank && !h.skills[s].cooldownTicks && d2 <= r * r) { slot = s; break; }
          }
          if (slot) {
            const p = ctx.myHeroSpec[slot].primitives[0]!;
            a.cast = { slot, targetUnitId: p.id === 'P16' && p.effect.kind === 'ally_arrival' ? (ctx.allies.find(a => a.hp && a.hp < a.maxHp * 0.7)?.id ?? h.id) : visibleTarget.id,
              targetPos: destination };
          }
        }
      }
      if (target && enemies.some(e => e.id === target.id) && distance2(pos, target.position) <= reach2) {
        const i = h.summoners.findIndex(s => !s.cooldownTicks && (s.spell === 'ignite' && target.hp! < 500 || s.spell === 'exhaust' && h.hp < h.maxHp * 0.5));
        if (i >= 0) a.cast = { slot: i ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: target.id };
      }
      a.move ??= { mode: 'path_to', target: destination };
      if (!a.cast && t % 240 === 20 * index) a.cast = { slot: 'WARD', targetPos: pos };
      if (h.hp < h.maxHp * 0.6 && h.inventory.some(i => i && !i.cooldownTicks && ['locket','zhonya_hourglass','gargoyle_plate','redemption','ghostblade'].includes(i.itemId)))
        a.cast = { slot: 'ITEM_ACTIVE', targetPos: pos };
      if (!contract && t >= ctx.comms.nextInitiationTick && t % 600 === 20 * index) {
        a.commsOp = { kind: 'PROPOSE', intent: objective ? 'CONTEST_DRAGON' : 'PUSH_TOWER', rallyPos: destination, etaTicks: 20,
          invitedSeats: [ctx.allies[0]!.seatId] };
      }
      return { action: a, elapsedMs: 0 };
    },
  };
}

