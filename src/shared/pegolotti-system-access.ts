import type { DeveloperPermissionId } from './app-lifecycle/permissions/developer-permissions-types'
import type { PEGOLOTTI_SYSTEM_ACCESS_REVIEW_VERSION } from './pegolotti-ai-sharing'

export const pegolottiSystemPermissionOrder = [
  'microphone',
  'camera',
  'screen',
  'accessibility',
  'local-network',
  'automation',
  'full-disk-access'
] as const satisfies readonly DeveloperPermissionId[]

export type PegolottiSystemAccessReview = {
  version: typeof PEGOLOTTI_SYSTEM_ACCESS_REVIEW_VERSION
  permissions: Partial<Record<DeveloperPermissionId, { requestedAt?: string; reviewedAt?: string }>>
  limitedChoice?: boolean
}
