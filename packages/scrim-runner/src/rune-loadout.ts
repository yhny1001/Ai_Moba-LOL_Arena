import {
  KEYSTONE_CATALOG, KeystoneIdSchema, LOL_RUNES_PATCH, RUNE_TREE_LAYOUT, RUNE_TREES, RunePageSchema, SHARD_ROWS, defaultRunePage, roleOf,
} from '@arena/protocol';
import type { KeystoneId, LaneRole, LolChampionSpec, RunePage, RuneTree, SeatId } from '@arena/protocol';
import { recommendRunePage } from '@arena/hero-catalog';

/** Chinese path names shown in BP prompts and the broadcast HUD. */
export const RUNE_TREE_NAME_ZH: Readonly<Record<RuneTree, string>> = Object.freeze({
  precision: '精密', domination: '主宰', sorcery: '巫术', resolve: '坚决', inspiration: '启迪',
});

/** Keystone id from model output, tolerating case/space noise and removed legacy ids (phase_rush -> stormraiders_surge). */
export function parseLooseKeystone(raw: unknown): KeystoneId | undefined {
  if (typeof raw !== 'string') return undefined;
  const parsed = KeystoneIdSchema.safeParse(raw.trim().toLowerCase());
  return parsed.success ? parsed.data : undefined;
}

const lowerDeep = (value: unknown): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : Array.isArray(value) ? value.map(lowerDeep) : value;

/** Lower-case ids and fill primaryTree from the keystone so a near-miss model page can still pass RunePageSchema. */
function normalizeRawRunePage(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const page: Record<string, unknown> = Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, lowerDeep(value)]));
  const keystone = parseLooseKeystone(page.keystone);
  if (keystone) {
    page.keystone = keystone;
    if (page.primaryTree === undefined) page.primaryTree = KEYSTONE_CATALOG[keystone].tree;
  }
  return page;
}

/** Keystone named inside a raw rune page, when the model only sent runes. */
export function runePageKeystone(raw: unknown): KeystoneId | undefined {
  return parseLooseKeystone(normalizeRawRunePage(raw)?.keystone);
}

/** Keep a legal model page whose keystone matches the seat keystone; otherwise fall back to the deterministic recommendation. */
export function resolveSeatRunePage(raw: unknown, keystone: KeystoneId, role: LaneRole, hero: LolChampionSpec): { page: RunePage; fromInput: boolean } {
  const fallback = recommendRunePage(role, hero, keystone);
  const parsed = RunePageSchema.safeParse(normalizeRawRunePage(raw));
  return parsed.success && parsed.data.keystone === keystone ? { page: parsed.data, fromInput: true } : { page: fallback, fromInput: false };
}

/** Rune page of a locked assignment, defaulting by keystone and seat role for older drafts that carry none. */
export function seatRunePageOrDefault(assignment: { keystone?: KeystoneId; runes?: RunePage }, seat: SeatId): RunePage {
  return assignment.runes ?? defaultRunePage(assignment.keystone ?? 'conqueror', roleOf(seat));
}

/** Legal ids per path and slot row, generated from RUNE_TREE_LAYOUT. */
export function runeTreeGuideLines(): string[] {
  return RUNE_TREES.map(tree => {
    const { keystones, rows } = RUNE_TREE_LAYOUT[tree];
    return `${tree}(${RUNE_TREE_NAME_ZH[tree]}): 基石=${keystones.join('/')}; 第1行=${rows[0].join('/')}; 第2行=${rows[1].join('/')}; 第3行=${rows[2].join('/')}`;
  });
}

/** Stat shard options per row, generated from SHARD_ROWS. */
export function shardGuideLine(): string {
  return `shards[0] 进攻=${SHARD_ROWS.offense.join('/')}; shards[1] 灵活=${SHARD_ROWS.flex.join('/')}; shards[2] 防御=${SHARD_ROWS.defense.join('/')}`;
}

/** Rune page JSON shape and legality rules for the coach final-distribution prompt. */
export function coachRunePromptLines(exampleSeat: SeatId): string[] {
  const example = defaultRunePage('conqueror', roleOf(exampleSeat));
  return [
    `   - loadouts.<席位>.runes（V${LOL_RUNES_PATCH} 完整符文页，必须与该席 keystone 一致）: primaryTree=基石所属主系; keystone; primary=[主系第1行,第2行,第3行 各 1 个]; secondaryTree=不同于主系的副系; secondary=[副系 2 个，来自副系不同的两行]; shards=[进攻,灵活,防御]。非法符文页或基石不一致会被系统替换为推荐页。`,
    `   符文合法池（主系先选 1 基石，再每行选 1；副系只从第1-3行选 2 个且不同行）:`,
    ...runeTreeGuideLines().map(line => `     ${line}`),
    `     ${shardGuideLine()}`,
    `   示例: "${exampleSeat}":{"summonerSpells":["flash","teleport"],"keystone":"conqueror","runes":${JSON.stringify(example)}}`,
  ];
}

/** One-line human readable rune page for player confirmation prompts. */
export function formatRunePage(page: RunePage): string {
  return `主系 ${page.primaryTree}(${RUNE_TREE_NAME_ZH[page.primaryTree]})[${page.keystone} | ${page.primary.join(', ')}]` +
    ` + 副系 ${page.secondaryTree}(${RUNE_TREE_NAME_ZH[page.secondaryTree]})[${page.secondary.join(', ')}] + 碎片[${page.shards.join(', ')}]`;
}

/** Rune lines for the player loadout-confirm prompt: current page, legal pool and how to adjust it. */
export function playerRunePromptLines(page: RunePage): string[] {
  return [
    `当前符文页: ${formatRunePage(page)}。`,
    `可调整符文页：在 JSON 中附 "runes":{"primaryTree","keystone","primary":[3],"secondaryTree","secondary":[2],"shards":[3]}（主系每行 1 个，副系 2 个且不同行，keystone 必须属于主系）。只改 keystone 不给 runes 时系统按新基石重配推荐页。合法池:`,
    ...runeTreeGuideLines(),
    shardGuideLine(),
  ];
}

/**
 * Apply a player's keystone / rune page tweak to a seat loadout. Illegal pages are ignored;
 * a keystone change without a matching legal page resets to the recommended page for the new keystone.
 */
export function applyPlayerRuneTweak(
  cur: { keystone: KeystoneId; runes: RunePage }, obj: Record<string, unknown>, role: LaneRole, hero: LolChampionSpec | undefined,
): boolean {
  const keystone = parseLooseKeystone(obj.keystone) ?? runePageKeystone(obj.runes) ?? cur.keystone;
  let runes = cur.runes;
  if (hero) {
    const resolved = obj.runes !== undefined ? resolveSeatRunePage(obj.runes, keystone, role, hero) : undefined;
    if (resolved?.fromInput || keystone !== cur.keystone) runes = resolved?.page ?? recommendRunePage(role, hero, keystone);
  } else if (keystone !== cur.keystone) {
    runes = defaultRunePage(keystone, role);
  }
  const changed = keystone !== cur.keystone || JSON.stringify(runes) !== JSON.stringify(cur.runes);
  cur.keystone = keystone;
  cur.runes = runes;
  return changed;
}
