import type {
  PegolottiCartChange,
  PegolottiCatalogueProduct,
  PegolottiSupplierCart
} from '../../shared/pegolotti-catalogue'

type CartLine = PegolottiSupplierCart['lines'][number]
type CartLineExpectation = {
  productId: string
  quantity: number
  variant?: string | null
  selectedLine?: Pick<CartLine, 'id' | 'variant' | 'variantKey'> & { by: 'product' | 'line' }
}

export type PegolottiCartExpectation = CartLineExpectation & {
  replacement?: CartLineExpectation
  contextKey?: readonly (string | null)[] | null
  accountProof?: string
  fulfillment?: string
}

function normalizeCartVariant(value: string | null | undefined): string {
  return value?.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('fr') ?? ''
}

export function assertPegolottiCartLineVariant(
  line: PegolottiSupplierCart['lines'][number] | undefined,
  variant: string | null
): void {
  if (!line) {
    return
  }
  const matches =
    line.variantKey === undefined
      ? normalizeCartVariant(line.variant) === normalizeCartVariant(variant)
      : line.variantKey === line.productId
  if (!matches) {
    throw new Error('La variante présente dans le panier ne correspond pas à celle du calcul.')
  }
}

export function assertPegolottiCartQuantity(
  cart: PegolottiSupplierCart,
  expected?: PegolottiCartExpectation
): void {
  if (!expected) {
    return
  }
  assertCartLine(cart, expected)
  if (expected.replacement) {
    assertCartLine(cart, expected.replacement)
  }
}

export function cartRetainsLines(
  cart: PegolottiSupplierCart,
  retained: readonly CartLine[]
): boolean {
  const lines = new Map(cart.lines.map((line) => [line.id, line]))
  return retained.every((before) => {
    const after = lines.get(before.id)
    return (
      after?.productId === before.productId &&
      after.quantity === before.quantity &&
      after.variantKey === before.variantKey &&
      after.variant === before.variant
    )
  })
}

function assertCartLine(cart: PegolottiSupplierCart, expected: CartLineExpectation): void {
  const { selectedLine } = expected
  const lines = cart.lines.filter((line) =>
    selectedLine?.by === 'line'
      ? line.id === selectedLine.id
      : line.productId === expected.productId
  )
  const line = lines[0]
  if (
    lines.length > 1 ||
    (line?.quantity ?? 0) !== expected.quantity ||
    (selectedLine &&
      (line?.id !== selectedLine.id ||
        line.productId !== expected.productId ||
        line.variant !== selectedLine.variant ||
        line.variantKey !== selectedLine.variantKey))
  ) {
    throw new Error(
      'Le panier a changé depuis sa lecture. Vérifie les quantités avant de réessayer.'
    )
  }
  if (expected.variant !== undefined) {
    assertPegolottiCartLineVariant(line, expected.variant)
  }
}

export function assertPegolottiCartContext(
  contextKey: readonly (string | null)[],
  expected?: PegolottiCartExpectation
): void {
  if (
    expected?.contextKey !== undefined &&
    (expected.contextKey?.length !== contextKey.length ||
      contextKey.some((value, index) => value !== expected.contextKey?.[index]))
  ) {
    throw new Error('Le contexte de livraison ou de retrait a changé. Relis le panier.')
  }
}

export function pinPegolottiCartChange(
  cart: PegolottiSupplierCart,
  change: PegolottiCartChange,
  line: CartLine | undefined,
  contextKey: PegolottiCartExpectation['contextKey']
): PegolottiCartExpectation {
  const pin = (productId: string, selected?: CartLine): CartLineExpectation => {
    const observed = selected ?? cart.lines.find((entry) => entry.productId === productId)
    return {
      productId,
      quantity: observed?.quantity ?? 0,
      selectedLine: observed && {
        id: observed.id,
        variant: observed.variant,
        variantKey: observed.variantKey,
        by: selected ? 'line' : 'product'
      }
    }
  }
  const productId = change.kind === 'add' ? change.productId : line?.productId
  if (!productId) {
    throw new Error('Cette ligne n’est plus dans le panier fournisseur.')
  }
  const selected = pin(productId, line)
  const expected = {
    ...selected,
    contextKey,
    replacement: change.kind === 'set-variant' ? pin(change.productId) : undefined
  }
  assertPegolottiCartQuantity(cart, expected)
  return expected
}

export function pegolottiCartProductIdentity(
  product: PegolottiCatalogueProduct | null
): string | null {
  return (
    product &&
    JSON.stringify([
      product.id,
      product.reference,
      product.name,
      product.sourceUrl,
      product.variantGroupId,
      product.variant,
      product.packaging,
      product.format,
      product.unit,
      product.minQuantity,
      product.quantityStep,
      product.attributes?.map(({ name, value }) => JSON.stringify([name, value])).sort()
    ])
  )
}

function cartLabel({ name, variant }: { name: string; variant?: string | null }): string {
  return [name.slice(0, 126), variant?.slice(0, 48)].filter(Boolean).join(' · ')
}

export function describePegolottiCartChange(
  change: PegolottiCartChange,
  product: PegolottiCatalogueProduct | null,
  current: PegolottiSupplierCart,
  expected?: PegolottiCartExpectation
): { label: string; line?: CartLine } {
  assertPegolottiCartQuantity(current, expected)
  if (change.kind === 'add') {
    return { label: `Ajouter au panier · ${cartLabel(product!)} × ${change.quantity}` }
  }
  const line = current.lines.find(({ id }) => id === change.lineId)
  if (!line) {
    throw new Error('Cette ligne n’est plus dans le panier fournisseur.')
  }
  switch (change.kind) {
    case 'remove':
      return { label: `Retirer du panier · ${cartLabel(line)}`, line }
    case 'set-quantity':
      return { label: `Modifier la quantité · ${cartLabel(line)} × ${change.quantity}`, line }
    case 'set-variant':
      return { label: `Remplacer la variante · ${cartLabel(line)} → ${cartLabel(product!)}`, line }
  }
}
