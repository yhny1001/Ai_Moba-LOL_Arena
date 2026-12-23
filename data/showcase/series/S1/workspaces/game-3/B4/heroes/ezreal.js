module.exports = f => {
  const e = f.enemy;
  if (!e) return;
  const gap = f.dist(f.here,e.position);
  if (f.shot('Q',e) || f.shot('W',e) || f.aa(e)) return;
  if (gap<=f.h.stats.attackRange || !f.ready('R')) return;
  const beam=f.primitive('R','P16');
  if (!beam || !gap || gap>beam.range) return;
  if (f.executes('R',e)) return f.shot('R',e);
  if (gap>3200 && beam.projectileSpeed>0 && beam.projectileSpeed<=200) return f.shot('R',e);
  const ray={x:e.position.x-f.here.x,y:e.position.y-f.here.y};
  const aligned=f.foes.some(t=>t.id!==e.id && t.hp>0 && !t.stasisTicks &&
    f.hitsLine(f.here,ray,t.position,Math.min(3200,beam.range,Math.max(1500,gap+350)),beam.width/2+43));
  if (aligned) f.shot('R',e);
};