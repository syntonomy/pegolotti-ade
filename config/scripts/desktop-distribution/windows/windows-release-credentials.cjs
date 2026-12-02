function readWindowsReleaseSigningOptions(env = process.env) {
  const required = [
    'PEGOLOTTI_WINDOWS_SIGNING_ENDPOINT',
    'PEGOLOTTI_WINDOWS_SIGNING_ACCOUNT',
    'PEGOLOTTI_WINDOWS_SIGNING_PROFILE',
    'PEGOLOTTI_WINDOWS_PUBLISHER',
    'AZURE_TENANT_ID',
    'AZURE_CLIENT_ID',
    'AZURE_CLIENT_SECRET'
  ]
  const missing = required.filter((name) => !env[name]?.trim())
  if (missing.length) {
    throw new Error(`Windows release signing requires ${missing.join(', ')}.`)
  }
  let endpoint
  try {
    endpoint = new URL(env.PEGOLOTTI_WINDOWS_SIGNING_ENDPOINT.trim())
  } catch {
    throw new Error('PEGOLOTTI_WINDOWS_SIGNING_ENDPOINT must be an HTTPS account endpoint.')
  }
  if (
    endpoint.protocol !== 'https:' ||
    endpoint.username ||
    endpoint.password ||
    endpoint.pathname !== '/' ||
    endpoint.search ||
    endpoint.hash
  ) {
    throw new Error('PEGOLOTTI_WINDOWS_SIGNING_ENDPOINT must be an HTTPS account endpoint.')
  }
  return {
    publisherName: env.PEGOLOTTI_WINDOWS_PUBLISHER.trim(),
    endpoint: endpoint.origin,
    codeSigningAccountName: env.PEGOLOTTI_WINDOWS_SIGNING_ACCOUNT.trim(),
    certificateProfileName: env.PEGOLOTTI_WINDOWS_SIGNING_PROFILE.trim()
  }
}

module.exports = { readWindowsReleaseSigningOptions }
