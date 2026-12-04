function validateMacAppStoreBuildVersion(value) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d+){0,2}$/.test(value)) {
    throw new Error('PEGOLOTTI_MAS_BUILD_VERSION must contain one to three dot-separated integers')
  }
  return value
}

function resolveMacAppStoreBuildVersion(marketingVersion, environment = process.env) {
  return validateMacAppStoreBuildVersion(
    environment.PEGOLOTTI_MAS_BUILD_VERSION ?? marketingVersion
  )
}

module.exports = { resolveMacAppStoreBuildVersion, validateMacAppStoreBuildVersion }
