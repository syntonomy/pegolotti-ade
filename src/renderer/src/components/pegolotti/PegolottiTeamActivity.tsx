import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useNow } from '@/lib/window-activity/use-now'
import { usePegolottiWorldActors } from './world/usePegolottiWorldActors'
import { ProductOrderCaseProgress } from './world/ProductOrderCaseProgress'
import { PegolottiInvoiceDelegationActivity } from './world/PegolottiInvoiceDelegationActivity'
import { PegolottiSupplierCollectionActivity } from './world/PegolottiSupplierCollectionActivity'
import { PegolottiOrchestratedActivity } from './world/PegolottiOrchestratedActivity'
import { PegolottiBasketCartActivity } from './world/PegolottiBasketCartActivity'
import {
  invoiceBacklogLabel,
  invoiceBatchLabel,
  openInvoiceBatch,
  openObservedWorldConversation,
  openProductReviewConversation,
  productReviewEvidence,
  productReviewLabel,
  getWorldActorStateLabels,
  worldActorAction
} from './world/world-role-activity'
import {
  filterTeamActorActivity,
  hasObservedConversation,
  hasTeamActivity,
  teamActivitySuppliers,
  waitingWithoutConversation
} from './pegolotti-team-activity-filters'

import { useIntlLocale, useTranslate } from '@/i18n/use-translate'

