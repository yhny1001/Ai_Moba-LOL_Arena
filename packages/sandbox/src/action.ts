import { CastSlotSchema, InstantCastSchema, INVENTORY_SLOTS, ITEM_CATALOG, MAP_SIZE, PingKindSchema, ProposalIntentSchema, ProposalNeedTagSchema, ProposalTacticSchema, RejectReasonSchema, SEAT_IDS, SkillSlotSchema, SummonerSpellSchema, TickActionSchema, TrinketIdSchema } from '@arena/protocol';
import type { SeatId, TickAction } from '@arena/protocol';

type Fields = Record<string, unknown>;
function fields(raw: unknown, allowed: readonly string[]): raw is Fields {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const proto = Object.getPrototypeOf(raw);
  if (proto !== null && proto !== Object.prototype) return false;
  for (const key in raw) if (!Object.hasOwn(raw, key) || !allowed.includes(key)) return false;
  return true;
}
function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function point(raw: unknown, bounded: boolean) {
  return fields(raw, ['x','y']) && Number.isSafeInteger(raw.x) && Number.isSafeInteger(raw.y) &&
    (!bounded || (count(raw.x) && count(raw.y) && raw.x <= MAP_SIZE && raw.y <= MAP_SIZE));
}
function move(raw: unknown) {
  if (!fields(raw, ['mode','target','dir','kiteKeepDistance'])) return false;
  switch (raw.mode) {
    case 'stop': case 'recall': return fields(raw, ['mode']);
    case 'path_to': return !Object.hasOwn(raw,'dir') && point(raw.target,true) && (raw.kiteKeepDistance === undefined || count(raw.kiteKeepDistance));
    case 'step_dir': return fields(raw,['mode','dir']) && point(raw.dir,false);
    default: return false;
  }
}
const castSlots = new Set<string>(CastSlotSchema.options);
const instantSlots = new Set<string>(InstantCastSchema.shape.slot.options);
const skillSlots = new Set<string>(SkillSlotSchema.options);
const summonerSpells = new Set<string>(SummonerSpellSchema.options);
const trinkets = new Set<string>(TrinketIdSchema.options);
function validCast(raw: unknown, slots: Set<string>, validId: (id: unknown) => boolean) {
  return fields(raw, ['slot','targetUnitId','targetPos']) && typeof raw.slot === 'string' && slots.has(raw.slot) &&
    (raw.targetUnitId === undefined || validId(raw.targetUnitId)) && (raw.targetPos === undefined || point(raw.targetPos,true));
}
const intents = new Set<string>(ProposalIntentSchema.options);
const tactics = new Set<string>(ProposalTacticSchema.options);
const reasons = new Set<string>(RejectReasonSchema.options);
const seats = new Set<string>(SEAT_IDS);
const needs = new Set<string>(ProposalNeedTagSchema.options);
const pingKinds = new Set<string>(PingKindSchema.options);

function ping(raw: Fields, validId: (id: unknown) => boolean) {
  if (typeof raw.pingKind !== 'string' || !pingKinds.has(raw.pingKind)) return false;
  switch (raw.pingKind) {
    case 'ENEMY_MISSING':
      return fields(raw, ['kind', 'pingKind', 'seatId']) && typeof raw.seatId === 'string' && seats.has(raw.seatId);
    case 'SUMMONER_DOWN':
      return fields(raw, ['kind', 'pingKind', 'seatId', 'spell', 'estReadyTick']) &&
        typeof raw.seatId === 'string' && seats.has(raw.seatId) &&
        typeof raw.spell === 'string' && summonerSpells.has(raw.spell) && count(raw.estReadyTick);
    case 'DANGER':
    case 'VISION_HERE':
      return fields(raw, ['kind', 'pingKind', 'pos']) && point(raw.pos, true);
    case 'ON_MY_WAY':
      return fields(raw, ['kind', 'pingKind', 'pos', 'etaTicks']) && point(raw.pos, true) && count(raw.etaTicks);
    case 'RETREAT':
      return fields(raw, ['kind', 'pingKind', 'pos']) && (raw.pos === undefined || point(raw.pos, true));
    case 'PLAN':
      return fields(raw, ['kind', 'pingKind', 'intent', 'targetPos', 'targetId', 'etaTicks']) &&
        typeof raw.intent === 'string' && intents.has(raw.intent) &&
        (raw.targetPos === undefined || point(raw.targetPos, true)) &&
        (raw.targetId === undefined || validId(raw.targetId)) &&
        (raw.etaTicks === undefined || count(raw.etaTicks));
    case 'ASSIST_ME':
      return fields(raw, ['kind', 'pingKind', 'targetId']) && (raw.targetId === undefined || validId(raw.targetId));
    default:
      return false;
  }
}

