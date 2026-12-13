import type {
  PegolottiBasketIssue,
  PegolottiBasketReferenceBlocker
} from '../../shared/pegolotti-basket'
import type { PegolottiStoreOfferLink } from '../../shared/pegolotti-restaurant-store'
import { dispatchObservedDay } from './gpt-basket-result'

type ReferenceBlocker = {
  kind: PegolottiBasketIssue['kind']
  cause: PegolottiBasketReferenceBlocker
  message: string
}

/** A link the owner must settle in Mon magasin is never priced, read today or not. */
export function storeLinkBlocker(link: PegolottiStoreOfferLink): ReferenceBlocker | null {
  if (!link.offer) {
    return {
      kind: 'reference',
      cause: 'reference-missing',
      message:
        'Cette référence n’est plus au catalogue du fournisseur : choisissez-en une autre dans Mon magasin.'
    }
  }
  if (link.packagingChanged) {
    return {
      kind: 'reference',
      cause: 'packaging-changed',
      message: 'Le conditionnement a changé dans le catalogue : confirmez-le dans Mon magasin.'
    }
  }
  if (!link.quantityPerPack) {
    return {
      kind: 'reference',
      cause: 'pack-unknown',
      message: 'Conditionnement inconnu : indiquez la quantité par colis dans Mon magasin.'
    }
  }
  return null
}

export function missingReadingBlocker(
  link: PegolottiStoreOfferLink,
  asOf: string
): ReferenceBlocker {
  const last = dispatchObservedDay(link.offer?.observedAt)
  return {
    kind: 'offer',
    cause: 'no-reading',
    message:
      last && last !== asOf
        ? `Pas de relevé du jour pour ce fournisseur (dernier relevé le ${last.split('-').toReversed().join('/')}) : actualisez son catalogue.`
        : 'Le relevé du jour de cette référence n’a pas pu être lu : actualisez le catalogue du fournisseur.'
  }
}
