module.exports = (f,allowed) => {
  return f.sequence(f.h.hp < f.h.maxHp*0.4 ? 'WRQE' : 'RWEQ',allowed);
};
