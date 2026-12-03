import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { ExternalLink } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type {
  PegolottiDiscoveryDecision,
  PegolottiDiscoveryOffer
} from '../../../../shared/pegolotti-supplier-discovery'
import { PegolottiDetailDialog } from './PegolottiDetailDialog'
import { formatPegolottiDate } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

export function discoveryOfferPrice(offer: PegolottiDiscoveryOffer): string {
  const price = offer.price
  if (!price) {
    return 'Prix à demander'
  }
  const amount = new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: price.currency,
    minimumFractionDigits: 2
  }).format(price.amountCents / 100)
  return price.taxBasis ? `${amount} ${price.taxBasis}` : amount
}

export const discoveryDecisionLabels = {
  pending: 'À examiner',
  accepted: 'Retenue',
  rejected: 'Écartée'
} as const

export function PegolottiSupplierDiscoveryOffer({
  offer,
  productName,
  changing,
  onDecide,
  onClose
}: {
  offer: PegolottiDiscoveryOffer
  productName: string
  changing: boolean
  onDecide: (decision: PegolottiDiscoveryDecision['decision']) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const domain = new URL(offer.sourceUrl).hostname
  return (
    <PegolottiDetailDialog onClose={onClose} size="form" scrollable>
      <DialogHeader>
        <DialogTitle className="wrap-anywhere">{offer.name}</DialogTitle>
        <DialogDescription>
          {offer.supplierName} {t('pegolotti.suppliers.3805ea393219', '· For')} {productName}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted p-3">
          <p className="font-semibold">{discoveryOfferPrice(offer)}</p>
          <Badge variant="outline">{discoveryDecisionLabels[offer.decision]}</Badge>
        </div>
        <dl className="grid grid-cols-2 gap-3">
          <div>
            <dt className="text-muted-foreground">
              {t('pegolotti.suppliers.7a5839605719', 'Packaging')}
            </dt>
            <dd className="wrap-anywhere">
              {offer.packaging ?? t('pegolotti.suppliers.c9207f662f92', 'To confirm')}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">
              {t('pegolotti.suppliers.a03b831d2cb4', 'Collected on')}
            </dt>
            <dd>{formatPegolottiDate(offer.observedAt)}</dd>
          </div>
          {offer.reference && (
            <div>
              <dt className="text-muted-foreground">
                {t('pegolotti.suppliers.dfdfc754b2ed', 'Reference')}
              </dt>
              <dd className="wrap-anywhere">{offer.reference}</dd>
            </div>
          )}
        </dl>
        <section className="space-y-1">
          <h3 className="font-medium">
            {t('pegolotti.suppliers.e341f5f06af9', 'Source information')}
          </h3>
          <p className="wrap-anywhere text-muted-foreground">{offer.evidence}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="max-w-full"
            onClick={(event) => openAppHttpLink(offer.sourceUrl, { event })}
          >
            <ExternalLink aria-hidden="true" /> <span className="truncate">{domain}</span>
          </Button>
        </section>
        {offer.comparison && (
          <section className="space-y-1">
            <h3 className="font-medium">
              {t('pegolotti.suppliers.bab156f35c0b', 'Comparison with the store item')}
            </h3>
            <p className="wrap-anywhere text-muted-foreground">{offer.comparison}</p>
          </section>
        )}
      </div>
      <DialogFooter>
        {offer.decision === 'pending' ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={changing}
              onClick={() => onDecide('rejected')}
            >
              {t('pegolotti.suppliers.d64848a026e5', 'Dismiss')}
            </Button>
            <Button type="button" disabled={changing} onClick={() => onDecide('accepted')}>
              {t('pegolotti.suppliers.4621996ec056', 'Select offer')}
            </Button>
          </>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={changing}
            onClick={() => onDecide('pending')}
          >
            {t('pegolotti.suppliers.e7a1705d0fc9', 'Return to review')}
          </Button>
        )}
      </DialogFooter>
    </PegolottiDetailDialog>
  )
}
