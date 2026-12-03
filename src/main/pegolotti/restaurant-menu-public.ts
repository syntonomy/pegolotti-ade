import {
  PEGOLOTTI_RESTAURANT_MENU_MAX_BYTES,
  type PegolottiRestaurantMenu,
  type PegolottiRestaurantMenuCategory,
  type PegolottiRestaurantMenuItem,
  type PegolottiRestaurantMenuOptionGroup
} from '../../shared/pegolotti-restaurant-menu'
import { menuRecord, menuText } from './restaurant-menu-fields'
import {
  hasRestaurantSchemaType,
  restaurantMenuJsonLd,
  restaurantMenuRows as rows
} from './restaurant-menu-json-ld'
import {
  isRestrictedRestaurantMenuHttpStatus,
  restaurantMenuPreview,
  RestaurantMenuReadError,
  sourceMenuPhoto,
  type RestaurantMenuSource
} from './restaurant-menu-source'

const partialChoices = 'La carte reprend les articles et les choix visibles sur la page publique.'
const pricePattern =
  /(?:(€|£|US\$|CA\$|USD|CAD|EUR|GBP|AED|SGD|HKD)\s*(\d{1,6}(?:[.,]\d{2})?)|(\d{1,6}(?:[.,]\d{2})?)\s*(€|£|US\$|CA\$|USD|CAD|EUR|GBP|AED|SGD|HKD))/u
const currencyByMark: Readonly<Record<string, string>> = {
  '€': 'EUR',
  '£': 'GBP',
  US$: 'USD',
  CA$: 'CAD'
}

function observedPrice(raw: unknown): Pick<PegolottiRestaurantMenuItem, 'priceCents' | 'currency'> {
  const text = menuText(raw, 200)
  const match = text && pricePattern.exec(text)
  if (!match) {
    return { priceCents: null, currency: null }
  }
  const mark = match[1] ?? match[4]
  const amount = Number((match[2] ?? match[3]).replace(',', '.'))
  return { priceCents: Math.round(amount * 100), currency: currencyByMark[mark] ?? mark }
}

function observedItem(
  source: RestaurantMenuSource,
  item: unknown,
  fallbackId: string
): PegolottiRestaurantMenuItem | null {
  const entry = menuRecord(item)
  const name = menuText(entry.name)
  if (!name) {
    return null
  }
  const offer = menuRecord(rows(entry.offers)[0])
  const currency = menuText(offer.priceCurrency)
  const amount = typeof offer.price === 'number' ? String(offer.price) : menuText(offer.price)
  const price =
    amount && currency ? observedPrice(`${amount} ${currency}`) : observedPrice(entry.price)
  const image = rows(entry.image)[0]
  return {
    id: menuText(entry.identifier ?? entry.id, 160) ?? fallbackId,
    name,
    ...price,
    description: menuText(entry.description, 2_000),
    photoUrl: sourceMenuPhoto(menuRecord(image).url ?? image, source),
    ingredients: rows(entry.ingredients)
      .map((item) => menuText(item, 2_000))
      .filter((item) => item !== null),
    optionGroups: []
  }
}

function linkedDataMenu(source: RestaurantMenuSource, scripts: unknown[]) {
  const graph = restaurantMenuJsonLd(scripts)
  const restaurant = graph.find((node) => hasRestaurantSchemaType(node, 'Restaurant'))
  const menu =
    rows(menuRecord(restaurant).hasMenu).find((node) => hasRestaurantSchemaType(node, 'Menu')) ??
    graph.find((node) => hasRestaurantSchemaType(node, 'Menu'))
  const categories: PegolottiRestaurantMenuCategory[] = []
  function section(node: unknown, depth: number) {
    if (depth > 5 || categories.length >= 80) {
      return
    }
    const entry = menuRecord(node)
    const id = menuText(entry['@id'], 160) ?? `section-${categories.length}`
    const items = rows(entry.hasMenuItem)
      .slice(0, 800)
      .flatMap((value, index) => {
        const item = observedItem(source, value, `${id}-${index}`)
        return item && hasRestaurantSchemaType(value, 'MenuItem') ? [item] : []
      })
    if (items.length > 0) {
      categories.push({ id, name: menuText(entry.name) ?? 'Carte', items })
    }
    for (const child of rows(entry.hasMenuSection)) {
      section(child, depth + 1)
    }
  }
  section(menu, 0)
  return { name: menuText(menuRecord(restaurant).name), categories }
}

export function parseRestaurantMenuHtml(source: RestaurantMenuSource, html: string) {
  const scripts = [
    ...html.matchAll(
      /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/giu
    )
  ].map(([, content]) => content)
  const { name, categories } = linkedDataMenu(source, scripts)
  return restaurantMenuPreview(source, name, categories, [partialChoices])
}

function observedGroups(value: unknown): PegolottiRestaurantMenuOptionGroup[] {
  return rows(value)
    .slice(0, 30)
    .flatMap((entry, index) => {
      const group = menuRecord(entry)
      const name = menuText(group.name)
      const options = rows(group.options)
        .slice(0, 100)
        .flatMap((entry, choiceIndex) => {
          const choice = menuRecord(entry)
          const label = menuText(choice.name)
          if (!label) {
            return []
          }
          return [
            {
              id: String(choiceIndex),
              name: label,
              priceCents: observedPrice(choice.price).priceCents
            }
          ]
        })
      return name && options.length
        ? [{ id: String(index), name, ...observedBounds(group.boundsText), options }]
        : []
    })
}

