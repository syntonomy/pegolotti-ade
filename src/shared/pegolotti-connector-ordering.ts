import * as z from 'zod'

/**
 * How Pegolotti prepares an order on a portal, whatever the connector family.
 * 'direct-order': the portal's order form is an editable draft the owner submits separately.
 */
export type PegolottiOrderEntry = 'cart' | 'direct-order'

export type PegolottiConnectorOrdering = {
  entry: PegolottiOrderEntry | 'unavailable'
  /** The prepared lines can switch variant, not only quantity. */
  variants: boolean
  /** Opens the portal's order summary without placing the order. */
  checkout: 'summary' | 'unavailable'
  /** Order minimums read on the portal; product minimums and steps come from the catalogue. */
  orderMinimums: number
}

export const pegolottiConnectorOrderEntrySchema = z.literal('direct-order')

export function connectorOrderingEntry(
  prepares: boolean,
  orderEntry: 'direct-order' | undefined
): PegolottiConnectorOrdering['entry'] {
  return prepares ? (orderEntry ?? 'cart') : 'unavailable'
}

export function validateConnectorOrderEntry(
  manifest: {
    orderEntry?: 'direct-order'
    mode?: 'catalogue-read-only'
    routes: { cart?: string }
  },
  context: z.RefinementCtx
): void {
  if (manifest.orderEntry && (!manifest.routes.cart || manifest.mode)) {
    context.addIssue({
      code: 'custom',
      path: ['orderEntry'],
      message: 'La commande directe se déclare avec la lecture de son brouillon modifiable.'
    })
  }
}
