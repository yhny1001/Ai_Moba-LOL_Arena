module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const ball = f.companion('orb')?.position || f.here;
  const around = radius => f.foes.filter(t => f.dist(ball,t.position) <= radius);
  const shockRadius = f.primitive('R','P21')?.radius || 410;
  const allies = e ? f.ctx.allies.filter(a => a.hp > a.maxHp*0.35 && f.dist(a.position,e.position) <= 1000).length : 0;
  // G3 Orianna went 2/8/5: the ball sat 800u away while a melee body walked onto us.
  // When a diver is on top of us, the ball comes home first: shield, then slow, then shockwave.
  const diver = f.foes.find(t => t.hp > 0 && (t.attackRange || 450) < 350 && f.dist(f.here,t.position) <= 450);
  if (diver && h.hp < h.maxHp*0.60) {
    if (f.dist(ball,f.here) > 120 && f.ready('E') && f.cast('E',h)) return;
    if (f.dist(ball,f.here) <= 250 && f.dist(ball,diver.position) <= (f.reach('W') || 250) &&
        f.cast('W',undefined,ball,0,ball)) return;
    if (f.ready('R') && f.dist(ball,diver.position) <= shockRadius && f.cast('R',undefined,ball,0,ball)) return;
  }
  // Shockwave is the teamfight: two bodies, an execute, or a bruised target with an ally to follow.
  const caught = around(shockRadius);
  const pay = caught.length >= 2 || caught.some(t => f.executes('R',t) || t.hp < t.maxHp*(allies ? 0.60 : 0.38));
  // G3: caught repeatedly in mid by Galio while standing in front of our marksman.
  // In a multi-body fight the ball does the reaching; the body stays behind B4.
  const carry = f.ctx.allies.find(a => a.hp > 0 && a.seatId[1] === '4');
  if (carry && e && !pay && f.foes.length >= 2 && f.dist(f.here,carry.position) <= 1400 &&
      f.dist(f.here,e.position) < f.dist(carry.position,e.position) - 100) {
    const spot = f.offset(carry.position,e.position,-160);
    if (f.safe(spot) && f.ctx.nav.isWalkable(spot)) f.action.move = {mode:'path_to',target:spot};
  }
  if (pay && f.cast('R',undefined,ball,0,ball)) return;
  if (around(f.reach('W') || 250).length && f.cast('W',undefined,ball,0,ball)) return;
  const center = e && f.cluster(320,f.reach('Q'));
  if (e && f.cast('Q',e,center || e.position)) return;
  if (f.ally) f.cast('E',f.ally);
};
