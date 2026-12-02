import { pegolottiSupplierName, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiBasketResult } from '../../shared/pegolotti-basket'
import type {
  PegolottiBasketCartApplication,
  PegolottiBasketCartStep
} from '../../shared/pegolotti-basket-carts'
import { isPegolottiCatalogueQuantityValid } from '../../shared/pegolotti-cart-schema'
import type {
  PegolottiCartChange,
  PegolottiCatalogueProduct,
  PegolottiSupplierCart
} from '../../shared/pegolotti-catalogue'
import { basketCartDispatchLines, type BasketCartTarget } from './basket-cart-application-store'
import {
  dispatchCartTargetKey as targetKey,
  findPegolottiDispatchCartLine,
  hasDispatchedCartQuantity,
  pegolottiBasketCartTargets,
  unrelatedDispatchCartLines,
  type BasketDispatchCartTarget as Target
} from './gpt-basket-cart-lines'
import { confirmedDispatchOffer, verifiedCartDispatchOffer } from './gpt-dispatch-offers'
import { gptDispatchCivilDate } from './gpt-dispatch/civil-date'
import type { RestaurantStore } from './restaurant-store'
import type { SupplierDispatchOffer } from './supplier-adapter'
import { assertPegolottiCartQuantity, cartRetainsLines } from './supplier-cart-expectation'
import type { SupplierCommerce } from './supplier-commerce'

type CartWriteJournal = {
  confirmed: PegolottiBasketCartApplication['confirmed']
  pending(target: BasketCartTarget): BasketCartTarget | null
  reserveWrite(target: BasketCartTarget): void
  recordVerified(
    confirmed: PegolottiBasketCartApplication['confirmed'],
    observed: BasketCartTarget
  ): void
}
type CartDependencies = {
  commerce: Pick<
    SupplierCommerce,
    'product' | 'readCart' | 'prepareCartChange' | 'confirmCartChange'
  >
  store: Pick<RestaurantStore, 'product'>
  confirmedOffers?: readonly SupplierDispatchOffer[]
  isActive?: () => boolean
  journal?: CartWriteJournal
  onSupplierStep?: (step: Omit<PegolottiBasketCartStep, 'supplierName'>) => void
  reviewedQuantity?: (target: BasketCartTarget) => number | null
  reviewedCart?: (supplierId: PegolottiLiveSupplierId) => PegolottiSupplierCart | null
}

