import type {
  SkillCloudOperation,
  SkillCloudOptions
} from '../../../shared/skills/sharing/skill-cloud-contract'
import {
  readActiveOrcaProfile,
  readActiveOrcaProfileSnapshot
} from '../../orca-profiles/profile-index-store'
import {
  CLOUD_SHARING_UNCONFIGURED,
  getCloudSharingService
} from '../../orca-profiles/cloud-auth/profile-cloud-sharing'
import { runWithFreshOrcaCloudSession } from '../../orca-profiles/cloud-session/profile-cloud-session-refresh'
import {
  allowsArtifactCloudAuthOverride,
  resolveArtifactCloudApiUrl
} from '../../artifacts/artifact-cloud-config'

export async function runSkillCloudOperation<T>(input: {
  userDataPath: string
  options: SkillCloudOptions
  allowManageOnly?: boolean
  operation(token: string, apiUrl: string): Promise<T>
}): Promise<SkillCloudOperation<T>> {
  const active = await readActiveOrcaProfileSnapshot(input.userDataPath)
  const stamp = {
    profileId: active.profile.id,
    userId: active.profile.cloud?.userId,
    cloudProfileId: active.profile.cloud?.cloudProfileId,
    organizationId: active.profile.cloud?.activeOrgId ?? ''
  }
  const assertCurrent = () => {
    const current = readActiveOrcaProfile(input.userDataPath)
    if (
      current.profile.id !== stamp.profileId ||
      current.profile.cloud?.userId !== stamp.userId ||
      current.profile.cloud?.cloudProfileId !== stamp.cloudProfileId ||
      (current.profile.cloud?.activeOrgId ?? '') !== stamp.organizationId
    ) {
      throw new Error('The signed-in Orca account changed during the skill request.')
    }
  }
  const override = input.options.authToken?.trim() || process.env.ORCA_CLOUD_AUTH_TOKEN?.trim()
  if (override) {
    if (!allowsArtifactCloudAuthOverride()) {
      throw new Error('Skill authentication overrides are available only in development builds.')
    }
    const value = await input.operation(override, resolveArtifactCloudApiUrl(input.options.apiUrl))
    assertCurrent()
    return { status: 'ok', value }
  }
  const service = await getCloudSharingService(active, input.userDataPath)
  if (!service || (service.mode === 'manage' && !input.allowManageOnly)) {
    return { status: 'unconfigured', message: CLOUD_SHARING_UNCONFIGURED }
  }
  const result = await runWithFreshOrcaCloudSession(
    service.auth,
    active,
    input.userDataPath,
    async (session) => {
      const value = await input.operation(session.accessToken, service.apiUrl)
      assertCurrent()
      return value
    }
  )
  return result.status === 'ok'
    ? { status: 'ok', value: result.value }
    : { status: 'reconnect-required' }
}