function comms(raw: unknown, validId: (id: unknown) => boolean, sender: SeatId | undefined, onTacticShorthand: () => void) {
  if (!fields(raw, ['kind','intent','tactic','targetId','rallyPos','etaTicks','invitedSeats','anchorSeat','needTag','proposalId','readyInTicks','reason','threatId','pingKind','seatId','spell','estReadyTick','pos','targetPos'])) return false;
  switch (raw.kind) {
    case 'ACK': return fields(raw,['kind','proposalId','readyInTicks']) && validId(raw.proposalId) && count(raw.readyInTicks);
    case 'REJECT': return fields(raw,['kind','proposalId','reason']) && validId(raw.proposalId) && typeof raw.reason === 'string' && reasons.has(raw.reason);
    case 'SOS': return fields(raw,['kind','threatId']) && validId(raw.threatId);
    case 'COUNTER': return fields(raw,['kind','proposalId','intent','rallyPos','etaTicks','targetId']) &&
      validId(raw.proposalId) && typeof raw.intent === 'string' && intents.has(raw.intent) &&
      point(raw.rallyPos,true) && count(raw.etaTicks) && (raw.targetId === undefined || validId(raw.targetId));
    case 'PING': return ping(raw, validId);
    case 'PROPOSE': {
      const invited = raw.invitedSeats;
      const shorthandTactic = typeof raw.intent === 'string' && tactics.has(raw.intent) && raw.tactic === undefined;
      if (shorthandTactic) onTacticShorthand();
      return fields(raw,['kind','intent','tactic','targetId','rallyPos','etaTicks','invitedSeats','anchorSeat','needTag']) &&
        typeof raw.intent === 'string' && (intents.has(raw.intent) || shorthandTactic) &&
        (raw.tactic === undefined || typeof raw.tactic === 'string' && tactics.has(raw.tactic)) &&
        (raw.targetId === undefined || validId(raw.targetId)) &&
        (raw.anchorSeat === undefined || typeof raw.anchorSeat === 'string' && seats.has(raw.anchorSeat) && raw.anchorSeat[0] === sender?.[0]) &&
        point(raw.rallyPos,true) && count(raw.etaTicks) && (raw.needTag === undefined || typeof raw.needTag === 'string' && needs.has(raw.needTag)) &&
        Array.isArray(invited) && invited.length >= 1 && invited.length <= 4 && new Set(invited).size === invited.length &&
        sender !== undefined && Array.from(invited).every(s => typeof s === 'string' && seats.has(s) && s !== sender && s[0] === sender[0]);
    }
    default: return false;
  }
}

function tickAction(raw: unknown, sender: SeatId | undefined): TickAction | undefined {
  if (!fields(raw,['move','cast','instantCast','levelUpSkill','spellbookSwap','shopOp','commsOp','intentTag'])) return;
  let normalize = false;
  function validId(id: unknown) {
    if (typeof id !== 'string') return false;
    const trimmed = id.trim();
    if (trimmed !== id) normalize = true;
    return trimmed.length > 0;
  }
  const {cast, instantCast, levelUpSkill, spellbookSwap, shopOp, intentTag} = raw;
  if (raw.move !== undefined && !move(raw.move)) return;
  if (cast !== undefined && !validCast(cast, castSlots, validId)) return;
  if (instantCast !== undefined && !validCast(instantCast, instantSlots, validId)) return;
  if (levelUpSkill !== undefined && !(typeof levelUpSkill === 'string' && skillSlots.has(levelUpSkill))) return;
  if (spellbookSwap !== undefined && !(fields(spellbookSwap, ['slot','spell']) &&
    (spellbookSwap.slot === 'SUMMONER_1' || spellbookSwap.slot === 'SUMMONER_2') &&
    typeof spellbookSwap.spell === 'string' && summonerSpells.has(spellbookSwap.spell))) return;
  if (shopOp !== undefined && !(fields(shopOp,['op','itemId','slotIndex','trinket']) && (
    shopOp.op === 'buy' && !Object.hasOwn(shopOp,'slotIndex') && !Object.hasOwn(shopOp,'trinket') && typeof shopOp.itemId === 'string' && Object.hasOwn(ITEM_CATALOG,shopOp.itemId) ||
    shopOp.op === 'sell' && !Object.hasOwn(shopOp,'itemId') && !Object.hasOwn(shopOp,'trinket') && count(shopOp.slotIndex) && shopOp.slotIndex < INVENTORY_SLOTS ||
    shopOp.op === 'swap_trinket' && !Object.hasOwn(shopOp,'itemId') && !Object.hasOwn(shopOp,'slotIndex') && typeof shopOp.trinket === 'string' && trinkets.has(shopOp.trinket)))) return;
  let tacticShorthand = false;
  if (raw.commsOp !== undefined && !comms(raw.commsOp, validId, sender, () => { normalize = true; tacticShorthand = true; })) return;
  if (intentTag !== undefined && !(typeof intentTag === 'string' && !/[\r\n\u2028\u2029]/u.test(intentTag) && (intentTag.length <= 32 || [...intentTag].length <= 32))) return;
  if (!normalize) return raw as TickAction;
  const candidate = tacticShorthand && raw.commsOp && typeof raw.commsOp === 'object'
    ? { ...raw, commsOp: { ...(raw.commsOp as Fields), intent: 'GANK', tactic: (raw.commsOp as Fields).intent } }
    : raw;
  return TickActionSchema.safeParse(candidate).data;
}

/** The realm normally supplies bounded JSON. Reject inputs that throw during inspection as well. */
export function validateTickAction(raw: unknown, sender: SeatId | undefined): TickAction | undefined {
  try { return tickAction(raw, sender); }
  catch { return undefined; }
}
