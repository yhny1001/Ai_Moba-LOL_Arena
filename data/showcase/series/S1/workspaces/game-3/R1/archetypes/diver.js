module.exports = (f,allowed) => {
  return f.sequence(f.cluster(240,1000) ? 'REQW' : 'QEWR',allowed);
};
