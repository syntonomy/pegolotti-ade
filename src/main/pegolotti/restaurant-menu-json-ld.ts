import { PEGOLOTTI_RESTAURANT_MENU_MAX_BYTES } from '../../shared/pegolotti-restaurant-menu'
import { menuRecord, menuText } from './restaurant-menu-fields'
import { restaurantMenuSource, type RestaurantMenuSource } from './restaurant-menu-source'

export function restaurantMenuRows(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value == null ? [] : [value]
}

export function hasRestaurantSchemaType(value: unknown, name: string): boolean {
  return restaurantMenuRows(menuRecord(value)['@type']).some(
    (type) => typeof type === 'string' && type.replace(/^https?:\/\/schema\.org\//u, '') === name
  )
}

export function restaurantMenuJsonLd(scripts: unknown): Record<string, unknown>[] {
  return restaurantMenuRows(scripts)
    .slice(0, 30)
    .flatMap((text): unknown[] => {
      if (typeof text !== 'string' || text.length > PEGOLOTTI_RESTAURANT_MENU_MAX_BYTES) {
        return []
      }
      try {
        return restaurantMenuRows(JSON.parse(text))
      } catch {
        return []
      }
    })
    .flatMap((node) => [node, ...restaurantMenuRows(menuRecord(node)['@graph'])])
    .map(menuRecord)
}

function schemaReference(value: unknown): string | null {
  return menuText(typeof value === 'string' ? value : menuRecord(value)['@id'], 3_000)
}

function sameRestaurantUrl(source: RestaurantMenuSource, value: string): boolean {
  const url = URL.parse(value, source.url)
  if (!url) {
    return false
  }
  try {
    const candidate = new URL(restaurantMenuSource(url.href).url)
    const requested = new URL(source.url)
    return (
      candidate.hostname.replace(/^www\./u, '') === requested.hostname.replace(/^www\./u, '') &&
      candidate.pathname === requested.pathname
    )
  } catch {
    return false
  }
}

function restaurantEvidence(
  source: RestaurantMenuSource,
  graph: Record<string, unknown>[]
): Record<string, unknown>[] {
  const restaurants = graph.filter((node) => hasRestaurantSchemaType(node, 'Restaurant'))
  const references = (node: Record<string, unknown>) =>
    restaurantMenuRows(node.url ?? node.mainEntityOfPage)
      .map(schemaReference)
      .filter((reference) => reference !== null)
  const exact = restaurants.filter((node) => {
    const links = references(node)
    return links.length > 0 && links.every((reference) => sameRestaurantUrl(source, reference))
  })
  if (exact.length > 0) {
    return exact
  }
  if (restaurants.length !== 1 || references(restaurants[0]).length > 0) {
    return []
  }
  const identity = (name: string) =>
    name
      .normalize('NFD')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '')
  const name = menuText(restaurants[0].name)
  return name && identity(name) === identity(source.slug) ? restaurants : []
}

function postalAddress(record: Record<string, unknown>): string | null {
  const street = menuText(record.streetAddress, 180)?.replace(/\s+/gu, ' ')
  const locality = menuText(record.addressLocality, 100)?.replace(/\s+/gu, ' ')
  const postalCode = menuText(record.postalCode, 20)?.replace(/\s+/gu, ' ')
  if (!street || !locality) {
    return null
  }
  return [street, [postalCode, locality].filter(Boolean).join(' ')].join(', ')
}

export function publicRestaurantAddress(
  source: RestaurantMenuSource,
  scripts: unknown
): string | null {
  const graph = restaurantMenuJsonLd(scripts)
  const addresses = new Map<string, string>()
  for (const restaurant of restaurantEvidence(source, graph)) {
    for (const raw of restaurantMenuRows(restaurant.address)) {
      const reference = schemaReference(raw)
      const linked = reference
        ? graph.filter(
            (node) => node['@id'] === reference && hasRestaurantSchemaType(node, 'PostalAddress')
          )
        : []
      for (const node of [menuRecord(raw), ...linked]) {
        const address = postalAddress(node)
        if (address) {
          addresses.set(address.toLowerCase(), address)
        }
      }
    }
  }
  return addresses.size === 1 ? (addresses.values().next().value ?? null) : null
}
