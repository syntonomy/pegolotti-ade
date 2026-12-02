import { createHash } from 'node:crypto'
import type {
  PegolottiRestaurantMenu,
  PegolottiRestaurantMenuCategory,
  PegolottiRestaurantMenuPlatform
} from '../../shared/pegolotti-restaurant-menu'

export type RestaurantMenuSource = {
  platform: PegolottiRestaurantMenuPlatform
  url: string
  slug: string
}

export class RestaurantMenuReadError extends Error {
  constructor(
    readonly code: 'access-restricted' | 'unreachable' | 'unreadable' | 'delivery-context-required',
    message: string
  ) {
    super(message)
    this.name = 'RestaurantMenuReadError'
  }
}

export function isRestrictedRestaurantMenuHttpStatus(status: number): boolean {
  return status === 401 || status === 403 || status === 429
}

const deliverooHosts = new Set([
  'deliveroo.fr',
  'deliveroo.co.uk',
  'deliveroo.be',
  'deliveroo.it',
  'deliveroo.ie',
  'deliveroo.ae',
  'deliveroo.hk',
  'deliveroo.sg',
  'deliveroo.qa',
  'deliveroo.kw'
])

export function restaurantMenuSource(value: string): RestaurantMenuSource {
  const url = URL.parse(value)
  const segments = url?.pathname.split('/').filter(Boolean) ?? []
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password) {
    throw new Error('Utilise l’adresse HTTPS de la carte Uber Eats ou Deliveroo du restaurant.')
  }
  const host = url.hostname.replace(/^www\./u, '')
  const uberStore = segments[0] === 'store' ? 0 : segments[1] === 'store' ? 1 : -1
  const deliverooMenu = segments[0] === 'menu' ? 0 : segments[1] === 'menu' ? 1 : -1
  url.search = ''
  url.hash = ''
  url.pathname = `/${segments.join('/')}`
  if (
    host === 'ubereats.com' &&
    uberStore >= 0 &&
    segments.length === uberStore + 3 &&
    /^[a-z0-9_-]{20,64}$/iu.test(segments[uberStore + 2])
  ) {
    return { platform: 'uber-eats', url: url.href, slug: segments[uberStore + 1] }
  }
  if (deliverooHosts.has(host) && deliverooMenu >= 0 && segments.length === deliverooMenu + 4) {
    return { platform: 'deliveroo', url: url.href, slug: segments[deliverooMenu + 3] }
  }
  throw new Error('Copie le lien direct de la carte du restaurant sur Uber Eats ou Deliveroo.')
}

export function sourceMenuPhoto(value: unknown, source: RestaurantMenuSource): string | null {
  if (typeof value !== 'string' || !value || value.length > 3000) {
    return null
  }
  const url = URL.parse(value, source.url)
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password) {
    return null
  }
  const imageHost = source.platform === 'uber-eats' ? 'uber.com' : 'roocdn.com'
  return url.hostname === new URL(source.url).hostname ||
    url.hostname === imageHost ||
    url.hostname.endsWith(`.${imageHost}`)
    ? url.href
    : null
}

export function restaurantMenuPreview(
  source: RestaurantMenuSource,
  name: string | null,
  categories: PegolottiRestaurantMenuCategory[],
  notices: string[]
): PegolottiRestaurantMenu {
  if (categories.length === 0) {
    throw new RestaurantMenuReadError(
      'unreadable',
      'La source ne contient aucun article de carte lisible.'
    )
  }
  const restaurantName = (name ?? source.slug.replaceAll('-', ' ')).slice(0, 240)
  const id = createHash('sha256')
    .update(JSON.stringify([source.url, restaurantName, categories, notices]))
    .digest('hex')
  return {
    id,
    platform: source.platform,
    url: source.url,
    restaurantName,
    capturedAt: new Date().toISOString(),
    coverage: notices.length ? 'partial' : 'extracted',
    notices,
    categories
  }
}
