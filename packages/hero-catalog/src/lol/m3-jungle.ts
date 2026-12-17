import { innateDamage, innateValue, stackingHit } from './passive-design.js';
import { champion } from './spell-design.js';
import type { LaneDesigns } from './spell-design.js';

export const m3Jungle = {
  sejuani: champion('frost_post_halberd', 'tower_shield', 'frost_shard', 'hook_engage', 'mid', {
    Q: (s) => s.point('headbutt_ram', s.charge('magic', 650, 150, 10)),
    W: (s) => s.direction('sweep_wide', s.cone('physical', 450, 80), s.line(s.formula('physical', 'SecondHitDamageTooltip'), 150)),
    E: (s) => s.unit('rapid_cast', s.shot('magic'), s.mark('permafrost', 1, 20, { kind: 'stun', durationTicks: 20 })),
    R: (s) => s.direction('boomerang_throw', s.shot('magic', 160),
      s.zone('magic', 400, 40, 40, { formula: 'TotalDamageTooltip', slowBps: 3000 })),
  }),
  hecarim: champion('nasus_halberd', 'heavy_twohand', 'spirit_flame', 'diver', 'mid', {
    Q: (s) => s.self('spin_360', s.blast('physical', 350, 0)),
    W: (s) => s.self('channel_aoe_burst', s.zone('magic', 525, 80, 20, { damagePeriod: 'total', followCaster: true })),
    E: (s) => s.self('headbutt_ram', s.steroid(80, 0, 2500), s.empower('physical', 80)),
    R: (s) => s.point('unstoppable_ram', s.charge('magic', 1000, 315, 15)),
  }),
  nidalee: champion('xin_spear', 'long_rifle', 'spirit_flame', 'poke_adc', 'early', {
    Q: (s) => s.direction('aa_shoot_recoil', s.shot('magic', 80)),
    W: (s) => s.point('place_ground', s.spawn('trap', s.ticks('TrapLifetime'), 4)),
    E: (s) => s.unit('support_bless', s.aid('heal', 'BaseHeal', 900, 0, 3500), s.steroid(140, Math.round(s.value('BonusAS') * 10000))),
    R: (s) => s.self('high_arc_pounce', s.form('cougar', { attackRange: 125 })),
  }),
  kayn: champion('reaper_scythe', 'heavy_twohand', 'shadow_blade', 'assassin_shadow', 'mid', {
    Q: (s) => s.point('spin_360', s.dash(350, 'physical'), s.blast('physical', 300, 350, 5)),
    W: (s) => s.direction('slash_heavy', s.cone('physical', 700, 40, 9000, 30)),
    E: (s) => s.point('stealth_crouch', s.dash(400), s.aid('heal', 'HealAmount', 1, 0)),
    R: (s) => s.unit('cross_x_slash', s.dash(550), s.blast('physical', 100, 550, 20)),
  }),
  rek_sai: champion('khazix_claws', 'martial_brawler', 'void_venom', 'diver', 'early', {
    Q: (s) => s.self('aa_slash_combo', s.empower('physical', 60, 3)),
    W: (s) => s.self('ground_burrow', s.form('burrowed'), s.blast('none', 220, 0, 1, 20)),
    E: (s) => s.unit('cross_x_slash', s.cone('physical', 250, 60)),
    R: (s) => s.unit('high_arc_pounce', s.dash(1500, 'physical', 10)),
  }),
  skarner: champion('chain_ballast_anchor', 'martial_brawler', 'stone_quake', 'hook_engage', 'mid', {
    Q: (s) => s.self('punch_flurry', s.empower('physical', 100, 3)),
    W: (s) => s.self('shield_brace', s.cone('magic', 700, 360, 2000, 20)),
    E: (s) => s.point('headbutt_ram', s.charge('physical', 1700, 160, 22)),
    R: (s) => s.direction('suplex_slam', { ...s.pull('magic', 625, 0), control: { kind: 'suppress', durationTicks: 30 } }),
  }),
  kindred: champion('crane_wing_scout_bow', 'long_rifle', 'spirit_flame', 'hyper_adc', 'late', {
    Q: (s) => s.point('tumble_roll', s.dash(340), s.blast('physical', 500, 340, 5)),
    W: (s) => {
      const zone = s.zone('magic', 560, 170, 20);
      return s.point('summon_raise', s.spawn('pet', 170), { ...zone, damage: { ...zone.damage,
        targetCurrentHealthBpsByRank: s.formula('magic', 'PercentWolfDamage').targetCurrentHealthBpsByRank,
        statProducts: s.formula('magic', 'PercentWolfDamage').statProducts,
      } });
    },
    E: (s) =>
      s.unit(
        'aa_shoot_recoil',
        { ...s.mark('mounting_dread', 3, 80, {
          kind: 'damage',
          damage: {
            ...s.formula('physical', 'BaseBiteDamage'),
            targetMissingHealthBpsByRank: s.formula('physical', 'PercentBiteDamage').targetMissingHealthBpsByRank,
            statProducts: s.formula('physical', 'PercentBiteDamage').statProducts,
          },
        }), attackTrigger:'marked' }
      ),
    R: (s) => s.self('support_bless', s.aid('heal', 'HealFlat', 530, 0)),
  }),
  elise: champion('khazix_claws', 'dual_agile', 'void_venom', 'diver', 'early', {
    Q: (s) => s.unit('rapid_cast', s.shot(s.formula('magic', 'BaseDamage+HumanPercentHealth'))),
    W: (s) => s.point('summon_raise', s.spawn('pet', 60), s.blast('magic', 200, 950, 12)),
    E: (s) => s.direction('rapid_cast', s.shot('none', 110), s.tether(32)),
    R: (s) => s.self('ground_burrow', s.form('spider', { attackRange: 125 }), s.spawn('pet', 1200, 3)),
  }),
  lillia: champion('heron_reed_censer', 'staff_orb', 'spirit_flame', 'skirmisher_wind', 'mid', {
    Q: (s) => s.self('spin_360', s.ring('magic', 485, 225, 10000), s.ring(s.formula('true', 'BonusTrueDamage'), 485, 225, 0)),
    W: (s) => s.point('leap_slam', s.blast('magic', 250, 500, 12)),
    E: (s) => s.direction('boomerang_throw', s.shot('magic', 140, 25000)),
    R: (s) => s.unit('support_bless', s.tether(50, 30, 1600), s.blast('magic', 100, 1600, 30)),
  }),
  diana: champion(
    'salt_flint_khopesh',
    'katana_side',
    'spirit_flame',
    'diver',
    'mid',
    {
      Q: (s) => s.direction('boomerang_throw', s.line('magic', 120)),
      W: (s) => s.self('shield_brace', s.aid('shield', 'ShieldBase', 1, 100, 3000), s.blast('magic', 200, 0)),
      E: (s) => s.unit('dash_lean', s.dash(825, 'magic')),
      R: (s) => s.self('channel_aoe_burst', s.pull('none', 475, 12), s.blast('magic', 475, 0, 20)),
    },
    {
      passive: (row) =>
        stackingHit('on_attack', 'moonsilver_blade', innateValue(row, 'AttackCount'), 20 * innateValue(row, 'BuffDuration'), {
          kind: 'damage',
          damage: innateDamage('magic', 20, { abilityPowerBps: Math.round(10000 * innateValue(row, 'APRatio')) }),
        }),
    }
  ),
  zac: champion('malphite_gauntlets', 'martial_brawler', 'void_venom', 'hook_engage', 'mid', {
    Q: (s) => s.direction('hook_throw_pull', s.hook('magic', 400, 10)),
    W: (s) => s.self('punch_flurry', s.blast(s.formula('magic', 'BaseDamage+DisplayPercentDamage'), 350, 0)),
    E: (s) => s.point('high_arc_pounce', s.charge('magic', 1200, 265, 20)),
    R: (s) => s.self('leap_slam', { ...s.cone('magic', 300, 360), control: { kind: 'knockback', durationTicks: 20, distance: 300 } }),
  }),
  ekko: champion(
    'spectral_hourglass_wand',
    'katana_side',
    'clockwork_tech',
    'assassin_shadow',
    'mid',
    {
      Q: (s) => s.direction('boomerang_throw', s.line('magic', 120)),
      // MissingHealthPercent is a permanent on-hit against enemies below BelowHealthThreshold.
      W: (s) => s.point('place_ground', s.zone('none', s.value('AoERadius'), s.ticks('SlowZoneDuration'), 10, { slowBps: s.value('SlowPercent')*100 }), { ...s.aid('shield', 'ShieldBase', 1, 40), numberKey:'TotalShield' }),
      E: (s) => s.point('tumble_roll', s.dash(325), s.empower('magic', 60)),
      R: (s) => s.point('dash_lean', s.dash(850), s.blast('magic', 375, 850, 5), s.aid('heal', 'FlatHeal', 1, 0, 6000)),
    },
    {
      passive: () =>
        stackingHit('on_hit', 'z_drive_resonance', 3, 80, { kind: 'damage', damage: innateDamage('magic', 30, { abilityPowerBps: 8000 }) }),
    }
  ),
  volibear: champion('malphite_gauntlets', 'martial_brawler', 'lightning_arc', 'juggernaut', 'early', {
    Q: (s) => s.self('headbutt_ram', s.steroid(80, 0, 1600),
      s.empower(s.attackBonus('physical', 'CalculatedDamage'), 80, 1, { kind: 'stun', durationTicks: 20 })),
    W: (s) => s.unit('punch_flurry', s.shot(s.formula('physical', 'TotalDamage'))),
    E: (s) => s.point('summon_raise', s.blast('magic', 325, 1200, 40)),
    R: (s) =>
      s.point(
        'leap_slam',
        s.charge(s.formula('physical', 'SweetSpotDamageTooltip'), 550, 300, 1),
        s.form('stormbringer', { durationTicks: 240, attackRange: 200 })
      ),
  }),
} satisfies LaneDesigns;
