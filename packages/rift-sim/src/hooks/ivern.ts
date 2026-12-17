import { canTargetCamp } from '../companions.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { CampKindSchema, EpicMonsterSchema, IVERN_GROVE_INTERACTION_RANGE } from '@arena/protocol';
import type { CastToken, Deployable, Hero, Unit } from '../entities.js';
import { isGroveCamp } from '../entities.js';
import { openRecast } from '../advanced.js';
import { airborne } from '../displacement.js';
import { hastedCooldownTicks, shield } from '../combat.js';
import { distance2, toward } from '../navigation.js';
import { hardControl } from '../s16-mechanics.js';
import { ally, first, hit, line, placement, slow } from './m4-a-effects.js';
import { channelControlled, watchChannel } from './channel.js';
import type { ChampionHooks } from './types.js';

const daisyCombo = new WeakMap<Deployable, { target: Unit; count: number; ready: number }>();
// Replay-era Ivern uses attack impact for both planting and harvesting.
const legacyGroves = new WeakMap<Hero, Map<Unit, number>>();
export const ivern: ChampionHooks = {
  groveInteractionRange: IVERN_GROVE_INTERACTION_RANGE,
  channelGrove(w,h,camp) {
    const start = w.tick;
    if (h.castLockUntil > start || h.attackAt || h.groveChannel || channelControlled(h,start) ||
        distance2(h.position,camp.position) > IVERN_GROVE_INTERACTION_RANGE ** 2) return false;
    const ready = h.groveReadyAt?.get(camp.id);
    if (ready !== undefined && ready > start) return false;
    const planting = ready === undefined;
    const hp = Math.round(frozenCalculation(h,'P','HealthTooltip'));
    const mana = Math.round(frozenCalculation(h,'P','ManaTooltip'));
    if (planting && (h.hp < hp || h.mana < mana)) return false;
    const end = start + (planting ? 50 : 10);
    const token: CastToken = {slot:null,hit:false,opening:null};
    h.destination = h.direction = null;
    h.path = [];
    const cancel = watchChannel(w,h,token,end,true,() => { delete h.groveChannel; },{
      voluntaryFrom:planting ? start+3 : end, voluntaryUntil:planting ? end-10 : end,
    });
    if (!cancel) return false;
    h.groveChannel = {camp,cancel:() => cancel('cast')};
    w.later(end-start,() => {
      token.checkChannel?.();
      if (token.cancelled) return;
      delete h.groveChannel;
      if (!camp.hp || !h.hp || distance2(h.position, camp.position) > (IVERN_GROVE_INTERACTION_RANGE + 150) ** 2) return;
      if (planting) {
        if (h.hp < hp || h.mana < mana) return;
        h.hp = Math.max(1,h.hp-hp);
        h.mana -= mana;
        (h.groveReadyAt ??= new Map()).set(camp.id,w.tick+Math.round(20*frozenCalculation(h,'P','HarvestDuration')));
      } else if (h.groveReadyAt?.get(camp.id) === ready) {
        w.damage(h,camp,camp.hp,'true','smite');
      }
    });
    return true;
  },
  replaceAttack(w, h, u) {
    if (h.lolRules || u.type !== 'monster' || !CampKindSchema.safeParse(u.kind).success) return false;
    let marked = legacyGroves.get(h);
    if (!marked) legacyGroves.set(h,(marked = new Map()));
    const ready = marked.get(u);
    if (ready === undefined) {
      const cost = Math.round(frozenCalculation(h, 'P', 'HealthTooltip')),
        mana = Math.round(frozenCalculation(h, 'P', 'ManaTooltip'));
      if (h.hp > cost && h.mana >= mana) {
        h.hp -= cost;
        h.mana -= mana;
        marked.set(u, w.tick + Math.round(20 * frozenCalculation(h, 'P', 'HarvestDuration')));
      }
    } else if (w.tick >= ready) {
      marked.delete(u);
      w.damage(h, u, u.hp + 1, 'true', 'effect');
    }
    return true;
  },
  nearbyDeath(_w,h,u) {
    if (u.type === 'monster') legacyGroves.get(h)?.delete(u);
  },
  untargetableFrom(w,_h,source) { return w.lolRules && isGroveCamp(source); },
  takeDamage(w,h) {
    const channel = h.groveChannel;
    if (w.lolRules && channel && !h.groveReadyAt?.has(channel.camp.id)) channel.cancel();
  },
  attack(w, h, u) {
    if (!h.skills.W.rank) return;
    if (w.nav.isBrush(h.position) || (h.stacks.brushAttackUntil ?? 0) > w.tick)
      w.damage(h, u, Math.round(frozenCalculation(h, 'W', 'TotalDamage')), 'magic', 'effect');
  },
  tick(w, h) {
    if (w.nav.isBrush(h.position)) h.stacks.brushAttackUntil = w.tick + Math.round(20 * frozenValue(h, 'W', 'BuffDuration'));
  },
  hit(w, h, u, token) {
    if (token.slot === 'Q' && u.hp) {
      if (u.type === 'hero' && u.hooks?.controlImmune?.(w, u)) return;
      const duration = Math.round(20 * frozenValue(h, 'Q', 'RootDuration'));
      if (w.lolRules && isGroveCamp(u)) {
        const rank = h.skills.Q.rank;
        const cooldown = hastedCooldownTicks(w,h,'Q',h.spec.kit.Q.cooldownTicksByRank[rank-1]!,w.tick);
        h.skills.Q.cooldownTicks = Math.max(0,h.skills.Q.cooldownTicks-Math.round(cooldown/2));
        const dashTicks = Math.max(1,Math.ceil(20*Math.sqrt(distance2(h.position,u.position))/frozenValue(h,'Q','DashSpeed',rank)));
        openRecast(w,h,{...h.spec.kit.Q.primitives[0]!,id:'P23',kind:'RECAST_FOLLOWUP',
          trigger:'hit',windowTicks:duration,followup:{kind:'dash_to_mark',dashTicks}},token,u,u.position,rank);
      }
      hardControl(w, h, u, 'root', duration);
      u.approachOnAttack = { side: h.side, until: w.tick + duration, range: 1100 };
    }
  },
  primitive(c) {
    const { w, h, aim, token, rank, target } = c;
    if (token.slot === 'Q') {
      delete token.tether;
      return c.p.id !== 'P01';
    }
    if (!first(c)) return true;
    switch (token.slot) {
      case 'W':
        w.deploy(
          h,
          'orb',
          placement(h.position, aim, h.spec.kit.W.castRangeByRank![rank - 1]!),
          1,
          Math.round(20 * frozenValue(h, 'W', 'MaxBrushDuration')),
          'brush',
          frozenValue(h, 'W', 'BrushRadius'),
        );
        break;
      case 'E': {
        const a = ally(h, target);
        shield(w, h, a, frozenCalculation(h, 'E', 'TotalShield'), Math.round(20 * frozenValue(h, 'E', 'ShieldDuration')), 'E');
        w.later(Math.round(20 * frozenValue(h, 'E', 'ShieldDuration')), () => {
          if (a.hp)
            for (const u of w.enemiesIn(h, a.position, 300)) {
              if (hit(w, h, u, token, 'TotalDamage'))
                slow(w, u, Math.round(20 * frozenValue(h, 'E', 'SlowDuration')), Math.round(10000 * frozenValue(h, 'E', 'SlowAmount')));
            }
        });
        break;
      }
      case 'R': {
        const existing = w.deployables.find((d) => d.hp && d.owner === h && d.variant === 'daisy');
        const d =
          existing ??
          w.deploy(
            h,
            'pet',
            placement(h.position, aim, 600),
            Math.round(frozenCalculation(h, 'R', 'TotalDaisyHP')),
            Math.round(20 * frozenValue(h, 'R', 'DaisyDuration')),
            'daisy',
          );
        d.target = target && target.side !== h.side ? target : null;
        d.range = 175;
        // 16.23 game/data/characters/ivernminion/ivernminion.bin.json has 0.75 base attack speed.
        d.period = Math.round(20 / (0.75 * (1 + frozenValue(h, 'R', 'DaisyAS') / 100)));
        const resists = Math.round(frozenCalculation(h, 'R', 'TotalBonusResists'));
        d.resists = { armor: resists, magicResist: resists };
        d.damage = Math.round(frozenCalculation(h, 'R', 'TotalDaisyAD'));
      }
    }
    return true;
  },
  death(w, h) {
    for (const d of w.deployables) if (d.owner === h && d.variant === 'daisy') d.hp = 0;
  },
  companion(w, d) {
    if (d.variant === 'brush') return true;
    if (d.variant !== 'daisy') return;
    if (w.lolRules && !d.owner.hp) {
      d.hp = 0;
      return true;
    }
    if (w.lolRules && distance2(d.position, d.owner.position) > 1350 ** 2) {
      d.target = null;
      w.place(d, w.nav.landing(d.owner.position, toward(d.owner.position, d.position, 140), true));
    }
    const withinLeash = (t: Deployable['target']) =>
      !!t && (!w.lolRules || distance2(t.position, d.owner.position) <= 1150 ** 2);
    const u = d.target?.hp && withinLeash(d.target) && canTargetCamp(w, d, d.target) && (!w.lolRules || w.fog.visible(d.side, d.target)) ? d.target :
      w.enemiesIn(d.owner, d.position, 900).find((t) => withinLeash(t) && canTargetCamp(w, d, t) && w.fog.visible(d.side, t));
    if (!u) {
      if (distance2(d.position, d.owner.position) > 200 ** 2) w.walkUnit(d, d.owner.position, 20);
      return true;
    }
    if (distance2(d.position, u.position) > (d.range + u.radius) ** 2) w.walkUnit(d, u.position, 24);
    else if (w.tick >= d.nextAttack) {
      const old = daisyCombo.get(d);
      const eligible = u.type === 'hero' || (u.type === 'monster' && EpicMonsterSchema.safeParse(u.kind).success);
      const count = eligible ? (old?.target === u ? old.count + 1 : 1) : 0;
      const wave = count >= 3 && (old?.ready ?? 0) <= w.tick;
      daisyCombo.set(d, {
        target: u,
        count: wave ? 0 : Math.min(3, count),
        ready: wave ? w.tick + Math.round(20 * frozenValue(d.owner, 'R', 'ShockwaveCD')) : (old?.ready ?? 0),
      });
      d.nextAttack = w.tick + d.period;
      if (!wave) w.damage(d, u, d.damage, 'physical', 'attack');
      else {
        const aim = distance2(d.position, u.position) ? u.position : toward(d.owner.position, u.position, 800);
        const end = toward(d.position, aim, 800);
        const amount = frozenCalculation(d.owner, 'R', 'TotalShockwaveDamage');
        for (const victim of line(w, d.owner, d.position, end, 80)) {
          if (!canTargetCamp(w, d, victim)) continue;
          w.damage(d, victim, amount, 'magic', 'effect');
          airborne(w, victim, Math.round(20 * frozenValue(d.owner, 'R', 'ShockwaveCCDuration')), d.owner);
        }
      }
    }
    return true;
  },
};
