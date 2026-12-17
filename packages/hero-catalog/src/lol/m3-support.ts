import { geometry } from './snapshot-builder.js';
import { innateDamage, innateValue, on } from './passive-design.js';
import { champion } from './spell-design.js';
import type { LaneDesigns } from './spell-design.js';

export const m3Support = {
  rakan: champion(
    'lee_sin_wraps',
    'martial_brawler',
    'spirit_flame',
    'hook_engage',
    'mid',
    {
      Q: (s) => s.direction('card_flick', s.shot('magic', 130)),
      W: (s) => s.point('high_arc_pounce', s.charge('magic', 600, 250, 20)),
      E: (s) => s.unit('dash_lean', s.dash(650), s.aid('shield', 'BaseShield', 650, 60, 7000)),
      R: (s) => s.self('dash_lean', s.steroid(80, 0, 7500), s.cone('magic', 150, 360, 7500, 20)),
    },
    {
      passive: () =>
        on(
          'periodic',
          {
            kind: 'primitive',
            primitive: {
              ...geometry,
              id: 'P17',
              kind: 'ALLY_HEAL_SHIELD',
              mode: 'shield',
              radius: 1,
              base: 30,
              perRank: 0,
              abilityPowerBps: 9500,
              durationTicks: 800,
            },
          },
          800
        ),
    }
  ),
  soraka: champion('silver_crescent_bell_staff', 'staff_orb', 'holy_bloom', 'enchanter', 'late', {
    Q: (s) => s.point('place_ground', s.blast('magic', 235, 810, 10)),
    W: (s) => s.unit('support_bless', s.aid('heal', 'BaseHeal', 550, 0, 6500)),
    E: (s) => s.point('place_ground', s.zone('magic', 260, 30, 30, { range: 925, grounding: true }), s.tether(20, 30)),
    R: (s) => s.self('support_bless', s.aid('heal', 'BaseHeal', 25000, 0, 5000)),
  }),
  janna: champion('pearl_tide_divining_rod', 'staff_orb', 'wind_steel', 'enchanter', 'late', {
    Q: (s) => s.direction('sweep_wide', s.snipe('magic', 1100, 1750, 60), s.line(s.formula('magic', 'MaxDamage'), 100, 1750)),
    W: (s) => s.unit('rapid_cast', s.shot('magic', 100, 550)),
    E: (s) => s.unit('support_bless', s.aid('shield', 'BaseShield', 800, 80, 5500)),
    R: (s) =>
      s.self(
        'sweep_wide',
        { ...s.cone('none', 725, 360), control: { kind: 'knockback', distance: 875, durationTicks: 10 } },
        s.aid('heal', 'HealBasePerSecond', 700, 0, 5000)
      ),
  }),
  sona: champion('beacon_pitchfork_lyre', 'staff_orb', 'holy_bloom', 'enchanter', 'late', {
    Q: (s) => s.self('rapid_cast', s.blast('magic', 825, 0), s.empower(s.formula('magic', 'TotalOnHitDamage'), 100)),
    W: (s) => s.self('support_bless', s.aid('heal', 'BaseHeal', 1000, 0, 3000), s.aid('shield', 'BaseShield', 400, 30, 2500)),
    E: (s) => s.self('support_bless', s.steroid(60, 0, 2000)),
    R: (s) => s.direction('sweep_wide', s.line('magic', 200), s.tether(30)),
  }),
  karma: champion('folding_rune_compass', 'staff_orb', 'spirit_flame', 'enchanter', 'early', {
    Q: (s) => s.direction('rapid_cast', s.shot('magic', 140)),
    W: (s) => s.unit('hook_throw_pull', s.shot('magic'), s.tether(32, 40, 675, 825)),
    E: (s) => s.unit('support_bless', s.aid('shield', 'BaseShield', 800, 50, 6000), s.steroid(40, 0, 4000)),
    R: (s) => s.self('summon_raise', s.form('mantra', { durationTicks: 160 })),
  }),
  bard: champion(
    'bronze_temple_bell',
    'staff_orb',
    'spirit_flame',
    'enchanter',
    'balanced',
    {
      Q: (s) => s.direction('card_flick', s.line('magic', 120, 950), s.tether(20, 1, 950)),
      W: (s) => s.point('place_ground', s.aid('heal', 'MinimumHeal', 800, 0, 4000)),
      E: (s) => s.point('dash_lean', s.dash(900)),
      R: (s) =>
        s.point('place_ground', s.blast('none', 350, 3400, 15), s.mark('tempered_fate', 1, 50, { kind: 'stun', durationTicks: 50 })),
    },
    {
      passive: (row) =>
        on(
          'on_attack',
          {
            kind: 'damage',
            damage: innateDamage('magic', innateValue(row, 'BaseMeepDamage'), {
              abilityPowerBps: Math.round(10000 * innateValue(row, 'MeepAPRatio')),
            }),
          },
          20 * innateValue(row, 'BaseMeepSpawnCD')
        ),
    }
  ),
  rell: champion('celestial_buttress_lance', 'tower_shield', 'clockwork_tech', 'hook_engage', 'mid', {
    Q: (s) => s.direction('sweep_wide', s.line('magic', 150), s.tether(13)),
    W: (s) => s.point('leap_slam', s.charge('magic', 450, 250, 8), s.aid('shield', 'ShieldBase', 1, 60)),
    E: (s) => s.self('dash_lean', s.steroid(60, 0, 2500), s.empower(s.formula('magic', 'MaxHealthDamageCalc'), 60)),
    R: (s) =>
      s.self(
        'channel_aoe_burst',
        s.pull('none', 425, 10),
        s.zone('magic', 375, 40, 20, { formula: 'TotalDamage', damagePeriod: 'total', followCaster: true })
      ),
  }),
  renata_glasc: champion('matrix_wrench_shoulder_turret', 'staff_orb', 'void_venom', 'enchanter', 'late', {
    Q: (s) => s.direction('hook_throw_pull', s.hook('magic', 250, 20)),
    W: (s) => s.unit('support_bless', s.steroid(100, 1000, 1000)),
    E: (s) => s.direction('shoulder_cannon', s.line('magic', 160), s.aid('shield', 'ShieldValue', 800, 60, 5000)),
    R: (s) => s.direction('sweep_wide', s.line('none', 500), s.tether(25)),
  }),
  milio: champion('painted_lantern_brush', 'staff_orb', 'flame_burst', 'enchanter', 'late', {
    Q: (s) => s.direction('roundhouse_kick', s.shot(s.formula('magic', 'Damage'), 120)),
    W: (s) => s.point('support_bless', { ...s.aid('heal', 'TotalHealingOverTime', s.value('Radius'), s.ticks('ZoneDuration'), 'HealingOverTime'), range: 650 }),
    E: (s) => s.unit('support_bless', s.aid('shield', 'ShieldBase', s.range, s.ticks('MoveSpeedDuration'), 'ShieldCalc')),
    R: (s) => s.self('support_bless', s.aid('heal', 'HealBase', s.range, 0, 'HealCalc')),
  }, { instantHookSlots: ['R'] }),
  zyra: champion('jade_branch_sword', 'staff_orb', 'void_venom', 'control_orb', 'mid', {
    Q: (s) => s.point('summon_raise', s.blast('magic', 240, 800, 12)),
    W: (s) => s.point('place_ground', s.spawn('turret', s.ticks('SeedDuration'), 8)),
    E: (s) => s.direction('hook_throw_pull', s.line('magic', 140), s.tether(20)),
    R: (s) => s.point('summon_raise', s.blast('magic', 500, 700, 40, 20)),
  }),
  seraphine: champion('opal_window_harp', 'staff_orb', 'holy_bloom', 'enchanter', 'late', {
    Q: (s) => s.point('rapid_cast', s.blast('magic', 350, 900, 8)),
    W: (s) => s.self('support_bless', s.aid('shield', 'ShieldStrength', 800, 50, 2000)),
    E: (s) => s.direction('sweep_wide', s.line('magic', 160), s.tether(22)),
    R: (s) => s.direction('sweep_wide', s.line('magic', 320, 1200), s.tether(25, 1, 1200)),
  }),
} satisfies LaneDesigns;
