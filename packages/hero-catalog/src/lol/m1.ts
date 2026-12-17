import type { AnimStyle, CompanionKind, SkillSlot } from '@arena/protocol';
import { bonusAfterAttack, damage, geometry as g, noDamage } from './snapshot-builder.js';
import type { ChampionDesign, Damage, Primitive, SnapshotRow, SpellDesign } from './snapshot-builder.js';

type Part<I extends Primitive['id']> = Extract<Primitive, { id: I }>;
const skill = (targeting: SpellDesign['targeting'], style: AnimStyle, ...primitives: Primitive[]): SpellDesign =>
  ({ targeting, anim: { style }, primitives });
const moving = (s: SpellDesign): SpellDesign => ({ ...s, castWhileMoving: true, anim: { ...s.anim, upperBodyOnly: true } });
const reset = (s: SpellDesign): SpellDesign => ({ ...s, resetsAutoAttack: true });
const ult = (s: SpellDesign, vfxOverride: string, airArc = 0): SpellDesign =>
  ({ ...s, vfxOverride, anim: { ...s.anim, hand: 'BOTH', airArc, trailPreset: vfxOverride } });
const shot = (d: Damage, range: number, width: number, projectileSpeed: number): Part<'P01'> =>
  ({ ...g, id: 'P01', kind: 'LINEAR_BLOCKABLE_SHOT', range, width, projectileSpeed, blockedByMinions: true, damage: d });
const pierce = (d: Damage, range: number, width: number, projectileSpeed: number, damageFalloffBps = 0): Part<'P02'> =>
  ({ ...g, id: 'P02', kind: 'LINEAR_PIERCING_SHOT', range, width, projectileSpeed, damageFalloffBps, heroesOnly: false, damage: d });
const hook = (d: Damage, range: number, pullDistance: number, stunTicks: number): Part<'P03'> =>
  ({ ...shot(d, range, 100, 95), id: 'P03', kind: 'HOOK_DISPLACE', pullDistance, stunTicks });
const circle = (damage: Damage, radius: number, range = 0, detonationTicks = 1): Part<'P04'> =>
  ({ ...g, id: 'P04', kind: 'DELAYED_CIRCLE_BLAST', range, radius, detonationTicks, knockupTicks: 0, damage });
const sweep = (damage: Damage, range: number, angleDeg: number, control: Part<'P06'>['control']): Part<'P06'> =>
  ({ ...g, id: 'P06', kind: 'CONE_SWEEP_CC', damage, range, angleDeg, control });
const dash = (dashDistance: number, dashTicks: number, damage = noDamage): Part<'P07'> =>
  ({ ...g, id: 'P07', kind: 'DASH_STRIKE', range: dashDistance, dashDistance, dashTicks, damage, hitMode: 'path' });
const snipe = (damage: Damage, minRange: number, range: number, min: number, max: number): Part<'P11'> =>
({
  ...g, id: 'P11', kind: 'CHANNEL_SNIPE', damage, minRange, range, minChargeTicks: min, maxChargeTicks: max,
  projectileSpeed: 160, width: 70, selfSlowBps: minRange === range ? 10000 : 2000
});
const execute = (damage: Damage, range: number): Part<'P15'> => ({
  ...g, id: 'P15', kind: 'EXECUTE_RESET', damage,
  range, healthThresholdBps: 10000, missingHealthDamageBps: 0, assistWindowTicks: 1, resetSlot: 'R'
});
const shield = (range: number, radius: number, base: number, perRank: number, abilityPowerBps: number, durationTicks: number): Part<'P17'> =>
  ({ ...g, id: 'P17', kind: 'ALLY_HEAL_SHIELD', range, radius, base, perRank, abilityPowerBps, durationTicks, mode: 'shield' });
const zone = (radius: number, range: number, durationTicks: number, slowBps: number, damage = noDamage): Part<'P19'> =>
  ({ ...g, id: 'P19', kind: 'ZONE_CONTROL_FIELD', radius, range, durationTicks, slowBps, damage, pulseIntervalTicks: durationTicks, grounding: false });