export function PegolottiTeamActivity({ onOpened }: { onOpened: () => void }): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const worldActorStateLabels = getWorldActorStateLabels(t)
  const periods = [
    {
      id: 'all',
      label: t('pegolotti.desktop.2e382a4d5419', 'All dates')
    },
    {
      id: '1',
      label: t('pegolotti.desktop.ca07c9eea54a', 'Last 24 hours')
    },
    {
      id: '7',
      label: t('pegolotti.desktop.44d5532a6504', 'Last 7 days')
    },
    {
      id: '30',
      label: t('pegolotti.desktop.62e398819fea', 'Last 30 days')
    }
  ] as const
  const [role, setRole] = useState('all')
  const [state, setState] = useState('all')
  const [supplier, setSupplier] = useState('all')
  const [period, setPeriod] = useState('all')
  const now = useNow(60_000, period !== 'all')
  const actors = usePegolottiWorldActors().filter(hasTeamActivity)
  if (actors.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t('pegolotti.overview.nothingRunning', 'No agent is working right now.')}
      </p>
    )
  }
  const activeRole = actors.some((actor) => JSON.stringify(actor.id) === role) ? role : 'all'
  const suppliers = teamActivitySuppliers(actors)
  const activeSupplier = suppliers.some(([id]) => id === supplier) ? supplier : 'all'
  const dates = period === 'all' ? null : { from: now - Number(period) * 86_400_000, through: now }
  const visible = actors
    .filter(
      (actor) =>
        (activeRole === 'all' || JSON.stringify(actor.id) === activeRole) &&
        (state === 'all' || actor.state === state)
    )
    .map((actor) => filterTeamActorActivity(actor, activeSupplier, dates))
    .filter(hasTeamActivity)

  return (
    <section
      aria-label={t('pegolotti.desktop.f344e35b32a1', 'Team processing')}
      className="mb-3 space-y-2 rounded-md border border-border bg-card p-3"
    >
      <h3 className="text-sm font-medium">
        {t('pegolotti.desktop.f344e35b32a1', 'Team processing')}
      </h3>
      <div className="grid grid-cols-2 gap-2">
        <Select value={activeRole} onValueChange={setRole}>
          <SelectTrigger
            size="sm"
            density="compact"
            className="w-full"
            aria-label={t('pegolotti.desktop.854b21e85bc7', 'Filter by assistant')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            <SelectItem value="all">
              {t('pegolotti.desktop.c3b91cf17da5', 'All assistants')}
            </SelectItem>
            {actors.map((actor) => (
              <SelectItem key={actor.id} value={JSON.stringify(actor.id)}>
                {actor.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={state} onValueChange={setState}>
          <SelectTrigger
            size="sm"
            density="compact"
            className="w-full"
            aria-label={t('pegolotti.desktop.0682bbd47882', 'Filter by status')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            <SelectItem value="all">
              {t('pegolotti.desktop.d575f6403b34', 'All statuses')}
            </SelectItem>
            {Object.entries(worldActorStateLabels).map(([id, label]) => (
              <SelectItem key={id} value={id}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={activeSupplier}
          onValueChange={setSupplier}
          disabled={suppliers.length === 0}
        >
          <SelectTrigger
            size="sm"
            density="compact"
            className="w-full"
            aria-label={t('pegolotti.desktop.00be976b2255', 'Filter by supplier')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            <SelectItem value="all">
              {t('pegolotti.desktop.f3513cc6e593', 'All suppliers')}
            </SelectItem>
            {suppliers.map(([id, name]) => (
              <SelectItem key={id} value={id}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={period} onValueChange={setPeriod}>
          <SelectTrigger
            size="sm"
            density="compact"
            className="w-full"
            aria-label={t('pegolotti.desktop.adbf3c9bf115', 'Filter by period')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            {periods.map(({ id, label }) => (
              <SelectItem key={id} value={id}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {dates && (
        <p className="text-xs text-muted-foreground">
          {t('pegolotti.desktop.9dced2a350f9', 'Dated activities only.')}
        </p>
      )}
      {visible.length === 0 && (
        <p role="status" className="text-xs text-muted-foreground">
          {t('pegolotti.desktop.e292fe7bf3ba', 'No processing matches these filters.')}
        </p>
      )}
      <ul className="space-y-3">
        {visible.map((actor) => {
          const { productReview, invoiceAnalysis, invoiceBacklog, productOrderCases } = actor
          const label = productReview
            ? productReviewLabel(productReview)
            : invoiceAnalysis
              ? invoiceBatchLabel(invoiceAnalysis)
              : invoiceBacklog && invoiceBacklogLabel(invoiceBacklog)
          const proof = productReview && productReviewEvidence(productReview)
          const action = worldActorAction(actor, t, locale)
          const observed =
            hasObservedConversation(actor) &&
            !productReview &&
            !invoiceAnalysis &&
            !invoiceBacklog &&
            !actor.invoiceDelegation &&
            !actor.basketCartActivity &&
            !actor.orchestratedWork?.length
          return (
            <li key={actor.id} className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium">{actor.name}</p>
                <Badge variant="secondary">{worldActorStateLabels[actor.state]}</Badge>
              </div>
              {(label || ((observed || waitingWithoutConversation(actor)) && action)) && (
                <p className="text-xs text-muted-foreground">{label || action}</p>
              )}
              {proof && <p className="text-xs text-muted-foreground">{proof}</p>}
              {productOrderCases && (
                <ProductOrderCaseProgress
                  progress={productOrderCases}
                  profileId={actor.profileId}
                  onOpened={onOpened}
                />
              )}
              {actor.invoiceDelegation && (
                <PegolottiInvoiceDelegationActivity
                  activity={actor.invoiceDelegation}
                  recipientName={actor.name}
                  onOpened={onOpened}
                />
              )}
              {actor.supplierWork?.length ? (
                <PegolottiSupplierCollectionActivity
                  profileId={actor.profileId}
                  work={actor.supplierWork}
                  onOpened={onOpened}
                />
              ) : null}
              {actor.basketCartActivity && (
                <PegolottiBasketCartActivity
                  profileId={actor.profileId}
                  activity={actor.basketCartActivity}
                />
              )}
              {actor.orchestratedWork?.length ? (
                <PegolottiOrchestratedActivity
                  work={actor.orchestratedWork}
                  actorName={actor.name}
                  onOpened={onOpened}
                />
              ) : null}
              {(productReview || invoiceAnalysis || invoiceBacklog) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    if (productReview) {
                      openProductReviewConversation(actor, onOpened)
                    } else {
                      openInvoiceBatch(actor, onOpened)
                    }
                  }}
                >
                  {productReview
                    ? t('pegolotti.desktop.3800be3fb517', 'View conversation')
                    : t('pegolotti.desktop.1607ba8215f8', 'Track invoices')}{' '}
                  <ArrowRight aria-hidden="true" />
                </Button>
              )}
              {observed && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => openObservedWorldConversation(actor, onOpened)}
                >
                  {t('pegolotti.desktop.13a2ef8797ec', 'Open current conversation')}{' '}
                  <ArrowRight aria-hidden="true" />
                </Button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
