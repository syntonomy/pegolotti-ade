export const PEGOLOTTI_AI_DISCLOSURE_VERSION = 1

export type PegolottiAiSharingConsent = {
  disclosureVersion: typeof PEGOLOTTI_AI_DISCLOSURE_VERSION
  grantedAt: string
}

export type PegolottiAiSharingSettings = {
  pegolottiAiSharingConsents?: Record<string, PegolottiAiSharingConsent>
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
    prepareReport: (input: { description: string; excerpt?: string }) => Promise<void>
    read: (scope: PegolottiAiSharingScope) => Promise<PegolottiAiSharingStatus>
    set: (decision: PegolottiAiSharingDecision) => Promise<PegolottiAiSharingStatus>
  }
}
