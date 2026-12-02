import type { Element, Root } from 'hast'
import type { SupplierCatalogueProduct } from './supplier-adapter'
import { readOdooMoney } from './odoo-catalogue'
import {
  attribute,
  odooUrl,
  elements,
  hasClass,
  textContent,
  type OdooWebsitePortal
} from './odoo-html'
import { rawText } from './supplier-html'

type Attribute = NonNullable<SupplierCatalogueProduct['attributes']>[number]

export type OdooVariantValue = Attribute & { id: number; selected: boolean }

export type OdooProductDetails = {
  product: SupplierCatalogueProduct
  templateId: number
  variantId: number
  groups: OdooVariantValue[][]
  purchasable: boolean
  unsupportedOptions: boolean
  vatRate: number | null
}

export function odooId(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^[1-9]\d*$/.test(value))) {
    return null
  }
  const number = Number(value)
  return Number.isSafeInteger(number) && number > 0 ? number : null
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() || null : null
}

function schemaEntities(root: Root): Record<string, unknown>[] {
  return elements(
    root,
    (node) => node.tagName === 'script' && attribute(node, 'type') === 'application/ld+json'
  ).flatMap((node) => {
    try {
      const parsed: unknown = JSON.parse(rawText(node))
      return (Array.isArray(parsed) ? parsed : [parsed]).flatMap((entity) => {
        const item = record(entity)
        return item ? [item] : []
      })
    } catch {
      return []
    }
  })
}

function categoryFromBreadcrumbs(
  entities: Record<string, unknown>[],
  portal: OdooWebsitePortal
): string | null {
  const list = entities.find((entity) => entity['@type'] === 'BreadcrumbList')?.itemListElement
  if (!Array.isArray(list)) {
    return null
  }
  for (const item of list.toReversed()) {
    const entry = record(item)
    const url = odooUrl(text(entry?.item) ?? '', portal.origin)
    if (url?.pathname.startsWith(`${portal.routes.catalogue}/category/`)) {
      return text(entry?.name)
    }
  }
  return null
}

function detailAttributes(root: Root, schema: Record<string, unknown> | undefined): Attribute[] {
  const specification = elements(root, (node) =>
    hasClass(node, 'o_wsale_product_details_content_section_specs')
  )[0]
  const fromRows = specification
    ? elements(specification, (node) => node.tagName === 'tr').flatMap((row) => {
        const [name, value] = elements(
          row,
          (node) => node.tagName === 'td' || node.tagName === 'th'
        ).map(textContent)
        return name && value ? [{ name, value }] : []
      })
    : []
  const gtin = text(schema?.gtin ?? schema?.gtin13 ?? schema?.gtin14 ?? schema?.gtin8)
  const additional = schema?.additionalProperty
  const extra = Array.isArray(additional) ? additional : additional ? [additional] : []
  return [
    ...(gtin ? [{ name: 'GTIN', value: gtin }] : []),
    ...fromRows,
    ...extra.flatMap((entry) => {
      const item = record(entry)
      const name = text(item?.name)
      const value = typeof item?.value === 'number' ? String(item.value) : text(item?.value)
      return name && value ? [{ name, value }] : []
    })
  ]
}

function readGroups(root: Element): {
  groups: OdooVariantValue[][]
  unsupportedOptions: boolean
} {
  let unsupportedOptions = false
  const groups = elements(root, (node) => hasClass(node, 'variant_attribute')).flatMap((group) => {
    const name = attribute(group, 'data-attribute-name')
    const nodes = elements(
      group,
      (node) =>
        node.tagName === 'option' ||
        (node.tagName === 'input' && hasClass(node, 'js_variant_change'))
    )
    if (
      attribute(group, 'data-attribute-display-type') === 'multi' ||
      elements(group, (node) => hasClass(node, 'no_variant')).length ||
      nodes.some((node) => /^(true|1)$/i.test(attribute(node, 'data-is-custom') ?? ''))
    ) {
      unsupportedOptions = true
    }
    const values = nodes.flatMap((node) => {
      const id = odooId(attribute(node, 'data-value-id'))
      const value = attribute(node, 'data-value-name')
      const selected = node.properties.checked === true || node.properties.selected === true
      return id && name && value ? [{ id, name, value, selected }] : []
    })
    if (values.length !== nodes.length || !values.length) {
      unsupportedOptions = true
    }
    return values.length ? [values] : []
  })
  return { groups, unsupportedOptions }
}

function positiveQuantity(value: string | null): number | null {
  const quantity = Number(value)
  return Number.isFinite(quantity) && quantity > 0 ? quantity : null
}

function imageUrl(source: unknown, portal: OdooWebsitePortal): string | null {
  const candidate = Array.isArray(source) ? source[0] : source
  const url = odooUrl(text(candidate) ?? '', portal.origin)
  return url && /^\/web\/image\/product\.(?:product|template)\//.test(url.pathname)
    ? new URL(url.pathname, url.origin).href
    : null
}

export function odooVariantAttributes(values: OdooVariantValue[]): Attribute[] {
  return values.map(({ name, value }) => ({ name, value }))
}

