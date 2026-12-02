function readWindowsReleaseSigningAuth(env = process.env) {
  const mode = env.PEGOLOTTI_WINDOWS_SIGNING_AUTH?.trim() || 'client-secret'
  if (mode !== 'client-secret' && mode !== 'azure-cli') {
    throw new Error('PEGOLOTTI_WINDOWS_SIGNING_AUTH must be client-secret or azure-cli.')
  }
  const required = ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID']
  required.push(mode === 'azure-cli' ? 'AZURE_SUBSCRIPTION_ID' : 'AZURE_CLIENT_SECRET')
  const missing = required.filter((name) => !env[name]?.trim())
  if (missing.length) {
    throw new Error(`Windows release signing requires ${missing.join(', ')}.`)
  }
  if (mode === 'azure-cli' && env.AZURE_CLIENT_SECRET?.trim()) {
    throw new Error('Remove AZURE_CLIENT_SECRET when using azure-cli signing authentication.')
  }
  return {
    mode,
    tenantId: env.AZURE_TENANT_ID.trim(),
    clientId: env.AZURE_CLIENT_ID.trim(),
    subscriptionId: env.AZURE_SUBSCRIPTION_ID?.trim()
  }
}

function readWindowsReleaseSigningOptions(env = process.env) {
  const required = [
    'PEGOLOTTI_WINDOWS_SIGNING_ENDPOINT',
    'PEGOLOTTI_WINDOWS_SIGNING_ACCOUNT',
    'PEGOLOTTI_WINDOWS_SIGNING_PROFILE',
    'PEGOLOTTI_WINDOWS_PUBLISHER'
  ]
  const missing = required.filter((name) => !env[name]?.trim())
  if (missing.length) {
    throw new Error(`Windows release signing requires ${missing.join(', ')}.`)
  }
  readWindowsReleaseSigningAuth(env)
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

module.exports = { readWindowsReleaseSigningAuth, readWindowsReleaseSigningOptions }
