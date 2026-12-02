import { createHash } from 'node:crypto'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiBasketInput, PegolottiBasketResult } from '../../shared/pegolotti-basket'
import {
  pegolottiBasketDraftSaveSchema,
  type PegolottiBasketDraftChange,
  type PegolottiBasketDraftQuantity
} from '../../shared/pegolotti-basket-draft-edit'
import type { PegolottiBasketReceipt } from '../../shared/pegolotti-basket-receipt'
import { prepareBasketCartPlan, type BasketCartCandidate } from './basket-cart-application-store'
import {
  checkedBasketNeed,
  PegolottiBasketCalculationError,
  requireExistingBasketReferences
} from './basket-draft-validation'
import { pegolottiBasketSuppliers } from './basket-required-reference'
import { collectDispatchOffers, dispatchCatalogueProducts } from './gpt-dispatch-offers'
import type { PegolottiService } from './index'
import { PegolottiBasketInputSchema } from './plan-basket'
import { commercialCategoriesForOffers } from './supplier-catalogue'

type CalculationAuthority = { isCurrent(): boolean }
type SavedCalculationAuthority = CalculationAuthority & {
  canReadSupplier(supplierId: PegolottiLiveSupplierId): boolean
}
type SavedBasketDraft = { draft: PegolottiBasketInput; revision: string }
type SavedBasketCalculation = {
  draftRevision: string
  commercialRevision: string
  result: PegolottiBasketResult
}
type CalculationRequest = SavedBasketDraft &
  (
    | { source: 'screen'; authority: CalculationAuthority }
    | { source: 'assistant'; authority: SavedCalculationAuthority }
  )

export { PegolottiBasketCalculationError } from './basket-draft-validation'
export { pegolottiBasketSuppliers } from './basket-required-reference'

function versionedDraft(input: unknown): SavedBasketDraft {
  const parsed = PegolottiBasketInputSchema.safeParse(input)
  if (!parsed.success) {
    throw new PegolottiBasketCalculationError('Vérifie les quantités de la préparation.')
  }
  return {
    draft: parsed.data,
    revision: createHash('sha256').update(JSON.stringify(parsed.data)).digest('hex')
  }
}

function requireCurrent(isCurrent: () => boolean): void {
  if (!isCurrent()) {
    throw new PegolottiBasketCalculationError(
      'La préparation ou le profil a changé pendant le calcul.'
    )
  }
}

function requireDraftRevision(expected: string, saved: SavedBasketDraft): void {
  if (expected !== saved.revision) {
    throw new PegolottiBasketCalculationError(
      'Cette préparation a changé. Relis le brouillon enregistré.'
    )
  }
}

class PegolottiBasketCalculation {
  private applying = false
  private active: symbol | undefined

  constructor(private readonly service: PegolottiService) {}

  isApplying(): boolean {
    return this.applying
  }

  beginApplication(): void {
    this.requireIdleCarts()
    this.invalidateCalculation()
    this.applying = true
  }

  endApplication(): void {
    this.applying = false
  }

  invalidateCalculation(): void {
    this.active = undefined
  }

  readSavedDraft(authority: CalculationAuthority): SavedBasketDraft {
    requireCurrent(() => authority.isCurrent())
    return versionedDraft(this.service.basketDraft.read())
  }

  proposeQuantity(
    input: PegolottiBasketDraftQuantity,
    authority: CalculationAuthority
  ): Omit<PegolottiBasketDraftChange, 'kind' | 'profileId'> {
    const saved = this.readSavedDraft(authority)
    requireDraftRevision(input.revision, saved)
    const previous = saved.draft.needs.find(({ productId }) => productId === input.productId)
    if (!previous) {
      throw new PegolottiBasketCalculationError('Cet article ne figure pas dans la préparation.')
    }
    const maximumQuantity =
      input.maximumQuantity ??
      (previous.maximumQuantity === previous.quantity ? input.quantity : previous.maximumQuantity)
    const { name, unit } = checkedBasketNeed(
      { ...input, maximumQuantity },
      this.service.restaurantStore
    )
    return {
      revision: saved.revision,
      productId: input.productId,
      quantity: input.quantity,
      maximumQuantity,
      previousQuantity: previous.quantity,
      previousMaximumQuantity: previous.maximumQuantity,
      productName: name,
      unit
    }
  }

  saveDraft(
    input: unknown,
    authority: CalculationAuthority
  ): SavedBasketDraft | Promise<SavedBasketDraft> {
    const parsed = pegolottiBasketDraftSaveSchema.safeParse(input)
    if (!parsed.success) {
      throw new PegolottiBasketCalculationError('Vérifie les quantités de la préparation.')
    }
    const { expectedRevision, needs, referenceSelection, releasedReferences } = parsed.data
    const saved = this.readSavedDraft(authority)
    requireDraftRevision(expectedRevision, saved)
    if (!referenceSelection) {
      requireExistingBasketReferences(needs, saved.draft.needs, releasedReferences)
      return this.persistDraft(versionedDraft({ ...saved.draft, needs }), saved, authority, false)
    }
    this.requireIdleCarts()
    return import('./basket-draft-reference-confirmation').then(
      async ({ confirmBasketDraftReference }) => {
        const confirmed = await confirmBasketDraftReference(
          parsed.data,
          saved.draft,
          this.service,
          () => authority.isCurrent()
        )
        requireDraftRevision(expectedRevision, this.readSavedDraft(authority))
        return this.persistDraft(versionedDraft(confirmed), saved, authority, false)
      }
    )
  }

