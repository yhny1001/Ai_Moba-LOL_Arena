module.exports = (f,allowed) => {
  return f.sequence(f.companion('orb') ? 'RWQE' : 'QEWR',allowed);
};
