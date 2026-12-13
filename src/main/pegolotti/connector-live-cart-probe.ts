import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import { createSupplierConnector } from './supplier-connectors'
import type { SupplierAdapter } from './supplier-adapter'
import {
  assertConnectorCartThreshold,
  connectorLiveCartThresholds,
  nextConnectorLiveCartQuantity
} from './connector-live-cart-threshold'
import {
  ConnectorLiveCartProbeFailure,
  connectorLiveCartProbeDiagnostic,
  type ConnectorLiveCartProbeDiagnostic,
  type ConnectorLiveCartProbePhase
} from './connector-live-cart-probe-failure'
export { ConnectorLiveCartProbeFailure } from './connector-live-cart-probe-failure'
import { ConnectorLiveCartProbeError } from './connector-live-cart-probe-error'
import type { SupplierCheckoutProbe } from './supplier-checkout-probe'
import type { PegolottiConnectorCheckoutProof } from '../../shared/pegolotti-connector-checkout-proof'
import {
  qualifyConnectorLiveCheckout,
  failedConnectorCheckoutProof
} from './connector-live-checkout-qualification'
import { inspectSupplierCheckout } from './supplier-checkout-probe'
import {
  sameConnectorLiveCartBaseline as sameCart,
  withNativeCartQuantityRules
} from './connector-live-cart-baseline'
import { sameConnectorCartContext } from './connector-cart-recovery-eligibility'
import {
  readConnectorLiveCartProduct,
  type VerifiedConnectorLiveCatalogue
} from './connector-live-cart-catalogue'

import { changeConnectorLiveCartQuantity } from './connector-live-cart-change'
import {
  readConnectorCartSnapshot,
  type ConnectorCartProbeJournal
} from './connector-cart-probe-journal'

