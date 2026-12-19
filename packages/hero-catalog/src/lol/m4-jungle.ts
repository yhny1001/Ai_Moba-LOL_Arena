import { innateDamage, innateValue, on, stackingHit } from './passive-design.js';
import { geometry } from './snapshot-builder.js';
import { champion } from './spell-design.js';
import type { LaneDesigns } from './spell-design.js';

export const m4Jungle = {
  belveth: champion('belveth_signature', 'dual_agile', 'wind_steel', 'skirmisher_wind', 'mid', {
    Q: (s) => s.point('dash_lean', s.dash(s.value('DashDistance'), 'physical')),
    W: (s) => s.direction('rapid_cast', s.line('magic', 160), s.blast('none', 160, s.range, 3, 15)),
    E: (s) => s.self('place_ground', s.zone('physical', 500, Math.round(20 * s.value('TotalDuration')), 5, { followCaster: true })),
    R: (s) => s.point('place_ground', s.blast(s.formula('true', 'TotalExplosionDamage+MissingHealthDamage'), 500, 0), s.form('void_empress_mantle', { durationTicks: s.ticks('SteroidDuration'), transformGear: { id: 'void_empress_mantle', scaleBps: 11200 } })),
  }, { traits: { transformGear: { id: 'void_empress_mantle', scaleBps: 11200 } }, passive: (r) => on('on_cast', { kind: 'stat_bonus', stat: 'attack_speed', bonusBps: 2500, durationTicks: 20 * innateValue(r, 'SheenDuration') }) }),
  briar: champion('briar_signature', 'dual_agile', 'shadow_blade', 'assassin_shadow', 'mid', {
    Q: (s) => s.unit('dash_lean', s.dash(s.range, 'physical'), s.tether(s.ticks('StunDuration'))),
    W: (s) => s.self('support_bless', s.steroid(s.ticks('BerserkDuration'), s.bps('BerserkAS'), s.bps('BerserkMS')), s.empower(s.formula('physical', 'TotalAttackBonusDamage+TotalAttackPercentMissingHealth'), s.ticks('BerserkDuration'))),
    E: (s) => s.direction('roundhouse_kick', s.kick('magic', s.value('KnockbackDistance'), Math.round(20 * s.value('WallStunDuration')))),
    R: (s) => s.direction('rapid_cast', s.line('magic', 160), s.charge('none', 4500, 200, 10)),
  }),
  evelynn: champion('evelynn_signature', 'dual_agile', 'shadow_blade', 'assassin_shadow', 'mid', {
    Q: (s) => s.direction('aa_shoot_recoil', s.shot('magic', 100)),
    W: (s) => s.unit('hook_throw_pull', s.tether(25, 50)),
    E: (s) => s.unit('dash_lean', s.dash(225, 'magic')),
    R: (s) => s.direction('sweep_wide', s.cone('magic', 450, 100), s.dash(650)),
  }),
  fiddlesticks: champion('fiddlesticks_signature', 'staff_orb', 'shadow_blade', 'control_orb', 'late', {
    Q: (s) => s.unit('place_ground', s.blast('magic', 100, 575)),
    W: (s) => s.self('place_ground', s.zone('magic', 650, s.ticks('DrainDuration'), Math.round(20 / s.value('TicksPerSecond')), { followCaster: true, damagePeriod: 'perSecond' })),
    E: (s) => s.direction('sweep_wide', s.cone('magic', s.value('CastRange'), 40), { ...s.cone('none', s.range, 20), control: { kind: 'silence', durationTicks: Math.round(s.value('SilenceDuration') * 20) } }),
    R: (s) => s.point('dash_lean', s.dash(800), s.zone('magic', 600, s.ticks('Duration'), 5, { followCaster: true, damagePeriod: 'total' })),
  }, { passive: () => on('periodic', { kind: 'primitive', primitive: { ...geometry, id: 'P10', kind: 'DEPLOY_TURRET_OR_WARD', deployable: { kind: 'ward', visionRadius: 750, revealsStealth: false }, hitPoints: 1, durationTicks: 2600 } }, 1800), signatures: { R: 'fiddle_crowstorm' } }),
  ivern: champion('ivern_signature', 'staff_orb', 'holy_bloom', 'enchanter', 'balanced', {
    Q: (s) => s.direction('aa_shoot_recoil', s.shot('magic', 120), s.tether(s.ticks('RootDuration'))),
    W: (s) => s.point('place_ground', s.ward(s.value('BrushRadius'), s.ticks('MaxBrushDuration'))),
    E: (s) => s.unit('support_bless', s.aid('shield', 'BaseShield', s.range, s.ticks('ShieldDuration'), 'TotalShield'), s.blast('magic', 300, s.range, s.ticks('ShieldDuration'))),
    R: (s) => s.point('summon_raise', s.spawn('pet', s.ticks('DaisyDuration'))),
  }, { instantHookSlots: ['E'] }),
  karthus: champion('karthus_requiem_staff', 'staff_orb', 'shadow_blade', 'control_orb', 'late', {
    Q: (s) => ({ ...s.point('place_ground', s.blast('magic', 160, s.range, 12)), cooldownTicksByRank: s.ticksByRank('mAmmoRechargeTime') }),
    W: (s) => s.point('place_ground', s.zone('none', s.value('TT_WallWidth') / 2, Math.round(20 * s.value('WallDuration')), 5, { slowBps: 4000 })),
    E: (s) => s.self('place_ground', s.zone('magic', 550, 100, 5, { followCaster: true, damagePeriod: 'perSecond' })),
    R: (s) => s.self('sky_requiem_chant', s.blast('magic', 25000, 0, 60)),
  }, { instantHookSlots: ['R'], signatures: { R: 'karthus_requiem' } }),
  master_yi: champion('master_yi_signature', 'dual_agile', 'wind_steel', 'skirmisher_wind', 'mid', {
    Q: (s) => s.point('dash_lean', s.dash(600), s.blast('physical', 250)),
    W: (s) => s.self('support_bless', s.aid('heal', 'BaseHeal', 1, 0, 'TotalHeal')),
    E: (s) => s.self('support_bless', s.steroid(s.ticks('Duration'), 0, 0, { onHitDamage: s.formula('true', 'TotalDamage') })),
    R: (s) => s.self('support_bless', s.steroid(s.ticks('RDuration'), Math.round(s.value('RASBonus') * 100), Math.round(s.value('RMSBonus') * 100))),
  }, { passive: (r) => stackingHit('on_attack', 'double_strike', innateValue(r, 'AttackCount'), innateValue(r, 'StackDuration') * 20, { kind: 'damage', damage: innateDamage('physical', 0, { attackDamageBps: 5000 }) }) }),
  naafiri: champion('naafiri_signature', 'dual_agile', 'shadow_blade', 'assassin_shadow', 'mid', {
    Q: (s) => s.direction('aa_shoot_recoil', s.shot('physical', 100), s.pop('darkin_bleed', s.ticks('BleedDuration'), 0, s.formula('physical', 'TotalBleedDamage'))),
    W: (s) => s.self('summon_raise', s.form('the_pack', { durationTicks: 80 }), s.spawn('pet', 80, 3)),
    E: (s) => s.point('dash_lean', s.dash(s.value('DashDistance'), 'physical'), s.blast(s.formula('physical', 'TotalDamageSecondSlash'), s.value('RadiusSecondSlash'), 0)),
    R: (s) => s.point('unstoppable_ram', s.charge('physical', 900, 140, 3), s.aid('shield', 'ShieldSize', 1, s.ticks('ShieldDuration'), 'ShieldTotal')),
  }, { passive: () => on('periodic', { kind: 'primitive', primitive: { ...geometry, id: 'P27', kind: 'COMPANION_SPAWN_CONTROL', companionKind: 'pet', command: { kind: 'spawn', maxActive: 3, durationTicks: 1200 } } }, 500) }),
  nocturne: champion('nocturne_signature', 'dual_agile', 'shadow_blade', 'assassin_shadow', 'mid', {
    Q: (s) => s.direction('rapid_cast', s.line('physical', 120), s.steroid(100, 0, 1500)),
    W: (s) => s.self('shield_brace', s.barrier(120, s.ticks('ShieldDuration'))),
    E: (s) => s.unit('hook_throw_pull', s.tether(s.ticks('CCDuration'), s.ticks('LeashDuration'), s.range, s.value('LeashBreakRange')), s.pop('unspeakable_horror', s.ticks('LeashDuration'), 0, 'magic')),
    R: (s) => s.point('unstoppable_ram', s.charge('physical', 2500, 140, 1)),
  }, { passive: (r) => on('on_attack', { kind: 'primitive', primitive: { ...geometry, id: 'P04', kind: 'DELAYED_CIRCLE_BLAST', radius: innateValue(r, 'Radius'), detonationTicks: 1, knockupTicks: 0, damage: innateDamage('physical', 0, { attackDamageBps: Math.round((innateValue(r, 'TotalDamageNoCritADRatio') - 1) * 10000) }) } }, 20 * innateValue(r, 'Cooldown')) }),
  nunu: champion('nunu_signature', 'martial_brawler', 'martial_ki', 'diver', 'mid', {
    Q: (s) => s.unit('place_ground', s.blast(s.formula('magic', 'TotalChampionDamage'), 70, 125), s.aid('heal', 'BaseHealing', 1, 0, 'ChampionHealing')),
    W: (s) => ({ ...s.point('powerball_roll', s.charge('magic', s.value('MaximumSnowballRollDistance'), s.value('MaximumSnowballRadius'), 20)), recastWindowTicks: s.ticks('MaxDuration') }),
    E: (s) => ({ ...s.direction('rapid_cast', s.line('magic', 100), s.tether(15, 60, 650, 650)), recastWindowTicks: s.ticks('TotalSpellDuration') }),
    R: (s) => ({ ...s.point('place_ground', s.blast('magic', 650, 0, Math.round(20 * s.value('ChannelDuration'))), s.aid('shield', 'BaseShieldAmount', 1, s.ticks('MaxShieldDuration'), 'TotalShieldAmount')), recastWindowTicks: s.ticks('ChannelDuration') }),
  }, { passive: (r) => on('on_attack', { kind: 'stat_bonus', stat: 'attack_speed', bonusBps: Math.round(innateValue(r, 'ASIncrease') * 10000), durationTicks: innateValue(r, 'BloodBoilBaseDuration') * 20 }, Math.round(20 * r.passive.communityDragon!.cooldownTime![1]!)) }),
  rammus: champion('rammus_signature', 'tower_shield', 'stone_quake', 'hook_engage', 'balanced', {
    Q: (s) => s.point('powerball_roll', s.charge('magic', 1000, 180, Math.round(20 * s.value('StunDuration')))),
    W: (s) => s.self('summon_raise', s.form('defensive_ball_curl', { durationTicks: s.ticks('BuffDuration') })),
    E: (s) => s.unit('headbutt_ram', { ...s.tether(s.ticks('Duration')), controlKind: 'taunt' }),
    R: (s) => s.point('unstoppable_ram', s.charge('magic', s.value('BaseCastRange'), s.value('TremorsKnockupRange'), Math.round(20 * s.value('KnockupDuration')))),
  }, { passive: (r) => on('on_attack', { kind: 'damage', damage: innateDamage('physical', innateValue(r, 'BaseDamage'), { armorBps: Math.round(innateValue(r, 'ArmorRatio') * 10000) }) }) }),
  rengar: champion('rengar_signature', 'dual_agile', 'shadow_blade', 'assassin_shadow', 'mid', {
    Q: (s) => ({ ...s.self('aa_slash_combo', s.empower('physical', 60)), cooldownTicksByRank: s.ticksByRank('mAmmoRechargeTime') }),
    W: (s) => ({ ...s.self('place_ground', s.blast('magic', 450, 0)), cooldownTicksByRank: s.ticksByRank('mAmmoRechargeTime') }),
    E: (s) => ({ ...s.direction('aa_shoot_recoil', s.shot('physical', 100)), cooldownTicksByRank: s.ticksByRank('mAmmoRechargeTime') }),
    R: (s) => s.self('stealth_crouch', s.stealth(s.ticks('StealthDuration'), 4000, 'physical')),
  }),
  shyvana: champion('shyvana_signature', 'martial_brawler', 'martial_ki', 'diver', 'mid', {
    Q: (s) => s.self('aa_slash_combo', s.empower(s.formula('physical', 'Calc_Damage'), 100)),
    W: (s) => s.self('support_bless', s.aid('shield', 'Shield', 1, s.ticks('Duration'), 'Calc_Shield'), s.blast('magic', s.value('Radius'), 0, Math.round(20 * s.value('Duration')))),
    E: (s) => s.direction('aa_shoot_recoil', s.shot('magic', 160)),
    R: (s) => s.point('unstoppable_ram', s.charge('magic', s.range, s.value('Width'), 10), s.form('dragon_flame_crest', { durationTicks: 400, transformGear: { id: 'dragon_flame_crest', scaleBps: 11200 } })),
  }, { traits: { transformGear: { id: 'dragon_flame_crest', scaleBps: 11200 } } }),
  trundle: champion('trundle_signature', 'heavy_twohand', 'heavy_blood', 'juggernaut', 'mid', {
    Q: (s) => s.self('aa_slash_combo', s.empower('physical', 100)),
    W: (s) => s.self('support_bless', s.steroid(s.ticks('Duration'), s.bps('ASBonus'), s.bps('MSBonus'))),
    E: (s) => s.point('place_ground', s.wall(220, s.ticks('PillarDuration'))),
    R: (s) => s.unit('rapid_cast', s.pop('subjugate', s.ticks('DurationOfDrainForTooltip'), 0, 'magic')),
  }, { passive: () => on('on_takedown', { kind: 'heal_or_shield', mode: 'heal', amount: 35, durationTicks: 0 }) }),
  udyr: champion('udyr_signature', 'martial_brawler', 'martial_ki', 'diver', 'mid', {
    Q: (s) => s.self('support_bless', s.steroid(80, 4000), s.empower('physical', 80, 2)),
    W: (s) => s.self('support_bless', s.aid('shield', 'ShieldBase', 1, s.ticks('ShieldDuration'), 'TotalShield')),
    E: (s) => s.self('support_bless', s.steroid(s.ticks('MoveSpeedDuration'), 0, s.bps('BaseMoveSpeed')), s.empower('none', s.ticks('MoveSpeedDuration'), 1, { kind: 'stun', durationTicks: s.ticks('StunDuration') })),
    R: (s) => s.self('place_ground', s.zone('magic', 370, s.ticks('BuffDuration'), 10, { followCaster: true, formula: 'StormDamage', damagePeriod: 'perSecond' })),
  }, { passive: (r) => on('on_cast', { kind: 'stat_bonus', stat: 'attack_speed', bonusBps: 3000, durationTicks: 20 * innateValue(r, 'AttackSpeedDuration') }) }),
  warwick: champion('warwick_signature', 'martial_brawler', 'martial_ki', 'diver', 'mid', {
    Q: (s) => s.unit('place_ground', s.blast('magic', 100, 350)),
    W: (s) => s.self('support_bless', s.steroid(s.ticks('Duration'), Math.round(s.value('PassiveASBonus') * 100), Math.round(s.value('PassiveMSBonus') * 100))),
    E: (s) => s.self('summon_raise', s.form('primal_howl', { durationTicks: 50 }), s.blast('none', 375, 0, 50)),
    R: (s) => s.point('unstoppable_ram', s.charge('magic', 1200, 120, 30)),
  }, { passive: (r) => on('on_attack', { kind: 'damage', damage: innateDamage('magic', 6, { bonusAttackDamageBps: Math.round(innateValue(r, 'ADRatio') * 10000), abilityPowerBps: Math.round(innateValue(r, 'APRatio') * 10000) }) }) }),
} satisfies LaneDesigns;
