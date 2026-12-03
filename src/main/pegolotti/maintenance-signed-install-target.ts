import type {
  PegolottiSignedReleaseSource,
  PegolottiVerifiedSignedInstall
} from '../../shared/pegolotti-signed-install-chat'
import type { MaintenanceScope } from './maintenance-delivery-evidence'
import type { MaintenanceDeliveryAccess } from './maintenance-delivery-access'

type Journal = Pick<MaintenanceDeliveryAccess, 'read' | 'readSourceReview'>

export async function readSignedReleaseSource(
  journal: Journal,
  scope: MaintenanceScope
): Promise<PegolottiSignedReleaseSource | null> {
  const review = await journal.readSourceReview(scope)
  if (!review?.reportedCommitMatchesBase) {
    return null
  }
  const { baseCommit, commit } = review.source
  return { ...scope, baseCommit, commit }
}

export async function readVerifiedSignedInstall(
  journal: Journal,
  scope: MaintenanceScope,
  allowAuthorizedLaunch = false
): Promise<PegolottiVerifiedSignedInstall | null> {
  const review = await journal.readSourceReview(scope)
  if (
    !review?.reportedCommitMatchesBase ||
    !review.signedVersions ||
    (review.delivery !== 'verified' &&
      !(allowAuthorizedLaunch && review.delivery === 'candidate-pending'))
  ) {
    return null
  }
  const validation = (await journal.read(scope))?.validation
  if (validation?.rollbackCompatibility !== 'passed' || !validation.signedProofSha256) {
    return null
  }
  const { baseCommit, commit } = review.source
  return {
    ...scope,
    baseCommit,
    commit,
    proofSha256: validation.signedProofSha256,
    candidateVersion: review.signedVersions.candidate,
    incumbentVersion: review.signedVersions.incumbent
  }
}

export function sameSignedReleaseSource(
  expected: PegolottiSignedReleaseSource,
  current: PegolottiSignedReleaseSource | null
): boolean {
  return Boolean(
    current &&
    current.profileId === expected.profileId &&
    current.incidentId === expected.incidentId &&
    current.taskId === expected.taskId &&
    current.dispatchId === expected.dispatchId &&
    current.baseCommit === expected.baseCommit &&
    current.commit === expected.commit
  )
}

export function sameVerifiedSignedInstall(
  expected: PegolottiVerifiedSignedInstall,
  current: PegolottiVerifiedSignedInstall | null
): boolean {
  return Boolean(
    sameSignedReleaseSource(expected, current) &&
    current?.proofSha256 === expected.proofSha256 &&
    current.candidateVersion === expected.candidateVersion &&
    current.incumbentVersion === expected.incumbentVersion
  )
}
