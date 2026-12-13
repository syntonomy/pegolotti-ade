import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { PegolottiConnectorCheckoutProof } from '../../shared/pegolotti-connector-checkout-proof'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { SupplierAdapter } from './supplier-adapter'
import type { SupplierCheckoutProbe } from './supplier-checkout-probe'
import { ConnectorLiveCartProbeError } from './connector-live-cart-probe-error'

export function failedConnectorCheckoutProof(
  proof: PegolottiConnectorCheckoutProof | undefined,
  observed: SupplierCheckoutProbe | undefined
) {
  return proof && observed && !proof.reviewVerified
    ? {
        ...proof,
        reviewObserved: observed.reviewObserved,
        reviewPath: observed.reviewPath,
        reviewVerified: false
      }
    : proof
}

export async function qualifyConnectorLiveCheckout(
  cart: PegolottiSupplierCart,
  adapter: Pick<SupplierAdapter, 'openCheckout'>,
  account: string,
  verify: () => Promise<void>,
  assertCurrent: () => void,
  observed: () => SupplierCheckoutProbe | undefined,
  record: (proof: PegolottiConnectorCheckoutProof) => void,
  checkout: PegolottiConnectorManifest['checkout']
): Promise<PegolottiConnectorCheckoutProof> {
  const blocking = (cart.orderConditions ?? []).filter(
    (condition) =>
      condition.blocksCheckout ||
      condition.id === 'order-conditions-unverified' ||
      (condition.kind === 'minimum-amount' && condition.currentCents === null) ||
      (condition.kind === 'minimum-quantity' && condition.current === null)
  )
  const blockingRequirements = blocking.map(({ id }) => id).slice(0, 100)
  const eligible = cart.lines.length > 0 && blockingRequirements.length === 0
  // An unverified review only covers a filled cart held back by an order minimum.
  const minimumOutOfReach =
    cart.lines.length > 0 &&
    blocking.length > 0 &&
    blocking.every(({ kind }) => kind === 'minimum-amount' || kind === 'minimum-quantity')
  record({
    eligible,
    reviewObserved: false,
    reviewVerified: false,
    finalNotCommitted: true,
    blockingRequirements
  })
  if (eligible && adapter.openCheckout) {
    await verify()
    await adapter.openCheckout(account, assertCurrent)
    await verify()
  }
  const proof: PegolottiConnectorCheckoutProof = {
    eligible,
    reviewObserved: eligible && Boolean(observed()?.reviewObserved),
    reviewVerified: eligible && Boolean(observed()?.reviewVerified),
    ...(eligible && observed()?.reviewPath && { reviewPath: observed()!.reviewPath }),
    finalNotCommitted: true,
    blockingRequirements
  }
  record(proof)
  if (!proof.eligible && checkout && (checkout.state !== 'unverified' || !minimumOutOfReach)) {
    throw new ConnectorLiveCartProbeError('checkout-qualification-required')
  }
  if (proof.reviewObserved && !proof.reviewVerified) {
    throw new ConnectorLiveCartProbeError('checkout-review-unverified')
  }
  if (proof.reviewObserved && checkout?.state !== 'supported') {
    throw new ConnectorLiveCartProbeError('checkout-route-discovered')
  }
  return proof
}
