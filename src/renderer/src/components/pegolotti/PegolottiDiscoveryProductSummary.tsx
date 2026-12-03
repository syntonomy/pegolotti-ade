import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiDiscoveryProduct } from '../../../../shared/pegolotti-supplier-discovery'

export function PegolottiDiscoveryProductSummary({
  product
}: {
  product: PegolottiDiscoveryProduct
}) {
  const t = useTranslate()
  return (
    <div className="min-w-0">
      <h2 className="text-lg font-semibold wrap-anywhere">{product.name}</h2>
      <p className="text-sm text-muted-foreground">
        {t('pegolotti.suppliers.discoveryOfferCount', '{{count}} offers', {
          count: product.offerCount,
          defaultValue_one: '{{count}} offer'
        })}{' '}
        ·{' '}
        {t('pegolotti.suppliers.discoveryUnreadCount', '{{count}} unread', {
          count: product.unreadCount,
          defaultValue_one: '{{count}} unread'
        })}
      </p>
      {product.enabled && (
        <Badge variant="outline" className="mt-2">
          {t('pegolotti.suppliers.f1929dcb27d0', 'Searching')}
        </Badge>
      )}
    </div>
  )
}
