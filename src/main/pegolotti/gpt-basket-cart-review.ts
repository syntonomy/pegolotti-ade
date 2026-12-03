import { createHash } from 'node:crypto'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiBasketCartReview } from '../../shared/pegolotti-basket-carts'
import type {
  PegolottiCatalogueProduct,
  PegolottiSupplierCart
} from '../../shared/pegolotti-catalogue'
import {
  basketCartDispatchLines,
  type BasketCartApplicationStore,
  type SavedBasketCartPlan
} from './basket-cart-plan'
import { findPegolottiDispatchCartLine, pegolottiBasketCartTargets } from './gpt-basket-cart-lines'
import type { PegolottiService } from './index'
import type { SupplierCommerce } from './supplier-commerce'

type CartReviewEvidence = Awaited<ReturnType<SupplierCommerce['readCartEvidence']>>

export function pegolottiCartFingerprint({ cart, accountProof }: CartReviewEvidence): string {
  const lines = cart.lines
    .map(({ id, productId, quantity, amountCents, variant, variantKey }) =>
      JSON.stringify([id, productId, quantity, amountCents ?? null, variant ?? null, variantKey])
    )
    .sort()
  return createHash('sha256')
    .update(JSON.stringify([cart.supplierId, accountProof, cart.totalCents ?? null, lines]))
    .digest('hex')
}

type ReviewDependencies = {
  commerce: Pick<SupplierCommerce, 'readCartEvidence'>
  supplierName: (supplierId: PegolottiLiveSupplierId) => string
  pending: (
    target: Parameters<BasketCartApplicationStore['pending']>[0]
  ) =>
    | ReturnType<BasketCartApplicationStore['pending']>
    | Promise<ReturnType<BasketCartApplicationStore['pending']>>
  isActive: () => boolean | Promise<boolean>
}

type Target = ReturnType<typeof pegolottiBasketCartTargets>[number]

async function reviewTarget(
  cart: PegolottiSupplierCart,
  target: Target,
  offer: Pick<PegolottiCatalogueProduct, 'variant'> | undefined,
  pending: ReviewDependencies['pending'],
  confirmed: boolean
) {
  let currentPacks: number
  try {
    currentPacks = findPegolottiDispatchCartLine(cart, target, offer)?.quantity ?? 0
  } catch (error) {
    return { currentPacks: null, issue: (error as Error).message }
  }
  if (confirmed && currentPacks !== target.packs) {
    return {
      currentPacks,
      issue: `La quantité déjà vérifiée de « ${target.name} » a changé. Recalcule la préparation.`
    }
  }
  const prior = await pending(target)
  if (prior && currentPacks !== prior.packs) {
    return {
      currentPacks,
      issue: `Pegolotti attend la confirmation de ${prior.packs} colis pour « ${target.name} ». Vérifie le panier sur le portail.`
    }
  }
  return { currentPacks }
}

export type BasketCartReviewReading = {
  view: PegolottiBasketCartReview
  fingerprints: Map<PegolottiLiveSupplierId, string> | null
}

export function readPegolottiBasketCartPlan(
  service: PegolottiService,
  plan: SavedBasketCartPlan,
  isActive: () => boolean | Promise<boolean>
): Promise<BasketCartReviewReading> {
  return readPegolottiBasketCartReview(plan, {
    commerce: service.commerce,
    supplierName: service.supplierName,
    pending: (target) => service.basketDraft.carts.pending(target),
    isActive
  })
}

export async function readPegolottiBasketCartReview(
  plan: SavedBasketCartPlan,
  { commerce, supplierName, pending, isActive }: ReviewDependencies
): Promise<BasketCartReviewReading> {
  const groups = new Map<PegolottiLiveSupplierId, Target[]>()
  for (const target of pegolottiBasketCartTargets(basketCartDispatchLines(plan.result))) {
    const group = groups.get(target.supplierId) ?? []
    group.push(target)
    groups.set(target.supplierId, group)
  }
  const observed = await Promise.all(
    [...groups].map(async ([supplierId, group]) => {
      const reading = await commerce.readCartEvidence(supplierId).catch(() => null)
      const evidence = (await isActive()) ? reading : null
      let issue = evidence
        ? undefined
        : 'Le panier est indisponible. Vérifie la connexion au portail.'
      const targets = await Promise.all(
        group.map(async (target) => {
          const offer = plan.offers.find(
            ({ product }) =>
              product.supplierId === supplierId && product.id === target.supplierProductId
          )?.product
          const confirmed =
            plan.application?.confirmed.some(
              (item) =>
                item.supplierId === target.supplierId &&
                item.supplierProductId === target.supplierProductId
            ) ?? false
          const shown =
            evidence && (await reviewTarget(evidence.cart, target, offer, pending, confirmed))
          issue ??= shown?.issue
          return {
            name: target.name,
            supplierProductId: target.supplierProductId,
            reference: offer?.reference,
            currentPacks: shown?.currentPacks ?? null,
            plannedPacks: target.packs,
            variant: offer?.variant,
            ...(shown?.issue && { issue: shown.issue })
          }
        })
      )
      return {
        fingerprint: evidence && !issue ? pegolottiCartFingerprint(evidence) : null,
        supplier: {
          supplierId,
          supplierName: supplierName(supplierId),
          establishment: evidence?.establishment,
          existing: evidence?.cart ?? null,
          targets,
          issue
        }
      }
    })
  )
  const entries = observed.flatMap(({ supplier, fingerprint }) =>
    fingerprint ? [[supplier.supplierId, fingerprint] as const] : []
  )
  return {
    view: { suppliers: observed.map(({ supplier }) => supplier) },
    fingerprints: entries.length && entries.length === groups.size ? new Map(entries) : null
  }
}
