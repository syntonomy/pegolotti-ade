import type { PegolottiLiveSupplierId } from './pegolotti'
import type {
  PegolottiConnectorRecipeProof,
  PegolottiEasyCmdPortalProof
} from './pegolotti-connector-recipe-proof'
import type { PegolottiVerifiedSignedInstall } from './pegolotti-signed-install-chat'
import type { PegolottiConnectorRecipeDiagnostic } from './pegolotti-connector-recipe-diagnostic'

export type PegolottiCandidatePreflight =
  | { status: 'waiting'; reason: 'worker-pending' | 'inspection-busy' }
  | {
      status: 'blocked'
      reason: 'unverified-attempt' | 'unverified-worktree' | 'missing-base' | 'source-changed'
    }
  | {
      status: 'failed'
      reason: 'worker-failed' | 'no-commit' | 'unrelated-commit' | 'diff-check' | 'git-unavailable'
    }
  | {
      status: 'checks-required'
      worktreeId: string
      baseCommit: string
      commit: string
    }

export type PegolottiConnectorRejection =
  | 'manifest-missing'
  | 'manifest-invalid'
  | 'portal-preview-missing'
  | 'checkout-missing'
  | 'recipe-failed'
  | 'origin-conflict'
  | 'replacement-stale'
  | 'repair-contract-changed'

export type PegolottiConnectorPortalPreviewStatus =
  | { status: 'recipe-verified' }
  | { status: 'unsupported'; reason: string }

export type PegolottiConnectorReceipt =
  | {
      status: 'activated'
      commit: string
      supplierId: PegolottiLiveSupplierId
      portalPreview?: PegolottiConnectorPortalPreviewStatus
      recipeProof?: PegolottiConnectorRecipeProof
      portalProof?: PegolottiEasyCmdPortalProof
    }
  | {
      status: 'rejected'
      reason: PegolottiConnectorRejection
      diagnostic?: PegolottiConnectorRecipeDiagnostic
    }

export type PegolottiConnectorActivationStatus =
  | PegolottiCandidatePreflight
  | PegolottiConnectorReceipt
  | { status: 'validating' }

export type PegolottiMaintenanceDeliveryStage =
  | 'rejected'
  | 'verified'
  | 'candidate-pending'
  | 'installed'
  | 'rollback-pending'
  | 'restored'
  | 'recovery-needed'

export type PegolottiDesktopSourceReview = {
  status: 'desktop-source-reviewed'
  incidentBuild: string
  source: Extract<PegolottiCandidatePreflight, { status: 'checks-required' }>
  reportedCommitMatchesBase: boolean
  delivery: PegolottiMaintenanceDeliveryStage | null
  signedVersions?: { candidate: string; incumbent: string }
}

export type PegolottiMaintenanceInspection =
  | PegolottiConnectorActivationStatus
  | PegolottiDesktopSourceReview

export type PegolottiSignedReleaseImport =
  | { status: 'cancelled' }
  | {
      status: 'recorded'
      review: PegolottiDesktopSourceReview
      installation?: PegolottiVerifiedSignedInstall
    }
  | {
      status: 'refused'
      reason:
        | 'publisher-unconfigured'
        | 'source-changed'
        | 'version-unknown'
        | 'invalid-statement'
        | 'untrusted-signature'
        | 'different-release'
        | 'artifact-unavailable'
        | 'artifact-mismatch'
    }

export type PegolottiSignedReleaseInstall =
  | PegolottiSignedReleaseImport
  | { status: 'started' }
  | { status: 'unavailable'; message: string }

export function pegolottiBuildSourceRef(build: string): string | undefined {
  return /(?:^|\+)([a-f0-9]{7,64})$/i.exec(build)?.[1]?.toLowerCase()
}
