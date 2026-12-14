import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { ConnectorLiveCartProbe } from './connector-live-cart-probe'
import type { ConnectorRepair } from './connector-repair-task'
import { isScopedConnectorRepair } from './connector-repair-scope'

/** A scoped repair keeps the active, already cart-tested contract, so it never needs a new probe. */
export function connectorNeedsLiveCart(
  manifest: PegolottiConnectorManifest,
  request: { repair?: ConnectorRepair }
): boolean {
  return Boolean(manifest.routes.cart) && !isScopedConnectorRepair(request.repair)
}

export function connectorLiveCartMissing(
  manifest: PegolottiConnectorManifest,
  request: { repair?: ConnectorRepair },
  cart: ConnectorLiveCartProbe | undefined,
  phase: 'fictive' | 'portail' | undefined
) {
  return phase === 'portail' && connectorNeedsLiveCart(manifest, request) && !cart?.restored
    ? {
        success: false as const,
        report: {
          status: 'waiting',
          code: 'live-cart-test-required',
          blockedBy: ['recette-portail' as const]
        }
      }
    : undefined
}

export function connectorCheckoutQualificationFailure(
  manifest: PegolottiConnectorManifest,
  cart: ConnectorLiveCartProbe | undefined,
  input: {
    mode: 'test' | 'delivery'
    liveCart?: boolean
    request: { requiresCheckout?: boolean; repair?: ConnectorRepair }
  },
  phase: 'fictive' | 'portail' | undefined
) {
  const delivery = input.mode === 'delivery'
  if (
    !(delivery || (phase === 'portail' && !input.liveCart)) ||
    !connectorNeedsLiveCart(manifest, input.request)
  ) {
    return undefined
  }
  const proof = cart?.checkout
  const review = manifest.checkout
  const missingReview =
    review?.state === 'supported' &&
    (!proof?.eligible ||
      !proof.reviewObserved ||
      !proof.reviewVerified ||
      proof.reviewPath !== review.reviewPath)
  if (!cart?.restored || missingReview) {
    return {
      success: false as const,
      report: {
        code: 'live-cart-test-required',
        status: 'waiting',
        failurePhase: 'recette-portail' as const,
        next: 'Appelle tester_manifeste_connecteur avec panierReel:true pour vérifier et rétablir le panier réel avant livraison.'
      }
    }
  }
  if (delivery && input.request.requiresCheckout && !review) {
    return {
      success: false as const,
      report: {
        code: 'checkout-missing',
        status: 'waiting',
        failurePhase: 'recette-portail' as const,
        next: 'Avant livraison, reporte dans checkout la route observée par la sonde panierReel:true, ou déclare unavailable avec sa raison si le panier admissible n’offre aucun récapitulatif sûr.'
      }
    }
  }
  if (
    manifest.checkout?.state === 'unverified' &&
    (cart.checkout?.eligible !== false || !cart.checkout.blockingRequirements.length)
  ) {
    return {
      success: false as const,
      report: {
        code: 'checkout-qualification-required',
        failurePhase: 'recette-portail' as const,
        next: 'Un récapitulatif non vérifié suppose un panier rempli que la sonde native n’a pas pu porter au minimum de commande. Relance la sonde avec panierReel:true, puis reporte la route observée ou une indisponibilité établie.'
      }
    }
  }
  if (
    manifest.checkout?.state === 'unavailable' &&
    manifest.orderRequirements?.length &&
    !cart?.checkout?.eligible
  ) {
    return {
      success: false as const,
      report: {
        code: 'checkout-qualification-required',
        failurePhase: 'recette-portail' as const,
        next: 'Le minimum de commande ne prouve pas une absence de récapitulatif. Relance la sonde native avec panierReel:true pour qualifier le panier admissible et restaurer son état initial.'
      }
    }
  }
  return undefined
}
