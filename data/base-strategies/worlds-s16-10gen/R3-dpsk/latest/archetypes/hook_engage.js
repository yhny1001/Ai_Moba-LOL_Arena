module.exports = (f,allowed) => {
  return f.sequence(f.recast('Q') ? ['Q','E','R','W'] : ['W','Q','E','R'],allowed);
};