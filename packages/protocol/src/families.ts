import { z } from 'zod';
import { freezeData, SeatIdSchema } from './ids.js';
import type { DeepReadonly } from './ids.js';

export const FAMILY_IDS = ['gemini', 'grok', 'claude', 'gpt', 'muse', 'glm', 'qwen', 'dpsk', 'kimi', 'seed'] as const;
export const EXPRESSIONS = ['normal', 'think', 'smug', 'shock', 'angry', 'cry'] as const;
export const FamilyIdSchema = z.enum(FAMILY_IDS);
export const ExpressionSchema = z.enum(EXPRESSIONS);
export type FamilyId = z.infer<typeof FamilyIdSchema>;
export type Expression = z.infer<typeof ExpressionSchema>;

const color = z.string().regex(/^#[0-9A-F]{6}$/i);
export const FamilySpecSchema = z.strictObject({
  displayName: z.string().min(1), defaultSeat: SeatIdSchema,
  palette: z.strictObject({ primary: color, accent: color, shadow: color }),
});
export type FamilySpec = DeepReadonly<z.infer<typeof FamilySpecSchema>>;
export const FAMILIES = freezeData({
  gemini: { displayName: 'Gemini', defaultSeat: 'B1', palette: { primary: '#8889ED', accent: '#F0ACD4', shadow: '#444B91' } },
  grok:   { displayName: 'Grok', defaultSeat: 'B2', palette: { primary: '#403C43', accent: '#D8AF55', shadow: '#28242C' } },
  claude: { displayName: 'Claude', defaultSeat: 'B3', palette: { primary: '#EDAD78', accent: '#FAE3BA', shadow: '#AB5A40' } },
  gpt:    { displayName: 'GPT', defaultSeat: 'B4', palette: { primary: '#AADBCD', accent: '#EFFAF6', shadow: '#397767' } },
  muse:   { displayName: 'Muse', defaultSeat: 'B5', palette: { primary: '#F5E9CC', accent: '#FCFAF1', shadow: '#A88F75' } },
  glm:    { displayName: 'GLM', defaultSeat: 'R1', palette: { primary: '#393940', accent: '#DFE2EA', shadow: '#232732' } },
  qwen:   { displayName: 'Qwen', defaultSeat: 'R2', palette: { primary: '#BCA7E9', accent: '#E2DDF3', shadow: '#66508F' } },
  dpsk:   { displayName: 'DeepSeek', defaultSeat: 'R3', palette: { primary: '#A6D9F3', accent: '#F3FBFE', shadow: '#344E82' } },
  kimi:   { displayName: 'Kimi', defaultSeat: 'R4', palette: { primary: '#F0EEF6', accent: '#BFC7DB', shadow: '#313958' } },
  seed:   { displayName: 'Seed', defaultSeat: 'R5', palette: { primary: '#C0DE78', accent: '#F4B6A5', shadow: '#56734E' } },
} satisfies Record<FamilyId, z.infer<typeof FamilySpecSchema>>);
