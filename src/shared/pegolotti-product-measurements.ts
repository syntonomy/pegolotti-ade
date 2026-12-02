export const PEGOLOTTI_MEASUREMENT_LABELS = {
  netWeight: 'Poids net',
  drainedWeight: 'Poids égoutté',
  netVolume: 'Volume net',
  packCount: 'Unités par colis'
} as const

export type PegolottiProductMeasurement = {
  key: keyof typeof PEGOLOTTI_MEASUREMENT_LABELS
  unit: 'g' | 'ml' | 'pièces'
  value: number | null
  status: 'observed' | 'conflict' | 'unknown'
  sources: { name: string; value: string }[]
}
