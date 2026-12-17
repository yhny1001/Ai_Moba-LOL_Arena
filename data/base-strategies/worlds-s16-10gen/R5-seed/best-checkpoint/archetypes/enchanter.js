module.exports = (f,allowed) => {
  return f.sequence(f.ally ? ['W','E','R','Q'] : ['Q','E','W','R'],allowed);
};