export async function applyPegolottiGptBasketCarts(
  result: PegolottiBasketResult,
  dependencies: CartDependencies,
  now = new Date()
): Promise<PegolottiBasketCartApplication> {
  const { commerce, journal } = dependencies
  const proofs = new Map((journal?.confirmed ?? []).map((target) => [targetKey(target), target]))
  const stopped = (
    issue: string,
    supplierId?: PegolottiLiveSupplierId,
    uncertain = false
  ): PegolottiBasketCartApplication => ({
    status: proofs.size || uncertain ? 'partial' : 'blocked',
    confirmed: [...proofs.values()],
    ...(supplierId !== undefined && { supplierId }),
    issue
  })
  const isActive = () => dependencies.isActive?.() !== false
  const asOf = gptDispatchCivilDate(now)
  if (
    !isActive() ||
    !('lines' in result) ||
    !result.lines.length ||
    result.engine?.source !== 'current' ||
    result.engine.asOf !== asOf
  ) {
    return stopped('Calcule une nouvelle préparation du jour.')
  }

  const targets = pegolottiBasketCartTargets(basketCartDispatchLines(result))
  if (!targets.length) {
    return stopped('Cette préparation se poursuit sur les portails des fournisseurs.')
  }
  const targeted = new Set(targets.map(targetKey))
  const offers = new Map<string, PegolottiCatalogueProduct>()
  for (const target of targets) {
    const offer = commerce.product(target.supplierId, target.supplierProductId)
    if (
      !offer ||
      !isPegolottiCatalogueQuantityValid(target.packs, offer) ||
      !target.lines.every((line) => verifiedCartDispatchOffer(dependencies, line, asOf))
    ) {
      return stopped(
        `Vérifie le prix et le conditionnement de « ${target.name} » dans le catalogue.`,
        target.supplierId
      )
    }
    offers.set(targetKey(target), offer)
  }

  const verifyObservation = (target: Target, packs: number): void => {
    const { supplierId, supplierProductId } = target
    const observed = { supplierId, supplierProductId, packs }
    if (packs === target.packs) {
      proofs.set(targetKey(target), observed)
    }
    journal?.recordVerified([...proofs.values()], observed)
  }
  const requireEarlierWrites = (target: Target, quantity: number): void => {
    if (dependencies.reviewedQuantity && dependencies.reviewedQuantity(target) !== quantity) {
      throw new Error('Le panier a changé depuis sa vérification. Relis son contenu.')
    }
    const prior = journal?.pending(target)
    if (prior) {
      if (quantity !== prior.packs) {
        throw new Error(
          `Vérifie « ${target.name} » sur le portail. Pegolotti attend la confirmation de ${prior.packs} colis avant une nouvelle modification.`
        )
      }
      verifyObservation(target, prior.packs)
    }
    if (proofs.has(targetKey(target)) && quantity !== target.packs) {
      throw new Error(
        `La quantité confirmée de « ${target.name} » a changé sur le portail. Recalcule la préparation.`
      )
    }
  }

  const carts = new Map<
    PegolottiLiveSupplierId,
    { latest: PegolottiSupplierCart; retained: PegolottiSupplierCart['lines'] }
  >()
  const supplierName = (id: PegolottiLiveSupplierId) =>
    result.suppliers.find(({ supplierId }) => supplierId === id)?.supplierName ??
    pegolottiSupplierName(id)
  const existingLinesChanged = (supplierId: PegolottiLiveSupplierId, uncertain = false) =>
    stopped(
      `Une ligne déjà présente a changé dans le panier ${supplierName(supplierId)}. Vérifie le panier sur le portail.`,
      supplierId,
      uncertain
    )
  for (const target of targets) {
    const { supplierId } = target
    if (!isActive()) {
      return stopped('Le profil actif a changé pendant la préparation.')
    }
    let evidence = carts.get(supplierId)
    if (!evidence) {
      try {
        dependencies.onSupplierStep?.({ supplierId, operation: 'read-cart' })
        const latest = await commerce.readCart(supplierId)
        const reviewed = dependencies.reviewedCart ? dependencies.reviewedCart(supplierId) : latest
        const retained = unrelatedDispatchCartLines(reviewed, supplierId, targeted)
        if (!retained || !cartRetainsLines(latest, retained)) {
          return existingLinesChanged(supplierId)
        }
        evidence = { latest, retained }
        carts.set(supplierId, evidence)
      } catch {
        return stopped(
          `Le panier ${supplierName(supplierId)} ne peut pas être ouvert depuis Pegolotti.`,
          supplierId
        )
      }
    }
    try {
      const quantity =
        findPegolottiDispatchCartLine(evidence.latest, target, offers.get(targetKey(target)))
          ?.quantity ?? 0
      if (!isActive()) {
        return stopped('Le profil actif a changé pendant la préparation.')
      }
      requireEarlierWrites(target, quantity)
    } catch (error) {
      return stopped((error as Error).message, supplierId, journal?.pending(target) != null)
    }
  }

  let sent = false
  const quantityUnverified = (target: Target) =>
    stopped(
      `La quantité de « ${target.name} » reste à vérifier dans le panier ${supplierName(target.supplierId)}.`,
      target.supplierId,
      sent || journal?.pending(target) != null
    )
  for (const target of targets) {
    const { supplierId, supplierProductId, packs, lines } = target
    const offer = offers.get(targetKey(target))
    const expected = {
      productId: supplierProductId,
      variant: offer?.variant ?? null,
      quantity: packs
    }
    try {
      if (!isActive()) {
        throw new Error('Le profil actif a changé pendant la préparation.')
      }
      if (!lines.every((line) => verifiedCartDispatchOffer(dependencies, line, asOf))) {
        throw new Error('Le prix ou le conditionnement a changé depuis le calcul.')
      }
      const evidence = carts.get(supplierId)!
      const readStep = {
        supplierId,
        operation: 'read-cart' as const,
        productName: target.name
      }
      dependencies.onSupplierStep?.(readStep)
      let current = await commerce.readCart(supplierId)
      const line = findPegolottiDispatchCartLine(current, target, offer)
      if (!isActive()) {
        throw new Error('Le profil actif a changé pendant la préparation.')
      }
      if (!cartRetainsLines(current, evidence.retained)) {
        return existingLinesChanged(supplierId, sent)
      }
      requireEarlierWrites(target, line?.quantity ?? 0)
      if (line?.quantity !== packs) {
        dependencies.onSupplierStep?.({
          ...readStep,
          operation: 'update-cart'
        })
        const change: PegolottiCartChange = line
          ? { kind: 'set-quantity', lineId: line.id, quantity: packs }
          : { kind: 'add', productId: supplierProductId, quantity: packs }
        const quoteContext = confirmedDispatchOffer(
          dependencies.confirmedOffers,
          target
        )?.cartContext
        const prepared = await commerce.prepareCartChange(supplierId, change, {
          ...expected,
          ...quoteContext,
          quantity: line?.quantity ?? 0
        })
        if (!isActive()) {
          throw new Error('Le profil actif a changé pendant la préparation.')
        }
        sent ||= !journal
        try {
          await commerce.confirmCartChange(prepared.intentId, () => {
            if (!isActive()) {
              throw new Error('Le profil actif a changé pendant la préparation.')
            }
            journal?.reserveWrite({ supplierId, supplierProductId, packs })
            sent = true
          })
        } catch {
          // Le portail peut accepter la modification avant une interruption de la réponse.
        }
        if (!isActive()) {
          throw new Error('Le profil actif a changé pendant la préparation.')
        }
        dependencies.onSupplierStep?.(readStep)
        current = await commerce.readCart(supplierId)
        assertPegolottiCartQuantity(current, expected)
      }
      if (!isActive()) {
        throw new Error('Le profil actif a changé pendant la préparation.')
      }
      verifyObservation(target, packs)
      if (!cartRetainsLines(current, evidence.retained)) {
        return existingLinesChanged(supplierId, sent)
      }
      evidence.latest = current
    } catch {
      return quantityUnverified(target)
    }
  }
  const unverified = targets.find(
    (target) =>
      !hasDispatchedCartQuantity(
        carts.get(target.supplierId)!.latest,
        target,
        offers.get(targetKey(target))
      )
  )
  return unverified
    ? quantityUnverified(unverified)
    : { status: 'completed', confirmed: [...proofs.values()] }
}
