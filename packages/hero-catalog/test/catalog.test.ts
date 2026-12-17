import { describe, expect, it } from 'vitest';
import {
  CHAMPION_CLASS_COUNTS, ChampionCatalogSchema, ChampionClassSchema, ITEM_CATALOG, PrimitiveIdSchema,
  SKILL_SLOTS, SkillPrimitiveSpecSchema, TICK_RATE_HZ,
} from '@arena/protocol';
import type { ChampionSpec } from '@arena/protocol';
import {
  CATALOG_VERSION, CHAMPION_BY_SLUG, CHAMPION_CATALOG, OPENROUTER_MODEL_SNAPSHOT, formatChampionBannerName,
  getChampionBySlug, listChampionsByClass, requireChampionBySlug,
} from '../src/index.js';

const anchors = [
  ['opus_arbiter', '奥普斯', '圣典裁决官', 'anthropic/claude-opus-5.5', 'Mage', 'late'],
  ['sonnet_weaver', '索奈特', '织构剑姬', 'anthropic/claude-sonnet-5.5', 'Fighter', 'mid'],
  ['haiku_wind', '俳句', '疾风手里剑', 'anthropic/claude-haiku-5.5', 'Assassin', 'early'],
  ['astra_ranger', '阿斯特拉', '星轨游侠', 'openai/gpt-6.2-astra-pro', 'Marksman', 'balanced'],
  ['o4_prism', '欧肆', '极光狙神', 'openai/gpt-6.2-sol', 'Marksman', 'late'],
  ['codex_forger', '科德克斯', '矩阵工匠', 'openai/gpt-5.3-codex', 'Mage', 'mid'],
  ['r1_abyss', '断渊', '破妄剑仙', 'deepseek/deepseek-v4-pro', 'Assassin', 'late'],
  ['flash_bolt', '星闪', '瞬雷猎手', 'google/gemini-4-carbon', 'Marksman', 'early'],
  ['qwen_bastion', '万象', '玄甲督军', 'qwen/qwen4-max', 'Tank', 'late'],
  ['kimi_moon', '望舒', '弦月祭司', 'moonshotai/kimi-k3', 'Support', 'mid'],
  ['maverick_titan', '马维克', '荒原巨像', 'meta-llama/llama-4-maverick', 'Tank', 'mid'],
  ['grok_hook', '格洛克', '磁暴抓钩手', 'x-ai/grok-4.7', 'Support', 'early'],
] as const;
const providers = ['anthropic', 'baidu', 'bytedance', 'bytedance-seed', 'cohere', 'deepseek', 'google', 'inclusionai', 'meta', 'meta-llama', 'minimax', 'mistralai', 'moonshotai', 'nvidia', 'openai', 'qwen', 'stepfun', 'tencent', 'thinkingmachines', 'x-ai', 'xiaomi', 'z-ai'];
const activeParts = (h: ChampionSpec) => SKILL_SLOTS.flatMap(slot => h.kit[slot].primitives);

