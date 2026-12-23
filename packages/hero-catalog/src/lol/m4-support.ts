import { innateDamage, innateValue, on, stackingHit } from './passive-design.js';
import { champion } from './spell-design.js';
import type { LaneDesigns } from './spell-design.js';

export const m4Support = {
  brand: champion('brand_signature', 'staff_orb', 'flame_burst', 'artillery_mage', 'mid', {
    Q: (s) => s.direction('aa_shoot_recoil', s.shot('magic', 100)),
    W: (s) => s.point('place_ground', s.blast('magic', 260, s.range, 12)),
    E: (s) => s.unit('place_ground', s.blast('magic', 300, 675)),
    R: (s) => s.unit('aa_shoot_recoil', s.shot('magic', 100)),
  }, { passive: (r) => stackingHit('on_hit', 'blaze', 3, 80, { kind: 'damage', damage: innateDamage('magic', 0, { targetMaxHealthBpsByRank: [Math.round(innateValue(r, 'PercentHealthDamage') * 100 * 3)] }) }) }),
  maokai: champion('maokai_signature', 'tower_shield', 'stone_quake', 'hook_engage', 'balanced', {
    Q: (s) => s.direction('sweep_wide', s.cone('magic', 600, 65), s.kick('none', s.value('KnockbackDistance'))),
    W: (s) => s.unit('dash_lean', s.dash(s.range, 'magic'), s.tether(s.ticks('RootDuration'))),
    E: (s) => s.point('summon_raise', s.spawn('trap', s.ticks('SaplingDuration'), 4), s.blast('magic', 200)),
    R: (s) => s.direction('rapid_cast', s.line('magic', 750), s.tether(35)),
  }, { passive: () => on('on_attack', { kind: 'heal_or_shield', mode: 'heal', amount: 37, durationTicks: 0 }, 600) }),
  tahm_kench: champion('tahm_kench_signature', 'tower_shield', 'stone_quake', 'hook_engage', 'balanced', {
    Q: (s) => s.direction('aa_shoot_recoil', s.shot('magic', 110), s.aid('heal', 'BaseHeal', 1, 0)),
    W: (s) => s.point('dash_lean', s.dash(s.range), s.blast('magic', 275, s.range, s.ticks('AoEDelayFromChannelStart'), s.ticks('KnockUpDuration'))),
    E: (s) => s.self('summon_raise', s.form('thick_skin', { durationTicks: s.ticks('ShieldDuration') })),
    // Keep the raw range in the snapshot. Direct casts use the tether's local reach, Q handles remote contact.
    R: (s) => ({ ...s.unit('channel_aoe_burst', { ...s.tether(s.ticks('EnemyDuration'), 1, 250), controlKind: 'suppress' },
      s.pop('devour', s.ticks('EnemyDuration'), 0, 'magic')), cooldownTicksByRank: s.ticksByRank('DataCooldown') }),
  }),
  taric: champion('taric_signature', 'staff_orb', 'holy_bloom', 'enchanter', 'balanced', {
    Q: (s) => s.self('support_bless', s.aid('heal', 'HealingPerStackBase', 325, 0, 'HealingPerStack')),
    W: (s) => s.unit('summon_raise', s.form('bastion', { durationTicks: 1200 })),
    E: (s) => s.direction('rapid_cast', s.line('magic', 140), { ...s.tether(Math.round(20 * s.value('StunDuration'))), controlKind: 'stun' }),
    R: (s) => s.self('summon_raise', s.form('cosmic_radiance', { durationTicks: s.ticks('InvulnDuration') })),
  }, { instantHookSlots: ['E', 'R'], signatures: { R: 'taric_radiance' } }),
  zilean: champion('zilean_signature', 'staff_orb', 'holy_bloom', 'enchanter', 'balanced', {
    Q: (s) => s.point('rapid_cast', s.pop('time_bomb', Math.round(20 * s.value('FuseDuration')), 0, 'magic')),
    W: (s) => s.self('summon_raise', s.form('rewind', { durationTicks: 1 })),
    E: (s) => s.unit('support_bless', s.steroid(s.ticks('Duration'), 0, Math.round(s.value('SpeedAmount') * 100))),
    R: (s) => s.unit('summon_raise', s.form('chronoshift', { durationTicks: s.ticks('RDuration') })),
  }, { instantHookSlots: ['Q'], signatures: { R: 'zilean_chronoshift' } }),
} satisfies LaneDesigns;
