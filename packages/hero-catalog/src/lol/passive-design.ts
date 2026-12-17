import { geometry, noDamage } from './snapshot-builder.js';
import type { ChampionDesign, Damage, Primitive, SnapshotRow } from './snapshot-builder.js';

type Passive = ChampionDesign['passive'];
type Mark = Extract<Primitive, { id: 'P22' }>;

export function innateValue(row: SnapshotRow, key: string) {
  const value = row.passive.communityDragon?.dataValues[key]?.[0];
  if (value === undefined) throw new Error(row.slug + ' has no frozen passive value for ' + key);
  return value;
}

export function on(trigger: Passive['trigger'], effect: Passive['effect'], cooldownTicks = 0): Passive {
  return { trigger, effect, cooldownTicks };
}
export function innateDamage(type: Damage['type'], base: number, ratios: Partial<Damage> = {}): Damage {
  return { ...noDamage, type, base, ...ratios };
}
export function stackingHit(
  trigger: Passive['trigger'],
  markId: string,
  maxStacks: number,
  durationTicks: number,
  effect: Mark['effect']
): Passive {
  return on(trigger, {
    kind: 'primitive',
    primitive: { ...geometry, id: 'P22', kind: 'STACK_MARK_PROC', markId, maxStacks, durationTicks, trigger: 'max_stacks', effect },
  });
}
