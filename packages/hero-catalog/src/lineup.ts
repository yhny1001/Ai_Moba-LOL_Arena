import { getJungleStyle, lolLaneAffinity } from './lol/index.js';
import { defaultRunePage, distinct, RANGED_ATTACK_MIN_RANGE, roleOf, seatsForSide } from '@arena/protocol';
import type {
  ChampionClass, DefaultRunePageHints, JunglePet, KeystoneId, LaneRole, LolChampionSpec, RunePage, SeatId, Side, SummonerSpell,
} from '@arena/protocol';
import { CHAMPION_CATALOG, requireChampionBySlug } from './catalog.js';
import { combatProfile } from './tactics.js';

const laneAffinity: Record<LaneRole, Record<ChampionClass, number>> = {
  top:     { Fighter: 100, Tank: 99, Assassin: 53, Mage: 57, Marksman: 38, Support: 32 },
  jungle:  { Fighter: 90, Tank: 88, Assassin: 100, Mage: 44, Marksman: 25, Support: 34 },
  mid:     { Fighter: 56, Tank: 40, Assassin: 91, Mage: 100, Marksman: 57, Support: 49 },
  bot:     { Fighter: 35, Tank: 24, Assassin: 36, Mage: 46, Marksman: 100, Support: 30 },
  support: { Fighter: 45, Tank: 82, Assassin: 29, Mage: 70, Marksman: 25, Support: 100 },
};

export function roleAffinity(seat: SeatId, hero: LolChampionSpec): number {
  const lane = roleOf(seat);
  if (hero.lolPatch) {
    const wikiScore = lolLaneAffinity(hero.slug, lane);
    if (wikiScore !== undefined) return wikiScore;
  }
  return laneAffinity[lane][hero.class];
}
export function compareSlug(a: LolChampionSpec, b: LolChampionSpec): number {
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}
export type SeatMap = Partial<Record<SeatId, string>>;
export type SeatScore = (seat: SeatId, hero: LolChampionSpec) => number;
export type Placement = { seats: Partial<Record<SeatId, LolChampionSpec>>; score: number };

/** Maximum-weight matching for up to five picks. An incomplete prefix can still flex between seats. */
export function bestPlacement(side: Side, picks: readonly LolChampionSpec[], pinned: SeatMap = {}, scoreSeat: SeatScore = roleAffinity): Placement {
  const seats = seatsForSide(side), heroes = [...picks].sort(compareSlug);
  const forced = new Map<string, string>();
  for (const [seat, slug] of Object.entries(pinned)) {
    if (slug === undefined) continue;
    if (!seats.some(id => id === seat) || !heroes.some(h => h.slug === slug) || forced.has(slug))
      throw new Error('Seat swap must assign distinct allied picks to allied seats: ' + seat);
    forced.set(slug, seat);
  }
  const choices = heroes.map(hero => seats.flatMap((seat, index) => {
    if ((forced.has(hero.slug) && forced.get(hero.slug) !== seat) || (pinned[seat] && pinned[seat] !== hero.slug)) return [];
    return [{ seat, bit: 1 << index, weight: scoreSeat(seat, hero) }];
  }));
  const current: SeatId[] = [];
  let bestScore = -Infinity, bestSeats: SeatId[] = [];
  function place(index: number, occupied: number, score: number) {
    if (index === heroes.length) {
      if (score > bestScore) { bestScore = score; bestSeats = [...current]; }
      return;
    }
    for (const choice of choices[index]!) {
      if (occupied & choice.bit) continue;
      current[index] = choice.seat;
      place(index + 1, occupied | choice.bit, score + choice.weight);
    }
  }
  place(0, 0, 0);
  return { score: bestScore, seats: Object.fromEntries(bestSeats.map((seat, i) => [seat, heroes[i]!])) };
}

const signatureKeystones = new Map<string, KeystoneId>([
  ['kindred', 'press_the_attack'], ['renekton', 'press_the_attack'], ['pantheon', 'press_the_attack'],
  ['ashe', 'lethal_tempo'], ['tryndamere', 'lethal_tempo'], ['yasuo', 'lethal_tempo'], ['yone', 'lethal_tempo'],
  ['caitlyn', 'fleet_footwork'], ['graves', 'fleet_footwork'], ['jhin', 'fleet_footwork'], ['senna', 'fleet_footwork'],
  ['smolder', 'fleet_footwork'], ['samira', 'conqueror'],
  ['annie', 'electrocute'], ['kha_zix', 'dark_harvest'], ['nidalee', 'dark_harvest'], ['miss_fortune', 'dark_harvest'],
  ['pyke', 'hail_of_blades'], ['kai_sa', 'hail_of_blades'],
  ['orianna', 'summon_aery'], ['cassiopeia', 'deathfire_touch'], ['ryze', 'stormraiders_surge'],
  ['gragas', 'stormraiders_surge'], ['hecarim', 'stormraiders_surge'],
  ['camille', 'grasp_of_the_undying'], ['nasus', 'grasp_of_the_undying'],
  ['braum', 'guardian'], ['thresh', 'guardian'], ['rakan', 'guardian'], ['renata_glasc', 'guardian'],
  ['blitzcrank', 'glacial_augment'], ['bard', 'glacial_augment'],
  ['ezreal', 'first_strike'], ['corki', 'first_strike'], ['rumble', 'first_strike'], ['jayce', 'first_strike'],
  ['twisted_fate', 'unsealed_spellbook'],
]);

