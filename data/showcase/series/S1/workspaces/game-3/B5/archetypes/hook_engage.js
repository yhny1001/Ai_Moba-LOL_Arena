module.exports = (f,allowed) => {
  return f.sequence(f.recast('Q') ? 'QERW' : 'QWER',allowed);
};
