module.exports = (f,allowed) => {
  const mark = f.kit.passive.effect.primitive;
    const prey = f.foes.find(e => f.mark(e,/silver|plasma|bolt/i,mark?.markId) >= (mark?.maxStacks || 3)-1 &&
      f.gapTo(e) <= f.h.stats.attackRange+43);
    if ((f.h.championId === 'lucian' || f.h.championId === 'samira' && (f.h.stacks?.samira_last_source || 0) !== 1 && (f.h.stacks?.style || 0) < 6) && f.aa(prey || f.enemy)) return;
    return f.sequence('QREW',allowed,prey || f.enemy) || f.aa(prey || f.enemy);
};
