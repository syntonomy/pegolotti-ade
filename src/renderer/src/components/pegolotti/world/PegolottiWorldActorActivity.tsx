import { Clock, MessageCircle, PanelsTopLeft, ReceiptText } from 'lucide-react'
import { toast } from 'sonner'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { useAppStore } from '@/store'
import { formatPegolottiDate } from '../pegolotti-format'
import { PegolottiBasketCartActivity } from './PegolottiBasketCartActivity'
import { PegolottiInvoiceDelegationActivity } from './PegolottiInvoiceDelegationActivity'
import { PegolottiSupplierCollectionActivity } from './PegolottiSupplierCollectionActivity'
import { PegolottiOrchestratedActivity } from './PegolottiOrchestratedActivity'
import { ProductOrderCaseProgress } from './ProductOrderCaseProgress'
import type { PegolottiWorldActor } from './usePegolottiWorldActors'
import {
  invoiceBacklogLabel,
  invoiceBatchLabel,
  openInvoiceBatch,
  openProductReviewConversation,
  productReviewEvidence,
  productReviewLabel,
  worldActorAction
} from './world-role-activity'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'

export function PegolottiWorldActorActivity({
  actor,
  stateLabel,
  hideStation,
  openActivity,
  openHome
}: {
  actor: PegolottiWorldActor
  stateLabel: string
  hideStation: boolean
  openActivity?: () => void
  openHome?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const review = actor.productReview
  const reviewLabel = review && productReviewLabel(review)
  const proof = review && productReviewEvidence(review)
  const status = worldActorAction(actor, t, locale) ?? reviewLabel ?? stateLabel
  const station = hideStation || actor.invoiceBatchSupplierId ? undefined : actor.station
  const extraction = actor.invoiceAnalysis
  const observed = actor.observedAt !== undefined ? new Date(actor.observedAt) : null
  const observedLabel =
    observed && !Number.isNaN(observed.getTime())
      ? formatPegolottiDate(observed.toISOString())
      : null

  function openStation() {
    const state = useAppStore.getState()
    if (!station || state.activeOrcaProfileId !== actor.profileId || state.orcaProfileSwitching) {
      return
    }
    if (!requestPegolottiNavigation(station.navigation)) {
      toast.error(
        t('pegolotti.desktop.a87222bf2aab', 'This screen is unavailable in the active profile.')
      )
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <div role="status" className="min-w-0 space-y-1 text-muted-foreground">
          <p className="font-medium text-foreground">{status}</p>
          {observedLabel && (
            <p className="inline-flex items-center gap-1.5 text-xs">
              <Clock aria-hidden="true" className="size-3" />
              <time dateTime={observed?.toISOString()}>{observedLabel}</time>
            </p>
          )}
          {reviewLabel && reviewLabel !== status && <p>{reviewLabel}</p>}
          {proof && <p className="text-xs">{proof}</p>}
          {actor.productOrderCases && (
            <ProductOrderCaseProgress
              progress={actor.productOrderCases}
              profileId={actor.profileId}
            />
          )}
          {extraction && (
            <div className="space-y-1.5">
              {!actor.invoiceBatchSupplierId && <p>{invoiceBatchLabel(extraction)}</p>}
              {extraction.currentDocument?.title && (
                <p className="text-xs">{extraction.currentDocument.title}</p>
              )}
              {extraction.total > 0 && (
                <Progress
                  aria-label={t('pegolotti.desktop.eeaa341cdda8', 'Invoice analysis progress')}
                  value={(100 * extraction.completed) / extraction.total}
                />
              )}
            </div>
          )}
          {actor.invoiceBacklog && !actor.invoiceBatchSupplierId && (
            <p>{invoiceBacklogLabel(actor.invoiceBacklog)}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {actor.invoiceBatchSupplierId && openHome && (
            <Button type="button" size="sm" variant="ghost" onClick={openHome}>
              <MessageCircle aria-hidden="true" />{' '}
              {t('pegolotti.desktop.bea2f2e7b516', 'Open agent home')}
            </Button>
          )}
          {(actor.invoiceAnalysis || actor.invoiceBacklog) && !actor.invoiceBatchSupplierId && (
            <Button type="button" size="sm" variant="ghost" onClick={() => openInvoiceBatch(actor)}>
              <ReceiptText aria-hidden="true" />{' '}
              {t('pegolotti.desktop.61171b9c1c0a', 'Track invoices')}
            </Button>
          )}
          {review && actor.session && actor.session.sessionId !== review.sessionId && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => openProductReviewConversation(actor)}
            >
              <MessageCircle aria-hidden="true" />{' '}
              {t('pegolotti.desktop.03b2a2c22413', 'View matching')}
            </Button>
          )}
          {station && (
            <Button type="button" size="sm" variant="ghost" onClick={openStation}>
              <PanelsTopLeft aria-hidden="true" /> {t('pegolotti.desktop.841f5b3df3c0', 'Open')}{' '}
              {station.screen}
            </Button>
          )}
          {openActivity && (actor.session || actor.botId || actor.invoiceBatchSupplierId) && (
            <Button type="button" size="sm" variant="outline" onClick={openActivity}>
              {actor.invoiceBatchSupplierId ? (
                <>
                  <ReceiptText aria-hidden="true" />
                  {extraction?.currentDocument
                    ? t('pegolotti.desktop.67a9397f03d6', 'Open current invoice')
                    : t('pegolotti.desktop.61171b9c1c0a', 'Track invoices')}
                </>
              ) : (
                <>
                  <MessageCircle aria-hidden="true" />{' '}
                  {t('pegolotti.desktop.da92bfb41dda', 'Open conversation')}
                </>
              )}
            </Button>
          )}
        </div>
      </div>
      {actor.invoiceDelegation && (
        <PegolottiInvoiceDelegationActivity
          activity={actor.invoiceDelegation}
          recipientName={actor.name}
        />
      )}
      {actor.supplierWork && (
        <PegolottiSupplierCollectionActivity
          profileId={actor.profileId}
          work={actor.supplierWork}
        />
      )}
      {actor.basketCartActivity && (
        <PegolottiBasketCartActivity
          profileId={actor.profileId}
          activity={actor.basketCartActivity}
        />
      )}
      {actor.orchestratedWork?.length ? (
        <PegolottiOrchestratedActivity work={actor.orchestratedWork} actorName={actor.name} />
      ) : null}
    </div>
  )
}
