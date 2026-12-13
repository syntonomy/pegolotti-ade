import type { Element, Root, RootContent } from 'hast'
import { prestaShopInteger, prestaShopProductPath } from './prestashop-cart-routes'
import { attribute, elements } from './supplier-html'
import { readPrestaShopProductStock } from './prestashop-product-stock'

const productFields = [
  'id_product',
  'id_product_attribute',
  'reference',
  'name',
  'price',
  'price_amount',
  'price_tax_exc',
  'quantity',
  'available_for_order',
  'allow_oosp',
  'minimal_quantity',
  'quantity_wanted',
  'url'
] as const
const flagTypes = [
  'discount',
  'discount-amount',
  'discount-percentage',
  'on-sale',
  'new',
  'pack',
  'online-only',
  'out_of_stock'
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function ownValue(record: Record<string, unknown>, key: string): unknown {
  return Object.getOwnPropertyDescriptor(record, key)?.value
}

function valueType(value: unknown) {
  return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
}

function scalarField(record: Record<string, unknown>, key: string) {
  if (!Object.hasOwn(record, key)) {
    return { present: false } as const
  }
  const value = ownValue(record, key)
  const type = valueType(value)
  return typeof value === 'boolean' || value === 0 || value === 1 || value === '0' || value === '1'
    ? ({ present: true, type, supported: true, value } as const)
    : ({ present: true, type, supported: false } as const)
}

function flagsField(record: Record<string, unknown>) {
  if (!Object.hasOwn(record, 'flags')) {
    return { present: false } as const
  }
  const value = ownValue(record, 'flags')
  const type = valueType(value)
  if (!Array.isArray(value) && !isRecord(value)) {
    return { present: true, type, supported: false } as const
  }
  const entries = Object.values(value)
  const types = new Set<(typeof flagTypes)[number]>()
  let unsupportedEntries = 0
  for (const entry of entries.slice(0, 16)) {
    const observedType = isRecord(entry) ? ownValue(entry, 'type') : undefined
    const knownType = flagTypes.find((candidate) => candidate === observedType)
    if (knownType) {
      types.add(knownType)
    } else {
      unsupportedEntries++
    }
  }
  const truncated = entries.length > 16
  return {
    present: true,
    type,
    supported: !truncated && unsupportedEntries === 0,
    types: [...types],
    inspectedEntries: Math.min(entries.length, 16),
    unsupportedEntries,
    truncated
  } as const
}

function identityControls(document: Root, form: Element) {
  const fields: Record<string, (string | null)[]> = { id_product: [], id_product_attribute: [] }
  function visit(node: Root | RootContent, ancestorForm: Element | null, disabled: boolean) {
    if (node.type !== 'element' && node.type !== 'root') {
      return
    }
    const element = node.type === 'element' ? node : null
    if (element?.tagName === 'datalist') {
      return
    }
    const currentForm = element?.tagName === 'form' ? element : ancestorForm
    if (element && ['input', 'select', 'textarea', 'button'].includes(element.tagName)) {
      const name = attribute(element, 'name')
      const explicitForm = attribute(element, 'form')
      const owned =
        explicitForm === null ? currentForm === form : explicitForm === 'add-to-cart-or-refresh'
      const type = (attribute(element, 'type') ?? 'text').toLowerCase()
      const submitted =
        element.tagName !== 'button' &&
        (element.tagName !== 'input' || !['submit', 'reset', 'button', 'image'].includes(type)) &&
        (element.tagName !== 'input' ||
          !['checkbox', 'radio'].includes(type) ||
          Boolean(element.properties.checked))
      if (
        name &&
        Object.hasOwn(fields, name) &&
        owned &&
        submitted &&
        !disabled &&
        !element.properties.disabled
      ) {
        fields[name]!.push(
          element.tagName === 'input' && type !== 'file' ? attribute(element, 'value') : null
        )
      }
    }
    const disabledFieldset = element?.tagName === 'fieldset' && Boolean(element.properties.disabled)
    const legend = disabledFieldset
      ? node.children.find((child) => child.type === 'element' && child.tagName === 'legend')
      : undefined
    for (const child of node.children) {
      visit(child, currentForm, disabled || Boolean(disabledFieldset && child !== legend))
    }
  }
  visit(document, null, false)
  return fields
}

function boundIdentity(document: Root, source: URL, record: Record<string, unknown>) {
  const productId = prestaShopInteger(ownValue(record, 'id_product'))
  const variantId = prestaShopInteger(ownValue(record, 'id_product_attribute'))
  const sourcePath = productId && prestaShopProductPath(source.href, source.origin, productId)
  const [form, duplicate] = elements(
    document,
    (node) => attribute(node, 'id') === 'add-to-cart-or-refresh'
  )
  const fields = form && identityControls(document, form)
  if (
    !productId ||
    variantId === null ||
    !sourcePath ||
    !form ||
    form.tagName !== 'form' ||
    duplicate ||
    fields?.id_product?.length !== 1 ||
    prestaShopInteger(fields.id_product[0]) !== productId
  ) {
    return null
  }
  const variants = fields.id_product_attribute!
  if (
    variants.length
      ? variants.length !== 1 || prestaShopInteger(variants[0]) !== variantId
      : variantId !== 0
  ) {
    return null
  }
  return { productId, variantId }
}

type UnobservedReason =
  | 'missing-product-data'
  | 'ambiguous-product-data'
  | 'invalid-product-data'
  | 'product-data-too-large'
  | 'identity-unverified'

function unobserved(reason: UnobservedReason) {
  return { status: 'unobserved', reason } as const
}

function readProductData(document: Root) {
  const [details, duplicate] = elements(
    document,
    (node) => attribute(node, 'id') === 'product-details'
  )
  if (duplicate) {
    return unobserved('ambiguous-product-data')
  }
  const json = details && attribute(details, 'data-product')
  if (!json) {
    return unobserved('missing-product-data')
  }
  if (Buffer.byteLength(json, 'utf8') > 256_000) {
    return unobserved('product-data-too-large')
  }
  try {
    const value: unknown = JSON.parse(json)
    return isRecord(value)
      ? ({ status: 'parsed', value } as const)
      : unobserved('invalid-product-data')
  } catch {
    return unobserved('invalid-product-data')
  }
}

export function describePrestaShopProduct(document: Root, source: URL, productPage: boolean) {
  const parsed = readProductData(document)
  const safeTypes: Partial<Record<(typeof productFields)[number], string>> = {}
  if (parsed.status === 'parsed') {
    for (const field of productFields) {
      const value = ownValue(parsed.value, field)
      if (['string', 'number', 'boolean'].includes(typeof value)) {
        safeTypes[field] = typeof value
      }
    }
  }
  const identity = parsed.status === 'parsed' && boundIdentity(document, source, parsed.value)
  const productPromotionData =
    parsed.status !== 'parsed'
      ? parsed
      : identity
        ? {
            status: 'observed' as const,
            ...identity,
            fields: {
              has_discount: scalarField(parsed.value, 'has_discount'),
              on_sale: scalarField(parsed.value, 'on_sale'),
              flags: flagsField(parsed.value)
            }
          }
        : unobserved('identity-unverified')
  // Bounded stock scalars, normalised as the catalogue saves them, only for the bound product.
  const productStockEvidence =
    identity && (readPrestaShopProductStock(parsed.value).stockEvidence ?? null)
  return {
    ...(Object.keys(safeTypes).length && { productFields: safeTypes }),
    ...(productPage && { productPromotionData }),
    ...(productPage && identity && { productStockEvidence })
  }
}
