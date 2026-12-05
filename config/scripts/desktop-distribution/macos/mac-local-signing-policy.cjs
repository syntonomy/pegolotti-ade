const { resolveDistributionChannel } = require('../../../pegolotti-distribution-build.cjs')

function isMacLocalUnsignedBuild(environment = process.env) {
  const requested = environment.PEGOLOTTI_MAC_LOCAL_UNSIGNED
  if (requested === undefined || requested === '0') {
    return false
  }
  if (requested !== '1') {
    throw new Error('PEGOLOTTI_MAC_LOCAL_UNSIGNED must be 0 or 1')
  }
  if (
    resolveDistributionChannel(environment) !== 'direct' ||
    [
      'ORCA_MAC_RELEASE',
      'ORCA_MAC_HOURLY',
      'ORCA_MAC_DAILY',
      'ORCA_MAC_ADHOC',
      'PEGOLOTTI_WINDOWS_RELEASE'
    ].some((name) => environment[name] === '1')
  ) {
    throw new Error('Unsigned local Mac builds require the Direct development channel')
  }
  return true
}

module.exports = { isMacLocalUnsignedBuild }
