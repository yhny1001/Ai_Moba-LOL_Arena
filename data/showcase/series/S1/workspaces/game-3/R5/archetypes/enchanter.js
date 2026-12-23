module.exports = (f,allowed) => {
  return f.sequence(f.ally ? 'WERQ' : 'QEWR',allowed);
};
