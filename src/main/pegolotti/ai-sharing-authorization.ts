import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import {
  PEGOLOTTI_AI_DISCLOSURE_VERSION,
  type PegolottiAiSharingStatus
} from '../../shared/pegolotti-ai-sharing'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type {
  AgentSessionSharingContext,
  AgentSessionSharingPolicy
} from '../native-chat/agent-session-wire/providers/structured-agent-session-sharing-guard'
import { AgentSessionAcquisitionRefusal } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'

export type PegolottiAiSharingPolicySettings = Partial<
  Pick<
    GlobalSettings,
    | 'pegolottiAiSharingConsents'
    | 'agentDefaultEnv'
    | 'agentDefaultArgs'
    | 'agentCmdOverrides'
    | 'agentLaunchChoices'
    | 'agentPermissionDefault'
    | 'agentPermissionOverrides'
    | 'nativeChatInheritShellEnvironment'
    | 'nativeChatShellEnvironmentVariables'
    | 'httpProxyUrl'
    | 'httpProxyBypassRules'
    | 'terminalWindowsShell'
    | 'activeCodexManagedAccountId'
    | 'activeCodexManagedAccountIdsByRuntime'
    | 'activeClaudeManagedAccountId'
    | 'activeClaudeManagedAccountIdsByRuntime'
    | 'codexManagedAccounts'
    | 'claudeManagedAccounts'
    | 'pegolottiExpertMode'
  >
>

export type PegolottiAiSharingPolicyPorts = {
  isRequired: () => boolean
  profileId: () => string | null
  getSettings: () => PegolottiAiSharingPolicySettings
  subscribe: (changed: () => void) => () => void
}

export function pegolottiAiSharingLaunchSettingsFingerprint(
  settings: PegolottiAiSharingPolicySettings
): string {
  return JSON.stringify([
    settings.agentDefaultEnv,
    settings.agentDefaultArgs,
    settings.agentCmdOverrides,
    settings.agentLaunchChoices,
    settings.nativeChatInheritShellEnvironment,
    settings.nativeChatShellEnvironmentVariables,
    settings.httpProxyUrl,
    settings.httpProxyBypassRules,
    settings.terminalWindowsShell,
    settings.activeCodexManagedAccountId,
    settings.activeCodexManagedAccountIdsByRuntime,
    settings.activeClaudeManagedAccountId,
    settings.activeClaudeManagedAccountIdsByRuntime,
    settings.codexManagedAccounts,
    settings.claudeManagedAccounts,
    settings.pegolottiExpertMode
  ])
}

function isRemote(context: AgentSessionSharingContext): boolean {
  const location = context.record?.location ?? context.location
  const hostId = location?.executionHostId ?? context.hostId ?? LOCAL_EXECUTION_HOST_ID
  return hostId !== LOCAL_EXECUTION_HOST_ID || Boolean(location?.wslDistro)
}

export async function readPegolottiAiSharingStatus(
  profileId: string,
  context: AgentSessionSharingContext,
  settings: PegolottiAiSharingPolicySettings
): Promise<PegolottiAiSharingStatus> {
  const refused: PegolottiAiSharingStatus = {
    profileId,
    agent: context.agent,
    destinationKey: null,
    providerName: null,
    endpoint: null,
    canAuthorize: false,
    allowed: false
  }
  if (isRemote(context)) {
    return { ...refused, reason: 'remote-host' }
  }
  const record = context.record
  const { resolvePegolottiAiDestination } = await import('./ai-sharing-destination')
  const destination = await resolvePegolottiAiDestination(
    {
      ...context,
      accountHome: context.accountHome ?? record?.accountHome,
      launchDirectory: context.launchDirectory ?? record?.launchDirectory,
      options: context.options ?? record?.options,
      launchArgs: context.launchArgs ?? record?.launchArgs
    },
    settings
  )
  if (!destination) {
    return { ...refused, reason: 'unresolved-provider' }
  }
  const consent = settings.pegolottiAiSharingConsents?.[destination.destinationKey]
  return {
    ...refused,
    ...destination,
    canAuthorize: true,
    allowed:
      consent?.disclosureVersion === PEGOLOTTI_AI_DISCLOSURE_VERSION &&
      Number.isFinite(Date.parse(consent.grantedAt))
  }
}

export function createPegolottiAiSharingPolicy(
  ports: PegolottiAiSharingPolicyPorts
): AgentSessionSharingPolicy | undefined {
  if (!ports.isRequired()) {
    return undefined
  }
  return {
    subscribe: ports.subscribe,
    authorize: async (context) => {
      const profileId = ports.profileId()
      const settings = ports.getSettings()
      const approvals = { ...settings.pegolottiAiSharingConsents }
      const fingerprint = pegolottiAiSharingLaunchSettingsFingerprint(settings)
      if (!profileId) {
        throw new AgentSessionAcquisitionRefusal(
          'pegolotti_ai_sharing_profile_unavailable',
          'aiSharingDestinationUnresolved'
        )
      }
      const status = await readPegolottiAiSharingStatus(profileId, context, settings)
      if (!status.allowed || !status.destinationKey) {
        throw new AgentSessionAcquisitionRefusal(
          'pegolotti_ai_sharing_consent_required',
          status.destinationKey ? 'aiSharingConsentRequired' : 'aiSharingDestinationUnresolved'
        )
      }
      const destinationKey = status.destinationKey
      const grantedAt = approvals[destinationKey]?.grantedAt
      if (!grantedAt) {
        throw new AgentSessionAcquisitionRefusal(
          'pegolotti_ai_sharing_consent_required',
          'aiSharingConsentRequired'
        )
      }
      const assertCurrent = (): void => {
        const current = ports.getSettings()
        const consent = current.pegolottiAiSharingConsents?.[destinationKey]
        if (
          ports.profileId() !== profileId ||
          !ports.isRequired() ||
          consent?.disclosureVersion !== PEGOLOTTI_AI_DISCLOSURE_VERSION ||
          consent.grantedAt !== grantedAt ||
          pegolottiAiSharingLaunchSettingsFingerprint(current) !== fingerprint
        ) {
          throw new AgentSessionAcquisitionRefusal(
            'pegolotti_ai_sharing_consent_revoked',
            'aiSharingRevoked'
          )
        }
      }
      assertCurrent()
      return { assertCurrent, destinationKey }
    }
  }
}
