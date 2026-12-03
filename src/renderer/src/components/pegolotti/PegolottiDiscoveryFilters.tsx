import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiDiscoveryOffer } from '../../../../shared/pegolotti-supplier-discovery'

export type OfferFilter = 'all' | 'unread' | PegolottiDiscoveryOffer['decision']

export function matches(offer: PegolottiDiscoveryOffer, filter: OfferFilter): boolean {
  return filter === 'all' || (filter === 'unread' ? !offer.readAt : offer.decision === filter)
}

export function searchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('fr')
    .trim()
}

export function PegolottiDiscoveryFilters({
  rows,
  filter,
  onFilter,
  query,
  onQuery
}: {
  rows: readonly PegolottiDiscoveryOffer[]
  filter: OfferFilter
  onFilter: (filter: OfferFilter) => void
  query: string
  onQuery: (query: string) => void
}) {
  const t = useTranslate()
  const filters = [
    {
      id: 'all',
      label: t('pegolotti.suppliers.f515c8d9cfbc', 'All')
    },
    {
      id: 'unread',
      label: t('pegolotti.suppliers.bc6f511caf8e', 'Unread')
    },
    {
      id: 'pending',
      label: t('pegolotti.suppliers.60fb71cf6a60', 'Review')
    },
    {
      id: 'accepted',
      label: t('pegolotti.suppliers.f3482936e4cf', 'Selected')
    },
    {
      id: 'rejected',
      label: t('pegolotti.suppliers.28c4ad8b5310', 'Dismissed')
    }
  ] as const
  return (
    <>
      <div
        role="group"
        aria-label={t('pegolotti.suppliers.d0535ca83304', 'Filter offers')}
        className="flex flex-wrap gap-1"
      >
        {filters.map(({ id, label }) => (
          <Button
            type="button"
            key={id}
            size="sm"
            variant={id === filter ? 'secondary' : 'ghost'}
            aria-pressed={id === filter}
            onClick={() => onFilter(id)}
          >
            {label}{' '}
            <span className="tabular-nums text-muted-foreground">
              {rows.filter((item) => matches(item, id)).length}
            </span>
          </Button>
        ))}
      </div>
      {rows.length > 0 && (
        <Input
          aria-label={t('pegolotti.suppliers.e21c727772c3', 'Search offers')}
          placeholder={t('pegolotti.suppliers.08862867c6d4', 'Offer, supplier or reference…')}
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
      )}
    </>
  )
}
