import { innateDamage, on } from './passive-design.js';
import { champion, FrozenSpell } from './spell-design.js';
import type { LaneDesigns } from './spell-design.js';

export const m2Top = {
  garen: champion(
    'garen_greatsword',
    'heavy_twohand',
    'holy_bloom',
    'juggernaut',
    'mid',
    {
      Q: (s) => s.self('slash_heavy', s.empower(s.attackBonus('physical', 'TotalDamage'), 90)),
      W: (s) => s.self('shield_brace', s.aid('shield', 'BaseShield', 1, 15), s.steroid(15, 0, 0, { tenacityBps: 6000 })),
      E: (s) => ({ ...s.self('spin_360', s.zone('physical', 325, 60, 9, { followCaster: true })), castWhileMoving: true }),
      R: (s) => s.unit('summon_raise', s.execute(s.formula('true', 'BaseDamage+ExecuteDamage'))),
    },
    { signatures: { R: 'garen_justice' } }
  ),
  ornn: champion(
    'ornn_forge_hammer',
    'tower_shield',
    'flame_burst',
    'juggernaut',
    'late',
    {
      Q: (s) => s.direction('slash_heavy', s.line('physical', 100), s.wall(115, 80)),
      W: (s) => s.direction('sweep_wide', s.cone(s.formula('magic', 'MaxPercentHPPerTickTooltip'), 500, 50)),
      E: (s) => s.point('headbutt_ram', s.charge(s.formula('physical', 'TotalDamage'), 650, 360, 25)),
      R: (s) =>
        s.direction(
          'headbutt_ram',
          s.line('magic', 250),
          s.recast('cast', 60, { kind: 'detonate', radius: 250, damage: s.formula('magic', 'RDamageCalc') })
        ),
    },
    { signatures: { R: 'ornn_ram' } }
  ),
  renekton: champion(
    'renekton_batleth',
    'heavy_twohand',
    'heavy_blood',
    'diver',
    'early',
    {
      Q: (s) => s.self('spin_360', s.blast('physical', 400, 0)),
      W: (s) => s.self('aa_slash_combo', s.empower(s.attackBonus('physical', 'BasicTotalDamage'), 120, 1, { kind: 'stun', durationTicks: 15 })),
      E: (s) => ({ ...s.direction('dash_lean', s.dash(450, 'physical')), recastWindowTicks: s.ticks('DiceTimer') }),
      R: (s) =>
        s.self('summon_raise', s.form('dominus', { durationTicks: 300, transformGear: { id: 'renekton_dominus', scaleBps: 12000 } })),
    },
    { traits: { transformGear: { id: 'renekton_dominus', scaleBps: 12000 } }, signatures: { R: 'renekton_dominus' } }
  ),
  riven: champion(
    'riven_runeblade',
    'heavy_twohand',
    'wind_steel',
    'skirmisher_wind',
    'mid',
    {
      Q: (s) =>
        s.direction(
          'combo_slash_1',
          s.dash(225),
          s.cycle(
            80,
            (['combo_slash_1', 'combo_slash_2', 'combo_slash_3_flip'] as const).map((anim, i) => ({
              anim,
              geometry: { shape: 'circle', radius: i === 2 ? 260 : 225, forwardOffset: 110 },
              damage: s.formula('physical', 'FirstSlashDamage'),
              knockupTicks: i === 2 ? 15 : 0,
            }))
          )
        ),
      W: (s) => s.self('channel_aoe_burst', s.blast('physical', 260, 0), s.mark('ki_burst', 1, 15, { kind: 'stun', durationTicks: 15 })),
      E: (s) => s.point('dash_lean', s.dash(), s.aid('shield', 'BaseShieldAmount', 1, 30)),
      R: (s) =>
        s.direction(
          'sweep_wide',
          s.form('blade_of_the_exile', { durationTicks: 300, attackDamageBonusBps: 2000 }),
          s.recast('cast', 300, { kind: 'detonate', radius: 400, damage: s.formula('physical', 'MinDamage') }, { minRecastTicks: 10 })
        ),
    },
    {
      passive: (row) =>
        on('on_cast', {
          kind: 'primitive',
          primitive: new FrozenSpell(row.spells.Q).empower(innateDamage('physical', 0, { attackDamageBps: 3000 }), 120),
        }),
      signatures: { R: 'riven_windslash' },
    }
  ),
  jax: champion('jax_lamp', 'heavy_twohand', 'martial_ki', 'skirmisher_wind', 'late', {
    Q: (s) => s.unit('leap_slam', s.dash(700, 'physical')),
    W: (s) => s.self('aa_slash_combo', s.empower('magic', 200)),
    E: (s) => {
      const hit = s.formula('magic', 'TotalDamage+PercentHealthDamage');
      return s.self('spin_360', s.blast(hit, 300, 0, 40),
        s.recast('cast', 40, { kind: 'detonate', radius: 300, damage: hit }, { minRecastTicks: 20, cooldownMode: 'on_finish', autoDetonateOnExpire: true }));
    },
    R: (s) => s.self('shield_brace', s.blast(s.formula('magic', 'SwingDamageTotal'), 375, 0), s.form('grandmaster', { durationTicks: 160 })),
  }),
  poppy: champion(
    'poppy_hammer',
    'tower_shield',
    'stone_quake',
    'hook_engage',
    'mid',
    {
      Q: (s) => s.direction('slash_heavy', s.blast('physical', 160, 430), s.blast('physical', 160, 430, 20)),
      W: (s) => s.self('shield_brace', s.zone('magic', 400, 40, 40, { slowBps: 2500, grounding: true, followCaster: true })),
      E: (s) => s.unit('headbutt_ram', s.dash(475), s.kick('physical', 300, 32)),
      R: (s) => s.direction('suplex_slam', { ...s.snipe(s.formula('physical','Damage'),500,1200,s.ticks('ChannelMaxDuration')),
        selfSlowBps: s.value('SelfSlow') * 100 }),
    },
    { passive: () => on('on_attack', { kind: 'damage', damage: innateDamage('magic', 20) }, 320) }
  ),
  nasus: champion(
    'nasus_halberd',
    'heavy_twohand',
    'spirit_flame',
    'juggernaut',
    'late',
    {
      Q: (s) => s.self('slash_heavy', s.empower(s.attackBonus('physical', 'TotalDamage'), 200)),
      W: (s) => s.unit('rapid_cast', s.cone('none', 700, 20, 3500, 100)),
      E: (s) =>
        s.point('place_ground', s.blast(s.formula('magic', 'InitialDamage'), 400),
          s.zone('magic', 400, 100, 20, { formula: 'TotalDotDamage', damagePeriod: 'total' })),
      R: (s) =>
        s.self(
          'summon_raise',
          s.form('fury_of_the_sands', { durationTicks: 300, attackRange: 225, transformGear: { id: 'nasus_ascended', scaleBps: 13000 } })
        ),
    },
    { signatures: { R: 'nasus_fury' } }
  ),
} satisfies LaneDesigns;