describe('versioned offline champion catalog', () => {
  it('validates all unique records, physical weapons, class quotas and snapshot joins', () => {
    expect(CATALOG_VERSION).toBe('openrouter-64-v2');
    expect(ChampionCatalogSchema.parse(CHAMPION_CATALOG)).toHaveLength(64);
    expect(OPENROUTER_MODEL_SNAPSHOT).toHaveLength(64);
    expect(Object.keys(CHAMPION_BY_SLUG)).toHaveLength(64);
    const models = new Map(OPENROUTER_MODEL_SNAPSHOT.map(p => [p.modelId as string, p]));
    expect(models.size).toBe(64);
    expect(new Set([...models.keys()].map(id => id.split('/')[0]))).toEqual(new Set(providers));
    for (const field of ['slug', 'name', 'weaponId'] as const) expect(new Set(CHAMPION_CATALOG.map(h => h[field])).size).toBe(64);
    for (const role of ChampionClassSchema.options) {
      const matches = listChampionsByClass(role);
      expect(matches).toEqual(CHAMPION_CATALOG.filter(h => h.class === role));
      expect(matches).toHaveLength(CHAMPION_CLASS_COUNTS[role]);
    }
    for (const h of CHAMPION_CATALOG) {
      expect(h.slug).toMatch(/^[a-z0-9]+(?:_[a-z0-9]+)*$/);
      expect(h.weaponId).toMatch(/^[a-z]+(?:_[a-z]+)+$/);
      expect(h.name).toMatch(/^\p{Script=Han}{2,4}$/u);
      expect(h.prototype.modelId).toMatch(/^[^/\s]+\/[^/\s]+$/);
      expect(h.prototype.modelId).not.toContain(':free');
      expect(h.prototype).toEqual(models.get(h.prototype.modelId));
      expect(h.powerBudget).toBe(1000);
      expect(getChampionBySlug(h.slug)).toBe(h);
      expect(CHAMPION_BY_SLUG[h.slug]).toBe(h);
    }
    for (const unknown of ['missing', 'constructor', '__proto__']) {
      expect(getChampionBySlug(unknown)).toBeUndefined();
      expect(() => requireChampionBySlug(unknown)).toThrow();
    }
    for (const data of [CHAMPION_CATALOG, CHAMPION_BY_SLUG, CHAMPION_CATALOG[0]!.kit.R.primitives[0],
      OPENROUTER_MODEL_SNAPSHOT[0].architecture.inputModalities]) expect(Object.isFrozen(data)).toBe(true);
  });

  it.each(anchors)('%s preserves its name, title, model, class and spike', (slug, name, title, modelId, role, powerSpike) => {
    const h = requireChampionBySlug(slug);
    expect([h.name, h.title, h.prototype.modelId, h.class, h.powerSpike]).toEqual([name, title, modelId, role, powerSpike]);
    expect(formatChampionBannerName(h)).toBe(name + ' · ' + title);
  });

  it('contains 64 different active sequences even before adding passive signatures', () => {
    const signatures = new Set<string>(), actives = new Set<string>();
    for (const h of CHAMPION_CATALOG) {
      const sequence = SKILL_SLOTS.map(slot => h.kit[slot].primitives.map(p => p.id).join('+')).join('/');
      actives.add(sequence);
      signatures.add([h.kit.passive.trigger, h.kit.passive.effect.kind, sequence].join('/'));
      const names = new Set<string>();
      for (const move of [h.kit.passive, ...SKILL_SLOTS.map(slot => h.kit[slot])]) {
        expect(move.name).toMatch(/\p{Script=Han}/u);
        expect(move.description).toMatch(/\p{Script=Han}{3}/u);
        names.add(move.name);
      }
      expect(names.size).toBe(5);
    }
    expect(signatures.size).toBe(64);
    expect(actives.size).toBe(64);
  });

  it('exercises all geometry refinements, physical branches and passive variants', () => {
    const parts = CHAMPION_CATALOG.flatMap(activeParts);
    for (const id of PrimitiveIdSchema.options) expect(parts.filter(p => p.id === id).length).toBeGreaterThanOrEqual(id === 'P17' ? 5 : 6);
    for (const p of parts) expect(SkillPrimitiveSpecSchema.safeParse(p).success).toBe(true);
    expect(new Set(parts.flatMap(p => p.id === 'P02' ? [p.heroesOnly] : []))).toEqual(new Set([true, false]));
    expect(new Set(parts.flatMap(p => p.id === 'P06' ? [p.control.kind] : []))).toEqual(new Set(['slow', 'silence', 'knockback']));
    expect(new Set(parts.flatMap(p => p.id === 'P07' ? [p.hitMode] : []))).toEqual(new Set(['path', 'next_attack']));
    expect(parts.some(p => p.id === 'P07' && p.canPierceTerrain)).toBe(true);
    expect(new Set(parts.flatMap(p => p.id === 'P10' ? [p.deployable.kind] : []))).toEqual(new Set(['ward', 'turret']));
    expect(new Set(parts.flatMap(p => p.id === 'P16' ? [p.effect.kind] : []))).toEqual(new Set(['ally_arrival', 'beam']));
    const passives = CHAMPION_CATALOG.map(h => h.kit.passive);
    expect(new Set(passives.map(p => p.trigger))).toEqual(new Set(['always', 'periodic', 'on_hit', 'on_cast', 'on_attack', 'on_damage_taken', 'on_takedown']));
    expect(new Set(passives.map(p => p.effect.kind))).toEqual(new Set(['damage', 'stat_bonus', 'primitive', 'heal_or_shield']));
    expect(new Set(passives.flatMap(p => p.effect.kind === 'heal_or_shield' ? [p.effect.mode] : []))).toEqual(new Set(['heal', 'shield']));
    expect(new Set(passives.flatMap(p => p.effect.kind === 'stat_bonus' ? [p.effect.stat] : [])))
      .toEqual(new Set(['attack_damage', 'armor', 'magic_resist', 'move_speed', 'attack_speed']));
  });

  it('translates engineering, reasoning and architecture traits into executable mechanics', () => {
    for (const h of CHAMPION_CATALOG) {
      const traits = h.prototype.traits, parts = activeParts(h);
      if (traits.includes('compact')) expect(h.powerSpike).toBe('early');
      if (traits.includes('flagship')) expect(h.powerSpike).toBe('late');
      if (traits.includes('reasoning')) expect(parts.some(p => ['P04', 'P11', 'P12', 'P15', 'P19'].includes(p.id))).toBe(true);
      if (traits.includes('coder')) {
        expect(parts.some(p => p.id === 'P10' && p.deployable.kind === 'turret')).toBe(true);
        expect(parts.some(p => p.id === 'P13')).toBe(true);
        const passive = h.kit.passive.effect;
        expect((passive.kind === 'damage' && passive.damage.type === 'true') || parts.some(p => 'damage' in p && p.damage.type === 'true')).toBe(true);
      }
      if (traits.some(t => t === 'moe' || t === 'long_context' || t === 'multimodal'))
        expect(parts.some(p => p.id === 'P09' || p.id === 'P16' || (p.id === 'P10' && p.deployable.kind === 'ward'))
          || SKILL_SLOTS.some(slot => h.kit[slot].primitives.length > 1)).toBe(true);
    }
  });
});

