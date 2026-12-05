import type { PegolottiCartChange, PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { requireDeclarativeSupplierRoute } from './declarative-supplier-route'

type CartFieldValue = string | number | boolean | null
type JsonBody = { [key: string]: CartFieldValue | JsonBody }
type BoundField = { path: readonly string[]; value: CartFieldValue }
type CartWrite =
  | { path: string; encoding: 'json'; body: PegolottiCartChange | JsonBody }
  | { path: string; encoding: 'form'; body: URLSearchParams }

function jsonBody(fields: readonly BoundField[]): JsonBody {
  const body: JsonBody = {}
  for (const { path, value } of fields) {
    let current = body
    for (const part of path.slice(0, -1)) {
      const next = current[part]
      if (next && typeof next === 'object') {
        current = next
      } else {
        const child: JsonBody = {}
        current[part] = child
        current = child
      }
    }
    current[path.at(-1)!] = value
  }
  return body
}

function formBody(fields: readonly BoundField[]): URLSearchParams {
  return new URLSearchParams(
    fields.map(({ path: [head, ...tail], value }) => [
      head + tail.map((part) => `[${part}]`).join(''),
      String(value ?? '')
    ])
  )
}

export function connectorCartWrite(
  manifest: PegolottiDeclarativeSupplierManifest,
  change: PegolottiCartChange,
  cart: PegolottiSupplierCart
): CartWrite {
  if (!manifest.cartWrites) {
    return {
      path: requireDeclarativeSupplierRoute(manifest, 'cartMutation'),
      encoding: 'json',
      body: change
    }
  }
  const operation = manifest.cartWrites[change.kind]
  if (!operation) {
    throw new Error('Cette modification du panier est indisponible.')
  }
  const lineId = 'lineId' in change ? change.lineId : undefined
  const line = lineId && cart.lines.find(({ id }) => id === lineId)
  const values = {
    productId: 'productId' in change ? change.productId : undefined,
    lineId,
    quantity: 'quantity' in change ? change.quantity : undefined,
    currentProductId: line ? line.productId : undefined,
    currentQuantity: line ? line.quantity : undefined
  }
  const fields = operation.fields.map((field) => {
    const value = 'from' in field ? values[field.from] : field.value
    if (value === undefined) {
      throw new Error('La modification du panier ne peut pas être préparée pour ce portail.')
    }
    return { path: field.to, value }
  })
  const { path, encoding } = operation
  return encoding === 'form'
    ? { path, encoding, body: formBody(fields) }
    : { path, encoding, body: jsonBody(fields) }
}