const mark = (markId: string, maxStacks: number, durationTicks: number, effect: Part<'P22'>['effect']): Part<'P22'> =>
  ({ ...g, id: 'P22', kind: 'STACK_MARK_PROC', markId, maxStacks, durationTicks, trigger: 'max_stacks', effect });
const recast = (trigger: Part<'P23'>['trigger'], windowTicks: number, followup: Part<'P23'>['followup']): Part<'P23'> =>
  ({ ...g, id: 'P23', kind: 'RECAST_FOLLOWUP', trigger, windowTicks, followup });
const kick = (damage: Damage, range: number, distance: number, ticks: number): Part<'P25'> =>
  ({ ...g, id: 'P25', kind: 'KNOCKBACK_WALL_SLAM', damage, range, knockbackDistance: distance, knockbackTicks: ticks, wallSlamStunTicks: 0 });
const companion = (companionKind: CompanionKind, range: number, command: Part<'P27'>['command']): Part<'P27'> =>
  ({ ...g, id: 'P27', kind: 'COMPANION_SPAWN_CONTROL', range, companionKind, command });
const empower = (onHitDamage: Damage, durationTicks: number, control?: Part<'P29'>['control']): Part<'P29'> =>
  ({ ...g, id: 'P29', kind: 'AA_RESET_EMPOWER', attacks: 1, durationTicks, onHitDamage, control });
const slow = (slowBps: number, durationTicks: number) => ({ kind: 'slow' as const, durationTicks, slowBps });
const push = (distance: number, durationTicks: number) => ({ kind: 'knockback' as const, distance, durationTicks });
const swap = { kind: 'swap', anchor: 'companion' } as const;
const neutralPassive = { trigger: 'always', cooldownTicks: 0, effect: { kind: 'stat_bonus', stat: 'attack_damage', bonusBps: 0, durationTicks: 0 } } as const;
const identity = (weaponId: string, weaponStance: ChampionDesign['weaponStance'], vfxTheme: ChampionDesign['vfxTheme'],
  archetype: ChampionDesign['archetype'], powerSpike: ChampionDesign['powerSpike']) =>
  ({ weaponId, weaponStance, vfxTheme, archetype, powerSpike, passive: neutralPassive });

