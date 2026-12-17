import { roleOf, seatsForSide } from '@arena/protocol';
import type { DraftState, DraftStep, LaneRole, LolChampionSpec, SeatId, Side } from '@arena/protocol';
import { bestPlacement, roleAffinity } from './lineup.js';
import { getChampionRoleTier, getJungleStyle } from './lol/index.js';
import type { JungleStyle, RoleFitTier } from './lol/role-pool.js';
import { combatProfile, compositionGain, matchupEdge, oppositeSeat, otherSide, threat } from './tactics.js';
export { recommendJunglePet, recommendKeystone, recommendRunePage } from './lineup.js';

export interface LocalDraftContext {
  readonly side: Side;
  readonly step: DraftStep;
  readonly state: DraftState;
  readonly seed: number;
  readonly available: readonly LolChampionSpec[];
  readonly catalogBySlug: ReadonlyMap<string, LolChampionSpec>;
  /** Extra champion-level priority (e.g. winrate, comfort, specialist match) added during pick/ban scoring. */
  readonly extraPickBonus?: (hero: LolChampionSpec, openRoles: readonly LaneRole[], assignedLane: LaneRole) => number;
  readonly extraBanBonus?: (hero: LolChampionSpec, enemyOpenRoles: readonly LaneRole[]) => number;
  /** Diversity penalty applied to picks (higher = fresher Fearless/campaign rotation). */
  readonly pickPenalty?: (hero: LolChampionSpec, assignedLane: LaneRole) => number;
  /** Deterministic jitter modulus (default 29) for variety across seeds while remaining 100% reproducible. */
  readonly jitterRange?: number;
  /** Pocket/surprise pick trigger probability in percent (default 14 -> ~14% of qualifying turns). */
  readonly pocketRatePct?: number;
}

function stableHash(seed: number, step: number, key: string): number {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(step + 1, 0x85ebca77)) >>> 0;
  for (let i = 0; i < key.length; i++) {
    h = Math.imul(h ^ key.charCodeAt(i), 0x27d4eb2d) >>> 0;
  }
  h ^= h >>> 15;
  return h >>> 0;
}

function sidePicks(
  state: DraftState,
  side: Side,
  catalogBySlug: ReadonlyMap<string, LolChampionSpec>,
): LolChampionSpec[] {
  const out: LolChampionSpec[] = [];
  for (const s of state.selections) {
    if (s.side !== side || s.action !== 'pick') continue;
    const h = catalogBySlug.get(s.championId);
    if (h) out.push(h);
  }
  return out;
}

function fitTierFor(hero: LolChampionSpec, lane: LaneRole): RoleFitTier {
  if (hero.lolPatch) {
    const tier = getChampionRoleTier(hero.slug, lane);
    if (tier) return tier;
  }
  const seat = (`B${(['top', 'jungle', 'mid', 'bot', 'support'] as const).indexOf(lane) + 1}`) as SeatId;
  const aff = roleAffinity(seat, hero);
  return aff >= 98 ? 'primary' : aff >= 82 ? 'flex' : aff >= 65 ? 'pocket' : 'off_role';
}

function jungleCompositionBonus(hero: LolChampionSpec, allies: readonly LolChampionSpec[]): number {
  const style: JungleStyle | undefined = getJungleStyle(hero.slug);
  if (!style) return 0;
  const profiles = allies.map(combatProfile);
  const frontliners = profiles.filter((p) => p.frontline).length;
  const magicCount = profiles.filter((p) => p.magic).length;
  const physicalCount = profiles.length - magicCount;
  const hasEngage = profiles.some((p) => p.engage);
  let bonus = 0;
  // Team lacks frontline or hard engage -> strongly favor tank/control or bruiser-engage junglers.
  if (frontliners === 0 && allies.length >= 1) {
    if (style === 'tank_control') bonus += 24;
    else if (style === 'bruiser_engage') bonus += 14;
  }
  if (!hasEngage && allies.length >= 2 && (style === 'tank_control' || style === 'bruiser_engage')) {
    bonus += 10;
  }
  // AD-heavy draft -> favor AP carry or magic-leaning tank/control junglers.
  if (physicalCount >= 2 && magicCount === 0) {
    if (style === 'ap_carry') bonus += 24;
    else if (style === 'tank_control') bonus += 16;
  }
  // Tanky/utility draft -> reward carry junglers (marksman/AP/assassin).
  if (frontliners >= 2 && (style === 'marksman_carry' || style === 'ap_carry' || style === 'assassin_skirmish')) {
    bonus += 16;
  }
  return bonus;
}

function openRolesOf(side: Side, placement: ReturnType<typeof bestPlacement>): LaneRole[] {
  return seatsForSide(side)
    .filter((seat) => !placement.seats[seat])
    .map((seat) => roleOf(seat));
}

/**
 * Wiki-grounded local rule coach selection for both Ban and Pick turns.
 * Guarantees legal 5-role drafts (zero Akali/Fizz/LeBlanc/Katarina Smite jungle or Graves/Kindred bot),
 * balances AD/AP/frontline/engage & jungle archetypes, targets open enemy roles on Round 2 bans,
 * and allows controlled, authentic pro "奇招" pocket picks on counterpick / late-Fearless windows.
 */
