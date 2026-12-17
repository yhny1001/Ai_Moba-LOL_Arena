import { innateDamage, innateValue, stackingHit } from './passive-design.js';
import { takedownRefresh, champion } from './spell-design.js';
import type { LaneDesigns } from './spell-design.js';

export const m3Mid = {
  yone: champion(
    'curved_tide_sabres',
    'katana_side',
    'wind_steel',
    'skirmisher_wind',
    'late',
    {
      Q: (s) =>
        s.direction(
          'combo_slash_1',
          s.cycle(
            120,
            (['combo_slash_1', 'combo_slash_2', 'sweep_wide'] as const).map((anim, i) => ({
              anim,
              geometry: { shape: 'line', range: i === 2 ? 900 : 450, width: i === 2 ? 200 : 80 },
              damage: s.formula('physical', 'QDamage'),
              knockupTicks: i === 2 ? 15 : 0,
            }))
          )
        ),
      W: (s) => s.direction('sweep_wide', s.cone('physical', 700, 40), s.cone('magic', 700, 40), s.aid('shield', 'BaseShield', 1, 30)),
      E: (s) =>
        s.point(
          'dash_lean',
          s.dash(300),
          s.pop('soul_unbound', 100, 2500, { type: 'true', base: 0, perRank: 0, attackDamageBps: 0, abilityPowerBps: 0 })
        ),
      R: (s) => s.direction('cross_x_slash', {
        ...s.charge(s.formula('physical', 'TooltipDamage'), s.range, s.value('Width'), s.ticks('RKnockupDuration')),
        secondaryDamage: s.formula('magic', 'TooltipDamage'),
      }),
    },
    { traits: { critChanceMultiplierBps: 20000, critDamagePenaltyBps: 500 }, signatures: { R: 'yone_fate' } }
  ),
  leblanc: champion('gilded_codex_prism_staff', 'staff_orb', 'shadow_blade', 'assassin_shadow', 'mid', {
    Q: (s) => s.unit('card_flick', s.shot('magic'), s.pop('sigil_of_malice', 70, 0, s.formula('magic', 'MarkDamage'))),
    W: (s) =>
      s.point('dash_lean', s.dash(600), s.blast('magic', 240, 600, 5), s.recast('cast', 80, { kind: 'swap', anchor: 'cast_origin' }, { minRecastTicks: 4 })),
    E: (s) => s.direction('hook_throw_pull', s.shot('magic', 110), s.tether(30, 30, 925, 865)),
    R: (s) =>
      s.unit('rapid_cast', s.shot(s.formula('magic', 'RQ1Damage'), 100, 700), s.pop('mimic_sigil', 70, 0, s.formula('magic', 'RQ2Damage'))),
  }),
  katarina: champion(
    'crescent_ink_stilettos',
    'dual_agile',
    'shadow_blade',
    'assassin_shadow',
    'mid',
    {
      Q: (s) => s.unit('card_flick', s.shot('magic'), s.spawn('orb', 80, 2)),
      W: (s) => s.self('place_ground', s.spawn('orb', 80, 2), s.steroid(25, 0, 5000)),
      E: (s) => s.unit('dash_lean', s.dash(725, 'magic', 1)),
      R: (s) => s.self('spin_360', { ...s.zone('magic', 550, s.ticks('Duration'), Math.round(20/s.value('TicksPerSecond')), { range: 1 }), secondaryDamage:s.formula('physical','ADDamageCalc') }),
    },
    { passive: () => takedownRefresh(), signatures: { R: 'katarina_lotus' } }
  ),
  anivia: champion('ecliptic_orrery_staff', 'staff_orb', 'frost_shard', 'control_orb', 'late', {
    Q: (s) =>
      s.direction(
        'rapid_cast',
        s.line('magic', 160),
        s.recast('cast', 40, { kind: 'detonate', radius: 225, damage: s.formula('magic', 'TotalExplosionDamage') }, { minRecastTicks: 3, cooldownMode: 'on_finish', trackMissile: true, autoDetonateOnExpire: true })
      ),
    W: (s) => s.point('place_ground', s.wall(400, 100)),
    E: (s) => s.unit('rapid_cast', s.shot('magic')),
    R: (s) => s.point('channel_aoe_burst', s.zone('magic', 400, 120, 20, { slowBps: 2000 })),
  }),
  cassiopeia: champion('glass_viper_fang', 'staff_orb', 'void_venom', 'control_orb', 'late', {
    Q: (s) => s.point('rapid_cast', s.blast('magic', 150, 850, 8)),
    W: (s) => s.point('place_ground', s.zone('magic', 220, 100, 20, { slowBps: 4000, range: 700, grounding: true })),
    E: (s) => s.unit('rapid_cast', s.shot('magic', 70)),
    R: (s) => s.direction('sweep_wide', s.cone('magic', 825, 80, 4000, 40)),
  }),
  ryze: champion('nautilus_scroll_case', 'staff_orb', 'arcane_beam', 'control_orb', 'late', {
    Q: (s) => s.direction('rapid_cast', s.shot(s.formula('magic', 'QDamageCalc'), 110)),
    W: (s) => s.unit('rapid_cast', s.tether(30), s.cone(s.formula('magic', 'WDamageCalc'), 615, 20, 5000, 30)),
    E: (s) => s.unit('rapid_cast', s.blast(s.formula('magic', 'EDamageCalc'), 350)),
    R: (s) => s.point('summon_raise', s.dash(3000, 'none', 30)),
  }),
  veigar: champion(
    'gilded_codex_prism_staff',
    'staff_orb',
    'void_venom',
    'control_orb',
    'late',
    {
      Q: (s) => s.direction('rapid_cast', s.line('magic', 120)),
      W: (s) => s.point('place_ground', s.blast('magic', 225, 950, 24)),
      E: (s) => s.point('summon_raise', s.zone('none', 390, 60, 1)),
      R: (s) => s.unit('summon_raise', s.shot('magic')),
    },
    { passive: () => takedownRefresh() }
  ),
  fizz: champion('tide_trident', 'katana_side', 'deep_hook', 'assassin_shadow', 'mid', {
    Q: (s) => s.unit('dash_lean', { ...s.dash(s.range, s.formula('physical', 'TotalDamage')), secondaryDamage: s.formula('magic', 'QDamage') }),
    W: (s) => s.self('aa_slash_combo', s.empower(s.formula('magic', 'ActiveDamage'), 80)),
    E: (s) => s.point('high_arc_pounce', s.dash(400), s.blast('magic', 330, 400, 10)),
    R: (s) => s.direction('summon_raise', s.shot('magic', 100), s.blast('magic', 250, 1300, 40, 20)),
  }),
  lissandra: champion('silver_verdict_mirror', 'staff_orb', 'frost_shard', 'control_orb', 'mid', {
    Q: (s) => s.direction('rapid_cast', s.line('magic', 100)),
    W: (s) => s.self('channel_aoe_burst', s.blast('magic', 450, 0), s.tether(25)),
    E: (s) =>
      s.direction(
        'ground_burrow',
        s.line('magic', 125),
        s.spawn('shadow', 26),
        s.recast('deploy', 26, { kind: 'swap', anchor: 'companion' }, { cooldownMode: 'on_finish', trackMissile: true })
      ),
    R: (s) => s.unit('summon_raise', s.zone('magic', 450, 60, 60, { slowBps: 4500 }), s.tether(30)),
  }),
  twisted_fate: champion('twisted_cards', 'staff_orb', 'arcane_beam', 'control_orb', 'mid', {
    Q: (s) => s.direction('card_flick', s.line('magic', 100, 1450)),
    W: (s) => s.self('card_flick', s.empower(s.attackBonus('magic', 'GoldDamage'), 120, 1, { kind: 'stun', durationTicks: 20 })),
    E: (s) => s.unit('card_flick', { ...s.mark('stacked_deck', 4, 80, { kind: 'damage', damage: s.formula('magic', 'BonusDamage') }), attackTrigger:'counter', range: 525,
        passiveAttackSpeedBpsByRank: s.values('AttackSpeedBonus').map(n => Math.round(n * 100)) }),
    R: (s) => s.point('summon_raise', s.ward(1500, 120), s.dash(5500, 'none', 30)),
  }),
  vel_koz: champion(
    'xerath_arc',
    'staff_orb',
    'void_venom',
    'artillery_mage',
    'mid',
    {
      Q: (s) => s.direction('rapid_cast', s.shot('magic', 100)),
      W: (s) => s.direction('sweep_wide', s.line('magic', 170), s.blast(s.formula('magic', 'SecondaryDamage'), 170, 1050, 15)),
      E: (s) => s.point('place_ground', s.blast('magic', 225, 810, 12, 15)),
      R: (s) => s.direction('beam_brace', s.beam('magic', 180)),
    },
    {
      passive: (row) =>
        stackingHit('on_attack', 'organic_deconstruction', innateValue(row, 'MaxStacks'), 20 * innateValue(row, 'Duration'), {
          kind: 'damage',
          damage: innateDamage('true', 35, { abilityPowerBps: 6500 }),
        }),
    }
  ),
  akali: champion('folding_fox_fangs', 'dual_agile', 'shadow_blade', 'assassin_shadow', 'mid', {
    Q: (s) => s.direction('sweep_wide', s.cone('magic', 550, 55, 5000, 10)),
    W: (s) => s.self('stealth_crouch', s.stealth(100, 3000)),
    E: (s) =>
      s.direction(
        'backflip_shot',
        s.shot('magic', 110),
        s.recast('hit', 60, { kind: 'dash_to_mark', dashTicks: 6, damage: s.formula('magic', 'E2DamageCalc') })
      ),
    R: (s) =>
      s.unit(
        'cross_x_slash',
        s.dash(675, 'magic'),
        s.recast('cast', 200, { kind: 'dash_to_mark', dashTicks: 5, damage: s.formula('magic', 'Cast2DamageMin') }, { minRecastTicks: 50 })
      ),
  }),
  swain: champion('brass_ember_astrolabe', 'staff_orb', 'spirit_flame', 'control_orb', 'mid', {
    Q: (s) => s.direction('sweep_wide', s.cone('magic', 725, 50)),
    W: (s) => s.point('place_ground', s.blast('magic', 325, 5500, 30)),
    E: (s) => s.direction('hook_throw_pull', s.hook('magic', 290, 25)),
    R: (s) => s.self('channel_aoe_burst', s.form('demonic_ascension', { durationTicks: 240 }),
      s.zone('magic', 650, 240, 10, { formula: 'DamageCalc', damagePeriod: 'perSecond', followCaster: true })),
  }),
} satisfies LaneDesigns;
