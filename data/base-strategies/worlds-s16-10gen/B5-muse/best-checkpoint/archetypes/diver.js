module.exports = (f,allowed) => {
  return f.sequence(f.cluster(240,1000) ? ['R','E','Q','W'] : ['Q','E','W','R'],allowed);
};