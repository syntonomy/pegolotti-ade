import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiCartChange, PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import {
  isPegolottiCatalogueQuantityValid,
  PEGOLOTTI_CART_MAX_QUANTITY
} from '../../shared/pegolotti-cart-schema'
import { createSupplierConnector } from './supplier-connectors'
import { cartRetainsLines, pinPegolottiCartChange } from './supplier-cart-expectation'
import type { SupplierAdapter, SupplierCatalogueProduct } from './supplier-adapter'
import {
  assertConnectorCartThreshold,
  connectorLiveCartThresholds
} from './connector-live-cart-threshold'

export type ConnectorLiveCartProbe = {
  operations: string[]
  restored: boolean
  accountKey?: string
}
function sameCart(current: PegolottiSupplierCart, baseline: PegolottiSupplierCart) {
  return (
    current.lines.length === baseline.lines.length &&
    current.totalCents === baseline.totalCents &&
    cartRetainsLines(current, baseline.lines) &&
    baseline.lines.every(
      (before) =>
        current.lines.find((after) => after.id === before.id)?.amountCents === before.amountCents
    )
  )
}
export class ConnectorLiveCartProbeFailure extends Error {
  constructor(readonly proof: ConnectorLiveCartProbe) {
    super(
      proof.restored
        ? 'Le test réel du panier a échoué ; le panier initial a été conservé ou rétabli.'
        : 'Le test réel du panier a échoué et sa restauration n’a pas été confirmée. Ne relance pas une écriture avant vérification.'
    )
  }
}

