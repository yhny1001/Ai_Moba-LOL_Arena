import { innateDamage, innateValue, on, stackingHit } from './passive-design.js';
import { geometry } from './snapshot-builder.js';
import { champion } from './spell-design.js';
import type { LaneDesigns } from './spell-design.js';

export const m4Top = {
  ambessa: champion('ambessa_drakehound_chainblades', 'dual_agile', 'wind_steel', 'skirmisher_wind', 'mid', {
    Q: (s) => s.direction('sweep_wide', s.cone('physical', 375, 180)),
    W: (s) => s.self('place_ground', s.blast('physical', 325, 0)),
    E: (s) => s.self('spin_360', s.ring('physical', 325, 125, 7500)),
    R: (s) => s.point('unstoppable_ram', s.charge('physical', 1250, 160, 12)),
  }),
  cho_gath: champion('cho_gath_signature', 'tower_shield', 'stone_quake', 'hook_engage', 'balanced', {
    Q: (s) => s.point('place_ground', s.blast('magic', 250, s.range, 12, 20)),
    W: (s) => s.direction('sweep_wide', { ...s.cone('magic', 650, 60), control: { kind: 'silence', durationTicks: 32 } }),
    E: (s) => s.self('aa_slash_combo', s.empower('magic', s.ticks('BuffDuration'), 3)),
    R: (s) => s.unit('place_ground', s.blast('true', 100, 175)),
  }),
  gangplank: champion('gangplank_cutlass_pistol', 'long_rifle', 'gunpowder_shot', 'poke_adc', 'mid', {
    Q: (s) => s.unit('aa_shoot_recoil', s.shot(s.named('physical', 'SpellDamage', { attackDamageBps: Math.round(s.value('ADRatio') * 10000) }), 60)),
    W: (s) => s.self('support_bless', s.aid('heal', 'BaseHeal', 1, 0, 'BaseHealth')),
    E: (s) => ({ ...s.point('summon_raise', s.spawn('trap', s.ticks('BarrelDuration'), s.value('MaxBarrels'))), cooldownTicksByRank: s.ticksByRank('CooldownBetweenBarrels') }),
    R: (s) => s.point('shoulder_cannon', s.zone('magic', 580, s.ticks('ZoneDuration'), Math.ceil(s.ticks('ZoneDuration') / s.value('TotalWavesTooltip')), { formula: 'OneWaveDamage', slowBps: Math.round(s.value('SlowPercent') * 100) })),
  }, { signatures: { R: 'gangplank_barrage' } }),
  illaoi: champion('illaoi_eye_of_god', 'heavy_twohand', 'heavy_blood', 'juggernaut', 'mid', {
    Q: (s) => s.direction('rapid_cast', s.line('physical', s.value('TentacleWidth'), s.value('TentacleLength'))),
    W: (s) => s.point('dash_lean', s.dash(350), s.empower('physical', s.ticks('BuffDuration'))),
    E: (s) => s.direction('aa_shoot_recoil', s.shot('none', 100), s.spawn('shadow', s.ticks('SpiritDuration'))),
    R: (s) => s.self('place_ground', s.blast('physical', s.value('BuffRadius'), 0), s.spawn('pet', s.ticks('Duration'), 5)),
  }),
  irelia: champion('irelia_crest_blades', 'dual_agile', 'wind_steel', 'skirmisher_wind', 'mid', {
    Q: (s) => s.unit('dash_lean', s.dash(s.range, 'physical')),
    W: (s) => s.direction('beam_brace', s.snipe('physical', 200, 825, s.ticks('MaxDuration'))),
    E: (s) => s.direction('rapid_cast', s.line('magic', 90), { ...s.tether(Math.round(20 * s.value('StunDuration'))), controlKind: 'stun' }),
    R: (s) => s.direction('rapid_cast', s.line('magic', 160), s.zone('magic', 350, s.ticks('ZoneDuration'), s.ticks('ZoneDuration'), { formula: 'ZoneDamage', slowBps: Math.round(s.value('SlowAmount') * 100) })),
  }, { passive: (r) => stackingHit('on_hit', 'ionian_fervor', innateValue(r, 'MaxStacks'), 20 * innateValue(r, 'BuffDuration'), { kind: 'damage', damage: innateDamage('magic', innateValue(r, 'OnHitBaseDamage')) }) }),
  kayle: champion('kayle_celestial_swords', 'dual_agile', 'holy_bloom', 'hyper_adc', 'late', {
    Q: (s) => s.direction('aa_shoot_recoil', s.shot('magic', 100)),
    W: (s) => s.unit('support_bless', s.aid('heal', 'Heal', 550, 0, 'TotalHeal'), s.steroid(s.ticks('HasteDuration'), 0, s.bps('Haste'))),
    E: (s) => s.self('aa_slash_combo', s.empower(s.formula('magic', 'ActiveTotalExecuteDamage'), s.ticks('BuffDuration'))),
    R: (s) => s.unit('place_ground', s.blast('magic', s.value('AoERadius'), s.range), s.form('divine_judgment', { durationTicks: Math.round(20 * s.value('InvulnDuration')), transformGear: { id: 'celestial_wings', scaleBps: 10000 } })),
  }, { traits: { transformGear: { id: 'celestial_wings', scaleBps: 10000 } }, instantHookSlots: ['R'], signatures: { R: 'kayle_judgment' } }),
  kled: champion('kled_long_axe', 'heavy_twohand', 'heavy_blood', 'juggernaut', 'mid', {
    Q: (s) => s.direction('aa_shoot_recoil', s.shot('physical', 100), s.tether(10, 35, 800, 1000)),
    W: (s) => ({ ...s.self('support_bless', s.steroid(s.ticks('ActiveDuration'), s.bps('AttackSpeed')), s.empower('physical', s.ticks('ActiveDuration'), 1)), passiveOnly: true }),
    E: (s) => ({ ...s.point('dash_lean', s.dash(550, 'physical')), recastWindowTicks: s.ticks('RecastWindow') }),
    R: (s) => s.point('unstoppable_ram', s.charge('magic', s.value('TOOLTIPRange'), 250, 10)),
  }),
  ksante: champion('ksante_ntoafos', 'tower_shield', 'stone_quake', 'hook_engage', 'balanced', {
    Q: (s) => s.direction('rapid_cast', s.line('physical', s.value('RectangleWidth'), s.value('RectangleLength'))),
    W: (s) => s.point('unstoppable_ram', s.charge('physical', s.range, 150, 15)),
    E: (s) => s.point('dash_lean', s.dash(s.value('FreeTargetRangeBase')), s.aid('shield', 'ShieldBaseAmountFast', s.value('FreeTargetRangeBase'), s.ticks('ShieldDuration'), 'TotalShield')),
    R: (s) => s.unit('roundhouse_kick', s.kick('physical', 350, 20), s.form('all_out', { durationTicks: s.ticks('AllOutDuration') })),
  }, { signatures: { R: 'ksante_all_out' } }),
  olaf: champion('olaf_signature', 'heavy_twohand', 'heavy_blood', 'juggernaut', 'mid', {
    Q: (s) => s.direction('rapid_cast', s.line('physical', 100, 1000)),
    W: (s) => s.self('support_bless', s.steroid(Math.round(20 * s.value('Duration')), Math.round(10000 * s.value('Attackspeed'))), s.aid('shield', 'BaseShield', 1, s.ticks('ShieldDuration'), 'ShieldCalc')),
    E: (s) => s.unit('place_ground', s.blast('true', 80, 325)),
    R: (s) => s.self('support_bless', s.steroid(60, 0, 2000)),
  }),
  quinn: champion('quinn_signature', 'long_rifle', 'gunpowder_shot', 'poke_adc', 'mid', {
    Q: (s) => s.direction('aa_shoot_recoil', s.shot('physical', 120)),
    W: (s) => s.point('place_ground', s.ward(s.value('VisionRadius'), Math.round(20 * s.value('VisionDuration')))),
    E: (s) => s.unit('backflip_shot', s.vault('physical', 525)),
    R: (s) => s.self('summon_raise', s.form('behind_enemy_lines', { durationTicks: 2400, moveSpeedBonusBps: 7000 })),
  }, { passive: (r) => on('on_attack', { kind: 'damage', damage: innateDamage('physical', 10, { attackDamageBps: Math.round(innateValue(r, 'ADRatio') * 10000) }) }, 160) }),
  singed: champion('singed_signature', 'long_rifle', 'void_venom', 'control_orb', 'mid', {
    Q: (s) => ({ ...s.self('place_ground', s.zone('magic', 130, 60, 5, { followCaster: true, damagePeriod: 'perSecond' })), cooldownTicksByRank: s.ticksByRank('ToggleCooldown') }),
    W: (s) => s.point('place_ground', s.zone('none', s.value('WRadius'), s.ticks('WDuration'), 5, { grounding: true, slowBps: Math.round(s.value('SlowPercent') * 100) })),
    E: (s) => s.unit('roundhouse_kick', s.kick('magic', s.value('FlingDistance'))),
    R: (s) => s.self('support_bless', s.steroid(s.ticks('Duration'), 0, 3000)),
  }),
  teemo: champion('teemo_blowgun', 'long_rifle', 'void_venom', 'control_orb', 'mid', {
    Q: (s) => s.unit('aa_shoot_recoil', s.shot('magic', 60), { ...s.tether(Math.round(s.value('BlindDuration') * 20)), controlKind: 'blind' }),
    W: (s) => s.self('aa_slash_combo', s.steroid(Math.round(20 * s.value('ActiveMoveSpeedBuffDuration')), 0, Math.round(10000 * s.value('ActiveMoveSpeedBonus')))),
    E: (s) => ({ ...s.self('aa_slash_combo', s.empower('magic', 80, 1)), passiveOnly: true }),
    R: (s) => s.point('summon_raise', s.spawn('trap', s.ticks('MushroomDuration') * 60, s.value('MaxTraps')), s.zone('magic', s.value('ExplosionRadius'), Math.round(20 * s.value('DebuffDuration')), 20, { damagePeriod: 'total' })),
  }),
  urgot: champion('urgot_signature', 'heavy_cannon', 'clockwork_tech', 'juggernaut', 'mid', {
    Q: (s) => s.point('place_ground', s.blast('physical', s.value('AoERadius'))),
    W: (s) => s.self('place_ground', s.zone('physical', 490, s.ticks('Duration'), Math.round(20 / s.value('WAttacksPerSecond')), { followCaster: true })),
    E: (s) => s.point('unstoppable_ram', s.charge('physical', 475, 125, 15), s.aid('shield', 'EShieldBaseHealth', 1, s.ticks('EShieldDuration'), 'ETotalShieldHealth')),
    R: (s) => s.direction('aa_shoot_recoil', s.shot('physical', 100)),
  }, { passive: () => on('on_attack', { kind: 'damage', damage: innateDamage('physical', 0, { attackDamageBps: 4000, targetMaxHealthBpsByRank: [200] }) }, 60) }),
  yorick: champion('yorick_monk_spade', 'heavy_twohand', 'heavy_blood', 'juggernaut', 'mid', {
    Q: (s) => s.self('aa_slash_combo', s.empower('physical', 100), s.spawn('pet', 240, 4)),
    W: (s) => s.point('place_ground', s.wall(240, s.ticks('CircleDuration'))),
    E: (s) => s.point('place_ground', s.blast('magic', 200), s.zone('none', 200, 40, 8, { slowBps: 4000 })),
    R: (s) => s.self('summon_raise', s.spawn('pet', 3600)),
  }, { passive: () => on('on_takedown', { kind: 'primitive', primitive: { ...geometry, id: 'P27', kind: 'COMPANION_SPAWN_CONTROL', companionKind: 'pet', command: { kind: 'spawn', maxActive: 4, durationTicks: 1200 } } }) }),
  zaahen: champion('zaahen_darkin_glaive', 'heavy_twohand', 'heavy_blood', 'juggernaut', 'mid', {
    Q: (s) => s.self('aa_slash_combo', s.empower('physical', 80, 1)),
    W: (s) => s.direction('rapid_cast', s.line('physical', 120), s.pull(s.formula('physical', 'SecondaryDamage'), 230, 8, 'point')),
    E: (s) => s.point('dash_lean', s.dash(s.value('DashDistance')), s.ring('physical', s.value('MaximumRadius'), s.value('MinimumRadius'), 6000)),
    R: (s) => s.point('place_ground', s.blast('physical', s.value('AoESize'), s.value('DashMaxDistance'), 12)),
  }, { signatures: { R: 'zaahen_absolution' } }),
} satisfies LaneDesigns;
