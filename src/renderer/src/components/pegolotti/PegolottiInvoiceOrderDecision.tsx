import { ChevronRight } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useAppStore } from '@/store'
import type {
  PegolottiInvoiceOrderDecisionScope,
  PegolottiInvoiceOrderReview
} from '../../../../shared/pegolotti-invoice-order-decision'
import { formatPegolottiDate } from './pegolotti-format'

export function PegolottiInvoiceOrderDecision({
  scope,
  onOpenOrder
}: {
  scope: PegolottiInvoiceOrderDecisionScope
  onOpenOrder: () => void
}) {
  const { profileId, supplierId, invoiceId } = scope
  const api = window.api?.pegolotti
  const [attempt, retry] = useState(0)
  const [review, setReview] = useState<PegolottiInvoiceOrderReview | null>(null)
  const [orderId, setOrderId] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const choiceLabel = useId()
  const reasonInput = useId()

  useEffect(() => {
    if (!api?.invoiceOrderReview) {
      return undefined
    }
    let active = true
    void api.invoiceOrderReview({ profileId, supplierId, invoiceId }).then(
      (result) => {
        if (active) {
          setError(null)
          setReview(result)
          setOrderId(result?.confirmed?.orderId ?? '')
        }
      },
      () => {
        if (active) {
          setError('Impossible de vérifier le rapprochement de cette facture.')
        }
      }
    )
    return () => {
      active = false
    }
  }, [api, attempt, invoiceId, profileId, supplierId])

  function isCurrent() {
    const state = useAppStore.getState()
    return state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  }

  async function confirm() {
    if (!api?.confirmInvoiceOrder || !review || !orderId || !isCurrent() || saving) {
      return
    }
    setSaving(true)
    setError(null)
    try {
      const decision = await api.confirmInvoiceOrder({
        ...scope,
        orderId,
        proof: review.proof,
        expectedDecision: review.expectedDecision,
        reason
      })
      if (isCurrent()) {
        setReview({
          ...review,
          expectedDecision: decision.sequence,
          confirmed: decision,
          previous:
            review.confirmed && review.confirmed.sequence !== decision.sequence
              ? [review.confirmed, ...review.previous]
              : review.previous
        })
        setReason('')
      }
    } catch {
      if (isCurrent()) {
        setError(
          'Le rapprochement n’a pas été enregistré. Actualise les références avant de réessayer.'
        )
      }
    } finally {
      if (isCurrent()) {
        setSaving(false)
      }
    }
  }

  if (!review && !error) {
    return null
  }
  const confirmed = review?.confirmed
  return (
    <Collapsible className="group shrink-0 border-b border-border px-4 py-2">
      <CollapsibleTrigger variant="summary" className="justify-start">
        <ChevronRight aria-hidden="true" className="size-4 group-data-[state=open]:rotate-90" />
        {confirmed ? 'Rapprochement de commande confirmé' : 'Commande à identifier'}
      </CollapsibleTrigger>
      <CollapsibleContent className="scrollbar-sleek max-h-[32vh] space-y-3 overflow-y-auto px-2.5 pb-2 text-sm">
        {error && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-destructive">
              {error}
            </p>
            <Button type="button" size="xs" variant="outline" onClick={() => retry(attempt + 1)}>
              Actualiser
            </Button>
          </div>
        )}
        {review && (
          <>
            <p className="text-muted-foreground">
              Références trouvées dans les pièces liées · {review.references.join(', ')}
            </p>
            {confirmed && (
              <p role="status">
                Rattachée à {confirmed.reference} le {formatPegolottiDate(confirmed.confirmedAt)}.{' '}
                {confirmed.reason}
                <Button
                  variant="link"
                  size="xs"
                  onClick={() => {
                    if (
                      isCurrent() &&
                      requestPegolottiNavigation({
                        destination: 'orders',
                        supplierId,
                        orderFocus: { id: confirmed.orderId, profileId }
                      })
                    ) {
                      onOpenOrder()
                    }
                  }}
                >
                  Ouvrir la commande
                </Button>
              </p>
            )}
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault()
                void confirm()
              }}
            >
              <Label id={choiceLabel}>Commande du portail</Label>
              <Select value={orderId} onValueChange={setOrderId} disabled={saving}>
                <SelectTrigger aria-labelledby={choiceLabel}>
                  <SelectValue placeholder="Choisir une commande" />
                </SelectTrigger>
                <SelectContent>
                  {review.orders.map((order) => (
                    <SelectItem key={order.id} value={order.id}>
                      {order.reference}
                      {order.orderedOn && ` · ${formatPegolottiDate(order.orderedOn)}`}
                      {review.orders.some(
                        (other) => other.id !== order.id && other.reference === order.reference
                      ) && ` · ${order.id}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Label htmlFor={reasonInput}>Motif du rattachement</Label>
              <Textarea
                id={reasonInput}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={2000}
                rows={2}
                disabled={saving}
              />
              <Button
                type="submit"
                size="sm"
                disabled={!orderId || reason.trim().length < 3 || saving || Boolean(error)}
              >
                {confirmed ? 'Confirmer la correction' : 'Confirmer le rattachement'}
              </Button>
            </form>
            {review.previous.length > 0 && (
              <details className="text-muted-foreground">
                <summary>Décisions précédentes</summary>
                <ul className="space-y-1 pt-1">
                  {review.previous.map((decision) => (
                    <li key={decision.sequence}>
                      {formatPegolottiDate(decision.confirmedAt)} · {decision.reference} ·{' '}
                      {decision.reason}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}