export function recommendKeystone(role: LaneRole, hero: LolChampionSpec): KeystoneId {
  const signature = hero.lolPatch && signatureKeystones.get(hero.slug);
  if (signature) return signature;
  if (hero.archetype === 'enchanter') return 'summon_aery';
  if (role === 'support' && hero.archetype === 'hook_engage') return 'aftershock';
  switch (hero.class) {
    case 'Tank': return role === 'top' ? 'grasp_of_the_undying' : 'aftershock';
    case 'Fighter': return 'conqueror';
    case 'Assassin': return 'electrocute';
    case 'Mage': return hero.archetype === 'assassin_shadow' ? 'electrocute' : 'arcane_comet';
    case 'Marksman': return hero.archetype === 'hyper_adc' || (role === 'bot' && hero.powerSpike === 'late')
      ? 'lethal_tempo' : 'press_the_attack';
    case 'Support': return role === 'support' ? 'guardian' : 'summon_aery';
  }
}

/** Hints for the protocol default rune page: ranged by base attack range, magic damage from the kit damage profile. */
export function runePageHints(hero: LolChampionSpec): DefaultRunePageHints {
  return { ranged: hero.baseStats.attackRange >= RANGED_ATTACK_MIN_RANGE, magicDamage: combatProfile(hero).magic };
}

/** Deterministic full rune page (V26.24 secondary path + stat shards) for a hero in a lane role. */
export function recommendRunePage(role: LaneRole, hero: LolChampionSpec, keystone: KeystoneId = recommendKeystone(role, hero)): RunePage {
  return defaultRunePage(keystone, role, runePageHints(hero));
}

const mobileJunglers = new Set(['hecarim', 'lillia', 'kayn', 'nidalee', 'ekko']);
export function recommendJunglePet(hero: LolChampionSpec): JunglePet {
  if (hero.lolPatch) {
    if (mobileJunglers.has(hero.slug)) return 'gustwalker';
    switch (getJungleStyle(hero.slug)) {
      case 'tank_control': return 'mosstomper';
      case 'assassin_skirmish':
      case 'marksman_carry': return 'gustwalker';
      case 'bruiser_engage':
      case 'ap_carry': return 'scorchclaw';
    }
  }
  if (hero.class === 'Tank' || hero.archetype === 'hook_engage') return 'mosstomper';
  if (hero.class === 'Assassin' || hero.class === 'Marksman' || hero.archetype === 'assassin_shadow') return 'gustwalker';
  return 'scorchclaw';
}

const ghostChampions: Partial<Record<LaneRole, readonly string[]>> = {
  top: ['darius', 'tryndamere', 'nasus', 'garen', 'mordekaiser'],
  jungle: ['hecarim'], mid: ['cassiopeia', 'ryze'], bot: ['zeri', 'sivir', 'jinx'],
};
export function recommendSummonerSpells(role: LaneRole, hero: LolChampionSpec, heavyControl = false): readonly [SummonerSpell, SummonerSpell] {
  if (hero.lolPatch && ghostChampions[role]?.includes(hero.slug)) {
    if (role === 'jungle') return ['ghost', 'smite'];
    return ['flash', heavyControl && (role === 'bot' || role === 'mid') ? 'cleanse' : 'ghost'];
  }
  if (role === 'jungle') return ['flash', 'smite'];
  if (heavyControl && hero.powerSpike === 'late' && (role === 'bot' || role === 'mid') && combatProfile(hero).carry)
    return ['flash', 'cleanse'];
  if (role === 'bot') return ['flash', 'heal'];
  if (role === 'mid' && hero.class === 'Mage' && hero.powerSpike === 'late') return ['flash', 'barrier'];
  if (role === 'support') return ['flash', hero.powerSpike === 'early' ? 'ignite' : 'exhaust'];
  if (hero.powerSpike === 'early' || hero.class === 'Assassin') return ['flash', 'ignite'];
  return ['flash', 'teleport'];
}

type SideSeat<S extends Side> = Extract<SeatId, S extends 'blue' ? `B${number}` : `R${number}`>;
type LineupEntry = {
  championId: string; summonerSpells: [SummonerSpell, SummonerSpell]; keystone?: KeystoneId; junglePet?: JunglePet; runes?: RunePage;
};

export function assignTeamLineup<S extends Side>(side: S, pickedChampionIds: readonly string[],
  catalog: readonly LolChampionSpec[] = CHAMPION_CATALOG, seatSwaps: SeatMap = {}, opponentPicks: readonly string[] = []): Record<SideSeat<S>, LineupEntry> {
  if (pickedChampionIds.length !== 5 || !distinct(pickedChampionIds)) throw new Error('Lineup requires five distinct picks');
  const heroes = pickedChampionIds.map(id => requireChampionBySlug(id, catalog));
  const heavyControl = opponentPicks.filter(id => combatProfile(requireChampionBySlug(id, catalog)).control > 0).length >= 3;
  const placement = bestPlacement(side, heroes, seatSwaps);
  return Object.fromEntries(seatsForSide(side).map(seat => {
    const hero = placement.seats[seat]!, role = roleOf(seat);
    const entry: LineupEntry = { championId: hero.slug, summonerSpells: [...recommendSummonerSpells(role, hero, heavyControl)] };
    if (hero.lolPatch) {
      entry.keystone = recommendKeystone(role, hero);
      entry.runes = recommendRunePage(role, hero, entry.keystone);
      if (role === 'jungle') entry.junglePet = recommendJunglePet(hero);
    }
    return [seat, entry];
  })) as Record<SideSeat<S>, LineupEntry>;
}
