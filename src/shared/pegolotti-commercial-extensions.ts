export const PEGOLOTTI_COMMERCIAL_EXTENSION_IDS = [
  'stocks',
  'treasury',
  'recipes',
  'pos',
  'preparation',
  'supplier-discovery',
  'statistics'
] as const
export const PEGOLOTTI_COMMERCIAL_PLUGIN_KEYS = {
  stocks: 'local.pegolotti-stocks',
  treasury: 'local.pegolotti-tresorerie',
  recipes: 'local.pegolotti-recettes',
  pos: 'local.pegolotti-caisse',
  preparation: 'local.pegolotti-preparation',
  'supplier-discovery': 'local.pegolotti-nouvelles-offres',
  statistics: 'local.pegolotti-statistiques'
} as const

export type PegolottiCommercialExtensionId = (typeof PEGOLOTTI_COMMERCIAL_EXTENSION_IDS)[number]

export type PegolottiCommercialExtension = {
  id: PegolottiCommercialExtensionId
  pluginKey: string
  name: string
  description: string
  version: string
  status: 'available' | 'pending' | 'active' | 'disabled' | 'unverified' | 'unavailable'
  verifiedFingerprint?: string
}

export function isPegolottiCommercialExtensionId(
  value: unknown
): value is PegolottiCommercialExtensionId {
  return PEGOLOTTI_COMMERCIAL_EXTENSION_IDS.some((id) => value === id)
}
