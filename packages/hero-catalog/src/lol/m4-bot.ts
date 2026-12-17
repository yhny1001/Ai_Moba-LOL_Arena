import { innateDamage, innateValue, on } from './passive-design.js';
import { champion } from './spell-design.js';
import type { LaneDesigns } from './spell-design.js';

export const m4Bot = {
  kalista: champion('kalista_black_spear', 'long_rifle', 'gunpowder_shot', 'poke_adc', 'mid', {
    Q: (s) => s.direction('rapid_cast', s.line('physical', 80)),
    W: (s) => s.point('summon_raise', s.spawn('pet', 1800, 2)),
    E: (s) => ({ ...s.self('place_ground', s.blast('physical', 1000, 0)), cooldownTicksByRank: s.ticksByRank('FakedCooldown') }),
    R: (s) => s.point('high_arc_pounce', s.pull('none', 325, s.ticks('KnockupDuration'), 'point')),
  }, { signatures: { R: 'kalista_fate' } }),
  locke: champion('locke_silver_stakes', 'long_rifle', 'gunpowder_shot', 'poke_adc', 'mid', {
    Q: (s) => s.direction('aa_shoot_recoil', s.shot('magic', 90)),
    W: (s) => s.self('summon_raise', s.steroid(Math.round(s.value('BaseDuration') * 20), 0, Math.round(s.value('BaseMoveSpeed') * 10000))),
    E: (s) => s.point('dash_lean', s.dash(475, s.formula('magic', 'DashDamage')), s.empower('magic', 60)),
    R: (s) => s.point('place_ground', s.blast('magic', s.value('Radius')), s.zone('none', s.value('Radius'), Math.round(20 * s.value('Duration')), 5, { slowBps: Math.round(10000 * s.value('SlowAmount')) })),
  }, { signatures: { R: 'locke_purgatory' } }),
  nilah: champion('nilah_signature', 'dual_agile', 'wind_steel', 'skirmisher_wind', 'mid', {
    Q: (s) => s.direction('rapid_cast', s.line('physical', 100, 600), s.form('formless_blade', { durationTicks: Math.round(20 * s.value('BuffDuration')), attackRange: 350 })),
    W: (s) => s.self('summon_raise', s.form('jubilant_veil', { durationTicks: s.ticks('BaseDuration') })),
    E: (s) => s.unit('dash_lean', s.dash(s.value('DashTotalDistance'), 'physical')),
    R: (s) => s.self('hook_throw_pull', s.pull(s.formula('physical', 'DamageCalc'), 450, 10)),
  }),
  yunara: champion('yunara_prayer_rings', 'dual_agile', 'spirit_flame', 'hyper_adc', 'late', {
    Q: (s) => s.self('support_bless', s.steroid(s.ticks('Buff_Duration'), Math.round(s.value('Attack_Speed') * 10000)), s.empower(s.formula('magic', 'Calc_Damage'), s.ticks('Buff_Duration'), 5)),
    W: (s) => s.direction('rapid_cast', s.line('magic', 150), s.zone('magic', 180, s.ticks('Linger_Duration'), 10, { formula: 'Calc_Damage_Per_Second', damagePeriod: 'perSecond' })),
    E: (s) => s.self('support_bless', s.steroid(s.ticks('Buff_Duration'), 0, s.bps('Move_Speed'))),
    R: (s) => s.self('sky_ascend_drop', s.form('transcendent_halo', { durationTicks: s.ticks('Buff_Duration'), transformGear: { id: 'transcendent_halo', scaleBps: 11200 } })),
  }, { traits: { transformGear: { id: 'transcendent_halo', scaleBps: 11200 } }, signatures: { R: 'yunara_transcend' } }),
  ziggs: champion('ziggs_signature', 'staff_orb', 'flame_burst', 'artillery_mage', 'mid', {
    Q: (s) => s.point('place_ground', s.blast('magic', s.value('ExplosionRadius'), s.value('MaxRange'), 8)),
    W: (s) => s.point('place_ground', s.blast('magic', s.value('ExplosionRadius')), s.kick('none', s.value('KnockbackDistance'))),
    E: (s) => s.point('place_ground', s.zone('magic', 325, s.ticks('MineDuration'), 40)),
    R: (s) => s.point('place_ground', s.blast('magic', s.value('MaximumRadius'), s.range, 30)),
  }, { passive: (r) => on('on_attack', { kind: 'damage', damage: innateDamage('magic', 20, { abilityPowerBps: Math.round(innateValue(r, 'APRatio') * 10000) }) }, 240) }),
} satisfies LaneDesigns;
