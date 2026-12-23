import { innateDamage, innateValue, on, stackingHit } from './passive-design.js';
import { champion } from './spell-design.js';
import type { LaneDesigns } from './spell-design.js';

export const m3Top = {
  camille: champion(
    'falcon_scissor_swords',
    'katana_side',
    'clockwork_tech',
    'diver',
    'late',
    {
      Q: (s) => s.self('aa_slash_combo', s.empower('physical', 40, 2)),
      W: (s) => s.direction('roundhouse_kick', s.cone('physical', 650, 70, 8000, 40)),
      E: (s) => s.point('flying_kick', s.charge('physical', 800, 130, 15),
        s.recast('cast', 20, { kind: 'dash_to_mark', dashTicks: 6 }, { cooldownMode: 'on_finish' })),
      R: (s) => s.unit('high_arc_pounce', s.dash(475), s.zone('none', 425, 50, 10, { range: 475, grounding: true }),
        s.steroid(50, 0, 0, { onHitDamage: s.formula('magic', 'RPercentCurrentHPDamage') })),
    },
    {
      passive: (row) =>
        on(
          'on_attack',
          {
            kind: 'heal_or_shield',
            mode: 'shield',
            amount: Math.round(row.stats.hp * 0.1),
            durationTicks: 20 * innateValue(row, 'ShieldDuration'),
          },
          280
        ),
    }
  ),
  fiora: champion('twin_lapis_rapiers', 'katana_side', 'wind_steel', 'skirmisher_wind', 'late', {
    Q: (s) => s.point('dash_lean', s.dash(400, 'physical')),
    W: (s) => s.direction('shield_brace', s.barrier(150, 15), s.line('magic', 100)),
    E: (s) =>
      s.self('aa_slash_combo', { ...s.empower('none', 60, 2, { kind: 'slow', durationTicks: 20, slowBps: 3000 }), guaranteedCrit: true }),
    R: (s) => s.unit('cross_x_slash', s.mark('grand_challenge', 4, 160, { kind: 'heal', amount: s.value('HealPerSecond') }),
      s.empower(s.formula('true', 'RDamageTotal', 4), 160, 4)),
  }),
  mordekaiser: champion(
    'twin_magma_sledgehammers',
    'heavy_twohand',
    'shadow_blade',
    'juggernaut',
    'mid',
    {
      Q: (s) => s.direction('slash_heavy', s.line(s.formula('magic', 'QDamage'), 160, 625)),
      W: (s) => s.self('shield_brace', s.form('indestructible', { durationTicks: 100 })),
      E: (s) => s.point('hook_throw_pull', s.pull('magic', 300, 0, 'point')),
      R: (s) => s.unit('summon_raise', s.zone('none', 1200, 140, 20, { range: 650, grounding: true }), s.form('death_realm', { durationTicks: 140 })),
    },
    {
      passive: (row) =>
        on('on_attack', {
          kind: 'damage',
          damage: innateDamage('magic', 0, { abilityPowerBps: Math.round(10000 * innateValue(row, 'PercentAPAddedToAutos')) }),
        }),
    }
  ),
  sett: champion(
    'vi_hex_gauntlets',
    'martial_brawler',
    'martial_ki',
    'juggernaut',
    'mid',
    {
      Q: (s) => s.self('punch_flurry', s.empower(s.formula('physical', 'BaseDamage+MaxHealthDamageCalc'), 80, 2)),
      W: (s) => s.direction('punch_flurry', s.cone(s.formula('true', 'DamageCalc+DamageConversion'), 790, 45)),
      E: (s) => s.direction('hook_throw_pull', s.pull('physical', 490, 0)),
      R: (s) => s.unit('suplex_slam', { ...s.charge('physical', 400, 600, 15), dashTicks: s.ticks('GrabDuration') - 10 }),
    },
    { resourceType: 'none', instantHookSlots: ['Q'] }
  ),
  rumble: champion('matrix_wrench_shoulder_turret', 'heavy_cannon', 'flame_burst', 'control_orb', 'mid', {
    Q: (s) => s.direction('sweep_wide', s.cone('magic', 600, 50)),
    W: (s) => s.self('shield_brace', s.aid('shield', 'BaseShield', 1, 30), s.steroid(20, 0, 1000)),
    E: (s) => s.direction('aa_shoot_recoil', s.shot('magic', 100)),
    R: (s) => s.point('shoulder_cannon', s.zone('magic', 225, 90, 5, { damagePeriod: 'perSecond', slowBps: 3500 })),
  }),
  kennen: champion(
    'triple_leaf_wind_shuriken',
    'dual_agile',
    'lightning_arc',
    'control_orb',
    'mid',
    {
      Q: (s) => s.direction('card_flick', s.shot('magic', 100)),
      W: (s) => s.self('rapid_cast', s.blast(s.formula('magic', 'TotalDamageActive'), 725, 0)),
      E: (s) => s.self('dash_lean', s.steroid(40, 0, 10000), s.blast('magic', 200, 0)),
      R: (s) => s.self('channel_aoe_burst', s.zone('magic', 550, 60, 10, { followCaster: true })),
    },
    {
      passive: (row) =>
        stackingHit('on_attack', 'mark_of_the_storm', 3, 20 * innateValue(row, 'MarkDuration'), {
          kind: 'stun',
          durationTicks: 20 * innateValue(row, 'StunDuration'),
        }),
    }
  ),
  jayce: champion('ornn_forge_hammer', 'heavy_twohand', 'clockwork_tech', 'poke_adc', 'early', {
    Q: (s) => s.unit('leap_slam', s.dash(600, 'physical')),
    W: (s) => s.self('channel_aoe_burst', s.zone('magic', 285, 80, 20, { damagePeriod: 'total', followCaster: true })),
    E: (s) => s.unit('sweep_wide', s.kick('magic', 500)),
    R: (s) => s.self('shoulder_cannon', s.form('mercury_cannon', { attackRange: 500 })),
  }),
  gnar: champion('eclipse_chakram', 'dual_agile', 'stone_quake', 'diver', 'mid', {
    Q: (s) => s.direction('boomerang_throw', s.line('physical', 110)),
    W: (s) => s.unit('aa_shoot_recoil', { ...s.mark('hyper', 3, 70, { kind: 'damage', damage: {
      ...s.formula('magic', 'MiniTotalDamage+MiniPercentHPDamage'), monsterCapByRank: s.values('MiniMonsterCap'),
    } }), attackTrigger:'always', spellStacks:['Q','E'] }),
    E: (s) => s.point('high_arc_pounce', s.dash(475), s.blast('physical', 200, 475, 6)),
    R: (s) => s.direction('sweep_wide', { ...s.kick('physical', s.value('RKnockbackDistance'), s.ticks('RCCDuration')),
      radius: s.value('RAoESize'), wallDamage: s.formula('physical', 'Damage', 100 / (s.value('RWallHitDamageMultiplier') - 100)) }),
  }),
  sion: champion('darius_axe', 'heavy_twohand', 'heavy_blood', 'juggernaut', 'late', {
    Q: (s) => s.direction('slash_heavy', s.snipe(s.formula('physical', 'MinDamageTotal'), 750, 750, 40),
      s.cone(s.formula('physical', 'MaxDamageTotal'), 750, 55, 8000, 25)),
    W: (s) =>
      s.self(
        'shield_brace',
        s.aid('shield', 'BaseShield', 1, 120, 4000),
        s.recast('cast', 120, { kind: 'detonate', radius: 500, damage: s.formula('magic', 'TotalDamage+MaxHPDamageRatio') }, { minRecastTicks: 60 })
      ),
    E: (s) => s.direction('sweep_wide', s.shot('magic', 120)),
    R: (s) => s.direction('unstoppable_ram', s.charge('physical', 7500, 300, 30, 40)),
  }),
  shen: champion(
    'yasuo_katana',
    'katana_side',
    'spirit_flame',
    'hook_engage',
    'balanced',
    {
      Q: (s) => s.self('aa_slash_combo', s.empower({
        ...s.formula('magic', 'BaseFlatDamage'), targetMaxHealthBpsByRank: s.formula('magic', 'BasePercentHealth').targetMaxHealthBpsByRank,
        statProducts: s.formula('magic', 'BasePercentHealth').statProducts,
      }, 160, 3)),
      W: (s) => s.self('shield_brace', s.barrier(350, 35)),
      E: (s) => s.direction('dash_lean',
        { ...s.dash(600, 'physical'), control: { kind: 'taunt', durationTicks: 30 } },
        { ...s.tether(30), controlKind: 'taunt' }),
      R: (s) => s.unit('support_bless', s.arrival(1, s.value('BaseShieldAmount'), 1), s.aid('shield', 'BaseShieldAmount', 1, 100, 10000)),
    },
    {
      passive: (row) =>
        on(
          'on_cast',
          { kind: 'heal_or_shield', mode: 'shield', amount: 47, durationTicks: 20 * innateValue(row, 'ShieldDuration') },
          20 * innateValue(row, 'ShieldCooldown')
        ),
    }
  ),
  dr_mundo: champion('furnace_door_cleaver', 'heavy_twohand', 'void_venom', 'juggernaut', 'late', {
    Q: (s) => s.direction('boomerang_throw', s.shot({
      ...s.formula('magic', 'CurrentHealthDamage'), minimumByRank: s.values('MinimumDamage'), monsterCapByRank: s.values('MaximumMonsterDamage'),
    }, 120)),
    W: (s) => s.self('channel_aoe_burst', s.zone('magic', 325, 60, 10, { damagePeriod: 'perSecond', followCaster: true })),
    E: (s) => s.self('slash_heavy', s.empower('physical', 80)),
    R: (s) => s.self('summon_raise', s.form('maximum_dosage', { durationTicks: 200, moveSpeedBonusBps: 1500 })),
  }),
  gwen: champion('wick_trimmer_shears', 'dual_agile', 'spirit_flame', 'skirmisher_wind', 'late', {
    // GwenQ's 16.23 BIN uses a 32-degree cone targeter and a 60-unit center line.
    Q: (s) =>
      s.direction(
        'cross_x_slash',
        { ...s.cone(s.formula('magic', 'MiniSwipeDamage'), s.value('InitialArcLength'), 32), centerWidth: 60, centerTrueDamageBps: s.bps('TrueDamageConversion') },
        { ...s.cone(s.formula('magic', 'FinalSwipeDamage'), s.value('InitialArcLength'), 32), centerWidth: 60, centerTrueDamageBps: s.bps('TrueDamageConversion') }
      ),
    W: (s) => s.self('shield_brace', s.barrier(2 * s.value('ZoneRadius'), s.ticks('ZoneDuration'))),
    E: (s) => {
      const attackSpeedBpsByRank = s.values('BaseAttackSpeed').map(percent => Math.round(percent * 100));
      return s.point('dash_lean',
        { ...s.dash(s.value('DashRange'), 'none', Math.ceil(20 * s.value('DashRange') / s.value('DashSpeed'))), canPierceTerrain: true },
        s.steroid(s.ticks('BuffDuration'), attackSpeedBpsByRank[0]!, 0, {
          attackSpeedBpsByRank, onHitDamage: s.formula('magic', 'OnHitDamage'),
        }));
    },
    // GwenRMis is the damage missile. GwenRMis_VisualOnly is a separate child spell in the same BIN.
    R: (s) => ({ ...s.direction('card_flick', {
      ...s.line(s.formula('magic', 'TotalDamage'), 120, 1350), projectileSpeed: 1800 / 20, canPierceTerrain: true,
    }),
      castWhileMoving: true, recastWindowTicks: 6 * 20 }),
  }),
  pantheon: champion('xin_spear', 'tower_shield', 'martial_ki', 'diver', 'early', {
    Q: (s) => s.direction('sweep_wide', s.snipe('physical', 575, 1200, 20)),
    W: (s) => s.unit('leap_slam', s.charge(s.formula('physical', 'MaxHealthDamageCalc'), 600, 100, 20)),
    E: (s) => s.direction('shield_brace', s.barrier(400, 30), s.cone(s.formula('physical', 'ShieldDamageCalc'), 375, 50)),
    R: (s) => s.point('sky_ascend_drop', s.charge('magic', 5500, 450, 1, 24)),
  }),
  tryndamere: champion('garen_greatsword', 'heavy_twohand', 'heavy_blood', 'skirmisher_wind', 'late', {
    Q: (s) => s.self('support_bless', s.aid('heal', 'BaseHealing', 1, 0)),
    W: (s) => s.self('sweep_wide', s.cone('none', 850, 360, 3000, 65)),
    E: (s) => s.point('spin_360', s.dash(650, 'physical')),
    R: (s) => s.self('summon_raise', s.form('undying_rage', { durationTicks: 100 })),
  }),
} satisfies LaneDesigns;
