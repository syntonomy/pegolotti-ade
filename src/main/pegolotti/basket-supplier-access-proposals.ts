import { randomUUID } from 'node:crypto'
import { BoundedMap } from '../../shared/collections/bounded-map'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiPurchasingAccessApproval,
  PegolottiPurchasingAccessCard
} from '../../shared/pegolotti-purchasing-access'
import type { PegolottiService } from './index'
import { pegolottiBasketCalculation, PegolottiBasketCalculationError } from './basket-calculation'
import { pegolottiBasketSuppliers } from './basket-required-reference'

type Proposal = {
  card: PegolottiPurchasingAccessCard
  botId: string
}

const active = new WeakMap<PegolottiService, BoundedMap<string, Proposal>>()
const lifetimeMs = 10 * 60_000

export async function suppliersForBasketRevision(
  service: PegolottiService,
  revision: string,
  isCurrent: () => boolean
): Promise<PegolottiLiveSupplierId[]> {
  const current = await pegolottiBasketCalculation(service).readSavedDraft({ isCurrent })
  if (current.revision !== revision) {
    throw new PegolottiBasketCalculationError(
      'Cette préparation a changé. Relis le brouillon enregistré.'
    )
  }
  return pegolottiBasketSuppliers(current.draft, service.restaurantStore)
}

export async function proposeBasketSupplierAccess(
  service: PegolottiService,
  request: { profileId: string; botId: string; revision: string },
  authority: { isCurrent: () => boolean; canReadSupplier: (id: PegolottiLiveSupplierId) => boolean }
): Promise<PegolottiPurchasingAccessCard | null> {
  const required = await suppliersForBasketRevision(service, request.revision, authority.isCurrent)
  const missing = required.filter((id) => !authority.canReadSupplier(id))
  if (!missing.length) {
    return null
  }
  const available = service.liveSupplierIds()
  if (missing.some((id) => !available.includes(id))) {
    throw new PegolottiBasketCalculationError(
      'Un fournisseur de cette préparation est indisponible.'
    )
  }
  const proposals = active.get(service) ?? new BoundedMap<string, Proposal>({ maxEntries: 32 })
  active.set(service, proposals)
  const card: PegolottiPurchasingAccessCard = {
    kind: 'basket-supplier-access',
    profileId: request.profileId,
    draftRevision: request.revision,
    proposalId: randomUUID(),
    expiresAt: Date.now() + lifetimeMs,
    suppliers: missing.map((supplierId) => ({
      supplierId,
      supplierName: service.supplierName(supplierId)
    }))
  }
  proposals.set(card.proposalId, { card, botId: request.botId })
  return card
}

export async function takeBasketSupplierAccess(
  service: PegolottiService,
  approval: PegolottiPurchasingAccessApproval,
  isCurrent: () => boolean
): Promise<{ botId: string; revision: string; supplierIds: PegolottiLiveSupplierId[] }> {
  const proposals = active.get(service)
  const proposal = proposals?.get(approval.proposalId)
  if (
    !proposal ||
    proposal.card.profileId !== approval.profileId ||
    proposal.card.expiresAt <= Date.now()
  ) {
    throw new Error('Cette proposition a expiré. Relance le calcul dans le chat.')
  }
  const required = await suppliersForBasketRevision(service, proposal.card.draftRevision, isCurrent)
  const supplierIds = proposal.card.suppliers.map(({ supplierId }) => supplierId)
  if (supplierIds.some((id) => !required.includes(id))) {
    throw new Error(
      'Les fournisseurs de cette préparation ont changé. Relance le calcul dans le chat.'
    )
  }
  proposals?.delete(approval.proposalId)
  return { botId: proposal.botId, revision: proposal.card.draftRevision, supplierIds }
}
