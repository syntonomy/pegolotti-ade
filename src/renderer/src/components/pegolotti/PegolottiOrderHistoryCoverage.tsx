import { CircleAlert, ClipboardList } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiOrderCoverage, PegolottiSupplier } from '../../../../shared/pegolotti'
import { formatPegolottiDate } from './pegolotti-format'

type Api = Partial<
  Pick<NonNullable<Window['api']['pegolotti']>, 'supplierRecords' | 'onSupplierChange'>
>

function useKnownOrdersLabel(): (coverage: PegolottiOrderCoverage) => string {
  const t = useTranslate()
  return ({ orders, firstOrderedOn, lastOrderedOn }) =>
    firstOrderedOn && lastOrderedOn
      ? t('pegolotti.orderCoverage.period', 'Known orders: {{count}}, from {{from}} to {{to}}.', {
          count: orders,
          from: formatPegolottiDate(firstOrderedOn),
          to: formatPegolottiDate(lastOrderedOn)
        })
      : t('pegolotti.orderCoverage.count', 'Known orders: {{count}}.', { count: orders })
}

export function PegolottiOrderHistoryCoverage({
  coverage
}: {
  coverage?: PegolottiOrderCoverage
}): React.JSX.Element | null {
  const t = useTranslate()
  const knownOrders = useKnownOrdersLabel()
  if (!coverage || (!coverage.orders && !coverage.read)) {
    return null
  }
  const { read } = coverage
  return (
    <div className="space-y-1 text-xs text-muted-foreground" role="status">
      <p className="flex flex-wrap items-center gap-2">
        <ClipboardList aria-hidden="true" className="size-4" />
        {knownOrders(coverage)}
      </p>
      {read?.complete && (
        <p>
          {t(
            'pegolotti.orderCoverage.complete',
            'Last collection: full portal history read, pages read: {{pages}}.',
            { pages: read.pages }
          )}
        </p>
      )}
      {read?.scope === 'portal-latest' && (
        <p>
          {t(
            'pegolotti.orderCoverage.portalLatest',
            'The supplier portal only publishes its latest validated orders; older orders are not available online and can be added from invoices.'
          )}
        </p>
      )}
      {read && !read.complete && read.scope !== 'portal-latest' && (
        <p className="flex items-start gap-2 text-foreground">
          <CircleAlert
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-status-warning-text"
          />
          {t(
            'pegolotti.orderCoverage.partial',
            'Partial history: the portal did not show every order during the last collection. Older purchases may be missing.'
          )}
        </p>
      )}
    </div>
  )
}

function usePartialOrderHistories(api: Api): PegolottiSupplier[] {
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const [read, setRead] = useState<{ profileId: string; suppliers: PegolottiSupplier[] }>()
  useEffect(() => {
    if (!profileId || !api.supplierRecords) {
      return
    }
    let active = true
    let generation = 0
    const refresh = () => {
      const current = (generation += 1)
      void api.supplierRecords?.('connections').then(
        ({ suppliers }) => {
          if (active && current === generation) {
            setRead({
              profileId,
              suppliers: suppliers.filter(
                ({ orderCoverage }) =>
                  orderCoverage?.read &&
                  !orderCoverage.read.complete &&
                  orderCoverage.read.scope !== 'portal-latest'
              )
            })
          }
        },
        () => undefined
      )
    }
    const unsubscribe = api.onSupplierChange?.(refresh)
    refresh()
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [api, profileId])
  return read?.profileId === profileId ? read.suppliers : []
}

export function PegolottiStoreHistoryCoverage({ api }: { api: Api }): React.JSX.Element | null {
  const t = useTranslate()
  const knownOrders = useKnownOrdersLabel()
  const partial = usePartialOrderHistories(api)
  if (!partial.length) {
    return null
  }
  return (
    <section className="space-y-2 rounded-md border border-border p-3 text-sm" role="status">
      <p className="flex items-center gap-2 font-medium">
        <CircleAlert aria-hidden="true" className="size-4 shrink-0 text-status-warning-text" />
        {t('pegolotti.orderCoverage.storeTitle', 'Partial purchase history')}
      </p>
      <ul className="space-y-1">
        {partial.map(({ id, name, orderCoverage }) => (
          <li key={id} className="wrap-anywhere">
            <span className="font-medium">{name}</span>
            {orderCoverage && ` · ${knownOrders(orderCoverage)}`}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground">
        {t(
          'pegolotti.orderCoverage.storeHint',
          'My Store relies only on these orders. Older purchases from these suppliers may be missing.'
        )}
      </p>
    </section>
  )
}
