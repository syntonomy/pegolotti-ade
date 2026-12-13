import type {
  PegolottiBasketIssue,
  PegolottiBasketReferenceBlocker
} from '../../shared/pegolotti-basket'
import type { PegolottiStoreOfferLink } from '../../shared/pegolotti-restaurant-store'
import { dispatchObservedDay } from './gpt-basket-result'

type ReferenceBlocker = {
  kind: PegolottiBasketIssue['kind']
  cause?: PegolottiBasketReferenceBlocker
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

/** Without a fact, only the same-day catalogue mode can blame a reading that a refresh would bring. */
export function missingReadingBlocker(
  link: PegolottiStoreOfferLink,
  asOf: string,
  catalogueReadings: boolean
): ReferenceBlocker {
  if (!catalogueReadings) {
    return {
      kind: 'offer',
      message: 'L’offre du jour n’a pas pu être relue chez le fournisseur.'
    }
  }
  const last = dispatchObservedDay(link.offer?.observedAt)
  if (last && last < asOf) {
    return {
      kind: 'offer',
      cause: 'no-reading',
      message: `Cette référence n’a pas été relevée aujourd’hui (dernier relevé le ${last.split('-').toReversed().join('/')}) : actualisez le catalogue du fournisseur. Si elle n’y figure plus, choisissez-en une autre dans Mon magasin.`
    }
  }
  return {
    kind: 'offer',
    cause: 'reading-unreadable',
    message:
      'Le relevé du jour de cette référence n’a pas pu être lu : actualisez le catalogue du fournisseur.'
  }
}
