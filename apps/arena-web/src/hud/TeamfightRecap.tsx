import type { ChampionProfile } from '../data/champion-profile.js';
import { SEAT_IDS, sideOf, type SeatId } from '@arena/protocol';
import { bySeat, familyName } from '../data/catalog.js';
import { upper } from '../data/demo-replay.js';
import { latest, type ReplayIndex } from '../services/replayIndex.js';
import { loadoutStat } from './BottomScoreboard.js';
import { Portrait } from './art.js';

type Kill = ReplayIndex['kills'][number];
type Champions = Readonly<Record<SeatId, ChampionProfile>>;
const radiusSquared = 4200 ** 2;
const distanceSquared = (a: Kill['position'], b: Kill['position']) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

function summarize(index: ReplayIndex, champions: Champions, kills: Kill[], firstBlood: Kill | undefined) {
  const startTick = kills[0]!.tick, lastKillTick = kills.at(-1)!.tick, endTick = lastKillTick + 40;
  const exchange = { blue: 0, red: 0 };
  const contributions = bySeat(id => ({ id, kills: 0, deaths: 0, assists: 0, damage: 0 }));
  let goldSwing = 0;
  // Kill and assist payouts remain attributable even if a second fight happens elsewhere.
  for (const kill of kills) {
    const killer = kill.killer!, side = sideOf(killer), first = kill === firstBlood;
    exchange[side]++;
    contributions[killer].kills++;
    contributions[kill.victim].deaths++;
    for (const ally of kill.assists) contributions[ally].assists++;
    const income = 300 + (kill.bountyGold ?? 0) + (first ? 150 : 0) + kill.assists.length * (first ? 150 : 100);
    goldSwing += side === 'blue' ? income : -income;
  }

  // Include the opening burst and only casts directed at an enemy hero in this fight.
  let firstContact = startTick;
  for (const cast of index.window(index.actions, startTick - 40, lastKillTick)) {
    if (cast.kind !== 'cast' || !cast.targetId) continue;
    const target = index.replay.entities[index.ids.get(cast.targetId) ?? -1];
    if (target?.kind !== 'hero' || sideOf(target.seatId) === sideOf(cast.seatId) ||
        !kills.some(k => distanceSquared(k.position, cast.targetPos ?? cast.position) <= radiusSquared)) continue;
    const champ = champions[cast.seatId], stats = latest(index.stats[cast.seatId], cast.tick);
    const ad = loadoutStat(champ, stats, 'attackDamage'), ap = loadoutStat(champ, stats, 'abilityPower');
    const slot = cast.slot;
    let damage = 0;
    if (slot === 'AA') damage = ad;
    if (slot === 'Q' || slot === 'W' || slot === 'E' || slot === 'R') {
      const rank = Math.max(1, stats?.skills[slot].rank ?? 1);
      for (const primitive of champ.kit[slot].primitives) {
        if (!('damage' in primitive)) continue;
        const d = primitive.damage;
        damage += d.base + d.perRank * (rank - 1) + (ad * d.attackDamageBps + ap * d.abilityPowerBps) / 10000;
      }
    }
    firstContact = Math.min(firstContact, cast.tick);
    contributions[cast.seatId].damage += Math.round(damage);
  }
  for (const id of SEAT_IDS) {
    const row = contributions[id];
    if (!row.kills && !row.assists && !row.deaths && !row.damage) continue;
    const before = latest(index.stats[id], firstContact - 1), after = latest(index.stats[id], endTick);
    // Prefer cumulative hero damage if both samples bracket this encounter closely.
    if (before?.damageDealt !== undefined && after?.damageDealt !== undefined &&
        before.tick >= firstContact - 40 && after.tick >= lastKillTick) {
      row.damage = Math.max(0, after.damageDealt - before.damageDealt);
    }
  }
  const before = latest(index.replay.economySamples, firstContact - 1);
  const after = latest(index.replay.economySamples, endTick);
  let goldEstimated = true;
  if (before && after && before.tick >= firstContact - 40 && after.tick >= lastKillTick) {
    const elsewhere = (event: { position: Kill['position'] }) =>
      kills.every(kill => distanceSquared(event.position, kill.position) > radiusSquared);
    const from = before.tick + 1;
    const otherIncome = index.window(index.kills, from, after.tick).some(kill => kill.killer && !kills.includes(kill)) ||
      index.window(index.objectives, from, after.tick).some(elsewhere) || index.window(index.plates, from, after.tick).some(elsewhere) ||
      index.window(index.structures, from, after.tick).some(e => e.kind === 'structure_destroyed' && elsewhere(e));
    if (!otherIncome) {
      goldSwing = after.goldDiff - before.goldDiff;
      goldEstimated = false;
    }
  }
  const carry = Object.values(contributions).sort((a, b) =>
    b.damage - a.damage || (b.kills + b.assists) - (a.kills + a.assists) || b.kills - a.kills || a.deaths - b.deaths)[0]!;
  return { startTick, lastKillTick, endTick, exchange, goldSwing, goldEstimated, carry };
}

