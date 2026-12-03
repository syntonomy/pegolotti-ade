import {
  finishPegolottiAction,
  failPegolottiAction
} from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import type {
  PegolottiInventoryObservation as InventoryEvent,
  PegolottiInventoryView
} from '../../../../shared/pegolotti-commercial-modules'
import {
  formatPegolottiDate,
  formatPegolottiStockQuantity,
  pegolottiStockEventLabels
} from './pegolotti-format'
import { restaurantUnitLabels } from './PegolottiStoreSelect'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiInventoryHistory({
  inventory,
  onLoad,
  onCorrect
}: {
  inventory: PegolottiInventoryView
  onLoad: (before: number) => Promise<PegolottiInventoryView>
  onCorrect: (source: InventoryEvent) => void
}) {
  const t = useTranslate()
  const [events, setEvents] = useState(inventory.events)
  const [nextBefore, setNextBefore] = useState(inventory.nextBefore)
  const [loading, setLoading] = useState(false)
  const [unavailable, setUnavailable] = useState(false)

  async function loadMore() {
    if (!nextBefore || loading) {
      return
    }
    setLoading(true)
    setUnavailable(false)
    await finishPegolottiAction(
      async () => {
        try {
          const next = await onLoad(nextBefore)
          if (next.identity !== inventory.identity || next.revision !== inventory.revision) {
            failPegolottiAction('L’historique a changé.')
          }
          setEvents((existing) => [...existing, ...next.events])
          setNextBefore(next.nextBefore)
        } catch {
          setUnavailable(true)
        }
      },
      () => {
        setLoading(false)
      }
    )
  }

  return (
    <details className="rounded-md border border-border p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        {t('pegolotti.desktop.99eab85147f7', 'Stock history')}
      </summary>
      <ul className="scrollbar-sleek mt-2 max-h-64 divide-y divide-border overflow-auto">
        {events.map((event) => (
          <li
            key={event.commandId}
            className="flex flex-wrap items-center justify-between gap-2 py-2"
          >
            <div>
              <p>
                {pegolottiStockEventLabels[event.kind]} ·{' '}
                {formatPegolottiStockQuantity(event.quantity)}{' '}
                {restaurantUnitLabels[inventory.unit]}
              </p>
              <p className="text-xs text-muted-foreground">
                {formatPegolottiDate(event.occurredAt)} · {event.attestation}
              </p>
            </div>
            {event.kind !== 'inventory' && event.kind !== 'correction' && (
              <Button
                variant="outline"
                size="xs"
                onClick={() => onCorrect(event)}
                aria-label={t(
                  'pegolotti.desktop.9d1c1de34b66',
                  'Correct {{value0}} on {{value1}} ({{value2}} {{value3}})',
                  {
                    value0: pegolottiStockEventLabels[event.kind].toLowerCase(),
                    value1: formatPegolottiDate(event.occurredAt),
                    value2: formatPegolottiStockQuantity(event.quantity),
                    value3: restaurantUnitLabels[inventory.unit]
                  }
                )}
              >
                {t('pegolotti.desktop.49cb1f018742', 'Correct')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {nextBefore !== null && (
        <Button
          variant="outline"
          size="sm"
          className="mt-2"
          disabled={loading}
          onClick={() => void loadMore()}
        >
          {t('pegolotti.desktop.f5d4e319e16d', 'Load earlier movements')}
        </Button>
      )}
      {unavailable && (
        <p role="alert" className="mt-2 text-destructive">
          {t('pegolotti.desktop.e2435cb9a083', 'Reload the sheet to review its history.')}
        </p>
      )}
    </details>
  )
}
