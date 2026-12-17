/** Unsigned upper half of a 32-by-32-bit product, including the middle-word carry. */
function highProduct(a: number, b: number): number {
  const al = a & 65535, bl = b & 65535, ah = a >>> 16, bh = b >>> 16;
  const middle = ah * bl + ((al * bl) >>> 16);
  return (ah * bh + Math.floor(middle / 65536) + Math.floor((al * bh + (middle & 65535)) / 65536)) >>> 0;
}
export type RandomChannel = 'dragon' | 'crit' | 'minion' | 'monster' | 'tiebreak' | 'mist';
const channels: readonly RandomChannel[] = ['dragon', 'crit', 'minion', 'monster', 'tiebreak', 'mist'];
class Stream {
  constructor(public lo: number, public hi: number) {}
  next(): number {
    const lo = this.lo, x = this.lo = (lo + 0x7f4a7c15) >>> 0;
    this.hi = (this.hi + 0x9e3779b9 + Number(x < lo)) >>> 0;
    let a = (x ^ (x >>> 30) ^ (this.hi << 2)) >>> 0, b = (this.hi ^ (this.hi >>> 30)) >>> 0;
    b = (highProduct(a, 0x1ce4e5b9) + Math.imul(b, 0x1ce4e5b9) + Math.imul(a, 0xbf58476d)) >>> 0;
    a = Math.imul(a, 0x1ce4e5b9) >>> 0;
    a = (a ^ (a >>> 27) ^ (b << 5)) >>> 0; b = (b ^ (b >>> 27)) >>> 0;
    b = (highProduct(a, 0x133111eb) + Math.imul(b, 0x133111eb) + Math.imul(a, 0x94d049bb)) >>> 0;
    a = Math.imul(a, 0x133111eb) >>> 0;
    return (a ^ (a >>> 31) ^ (b << 1)) >>> 0;
  }
}
export class SplitMix64 {
  readonly seed: bigint;
  private readonly streams: Record<RandomChannel, Stream>;
  constructor(seed: number | bigint) {
    this.seed = BigInt.asUintN(64, BigInt(seed));
    this.streams = Object.fromEntries(channels.map((k, i) => {
      const s = BigInt.asUintN(64, this.seed + BigInt(i) * 0xd1b54a32d192ed03n);
      return [k, new Stream(Number(s & 0xffffffffn), Number(s >> 32n))];
    })) as Record<RandomChannel, Stream>;
  }
  nextUint32(channel: RandomChannel): number { return this.streams[channel].next(); }
  int(channel: RandomChannel, limit: number): number { return Math.floor(this.nextUint32(channel) / 4294967296 * limit); }
}
