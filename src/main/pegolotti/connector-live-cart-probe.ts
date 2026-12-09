import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'
import type { PegolottiCartChange, PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import { isPegolottiCatalogueQuantityValid } from '../../shared/pegolotti-cart-schema'
import { createSupplierConnector } from './supplier-connectors'
import { cartRetainsLines, pinPegolottiCartChange } from './supplier-cart-expectation'
import type { SupplierAdapter } from './supplier-adapter'
import {
  assertConnectorCartThreshold,
  connectorLiveCartThresholds,
  nextConnectorLiveCartQuantity
} from './connector-live-cart-threshold'
import {
  ConnectorLiveCartProbeFailure,
  connectorLiveCartProbeDiagnostic,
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
import { sameConnectorLiveCartBaseline as sameCart } from './connector-live-cart-baseline'
import {
  readConnectorLiveCartProduct,
  type VerifiedConnectorLiveCatalogue
} from './connector-live-cart-catalogue'

export type ConnectorLiveCartProbe = ConnectorLiveCartProbeFailure['proof']
export async function probeConnectorLiveCart(
  profileId: string,
  manifest: ConnectorDeliveryManifest,
  current: () => boolean,
  verifiedCatalogue?: VerifiedConnectorLiveCatalogue,
  expectedAccountKey?: string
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
  let failure: ReturnType<typeof connectorLiveCartProbeDiagnostic> | undefined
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
    const verify = async () => {
      assertCurrent()
      if ((await adapter.verifyAccount!()) !== account) {
        throw new ConnectorLiveCartProbeError('account-changed')
      }
      assertCurrent()
    }
    await verify()
    phase = 'baseline-read'
    baseline = await cart.read(account)
    const recovery = protocolCart ?? cart
    phase = 'baseline-recovery-read'
    const nativeBaseline = await recovery.read(account)
    if (!sameCart(nativeBaseline, baseline)) {
      throw new ConnectorLiveCartProbeError('baseline-recovery-mismatch')
    }
    const quantityBaseline = {
      ...baseline,
      lines: baseline.lines.map((line) => {
        const native = nativeBaseline.lines.find((entry) => entry.id === line.id)
        return {
          ...line,
          minQuantity: line.minQuantity ?? native?.minQuantity,
          quantityStep: line.quantityStep ?? native?.quantityStep
        }
      })
    }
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
      await verify()
      const channel = restoring ? recovery : cart
      const { cart: before, contextKey } = channel.readWithContext
        ? await channel.readWithContext(account)
        : { cart: await channel.read(account), contextKey: null }
      const line = before.lines.find((entry) => entry.productId === selected.id)
      if ((line?.quantity ?? 0) !== requestedQuantity) {
        throw new ConnectorLiveCartProbeError('tested-line-changed')
      }
      if (!restoring && !sameCart(before, baseline!) && !attempted) {
        throw new ConnectorLiveCartProbeError('baseline-cart-changed')
      }
      if (
        (before.totalTaxBasis ?? null) !== (baseline!.totalTaxBasis ?? null) ||
        (before.fulfillment ?? null) !== (baseline!.fulfillment ?? null) ||
        (target &&
          (!isPegolottiCatalogueQuantityValid(target, selected) ||
            (original && !isPegolottiCatalogueQuantityValid(target, original)) ||
            (line && !isPegolottiCatalogueQuantityValid(target, line)))) ||
        !cartRetainsLines(
          before,
          baseline!.lines.filter((entry) => entry.id !== original?.id)
        )
      ) {
        throw new ConnectorLiveCartProbeError('cart-constraints-changed')
      }
      const action: PegolottiCartChange =
        target === 0
          ? { kind: 'remove', lineId: line!.id }
          : line
            ? { kind: 'set-quantity', lineId: line.id, quantity: target }
            : { kind: 'add', productId: selected.id, quantity: target }
      const expected = pinPegolottiCartChange(before, action, line, contextKey)
      requestedQuantity = target
      attempted = true
      await channel.change(account, action, selected, expected, verify)
      operations.push(restoring ? 'restore' : action.kind)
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
          await verify()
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
      await verify()
      const final = await recovery.read(account)
      restored = sameCart(final, baseline)
      if (!restored) {
        recordFailure(new ConnectorLiveCartProbeError('restoration-mismatch'))
      } else {
        phase = 'restored-candidate-read'
        const candidate = await cart.read(account)
        if (!sameCart(candidate, baseline)) {
          recordFailure(new ConnectorLiveCartProbeError('restored-candidate-mismatch'))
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
  const proof = { operations, restored, accountKey: verifiedAccount, ...(checkout && { checkout }) }
  if (failure || !restored) {
    throw new ConnectorLiveCartProbeFailure(
      proof,
      failure ?? connectorLiveCartProbeDiagnostic(undefined, 'restore-verification', manifest),
      restorationFailure
    )
  }
  return proof
}
