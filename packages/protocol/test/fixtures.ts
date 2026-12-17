import type { z } from 'zod';
import {
  BLUE_SEATS, DRAFT_STEPS, FAMILY_IDS, RED_SEATS, SEAT_IDS, seatsForSide, sideOf,
} from '../src/index.js';
import type {
  BasicSkillSchema, ChampionSpecSchema, CoachPlaybookSchema, HeroKitMetadataSchema, LockedDraftSchema, PlayerObservationSchema,
  SeatId, SelfHeroStateSchema, Side, SkillPrimitiveSpecSchema,
} from '../src/index.js';

export function bySeat<T>(make: (seat: SeatId, index: number) => T): Record<SeatId, T> {
  return Object.fromEntries(SEAT_IDS.map((s, i) => [s, make(s, i)])) as Record<SeatId, T>;
}
export function playbook(side: Side): z.infer<typeof CoachPlaybookSchema> {
  return {
    level1Plan: 'standard_guard', strongSide: 'top', weakSide: 'bot', objectiveFocus: 'herald_plates_first',
    teamfightStyle: 'front_to_back', priorityTargets: side === 'blue' ? ['R4', 'R3'] : ['B4'],
    seatDirectives: Object.fromEntries(seatsForSide(side).map(id => [id, { laningPosture: 'safe_farm' }])),
  };
}
export function lockedDraft(): z.infer<typeof LockedDraftSchema> {
  const selections = DRAFT_STEPS.map(step => ({ ...step, championId: 'hero_' + step.step }));
  const picks = (side: Side) => selections.filter(s => s.side === side && s.action === 'pick');
  return { gameNumber: 1, fearlessDraft: true, history: [], selections,
    assignments: bySeat((seat, i) => ({ championId: picks(sideOf(seat))[i % 5]!.championId, summonerSpells: ['flash', 'smite'] })) };
}

const geometry = { range: 1000, radius: 150, width: 50, angleDeg: 60, projectileSpeed: 60, castDelayTicks: 1,
  blockedByMinions: false, canPierceTerrain: false } as const;
const damage = { type: 'physical' as const, base: 25, perRank: 10, attackDamageBps: 8000, abilityPowerBps: 0 };
export const primitives: z.infer<typeof SkillPrimitiveSpecSchema>[] = [
  { ...geometry, id: 'P01', kind: 'LINEAR_BLOCKABLE_SHOT', blockedByMinions: true, damage },
  { ...geometry, id: 'P02', kind: 'LINEAR_PIERCING_SHOT', damageFalloffBps: 1000, heroesOnly: false, damage },
  { ...geometry, id: 'P03', kind: 'HOOK_DISPLACE', blockedByMinions: true, pullDistance: 600, stunTicks: 10, damage },
  { ...geometry, id: 'P04', kind: 'DELAYED_CIRCLE_BLAST', detonationTicks: 15, knockupTicks: 5, damage },
  { ...geometry, id: 'P05', kind: 'RING_SWEETSPOT_SLASH', innerRadius: 80, innerDamageBps: 3000, healPerChampion: 20, damage },
  { ...geometry, id: 'P06', kind: 'CONE_SWEEP_CC', control: { kind: 'slow', durationTicks: 20, slowBps: 3000 }, damage },
  { ...geometry, id: 'P07', kind: 'DASH_STRIKE', dashDistance: 200, dashTicks: 4, hitMode: 'path', damage },
  { ...geometry, id: 'P08', kind: 'KITE_VAULT_BACK', vaultDistance: 250, vaultTicks: 5, damage },
  { ...geometry, id: 'P09', kind: 'PROJECTILE_SHIELD_WALL', durationTicks: 50 },
  { ...geometry, id: 'P10', kind: 'DEPLOY_TURRET_OR_WARD', deployable: { kind: 'turret', attackRange: 450, attackPeriodTicks: 12, damage },
    hitPoints: 200, durationTicks: 80 },
  { ...geometry, id: 'P11', kind: 'CHANNEL_SNIPE', minRange: 400, minChargeTicks: 10, maxChargeTicks: 30, selfSlowBps: 4000, damage },
  { ...geometry, id: 'P12', kind: 'TETHER_LOCK', breakRadius: 700, tetherTicks: 30, rootTicks: 15 },
  { ...geometry, id: 'P13', kind: 'TERRAIN_PILLAR_WALL', length: 350, durationTicks: 80 },
  { ...geometry, id: 'P14', kind: 'STEALTH_AMBUSH', durationTicks: 40, moveSpeedBonusBps: 2500, openingDamage: damage },
  { ...geometry, id: 'P15', kind: 'EXECUTE_RESET', healthThresholdBps: 2000, missingHealthDamageBps: 1000, assistWindowTicks: 40, resetSlot: 'E', damage },
  { ...geometry, id: 'P16', kind: 'GLOBAL_OR_SEMI_GLOBAL_ULT', effect: { kind: 'ally_arrival', shield: 100, knockupTicks: 8 } },
  { ...geometry, id: 'P17', kind: 'ALLY_HEAL_SHIELD', mode: 'shield', base: 40, perRank: 5, abilityPowerBps: 1000, durationTicks: 40 },
  { ...geometry, id: 'P18', kind: 'SELF_EMPOWER_STEROID', durationTicks: 60, attackSpeedBps: 4000, moveSpeedBps: 2000,
    lifestealBps: 2000, tenacityBps: 3000, onHitDamage: damage },
  { ...geometry, id: 'P19', kind: 'ZONE_CONTROL_FIELD', durationTicks: 60, pulseIntervalTicks: 10, slowBps: 3000, grounding: true, damage },
];
const basic = { name: 'Arc', description: 'Fire a shot', targeting: 'direction',
  primitives: [primitives[0]!], cooldownTicksByRank: [80, 75, 70, 65, 60], manaCostByRank: [10, 12, 14, 16, 18] } satisfies z.infer<typeof BasicSkillSchema>;