export type ConnectorLiveCartProbe = ConnectorLiveCartProbeFailure['proof']
export async function probeConnectorLiveCart(
  profileId: string,
  manifest: ConnectorDeliveryManifest,
  current: () => boolean,
  verifiedCatalogue?: VerifiedConnectorLiveCatalogue,
  expectedAccountKey?: string,
  journal?: ConnectorCartProbeJournal
): Promise<ConnectorLiveCartProbe> {
  let protocolCart: SupplierAdapter['cart']
  let observedCheckout: SupplierCheckoutProbe | undefined
  let checkout: PegolottiConnectorCheckoutProof | undefined
  const { adapter, session } = createSupplierConnector(
    profileId,
    manifest,
    {
      passive: true,
      checkoutProbe: (target, read) =>
        inspectSupplierCheckout(
          target,
          manifest.origin,
          read,
          assertCurrent,
          (proof) => (observedCheckout = proof)
        )
    },
    (cart) => (protocolCart = cart)
  )
  const operations: string[] = []
  let baseline: PegolottiSupplierCart | undefined
  let baselineQuantity = 0
  let requestedQuantity = 0
  let attempted = false
  let restored = false
  let phase: ConnectorLiveCartProbePhase = 'account'
  let failure: ConnectorLiveCartProbeDiagnostic | undefined
  let restorationFailure: typeof failure
  const recordFailure = (error: unknown) => {
    checkout = failedConnectorCheckoutProof(checkout, observedCheckout)
    const diagnostic = {
      ...connectorLiveCartProbeDiagnostic(error, phase, manifest),
      ...(checkout && { checkout })
    }
    if (failure && phase.startsWith('restore-')) {
      restorationFailure ??= diagnostic
    }
    failure ??= diagnostic
  }
  let verifiedAccount: string | undefined
  const assertCurrent = () => {
    if (!current()) {
      throw new ConnectorLiveCartProbeError('request-changed')
    }
  }
  try {
    assertCurrent()
    const cart = adapter.cart
    if (!cart || !adapter.verifyAccount || !adapter.catalogue) {
      throw new ConnectorLiveCartProbeError('cart-capabilities-unavailable')
    }
    const account = await adapter.verifyAccount()
    if (expectedAccountKey !== undefined && account !== expectedAccountKey) {
      throw new ConnectorLiveCartProbeError('account-changed')
    }
    verifiedAccount = account
    if (verifiedCatalogue) {
      if (verifiedCatalogue.profileId !== profileId || verifiedCatalogue.manifest !== manifest) {
        throw new ConnectorLiveCartProbeError('request-changed')
      }
      verifiedCatalogue.assertCurrent()
      if (verifiedCatalogue.accountKey !== account) {
        throw new ConnectorLiveCartProbeError('account-changed')
      }
    }
    const verifyAccount = async () => {
      if ((await adapter.verifyAccount!()) !== account) {
        throw new ConnectorLiveCartProbeError('account-changed')
      }
    }
    const verify = async () => {
      assertCurrent()
      await verifyAccount()
      assertCurrent()
    }
    // Once a write may have landed, restoring it only requires the same supplier account.
    const verifyRestoration = async () => (attempted ? verifyAccount() : verify())
    await verify()
    phase = 'baseline-read'
    baseline = await cart.read(account)
    const recovery = protocolCart ?? cart
    phase = 'baseline-recovery-read'
    const nativeSnapshot = await readConnectorCartSnapshot(recovery, account)
    const nativeBaseline = nativeSnapshot.cart
    if (!sameCart(nativeBaseline, baseline)) {
      throw new ConnectorLiveCartProbeError('baseline-recovery-mismatch')
    }
    const quantityBaseline = withNativeCartQuantityRules(baseline, nativeBaseline)
    operations.push('read')
    phase = 'catalogue-read'
    const selected = await readConnectorLiveCartProduct(
      manifest,
      adapter,
      account,
      quantityBaseline,
      verify,
      verifiedCatalogue
    )
    await journal?.begin(account, baseline, selected, nativeSnapshot)
    const original = quantityBaseline.lines.find((line) => line.productId === selected.id)
    baselineQuantity = original?.quantity ?? 0
    requestedQuantity = baselineQuantity
    const initialThresholds = connectorLiveCartThresholds(quantityBaseline, selected)
    const change = async (target: number, restoring = false) => {
      if (restoring) {
        phase = 'restore-write'
      } else if (initialThresholds.checks.some((check) => check.quantity <= target)) {
        phase = 'minimum-quantity-change'
      }
      const kind = await changeConnectorLiveCartQuantity({
        channel: restoring ? recovery : cart,
        recovery,
        account,
        baseline: quantityBaseline,
        selected,
        expectedQuantity: requestedQuantity,
        quantity: target,
        attempted,
        restoring,
        verify: restoring ? verifyRestoration : verify,
        journal,
        attemptedWrite: () => {
          requestedQuantity = target
          attempted = true
        }
      })
      operations.push(restoring ? 'restore' : kind)
    }
    try {
      phase = 'quantity-change'
      const initial = original?.quantity ?? nextConnectorLiveCartQuantity(selected)
      const next =
        initial === undefined
          ? undefined
          : nextConnectorLiveCartQuantity(selected, original, initial)
      if (initial === undefined || next === undefined) {
        throw new ConnectorLiveCartProbeError('cart-constraints-changed')
      }
      if (!original) {
        await change(initial)
      }
      await change(next)
      phase = 'minimum-quantity-planning'
      await verify()
      const thresholds = connectorLiveCartThresholds(
        await cart.read(account),
        selected,
        baselineQuantity,
        original
      )
      const checks = [
        ...new Map(
          [...initialThresholds.checks, ...thresholds.checks].map((check) => [
            check.identity,
            check
          ])
        ).values()
      ]
      if (thresholds.untested) {
        operations.push('minimum-quantity-not-tested')
      }
      for (const target of [...new Set(checks.map((check) => check.quantity))].sort(
        (left, right) => left - right
      )) {
        if (target !== requestedQuantity) {
          phase = 'minimum-quantity-change'
          await change(target)
        }
        phase = 'minimum-quantity-verification'
        await verify()
        const checked = await cart.read(account)
        for (const check of checks.filter((entry) => entry.quantity === target)) {
          assertConnectorCartThreshold(checked, check.identity)
        }
        operations.push(
          checks.some((entry) => entry.quantity === target && entry.kind === 'minimum-amount')
            ? 'minimum-amount'
            : 'minimum-quantity'
        )
      }
      phase = 'checkout-qualification'
      checkout = await qualifyConnectorLiveCheckout(
        await cart.read(account),
        adapter,
        account,
        verify,
        assertCurrent,
        () => observedCheckout,
        (proof) => (checkout = proof),
        manifest.version === 4 ? undefined : manifest.checkout
      )
    } catch (error) {
      recordFailure(error)
    } finally {
      if (attempted) {
        try {
          phase = 'restore-read'
          await verifyRestoration()
          const actual = await recovery.read(account)
          const quantity =
            actual.lines.find((line) => line.productId === selected.id)?.quantity ?? 0
          if (quantity !== baselineQuantity) {
            await change(baselineQuantity, true)
          }
        } catch (error) {
          recordFailure(error)
        }
      }
      phase = 'restore-verification'
      await verifyRestoration()
      const final = await readConnectorCartSnapshot(recovery, account)
      // The journal also binds the cart container, e.g. an Easy CMD pending order left empty.
      restored =
        sameCart(final.cart, baseline) &&
        (!journal || sameConnectorCartContext(final, nativeSnapshot))
      if (!restored) {
        recordFailure(new ConnectorLiveCartProbeError('restoration-mismatch'))
      } else {
        phase = 'restored-candidate-read'
        const candidate = await cart.read(account)
        if (!sameCart(candidate, baseline)) {
          recordFailure(new ConnectorLiveCartProbeError('restored-candidate-mismatch'))
        } else {
          await journal?.restored(final)
        }
      }
    }
  } catch (error) {
    recordFailure(error)
    if (!attempted) {
      restored = true
    }
  } finally {
    session.close()
  }
  const proof = {
    operations,
    restored,
    accountKey: verifiedAccount,
    ...(checkout && { checkout }),
    ...(journal && !restored && { recoveryPending: true as const })
  }
  if (failure || !restored) {
    throw new ConnectorLiveCartProbeFailure(
      proof,
      failure ?? connectorLiveCartProbeDiagnostic(undefined, 'restore-verification', manifest),
      restorationFailure
    )
  }
  return proof
}
