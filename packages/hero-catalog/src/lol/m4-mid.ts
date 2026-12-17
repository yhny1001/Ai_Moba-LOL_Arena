import { innateDamage, innateValue, on, stackingHit } from './passive-design.js';
import { geometry } from './snapshot-builder.js';
import { champion } from './spell-design.js';
import type { LaneDesigns } from './spell-design.js';

export const m4Mid = {
  akshan: champion('akshan_absolver', 'long_rifle', 'gunpowder_shot', 'poke_adc', 'mid', {
    Q: (s) => s.direction('rapid_cast', s.line('physical', 120, s.range)),
    W: (s) => s.self('stealth_crouch', s.stealth(240, 2000)),
    E: (s) => s.point('grapple_swing', s.dash(800), s.shot(s.formula('physical', 'DamageToDeal'), 65)),
    R: (s) => s.direction('beam_brace', s.snipe('physical', 500, s.range, s.ticks('ChannelDuration'))),
  }),
  aurelion_sol: champion('aurelion_sol_signature', 'staff_orb', 'arcane_beam', 'artillery_mage', 'late', {
    Q: (s) => s.direction('rapid_cast', ...s.barrage(s.line(s.formula('magic', 'DamagePerSecond', 4), s.value('BeamWidth'), s.range), 13, s.value('MaxChannelDuration'))),
    W: (s) => s.point('dash_lean', s.dash(s.value('OverrideECastRange')), s.form('astral_flight', { durationTicks: 40, transformGear: { id: 'starforger_orbit', scaleBps: 10000 } })),
    E: (s) => s.point('place_ground', s.zone('magic', s.value('StartingRadius'), Math.round(20 * s.value('Duration')), 5, { damagePeriod: 'perSecond' }), s.pull('none', s.value('StartingRadius'), 0, 'point')),
    R: (s) => s.point('place_ground', s.blast('magic', s.value('StartingRadius'), s.range, 25, Math.round(20 * s.value('StunDuration')))),
  }, { traits: { transformGear: { id: 'starforger_orbit', scaleBps: 10000 } }, signatures: { R: 'asol_falling_star' } }),
  aurora: champion('aurora_signature', 'staff_orb', 'arcane_beam', 'artillery_mage', 'late', {
    Q: (s) => s.direction('rapid_cast', s.line('magic', 100), s.pop('twofold_hex', s.ticks('MarkDuration'), 0, s.formula('magic', 'Q2DamageMax'))),
    W: (s) => s.point('dash_lean', s.dash(s.value('JumpDistance')), s.stealth(s.ticks('InvisDuration'))),
    E: (s) => s.direction('sweep_wide', s.line('magic', s.value('AoEWidth'), s.value('AoELength')), s.vault('none', s.value('SelfKnockBackDistance'))),
    R: (s) => s.point('dash_lean', s.dash(s.value('JumpMaxDistance')), s.blast('magic', 600, 0)),
  }, { passive: (r) => stackingHit('on_hit', 'spirit_abjuration', 3, 20 * innateValue(r, 'DebuffDuration'), { kind: 'damage', damage: innateDamage('magic', 0, { targetMaxHealthBpsByRank: [Math.round(innateValue(r, 'BaseHPDamage') * 10000)] }) }) }),
  azir: champion('azir_sun_staff', 'staff_orb', 'clockwork_tech', 'control_orb', 'late', {
    Q: (s) => ({ ...s.direction('phalanx_thrust', s.line('magic', 120), { ...s.spawn('orb', 1), command: { kind: 'move', speedPerTick: Math.round(s.value('SoldierDashSpeed') / 20) } }), requiredCompanion: 'orb' }),
    W: (s) => s.point('summon_raise', s.spawn('orb', Math.round(20 * s.value('SoldierDuration')), 3)),
    E: (s) => ({ ...s.point('dash_lean', s.dash(s.value('CastRange'), 'magic'), s.aid('shield', 'BaseShield', 1, s.ticks('ShieldDuration'), 'TotalShield')), requiredCompanion: 'orb' }),
    R: (s) => s.direction('phalanx_thrust', s.kick('magic', 400), s.wall(650, s.ticks('WallDuration'))),
  }, { signatures: { R: 'azir_phalanx' } }),
  heimerdinger: champion('heimer_hex_wrench', 'staff_orb', 'clockwork_tech', 'control_orb', 'late', {
    Q: (s) => s.point('summon_raise', s.spawn('turret', 3600, 3)),
    W: (s) => s.direction('aa_shoot_recoil', s.shot('magic', 80)),
    E: (s) => s.point('place_ground', s.blast('magic', 250, s.range, 8), s.tether(s.ticks('StunDuration'))),
    R: (s) => s.self('summon_raise', s.form('upgrade', { durationTicks: 120 })),
  }, { instantHookSlots: ['E'] }),
  kassadin: champion('kassadin_signature', 'katana_side', 'void_venom', 'assassin_shadow', 'late', {
    Q: (s) => s.direction('aa_shoot_recoil', s.shot('magic', 100), s.aid('shield', 'ShieldAmount', 1, s.ticks('ShieldDuration'), 'TotalShield')),
    W: (s) => s.self('aa_slash_combo', s.empower(s.formula('magic', 'ActiveDamage'), 100)),
    E: (s) => s.direction('sweep_wide', s.cone('magic', 600, 80, 5000, 20)),
    R: (s) => s.point('dash_lean', s.dash(500), s.blast('magic', 200, 0)),
  }),
  malzahar: champion('malzahar_signature', 'staff_orb', 'shadow_blade', 'control_orb', 'late', {
    Q: (s) => s.direction('rapid_cast', s.line('magic', 140)),
    W: (s) => s.point('summon_raise', s.spawn('pet', s.ticks('VoidlingDuration'), 3)),
    E: (s) => s.unit('rapid_cast', s.pop('malefic_visions', s.ticks('Duration'), 0, 'magic')),
    R: (s) => s.unit('channel_aoe_burst', { ...s.tether(s.ticks('SuppressDuration')), controlKind: 'suppress' }, s.zone('magic', 250, s.ticks('PoolDuration'), 10, { formula: 'ZoneDamageTooltip', damagePeriod: 'total' })),
  }, { signatures: { R: 'malzahar_grasp' } }),
  mel: champion('mel_prism_mirror', 'staff_orb', 'arcane_beam', 'artillery_mage', 'late', {
    Q: (s) => s.point('place_ground', s.blast('magic', s.value('Radius'))),
    W: (s) => s.self('shield_brace', s.barrier(s.value('Radius'), s.ticks('Duration')), s.aid('shield', 'BaseShield', 1, s.ticks('BuffDuration'), 'TotalShield')),
    E: (s) => s.direction('rapid_cast', s.line('magic', 110), s.tether(24)),
    R: (s) => s.self('place_ground', s.blast(s.formula('magic', 'UltFlatDamage+UltStackDamage'), 25000, 0)),
  }, { signatures: { R: 'mel_golden_eclipse' } }),
  qiyana: champion('qiyana_ohmlatl', 'dual_agile', 'wind_steel', 'skirmisher_wind', 'mid', {
    Q: (s) => s.direction('rapid_cast', s.line('physical', 140)),
    W: (s) => s.point('dash_lean', s.dash(s.value('TravelDistance')), s.form('terrashape', { durationTicks: 240 })),
    E: (s) => s.point('dash_lean', s.dash(650, 'physical')),
    R: (s) => s.direction('roundhouse_kick', s.kick('physical', 350, 20), s.blast('none', 300)),
  }, { signatures: { R: 'qiyana_supreme' } }),
  taliyah: champion('taliyah_signature', 'staff_orb', 'stone_quake', 'control_orb', 'mid', {
    Q: (s) => ({
      ...s.direction('aa_shoot_recoil', s.shot('magic', 100),
        ...s.barrage(s.shot(s.formula('magic', 'RockDamage', 100 / (100 - s.value('ExtraMissileReducedDamagePercent'))), 100), 4, 1)
          .map((shot, i) => ({ ...shot, castDelayTicks: i ? shot.castDelayTicks : 5 }))),
      castWhileMoving: true,
    }),
    W: (s) => s.point('roundhouse_kick', s.kick('none', s.value('ThrowDistance'))),
    E: (s) => s.point('place_ground', s.zone('magic', 350, s.ticks('MineLifetime'), 20)),
    R: (s) => s.point('place_ground', s.wall(s.value('WallLength'), Math.round(20 * s.value('WallDuration')))),
  }),
  vex: champion('vex_signature', 'staff_orb', 'shadow_blade', 'control_orb', 'late', {
    Q: (s) => s.direction('rapid_cast', s.line('magic', 160)),
    W: (s) => s.self('place_ground', s.blast('magic', s.value('AOERadius'), 0), s.aid('shield', 'ShieldAmount', 1, s.ticks('ShieldDuration'), 'ShieldCalc')),
    E: (s) => s.point('place_ground', s.blast('magic', 250)),
    R: (s) => s.direction('aa_shoot_recoil', s.shot('magic', 130), s.recast('hit', 80, { kind: 'dash_to_mark', dashTicks: 6, damage: s.formula('magic', 'RecastDamageCalc') })),
  }),
  vladimir: champion('vladimir_signature', 'staff_orb', 'shadow_blade', 'control_orb', 'late', {
    Q: (s) => s.unit('place_ground', s.blast('magic', 80, 600), s.aid('heal', 'BaseHeal', 1, 0, 'BaseHealTooltip')),
    W: (s) => s.self('place_ground', s.zone('magic', 350, 40, 10, { followCaster: true, damagePeriod: 'total' })),
    E: (s) => s.self('place_ground', s.blast(s.formula('magic', 'MaxDamageTooltip'), 600, 0, 20)),
    R: (s) => s.unit('rapid_cast', s.pop('hemoplague', s.ticks('Duration'), Math.round(s.value('DamageAmp') * 100), 'magic')),
  }),
  zoe: champion('zoe_star_wand', 'staff_orb', 'arcane_beam', 'artillery_mage', 'late', {
    Q: (s) => s.direction('rapid_cast', s.shot('magic', 90)),
    W: (s) => s.self('support_bless', s.steroid(s.ticks('MoveSpeedDuration'), 0, s.bps('MoveSpeedMod')), s.shot('magic', 80)),
    E: (s) => s.direction('aa_shoot_recoil', s.shot('magic', 100), s.tether(s.ticks('SleepDuration'), s.ticks('DrowsyDuration'))),
    R: (s) => s.point('dash_lean', s.dash(575), s.recast('cast', 20, { kind: 'swap', anchor: 'cast_origin' })),
  }, { passive: (r) => on('on_cast', { kind: 'primitive', primitive: { ...geometry, id: 'P29', kind: 'AA_RESET_EMPOWER', durationTicks: 100, attacks: 1, onHitDamage: innateDamage('magic', 16, { abilityPowerBps: Math.round(innateValue(r, 'APRatio') * 10000) }) } }), instantHookSlots: ['R'] }),
} satisfies LaneDesigns;
