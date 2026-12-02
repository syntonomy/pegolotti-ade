import type { PegolottiStockSettings } from '../../../src/shared/pegolotti-commercial-modules'

export function normalizeStockResourcesV25(input?: unknown): {
  stock: PegolottiStockSettings & { enabled: boolean }
  valid: boolean
  errors: string[]
  warnings: string[]
}
