import {
  comparablePegolottiPrices,
  type PegolottiDocumentPriceMovement,
  type PegolottiPriceObservation,
  type PegolottiTimelinePriceMovement
} from '../../shared/pegolotti'
import type { PegolottiChatDraft } from '../../shared/pegolotti-chat-draft'

const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })
const unitPrice = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 6
})
const date = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })
const day = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'UTC' })
const dateLabel = (value: string) => (value.length === 10 ? day : date).format(new Date(value))

export function pegolottiTimelinePriceVariationDraft(
  price: PegolottiTimelinePriceMovement,
  supplierName: string
): PegolottiChatDraft {
  const from = unitPrice.format(price.previousAmountMicros / 1_000_000)
  const to = unitPrice.format(price.amountMicros / 1_000_000)
  return {
    text: `Peux-tu m’expliquer le passage de ${from} à ${to} pour « ${price.name} » chez ${supplierName} ?`,
    context: [
      [price.reference, price.packaging ?? price.unit, price.taxBasis].filter(Boolean).join(' · '),
      `Prix constatés le ${dateLabel(price.previousObservedAt)} et le ${dateLabel(price.observedAt)}.`,
      'Calcule l’écart en euros et en pourcentage. Distingue les causes établies des hypothèses.'
    ].join('\n')
  }
}

export function portalPriceComparison(
  history: readonly PegolottiPriceObservation[],
  observedAt?: string,
  revision?: number
) {
  const index = history.findLastIndex(
    (row) =>
      (observedAt === undefined || row.observedAt === observedAt) &&
      (revision === undefined || row.revision === revision)
  )
  const current = history[index]
  if (!current) {
    return undefined
  }
  const earlier = history.slice(0, index).filter((row) => row.observedAt <= current.observedAt)
  const comparable = earlier.filter((row) => comparablePegolottiPrices(row, current))
  return {
    current,
    previous: comparable.at(-1),
    observations: [...comparable, current],
    incompatible: earlier.length > comparable.length
  }
}

export function pegolottiPriceVariationDraft(
  history: readonly PegolottiPriceObservation[],
  observedAt: string,
  supplierName: string,
  revision?: number
): PegolottiChatDraft | null {
  const comparison = portalPriceComparison(history, observedAt, revision)
  if (!comparison?.previous || comparison.previous.amountCents === comparison.current.amountCents) {
    return null
  }
  const { current, previous } = comparison
  const from = euros.format(previous.amountCents / 100)
  const to = euros.format(current.amountCents / 100)
  const details = [
    `Référence ${current.reference}`,
    current.variant,
    current.packaging ?? current.unit,
    current.taxBasis ?? 'base fiscale inconnue'
  ].filter(Boolean)
  return {
    text: `Pourquoi le prix de « ${current.name} » chez ${supplierName} est-il passé de ${from} à ${to} au relevé du ${date.format(new Date(current.observedAt))} ?`,
    context: [
      details.join(' · '),
      `Relevés exacts du ${previous.observedAt} et du ${current.observedAt}.`,
      'Cite les deux relevés ci-dessus. Calcule l’écart en euros et en pourcentage. Distingue les causes établies des hypothèses.'
    ].join('\n')
  }
}

export function pegolottiDocumentPriceVariationDraft(
  price: PegolottiDocumentPriceMovement,
  supplierName: string
): PegolottiChatDraft {
  const { document, previousDocument, source } = price
  const label = source === 'invoice' ? 'factures' : 'commandes'
  const displayPrice = (micros: number) => unitPrice.format(micros / 1_000_000)
  const details = [
    price.name,
    price.unit,
    document.billingUnit,
    price.packaging,
    price.taxBasis ?? 'base fiscale inconnue'
  ].filter(Boolean)
  return {
    text: `Peux-tu m’expliquer pourquoi le prix unitaire de « ${price.name} » est passé de ${displayPrice(price.previousAmountMicros)} à ${displayPrice(price.amountMicros)} d’après les ${label} de ${supplierName}, entre ${previousDocument.label} et ${document.label} ?`,
    context: [
      details.join(' · '),
      `Prix unitaires relevés le ${dateLabel(previousDocument.date)} et le ${dateLabel(document.date)}.`,
      'Cite les deux documents nommés ci-dessus et leur unité. Calcule l’écart en euros et en pourcentage. Distingue les causes établies des hypothèses.'
    ].join('\n')
  }
}
