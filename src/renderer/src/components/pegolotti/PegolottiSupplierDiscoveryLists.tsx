import { ChevronRight, Package } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type {
  PegolottiDiscoveryOffer,
  PegolottiDiscoveryProduct
} from '../../../../shared/pegolotti-supplier-discovery'
import { discoveryDecisionLabels, discoveryOfferPrice } from './PegolottiSupplierDiscoveryOffer'
import { formatPegolottiDate } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

export function OfferRows({
  offers,
  onOpen
}: {
  offers: PegolottiDiscoveryOffer[]
  onOpen: (offer: PegolottiDiscoveryOffer) => void
}) {
  const t = useTranslate()
  return (
    <ul className="divide-y divide-border">
      {offers.map((offer) => (
        <li key={offer.id}>
          <Button
            type="button"
            variant="ghost"
            className="h-auto w-full justify-start gap-3 rounded-none px-4 py-3 text-start whitespace-normal"
            onClick={() => onOpen(offer)}
          >
            <span className="min-w-0 flex-1 space-y-1.5">
              <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">{offer.supplierName}</span>
                {!offer.readAt && (
                  <Badge variant="secondary">
                    {t('pegolotti.suppliers.7e2f911ec36c', 'Unread')}
                  </Badge>
                )}
                {offer.decision !== 'pending' && (
                  <Badge variant="outline">{discoveryDecisionLabels[offer.decision]}</Badge>
                )}
              </span>
              <span className="block font-medium wrap-anywhere">{offer.name}</span>
              <span className="block text-xs text-muted-foreground">
                {[offer.packaging, formatPegolottiDate(offer.foundAt)].filter(Boolean).join(' · ')}
              </span>
            </span>
            <span className="shrink-0 text-sm font-semibold tabular-nums">
              {discoveryOfferPrice(offer)}
            </span>
            <ChevronRight aria-hidden="true" className="shrink-0 text-muted-foreground" />
          </Button>
        </li>
      ))}
    </ul>
  )
}

export function ProductList({
  products,
  selected,
  onSelect
}: {
  products: PegolottiDiscoveryProduct[]
  selected?: string
  onSelect: (productId: string) => void
}) {
  const t = useTranslate()
  return (
    <ul className="max-h-72 divide-y divide-border overflow-auto scrollbar-sleek @4xl/pego:max-h-[min(65vh,38rem)]">
      {products.map((product) => (
        <li key={product.productId}>
          <Button
            type="button"
            variant="ghost"
            aria-current={selected === product.productId ? 'true' : undefined}
            data-current={selected === product.productId}
            className="h-auto w-full justify-start gap-2 rounded-none px-3 py-2.5 text-start whitespace-normal data-[current=true]:bg-accent"
            onClick={() => onSelect(product.productId)}
          >
            <Package aria-hidden="true" className="shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block wrap-anywhere">{product.name}</span>
              {(product.offerCount > 0 || product.enabled) && (
                <span className="block text-xs text-muted-foreground">
                  {product.offerCount}{' '}
                  {product.offerCount === 1
                    ? t('pegolotti.suppliers.712dcb6e9785', 'offer')
                    : t('pegolotti.suppliers.081cc98a1c5a', 'offers')}
                  {product.enabled ? t('pegolotti.suppliers.89eb2b0ea88b', ' · Searching') : ''}
                </span>
              )}
            </span>
            {product.unreadCount > 0 && (
              <Badge
                variant="secondary"
                aria-label={t('pegolotti.suppliers.49fe5fdb4805', '{{value0}} unread offers', {
                  value0: product.unreadCount
                })}
              >
                {product.unreadCount}
              </Badge>
            )}
          </Button>
        </li>
      ))}
    </ul>
  )
}

export function ProductListEmpty({
  status
}: {
  status: 'loading' | 'failed' | 'empty' | 'filtered'
}) {
  const t = useTranslate()
  return (
    <div role="status" className="space-y-2 p-4 text-sm text-muted-foreground">
      {status === 'loading' && <p>{t('pegolotti.suppliers.58a7e99a61c4', 'Loading…')}</p>}
      {status === 'failed' && <p>{t('pegolotti.suppliers.fe67bf25a6af', 'Box unavailable.')}</p>}
      {status === 'empty' && (
        <>
          <p>
            {t(
              'pegolotti.suppliers.bf51a0703dc1',
              'Enable search from an item in My Store to receive offers here.'
            )}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => requestPegolottiNavigation({ destination: 'store' })}
          >
            {t('pegolotti.suppliers.7ad1bd1be68c', 'Open My Store')}
          </Button>
        </>
      )}
      {status === 'filtered' && (
        <p>{t('pegolotti.suppliers.0bcf15812e18', 'No items in this selection.')}</p>
      )}
    </div>
  )
}
