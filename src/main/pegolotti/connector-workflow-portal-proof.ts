import type { ConnectorWorkflowRecord } from '../../shared/pegolotti-connector-workflow'
import { connectorDeliveryManifestSchema } from './connector-delivery-manifest'
import { connectorWorkflowDigest } from './connector-workflow-digest'

/** How long a restored real-cart proof spares a new write into the supplier's cart. */
export const CONNECTOR_PORTAL_PROOF_REUSE_MS = 7 * 24 * 60 * 60 * 1000

type ConnectorPortalProof = NonNullable<ConnectorWorkflowRecord['portal']>

/** When the real cart was last written and restored, which a reused proof never moves forward. */
export const connectorPortalCartProofAt = (portal: ConnectorPortalProof) =>
  portal.cartVerifiedAt ?? portal.verifiedAt

export function connectorPortalCartProofFresh(portal: ConnectorPortalProof, now: number): boolean {
  const at = connectorPortalCartProofAt(portal)
  return now >= at && now - at <= CONNECTOR_PORTAL_PROOF_REUSE_MS
}

function draftManifestDigest(record: ConnectorWorkflowRecord): string | undefined {
  try {
    const parsed = connectorDeliveryManifestSchema.safeParse(
      JSON.parse(record.draft?.manifest ?? 'null')
    )
    return parsed.success && parsed.data.origin === record.origin
      ? connectorWorkflowDigest(parsed.data)
      : undefined
  } catch {
    return undefined
  }
}

/**
 * A verified portal proof outlives the agent session that made it: it stays bound to the portal,
 * the connector version and the supplier account, and never covers an unsettled cart write.
 */
export function connectorWorkflowPortalProofReusable(
  record: ConnectorWorkflowRecord,
  now: number
): boolean {
  const portal = record.portal
  const step = record.steps.find((entry) => entry.phase === 'recette-portail')
  return Boolean(
    portal &&
    step?.state === 'verified' &&
    portal.cartRestored !== false &&
    record.cartProbeStarted !== true &&
    !(record.cartRecovery && record.cartRecovery.verifiedAt === undefined) &&
    ![...record.steps, ...record.roles.flatMap((role) => role.steps)].some(
      (entry) => entry.diagnosticCode === 'cart-restoration-unverified'
    ) &&
    portal.manifestDigest === draftManifestDigest(record) &&
    connectorPortalCartProofFresh(portal, now)
  )
}
