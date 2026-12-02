import type { OrcaCloudSession } from './profile-cloud-session-store'
import type { OrcaCloudAuthConfig } from '../cloud-auth/profile-cloud-auth-config'

export function sessionBelongsToIssuer(
  session: OrcaCloudSession,
  config: OrcaCloudAuthConfig
): boolean {
  return session.issuer === undefined
    ? config.acceptUnstampedSessions !== false
    : session.issuer === config.apiBaseUrl
}

/** Sessions stamped with another user's identity are never used for this profile's account. */
export function sessionBelongsToProfile(
  session: OrcaCloudSession,
  cloud: { userId: string } | undefined
): boolean {
  return !session.identity || !cloud || session.identity.userId === cloud.userId
}
