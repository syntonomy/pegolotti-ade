import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { ShoppingBasket } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { cn } from '@/lib/class-names'
import { pegolottiSupplierName, type PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type { PegolottiBasketResult } from '../../../../shared/pegolotti-basket'
import type {
  PegolottiBasketCartApplication,
  PegolottiBasketCartConfirmation,
  PegolottiBasketCartReview as Review,
  PegolottiBasketCartReviewRequest
} from '../../../../shared/pegolotti-basket-carts'
import { PegolottiBasketCartReview } from './PegolottiBasketCartReview'
import { PegolottiSupplierOrderPortalButton } from './PegolottiSupplierOrderPortalButton'
import { usePegolottiSupplierDirectory } from './use-pegolotti-supplier-directory'
import {
  PegolottiPreparedCheckoutActions,
  type PegolottiPreparedCheckoutApi
} from './PegolottiPreparedCheckoutActions'
import { useTranslate } from '@/i18n/use-translate'

type VerifiedCartReview = {
  scopeKey: string
  view: Review
  verified: ReadonlySet<PegolottiLiveSupplierId>
}

export function PegolottiBasketCartFill({
  result,
  profileId,
  disabled,
  initialApplication,
  initialReview,
  expired,
  preview,
  apply,
  checkoutApi,
  onBusyChange,
  children,
  className
}: {
  result: Extract<PegolottiBasketResult, { suppliers: unknown }> | null
  profileId: string
  disabled: boolean
  initialApplication: PegolottiBasketCartApplication | null
  initialReview?: Review
  expired: boolean
  preview: (scope: PegolottiBasketCartReviewRequest) => Promise<Review>
  apply: (scope: PegolottiBasketCartConfirmation) => Promise<PegolottiBasketCartApplication>
  checkoutApi?: PegolottiPreparedCheckoutApi
  onBusyChange?: (busy: boolean) => void
  children?: ReactNode
  className?: string
}) {
  const t = useTranslate()
  const cartPlanId = result?.cartPlanId
  const scopeKey = JSON.stringify([profileId, cartPlanId])
  const [busy, setBusy] = useState<'review' | 'fill'>()
  const [application, setApplication] = useState(initialApplication)
  const [failed, setFailed] = useState(false)
  const [reviewed, setReviewed] = useState<VerifiedCartReview | undefined>(() =>
    initialReview ? { scopeKey, view: initialReview, verified: new Set() } : undefined
  )
  const currentReview = reviewed?.scopeKey === scopeKey ? reviewed : undefined
  const review = currentReview?.view
  const confirmation = review?.confirmation
  const unavailable = result?.cartUnavailableSuppliers ?? []
  const openOrderPortal = checkoutApi?.openSupplierOrderPortal
  const directory = usePegolottiSupplierDirectory(openOrderPortal ? checkoutApi : undefined)
  const directOrders = directory.filter(
    ({ id, orderPortal }) => orderPortal && unavailable.includes(id)
  )
  const unsupported = unavailable.filter(
    (id) => !directOrders.some((supplier) => supplier.id === id)
  )
  const canFill = Boolean(cartPlanId)
  const allVerified = Boolean(
    review?.confirmation &&
    review.suppliers.length > 0 &&
    review.suppliers.every(({ supplierId }) => currentReview?.verified.has(supplierId))
  )

  function verify(supplierId: PegolottiLiveSupplierId, checked: boolean): void {
    setReviewed((current) => {
      if (current?.scopeKey !== scopeKey || current.view.confirmation?.id !== confirmation?.id) {
        return current
      }
      const verified = new Set(current.verified)
      if (checked) {
        verified.add(supplierId)
      } else {
        verified.delete(supplierId)
      }
      return { ...current, verified }
    })
  }

  async function run(action: 'review' | 'fill'): Promise<void> {
    if (
      !cartPlanId ||
      !canFill ||
      busy ||
      disabled ||
      application?.status === 'completed' ||
      (action === 'fill' && !allVerified)
    ) {
      return
    }
    const scope = { profileId, planId: cartPlanId }
    setBusy(action)
    onBusyChange?.(true)
    setFailed(false)
    setReviewed(undefined)
    await finishPegolottiAction(
      async () => {
        try {
          if (action === 'review') {
            setReviewed({ scopeKey, view: await preview(scope), verified: new Set() })
          } else if (confirmation) {
            setApplication(await apply({ ...scope, confirmationId: confirmation.id }))
          }
        } catch {
          setFailed(true)
        }
      },
      () => {
        setBusy(undefined)
        onBusyChange?.(false)
      }
    )
  }

  const confirmed = application?.confirmed ?? []
  return (
    <footer className={cn('space-y-2 border-t border-border bg-card px-5 py-4 text-sm', className)}>
      {currentReview && (
        <PegolottiBasketCartReview
          review={currentReview.view}
          quotes={result?.suppliers ?? []}
          verified={currentReview.verified}
          disabled={disabled || Boolean(busy)}
          onVerify={verify}
        />
      )}
      <div className="flex flex-wrap items-center gap-2.5" data-slot="dialog-footer">
        {children}
        {canFill && (
          <Button
            type="button"
            variant={canFill && !review?.confirmation ? 'default' : 'outline'}
            disabled={!canFill || disabled || Boolean(busy) || application?.status === 'completed'}
            onClick={() => void run('review')}
          >
            {busy === 'review' ? <LoadingSpinner /> : <ShoppingBasket aria-hidden="true" />}
            {busy === 'review'
              ? t('pegolotti.baskets.7827bd1b0ecb', 'Reading carts…')
              : review
                ? t('pegolotti.baskets.3457bbe8e26c', 'Review carts')
                : t('pegolotti.baskets.a9925aa2ae91', 'Verify carts')}
          </Button>
        )}
        {(review?.confirmation || busy === 'fill') && (
          <Button
            type="button"
            disabled={disabled || Boolean(busy) || !allVerified}
            onClick={() => void run('fill')}
          >
            {busy === 'fill' ? <LoadingSpinner /> : <ShoppingBasket aria-hidden="true" />}
            {busy === 'fill'
              ? t('pegolotti.baskets.7f0d824af2a6', 'Filling…')
              : application?.status === 'partial'
                ? t('pegolotti.baskets.f9f789dcdca7', 'Confirm resumption')
                : t('pegolotti.baskets.d2b852569b89', 'Confirm filling')}
          </Button>
        )}
      </div>
      {openOrderPortal && directOrders.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {t(
              'pegolotti.baskets.ab5cb5c21aa8',
              'Use the order preparation references and quantities on the supplier portal.'
            )}
          </p>
          <div className="flex flex-wrap items-start gap-2">
            {directOrders.map(({ id, name }) => (
              <PegolottiSupplierOrderPortalButton
                key={`${profileId}:${id}`}
                open={openOrderPortal}
                profileId={profileId}
                supplierId={id}
                supplierName={name}
                disabled={disabled || Boolean(busy) || expired}
              />
            ))}
          </div>
        </div>
      )}
      {unsupported.length > 0 && (
        <p role="status" className="text-muted-foreground">
          {t('pegolotti.baskets.ddbaf851fe34', 'Filling unavailable at')}{' '}
          {unsupported.map((id) => pegolottiSupplierName(id, directory)).join(', ')}.
        </p>
      )}
      {canFill && (
        <p className="text-xs text-muted-foreground">
          {t(
            'pegolotti.baskets.cadd1f4c2224',
            'Prices and terms are checked again at confirmation. You confirm orders on supplier portals.'
          )}
        </p>
      )}
      {confirmed.length > 0 && (
        <div role="status" className="space-y-1">
          <p className="text-status-success">
            {t('pegolotti.baskets.004ab869d9f1', 'Quantities verified on the portals')}
          </p>
          <ul className="space-y-1 text-xs">
            {confirmed.map(({ supplierId, supplierProductId, packs }) => {
              const line = result?.lines.find(
                (row) =>
                  row.supplierId === supplierId && row.supplierProductId === supplierProductId
              )
              return (
                <li key={JSON.stringify([supplierId, supplierProductId])}>
                  {pegolottiSupplierName(supplierId)} · {line?.offerName ?? supplierProductId} ·{' '}
                  {packs.toLocaleString('fr-FR')} {t('pegolotti.baskets.ee26a8d120ad', 'packages')}
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {checkoutApi && application && result && (
        <PegolottiPreparedCheckoutActions
          api={checkoutApi}
          application={application}
          result={result}
          profileId={profileId}
          disabled={disabled || Boolean(busy)}
          onBusyChange={onBusyChange}
        />
      )}
      {expired && application?.status !== 'completed' && (
        <p role="status" className="text-muted-foreground">
          {t(
            'pegolotti.baskets.17501d38e681',
            "This calculation has expired. Recalculate the carts to check today's prices and terms."
          )}
        </p>
      )}
      {application?.issue && (
        <p role="alert" className="text-destructive">
          {application.issue}
        </p>
      )}
      {failed && (
        <p role="alert" className="text-destructive">
          {t(
            'pegolotti.baskets.d9cd2c7a3343',
            'The carts could not be verified. Recalculate order preparation if verification expired.'
          )}
        </p>
      )}
    </footer>
  )
}