describe('integer stats at the 20 Hz map scale', () => {
  it('prices additional utility on a vault and splits the damage budget of a two-hit ultimate', () => {
    const kit = requireChampionBySlug('sonnet_weaver').kit;
    const dash = kit.Q.primitives[0]!, vault = kit.E.primitives[0]!, [ring, execute] = kit.R.primitives;
    if (dash.id !== 'P07' || vault.id !== 'P08' || ring?.id !== 'P05' || execute?.id !== 'P15') throw new Error('Unexpected signature kit');
    expect(kit.E.primitives[1]!.id).toBe('P12');
    expect(vault.damage.base).toBe(Math.round(dash.damage.base/1.14));
    expect(ring.damage.attackDamageBps + execute.damage.attackDamageBps).toBe(2*Math.round(dash.damage.attackDamageBps * 2.4 / 2.28));
  });
  function within(value: number, min: number, max: number) {
    expect(Number.isInteger(value) && value >= min && value <= max, String(value) + ' outside ' + min + '..' + max).toBe(true);
  }
  it('keeps every base and per-level stat in range, including movement and attack rates', () => {
    for (const h of CHAMPION_CATALOG) {
      const b = h.baseStats, g = h.growthPerLevel;
      within(b.health, 510, 680); within(g.health, 78, 118);
      within(b.mana, 260, 460); within(g.mana, 28, 58);
      within(b.attackDamage, 48, 68); within(g.attackDamage, 2, 5);
      within(b.armor, 22, 42); within(g.armor, 3, 5);
      within(b.magicResist, 28, 36); within(g.magicResist, 1, 2);
      within(b.moveSpeed / 10 * TICK_RATE_HZ, 336, 396);
      within(b.attacksPerThousandTicks, 31, 38); within(g.attacksPerThousandTicks, 1, 2);
      expect([b.abilityPower, g.abilityPower, g.moveSpeed, g.attackRange]).toEqual([0, 0, 0, 0]);
      if (h.class === 'Marksman') within(b.attackRange, 525, 650);
      else if (h.class === 'Mage' || h.class === 'Support' && b.attackRange >= 350) within(b.attackRange, 480, 575);
      else within(b.attackRange, 150, 225);
    }
    expect(ITEM_CATALOG.boots.stats.moveSpeed! / 180 * 100).toBeCloseTo(6.7, 1);
    expect(ITEM_CATALOG.berserker_greaves.stats.moveSpeed! / 180 * 100).toBeCloseTo(13.3, 1);
  });
  it('exchanges early tempo and base damage for stronger late stat growth and ultimate scaling', () => {
    const early = CHAMPION_CATALOG.filter(h => h.powerSpike === 'early'), late = CHAMPION_CATALOG.filter(h => h.powerSpike === 'late');
    for (const field of ['attackDamage'] as const)
      expect(Math.min(...early.map(h => h.baseStats[field]))).toBeGreaterThan(Math.max(...late.map(h => h.baseStats[field])));
    for (const field of ['health', 'mana', 'attackDamage', 'attacksPerThousandTicks'] as const)
      expect(Math.min(...late.map(h => h.growthPerLevel[field]))).toBeGreaterThan(Math.max(...early.map(h => h.growthPerLevel[field])));
    for (const role of ChampionClassSchema.options) {
      const opening = early.find(h => h.class === role)!, carry = late.find(h => h.class === role)!;
      expect(opening.baseStats.moveSpeed).toBeGreaterThan(carry.baseStats.moveSpeed);
      expect(opening.baseStats.health).toBeGreaterThan(carry.baseStats.health);
      for (const slot of SKILL_SLOTS) expect(opening.kit[slot].cooldownTicksByRank[0]).toBeLessThan(carry.kit[slot].cooldownTicksByRank[0]);
    }
    const rapid = requireChampionBySlug('haiku_wind').kit.R.primitives[0]!, scaling = requireChampionBySlug('r1_abyss').kit.R.primitives[0]!;
    if (rapid.id !== 'P15' || scaling.id !== 'P15') throw new Error('Expected both signature executes');
    expect(rapid.damage.base).toBeGreaterThan(scaling.damage.base);
    expect(scaling.damage.perRank).toBeGreaterThan(rapid.damage.perRank);
    expect(scaling.damage.attackDamageBps).toBeGreaterThan(rapid.damage.attackDamageBps);
  });
});

