import { Check, CircleAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import {
  pegolottiPublishedStockQuantity,
  type PegolottiCatalogueProduct
} from '../../../../shared/pegolotti-catalogue'
import { useTranslate } from '@/i18n/use-translate'

const wholeNumber = new Intl.NumberFormat('fr-FR')

export function PegolottiOfferAvailability({
  availability,
  stockEvidence
}: Pick<PegolottiCatalogueProduct, 'availability' | 'stockEvidence'>) {
  const t = useTranslate()
  if (availability !== 'unavailable' && stockEvidence?.orderAllowed === true) {
    const quantity = pegolottiPublishedStockQuantity(stockEvidence.reportedQuantity)
    if (stockEvidence.outOfStockOrderAllowed === true && quantity !== null && quantity <= 0) {
      return (
        <Badge variant="secondary">
          {t('pegolotti.desktop.d4a9b0f08652', 'Can be ordered when out of stock')}
        </Badge>
      )
    }
    if (availability !== 'available' && quantity === null) {
      return (
        <Badge variant="secondary">{t('pegolotti.desktop.ab87f85321a1', 'Order allowed')}</Badge>
      )
    }
  }
  if (availability === 'available') {
    return (
      <Badge
        variant="outline"
        className="border-status-success-border bg-status-success-background text-status-success"
      >
        <Check aria-hidden="true" /> {t('pegolotti.desktop.8a8525d47145', 'Available')}
      </Badge>
    )
  }
  if (availability === 'unavailable') {
    return (
      <Badge variant="warning">
        <CircleAlert aria-hidden="true" /> {t('pegolotti.desktop.53b286bfd1c4', 'Unavailable')}
      </Badge>
    )
  }
  return <Badge variant="secondary">{t('pegolotti.desktop.b0b415d24033', 'To verify')}</Badge>
}

export function PegolottiSupplierStockDetails({
  stockEvidence
}: Pick<PegolottiCatalogueProduct, 'stockEvidence'>) {
  if (!stockEvidence) {
    return null
  }
  const { orderAllowed, outOfStockOrderAllowed } = stockEvidence
  const reportedQuantity = pegolottiPublishedStockQuantity(stockEvidence.reportedQuantity)
  const fields = [
    [
      'Quantité déclarée par le site',
      reportedQuantity !== null ? wholeNumber.format(reportedQuantity) : null
    ],
    ['Commande', orderAllowed === null ? null : orderAllowed ? 'Autorisée' : 'Bloquée'],
    [
      'Commande hors stock',
      outOfStockOrderAllowed === null ? null : outOfStockOrderAllowed ? 'Autorisée' : 'Bloquée'
    ]
  ].filter(([, value]) => value !== null)
  if (!fields.length) {
    return null
  }
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-1">
      {fields.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
