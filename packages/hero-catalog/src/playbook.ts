import { CoachPlaybookSchema, LANES, freezeData, roleOf, seatsForSide } from '@arena/protocol';
import type { LolChampionSpec, CoachPlaybook, Lane, LockedDraft, SeatId, Side } from '@arena/protocol';
import { CHAMPION_CATALOG, requireChampionBySlug } from './catalog.js';
import { combatProfile, matchupEdge, openingTempo, oppositeSeat, otherSide, threat } from './tactics.js';

type Directive = NonNullable<CoachPlaybook['seatDirectives'][SeatId]>;
type CounterStat = NonNullable<Directive['recommendedCounterStat']>;
function counterStat(hero: LolChampionSpec, opponents: readonly LolChampionSpec[], enemies: readonly LolChampionSpec[]): CounterStat {
  const own = combatProfile(hero);
  if (opponents.some(e => combatProfile(e).sustain)) return 'anti_heal';
  if (own.magic && !own.frontline && enemies.some(e => e.class === 'Assassin' && combatProfile(e).dive)) return 'zhonya_rush';
  if (opponents.some(e => e.class === 'Tank')) return own.magic ? 'magic_pen' : 'armor_pen';
  if (hero.class === 'Support' && enemies.filter(e => combatProfile(e).sustain).length >= 2) return 'anti_heal';
  if (opponents.some(e => combatProfile(e).control >= 2) ||
      (!own.magic && enemies.filter(e => combatProfile(e).control >= 2).length >= 3)) return 'qss_tenacity';
  return own.magic ? 'magic_pen' : 'armor_pen';
}

