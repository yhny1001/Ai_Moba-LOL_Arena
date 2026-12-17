import { z } from 'zod';
import { IdSchema } from './ids.js';

const targetHealth = z.enum(['targetMaxHealth', 'targetBonusHealth', 'targetMissingHealth', 'targetCurrentHealth']);
export const productBase = z.enum([...targetHealth.options, 'expendedGrit']);
export const coefficient = z.enum([
  'abilityPower', 'attackDamage', 'bonusAttackDamage', 'armor', 'bonusArmor', 'magicResist', 'bonusMagicResist',
  'maxHealth', 'bonusHealth', 'maxMana', 'bonusMana', 'moveSpeed', 'bonusMoveSpeed', 'bonusAbilityPower',
  'lethality', 'basicAttackDamage', 'recordedDamage', ...productBase.options,
]);

export const statProduct = z.strictObject({
  quantity: productBase, per: z.union([coefficient, z.strictObject({ buff: IdSchema })]),
  coefficientPpmByRank: z.array(z.int()).min(1),
});
