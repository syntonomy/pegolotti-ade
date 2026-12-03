import {
  getConfiguredArtifactCloudApiUrl,
  LEGACY_ARTIFACTS_API_URL
} from '../../artifacts/artifact-cloud-config'
import { readCloudSessionSnapshot } from '../cloud-session/profile-cloud-session-owner'
import type { OrcaCloudSessionReadResult } from '../cloud-session/profile-cloud-session-store'
import { sessionBelongsToProfile } from '../cloud-session/profile-cloud-session-identity'
import type { ActiveOrcaProfileState } from '../profile-index-store'
import {
  getLegacyCloudAuthConfig,
  getOrcaCloudAuthConfig,
  type OrcaCloudAuthConfig
} from './profile-cloud-auth-config'

type CloudSharingService = {
  mode: 'publish' | 'manage'
  auth: OrcaCloudAuthConfig
  apiUrl: string
}

export const CLOUD_SHARING_UNCONFIGURED = 'Public sharing is not configured for this build.'

export function getCloudSharingServiceForSession(
  active: ActiveOrcaProfileState,
  record?: OrcaCloudSessionReadResult
): CloudSharingService | null {
  const configured = getOrcaCloudAuthConfig()
  const apiUrl = getConfiguredArtifactCloudApiUrl()
  if (configured.configured && apiUrl) {
    return { mode: 'publish', auth: configured.config, apiUrl }
  }
  if (configured.configured || !active.profile.cloud) {
    return null
  }

  const legacy = getLegacyCloudAuthConfig()
  if (
    legacy &&
    record?.status === 'found' &&
    record.persistence === 'encrypted' &&
    (!record.session.issuer || record.session.issuer === legacy.apiBaseUrl) &&
    sessionBelongsToProfile(record.session, active.profile.cloud)
  ) {
    return { mode: 'manage', auth: legacy, apiUrl: LEGACY_ARTIFACTS_API_URL }
  }
  return null
}

export async function getCloudSharingService(
  active: ActiveOrcaProfileState,
  userDataPath: string
): Promise<CloudSharingService | null> {
  const configured = getCloudSharingServiceForSession(active)
  if (configured || !active.profile.cloud || getOrcaCloudAuthConfig().configured) {
    return configured
  }
  return getCloudSharingServiceForSession(
    active,
    await readCloudSessionSnapshot(active.profile.id, userDataPath)
  )
}
