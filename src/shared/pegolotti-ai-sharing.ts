import type { GlobalSettings } from './settings/global-settings-types'
import type { DeveloperPermissionId } from './app-lifecycle/permissions/developer-permissions-types'
import type { PegolottiSystemAccessReview } from './pegolotti-system-access'
import type { PegolottiSupplierCredentialConsent } from './pegolotti-supplier-credentials'
import type { PegolottiAiAccountPlan } from './pegolotti-ai-account-plan'

export const PEGOLOTTI_AI_DISCLOSURE_VERSION = 1
export const PEGOLOTTI_SYSTEM_ACCESS_REVIEW_VERSION = 1

export type PegolottiAiSharingConsent = {
  disclosureVersion: typeof PEGOLOTTI_AI_DISCLOSURE_VERSION
  grantedAt: string
}

export type PegolottiAiSharingSettings = {
  pegolottiAiSharingConsents?: Record<string, PegolottiAiSharingConsent>
  pegolottiSystemAccessReview?: PegolottiSystemAccessReview
  pegolottiAccessSetup?: {
    disclosureVersion: typeof PEGOLOTTI_AI_DISCLOSURE_VERSION
    destinationKey: string
    completedAt: string
    systemAccessVersion?: typeof PEGOLOTTI_SYSTEM_ACCESS_REVIEW_VERSION
  }
  // Separate from pegolottiAccessSetup so granting it never reopens onboarding.
  pegolottiSupplierCredentialConsent?: PegolottiSupplierCredentialConsent
  pegolottiAiAccountPlan?: PegolottiAiAccountPlan
  /** The owner picked this computer's own ChatGPT sign-in for Pegolotti over its saved accounts. */
  pegolottiCodexComputerSignInChosen?: boolean
}

export type PegolottiAiSharingScope = {
  profileId: string
  agent: string
  hostId?: string
  sessionId?: string
  workspaceId?: string
}

export type PegolottiAiSharingStatus = {
  profileId: string
  agent: string
  destinationKey: string | null
  providerName: string | null
  endpoint: string | null
  canAuthorize: boolean
  allowed: boolean
  reason?: 'unresolved-provider' | 'remote-host'
}

export type PegolottiAiSharingDecision = PegolottiAiSharingScope & {
  destinationKey: string
  allowed: boolean
}

export type PegolottiAiSharingApi = {
  aiSharing: {
    prepareSetup: (
      profileId: string
    ) => Promise<{ scope: PegolottiAiSharingScope | null; completed: boolean }>
    completeSetup: (input: { profileId: string; destinationKey: string }) => Promise<void>
    setBackupAccount: (input: { profileId: string; accountId: string | null }) => Promise<void>
    readSystemAccessReview: (profileId: string) => Promise<PegolottiSystemAccessReview | null>
    recordSystemAccessReview: (input: {
      profileId: string
      permissionId?: DeveloperPermissionId
      phase: 'requested' | 'reviewed' | 'limited'
    }) => Promise<PegolottiSystemAccessReview>
    prepareReport: (input: { description: string; excerpt?: string }) => Promise<void>
    read: (scope: PegolottiAiSharingScope) => Promise<PegolottiAiSharingStatus>
    set: (decision: PegolottiAiSharingDecision) => Promise<PegolottiAiSharingStatus>
  }
}

export function pegolottiAiSharingLaunchSettingsFingerprint(
  settings: Partial<GlobalSettings>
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
