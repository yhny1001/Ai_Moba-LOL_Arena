module.exports = (f,allowed) => {
  return f.sequence(f.companion('orb') ? ['R','W','Q','E'] : ['Q','E','W','R'],allowed);
};