import { createConnectorPortalDiscovery } from './connector-portal-discovery'
import {
  createConnectorObservationSession,
  observeConnectorPortalPage
} from './connector-portal-observation'
import { SupplierLoginRequired } from './supplier-adapter'

type PortalIdentity = Pick<
  Parameters<typeof createConnectorObservationSession>[0],
  'profileId' | 'name' | 'origin' | 'portal'
>

async function readVerifiedConnectorPortal(input: PortalIdentity, isCurrent: () => boolean) {
  const session = createConnectorObservationSession({ ...input, passive: true })
  try {
    const observed = await observeConnectorPortalPage(
      session,
      input.origin,
      session.home,
      isCurrent
    )
    if (!isCurrent() || observed.challenge || !observed.evidence || !observed.signOut) {
      throw new SupplierLoginRequired(
        'La session fournisseur a expiré. Reconnecte ce fournisseur dans ADE.'
      )
    }
    return { session, evidence: observed.evidence }
  } catch (error) {
    session.session.close()
    throw error
  }
}

export async function readConnectorDocumentDiagnosisPortal(
  input: PortalIdentity,
  isCurrent: () => boolean
) {
  const { session, evidence } = await readVerifiedConnectorPortal(input, isCurrent)
  return createConnectorPortalDiscovery(session, input.origin, evidence, isCurrent, {
    diagnoseDocuments: true
  })
}

export async function verifyPersistedConnectorPrestaShopDocuments(
  input: PortalIdentity,
  accountPath: string,
  ordersPath: string,
  isCurrent: () => boolean
) {
  const { session, evidence } = await readVerifiedConnectorPortal(input, isCurrent)
  try {
    const discovery = createConnectorPortalDiscovery(session, input.origin, evidence, isCurrent)
    return await discovery.verifyPrestaShopDocuments(accountPath, ordersPath, isCurrent)
  } finally {
    session.session.close()
  }
}
