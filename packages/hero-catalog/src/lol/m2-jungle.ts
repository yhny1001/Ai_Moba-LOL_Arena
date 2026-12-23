import { innateValue, on } from './passive-design.js';
import { champion } from './spell-design.js';
import type { LaneDesigns } from './spell-design.js';

export const m2Jungle = {
  jarvan_iv: champion(
    'jarvan_lance',
    'heavy_twohand',
    'martial_ki',
    'diver',
    'early',
    {
      Q: (s) => s.direction('sweep_wide', s.line('physical', 140)),
      W: (s) => s.self('shield_brace', s.cone('none', 625, 360, 1500, 40), s.aid('shield', 0, 1, 80)),
      E: (s) => s.point('place_ground', s.blast('magic', 175), s.ward(600, 160)),
      R: (s) => s.unit('leap_slam', { ...s.dash(s.range, 'physical'), dashTicks: 7 }, { ...s.wall(700, Math.round(20 * s.value('WallDuration')), 190), ringOnLanding:true }),
    },
    { signatures: { R: 'jarvan_cataclysm' } }
  ),
  vi: champion(
    'vi_hex_gauntlets',
    'martial_brawler',
    'clockwork_tech',
    'diver',
    'mid',
    {
      Q: (s) => s.direction('punch_flurry', {...s.snipe('physical', s.value('MinDashRange'), 725, 25, Math.round(s.value('MaxDamageMult') * 10000)),
          selfSlowBps: s.value('SelfSlow')*100, maxHoldTicks: 80 },
        s.charge(s.formula('physical', 'MaxDamageTooltip'), 725, 95, 15)),
      W: (s) => s.unit('punch_flurry', { ...s.mark('denting_blows', 3, 80,
        { kind: 'damage', damage: {...s.formula('physical', 'TotalDamageTooltip'),monsterCapByRank:s.values('MonsterDamageCap')} }), attackTrigger:'always', spellStacks:['Q'], range: 125 }),
      E: (s) => s.self('punch_flurry', s.empower(s.attackBonus('physical', 'TotalDamageTooltip'), 120)),
      R: (s) => s.unit('unstoppable_ram', s.charge('physical', 800, 180, 26)),
    },
    {
      passive: (row) =>
        on(
          'on_hit',
          {
            kind: 'heal_or_shield',
            mode: 'shield',
            amount: Math.round(row.stats.hp * 0.1),
            durationTicks: 20 * innateValue(row, 'ShieldDuration'),
          },
          320
        ),
    }
  ),
  amumu: champion(
    'lee_sin_wraps',
    'martial_brawler',
    'spirit_flame',
    'hook_engage',
    'mid',
    {
      Q: (s) => s.direction('hook_throw_pull', s.shot('magic')),
      W: (s) => s.self('channel_aoe_burst', s.zone('magic', 350, 60, 10, { damagePeriod: 'perSecond', followCaster: true })),
      E: (s) => s.self('spin_360', s.blast('magic', 350, 0)),
      R: (s) => s.self('channel_aoe_burst', { ...s.blast('magic', 550, 0), control: { kind: 'stun', durationTicks: s.ticks('RDuration') } }),
    },
    { signatures: { R: 'amumu_curse' } }
  ),
  gragas: champion(
    'gragas_cask',
    'heavy_twohand',
    'stone_quake',
    'diver',
    'mid',
    {
      Q: (s) =>
        s.point(
          'place_ground',
          s.zone('none', 250, 80, 20),
          s.recast('cast', 100, { kind: 'detonate', radius: 250, damage: s.formula('magic', 'MinDamage') }, { cooldownMode: 'on_finish', autoDetonateOnExpire: true })
        ),
      W: (s) => s.self('shield_brace', s.empower({
        ...s.formula('magic', 'TotalDamage'), targetMaxHealthBpsByRank: s.formula('magic', 'MaxHPPercentDamage').targetMaxHealthBpsByRank,
      }, 100)),
      E: (s) => s.point('headbutt_ram', s.charge('magic', 600, 180, 20)),
      R: (s) => s.point('boomerang_throw', s.blast('magic', 400), s.kick('none', s.value('KnockbackDistance'))),
    },
    {
      passive: (row) =>
        on(
          'on_cast',
          { kind: 'heal_or_shield', mode: 'heal', amount: Math.round(row.stats.hp * innateValue(row, 'HealRatio')), durationTicks: 0 },
          20 * innateValue(row, 'Level1Value')
        ),
    }
  ),
  kha_zix: champion('khazix_claws', 'dual_agile', 'void_venom', 'assassin_shadow', 'mid', {
    Q: (s) => s.unit('cross_x_slash', s.cone('physical', 325, 45)),
    W: (s) => s.direction('aa_shoot_recoil', s.shot('physical', 140), s.aid('heal', 'BaseHeal', 1, 0, 5000)),
    E: (s) => s.point('high_arc_pounce', s.dash(700), s.blast('physical', 300, 700, 6)),
    R: (s) => s.self('stealth_crouch', s.stealth(25, 4000)),
  }),
  xin_zhao: champion('xin_spear', 'heavy_twohand', 'martial_ki', 'diver', 'early', {
    Q: (s) => s.self('aa_slash_combo', s.empower('physical', 100, 3)),
    W: (s) => s.direction('sweep_wide', s.cone('physical', 450, 90), s.line(s.formula('physical', 'ThrustDamage'), 90)),
    E: (s) => s.unit('dash_lean', s.dash(650, 'magic'), s.steroid(100, 4000)),
    R: (s) =>
      s.self(
        'spin_360',
        { ...s.cone('physical', 500, 360), control: { kind: 'knockback', distance: 700, durationTicks: 15 } },
        s.barrier(2*s.value('MissileDefenseRadius'), s.ticks('MissileDefenseBaseDuration'))
      ),
  }),
  wukong: champion('wukong_staff', 'heavy_twohand', 'martial_ki', 'diver', 'mid', {
    Q: (s) => s.self('slash_heavy', s.empower('physical', 120)),
    W: (s) => s.point('stealth_crouch', s.spawn('shadow', 80), s.dash(275), s.stealth(20)),
    E: (s) => s.unit('dash_lean', s.dash(650, 'magic'), s.steroid(100, 4000)),
    R: (s) =>
      s.self(
        'spin_360',
        s.blast('none', 315, 0, 1, 12),
        s.zone('physical', 315, 40, 20, { damagePeriod: 'total', followCaster: true })
      ),
  }),
  graves: champion('graves_shotgun', 'heavy_cannon', 'gunpowder_shot', 'poke_adc', 'mid', {
    Q: (s) =>
      s.direction('shoulder_cannon', { ...s.line('physical', 140), canPierceTerrain: false },
        s.blast(s.formula('physical', 'TotalDetonationDamage'), 200, s.range, 20)),
    W: (s) => s.point('place_ground', s.blast('magic', s.value('SmokeRadius')),
      s.zone('none', s.value('SmokeRadius'), s.ticks('SmokeDuration'), 10)),
    E: (s) => s.point('dash_lean', s.dash(s.value('DashMaxDistance'))),
    R: (s) => s.direction('shoulder_cannon', s.line('physical', 160), s.vault(s.formula('physical', 'FalloffDamage'), s.value('RKnockbackDistance'))),
  }),
} satisfies LaneDesigns;
