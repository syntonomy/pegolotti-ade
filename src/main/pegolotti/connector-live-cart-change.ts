import type { PegolottiCartChange, PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import { isPegolottiCatalogueQuantityValid } from '../../shared/pegolotti-cart-schema'
import type { SupplierAdapter, SupplierCatalogueProduct } from './supplier-adapter'
import { cartRetainsLines, pinPegolottiCartChange } from './supplier-cart-expectation'
import { ConnectorLiveCartProbeError } from './connector-live-cart-probe-error'
import { sameConnectorLiveCartBaseline as sameCart } from './connector-live-cart-baseline'
import {
  readConnectorCartSnapshot,
  type ConnectorCartProbeJournal
} from './connector-cart-probe-journal'

export async function changeConnectorLiveCartQuantity(input: {
  channel: NonNullable<SupplierAdapter['cart']>
  recovery: NonNullable<SupplierAdapter['cart']>
  account: string
  baseline: PegolottiSupplierCart
  selected: SupplierCatalogueProduct
  expectedQuantity: number
  quantity: number
  attempted: boolean
  restoring: boolean
  verify: () => Promise<void>
  attemptedWrite: () => void
  journal?: ConnectorCartProbeJournal
}) {
  const { channel, recovery, account, baseline, selected, quantity, verify, journal } = input
  await verify()
  const before = await readConnectorCartSnapshot(channel, account)
  const line = before.cart.lines.find((entry) => entry.productId === selected.id)
  const original = baseline.lines.find((entry) => entry.productId === selected.id)
  if ((line?.quantity ?? 0) !== input.expectedQuantity) {
    throw new ConnectorLiveCartProbeError('tested-line-changed')
  }
  if (!input.restoring && !input.attempted && !sameCart(before.cart, baseline)) {
    throw new ConnectorLiveCartProbeError('baseline-cart-changed')
  }
  if (
    (before.cart.totalTaxBasis ?? null) !== (baseline.totalTaxBasis ?? null) ||
    (before.cart.fulfillment ?? null) !== (baseline.fulfillment ?? null) ||
    (quantity &&
      (!isPegolottiCatalogueQuantityValid(quantity, selected) ||
        (original && !isPegolottiCatalogueQuantityValid(quantity, original)) ||
        (line && !isPegolottiCatalogueQuantityValid(quantity, line)))) ||
    !cartRetainsLines(
      before.cart,
      baseline.lines.filter((entry) => entry.id !== original?.id)
    )
  ) {
    throw new ConnectorLiveCartProbeError('cart-constraints-changed')
  }
  const action: PegolottiCartChange =
    quantity === 0
      ? { kind: 'remove', lineId: line!.id }
      : line
        ? { kind: 'set-quantity', lineId: line.id, quantity }
        : { kind: 'add', productId: selected.id, quantity }
  const expected = pinPegolottiCartChange(before.cart, action, line, before.contextKey)
  if (journal) {
    const native = await readConnectorCartSnapshot(recovery, account)
    if (!sameCart(native.cart, before.cart)) {
      throw new ConnectorLiveCartProbeError('baseline-recovery-mismatch')
    }
    await journal.intent(native, quantity, input.restoring)
  }
  input.attemptedWrite()
  const result = await channel.change(account, action, selected, expected, async () => {
    await verify()
    await journal?.authorize()
  })
  if (journal) {
    const native = await readConnectorCartSnapshot(recovery, account)
    if (!sameCart(native.cart, result)) {
      throw new ConnectorLiveCartProbeError('restored-candidate-mismatch')
    }
    await journal.confirmed(native)
  }
  return action.kind
}
