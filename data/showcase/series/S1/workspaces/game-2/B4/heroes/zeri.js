module.exports = (f,flow) => {
  const {h,enemy:e,here,ctx,dist}=f;
  if (!e || h.attackWindupTicks || e.stasisTicks>0) return;
  const gap=dist(here,e.position), range=h.stats.attackRange;
  const close=gap<=range+43, charged=(h.stacks?.charge_pct || 0)>=100;
  const q=f.primitive('Q','P01'), w=f.primitive('W','P02');
  const dash=f.primitive('E','P07'), blast=f.primitive('R','P04');
  const auto=()=>close && !h.blindedTicks && !h.attackCooldownTicks && f.aa(e);
  if (charged && auto()) return;
  if (dash && f.ready('E') && gap>0 && gap<330 && !h.rootedTicks && !h.grounded &&
      (f.incoming() || h.hp<h.maxHp*.55 || e.dashing)) {
    const step=Math.min(dash.dashDistance,range-gap-25);
    if (step>100) {
      const p=f.offset(e.position,here,gap+step);
      if (ctx.nav.isWalkable(p) && f.safe(p) && dist(p,e.position)>gap+80 &&
          f.foes.every(t=>t.id===e.id || dist(p,t.position)>=Math.min(dist(here,t.position),Math.max(600,(t.attackRange||450)+100))) &&
          f.cast('E',undefined,p)) return;
    }
  }
  if (blast && f.ready('R') && gap<=blast.radius && !(h.skills.R.activeUntil>f.tick)) {
    const hits=f.foes.filter(t=>dist(here,t.position)<=blast.radius).length;
    if ((hits>=2 || f.executes('R',e) || close && e.hp>e.maxHp*.35 &&
        ctx.allies.some(a=>a.hp>0 && dist(a.position,e.position)<900)) && f.cast('R')) return;
  }
  if (q && f.ready('Q') && gap<=q.range && f.shot('Q',e)) return;
  if (auto()) return;
  if (w && f.ready('W') && gap<=w.range && (f.executes('W',e) ||
      ctx.tactics?.ccLockTicks?.(e.id)>w.castDelayTicks || !close && h.mana>h.maxMana*.35)) f.shot('W',e);
};
