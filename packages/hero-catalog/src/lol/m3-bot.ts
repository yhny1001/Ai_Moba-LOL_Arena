import { champion } from './spell-design.js';
import type { LaneDesigns } from './spell-design.js';

export const m3Bot = {
  draven: champion('draven_axes', 'dual_agile', 'heavy_blood', 'hyper_adc', 'early', {
    Q: (s) => s.self('axe_spin_catch', s.empower('physical', 115)),
    W: (s) => s.self('dash_lean', s.steroid(60, 2000, 5000)),
    E: (s) => s.direction('boomerang_throw', s.line('physical', 260)),
    R: (s) => s.direction('axe_spin_catch', s.beam('physical', 320)),
  }),
  xayah: champion('triple_leaf_wind_shuriken', 'dual_agile', 'shadow_blade', 'hyper_adc', 'late', {
    Q: (s) => s.direction('card_flick', s.line('physical', 90, 1100), s.spawn('orb', 120, 5)),
    W: (s) => {
      const attackSpeedBpsByRank = s.values('WAttackSpeedAmount').map(percent => Math.round(percent * 100));
      return s.self('card_flick', s.steroid(s.ticks('WAttackSpeedDuration'), attackSpeedBpsByRank[0]!, 0, {
        attackSpeedBpsByRank,
        onHitDamage: s.formula('physical', 'BonusDamagePercent'),
        onChampionHitHaste: { bonusBps: Math.round(s.value('WMoveSpeedAmount') * 100), durationTicks: s.ticks('WMoveSpeedDuration') },
      }));
    },
    E: (s) =>
      s.direction(
        'card_flick',
        { ...s.line(s.formula('physical', 'FeatherDamage'), 100), projectileSpeed: 200 },
        s.tether(25)
      ),
    R: (s) => s.direction('high_arc_pounce', s.cone('physical', 1100, 65)),
  }),
  tristana: champion('graves_shotgun', 'heavy_cannon', 'gunpowder_shot', 'hyper_adc', 'late', {
    Q: (s) => s.self('aa_shoot_recoil', s.steroid(s.ticks('BuffDuration'), s.bps('AttackSpeedMod'), 0, {
      attackSpeedBpsByRank: s.values('AttackSpeedMod').map(rate => Math.round(rate * 10000)),
    })),
    W: (s) => s.point('high_arc_pounce', s.dash(900), s.blast('magic', 350, 900, 7)),
    E: (s) => s.unit('place_ground', s.pop('explosive_charge', s.ticks('ActiveDuration'), 0, s.formula('physical', 'ActiveDamage'))),
    R: (s) => s.unit('shoulder_cannon', s.kick('magic', 600)),
  }),
  kog_maw: champion('echo_reed_blowgun', 'long_rifle', 'void_venom', 'hyper_adc', 'late', {
    Q: (s) => s.direction('aa_shoot_recoil', s.shot('magic', 140)),
    W: (s) => s.self('aa_shoot_recoil', s.form('bio_arcane_barrage', { durationTicks: 160, attackRange: 630 }),
      s.steroid(160, 0, 0, { onHitDamage: s.formula('magic', 'TotalHealthDamage') })),
    E: (s) => s.direction('sweep_wide', s.line('magic', 240), s.zone('none', 200, 60, 5, { slowBps: 4000 })),
    R: (s) => s.point('shoulder_cannon', s.blast('magic', 240, 1300, 16)),
  }),
  twitch: champion('vayne_crossbow', 'long_rifle', 'void_venom', 'hyper_adc', 'late', {
    Q: (s) => s.self('stealth_crouch', s.stealth(200, 1000)),
    W: (s) => s.point('place_ground', s.zone('none', 300, 60, 10, { slowBps: 3000 })),
    E: (s) => s.self('rapid_cast', s.blast('physical', 1200, 0)),
    R: (s) => s.self('aa_shoot_recoil', s.form('spray_and_pray', { durationTicks: 120, attackRange: 850 })),
  }),
  miss_fortune: champion(
    'twin_arc_pistols',
    'dual_agile',
    'gunpowder_shot',
    'poke_adc',
    'mid',
    {
      Q: (s) => s.unit('aa_shoot_recoil', s.line('physical', 90)),
      W: (s) => s.self('dash_lean', s.steroid(80, 4000)),
      E: (s) => s.point('place_ground', s.zone('magic', 400, 40, 20, { slowBps: 4000 })),
      R: (s) =>
        s.direction('dual_barrage', ...s.barrage(s.cone('physical', 1400, 35), s.value('BaseWaves'), s.value('BaseChannelDuration'))),
    },
    { signatures: { R: 'mf_bullet_time' } }
  ),
  samira: champion('lucian_pistols', 'dual_agile', 'gunpowder_shot', 'hyper_adc', 'mid', {
    Q: (s) => s.direction('aa_shoot_recoil', s.shot('physical', 120)),
    W: (s) => s.self('spin_360', s.barrier(650, 15), s.blast('physical', 325, 0)),
    E: (s) => s.unit('dash_lean', s.dash(600, 'magic'), s.steroid(60, 2000)),
    R: (s) => ({ ...s.self('dual_barrage', s.zone('physical', 600, 40, 4, { followCaster: true })), castWhileMoving: true }),
  }),
  zeri: champion('starlight_twin_pulse_rifle', 'long_rifle', 'lightning_arc', 'hyper_adc', 'late', {
    Q: (s) => s.direction('aa_shoot_recoil', s.shot('physical', 80)),
    W: (s) => s.direction('beam_brace', s.line('physical', 200, 1150)),
    E: (s) => s.point('dash_lean', s.dash(s.value('MaxDistance')), s.empower(s.formula('magic', 'BonusDamageTotal'), 100, 3)),
    R: (s) => s.self('channel_aoe_burst', s.blast('magic', s.value('NovaRange'), 0),
      s.steroid(s.ticks('RDuration'), Math.round(s.value('BaseASPercent') * 10000), Math.round(s.value('BaseBonusMS') * 10000))),
  }),
  senna: champion('jhin_whisper', 'long_rifle', 'spirit_flame', 'poke_adc', 'late', {
    Q: (s) => s.direction('beam_brace', s.line('physical', 100, 1300), s.aid('heal', 'BaseHeal', 600, 0, 3500)),
    W: (s) => s.direction('aa_shoot_recoil', s.shot('physical', 120), s.tether(25, 20)),
    E: (s) => s.self('stealth_crouch', s.stealth(120, 2000)),
    R: (s) => s.direction('beam_brace', s.beam('physical', 320), s.aid('shield', 'Shield', 25000, 60, 5000)),
  }),
  corki: champion('jinx_fishbones', 'heavy_cannon', 'gunpowder_shot', 'poke_adc', 'mid', {
    Q: (s) => s.point('shoulder_cannon', s.blast('magic', 250)),
    // Three equal match pulses cover the 2.5 s trail, rounded to the nearest whole tick per pulse.
    W: (s) => s.point('dash_lean', s.dash(600), s.zone('magic', 200, 51, 17, { formula: 'MaximumDamage', damagePeriod: 'total' })),
    E: (s) => s.direction('dual_barrage', s.cone('physical', 600, 70)),
    // Match recharge schedule; the frozen BIN retains the 20 s source value at all three ranks.
    R: (s) => s.direction('shoulder_cannon', s.shot('physical', 90)),
  }),
  smolder: champion('echo_reed_blowgun', 'heavy_cannon', 'flame_burst', 'hyper_adc', 'late', {
    Q: (s) => s.unit('aa_shoot_recoil', s.shot(s.formula('physical', 'TotalDamage'))),
    W: (s) => s.direction('shoulder_cannon', s.shot('physical', 230), s.blast(s.formula('physical', 'ExplosionDamage'), 385)),
    E: (s) => s.self('high_arc_pounce', s.steroid(25, 0, 7500), s.blast('physical', 700, 0)),
    R: (s) => s.direction('beam_brace', s.beam('physical', 500), s.aid('heal', 'MomHeal', 1, 0)),
  }),
} satisfies LaneDesigns;
