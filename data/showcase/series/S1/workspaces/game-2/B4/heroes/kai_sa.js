module.exports = (f,flow) => {
  const {h,enemy:e,here,ctx,dist}=f;
  if (!e || h.attackWindupTicks || e.stasisTicks>0) return;
  const gap=dist(here,e.position), range=h.stats.attackRange;
  const plasma=f.mark(e,null,'plasma');
  const q=f.primitive('Q','P04'), w=f.primitive('W','P01');
  const dash=f.primitive('R','P07');
  const close=gap<=range+43;
  if (plasma && dash && f.ready('R') && !h.groundedTicks && !h.rootedTicks && gap>0 && gap<=f.reach('R')) {
    const peel=gap<300 && (f.incoming() || h.hp<h.maxHp*.55);
    const finish=!close && h.hp>=h.maxHp*.55 && e.hp+(e.shield||0)<=ctx.math.estimateDamage('AA',e.id) &&
      ctx.allies.some(a=>a.hp>0 && dist(a.position,e.position)<850);
    if (peel || finish) {
      const p=f.offset(e.position,here,Math.min(475,range-25));
      if (dist(here,p)<=dash.dashDistance && ctx.nav.isWalkable(p) && f.safe(p) &&
          f.foes.every(t=>t.id===e.id || dist(p,t.position)>Math.max(600,(t.attackRange||450)+100)) &&
          f.cast('R',undefined,p)) return;
    }
  }
  if (close && !h.blindedTicks && f.aa(e)) return;
  if (w && f.ready('W') && gap<=w.range && (plasma>=3 || f.executes('W',e)) && f.shot('W',e)) return;
  if (q && gap<=q.radius && f.cast('Q')) return;
  if (f.primitive('E','P18') && gap<range+300 && !(h.skills.E.activeUntil>f.tick) &&
      (gap<350 || !close || h.attackCooldownTicks>0) && f.cast('E')) return;
  if (w && !close && gap<=w.range && (ctx.tactics?.ccLockTicks?.(e.id)>w.castDelayTicks || h.mana>h.maxMana*.55)) f.shot('W',e);
};
