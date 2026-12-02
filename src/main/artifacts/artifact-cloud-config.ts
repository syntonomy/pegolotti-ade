import { app } from 'electron'
import product from '../../../resources/pegolotti/product.json'

export const LEGACY_ARTIFACTS_API_URL = 'https://share.onorca.dev'

function isPackaged(): boolean {
  try {
    return app?.isPackaged === true
  } catch {
    return false
  }
}

export function resolveArtifactCloudApiUrl(
  override?: string,
  env: NodeJS.ProcessEnv = process.env,
  packaged = isPackaged()
): string {
  const configured = getConfiguredArtifactCloudApiUrl(env, packaged)
  const candidate = override?.trim() || configured
  if (!candidate) {
    throw new Error('Public sharing is not configured for this build.')
  }
  const url = new URL(candidate)
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  const firstParty = ['onorca.dev', 'orca.dev'].some(
    (domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`)
  )
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback && !packaged)) {
    throw new Error('Artifact API URLs must use HTTPS; local development may use loopback HTTP.')
  }
  if (!firstParty && !loopback && url.origin !== configured) {
    throw new Error('Artifact API URL does not match a configured sharing service.')
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Artifact API URL must be an origin without credentials, paths, or parameters.')
  }
  return url.origin
}

export function getConfiguredArtifactCloudApiUrl(
  env: NodeJS.ProcessEnv = process.env,
  packaged = isPackaged()
): string | null {
  const candidate =
    env.PEGOLOTTI_SHARING_API_URL?.trim() ||
    (!packaged && !env.PEGOLOTTI_CLOUD_API_URL?.trim() ? env.ORCA_ARTIFACTS_API_URL?.trim() : '') ||
    (product.upstreamCloudServices ? LEGACY_ARTIFACTS_API_URL : '')
  if (!candidate) {
    return null
  }
  try {
    const url = new URL(candidate)
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    return (url.protocol === 'https:' || (url.protocol === 'http:' && loopback && !packaged)) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === '/'
      ? url.origin
      : null
  } catch {
    return null
  }
}

export function allowsArtifactCloudAuthOverride(
  env: NodeJS.ProcessEnv = process.env,
  packaged = isPackaged()
): boolean {
  return env.NODE_ENV !== 'production' && !packaged
}
