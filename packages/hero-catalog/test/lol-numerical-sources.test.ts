import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { LolSnapshot, LolSnapshotChampion } from '@arena/protocol';
import { lolAttackSpeedFromBps } from '@arena/protocol';
import { runSource } from '../../../scripts/lol-audit/source.js';
import { LOL_CATALOG } from '../src/index.js';

describe('16.23.1 source numerical audit', () => {
  it('checks every roster row, spell, growth level and raw BIN formula', () => {
    const report = runSource();
    expect(report.violations).toEqual([]);
    expect(report.summary).toMatchObject({ heroes: 166, slots: 664, levels: 664, panelAlignment: 1, rolePlaceholders: 0 });
    expect(report.rows.every(row => row.levels.length === 4 && row.spells.length === 4 && row.aligned)).toBe(true);
    expect(report.summary.binFormulas).toBeGreaterThan(664);
  });

  it('rejects a missing pulse divisor, a magnified HP × bonus AD coefficient and a second direct hit', () => {
    const catalog = LOL_CATALOG.map(h => {
      if (h.slug === 'singed') {
        const q = h.kit.Q, primitives = q.primitives.map(p => p.id === 'P19' ? {
          ...p, damage: { ...p.damage, formulaDivisor: 1 },
        } : p);
        return { ...h, kit: { ...h.kit, Q: { ...q, primitives } } };
      }
      if (h.slug === 'vi') {
        const w = h.kit.W, primitives = w.primitives.map(p => {
          if (p.id !== 'P22' || p.effect.kind !== 'damage') return p;
          const damage = p.effect.damage;
          return { ...p, effect: { ...p.effect, damage: { ...damage, statProducts: damage.statProducts?.map(term => ({
            ...term, coefficientPpmByRank: term.coefficientPpmByRank.map(v => v * 100),
          })) } } };
        });
        return { ...h, kit: { ...h.kit, W: { ...w, primitives } } };
      }
      if (h.slug === 'ezreal') {
        const q = h.kit.Q;
        return { ...h, kit: { ...h.kit, Q: { ...q, primitives: [...q.primitives, q.primitives[0]!] } } };
      }
      return h;
    });
    const violations = runSource(catalog).violations;
    expect(violations.some(v => v.includes('singed.Q') && v.includes('divisor'))).toBe(true);
    expect(violations.some(v => v.includes('vi.W') && v.includes('statProducts'))).toBe(true);
    expect(violations.some(v => v.includes('ezreal.Q') && v.includes('duplicate'))).toBe(true);
  });

  it('rebuilds BIN formulas from their raw data, detects role estimates and catches a lost range rank', () => {
    const source: { patch: LolSnapshot['patch']; locale: 'zh_CN'; champions: LolSnapshotChampion[] } =
      JSON.parse(readFileSync(new URL('../data/lol-patch-16.23.1.snapshot.json', import.meta.url), 'utf8'));
    const azir = source.champions.find(h => h.slug === 'azir')!;
    azir.spells.Q.damage.source = 'role_placeholder';
    azir.spells.R.damage.formulas[0]!.baseByRank[1]! += 1;
    azir.spells.E.range[1]! += 10;
    const violations = runSource(LOL_CATALOG, source as unknown as LolSnapshot).violations;
    expect(violations.some(v => v.includes('azir.Q role_placeholder'))).toBe(true);
    expect(violations.some(v => v.includes('azir.R stored formula differs from raw BIN'))).toBe(true);
    expect(violations.some(v => v.includes('azir.E.castRangeByRank'))).toBe(true);
  });

  it('rounds attack speed only after applying nonlinear growth and item AS to the frozen ratio', () => {
    // 0.625 attacks/s base, 0.625 AS ratio, 3.5% growth, 35% item bonus.
    const n = 10, factor = n * (0.7025 + 0.0175 * n);
    expect(lolAttackSpeedFromBps(6250, 6250, 350, 3500, 11)).toBe(Math.round((0.625 + 0.625 * (0.35 + 0.035 * factor)) * 50));
    expect(lolAttackSpeedFromBps(6250, 6250, 350, 50000, 18)).toBe(150);
  });
});
