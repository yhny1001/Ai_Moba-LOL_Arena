module.exports = (f,allowed) => {
  return f.sequence(f.recast('Q') ? 'QERW' : 'WQER',allowed);
};
