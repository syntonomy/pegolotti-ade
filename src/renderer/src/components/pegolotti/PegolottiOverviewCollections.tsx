import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useTranslate } from '@/i18n/use-translate'
import { isPegolottiLiveSupplierId, type PegolottiSupplier } from '../../../../shared/pegolotti'
import { formatPegolottiDate } from './pegolotti-format'
import { usePegolottiSupplierRecords } from './use-pegolotti-supplier-records'

type CollectionsApi = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'supplierRecords' | 'metroInvoiceBackfill' | 'onSupplierChange'
>

/** One line per supplier: last collection, next planned one, and whether it needs attention. */
export function PegolottiOverviewCollections({
  api,
  profileId
}: {
  api: CollectionsApi
  profileId: string | null
}): React.JSX.Element {
  const t = useTranslate()
  const { records, loadError } = usePegolottiSupplierRecords(api, 'connections')
  const suppliers = records?.suppliers.flatMap((supplier) => {
    const id = supplier.id
    return !supplier.connectorArchived && isPegolottiLiveSupplierId(id) ? [{ ...supplier, id }] : []
  })
  if (!suppliers) {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        {loadError
          ? t('pegolotti.overview.collectionsFailed', 'Supplier collections could not be read.')
          : t('pegolotti.overview.collectionsLoading', 'Reading supplier collections…')}
      </p>
    )
  }
  if (!suppliers.length) {
    return (
      <p className="text-sm text-muted-foreground">
        {t('pegolotti.overview.collectionsEmpty', 'No supplier is connected yet.')}
      </p>
    )
  }

  function state(supplier: PegolottiSupplier): string | null {
    switch (supplier.status) {
      case 'running':
        return t('pegolotti.overview.collectionRunning', 'Collecting')
      case 'failed':
        return t('pegolotti.overview.collectionFailed', 'Last collection interrupted')
      case 'partial':
        return t('pegolotti.overview.collectionPartial', 'Last collection partial')
      case 'done':
      case 'idle':
        return null
    }
  }

  return (
    <Card className="gap-0 py-0">
      <ul className="divide-y divide-border">
        {suppliers.map((supplier) => {
          const planned = supplier.monitoring && supplier.nextRunAt
          const status = state(supplier)
          return (
            <li
              key={supplier.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm">{supplier.name}</p>
                <p className="text-xs text-muted-foreground">
                  {supplier.lastSyncedAt
                    ? t('pegolotti.overview.lastCollection', 'Last collection {{date}}', {
                        date: formatPegolottiDate(supplier.lastSyncedAt)
                      })
                    : t('pegolotti.overview.neverCollected', 'Never collected')}
                  {' · '}
                  {planned
                    ? t('pegolotti.overview.nextCollection', 'next {{date}}', {
                        date: formatPegolottiDate(planned)
                      })
                    : t('pegolotti.overview.noScheduledCollection', 'no automatic collection')}
                </p>
              </div>
              {status && <Badge variant="secondary">{status}</Badge>}
              {!planned && supplier.automaticCollection && (
                <Badge variant="outline">
                  {t('pegolotti.overview.collectionToSchedule', 'To schedule')}
                </Badge>
              )}
              {profileId && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    requestPegolottiNavigation({
                      destination: 'suppliers',
                      supplierId: supplier.id,
                      importsFocus: { profileId }
                    })
                  }
                >
                  {t('pegolotti.overview.openImports', 'View imports')}
                </Button>
              )}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