/** A first kill can find a partner for eight seconds. A confirmed fight closes after two quiet seconds. */
export function computeTeamfightRecaps(index: ReplayIndex, champions: Champions) {
  let open: Kill[][] = [];
  const fights: Kill[][] = [];
  for (const kill of index.kills) {
    if (!kill.killer) continue;
    open = open.filter(group => kill.tick - group.at(-1)!.tick <= (group.length === 1 ? 160 : 40));
    let closest: Kill[] | undefined, best = Infinity;
    for (const group of open) {
      if (group.some(k => distanceSquared(k.position, kill.position) > radiusSquared)) continue;
      const distance = distanceSquared(group.at(-1)!.position, kill.position);
      if (distance < best) { best = distance; closest = group; }
    }
    if (closest) {
      closest.push(kill);
      if (closest.length === 2) fights.push(closest);
    } else open.push([kill]);
  }
  const firstBlood = index.kills.find(kill => kill.killer);
  return fights.map(group => summarize(index, champions, group, firstBlood)).sort((a, b) => a.endTick - b.endTick);
}

export function TeamfightRecap({ recaps, index, t }: {
  recaps: ReturnType<typeof computeTeamfightRecaps>; index: ReplayIndex; t: number;
}) {
  const fight = recaps[upper(recaps, t - 35, r => r.endTick) - 1];
  if (!fight || t > fight.endTick + 165) return null;
  const { exchange, goldSwing, goldEstimated, carry } = fight;
  const side = exchange.red > exchange.blue ? 'red' : 'blue';
  const other = side === 'blue' ? 'red' : 'blue';
  const family = index.replay.header.roster[carry.id].family;
  const reveal = Math.min(1, (t - fight.endTick - 34) / 6, (fight.endTick + 166 - t) / 8);
  return <aside className={'teamfight-recap ' + side} aria-label="团战结算"
    style={{ opacity: reveal, transform: 'translateY(' + (1 - reveal) * -6 + 'px)' }}>
    <div className="fight-exchange"><small>团战结算</small>
      <strong>{exchange.blue === exchange.red ? '双方' : side === 'blue' ? '蓝方' : '红方'} {exchange[side]} 换 {exchange[other]}</strong>
      <span title={goldEstimated ? '按本团击杀、助攻和终结赏金估算的净差' : '团战前后队伍总经济差的变化'}>
        {goldSwing === 0 ? '经济持平' : (goldSwing > 0 ? '蓝方' : '红方') + (goldEstimated ? ' 约 +' : ' +') + Math.abs(goldSwing).toLocaleString('en-US') + ' G'}
      </span>
    </div>
    <div className="fight-carry"><Portrait family={family} expression="smug"/>
      <span><small>{carry.damage ? '最高爆发' : '参团核心'}</small> <b>{familyName(family)}</b></span>
      <span className="fight-contribution">{carry.damage > 0 && <small>约 {carry.damage.toLocaleString('en-US')} 伤害</small>}
        <b title="本次团战 K/D/A">{carry.kills}/{carry.deaths}/{carry.assists}</b>
      </span>
    </div>
  </aside>;
}
