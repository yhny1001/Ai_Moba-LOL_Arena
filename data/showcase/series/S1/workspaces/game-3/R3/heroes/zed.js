module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const shadows = (f.sense.companions || []).filter(c => c.owner === h.seatId && c.kind === 'shadow' &&
      (c.expiresTick === undefined || c.expiresTick > f.tick));
    const closest = (point,list) => list.reduce((best,c) => !best || f.dist(c.position,point) < f.dist(best.position,point) ? c : best,undefined);
    if (h.hp < h.maxHp*0.38) {
      for (const slot of ['W','R']) {
        if (!f.recast(slot)) continue;
        const anchor = f.mem[slot+'Anchor'], shade = anchor ? closest(anchor,shadows) : shadows.length === 1 && shadows[0];
        if (shade && f.safe(shade.position) && f.foes.every(t => f.dist(shade.position,t.position) > f.dist(f.here,t.position)) &&
            f.cast(slot,undefined,shade.position,Infinity)) return;
      }
    }
    if (!e) return;
    if (!f.recast('W') && f.cast('W',e)) { f.mem.WAnchor = {x:e.position.x,y:e.position.y}; return; }
    // 不要去 R 一个有护甲/魔抗堆叠的坦克：死亡印记打不穿, 反手就被控死。
    const tanky = (e.armor || 0) >= 110 || (e.magicResist || 0) >= 130;
    const lethal = f.executes('R', e) ||
      (!tanky && h.hp > h.maxHp*0.56 && e.hp < e.maxHp*0.45 && f.safe(e.position)) ||
      (!tanky && h.hp > e.hp*1.35 && e.hp < e.maxHp*0.55 && f.safe(e.position));
    if (!f.recast('R') && lethal && !f.mark(e,/death.*mark|zed.*r/i,f.primitive('R','P30')?.markId) && f.cast('R',e)) {
      f.mem.RAnchor = {x:f.here.x,y:f.here.y}; return;
    }
    const shadow = closest(e.position,shadows);
    const origin = shadow && f.dist(shadow.position,e.position) < d ? shadow.position : f.here;
    if (f.cast('Q',e,e.position,f.reach('Q'),origin)) return;
    f.cast('E',e,e.position,f.reach('E'),origin);
};