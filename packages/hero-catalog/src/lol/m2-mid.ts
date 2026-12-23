import { innateDamage, innateValue, on } from './passive-design.js';
import { champion } from './spell-design.js';
import { geometry } from './snapshot-builder.js';
import type { LaneDesigns } from './spell-design.js';

export const m2Mid = {
  ahri: champion(
    'ahri_orb',
    'staff_orb',
    'spirit_flame',
    'assassin_shadow',
    'mid',
    {
      Q: (s) => s.direction('card_flick', s.line('magic', 100)),
      W: (s) => s.self('rapid_cast', { ...s.shot('magic', 32, s.value('BonusAcquisitionRange')),
        projectileSpeed: 105 }, s.steroid(s.ticks('MovementSpeedDuration'), 0, s.bps('MovementSpeed'))),
      E: (s) => s.direction('card_flick', s.shot('magic', 120)),
      R: (s) => s.point('dash_lean', s.dash(500), s.blast('magic', 600, 0, 8)),
    },
    {
      passive: () => ({
        trigger: 'on_takedown',
        cooldownTicks: 0,
        effect: {
          kind: 'primitive',
          primitive: {
            ...geometry,
            id: 'P17',
            kind: 'ALLY_HEAL_SHIELD',
            mode: 'heal',
            radius: 1,
            base: 75,
            perRank: 0,
            abilityPowerBps: 3000,
            durationTicks: 0,
          },
        },
      }),
      signatures: { R: 'ahri_spirit' },
    }
  ),
  syndra: champion('syndra_crown', 'staff_orb', 'void_venom', 'control_orb', 'late', {
    Q: (s) => ({ ...s.point('rapid_cast', s.spawn('orb', 120, 7), s.blast('magic', 210, 800, 12)), castWhileMoving: true }),
    W: (s) => ({ ...s.point('rapid_cast', s.blast('magic', 225)), castWhileMoving: true, recastWindowTicks: 100 }),
    E: (s) => s.direction('sweep_wide', { ...s.cone('magic', 650, s.value('ConeAngle')), control: { kind: 'knockback', distance: 400, durationTicks: 8 } }),
    R: (s) => s.unit('summon_raise', s.shot('magic', 75)),
  }),
  annie: champion(
    'brass_ember_astrolabe',
    'staff_orb',
    'flame_burst',
    'control_orb',
    'mid',
    {
      Q: (s) => s.unit('rapid_cast', s.shot('magic')),
      W: (s) => s.direction('sweep_wide', s.cone('magic', 600, 50)),
      E: (s) => s.unit('support_bless', s.aid('shield', 'ShieldAmount', s.range, s.ticks('ShieldDuration'), 'ShieldBlockTotal')),
      R: (s) => s.point('summon_raise', s.spawn('pet', s.ticks('TibbersLifetime')), s.blast('magic', 250)),
    },
    { signatures: { R: 'annie_tibbers' } }
  ),
  xerath: champion(
    'xerath_arc',
    'staff_orb',
    'arcane_beam',
    'artillery_mage',
    'late',
    {
      Q: (s) => s.direction('beam_brace', s.snipe('magic', 750, 1450, 30)),
      W: (s) => s.point('place_ground', s.blast('magic', 275, 1000, 10)),
      E: (s) => s.direction('rapid_cast', s.shot('magic', 120), s.tether(15)),
      R: (s) => s.point('beam_brace', s.blast('magic', 200, 5000, 14)),
    },
    { signatures: { R: 'xerath_barrage' } }
  ),
  viktor: champion('orianna_scepter', 'staff_orb', 'clockwork_tech', 'control_orb', 'late', {
    Q: (s) => s.unit('rapid_cast', s.shot('magic'), s.empower(s.attackBonus('magic', 'AttackTotalDMG'), 50)),
    W: (s) => s.point('place_ground', s.zone('none', 300, 80, 10, { slowBps: 3300 })),
    E: (s) => s.direction('beam_brace', s.line('magic', 100, 1225)),
    R: (s) => s.point('summon_raise', s.blast('magic', 325), s.zone('magic', 325, 130, 20, { formula: 'SubsequentBurstDamage' })),
  }),
  talon: champion('talon_armblade', 'dual_agile', 'shadow_blade', 'assassin_shadow', 'early', {
    Q: (s) => s.unit('dash_lean', s.dash(575, 'physical')),
    W: (s) =>
      s.direction('boomerang_throw', s.cone('physical', 650, 60, 4000, 20), s.line(s.formula('physical', 'TotalReturnDamage'), 150)),
    E: (s) => ({ ...s.point('dash_lean', s.dash(s.value('WallJumpDistance'))), cooldownTicksByRank: s.ticksByRank('DisplayCD') }),
    R: (s) => s.self('stealth_crouch', s.blast('physical', 550, 0), s.stealth(50, 4000, 'physical')),
  }),
  galio: champion(
    'malphite_gauntlets',
    'martial_brawler',
    'stone_quake',
    'hook_engage',
    'mid',
    {
      Q: (s) => s.point('sweep_wide', { ...s.line(s.formula('magic', 'QMissileDamage'), 120), projectileSpeed: 70, castDelayTicks: 5 },
        s.zone('magic', 175, s.ticks('SuperQDuration'), 10, { formula: 'PercentSuperQDamageTT', damagePeriod: 'total' })),
      W: (s) => s.self('shield_brace',
        { ...s.cone('magic', 400, 360), control: { kind: 'taunt', durationTicks: 30 } }, s.pull('none', 400, 0)),
      E: (s) => s.direction('punch_flurry', s.charge('magic', 650, 160, 15)),
      R: (s) => s.unit('sky_ascend_drop', s.arrival(650, 1, 15), s.blast(s.formula('magic', 'TotalDamage'), 650, 4000, 1)),
    },
    {
      passive: (row) =>
        on(
          'on_attack',
          { kind: 'damage', damage: innateDamage('magic', 15, { abilityPowerBps: 4000 }) },
          20 * innateValue(row, 'PassiveCooldown')
        ),
      signatures: { R: 'galio_arrival' },
    }
  ),
} satisfies LaneDesigns;
