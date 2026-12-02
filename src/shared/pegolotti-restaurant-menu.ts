import * as z from 'zod'
import type { Bot } from './bot-types'

export const PEGOLOTTI_RESTAURANT_MENU_MAX_BYTES = 8 * 1024 * 1024
export const pegolottiRestaurantMenuSavedEvent = 'pegolotti:restaurantMenu:saved'
export const PEGOLOTTI_PREVIEW_RESTAURANT_MENU_TOOL = 'preparer_import_carte_restaurant'
export const PEGOLOTTI_COMPLETE_RESTAURANT_MENU_TOOL = 'terminer_import_carte_restaurant'
export const pegolottiMenuProfileId = z.string().min(1).max(128)
export const pegolottiMenuUrl = z.string().trim().min(1).max(2_048)
export const pegolottiMenuSourceRequest = z.strictObject({
  profileId: pegolottiMenuProfileId,
  url: pegolottiMenuUrl
})
export const pegolottiMenuSaveRequest = z.strictObject({
  profileId: pegolottiMenuProfileId,
  previewId: z.string().regex(/^[a-f0-9]{64}$/u)
})
const observedText = (max: number) => z.string().trim().min(1).max(max)
const observedItem = z.strictObject({
  name: observedText(240),
  description: observedText(2_000).optional(),
  price: observedText(100).optional(),
  image: observedText(3_000).optional()
})

export const pegolottiMenuPublicObservations = z.strictObject({
  sourceUrl: pegolottiMenuUrl,
  name: observedText(240).optional(),
  categories: z
    .array(
      z.strictObject({ name: observedText(240), items: z.array(observedItem).min(1).max(100) })
    )
    .min(1)
    .max(40)
})

export const pegolottiMenuReadRequest = z.strictObject({
  url: pegolottiMenuUrl,
  observations: pegolottiMenuPublicObservations.optional()
})

export const pegolottiRestaurantMenuImportCard = pegolottiMenuSaveRequest.extend({
  kind: z.literal('restaurant-menu-import'),
  url: pegolottiMenuUrl,
  restaurantName: z.string().min(1).max(240),
  itemCount: z.int().positive(),
  coverage: z.enum(['partial', 'extracted']),
  saved: z.literal(true).optional(),
  kept: z.literal(true).optional()
})
export const pegolottiRestaurantMenuSourceCard = pegolottiMenuSourceRequest.extend({
  kind: z.literal('restaurant-menu-source'),
  reason: z.enum(['access-restricted', 'unreachable', 'unreadable', 'delivery-context-required'])
})

export type PegolottiRestaurantMenuImportCard = z.infer<typeof pegolottiRestaurantMenuImportCard>
export type PegolottiRestaurantMenuSourceCard = z.infer<typeof pegolottiRestaurantMenuSourceCard>

export function restaurantMenuCardMatchesCall(
  card: PegolottiRestaurantMenuImportCard | PegolottiRestaurantMenuSourceCard,
  input: unknown
): boolean {
  return pegolottiMenuReadRequest.safeParse(input).data?.url === card.url
}

export function readRestaurantMenuCompletionResult(
  text: string,
  input: unknown
): PegolottiRestaurantMenuImportCard | PegolottiRestaurantMenuSourceCard | undefined {
  try {
    const result = z
      .union([
        pegolottiRestaurantMenuImportCard.extend({ saved: z.literal(true) }),
        pegolottiRestaurantMenuSourceCard
      ])
      .safeParse(JSON.parse(text)?.card).data
    return result && restaurantMenuCardMatchesCall(result, input) ? result : undefined
  } catch {
    return undefined
  }
}

export type PegolottiRestaurantMenuPlatform = 'uber-eats' | 'deliveroo'

export type PegolottiRestaurantMenuOptionGroup = {
  id: string
  name: string
  min: number | null
  max: number | null
  options: {
    id: string
    name: string
    priceCents: number | null
    optionGroups?: PegolottiRestaurantMenuOptionGroup[]
  }[]
}

export type PegolottiRestaurantMenuItem = {
  id: string
  name: string
  description: string | null
  photoUrl: string | null
  priceCents: number | null
  currency: string | null
  ingredients: string[]
  optionGroups: PegolottiRestaurantMenuOptionGroup[]
}

export type PegolottiRestaurantMenuCategory = {
  id: string
  name: string
  items: PegolottiRestaurantMenuItem[]
}

export type PegolottiRestaurantMenu = {
  id: string
  platform: PegolottiRestaurantMenuPlatform
  url: string
  restaurantName: string
  capturedAt: string
  coverage: 'partial' | 'extracted'
  notices: string[]
  categories: PegolottiRestaurantMenuCategory[]
}

export type PegolottiRestaurantMenuImportStart =
  | { status: 'imported'; menu: PegolottiRestaurantMenu; kept?: true }
  | { status: 'agent'; bot: Bot }
  | { status: 'invalid-link' }
  | { status: 'setup-required'; url: string; message: string }
  | { status: 'unavailable'; message: string }

export type PegolottiRestaurantMenuApi = {
  list(profileId: string): Promise<PegolottiRestaurantMenu[]>
  openSource(input: z.infer<typeof pegolottiMenuSourceRequest>): Promise<void>
  startImport(
    input: z.infer<typeof pegolottiMenuSourceRequest>
  ): Promise<PegolottiRestaurantMenuImportStart>
  save(input: z.infer<typeof pegolottiMenuSaveRequest>): Promise<PegolottiRestaurantMenu>
  onSaved(callback: (receipt: { profileId: string; id: string }) => void): () => void
}
