import type { Root } from 'hast'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import {
  isPegolottiCatalogueQuantityValid,
  PEGOLOTTI_CART_MAX_QUANTITY
} from '../../shared/pegolotti-cart-schema'
import type { SupplierAdapter, SupplierCatalogueProduct } from './supplier-adapter'
import { SupplierPortalContractError } from './supplier-failure-log'
import { assertPegolottiCartQuantity, cartRetainsLines } from './supplier-cart-expectation'
import { parseEuroCents } from './supplier-html'
import { requireSupplierResponse } from './declarative-supplier-response'
import { readPrestaShopAddForm } from './prestashop-cart-product-form'
import {
  prestaShopCartWriteUrl,
  prestaShopInteger,
  prestaShopProductPath
} from './prestashop-cart-routes'
import { prestaShopDisplayedTaxBasis, readPrestaShopPageData } from './prestashop-page-data'
import { readPrestaShopQuantityRules } from './prestashop-quantity-rules'
import { supplierCartRefusal } from './supplier-cart-refusal'

type CartLine = PegolottiSupplierCart['lines'][number]
type NativeCartLine = {
  line: CartLine
  product: number
  variant: number
  customization: number
  updateUrl: string | null
  removeUrl: string | null
}
type Transport = {
  read: (path: string, account: string) => Promise<Root>
  post?: (path: string, form: URLSearchParams) => Promise<Response>
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function cartTotalTaxBasis(
  page: Record<string, unknown> | null,
  totals: Record<string, unknown> | null,
  totalCents: number | null
) {
  const total = object(totals?.total)
  const labels = (entry: Record<string, unknown> | null) => {
    const label = typeof entry?.label === 'string' ? entry.label : ''
    return (['HT', 'TTC'] as const).filter((basis) => new RegExp(`\\b${basis}\\b`, 'i').test(label))
  }
  const published = labels(total)
  const configured = prestaShopDisplayedTaxBasis(page)
  const basis = published[0] ?? configured
  if (
    totalCents === null ||
    !basis ||
    published.length > 1 ||
    (configured && configured !== basis)
  ) {
    return undefined
  }
  const coherent = (entry: Record<string, unknown>) => {
    const cents = typeof entry.value === 'string' ? parseEuroCents(entry.value) : null
    return cents !== null &&
      (entry.amount === undefined ||
        (typeof entry.amount === 'number' && parseEuroCents(String(entry.amount)) === cents))
      ? cents
      : null
  }
  if (!total || coherent(total) !== totalCents) {
    return undefined
  }
  const entries = [
    ['HT', object(totals?.total_excluding_tax)],
    ['TTC', object(totals?.total_including_tax)]
  ] as const
  for (const [tax, entry] of entries) {
    if (entry && (coherent(entry) === null || labels(entry).some((label) => label !== tax))) {
      return undefined
    }
  }
  const selected = entries.find(([tax]) => tax === basis)?.[1]
  return selected ? (coherent(selected) === totalCents ? basis : undefined) : published[0]
}

export function withPrestaShopCartProductId<
  T extends Pick<SupplierCatalogueProduct, 'id' | 'identity'>
>(product: T): T {
  const nativeId = prestaShopInteger(product.id)
  const variant = prestaShopInteger(product.identity?.supplierVariantId ?? 0)
  if (!nativeId || variant === null) {
    throw new SupplierPortalContractError('L’identifiant de la référence PrestaShop est incomplet.')
  }
  return { ...product, id: `${nativeId}:${variant}` }
}

function snapshot(root: Root, supplierId: PegolottiLiveSupplierId) {
  const page = readPrestaShopPageData(root)
  const cart = object(page?.cart)
  if (!Array.isArray(cart?.products) || cart.products.length > 1000) {
    throw new SupplierPortalContractError('Le panier PrestaShop n’a pas été reconnu.')
  }
  const lines = new Map<string, NativeCartLine>()
  for (const candidate of cart.products) {
    const entry = object(candidate)
    const product = prestaShopInteger(entry?.id_product)
    const variant = prestaShopInteger(entry?.id_product_attribute ?? 0)
    const customization = prestaShopInteger(entry?.id_customization ?? 0)
    const quantity = prestaShopInteger(entry?.cart_quantity ?? entry?.quantity)
    const name = typeof entry?.name === 'string' ? entry.name.trim().slice(0, 240) : ''
    if (!entry || !product || variant === null || customization === null || !quantity || !name) {
      throw new SupplierPortalContractError('Une ligne du panier PrestaShop n’a pas été reconnue.')
    }
    const productId = `${product}:${variant}`
    const gift = [true, '1', 1].some((value) => value === entry.is_gift)
    const id = `${productId}:${customization}${gift ? ':gift' : ''}`
    if (lines.has(id)) {
      throw new SupplierPortalContractError('Le panier PrestaShop contient des lignes ambiguës.')
    }
    const labels = Object.values(object(entry.attributes) ?? {}).filter(
      (item): item is string => typeof item === 'string'
    )
    lines.set(id, {
      product,
      variant,
      customization,
      updateUrl:
        !gift && typeof entry.update_quantity_url === 'string' ? entry.update_quantity_url : null,
      removeUrl:
        !gift && typeof entry.remove_from_cart_url === 'string' ? entry.remove_from_cart_url : null,
      line: {
        id,
        productId,
        name,
        quantity,
        ...(typeof entry.category === 'string' && { category: entry.category.slice(0, 240) }),
        ...readPrestaShopQuantityRules(undefined, entry.minimal_quantity),
        amountCents: typeof entry.total === 'string' ? parseEuroCents(entry.total) : null,
        variant: labels.join(' · ').slice(0, 240) || null,
        variantKey: productId
      }
    })
  }
  const totals = object(cart.totals)
  const total = object(totals?.total)?.value
  const totalCents = typeof total === 'string' ? parseEuroCents(total) : null
  const totalTaxBasis = cartTotalTaxBasis(page, totals, totalCents)
  const value: PegolottiSupplierCart = {
    supplierId,
    lines: [...lines.values()].map(({ line }) => line),
    totalCents,
    ...(totalTaxBasis && { totalTaxBasis })
  }
  return { cart: value, lines }
}

export function createPrestaShopCart(
  supplierId: PegolottiLiveSupplierId,
  origin: string,
  path: string,
  transport: Transport
): NonNullable<SupplierAdapter['cart']> {
  const read = async (account: string) =>
    snapshot(await transport.read(`${path}?action=show`, account), supplierId)
  async function apply(target: string, form: URLSearchParams) {
    if (!transport.post) {
      throw new Error('La modification de ce panier est indisponible.')
    }
    const reply = await transport.post(target, form)
    requireSupplierResponse(reply)
    const result = object(await reply.json().catch(() => null))
    if (
      !result ||
      (result.success !== true && result.hasError !== false) ||
      result.hasError === true ||
      result.success === false ||
      (Array.isArray(result.errors) && result.errors.length > 0) ||
      (typeof result.errors === 'string' && result.errors.trim())
    ) {
      throw supplierCartRefusal(
        'Le portail PrestaShop n’a pas confirmé la modification du panier.',
        result
      )
    }
  }
  return {
    canChangeVariant: false,
    read: async (account) => (await read(account)).cart,
    async change(account, change, article, expected, authorizeWrite) {
      if (change.kind === 'set-variant') {
        throw new Error('Le panier PrestaShop ne permet pas de remplacer directement une variante.')
      }
      const before = await read(account)
      assertPegolottiCartQuantity(before.cart, expected)
      let lineId: string
      let quantity: number | undefined
      let target: string
      let form: URLSearchParams
      if (change.kind === 'add') {
        const [productId, variantId, extra] = change.productId.split(':')
        const product = prestaShopInteger(productId)
        const variant = prestaShopInteger(variantId)
        const productPath =
          product && article?.sourceUrl && prestaShopProductPath(article.sourceUrl, origin, product)
        if (
          !article ||
          article.id !== change.productId ||
          !product ||
          variant === null ||
          extra !== undefined ||
          !productPath
        ) {
          throw new Error('La fiche de cette référence PrestaShop est indisponible.')
        }
        lineId = `${change.productId}:0`
        quantity = (before.lines.get(lineId)?.line.quantity ?? 0) + change.quantity
        if (quantity > PEGOLOTTI_CART_MAX_QUANTITY) {
          throw new Error('La quantité dépasse la limite du panier.')
        }
        target = path
        form = readPrestaShopAddForm(
          await transport.read(productPath, account),
          origin,
          path,
          article,
          product,
          variant,
          change.quantity
        )
        const current = await read(account)
        assertPegolottiCartQuantity(current.cart, expected)
        if (
          current.lines.size !== before.lines.size ||
          !cartRetainsLines(current.cart, before.cart.lines)
        ) {
          throw new Error('Le panier PrestaShop a changé pendant la lecture de la fiche.')
        }
      } else {
        lineId = change.lineId
        const entry = before.lines.get(lineId)
        const action = change.kind === 'remove' ? 'delete' : 'update'
        const href = action === 'delete' ? entry?.removeUrl : entry?.updateUrl
        const url = href && prestaShopCartWriteUrl(href, origin, path)
        if (
          !entry ||
          !url ||
          url.searchParams.get(action) !== '1' ||
          prestaShopInteger(url.searchParams.get('id_product')) !== entry.product ||
          prestaShopInteger(url.searchParams.get('id_product_attribute') ?? 0) !== entry.variant ||
          prestaShopInteger(url.searchParams.get('id_customization') ?? 0) !== entry.customization
        ) {
          throw new Error('La destination publiée ne correspond pas à cette ligne du panier.')
        }
        target = url.href
        form = new URLSearchParams({ ajax: '1', action: 'update' })
        if (change.kind === 'set-quantity') {
          quantity = change.quantity
          if (!isPegolottiCatalogueQuantityValid(quantity, entry.line)) {
            throw new Error('Cette quantité ne respecte pas le conditionnement du fournisseur.')
          }
          const delta = quantity - entry.line.quantity
          if (!delta) {
            return before.cart
          }
          form.set('op', delta > 0 ? 'up' : 'down')
          form.set('qty', String(Math.abs(delta)))
        }
      }
      await authorizeWrite?.()
      await apply(target, form)
      const after = await read(account)
      const unchanged = before.cart.lines.filter(({ id }) => id !== lineId)
      if (
        after.lines.get(lineId)?.line.quantity !== quantity ||
        after.lines.size !== unchanged.length + Number(quantity !== undefined) ||
        !cartRetainsLines(after.cart, unchanged)
      ) {
        throw new Error('L’état du panier PrestaShop est inattendu. Relis-le avant de réessayer.')
      }
      return after.cart
    }
  }
}
