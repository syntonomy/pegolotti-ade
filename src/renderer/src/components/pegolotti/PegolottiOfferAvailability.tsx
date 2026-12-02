import { Check, CircleAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import type { PegolottiCatalogueProduct } from '../../../../shared/pegolotti-catalogue'

const wholeNumber = new Intl.NumberFormat('fr-FR')

export function PegolottiOfferAvailability({
  availability,
  stockEvidence
}: Pick<PegolottiCatalogueProduct, 'availability' | 'stockEvidence'>) {
  if (availability !== 'unavailable' && stockEvidence?.orderAllowed === true) {
    const quantity = stockEvidence.reportedQuantity
    if (stockEvidence.outOfStockOrderAllowed === true && quantity !== null && quantity <= 0) {
      return <Badge variant="secondary">Commandable hors stock</Badge>
    }
    if (availability !== 'available' && quantity === null) {
      return <Badge variant="secondary">Commande autorisée</Badge>
    }
  }
  if (availability === 'available') {
    return (
      <Badge
        variant="outline"
        className="border-status-success-border bg-status-success-background text-status-success"
      >
        <Check aria-hidden="true" /> Disponible
      </Badge>
    )
  }
  if (availability === 'unavailable') {
    return (
      <Badge variant="warning">
        <CircleAlert aria-hidden="true" /> Indisponible
      </Badge>
    )
  }
  return <Badge variant="secondary">À vérifier</Badge>
}

export function PegolottiSupplierStockDetails({
  stockEvidence
}: Pick<PegolottiCatalogueProduct, 'stockEvidence'>) {
  if (!stockEvidence) {
    return null
  }
  const { reportedQuantity, orderAllowed, outOfStockOrderAllowed } = stockEvidence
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