export async function probeConnectorLiveCart(
  profileId: string,
  manifest: PegolottiConnectorManifest,
  current: () => boolean
): Promise<ConnectorLiveCartProbe> {
  let protocolCart: SupplierAdapter['cart']
  const { adapter, session } = createSupplierConnector(
    profileId,
    manifest,
    { passive: true },
    (cart) => {
      protocolCart = cart
    }
  )
  const operations: string[] = []
  let baseline: PegolottiSupplierCart | undefined
  let product: SupplierCatalogueProduct | undefined
  let baselineQuantity = 0
  let requestedQuantity = 0
  let attempted = false
  let restored = false
  let failure: unknown
  let verifiedAccount: string | undefined
  const assertCurrent = () => {
    if (!current()) {
      throw new Error('La demande de connecteur a changé.')
    }
  }
  try {
    assertCurrent()
    const cart = adapter.cart
    if (!cart || !adapter.verifyAccount || !adapter.catalogue) {
      throw new Error('La lecture du compte, du catalogue et du panier est nécessaire.')
    }
    const account = await adapter.verifyAccount()
    verifiedAccount = account
    const verify = async () => {
      assertCurrent()
      if ((await adapter.verifyAccount!()) !== account) {
        throw new Error('Le compte fournisseur a changé.')
      }
      assertCurrent()
    }
    await verify()
    baseline = await cart.read(account)
    const recovery = protocolCart ?? cart
    if (!sameCart(await recovery.read(account), baseline)) {
      throw new Error('La lecture de restauration ne correspond pas au panier initial.')
    }
    operations.push('read')
    let cursor: string | null = null
    const deadline = Date.now() + 90_000
    const cursors = new Set<string>()
    do {
      await verify()
      const page = await adapter.catalogue(account, cursor)
      const candidates = page.products.filter((candidate) => {
        const lines = baseline!.lines.filter((line) => line.productId === candidate.id)
        const quantity = lines[0]?.quantity ?? 0
        return (
          candidate.amountCents != null &&
          candidate.taxBasis != null &&
          candidate.availability !== 'unavailable' &&
          lines.length <= 1 &&
          Number.isSafeInteger(candidate.minQuantity) &&
          Number.isSafeInteger(candidate.quantityStep) &&
          (candidate.minQuantity ?? 0) > 0 &&
          (candidate.quantityStep ?? 0) > 0 &&
          (!quantity || isPegolottiCatalogueQuantityValid(quantity, candidate)) &&
          quantity + (candidate.minQuantity ?? 0) + (candidate.quantityStep ?? 0) <=
            PEGOLOTTI_CART_MAX_QUANTITY
        )
      })
      product =
        candidates.find(
          (candidate) => connectorLiveCartThresholds(baseline!, candidate).checks.length
        ) ??
        candidates.find((candidate) =>
          baseline!.lines.some((line) => line.productId === candidate.id)
        ) ??
        candidates[0]
      cursor = page.nextCursor
      if (cursor && (cursors.has(cursor) || cursors.size >= 200 || Date.now() > deadline)) {
        throw new Error('Aucune référence avec minimum et pas vérifiés dans la lecture bornée.')
      }
      if (cursor) {
        cursors.add(cursor)
      }
    } while (!product && cursor !== null)
    if (!product) {
      throw new Error('Le test réel demande une référence dont le minimum et le pas sont établis.')
    }
    const selected = product
    const original = baseline.lines.find((line) => line.productId === selected.id)
    baselineQuantity = original?.quantity ?? 0
    requestedQuantity = baselineQuantity
    const initialThresholds = connectorLiveCartThresholds(baseline, selected)
    const change = async (target: number, restoring = false) => {
      await verify()
      const channel = restoring ? recovery : cart
      const before = await channel.read(account)
      const line = before.lines.find((entry) => entry.productId === selected.id)
      if ((line?.quantity ?? 0) !== requestedQuantity) {
        throw new Error('La ligne testée a changé en dehors du test.')
      }
      if (!restoring && !sameCart(before, baseline!) && !attempted) {
        throw new Error('Le panier a changé avant le test.')
      }
      if (
        (target &&
          (!isPegolottiCatalogueQuantityValid(target, selected) ||
            (line && !isPegolottiCatalogueQuantityValid(target, line)))) ||
        !cartRetainsLines(
          before,
          baseline!.lines.filter((entry) => entry.id !== original?.id)
        )
      ) {
        throw new Error('Les règles ou les autres lignes du panier ont changé.')
      }
      const action: PegolottiCartChange =
        target === 0
          ? { kind: 'remove', lineId: line!.id }
          : line
            ? { kind: 'set-quantity', lineId: line.id, quantity: target }
            : { kind: 'add', productId: selected.id, quantity: target }
      const expected = pinPegolottiCartChange(before, action, line, null)
      requestedQuantity = target
      attempted = true
      await channel.change(account, action, selected, expected, verify)
      operations.push(restoring ? 'restore' : action.kind)
    }
    try {
      if (!original) {
        await change(selected.minQuantity!)
      }
      await change((original?.quantity ?? selected.minQuantity!) + selected.quantityStep!)
      await verify()
      const thresholds = connectorLiveCartThresholds(
        await cart.read(account),
        selected,
        baselineQuantity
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
          await change(target)
        }
        await verify()
        const checked = await cart.read(account)
        for (const check of checks.filter((entry) => entry.quantity === target)) {
          assertConnectorCartThreshold(checked, check.identity)
        }
        operations.push('minimum-quantity')
      }
    } catch (error) {
      failure = error
    } finally {
      if (attempted) {
        try {
          await verify()
          const actual = await recovery.read(account)
          const quantity =
            actual.lines.find((line) => line.productId === selected.id)?.quantity ?? 0
          if (quantity !== baselineQuantity) {
            await change(baselineQuantity, true)
          }
        } catch (error) {
          failure = error
        }
      }
      await verify()
      const final = await recovery.read(account)
      restored = sameCart(final, baseline)
      if (!restored) {
        failure = new Error('Le panier initial n’a pas été retrouvé.')
      } else {
        const candidate = await cart.read(account)
        if (!sameCart(candidate, baseline)) {
          failure = new Error('Le lecteur du candidat ne confirme pas le panier rétabli.')
        }
      }
    }
  } catch (error) {
    failure = error
    if (!attempted) {
      restored = true
    }
  } finally {
    session.close()
  }
  const proof = { operations, restored, accountKey: verifiedAccount }
  if (failure || !restored) {
    throw new ConnectorLiveCartProbeFailure(proof)
  }
  return proof
}