export function selectLocalRuleChampion(ctx: LocalDraftContext): string {
  const { side, step, state, seed, available, catalogBySlug } = ctx;
  const jitterMod = ctx.jitterRange ?? 29;
  const pocketPct = ctx.pocketRatePct ?? 14;

  const myPicks = sidePicks(state, side, catalogBySlug);
  const foeSide = otherSide(side);
  const foePicks = sidePicks(state, foeSide, catalogBySlug);
  const myPlacement = bestPlacement(side, myPicks);
  const foePlacement = bestPlacement(foeSide, foePicks);
  const myOpenRoles = openRolesOf(side, myPlacement);
  const foeOpenRoles = openRolesOf(foeSide, foePlacement);

  if (step.action === 'ban') {
    // Protect scarce pools in late Fearless games so we don't starve an unfilled role.
    const scarceRoles = (['top', 'jungle', 'mid', 'bot', 'support'] as const).filter((lane) => {
      const need = Number(myOpenRoles.includes(lane)) + Number(foeOpenRoles.includes(lane));
      if (need <= 0) return false;
      const viable = available.filter((h) => {
        const tier = fitTierFor(h, lane);
        return tier === 'primary' || tier === 'flex';
      }).length;
      return viable <= need + 1;
    });

    let bestHero = available[0]!;
    let bestScore = -Infinity;
    for (const cand of available) {
      let score = threat(cand) * 0.6;
      // Round 2 pinch-banning: prioritize strong champions for roles the enemy has NOT picked yet.
      if (step.round === 2 && foeOpenRoles.length > 0) {
        const fillsEnemyOpen = foeOpenRoles.some((lane) => {
          const t = fitTierFor(cand, lane);
          return t === 'primary' || t === 'flex';
        });
        if (fillsEnemyOpen) score += 28;
      }
      if (scarceRoles.some((lane) => fitTierFor(cand, lane) === 'primary')) {
        score -= 140;
      }
      score += ctx.extraBanBonus?.(cand, foeOpenRoles) ?? 0;
      score += stableHash(seed, step.step, cand.slug) % jitterMod;
      if (score > bestScore) {
        bestScore = score;
        bestHero = cand;
      }
    }
    return bestHero.slug;
  }

  // Pick turn: evaluate exact marginal placement gain, role fit tier, comp synergy, matchup edge & pocket spice.
  const hasAuthenticCandidate = available.some((cand) =>
    myOpenRoles.some((lane) => fitTierFor(cand, lane) !== 'off_role'),
  );
  // Deterministic pocket-pick ("奇招") window: active on ~14% of Round 2 / late Fearless turns,
  // or when a pocket champion brings a strong counterpick matchupEdge.
  const spiceTurn =
    (step.round === 2 || state.gameNumber >= 3) &&
    stableHash(seed ^ 0x51a7, step.step, `${side}-pocket`) % 100 < pocketPct;

  let bestHero = available[0]!;
  let bestScore = -Infinity;
  for (const cand of available) {
    const nextPlacement = bestPlacement(side, [...myPicks, cand]);
    const placementGain = nextPlacement.score - myPlacement.score;

    // Identify which role this candidate actually lands in under optimal 5-role assignment.
    const assignedSeat = (Object.entries(nextPlacement.seats) as [SeatId, LolChampionSpec][]).find(
      ([, h]) => h.slug === cand.slug,
    )?.[0];
    const assignedLane = assignedSeat ? roleOf(assignedSeat) : myOpenRoles[0] ?? 'mid';
    const tier = fitTierFor(cand, assignedLane);

    // Matchup counter score against opposite enemy pick if already revealed.
    const oppositeEnemy = assignedSeat ? foePlacement.seats[oppositeSeat(assignedSeat)] : undefined;
    const counterScore = oppositeEnemy ? matchupEdge(cand, oppositeEnemy) * (step.step >= 17 ? 1.8 : 1.0) : 0;

    // Comp synergy (AD/AP mix, frontline, engage+AoE, carry) + jungle archetype balance.
    const compScore =
      compositionGain(cand, myPicks) * 1.15 +
      (assignedLane === 'jungle' ? jungleCompositionBonus(cand, myPicks) : 0);

    // Flex-value bonus on Round 1 (hides lane intent in BP, like real pro drafts).
    const flexCount = (['top', 'jungle', 'mid', 'bot', 'support'] as const).filter((lane) => {
      const t = fitTierFor(cand, lane);
      return t === 'primary' || t === 'flex';
    }).length;
    const round1Flex = step.round === 1 && flexCount >= 2 ? 8 : 0;

    // Tier shaping: strongly prefer primary/flex; unlock pocket ("奇招") on spice turns or sharp counterpicks;
    // hard-ban off_role whenever any authentic candidate exists in the legal pool.
    let tierAdjust: number;
    if (tier === 'primary') {
      tierAdjust = 22;
    } else if (tier === 'flex') {
      tierAdjust = 14;
    } else if (tier === 'pocket') {
      const sharpCounter = counterScore >= 10 || compScore >= 18;
      tierAdjust = spiceTurn ? 32 : sharpCounter ? 18 : -8;
    } else {
      tierAdjust = hasAuthenticCandidate ? -260 : -40;
    }

    const extra = ctx.extraPickBonus?.(cand, myOpenRoles, assignedLane) ?? 0;
    const penalty = ctx.pickPenalty?.(cand, assignedLane) ?? 0;
    const jitter = stableHash(seed, step.step, cand.slug) % jitterMod;
    const score = placementGain + tierAdjust + compScore + counterScore + round1Flex + extra - penalty + jitter;
    if (score > bestScore) {
      bestScore = score;
      bestHero = cand;
    }
  }
  return bestHero.slug;
}
