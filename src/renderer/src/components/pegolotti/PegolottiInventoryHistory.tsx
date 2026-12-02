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

export function PegolottiInventoryHistory({
  inventory,
  onLoad,
  onCorrect
}: {
  inventory: PegolottiInventoryView
  onLoad: (before: number) => Promise<PegolottiInventoryView>
  onCorrect: (source: InventoryEvent) => void
}) {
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
    try {
      const next = await onLoad(nextBefore)
      if (next.identity !== inventory.identity || next.revision !== inventory.revision) {
        throw new Error('L’historique a changé.')
      }
      setEvents((existing) => [...existing, ...next.events])
      setNextBefore(next.nextBefore)
    } catch {
      setUnavailable(true)
    } finally {
      setLoading(false)
    }
  }

  return (
    <details className="rounded-md border border-border p-3 text-sm">
      <summary className="cursor-pointer font-medium">Historique du stock</summary>
      <ul className="mt-2 max-h-64 divide-y divide-border overflow-auto">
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
                aria-label={`Corriger ${pegolottiStockEventLabels[event.kind].toLowerCase()} du ${formatPegolottiDate(event.occurredAt)} (${formatPegolottiStockQuantity(event.quantity)} ${restaurantUnitLabels[inventory.unit]})`}
              >
                Corriger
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
          Charger les mouvements précédents
        </Button>
      )}
      {unavailable && (
        <p role="alert" className="mt-2 text-destructive">
          Recharge la fiche pour relire l’historique.
        </p>
      )}
    </details>
  )
}
