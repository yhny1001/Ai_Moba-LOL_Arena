import { randomInt } from 'node:crypto';
import { SEAT_IDS } from '@arena/protocol';
import type { SeatId, Side } from '@arena/protocol';

export function bySeat<T>(make: (seat: SeatId, index: number) => T): Record<SeatId, T> {
  return Object.fromEntries(SEAT_IDS.map((seat, i) => [seat, make(seat, i)])) as Record<SeatId, T>;
}
export const otherSide = (side: Side): Side => (side === 'blue' ? 'red' : 'blue');
export const opponent = (seat: SeatId): SeatId => SEAT_IDS[(SEAT_IDS.indexOf(seat) + 5) % 10]!;
export function checkedId(id: string) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(id)) throw new RangeError('Invalid resource identifier');
  return id;
}
export function integer(value: number, name: string, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new RangeError('Invalid ' + name);
  return value;
}

export function newMatchSeed() { return randomInt(0x100000000000); }

/** A permutation of 32-bit match indices, keyed by both halves of the parent seed. */
export function gameSeedFor(seed: number, index: number, mixed: boolean) {
  if (!mixed) return seed + index;
  let n = (seed + Math.imul(index + 1, 0x9e3779b1)) ^ Math.floor(seed / 0x100000000);
  n = Math.imul(n ^ n >>> 16, 0x85ebca6b);
  n = Math.imul(n ^ n >>> 13, 0xc2b2ae35);
  return (n ^ n >>> 16) >>> 0;
}
