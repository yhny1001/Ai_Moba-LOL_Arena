import { innateDamage, innateValue, on } from './passive-design.js';
import { FrozenSpell, champion } from './spell-design.js';
import type { LaneDesigns } from './spell-design.js';

export const m2Support = {
  blitzcrank: champion(
    'blitz_fists',
    'martial_brawler',
    'lightning_arc',
    'hook_engage',
    'early',
    {
      Q: (s) => s.direction('hook_throw_pull', s.hook('magic', 1050, 15)),
      W: (s) => s.self('dash_lean', s.steroid(100, 3000, 6000)),
      E: (s) => s.self('punch_flurry', s.empower(s.attackBonus('physical', 'TotalDamage'), 100, 1, { kind: 'stun', durationTicks: 20 })),
      R: (s) => s.self('channel_aoe_burst', {
        ...s.cone(s.formula('magic', 'ActiveDamage'), 600, 360), control: { kind: 'silence', durationTicks: 10 },
      }),
    },
    { signatures: { Q: 'blitz_grab', R: 'blitz_static_field' } }
  ),
  nautilus: champion('nautilus_anchor', 'heavy_twohand', 'deep_hook', 'hook_engage', 'early', {
    Q: (s) => s.direction('hook_throw_pull', s.hook('magic', 450, 15)),
    W: (s) => s.self('shield_brace', s.aid('shield', 'ShieldBase', 1, 120), s.empower('magic', 120)),
    E: (s) => s.self('leap_slam', s.cone('magic', 600, 360, 3000, 25)),
    R: (s) => s.unit('summon_raise', s.blast('magic', 200, 825, 12, 20)),
  }),
  braum: champion(
    'braum_door_shield',
    'tower_shield',
    'frost_shard',
    'hook_engage',
    'mid',
    {
      Q: (s) => s.direction('punch_flurry', s.shot('magic', 120)),
      W: (s) => s.unit('high_arc_pounce', s.dash(650)),
      E: (s) => s.direction('shield_brace', s.barrier(300, 60)),
      R: (s) => s.direction('leap_slam', s.line('magic', 220), s.zone('none', 250, 80, 10, { slowBps: 4000 })),
    },
    {
      passive: (row) => ({
        trigger: 'on_attack',
        cooldownTicks: 0,
        effect: {
          kind: 'primitive',
          primitive: new FrozenSpell(row.spells.Q).mark('concussive_blows', 4, 80, { kind: 'stun', durationTicks: 25 }),
        },
      }),
      signatures: { R: 'braum_fissure' },
    }
  ),
  morgana: champion('obsidian_grimoire', 'staff_orb', 'shadow_blade', 'control_orb', 'mid', {
    Q: (s) => s.direction('rapid_cast', s.shot('magic', 140), s.tether(40)),
    W: (s) => s.point('place_ground', s.zone('magic', 275, 100, 10, { damagePeriod: 'perSecond' })),
    E: (s) => s.unit('support_bless', s.aid('shield', 'ShieldStrength', 800, 100, 7000)),
    R: (s) => s.self('channel_aoe_burst', s.cone('magic', 625, 360, 2000, 60), s.tether(30, 60, 625, 625)),
  }),
  leona: champion(
    'leona_sunblade',
    'tower_shield',
    'holy_bloom',
    'hook_engage',
    'early',
    {
      Q: (s) => s.self('shield_brace', s.empower('magic', 120, 1, { kind: 'stun', durationTicks: 20 })),
      W: (s) => s.self('shield_brace', s.blast('magic', 450, 0, 60)),
      E: (s) => s.direction('dash_lean', s.line('magic', 140)),
      R: (s) => s.point('summon_raise', s.blast('magic', 250, 1200, 12), s.mark('solar_flare', 1, 35, { kind: 'stun', durationTicks: 35 })),
    },
    { signatures: { R: 'leona_solar' } }
  ),
  lulu: champion(
    'silver_crescent_bell_staff',
    'staff_orb',
    'spirit_flame',
    'enchanter',
    'mid',
    {
      Q: (s) => s.direction('card_flick', s.line('magic', 100)),
      W: (s) => s.unit('rapid_cast', { ...s.tether(24), controlKind: 'polymorph' }, s.steroid(60, 2500, 3000)),
      E: (s) => s.unit('support_bless', s.aid('shield', 'BaseShield', 650, 50, 5000), s.blast(s.formula('magic', 'TotalDamage'), 1, 650)),
      R: (s) => s.unit('support_bless', s.aid('shield', 'BonusHealth', 900, 140), s.blast('none', 400, 900, 1, 20)),
    },
    {
      passive: (row) =>
        on('on_attack', {
          kind: 'damage',
          damage: innateDamage('magic', 5 * innateValue(row, 'NumberOfBolts'), {
            abilityPowerBps: Math.round(10000 * innateValue(row, 'APRatioPerHit') * innateValue(row, 'NumberOfBolts')),
          }),
        }),
    }
  ),
  nami: champion('pearl_tide_divining_rod', 'staff_orb', 'holy_bloom', 'enchanter', 'early', {
    Q: (s) => s.point('place_ground', s.blast('magic', 200, 875, 16, 30)),
    W: (s) => s.unit('support_bless', s.aid('heal', 'BaseHeal', 725, 0, 4000), s.blast('magic', 150)),
    E: (s) => s.unit('support_bless', s.empower('magic', 120, 3, { kind: 'slow', durationTicks: 20, slowBps: 1500 })),
    R: (s) => s.direction('sweep_wide', s.line('magic', 500)),
  }),
  alistar: champion('malphite_gauntlets', 'martial_brawler', 'stone_quake', 'hook_engage', 'early', {
    Q: (s) => s.self('leap_slam', s.blast('magic', 375, 0, 1, 20)),
    W: (s) => s.unit('headbutt_ram', s.dash(650), s.kick('magic', s.value('KnockBackDistance'), 0, s.ticks('KnockUpDuration'))),
    E: (s) =>
      s.self('channel_aoe_burst', s.zone('magic', 350, 100, 10, { formula: 'TotalDamage', damagePeriod: 'total', followCaster: true }),
        s.empower(s.formula('magic', 'AttackBonusDamage'), 100, 1, { kind: 'stun', durationTicks: 20 })),
    R: (s) => s.self('shield_brace', s.form('unbreakable_will', { durationTicks: 140 })),
  }),
} satisfies LaneDesigns;