it('crosses from early spell tempo to late sustained damage and burst on the same kit', async () => {
  const { buildChampion } = await import('../src/hero-design.js');
  const { mages } = await import('../src/heroes/mages.js');
  const design = mages[0]!, prototype = requireChampionBySlug(design.slug).prototype;
  const early = buildChampion({...design,powerSpike:'early'},'Mage',prototype);
  const late = buildChampion({...design,powerSpike:'late'},'Mage',prototype);
  function budget(h: ChampionSpec, rank: number, ap: number) {
    let burst=0, sustained=0;
    for (const slot of SKILL_SLOTS) {
      const kit=h.kit[slot], r=slot==='R' ? (rank===5 ? 3 : 0) : rank;
      if (!r) continue;
      for (const p of kit.primitives) if ('damage' in p) {
        const n=p.damage.base+(r-1)*p.damage.perRank+ap*p.damage.abilityPowerBps/10000;
        burst+=n; sustained+=n/kit.cooldownTicksByRank[r-1]!;
      }
    }
    return {burst,sustained};
  }
  for (const [rank,ap] of [[1,0],[3,45]] as const)
    expect(budget(early,rank,ap).sustained).toBeGreaterThan(budget(late,rank,ap).sustained);
  expect(budget(late,5,350).sustained).toBeGreaterThan(budget(early,5,350).sustained);
  expect(budget(late,5,350).burst).toBeGreaterThan(budget(early,5,350).burst);
  expect(new Set(CHAMPION_CATALOG.map(h=>h.skillOrder!.join(''))).size).toBeGreaterThan(2);
  expect(CHAMPION_CATALOG.filter(h=>h.class==='Support' && h.baseStats.attackRange<=220)).toHaveLength(4);
});

it('prices tank turret shots and identifies healing support kits for counterpicks', async () => {
  const {turret,protect}=await import('../src/primitives.js');
  const {combatProfile}=await import('../src/tactics.js');
  const damage={type:'magic' as const,base:60,perRank:12,attackDamageBps:0,abilityPowerBps:0,
    maxHealthBps:132,bonusHealthBps:180,armorBps:2200};
  expect(turret(400,600)(damage)).toMatchObject({deployable:{damage:{base:15,perRank:3,maxHealthBps:33,bonusHealthBps:45,armorBps:550}}});
  const h=CHAMPION_CATALOG[0]!;
  for (const mode of ['heal','shield'] as const) {
    const spell=protect(mode,600)(damage);
    const slot={...h.kit.Q,primitives:[spell]};
    expect(combatProfile({...h,kit:{...h.kit,passive:{...h.kit.passive,effect:{kind:'stat_bonus',stat:'armor',bonusBps:1,durationTicks:20}},Q:slot,W:slot,E:slot,R:{...h.kit.R,primitives:[spell]}}}).sustain).toBe(mode==='heal');
    expect(SkillPrimitiveSpecSchema.safeParse({...spell,durationTicks:0}).success).toBe(mode==='heal');
  }
});

it('distributes steroids and control fields across distinct kits and prices their uptime', () => {
  const count = (id: string) => CHAMPION_CATALOG.filter(h => activeParts(h).some(p => p.id === id)).length;
  expect(count('P18')).toBeGreaterThanOrEqual(12); expect(count('P18')).toBeLessThanOrEqual(14);
  expect(count('P19')).toBeGreaterThanOrEqual(10); expect(count('P19')).toBeLessThanOrEqual(12);
  const parts = CHAMPION_CATALOG.flatMap(h => [...activeParts(h), ...(h.kit.passive.effect.kind === 'primitive' ? [h.kit.passive.effect.primitive] : [])]);
  for (const [id, cap] of [['P04', 26], ['P13', 16], ['P09', 16]] as const)
    expect(parts.filter(p => p.id === id).length).toBeLessThanOrEqual(cap);
  for (const h of CHAMPION_CATALOG) {
    expect(new Set(h.skillOrder)).toEqual(new Set(['Q', 'W', 'E']));
    for (const slot of SKILL_SLOTS) for (const p of h.kit[slot].primitives) {
      if (p.id === 'P18' || p.id === 'P19') expect(Math.min(...h.kit[slot].cooldownTicksByRank)).toBeGreaterThan(p.durationTicks);
    }
  }
});
