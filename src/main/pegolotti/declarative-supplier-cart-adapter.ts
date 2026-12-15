import { connectorRouteAddress } from '../../shared/pegolotti-connector-linked-site'
import { runSupplierConnectorProgram } from './connector-program'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { pegolottiCartChangeSchema } from '../../shared/pegolotti-cart-schema'
import type { SupplierAdapter } from './supplier-adapter'
import type { DeclarativeSupplierTransport } from './declarative-supplier-session'
import { assertPegolottiCartQuantity, cartRetainsLines } from './supplier-cart-expectation'
import {
  declarativeCartQuantities,
  expectedDeclarativeCartChange
} from './declarative-supplier-cart'
import { connectorCartWrite } from './declarative-supplier-cart-write'
import { requireSupplierResponse } from './declarative-supplier-response'

export function createDeclarativeSupplierCart(
  manifest: PegolottiDeclarativeSupplierManifest,
  transport: DeclarativeSupplierTransport,
  readCart: NonNullable<SupplierAdapter['cart']>['read']
): SupplierAdapter['cart'] {
  if (manifest.mode === 'catalogue-read-only') {
    return undefined
  }
  return {
    read: readCart,
    canChangeVariant: manifest.cartVariants === undefined,
    async change(accountKey, input, _product, expected, authorizeWrite) {
      const change = pegolottiCartChangeSchema.parse(input)
      if (change.kind === 'set-variant' && manifest.cartVariants !== undefined) {
        throw new Error('Le portail ne permet pas de modifier la variante dans le panier.')
      }
      const before = await readCart(accountKey)
      assertPegolottiCartQuantity(before, expected)
      const quantities = expectedDeclarativeCartChange(before, change)
      if (manifest.programs?.cartChange) {
        await runSupplierConnectorProgram(
          manifest,
          'cartChange',
          {
            path:
              manifest.routes.cart && connectorRouteAddress(manifest, 'cart', manifest.routes.cart),
            change,
            before,
            product: _product ?? null
          },
          transport,
          async () => {
            const current = await readCart(accountKey)
            if (
              current.lines.length !== before.lines.length ||
              !cartRetainsLines(current, before.lines)
            ) {
              throw new Error(
                'Le panier fournisseur a changé pendant la préparation de la modification.'
              )
            }
            assertPegolottiCartQuantity(current, expected)
            await authorizeWrite?.()
          }
        )
      } else {
        const write = connectorCartWrite(manifest, change, before)
        await authorizeWrite?.()
        const response = await (write.encoding === 'form'
          ? transport.postCart?.(write.path, write.body)
          : transport.postJson(write.path, write.body))
        if (!response) {
          throw new Error('Cette modification du panier est indisponible.')
        }
        requireSupplierResponse(response)
      }
      const after = await readCart(accountKey)
      const actual = declarativeCartQuantities(after)
      const retained = before.lines.filter(
        (line) =>
          (!('lineId' in change) || line.id !== change.lineId) &&
          (!('productId' in change) || line.productId !== change.productId)
      )
      if (
        actual.size !== quantities.size ||
        !cartRetainsLines(after, retained) ||
        [...quantities].some(
          ([productId, amount]) => Math.abs((actual.get(productId) ?? 0) - amount) > 1e-9
        )
      ) {
        throw new Error('Le portail n’a pas confirmé la modification attendue du panier.')
      }
      return after
    }
  }
}
