const { execFileSync } = require('node:child_process')
const { createRequire } = require('node:module')

function readMacReleaseCredentials() {
  const teamId = process.env.APPLE_TEAM_ID?.trim()
  if (!teamId || !/^[A-Z0-9]{10}$/.test(teamId)) {
    throw new Error('APPLE_TEAM_ID must identify the Apple Developer team signing this release.')
  }
  const builderRequire = createRequire(require.resolve('electron-builder'))
  const { MacTargetHelper } = createRequire(builderRequire.resolve('app-builder-lib'))(
    'app-builder-lib/out/mac/MacTargetHelper'
  )
  const notarization = MacTargetHelper.getNotarizeOptions('')
  if (!notarization) {
    throw new Error(
      'Provide APPLE_KEYCHAIN_PROFILE, APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD, or APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER for notarization.'
    )
  }
  delete notarization.appPath
  return { teamId, notarization }
}

function findMacReleaseSigningIdentity(
  teamId,
  keychainFile,
  qualifier = process.env.CSC_NAME?.trim()
) {
  if (process.platform !== 'darwin') {
    return null
  }
  try {
    const output = execFileSync(
      '/usr/bin/security',
      ['find-identity', '-v', '-p', 'codesigning', ...(keychainFile ? [keychainFile] : [])],
      { encoding: 'utf8' }
    )
    for (const match of output.matchAll(
      /\b([A-Fa-f0-9]{40})\s+"(Developer ID Application:[^"]+)"/g
    )) {
      const [, hash, name] = match
      if (
        name.endsWith(`(${teamId})`) &&
        (!qualifier || name.includes(qualifier) || hash === qualifier)
      ) {
        return hash
      }
    }
  } catch {}
  return null
}

module.exports = { findMacReleaseSigningIdentity, readMacReleaseCredentials }
