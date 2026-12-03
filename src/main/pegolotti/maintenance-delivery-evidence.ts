import { z } from 'zod'
import { isValidAppVersion } from '../../shared/app-lifecycle/identity/app-version'
import type { PegolottiMaintenanceDeliveryStage } from '../../shared/pegolotti-maintenance-validation'

export const maintenanceIdentity = z.string().min(1).max(256)
const commit = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
export const scopeSchema = z.object({
  profileId: maintenanceIdentity,
  incidentId: maintenanceIdentity,
  taskId: maintenanceIdentity,
  dispatchId: maintenanceIdentity
})
const artifactSchema = z.object({ commit, sha256: digest })
export const reviewSchema = z.object({
  scope: scopeSchema,
  incidentBuild: maintenanceIdentity,
  source: z.object({
    status: z.literal('checks-required'),
    worktreeId: z.string().min(1).max(4096),
    baseCommit: commit,
    commit
  })
})
export const candidateSchema = reviewSchema.extend({
  incumbent: artifactSchema,
  candidate: artifactSchema
})
const check = z.enum(['passed', 'failed'])
export const validationSchema = z.object({
  id: maintenanceIdentity,
  isolatedProfileId: maintenanceIdentity,
  cleanSource: z.boolean(),
  measuredArtifactSha256: digest,
  measuredIncumbentSha256: digest,
  typecheck: check,
  regression: check,
  isolatedStartup: check,
  profileCompatibility: check,
  rollbackCompatibility: check.optional(),
  signedProofSha256: digest.optional(),
  signedVersions: z
    .object({
      candidate: z.string().max(100).refine(isValidAppVersion),
      incumbent: z.string().max(100).refine(isValidAppVersion)
    })
    .optional()
})
export const launchOriginSchema = z.object({
  processId: z.number().int().positive(),
  instanceId: maintenanceIdentity,
  profileId: maintenanceIdentity
})
export const probeOutcomeSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('failed'),
    reason: z.enum(['start-failed', 'readiness-expired', 'profile-check-failed'])
  }),
  launchOriginSchema.extend({
    status: z.literal('ready'),
    artifact: artifactSchema,
    profileChecksPassed: z.literal(true)
  })
])
const attemptSchema = z.object({
  id: maintenanceIdentity,
  outcome: probeOutcomeSchema.nullable(),
  observedAt: z.iso.datetime().optional()
})
export const receiptSchema = z.object({
  ...candidateSchema.shape,
  validation: validationSchema,
  launch: z
    .object({
      authorizationId: maintenanceIdentity,
      before: launchOriginSchema.optional(),
      candidate: attemptSchema,
      rollback: attemptSchema.nullable()
    })
    .nullable()
})

export type MaintenanceScope = z.infer<typeof scopeSchema>
export type MaintenanceSourceReview = z.infer<typeof reviewSchema>
export type MaintenanceCandidate = z.infer<typeof candidateSchema>
export type MaintenanceValidation = z.infer<typeof validationSchema>
export type MaintenanceValidationProof = {
  request: MaintenanceCandidate
  validation: MaintenanceValidation
}
export type MaintenanceProbeOutcome = z.infer<typeof probeOutcomeSchema>
export type MaintenanceLaunchOrigin = z.infer<typeof launchOriginSchema>
export type MaintenanceReceipt = z.infer<typeof receiptSchema>

export function isCoherentMaintenanceCandidate(candidate: MaintenanceCandidate): boolean {
  return (
    candidate.incumbent.commit === candidate.source.baseCommit &&
    candidate.candidate.commit === candidate.source.commit &&
    candidate.incumbent.commit !== candidate.candidate.commit &&
    candidate.incumbent.sha256 !== candidate.candidate.sha256
  )
}

function isVerified(receipt: MaintenanceReceipt): boolean {
  const validation = receipt.validation
  return (
    validation.cleanSource &&
    validation.isolatedProfileId !== receipt.scope.profileId &&
    validation.measuredArtifactSha256 === receipt.candidate.sha256 &&
    validation.measuredIncumbentSha256 === receipt.incumbent.sha256 &&
    validation.typecheck === 'passed' &&
    validation.regression === 'passed' &&
    validation.isolatedStartup === 'passed' &&
    validation.profileCompatibility === 'passed'
  )
}

export function maintenanceDeliveryStage(
  receipt: MaintenanceReceipt
): PegolottiMaintenanceDeliveryStage {
  const { launch } = receipt
  if (!launch) {
    return isVerified(receipt) ? 'verified' : 'rejected'
  }
  if (launch.rollback) {
    switch (launch.rollback.outcome?.status) {
      case 'ready':
        return 'restored'
      case 'failed':
        return 'recovery-needed'
      case undefined:
        return 'rollback-pending'
    }
  }
  return launch.candidate.outcome?.status === 'ready' ? 'installed' : 'candidate-pending'
}
