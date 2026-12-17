module.exports = (f,allowed) => {
  return f.sequence(f.h.hp < f.h.maxHp*0.4 ? ['W','R','Q','E'] : ['R','W','E','Q'],allowed);
};