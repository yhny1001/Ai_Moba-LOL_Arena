import type { Side, Vec2 } from '@arena/protocol';
import type { Hero, Minion, Structure, Unit } from './entities.js';
import { distance2 } from './navigation.js';
const axis = (v: number) => v <= 0 ? 0 : v >= 16000 ? 15 : (v / 1000) | 0;
// Integer contact normals and rounded corrections depend only on the two centers' separation.
function contactTable(spacing: number) {
  const stride = spacing * 2 + 1, corrections = new Int16Array(stride * stride);
  for (let y = -spacing; y <= spacing; y++) for (let x = -spacing; x <= spacing; x++) {
    const distance = Math.sqrt(x*x + y*y);
    if (!distance || distance > spacing-1) continue;
    const scale = (spacing-distance) / (2*distance);
    const dx = Math.sign(x)*Math.round(Math.abs(x)*scale), dy = Math.sign(y)*Math.round(Math.abs(y)*scale);
    corrections[(y+spacing)*stride+x+spacing] = (dx << 8) | (dy & 255);
  }
  return corrections;
}
const heroContact = contactTable(60), minionContact = contactTable(52);
export class UnitIndex {
  readonly buckets = Array.from({ length: 256 }, (): Unit[] => []);
  readonly sources = { blue: Array.from({ length: 256 }, (): Unit[] => []), red: Array.from({ length: 256 }, (): Unit[] => []) };
  private readonly teams = { blue: Array.from({ length: 256 }, (): Unit[] => []), red: Array.from({ length: 256 }, (): Unit[] => []) };
  private readonly turretWatch = {
    blue: Array.from({ length: 256 }, (): Structure[] => []),
    red: Array.from({ length: 256 }, (): Structure[] => []),
  };
  watchTurret(turret: Structure, range: number) {
    const bins = this.turretWatch[turret.side === 'blue' ? 'red' : 'blue'], { x, y } = turret.position;
    for (let j = axis(y - range); j <= axis(y + range); j++) for (let i = axis(x - range); i <= axis(x + range); i++) {
      const dx = Math.max(0, i * 1000 - x, x - (i + 1) * 1000), dy = Math.max(0, j * 1000 - y, y - (j + 1) * 1000);
      if (dx * dx + dy * dy <= range * range) bins[j * 16 + i]!.push(turret);
    }
  }
  enemyTurretsInCell(side: Side, cell: number): readonly Structure[] {
    return this.turretWatch[side][cell]!;
  }
  private sourceBins(u: Unit, b: number, add: boolean, sharedWith = -1) {
    if (!u.side || b < 0) return;
    const bins = this.sources[u.side], x = b % 16, y = b >> 4, span = Math.ceil(u.sightRange / 1000);
    const minX = Math.max(0, x - span), maxX = Math.min(15, x + span), maxY = Math.min(15, y + span);
    const sharedX = sharedWith % 16, sharedY = sharedWith >> 4;
    for (let j = Math.max(0, y - span); j <= maxY; j++) {
      let first = minX, last = maxX;
      // On shared rows only the strip entering or leaving the sight footprint changes.
      if (sharedWith >= 0 && Math.abs(j - sharedY) <= span) {
        if (x <= sharedX) last = Math.min(last, sharedX - span - 1);
        else first = Math.max(first, sharedX + span + 1);
      }
      for (let i = j * 16 + first, end = j * 16 + last; i <= end; i++) {
        const list = bins[i]!;
        if (add) list.push(u);
        else { const k = list.indexOf(u); if (k >= 0) { list[k] = list[list.length - 1]!; list.pop(); } }
      }
    }
  }
  update(u: Unit) {
    const b = axis(u.position.x) + 16 * axis(u.position.y);
    if (u.type === 'summon' && u.companionKind && u.kind !== 'pet' && u.kind !== 'turret') {
      if (u.owner.lolRules && u.kind !== 'pillar' && b !== u.sightBin) {
        const old = u.sightBin;
        this.sourceBins(u, old, false, b);
        u.sightRange = u.visionRadius;
        this.sourceBins(u, b, true, old); u.sightBin = b;
      }
      return;
    }
    if (b === u.bucket) return;
    const old = u.bucket;
    this.remove(u, b); this.buckets[b]!.push(u); u.bucket = b;
    if (u.side) {
      this.teams[u.side][b]!.push(u);
      if (u.type !== 'structure' && u.type !== 'ward') for (const s of this.turretWatch[u.side][b]!) s.nearbyAttackers++;
      u.sightRange = u.type === 'hero' ? 1250 : u.type === 'structure' ? 1050 : u.type === 'ward' || u.type === 'summon' ? u.visionRadius : 750;
      u.detects = (u.type === 'structure' && u.kind === 'turret') || (u.type === 'ward' && u.revealsStealth);
      this.sourceBins(u, b, true, old); u.sightBin = b;
    }
  }
  remove(u: Unit, movingTo = -1) {
    if (u.sightBin >= 0) { this.sourceBins(u, u.sightBin, false, movingTo); u.sightBin = -1; }
    if (u.bucket < 0) return;
    if (u.side) {
      if (u.type !== 'structure' && u.type !== 'ward') for (const s of this.turretWatch[u.side][u.bucket]!) s.nearbyAttackers--;
      const team = this.teams[u.side][u.bucket]!, index = team.indexOf(u);
      team[index] = team[team.length - 1]!; team.pop();
    }
    const bin = this.buckets[u.bucket]!, i = bin.indexOf(u);
    bin[i] = bin[bin.length - 1]!; bin.pop(); u.bucket = -1;
  }
  visit(p: Vec2, range: number, fn: (unit: Unit, distance: number) => void, side?: Side) {
    const bins = side ? this.teams[side] : this.buckets;
    const x0 = axis(p.x - range), x1 = axis(p.x + range), y0 = axis(p.y - range), y1 = axis(p.y + range), r2 = range * range;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const bucket = bins[y * 16 + x]!;
      for (let i = 0; i < bucket.length; i++) {
        const u = bucket[i]!, d = distance2(p, u.position);
        if (u.hp > 0 && d <= r2) fn(u, d);
      }
    }
  }
  // Short-range collisions use 256-unit cells with one padding cell around the map.
  // A cell head above the current base belongs to this roster pass. Each pair is visited once.
  private readonly heads = new Int32Array(2 * 64 * 64);
  private next = new Int32Array(128);
  private centersX = new Int16Array(128);
  private centersY = new Int16Array(128);
  private base = 0;
  private readonly displaced: (Hero | Minion)[] = [];
  separate(units: (Hero | Minion)[], spacing: 52 | 60, reverse: boolean, mobile: (h: Hero) => boolean) {
    // Each unit takes half the correction, rounded to the nearest integer. An
    // overlap below one unit cannot displace either coordinate of either unit.
    const contacts = spacing === 60 ? heroContact : minionContact, stride = spacing*2+1, heads = this.heads;
    const len = units.length, checkHero = spacing === 60;
    if (this.next.length < len) {
      const size = len * 2;
      this.next = new Int32Array(size); this.centersX = new Int16Array(size); this.centersY = new Int16Array(size);
    }
    if (this.base + len > 0x3fffffff) { heads.fill(0); this.base = 0; }
    const start = this.base, next = this.next, centerX = this.centersX, centerY = this.centersY;
    this.base = start + len; this.displaced.length = 0;
    for (let n = 0; n < len; n++) {
      const i = reverse ? len - 1 - n : n, u = units[i]!;
      if (!u.hp || (checkHero && u.type === 'hero' && !mobile(u))) continue;
      const px = u.position.x, py = u.position.y, base = (u.side === 'blue' ? 0 : 64 * 64) + 65;
      centerX[i] = px; centerY[i] = py;
      const bucket = base + ((py >> 8) << 6) + (px >> 8);
      const left = (px - spacing) >> 8, right = (px + spacing) >> 8;
      const bottom = (py - spacing) >> 8, top = (py + spacing) >> 8;
      if (left === right && bottom === top && heads[bucket]! <= start) {
        next[i] = heads[bucket]!; heads[bucket] = start + i + 1; continue;
      }
      for (let row = bottom; row <= top; row++) {
        const rowBase = base + (row << 6);
        for (let x = left; x <= right; x++) {
          let head = heads[rowBase + x]!;
          while (head > start) {
            const j = head - start - 1; head = next[j]!;
            const dx = px - centerX[j]!;
            if (dx <= -spacing || dx >= spacing) continue;
            const dy = py - centerY[j]!;
            if (dy <= -spacing || dy >= spacing) continue;
            const packed = contacts[(dy+spacing)*stride + dx+spacing]!;
            let sx = packed >> 8;
            const sy = (packed << 24) >> 24;
            if (!packed && (dx || dy)) continue;
            const other = units[j]!;
            if (!packed) {
              sx = ((u.side === 'blue') === (u.index > other.index) ? 1 : -1) * ((spacing + 1) >> 1);
            }
            if (!u.pushX && !u.pushY) this.displaced.push(u);
            if (!other.pushX && !other.pushY) this.displaced.push(other);
            u.pushX += sx; u.pushY += sy; other.pushX -= sx; other.pushY -= sy;
          }
        }
      }
      next[i] = heads[bucket]!; heads[bucket] = start + i + 1;
    }
    return this.displaced;
  }
  nearest(p: Vec2, range: number, accept: (u: Unit) => boolean, side?: Side, preferHigherIndex = false): Unit | null {
    const bins = side ? this.teams[side] : this.buckets;
    let best: Unit | null = null, closest = range * range;
    const x0 = axis(p.x-range), x1 = axis(p.x+range), y0 = axis(p.y-range), y1 = axis(p.y+range);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const bin = bins[y * 16 + x]!;
      for (let i = 0, len = bin.length; i < len; i++) {
        const u = bin[i]!;
        if (!u.hp) continue;
        const d = distance2(p, u.position);
        if ((d < closest || (d === closest && (!best || (preferHigherIndex ? u.index > best.index : u.index < best.index)))) && accept(u)) {
          best = u; closest = d;
        }
      }
    }
    return best;
  }
}

