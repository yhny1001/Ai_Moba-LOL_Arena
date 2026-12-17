module.exports = (f,allowed) => {
  return f.sequence(['R','W','Q','E'],allowed);
};