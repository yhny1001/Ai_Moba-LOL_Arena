import { basicAttack } from '../combat.js';
import { nextImpact, opposite, refresh } from '../entities.js';
import { distance2 } from '../navigation.js';
import { placement } from './m4-a-effects.js';
import { ticksAt } from './m4-b-roster-common.js';
import type { Hero, Unit } from '../entities.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

function venom(w: RiftWorld, h: Hero, u: Unit) {
  if (!u.hp || u.type === 'structure' || u.type === 'ward') return;
  const key='deadly_venom_'+h.seatId, old=u.marks[key], duration=Math.round(20*frozenValue(h,'P','Duration'));
  const max=frozenValue(h,'P','MaxStacks'), ticking=!!old && old.expiresTick>=w.tick;
  const mark={stacks:Math.min(max,(ticking ? old.stacks : 0)+1),maxStacks:max,sourceSeat:h.seatId,expiresTick:w.tick+duration};
  u.marks[key]=mark;
  if (!ticking) {
    const pulse=()=> {
      const active=u.marks[key];
      if (!active || active.expiresTick<w.tick || !u.hp) return;
      w.damage(h,u,Math.round(active.stacks*frozenCalculation(h,'P','DamagePerSecond',u)),'true','effect');
      if (active.expiresTick>w.tick) w.later(20,pulse);
    };
    w.later(20,pulse);
  }
  w.later(duration+1,()=>{ if (u.marks[key]===mark) delete u.marks[key]; });
}
export const twitch: ChampionHooks = {
  attack:venom,
  championDeath(w, h, victim) {
    if ((victim.marks['deadly_venom_' + h.seatId]?.expiresTick ?? -1) >= w.tick)
      h.skills.Q.cooldownTicks = 0;
  },
  stats(h) {
    if (h.form?.p.formId === 'spray_and_pray') h.stats.attackDamage += frozenValue(h, 'R', 'BonusAD');
  },
  bonusAttackSpeedBps(h) {
    return h.stacks.ambush_speed ? Math.round(10000 * frozenValue(h, 'Q', 'AttackSpeedMod')) : 0;
  },
  tick(w, h) {
    if (h.stacks.ambush_hidden && h.stealth <= w.tick) {
      delete h.stacks.ambush_hidden;
      h.stacks.ambush_speed = w.tick + ticksAt(h, 'Q', 'AttackSpeedDuration');
      delete h.skills.Q.activeUntil;
      refresh(h, w.tick);
    }
    if (h.stacks.ambush_speed && h.stacks.ambush_speed <= w.tick) {
      delete h.stacks.ambush_speed;
      refresh(h, w.tick);
    }
    if (h.stealth <= w.tick || !h.stacks.ambush_hidden) return;
    const detect = frozenValue(h, 'Q', 'StealthDetectionRange'), bonus = frozenValue(h, 'Q', 'MoveBonusRange');
    let close = false;
    for (const u of w.teams[opposite(h.side)]) {
      if (!u.hp) continue;
      const d = distance2(h.position, u.position);
      if (d <= bonus ** 2) close = true;
      if (d <= detect ** 2 && (!w.nav.brushId(h.position) || w.nav.brushId(h.position) === w.nav.brushId(u.position)))
        h.revealedUntil = Math.max(h.revealedUntil, w.tick + 1);
    }
    h.stealthBps = Math.round(100 * frozenValue(h, 'Q', close && h.revealedUntil <= w.tick ? 'HiddenSpeed' : 'MoveSpeedMod'));
  },
  death(_w, h) {
    delete h.stacks.ambush_hidden;
    delete h.stacks.ambush_speed;
  },
  replaceAttack(w, h, target) {
    if (h.form?.p.formId !== 'spray_and_pray' || target.type === 'structure' || target.type === 'ward') return false;
    const range = h.stats.attackRange + Math.max(frozenValue(h, 'R', 'OvershootMin'), Math.round(h.stats.attackRange * frozenValue(h, 'R', 'OvershootMult')));
    const m = w.skills.launch(h, {
      ...h.form.p, id: 'P02', kind: 'LINEAR_PIERCING_SHOT', range, width: 80, projectileSpeed: 200, heroesOnly: false,
      blockedByMinions: false, canPierceTerrain: true, damageFalloffBps: 0,
      damage: { type: 'physical', base: 0, perRank: 0, attackDamageBps: 10000, abilityPowerBps: 0 },
    }, target.position, h.skills.R.rank, { caster: h, slot: null, hit: false, opening: null });
    const min = frozenValue(h, 'R', 'MinimumFallOffDamage'), falloff = frozenValue(h, 'R', 'FallOffDamage');
    let factor = 1;
    m.onContact = u => {
      if (u.type !== 'ward') {
        basicAttack(w, h, u, null, { empower: null, fourth: false, damageRatio: factor });
        factor = Math.max(min, factor - falloff);
      }
      return 'pierce';
    };
    return true;
  },
  primitive({ w, h, p, aim, origin, rank, token }) {
    if (p.id === 'P14') {
      const fade = ticksAt(h, 'Q', 'MaxFadeTime'), duration = ticksAt(h, 'Q', 'StealthDuration');
      h.skills.Q.activeUntil = w.tick + fade + duration;
      w.later(fade, () => {
        if (!h.hp || h.skills.Q.activeUntil !== w.tick + duration) return;
        h.stealth = w.tick + duration;
        h.stealthBps = Math.round(frozenValue(h, 'Q', 'MoveSpeedMod') * 100);
        h.stacks.ambush_hidden = h.stealth;
      });
      return true;
    }
    if (token.slot==='W' && p.id==='P19') {
      const center = placement(origin, aim, p.range), radius = frozenValue(h, 'W', 'AoERadius');
      const f = w.skills.field(h, p.id, center, { shape: 'circle', center, radius }, w.tick + p.durationTicks);
      f.slot = 'W'; f.impact = f.expires;
      f.zone = { spec: { ...p, slowBps: Math.round(100 * frozenCalculation(h, 'W', 'TotalSlowAmount')) }, rank, token };
      w.skills.addZone(f);
      const poison = () => {
        for (const u of w.enemiesIn(h, center, radius)) {
          if (u.type === 'ward' || w.skills.resisted(u, f.zone!.token)) continue;
          venom(w, h, u);
          w.skills.landed(h, u, token);
        }
      };
      poison();
      for (let s = 1; s <= frozenValue(h, 'W', 'Duration'); s++) w.later(s * 20, () => {
        f.zone!.token = nextImpact(token);
        poison();
      });
      return true;
    }
    if (token.slot!=='E') return;
    if (p.id==='P04') for (const u of w.enemiesIn(h,h.position,p.radius)) {
      const mark=u.marks['deadly_venom_'+h.seatId];
      if (!mark || mark.expiresTick<w.tick || w.skills.resisted(u,token)) continue;
      const physical=frozenValue(h,'E','BaseDamage')+mark.stacks*frozenCalculation(h,'E','PhysicalDamagePerStack',u);
      const magic=mark.stacks*frozenCalculation(h,'E','MagicDamagePerStack',u);
      w.damage(h,u,physical,'physical','spell',false,token);
      if (magic>0 && u.hp) w.damage(h,u,magic,'magic','spell',false,token);
      w.skills.landed(h,u,token);
    }
    return true;
  },
};