export const kit: z.infer<typeof HeroKitMetadataSchema> = {
  passive: { name: 'Edge', description: 'Extra on-hit damage', trigger: 'on_hit', cooldownTicks: 20, effect: { kind: 'damage', damage } },
  Q: basic, W: { ...basic, primitives: [primitives[2]!] }, E: { ...basic, primitives: [primitives[6]!] },
  R: { ...basic, primitives: [primitives[15]!], cooldownTicksByRank: [1200, 1000, 800], manaCostByRank: [100, 100, 100] },
};
export const stats = { health: 500, mana: 250, attackDamage: 50, abilityPower: 0, armor: 30,
  magicResist: 25, moveSpeed: 20, attackRange: 550, attacksPerThousandTicks: 35 };
export const champion: z.infer<typeof ChampionSpecSchema> = {
  slug: 'grok_hook', name: '格洛克', title: '磁暴抓钩手', class: 'Support', powerSpike: 'early', powerBudget: 1000, weaponId: 'hook',
  prototype: { modelId: 'x-ai/grok-4', displayName: 'Grok', contextLength: 16000,
    architecture: { inputModalities: ['text'], outputModalities: ['text'] }, traits: ['reasoning'] },
  baseStats: stats, growthPerLevel: { ...stats, health: 80, mana: 20 }, kit,
};
export function selfHero(seatId: SeatId): z.infer<typeof SelfHeroStateSchema> {
  const skill = { rank: 0, cooldownTicks: 0 };
  return { id: seatId, seatId, championId: 'grok_hook', position: { x: 1200, y: 1200 }, velocity: { x: 0, y: 0 },
    hp: 500, maxHp: 500, mana: 250, maxMana: 250, level: 1, stats, gold: 500, cs: 0, experience: 0, kills: 0, deaths: 0, assists: 0,
    shield: 0, skills: { Q: { ...skill, rank: 1 }, W: skill, E: skill, R: skill },
    summoners: [{ spell: 'flash', cooldownTicks: 0 }, { spell: 'smite', cooldownTicks: 0 }],
    inventory: [null, null, null, null, null, null], wardCharges: 1, wardCooldownTicks: 0,
    attackWindupTicks: 0, attackCooldownTicks: 0, recallTicksRemaining: 0, respawnTicksRemaining: 0 };
}
export function observation(): z.infer<typeof PlayerObservationSchema> {
  return { tick: 2, gameTimeSec: 0.1, self: selfHero('B1'), allies: BLUE_SEATS.slice(1).map(selfHero),
    myHeroSpec: kit, playbook: playbook('blue'), comms: { activeContract: null, activeContracts: [], nextInitiationTick: 0, inbox: [], board: [] },
    sense: { visibleEnemies: [], lastSeenEnemies: { R2: { position: { x: 1800, y: 3100 }, lastSeenTick: 1, elapsedTicks: 1 } },
      minions: [], structures: [], monsters: [], activeSkillshots: [], wards: [] } };
}
export const familyBySeat = bySeat((_, i) => FAMILY_IDS[i]!);
export const priorPicks = { gameNumber: 1, picks: {
  blue: BLUE_SEATS.map(s => 'previous_' + s.toLowerCase()), red: RED_SEATS.map(s => 'previous_' + s.toLowerCase()),
} };
