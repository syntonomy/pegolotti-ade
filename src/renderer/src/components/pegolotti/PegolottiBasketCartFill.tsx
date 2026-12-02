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
    try {
      if (action === 'review') {
        setReviewed({ scopeKey, view: await preview(scope), verified: new Set() })
      } else if (confirmation) {
        setApplication(await apply({ ...scope, confirmationId: confirmation.id }))
      }
    } catch {
      setFailed(true)
    } finally {
      setBusy(undefined)
      onBusyChange?.(false)
    }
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
              ? 'Lecture des paniers…'
              : review
                ? 'Relire les paniers'
                : 'Vérifier les paniers'}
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
              ? 'Remplissage en cours…'
              : application?.status === 'partial'
                ? 'Confirmer la reprise'
                : 'Confirmer le remplissage'}
          </Button>
        )}
      </div>
      {openOrderPortal && directOrders.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            Reprends les références et les quantités de la préparation sur le portail fournisseur.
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
          Remplissage indisponible chez{' '}
          {unsupported.map((id) => pegolottiSupplierName(id, directory)).join(', ')}.
        </p>
      )}
      {canFill && (
        <p className="text-xs text-muted-foreground">
          Les prix et les conditions sont revérifiés à la confirmation. Tu valides les commandes sur
          les portails fournisseurs.
        </p>
      )}
      {confirmed.length > 0 && (
        <div role="status" className="space-y-1">
          <p className="text-status-success">Quantités vérifiées sur les portails</p>
          <ul className="space-y-1 text-xs">
            {confirmed.map(({ supplierId, supplierProductId, packs }) => {
              const line = result?.lines.find(
                (row) =>
                  row.supplierId === supplierId && row.supplierProductId === supplierProductId
              )
              return (
                <li key={JSON.stringify([supplierId, supplierProductId])}>
                  {pegolottiSupplierName(supplierId)} · {line?.offerName ?? supplierProductId} ·{' '}
                  {packs.toLocaleString('fr-FR')} colis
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
          Ce calcul a expiré. Recalcule les paniers pour vérifier les prix et conditions du jour.
        </p>
      )}
      {application?.issue && (
        <p role="alert" className="text-destructive">
          {application.issue}
        </p>
      )}
      {failed && (
        <p role="alert" className="text-destructive">
          Les paniers n’ont pas pu être vérifiés. Recalcule la préparation si la vérification a
          expiré.
        </p>
      )}
    </footer>
  )
}