export function generateHeuristicPlaybook(side: Side, draft: LockedDraft, catalog: readonly LolChampionSpec[] = CHAMPION_CATALOG): CoachPlaybook {
  const seats = seatsForSide(side), opposition = seatsForSide(otherSide(side));
  const heroAt = (id: SeatId) => requireChampionBySlug(draft.assignments[id].championId, catalog);
  const allies = seats.map(heroAt), enemies = opposition.map(heroAt);
  const laneSeats: Record<Lane, readonly SeatId[]> = { top: [seats[0]], mid: [seats[2]], bot: [seats[3], seats[4]] };
  const lanes = LANES.map(lane => {
    const members = laneSeats[lane];
    const total = members.reduce((sum, seat) => {
      const hero = heroAt(seat), enemy = heroAt(oppositeSeat(seat));
      return sum + 2 * (openingTempo[hero.powerSpike] - openingTempo[enemy.powerSpike])
        + matchupEdge(hero, enemy) - matchupEdge(enemy, hero);
    }, 0);
    return { lane, edge: total / members.length };
  }).sort((a, b) => b.edge - a.edge);
  const strongSide = lanes[0]!.lane, weakSide = lanes[2]!.lane;
  const early = allies.filter(h => h.powerSpike === 'early').length, late = allies.filter(h => h.powerSpike === 'late').length;
  const tempo = (team: readonly LolChampionSpec[]) => team.reduce((n, h) => n + openingTempo[h.powerSpike], 0);
  const kits = allies.map(combatProfile);
  const invasionLane = lanes.find(l => l.lane !== 'mid')!.lane;
  let level1Plan: CoachPlaybook['level1Plan'] = 'standard_guard';
  if (tempo(allies) > tempo(enemies) && kits.filter(k => k.control > 0).length >= 2)
    level1Plan = invasionLane === 'top' ? 'invade_top_jungle' : 'invade_bot_jungle';
  else if (kits.some(k => k.vision) && openingTempo[allies[1]!.powerSpike] >= 2) level1Plan = 'late_ward_river';
  const objectiveFocus = late >= 3 && early <= 1 ? 'scale_for_late'
    : invasionLane === 'bot' ? 'dragon_soul_first' : 'herald_plates_first';
  let teamfightStyle: CoachPlaybook['teamfightStyle'] = 'front_to_back';
  if (kits.filter(k => k.dive).length >= 3 && enemies.some(h => !combatProfile(h).frontline && !combatProfile(h).peel))
    teamfightStyle = 'dive_backline';
  else if (kits.filter(k => k.snipe).length >= 2 && kits.some(k => k.peel || k.intercept))
    teamfightStyle = 'poke_and_disengage';
  else if (kits.some(k => k.arrival) && allies[0]!.class === 'Fighter' && (combatProfile(allies[2]!).dive || kits[0]!.steroid && kits[2]!.zoneControl))
    teamfightStyle = 'split_1_3_1';
  const priorityTargets = [...opposition].sort((a, b) => threat(heroAt(b)) - threat(heroAt(a)));
  const jgHero = allies[1]!;
  const jungleOpeningPlan: NonNullable<CoachPlaybook['jungleOpeningPlan']> =
    level1Plan === 'invade_top_jungle' || level1Plan === 'invade_bot_jungle'
      ? 'early_counter_jungle'
      : jgHero.powerSpike === 'late'
        ? 'rush_level6_power_spike'
        : jgHero.powerSpike === 'early' && kits[1]!.control > 0
          ? 'level3_gank_strong_side'
          : 'full_clear_to_strong_side';
  const earlyObjectiveTrade: NonNullable<CoachPlaybook['earlyObjectiveTrade']> =
    objectiveFocus === 'scale_for_late'
      ? 'concede_early_pits_for_plates'
      : tempo(allies) > tempo(enemies) + 1
        ? 'contest_both'
        : objectiveFocus === 'dragon_soul_first'
          ? 'trade_grubs_for_dragon'
          : 'steal_one_grub_and_disengage';
  const primaryEngageSeat =
    seats.find((s, idx) => kits[idx]!.dive && kits[idx]!.control > 0) ??
    seats.find((s, idx) => kits[idx]!.frontline) ??
    seats[1]!;
  const protectedCarrySeat =
    [...seats].sort((a, b) => threat(heroAt(b)) - threat(heroAt(a)))[0] ?? seats[3]!;
  const seatDirectives: Partial<Record<SeatId, Directive>> = {};
  for (const [idx, seat] of seats.entries()) {
    const hero = heroAt(seat), role = roleOf(seat), kp = kits[idx]!;
    const lane = role === 'jungle' ? strongSide : role === 'support' ? 'bot' : role;
    const laneEnemies = laneSeats[lane].map(id => heroAt(oppositeSeat(id)));
    if (role === 'jungle') laneEnemies.push(heroAt(oppositeSeat(seat)));
    let laningPosture: Directive['laningPosture'] = 'safe_farm';
    if (role === 'jungle' || (lane === strongSide && role === 'mid')) laningPosture = 'fast_push_roam';
    else if (lane === weakSide && role !== 'support') laningPosture = 'freeze_near_tower';
    else if (lane === strongSide || hero.powerSpike === 'early') laningPosture = 'aggressive_trade';
    const comboRole: NonNullable<Directive['comboRole']> =
      seat === primaryEngageSeat
        ? 'primary_engage'
        : seat === protectedCarrySeat
          ? 'cleanup_carry'
          : role === 'support' && kp.peel
            ? 'peel_warden'
            : teamfightStyle === 'split_1_3_1' && role === 'top'
              ? 'side_split_flank'
              : kp.arrival || hero.class === 'Support'
                ? 'payload_enabler'
                : 'secondary_followup';
    const ultDiscipline: NonNullable<Directive['ultDiscipline']> =
      kp.arrival || kp.snipe
        ? 'cross_map_snipe_or_save'
        : comboRole === 'peel_warden'
          ? 'counter_enemy_dive'
          : comboRole === 'primary_engage'
            ? 'on_cooldown_pick'
            : comboRole === 'cleanup_carry'
              ? 'execute_low_hp'
              : 'follow_ally_cc_or_engage';
    const { keystone, junglePet, runes } = draft.assignments[seat];
    seatDirectives[seat] = {
      laningPosture,
      recommendedCounterStat: counterStat(hero, laneEnemies, enemies),
      ...(hero.lolPatch && { comboRole, ultDiscipline }),
      ...(hero.lolPatch && keystone !== undefined && { keystone }),
      ...(hero.lolPatch && junglePet !== undefined && { junglePet }),
      ...(hero.lolPatch && runes !== undefined && { runes }),
    };
  }
  const isS16 = allies.some(h => Boolean(h.lolPatch));
  return freezeData(
    CoachPlaybookSchema.parse({
      level1Plan,
      ...(isS16 && {
        jungleOpeningPlan,
        earlyObjectiveTrade,
        primaryEngageSeat,
        protectedCarrySeat,
      }),
      strongSide,
      weakSide,
      objectiveFocus,
      teamfightStyle,
      priorityTargets,
      seatDirectives,
    }),
  );
}
