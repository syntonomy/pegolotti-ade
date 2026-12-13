import { randomUUID } from 'node:crypto'
import { isPegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiSupplierCredentialConsent,
  PegolottiSupplierCredentialOffer
} from '../../shared/pegolotti-supplier-credentials'
import type { SupplierCredentialVault } from './supplier-credential-vault'
import type { CapturedSupplierSignIn } from './supplier-login-credential-capture'

export type SupplierCredentialConsentAnswer = 'granted' | 'declined' | null
export type RememberSupplierSignInResult =
  | 'saved'
  | 'unchanged'
  | 'offered'
  | 'declined'
  | 'unavailable'

type SupplierSignInTarget = { supplierId: string; origin: string; signIn: CapturedSupplierSignIn }
type PendingOffer = SupplierSignInTarget & { profileId: string; supplierName: string; at: number }

const OFFER_TTL_MS = 10 * 60_000

export function readSupplierCredentialConsent(
  consent: PegolottiSupplierCredentialConsent | undefined
): SupplierCredentialConsentAnswer {
  if (consent?.version !== 1) {
    return null
  }
  if ('grantedAt' in consent && Number.isFinite(Date.parse(consent.grantedAt))) {
    return 'granted'
  }
  return 'declinedAt' in consent && Number.isFinite(Date.parse(consent.declinedAt))
    ? 'declined'
    : null
}

function isStorableSignIn({ supplierId, origin, signIn }: SupplierSignInTarget): boolean {
  const identifier = signIn.identifier.trim()
  return (
    isPegolottiLiveSupplierId(supplierId) &&
    URL.parse(origin)?.origin === origin &&
    origin.startsWith('https://') &&
    identifier.length >= 1 &&
    identifier.length <= 320 &&
    signIn.password.length >= 1 &&
    signIn.password.length <= 1024
  )
}

/** Stores a verified sign-in only with the profile's consent; never throws with its values. */
export async function rememberSupplierSignIn(
  target: SupplierSignInTarget,
  scope: {
    vault: Pick<SupplierCredentialVault, 'availability' | 'readForSignIn' | 'save'>
    consent: () => SupplierCredentialConsentAnswer
    isCurrent: () => boolean
    offer: () => void
  }
): Promise<RememberSupplierSignInResult> {
  try {
    if (!scope.isCurrent() || !isStorableSignIn(target)) {
      return 'unavailable'
    }
    // Weaker sealing never falls back to storing the password.
    if (scope.vault.availability() !== 'available') {
      return 'unavailable'
    }
    const consent = scope.consent()
    if (consent === 'declined') {
      return 'declined'
    }
    if (consent === null) {
      scope.offer()
      return 'offered'
    }
    const { supplierId, origin } = target
    const identifier = target.signIn.identifier.trim()
    const existing = await scope.vault.readForSignIn(supplierId, origin)
    if (!scope.isCurrent() || scope.consent() !== 'granted') {
      return 'unavailable'
    }
    if (existing?.identifier === identifier && existing.password === target.signIn.password) {
      return 'unchanged'
    }
    await scope.vault.save({ supplierId, origin, identifier, password: target.signIn.password })
    return 'saved'
  } catch {
    return 'unavailable'
  }
}

/** Sign-ins waiting for the profile's one-time consent; held in memory only and briefly. */
export function createSupplierCredentialOffers(now: () => number = Date.now) {
  const offers = new Map<string, PendingOffer>()
  // Profiles that closed the question without answering are not asked again until the next launch.
  const dismissed = new Set<string>()
  const prune = (): void => {
    for (const [id, offer] of offers) {
      if (now() - offer.at >= OFFER_TTL_MS) {
        offers.delete(id)
      }
    }
  }
  return {
    add(offer: Omit<PendingOffer, 'at'>): void {
      prune()
      if (dismissed.has(offer.profileId)) {
        return
      }
      for (const [id, other] of offers) {
        if (other.profileId === offer.profileId && other.supplierId === offer.supplierId) {
          offers.delete(id)
        }
      }
      const id = randomUUID()
      offers.set(id, { ...offer, at: now() })
      // The password never outlives the offer in memory, even when nothing reads it.
      setTimeout(() => offers.delete(id), OFFER_TTL_MS).unref?.()
    },
    dismiss(profileId: string): void {
      dismissed.add(profileId)
      for (const [id, offer] of offers) {
        if (offer.profileId === profileId) {
          offers.delete(id)
        }
      }
    },
    first(profileId: string): PegolottiSupplierCredentialOffer | null {
      prune()
      for (const [captureId, offer] of offers) {
        if (offer.profileId === profileId) {
          return {
            captureId,
            supplierName: offer.supplierName,
            identifier: offer.signIn.identifier.trim()
          }
        }
      }
      return null
    },
    has(profileId: string, captureId: string): boolean {
      prune()
      return offers.get(captureId)?.profileId === profileId
    },
    takeAll(profileId: string): PendingOffer[] {
      prune()
      const taken = [...offers].filter(([, offer]) => offer.profileId === profileId)
      for (const [id] of taken) {
        offers.delete(id)
      }
      return taken.map(([, offer]) => offer)
    },
    clear(): void {
      offers.clear()
      dismissed.clear()
    }
  }
}