  async calculateFromScreen(
    input: unknown,
    authority: CalculationAuthority,
    expectedRevision?: string
  ): Promise<PegolottiBasketResult> {
    const saved = this.readSavedDraft(authority)
    if (expectedRevision !== undefined) {
      requireDraftRevision(expectedRevision, saved)
    }
    const proposed = versionedDraft(input)
    requireExistingBasketReferences(proposed.draft.needs, saved.draft.needs)
    const next = this.persistDraft(proposed, saved, authority, true)
    return this.calculate({ ...next, source: 'screen', authority }, (verified, plan) => {
      if ('lines' in verified.result) {
        this.recordCalculation(verified, plan)
      }
      return plan ? { ...plan.result, cartPlanId: plan.id } : verified.result
    })
  }

  async recalculateSaved(
    revision: string,
    authority: SavedCalculationAuthority
  ): Promise<PegolottiBasketReceipt> {
    const saved = this.readSavedDraft(authority)
    requireDraftRevision(revision, saved)
    return this.calculate({ ...saved, source: 'assistant', authority }, (verified, plan) =>
      this.recordCalculation(verified, plan)
    )
  }

  private recordCalculation(verified: SavedBasketCalculation, plan?: BasketCartCandidate) {
    const { receipts, carts } = this.service.basketDraft
    const receipt = receipts.record(verified)
    if (plan) {
      carts.save({ ...plan, receiptId: receipt.receiptId })
    }
    return receipt
  }

  private persistDraft(
    next: SavedBasketDraft,
    saved: SavedBasketDraft,
    authority: CalculationAuthority,
    replacePlan: boolean
  ): SavedBasketDraft {
    this.requireIdleCarts()
    for (const need of next.draft.needs) {
      checkedBasketNeed(need, this.service.restaurantStore)
    }
    requireCurrent(() => authority.isCurrent())
    if (replacePlan || saved.revision !== next.revision) {
      this.service.basketDraft.save(next.draft)
      this.invalidateCalculation()
    }
    return next
  }

  private async calculate<Result>(
    request: CalculationRequest,
    finish: (calculation: SavedBasketCalculation, plan?: BasketCartCandidate) => Result
  ): Promise<Result> {
    this.requireIdleCarts()
    requireCurrent(() => request.authority.isCurrent())
    const { draft, revision, source } = request
    const { basketDraft, restaurantStore, commerce, supplierName } = this.service
    if (source === 'assistant' && this.active) {
      throw new PegolottiBasketCalculationError(
        'Un calcul est déjà en cours pour cette préparation.'
      )
    }
    const ticket = Symbol()
    const isCurrent = () =>
      this.active === ticket && !this.applying && request.authority.isCurrent()
    this.active = ticket
    try {
      const chosen = dispatchCatalogueProducts(draft, restaurantStore)
      const canRead = this.supplierAccess(request)
      if (!canRead()) {
        throw new PegolottiBasketCalculationError(
          'L’Agent Achats doit avoir accès à tous les fournisseurs de cette préparation.'
        )
      }
      const { readPegolottiProfileCommercialEvidence } =
        await import('./gpt-basket-profile-evidence')
      const isActive = () => isCurrent() && canRead()
      requireCurrent(isActive)
      const now = new Date()
      const [commercial, offers] = await Promise.all([
        readPegolottiProfileCommercialEvidence(this.service, now),
        collectDispatchOffers(chosen, commerce, isActive)
      ])
      const { planPegolottiBasketFromCurrentEvidence } = await import('./gpt-basket-current')
      requireCurrent(isActive)
      if (source === 'assistant' && versionedDraft(basketDraft.read()).revision !== revision) {
        throw new PegolottiBasketCalculationError(
          'Cette préparation a changé. Relis le brouillon enregistré.'
        )
      }
      requireCurrent(this.supplierAccess(request))
      const result = planPegolottiBasketFromCurrentEvidence(
        draft,
        restaurantStore,
        {
          commercial: commercial.apply,
          treasury: commercial.treasury,
          offers,
          catalogueCategories: commercialCategoriesForOffers(commerce, offers),
          supplierName,
          allowCurrentPriceOnly: true
        },
        now
      )
      requireCurrent(isActive)
      const presented = prepareBasketCartPlan(
        result,
        offers,
        commercial,
        (supplierId) => commerce.state(supplierId).cartAvailable,
        (supplierId) => this.service.supportsSupplierOrderPortal(supplierId)
      )
      return finish(
        {
          draftRevision: revision,
          commercialRevision: commercial.revision,
          result: presented.result
        },
        presented.plan
      )
    } finally {
      if (this.active === ticket) {
        this.invalidateCalculation()
      }
    }
  }

  private supplierAccess(request: CalculationRequest): () => boolean {
    if (request.source === 'screen') {
      return () => true
    }
    const suppliers = pegolottiBasketSuppliers(request.draft, this.service.restaurantStore)
    return () => suppliers.every((supplierId) => request.authority.canReadSupplier(supplierId))
  }

  private requireIdleCarts(): void {
    if (this.applying) {
      throw new PegolottiBasketCalculationError('Tes paniers sont déjà en cours de remplissage.')
    }
  }
}

const calculations = new WeakMap<PegolottiService, PegolottiBasketCalculation>()

export function pegolottiBasketCalculation(service: PegolottiService): PegolottiBasketCalculation {
  const existing = calculations.get(service)
  if (existing) {
    return existing
  }
  const calculation = new PegolottiBasketCalculation(service)
  calculations.set(service, calculation)
  return calculation
}