function observedBounds(value: unknown): Pick<PegolottiRestaurantMenuOptionGroup, 'min' | 'max'> {
  const text = menuText(value, 800)?.replace(/\s+/gu, ' ') ?? ''
  const range = /(?:entre |between )(\d{1,2})(?: et | and )(\d{1,2})/iu.exec(text)
  if (range && Number(range[1]) <= Number(range[2])) {
    return { min: Number(range[1]), max: Number(range[2]) }
  }
  const exact =
    /(?:choisi(?:s|ssez)(?:-en)?|sélectionne(?:z|r)|choose|select|pick)\s+(\d{1,2})\b/iu.exec(text)
  const remainder = exact && text.slice(exact.index + exact[0].length)
  if (exact && /^\s*(?:max(?:imum)?\b|au maximum\b)/iu.test(remainder ?? '')) {
    return { min: null, max: Number(exact[1]) }
  }
  if (
    exact &&
    !/^\s*(?:-|–|ou\b|or\b|à\b|to\b|(?:au )?(?:maximum|minimum)\b)/iu.test(remainder ?? '')
  ) {
    return { min: Number(exact[1]), max: Number(exact[1]) }
  }
  const minimum = /(?:au moins|minimum(?: de)?|at least)\s+(\d{1,2})\b/iu.exec(text)
  const maximum = /(?:jusqu[’']à|maximum(?: de)?|up to|at most)\s+(\d{1,2})\b/iu.exec(text)
  return {
    min: minimum ? Number(minimum[1]) : /\b(?:obligatoire|required)\b/iu.test(text) ? 1 : null,
    max: maximum ? Number(maximum[1]) : null
  }
}

export function parseRestaurantMenuCapture(source: RestaurantMenuSource, capture: unknown) {
  const contents = menuRecord(capture)
  const linked = linkedDataMenu(source, rows(contents.json))
  const categories = rows(contents.categories)
    .slice(0, 80)
    .flatMap((entry, index) => {
      const category = menuRecord(entry)
      const name = menuText(category.name)
      const id = `category-${index}`
      const items = rows(category.items)
        .slice(0, 800)
        .flatMap((entry, itemIndex) => {
          const item = observedItem(source, entry, `${id}-${itemIndex}`)
          return item ? [item] : []
        })
      return name && items.length ? [{ id, name, items }] : []
    })
  const observed = categories.length ? categories : linked.categories
  const items = observed.flatMap((category) => category.items)
  const itemsById = Map.groupBy(items, (item) => item.id)
  const itemsByName = Map.groupBy(items, (item) => item.name)
  for (const value of [...rows(contents.details), ...rows(contents.detail)]) {
    const detail = menuRecord(value)
    const name = menuText(detail.name)
    const id = menuText(detail.id, 160)
    if (!name) {
      continue
    }
    const matching = id
      ? itemsById.get(id)?.filter((item) => item.name === name)
      : itemsByName.get(name)
    if (!matching?.length || matching.some((item) => item.id !== matching[0].id)) {
      continue
    }
    for (const item of matching) {
      item.description = menuText(detail.description, 2_000) ?? item.description
      item.photoUrl = sourceMenuPhoto(detail.image, source) ?? item.photoUrl
      item.optionGroups = observedGroups(detail.groups)
    }
  }
  return restaurantMenuPreview(source, menuText(contents.name) ?? linked.name, observed, [
    partialChoices
  ])
}

export async function loadRestaurantMenuHtml(source: RestaurantMenuSource): Promise<string> {
  const signal = AbortSignal.timeout(12_000)
  let reply: Response
  try {
    reply = await fetch(source.url, { redirect: 'manual', signal, credentials: 'omit' })
  } catch {
    throw new RestaurantMenuReadError(
      'unreachable',
      'La page publique n’est pas joignable. Réessaie depuis le navigateur Pegolotti.'
    )
  }
  if (!reply.ok || !reply.headers.get('content-type')?.startsWith('text/html')) {
    await reply.body?.cancel().catch(() => {})
    if (isRestrictedRestaurantMenuHttpStatus(reply.status)) {
      throw new RestaurantMenuReadError(
        'access-restricted',
        'La plateforme limite la lecture directe. Ouvre la carte dans le navigateur Pegolotti.'
      )
    }
    throw new RestaurantMenuReadError(
      'unreachable',
      `La lecture directe du menu est indisponible (HTTP ${reply.status}).`
    )
  }
  const reader = reply.body?.getReader()
  const decoder = new TextDecoder()
  if (!reader) {
    throw new RestaurantMenuReadError('unreadable', 'La page de la carte est vide.')
  }
  let html = ''
  let bytes = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) {
        return html + decoder.decode()
      }
      bytes += value.byteLength
      if (bytes > PEGOLOTTI_RESTAURANT_MENU_MAX_BYTES) {
        throw new RestaurantMenuReadError(
          'unreadable',
          'La page dépasse la taille maximale de lecture.'
        )
      }
      html += decoder.decode(value, { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export function countRestaurantMenuItems(menu: PegolottiRestaurantMenu): number {
  return new Set(menu.categories.flatMap(({ items }) => items.map(({ id }) => id))).size
}
