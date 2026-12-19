import { innateDamage, innateValue, on, stackingHit } from './passive-design.js';
import { takedownRefresh, champion, FrozenSpell } from './spell-design.js';
import type { LaneDesigns } from './spell-design.js';

export const m2Bot = {
  ezreal: champion(
    'ezreal_gauntlet',
    'dual_agile',
    'arcane_beam',
    'poke_adc',
    'mid',
    {
      Q: (s) => s.direction('aa_shoot_recoil', s.shot('physical', 120)),
      W: (s) => s.direction('card_flick', { ...s.line('magic', 160), heroesOnly: true }),
      E: (s) => s.point('dash_lean', s.dash(475), s.blast('magic', 150, 750, 5)),
      R: (s) => s.direction('beam_brace', s.beam('magic', 320)),
    },
    { signatures: { R: 'ezreal_barrage' } }
  ),
  ashe: champion(
    'ashe_frostbow',
    'long_rifle',
    'frost_shard',
    'poke_adc',
    'balanced',
    {
      Q: (s) => s.self('aa_shoot_recoil', s.steroid(s.ticks('BuffDuration'), Math.round(s.value('BonusAS') * 100), 0,
        { attackSpeedBpsByRank: s.values('BonusAS').map(percent => Math.round(percent * 100)),
          onHitDamage: s.attackBonus('physical', 'EmpoweredDamage') })),
      W: (s) => s.direction('sweep_wide', s.cone('physical', 1200, 57, 2000, 40)),
      E: (s) => s.point('aa_shoot_recoil', s.ward(1000, 100)),
      R: (s) => s.direction('aa_shoot_recoil', { ...s.line('magic', 260), heroesOnly: true }),
    },
    { signatures: { R: 'ashe_arrow' } }
  ),
  jinx: champion(
    'jinx_powpow',
    'heavy_cannon',
    'gunpowder_shot',
    'hyper_adc',
    'late',
    {
      Q: (s) =>
        s.self('shoulder_cannon', s.form('fishbones', { attackRange: 625, transformGear: { id: 'jinx_fishbones', scaleBps: 10000 } })),
      W: (s) => s.direction('aa_shoot_recoil', s.shot('physical', 100)),
      E: (s) => s.point('place_ground', s.spawn('trap', s.ticks('GrenadeDuration'), 3)),
      R: (s) => s.direction('shoulder_cannon', { ...s.line(s.formula('physical', 'DamageMax+PercentDamage'), 280), heroesOnly: true }),
    },
    { passive: () => takedownRefresh(120), signatures: { R: 'jinx_rocket' } }
  ),
  lucian: champion(
    'lucian_pistols',
    'dual_agile',
    'holy_bloom',
    'poke_adc',
    'early',
    {
      Q: (s) => s.unit('beam_brace', s.line('physical', 100, 1000)),
      W: (s) => s.direction('aa_shoot_recoil', s.shot('magic', 110)),
      E: (s) => s.point('dash_lean', s.dash(445)),
      R: (s) => ({
        ...s.direction('dual_barrage', ...s.barrage(s.shot('physical', 110), s.value('NumShots'), s.value('Duration'))),
        castWhileMoving: true,
      }),
    },
    {
      passive: (row) =>
        on('on_cast', {
          kind: 'primitive',
          primitive: new FrozenSpell(row.spells.Q).empower(
            innateDamage('physical', 0, { attackDamageBps: 5000 }),
            20 * innateValue(row, 'PassiveDuration')
          ),
        }),
      signatures: { R: 'lucian_culling' },
    }
  ),
  kai_sa: champion(
    'vayne_crossbow',
    'dual_agile',
    'void_venom',
    'hyper_adc',
    'late',
    {
      Q: (s) => s.self('dual_barrage', s.blast('physical', 600, 0)),
      W: (s) => s.direction('beam_brace', s.shot('magic', 200)),
      E: (s) => s.self('dash_lean', s.steroid(80, 4000, 3500)),
      R: (s) => s.point('dash_lean', s.dash(2000), s.aid('shield', 'RBaseValue', 1, 40)),
    },
    {
      passive: (row) =>
        stackingHit('on_attack', 'plasma', innateValue(row, 'PMaxStacks') + 1, 20 * innateValue(row, 'PDuration'), {
          kind: 'damage',
          damage: innateDamage('magic', 0, { missingHealthDamageBps: Math.round(10000 * innateValue(row, 'PExecuteRatio')) }),
        }),
    }
  ),
  jhin: champion(
    'jhin_whisper',
    'long_rifle',
    'gunpowder_shot',
    'poke_adc',
    'late',
    {
      Q: (s) => s.unit('card_flick', s.blast('physical', 200)),
      W: (s) => s.direction('beam_brace', s.line('physical', 80), s.tether(25)),
      E: (s) => s.point('place_ground', s.spawn('trap', s.ticks('TrapDuration') * 60, 4)),
      R: (s) => s.direction('beam_brace', { ...s.line('physical', 160, 3500), heroesOnly: true }),
    },
    { traits: { critDamagePenaltyBps: 2500 }, signatures: { R: 'jhin_curtain' } }
  ),
  varus: champion(
    'varus_darkbow',
    'long_rifle',
    'void_venom',
    'poke_adc',
    'mid',
    {
      Q: (s) => s.direction('beam_brace', s.snipe(s.formula('physical', 'totaldamagemin'), 925, 1625, 80,
        Math.round((1 + s.value('MaxChannelAmp')) * 10000))),
      W: (s) => s.self('aa_shoot_recoil', s.empower(s.formula('magic', 'OnHitDamage'), 120)),
      E: (s) => s.point('place_ground', s.blast('physical', 300), s.zone('none', 300, 80, 10, { slowBps: 3000 })),
      R: (s) => s.direction('aa_shoot_recoil', s.shot('magic', 200), s.tether(40)),
    },
    {
      passive: (row) =>
        on('on_takedown', {
          kind: 'stat_bonus',
          stat: 'attack_speed',
          bonusBps: Math.round(10000 * innateValue(row, 'PassiveAS')),
          durationTicks: 100,
        }),
    }
  ),
  sivir: champion(
    'eclipse_chakram',
    'dual_agile',
    'wind_steel',
    'hyper_adc',
    'late',
    {
      Q: (s) => s.direction('boomerang_throw', s.line(s.formula('physical', 'TotalDamage'), 180)),
      W: (s) => s.self('boomerang_throw', s.steroid(80, 2000), s.empower('physical', 80, 3)),
      E: (s) => s.self('shield_brace', s.barrier(120, 30)),
      R: (s) => s.self('support_bless', s.steroid(160, 0, 2000)),
    },
    {
      passive: (row) =>
        on('on_hit', {
          kind: 'stat_bonus',
          stat: 'move_speed',
          bonusBps: Math.round((55 / row.stats.movespeed) * 10000),
          durationTicks: 20 * innateValue(row, 'HasteDuration'),
        }),
    }
  ),
} satisfies LaneDesigns;
