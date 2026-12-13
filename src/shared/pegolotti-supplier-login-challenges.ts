import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from './pegolotti'

type LoginChallengeSettings = { pegolottiSupplierLoginChallengesOff?: readonly string[] }

const MAX_SUPPLIERS = 500

/** Default on: a supplier's login window loads known anti-bot challenges unless the owner turned them off. */
export function allowsSupplierLoginChallenges(
  settings: LoginChallengeSettings | null | undefined,
  supplierId: PegolottiLiveSupplierId
): boolean {
  return !settings?.pegolottiSupplierLoginChallengesOff?.includes(supplierId)
}

export function withSupplierLoginChallenges(
  settings: LoginChallengeSettings | null | undefined,
  supplierId: PegolottiLiveSupplierId,
  allowed: boolean
): string[] {
  const off = (settings?.pegolottiSupplierLoginChallengesOff ?? []).filter(
    (id) => id !== supplierId
  )
  return allowed ? off : [...off, supplierId]
}

export function normalizeSupplierLoginChallengesOff(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter(isPegolottiLiveSupplierId))].slice(0, MAX_SUPPLIERS)
    : []
}