export function parseOdooProduct(
  root: Root,
  source: URL,
  portal: OdooWebsitePortal
): OdooProductDetails | null {
  const details = elements(root, (node) => attribute(node, 'id') === 'product_details')[0]
  if (!details) {
    return null
  }
  const input = (name: string) =>
    elements(details, (node) => node.tagName === 'input' && attribute(node, 'name') === name)[0]
  const inputValue = (name: string) => {
    const node = input(name)
    return node ? attribute(node, 'value') : null
  }
  const variantId = odooId(inputValue('product_id'))
  const templateId = odooId(inputValue('product_template_id'))
  const entities = schemaEntities(root)
  const schema = entities.find((entity) => entity['@type'] === 'Product')
  const heading = elements(details, (node) => node.tagName === 'h1')[0]
  const name = (heading && textContent(heading)) || text(schema?.name)
  if (
    !variantId ||
    !templateId ||
    templateId !== odooId(source.pathname.split('-').at(-1)) ||
    !name
  ) {
    return null
  }
  const holder = elements(details, (node) => hasClass(node, 'product_price'))[0]
  const money = holder ? readOdooMoney(holder) : null
  const taxLabels = holder
    ? [...textContent(holder).matchAll(/\bTVA\s*(?:à\s*)?(\d{1,3}(?:[,.]\d{1,2})?)\s*%/gi)]
    : []
  const rate = taxLabels.length === 1 ? Number(taxLabels[0]![1]!.replace(',', '.')) : null
  const image = elements(root, (node) => hasClass(node, 'product_detail_img'))[0]
  const titleSection = elements(details, (node) =>
    hasClass(node, 'o_wsale_product_details_content_section_title')
  )[0]
  const descriptions = elements(
    root,
    (node) =>
      attribute(node, 'id') === 'product_full_description' ||
      attribute(node, 'data-oe-field') === 'description_ecommerce'
  ).map(textContent)
  if (titleSection) {
    descriptions.push(
      ...elements(titleSection, (node) => hasClass(node, 'oe_structure')).map(textContent)
    )
  }
  const description = [...new Set(descriptions.filter(Boolean))].join('\n')
  const options = readGroups(details)
  const selectedValues = options.groups.flatMap(
    (group) => group.find(({ selected }) => selected) ?? (group.length === 1 ? group[0]! : [])
  )
  const variantAttributes = odooVariantAttributes(selectedValues)
  const attributes = [...detailAttributes(root, schema), ...variantAttributes]
  const quantity = input('add_qty')
  const offer = Array.isArray(schema?.offers) ? record(schema.offers[0]) : record(schema?.offers)
  const stock = text(offer?.availability)?.split('/').at(-1)
  const addButton = elements(details, (node) => attribute(node, 'id') === 'add_to_cart')[0]
  const selects = elements(
    details,
    (node) => node.tagName === 'select' && attribute(node, 'name') === 'uom_id'
  )
  const unsupportedOptions =
    options.unsupportedOptions ||
    inputValue('product_type') === 'combo' ||
    selects.some((select) => elements(select, (node) => node.tagName === 'option').length > 1)
  const purchasable =
    !!addButton &&
    !hasClass(addButton, 'disabled') &&
    !hasClass(addButton, 'd-none') &&
    attribute(addButton, 'aria-disabled') !== 'true' &&
    addButton.properties.disabled !== true
  const readAttribute = (pattern: RegExp) =>
    attributes.find((item) => pattern.test(item.name))?.value ?? null
  return {
    product: {
      id: String(variantId),
      variantGroupId: String(templateId),
      name,
      reference: text(schema?.sku),
      description: description || text(schema?.description),
      sourceUrl: source.href,
      imageUrl:
        imageUrl(schema?.image, portal) ??
        (image ? imageUrl(attribute(image, 'src'), portal) : null),
      brand: text(record(schema?.brand)?.name ?? schema?.brand) ?? readAttribute(/^marque$/i),
      category: categoryFromBreadcrumbs(entities, portal),
      packaging: readAttribute(/^(?:conditionnement|colisage|emballage)$/i),
      unit: readAttribute(/^unit[ée](?: de vente)?$/i),
      variant: variantAttributes.map(({ value }) => value).join(' · ') || null,
      amountCents: money?.amountCents ?? null,
      taxBasis: money?.taxBasis ?? null,
      promotion: money?.promotion ?? null,
      promotionEvidence: money?.promotionEvidence,
      availability:
        stock === 'OutOfStock' || stock === 'Discontinued'
          ? 'unavailable'
          : stock === 'InStock' || purchasable
            ? 'available'
            : 'unknown',
      minQuantity: quantity
        ? positiveQuantity(attribute(quantity, 'min') ?? attribute(quantity, 'data-min'))
        : null,
      quantityStep: quantity ? positiveQuantity(attribute(quantity, 'step')) : null,
      attributes
    },
    templateId,
    variantId,
    groups: options.groups,
    purchasable,
    unsupportedOptions,
    vatRate: rate !== null && rate <= 100 ? rate : null
  }
}