export function allStarDesign(row: SnapshotRow): ChampionDesign {
  const d = (slot: SkillSlot, type: Damage['type'] = 'physical', formula: number | string = 0) => damage(row.spells[slot], type, formula);
  const q = row.spells.Q, r = row.spells.R;
  const signature = (slot: SkillSlot, spell: SpellDesign): SpellDesign => ({ ...spell, vfxOverride: row.spells[slot].id });
  switch (row.slug) {
    case 'darius': {
      const onHit = bonusAfterAttack(d('W'));
      return {
        ...identity('darius_axe', 'heavy_twohand', 'heavy_blood', 'juggernaut', 'early'),
        passive: {
          trigger: 'on_attack', cooldownTicks: 0, effect: {
            kind: 'primitive',
            primitive: mark('hemorrhage', 5, 100, { kind: 'buff', buffId: 'noxian_might', durationTicks: 100 })
          }
        },
        spells: {
          Q: signature('Q', moving(skill('self', 'spin_360', {
            ...g, id: 'P05', kind: 'RING_SWEETSPOT_SLASH', radius: 460, innerRadius: 220,
            castDelayTicks: 15, innerDamageBps: 3500, healPerChampion: 0, damage: d('Q')
          }))),
          W: reset(skill('self', 'aa_slash_combo', empower(onHit, 80, slow(9000, 20)))),
          E: skill('direction', 'hook_throw_pull', { ...sweep(noDamage, 535, 50, push(500, 5)), castDelayTicks: 5 }),
          R: ult(skill('unit', 'leap_slam', { ...execute(d('R', 'true'), 460), castDelayTicks: 7 }), 'noxian_guillotine', 1),
        }
      };
    }
    case 'malphite': return {
      ...identity('malphite_gauntlets', 'martial_brawler', 'stone_quake', 'diver', 'mid'),
      spells: {
        Q: skill('unit', 'rapid_cast', shot(d('Q', 'magic'), 625, 60, 70)),
        W: reset(skill('self', 'punch_flurry', empower(d('W', 'physical'), 100))),
        E: skill('self', 'leap_slam', { ...circle(d('E', 'magic'), 400), castDelayTicks: 5 }),
        R: ult(skill('point', 'unstoppable_ram', {
          ...g, id: 'P20', kind: 'UNSTOPPABLE_CHARGE_KNOCKUP',
          range: 1000, radius: 325, dashTicks: 8, knockupTicks: 30, damage: d('R', 'magic')
        }), 'unstoppable_force', 0.6),
      }
    };
    case 'aatrox': {
      const qd = d('Q'), gear = { id: 'aatrox_wings', scaleBps: 12200 };
      return {
        ...identity('aatrox_greatsword', 'heavy_twohand', 'heavy_blood', 'juggernaut', 'mid'), traits: { transformGear: gear },
        spells: {
          Q: signature('Q', skill('direction', 'combo_slash_1', {
            ...g, id: 'P24', kind: 'MULTI_STAGE_CYCLE', castDelayTicks: 12, resetTicks: 80,
            stages: [
              {
                anim: 'combo_slash_1', damage: qd, geometry: { shape: 'line', range: 625, width: 180 },
                sweetSpot: { geometry: { shape: 'ring', radius: 625, innerRadius: 475 }, damageMultiplierBps: 17500, knockupTicks: 5 }
              },
              {
                anim: 'combo_slash_2', damage: qd, geometry: { shape: 'cone', range: 500, angleDeg: 90 },
                sweetSpot: { geometry: { shape: 'ring', radius: 500, innerRadius: 340 }, damageMultiplierBps: 17500, knockupTicks: 5 }
              },
              {
                anim: 'combo_slash_3_flip', damage: qd, geometry: { shape: 'circle', radius: 300, forwardOffset: 200 },
                sweetSpot: { geometry: { shape: 'circle', radius: 155, forwardOffset: 200 }, damageMultiplierBps: 17500, knockupTicks: 5 }
              },
            ]
          })),
          W: skill('direction', 'hook_throw_pull', { ...shot(d('W'), 825, 100, 90), castDelayTicks: 5 },
            { ...g, id: 'P12', kind: 'TETHER_LOCK', range: 825, breakRadius: 300, tetherTicks: 30, rootTicks: 4 }),
          E: moving(skill('point', 'dash_lean', dash(300, 7))),
          R: ult(skill('self', 'summon_raise', {
            ...g, id: 'P28', kind: 'TRANSFORM_BUFF_STATE', formId: 'world_ender',
            durationTicks: 200, extendOnTakedownTicks: 100, attackDamageBonusBps: 2000, moveSpeedBonusBps: 6000, transformGear: gear
          }), 'world_ender'),
        }
      };
    }
    case 'lee_sin': return {
      ...identity('lee_sin_wraps', 'martial_brawler', 'martial_ki', 'diver', 'early'), spells: {
        Q: skill('direction', 'rapid_cast', shot(d('Q'), 1100, 100, 90), recast('hit', 60, { kind: 'dash_to_mark', dashTicks: 6, damage: d('Q', 'physical', 1) })),
        W: skill('unit', 'dash_lean', dash(700, 6), shield(700, 1, 60, 45, 8000, 40)),
        E: skill('self', 'leap_slam', sweep(d('E', 'magic'), 450, 360, slow(3500, 80))),
        R: ult(skill('unit', 'roundhouse_kick', { ...kick(d('R'), 375, 800, 10), pathKnockupTicks: 20, castDelayTicks: 5 }), 'dragons_rage', 0.4),
      }
    };
    case 'pyke': return {
      ...identity('pyke_harpoon', 'dual_agile', 'deep_hook', 'hook_engage', 'early'), spells: {
        Q: skill('direction', 'hook_throw_pull', snipe(d('Q'), 500, 1100, 10, 60), hook(d('Q'), 1100, 500, 10)),
        W: skill('self', 'stealth_crouch', { ...g, id: 'P14', kind: 'STEALTH_AMBUSH', durationTicks: 100, moveSpeedBonusBps: 4500, openingDamage: noDamage }),
        E: signature('E', skill('point', 'dash_lean', dash(550, 6), companion('shadow', 550, { kind: 'spawn', maxActive: 1, durationTicks: 22 }))),
        R: ult(skill('point', 'cross_x_slash', {
          ...execute(d('R', 'true'), 750),
          radius: 250, width: 90, castDelayTicks: 10
        }), 'death_from_below', 0.8),
      }
    };
    case 'yasuo': {
      const stab = { shape: 'line', range: 450, width: 80 } as const;
      return {
        ...identity('yasuo_katana', 'katana_side', 'wind_steel', 'skirmisher_wind', 'late'),
        traits: { critChanceMultiplierBps: 20000, critDamagePenaltyBps: 500 }, spells: {
          Q: signature('Q', skill('direction', 'combo_slash_1', {
            ...g, id: 'P24', kind: 'MULTI_STAGE_CYCLE', resetTicks: 120, stages: [
              { anim: 'combo_slash_1', geometry: stab, damage: d('Q') }, { anim: 'combo_slash_2', geometry: stab, damage: d('Q') },
              { anim: 'sweep_wide', geometry: { shape: 'line', range: 1100, width: 180 }, damage: d('Q'), knockupTicks: 20 }]
          })),
          W: signature('W', skill('direction', 'shield_brace', { ...g, id: 'P09', kind: 'PROJECTILE_SHIELD_WALL', width: 320, durationTicks: 80 })),
          E: skill('unit', 'dash_lean', dash(475, 6, d('E', 'magic'))),
          R: ult(skill('unit', 'leap_slam', { ...g, id: 'P26', kind: 'AIRBORNE_BLINK_SUSPEND', range: r.range[0]!, suspendTicks: 20, damage: d('R') }), 'last_breath', 1),
        }
      };
    }
    case 'orianna': return {
      ...identity('orianna_scepter', 'staff_orb', 'clockwork_tech', 'control_orb', 'mid'), spells: {
        Q: signature('Q', moving(skill('point', 'rapid_cast', companion('orb', 815, { kind: 'move', speedPerTick: 70 }), pierce(d('Q', 'magic'), 815, 110, 70, 3000)))),
        W: moving(skill('self', 'rapid_cast', sweep(d('W', 'magic'), 225, 360, slow(2000, 40)))),
        E: skill('unit', 'support_bless', companion('orb', 1095, { kind: 'attach', target: 'ally' }), shield(1095, 1, 55, 35, 4500, 50)),
        R: ult(skill('self', 'summon_raise', {
          ...g, id: 'P21', kind: 'PULL_TO_CENTER', center: 'companion', radius: 415, pullTicks: 7,
          knockupTicks: 15, castDelayTicks: 10, damage: d('R', 'magic')
        }), 'command_shockwave'),
      }
    };
    case 'zed': return {
      ...identity('zed_armblades', 'dual_agile', 'shadow_blade', 'assassin_shadow', 'mid'), spells: {
        Q: signature('Q', skill('direction', 'card_flick', pierce(d('Q'), 900, 100, 85, 4000))),
        W: signature('W', skill('point', 'place_ground', companion('shadow', 650, { kind: 'spawn', maxActive: 1, durationTicks: 105 }), recast('deploy', 105, swap))),
        E: moving(skill('self', 'spin_360', sweep(d('E'), 290, 360, slow(2000, 30)))),
        R: ult(skill('unit', 'dash_lean', companion('shadow', 625, { kind: 'spawn', maxActive: 1, durationTicks: 150 }),
          { ...g, id: 'P30', kind: 'DELAYED_MARK_POP', markId: 'death_mark', durationTicks: 60, recordedDamageBps: 2500, damage: d('R') },
          recast('deploy', 150, swap)), 'death_mark'),
      }
    };
    case 'vayne': return {
      ...identity('vayne_crossbow', 'dual_agile', 'holy_bloom', 'hyper_adc', 'late'), traits: { skillOrder: ['Q', 'W', 'E'] }, spells: {
        Q: reset(skill('point', 'tumble_roll', dash(300, 4), empower(d('Q'), 60))),
        W: { ...signature('W', skill('self', 'aa_shoot_recoil', mark('silver_bolts', 3, 70, { kind: 'damage', damage: d('W', 'true') }))), passiveOnly: true },
        E: signature('E', skill('unit', 'aa_shoot_recoil', { ...kick(d('E'), 550, 475, 6), wallSlamStunTicks: 30, wallDamage: d('E', 'physical', 1) })),
        R: ult(skill('self', 'stealth_crouch', {
          ...g, id: 'P28', kind: 'TRANSFORM_BUFF_STATE', formId: 'final_hour',
          durationTicks: 160, extendOnTakedownTicks: 80
        }), 'final_hour'),
      }
    };
    case 'caitlyn': return {
      ...identity('caitlyn_rifle', 'long_rifle', 'gunpowder_shot', 'poke_adc', 'late'), spells: {
        Q: skill('direction', 'aa_shoot_recoil', { ...pierce(d('Q'), q.range[0]!, 90, 110, 4000), castDelayTicks: 12 }),
        W: signature('W', skill('point', 'place_ground', companion('trap', 800, { kind: 'spawn', maxActive: 3, durationTicks: 600 }))),
        E: skill('direction', 'backflip_shot', { ...g, id: 'P08', kind: 'KITE_VAULT_BACK', range: 750, vaultDistance: 390, vaultTicks: 5, damage: d('E', 'magic') }),
        R: ult(skill('unit', 'beam_brace', snipe(d('R'), 3500, 3500, 20, 20)), 'ace_in_the_hole'),
      }
    };
    case 'thresh': return {
      ...identity('thresh_chain_scythe', 'heavy_twohand', 'deep_hook', 'hook_engage', 'mid'), spells: {
        Q: skill('direction', 'hook_throw_pull', { ...hook(d('Q', 'magic'), 1075, 190, 30), castDelayTicks: 10 },
          recast('hit', 30, { kind: 'dash_to_mark', dashTicks: 6 })),
        W: signature('W', skill('point', 'place_ground', companion('lantern', 950, { kind: 'spawn', maxActive: 1, durationTicks: 120 }), shield(950, 160, 50, 20, 0, 80))),
        E: skill('direction', 'sweep_wide', sweep(d('E', 'magic', 'TotalDamage'), 500, 360, push(250, 5))),
        R: ult(skill('self', 'summon_raise', { ...g, id: 'P13', kind: 'TERRAIN_PILLAR_WALL', width: 30, length: 470, durationTicks: 80 },
          zone(400, 450, 80, 9900, d('R', 'magic'))), 'the_box'),
      }
    };
    case 'lux': return {
      ...identity('lux_staff', 'staff_orb', 'arcane_beam', 'artillery_mage', 'late'), spells: {
        Q: skill('direction', 'rapid_cast', pierce(d('Q', 'magic'), 1175, 100, 60)),
        W: skill('direction', 'support_bless', shield(1150, 80, 40, 15, 4000, 50)),
        E: skill('point', 'rapid_cast', circle(d('E', 'magic'), 310, 1100, 60), zone(310, 1100, 100, 2500),
          { ...recast('cast', 120, { kind: 'detonate', radius: 310, damage: d('E', 'magic') }), cooldownMode: 'on_finish', autoDetonateOnExpire: true }),
        R: ult(skill('direction', 'beam_brace', {
          ...g, id: 'P16', kind: 'GLOBAL_OR_SEMI_GLOBAL_ULT', range: r.range[0]!,
          width: 190, projectileSpeed: r.range[0]!, castDelayTicks: 20, effect: { kind: 'beam', damage: d('R', 'magic') }
        }), 'final_spark'),
      }
    };
    default: throw new Error('Missing M1 design for ' + row.slug);
  }
}
