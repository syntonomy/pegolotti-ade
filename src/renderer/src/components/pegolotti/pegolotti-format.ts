import type { PegolottiInvoice, PegolottiPriceRow } from '../../../../shared/pegolotti'
import type { PegolottiPromotionDailyCheck } from '../../../../shared/pegolotti-catalogue'
import type { PegolottiStockEventKind } from '../../../../shared/pegolotti-commercial-modules'
import type { PegolottiDeclaredAnnualRebate } from '../../../../shared/pegolotti-declared-commercial-conditions'

export const pegolottiPriceSourceLabels = {
  all: 'Toutes les sources',
  portal: 'Prix affiché',
  order: 'Prix commandé',
  invoice: 'Prix facturé'
} as const

const amountFormat = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })
const deltaFormat = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  signDisplay: 'exceptZero'
})
const unitPriceFormat = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 6
})
const unitPriceDeltaFormat = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 6,
  signDisplay: 'exceptZero'
})
const dateTimeFormat = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'medium',
  timeStyle: 'short'
})
const dateFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'UTC' })

export function formatPegolottiAmount(cents: number, signed = false): string {
  return (signed ? deltaFormat : amountFormat).format(cents / 100)
}

export function formatPegolottiUnitPrice(micros: number, signed = false): string {
  return (signed ? unitPriceDeltaFormat : unitPriceFormat).format(micros / 1_000_000)
}

export function formatPegolottiPriceUnit(price: PegolottiPriceRow): string {
  if (price.unit === 'Par unité facturée' || price.unit === 'Par unité commandée') {
    return ('document' in price && price.document.billingUnit) || 'Par unité'
  }
  return price.unit
}

export function formatPegolottiDate(date: string): string {
  return (date.length === 10 ? dateFormat : dateTimeFormat).format(new Date(date))
}

export function formatPegolottiDateRange(from?: string, to?: string): string | undefined {
  if (from && to) {
    return from === to
      ? `Le ${formatPegolottiDate(from)}`
      : `Du ${formatPegolottiDate(from)} au ${formatPegolottiDate(to)}`
  }
  if (from) {
    return `Depuis le ${formatPegolottiDate(from)}`
  }
  if (to) {
    return `Jusqu’au ${formatPegolottiDate(to)}`
  }
  return undefined
}

export function formatPegolottiPromotionCheck(check: PegolottiPromotionDailyCheck): string {
  if (check.status === 'needs_login') {
    return 'Connexion requise pour le dernier relevé'
  }
  if (check.status === 'failed') {
    return check.lastSuccessAt && Number.isFinite(Date.parse(check.lastSuccessAt))
      ? `Dernier relevé interrompu · dernier résultat enregistré le ${formatPegolottiDate(check.lastSuccessAt)}`
      : 'Dernier relevé interrompu'
  }
  const amount =
    check.count === null
      ? 'Relevé terminé'
      : `${check.count.toLocaleString('fr-FR')} ${check.count === 1 ? 'offre relevée' : 'offres relevées'}`
  return [
    amount,
    check.coverage === 'partial' && 'couverture partielle',
    Number.isFinite(Date.parse(check.checkedAt)) && formatPegolottiDate(check.checkedAt)
  ]
    .filter(Boolean)
    .join(' · ')
}

export function formatPegolottiDeclaredAnnualRebate(
  rebate?: PegolottiDeclaredAnnualRebate
): string {
  if (!rebate) {
    return 'Ristourne annuelle à préciser.'
  }
  if (rebate.status === 'none') {
    return 'Aucune ristourne annuelle prévue.'
  }
  const { mode, period, eligibleTurnoverHt, tiers } = rebate
  return [
    mode === 'retroactive' ? 'Ristourne annuelle rétroactive' : 'Ristourne annuelle par tranche',
    period
      ? `Du ${formatPegolottiDate(period.start)} au ${formatPegolottiDate(period.end)}`
      : 'Période à préciser',
    eligibleTurnoverHt === undefined
      ? 'Chiffre d’affaires éligible à préciser'
      : `Chiffre d’affaires éligible déclaré ${formatPegolottiAmount(eligibleTurnoverHt * 100)} HT`,
    tiers
      .map(
        ({ thresholdHt, ratePercent }) =>
          `${ratePercent.toLocaleString('fr-FR', { maximumFractionDigits: 6 })} % dès ${formatPegolottiAmount(thresholdHt * 100)} HT`
      )
      .join(', ')
  ].join(' · ')
}

export function formatPegolottiInvoiceTitle(
  invoice: Pick<PegolottiInvoice, 'number' | 'fileName'>
): string {
  return invoice.number || invoice.fileName || 'Facture PDF'
}

export const pegolottiStockEventLabels: Record<PegolottiStockEventKind, string> = {
  inventory: 'Comptage',
  receipt: 'Réception',
  consumption: 'Consommation',
  loss: 'Perte',
  correction: 'Correction'
}
export const formatPegolottiStockQuantity = (quantity: number) =>
  quantity.toLocaleString('fr-FR', { maximumFractionDigits: 6 })
