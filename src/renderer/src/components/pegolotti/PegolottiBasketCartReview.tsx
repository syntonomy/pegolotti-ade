import { useId } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type { PegolottiBasketSupplierQuote } from '../../../../shared/pegolotti-basket'
import type { PegolottiBasketCartReview as Review } from '../../../../shared/pegolotti-basket-carts'
import { formatPegolottiAmount } from './pegolotti-format'

export function PegolottiBasketCartReview({
  review,
  quotes,
  verified,
  disabled,
  onVerify
}: {
  review: Review
  quotes: readonly PegolottiBasketSupplierQuote[]
  verified: ReadonlySet<PegolottiLiveSupplierId>
  disabled: boolean
  onVerify: (supplierId: PegolottiLiveSupplierId, checked: boolean) => void
}): React.JSX.Element {
  const reviewId = useId()
  return (
    <section aria-label="Paniers à vérifier" className="space-y-3" aria-live="polite">
      {review.suppliers.map(
        ({ supplierId, supplierName, establishment, existing, targets, issue }) => {
          const quote = quotes.find((entry) => entry.supplierId === supplierId)
          const plannedAmounts =
            quote &&
            ([
              ['Produits', quote.subtotalCents],
              ['Livraison', quote.deliveryCents],
              ['Remise immédiate', quote.discountCents],
              ['Total calculé', quote.payableCents]
            ] as const)
          const kept =
            existing?.lines.filter(
              (line) => !targets.some((target) => target.supplierProductId === line.productId)
            ) ?? []
          return (
            <div key={supplierId} className="space-y-2 rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-1.5">
                <h4 className="font-semibold">{supplierName}</h4>
                {existing && (
                  <p className="text-xs text-muted-foreground">
                    Compte vérifié{establishment ? ` · ${establishment}` : ''}
                  </p>
                )}
              </div>
              {issue && !targets.some((target) => target.issue === issue) && (
                <p role="alert" className="text-destructive">
                  {issue}
                </p>
              )}
              {plannedAmounts && (
                <dl className="grid grid-cols-2 gap-2 rounded-md bg-muted p-2 text-xs sm:grid-cols-4">
                  {plannedAmounts.map(([label, cents]) => (
                    <div key={label}>
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="font-medium tabular-nums">
                        {cents === null ? 'Non renseigné' : `${formatPegolottiAmount(cents)} HT`}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              <dl className="space-y-1.5">
                {targets.map(
                  ({
                    supplierProductId,
                    name,
                    reference,
                    variant,
                    currentPacks,
                    plannedPacks,
                    issue: lineIssue
                  }) => (
                    <div
                      key={supplierProductId}
                      className="flex flex-wrap items-baseline justify-between gap-x-2"
                    >
                      <dt>
                        {name}
                        {variant ? ` · ${variant}` : ''}
                        {reference && (
                          <span className="block text-xs text-muted-foreground">
                            Réf. {reference}
                          </span>
                        )}
                      </dt>
                      <dd className="font-medium tabular-nums">
                        {currentPacks ?? '—'} → {plannedPacks} colis
                      </dd>
                      {lineIssue && (
                        <dd role="alert" className="w-full text-xs text-destructive">
                          {lineIssue}
                        </dd>
                      )}
                    </div>
                  )
                )}
              </dl>
              {kept.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-muted-foreground">
                    Articles conservés ({kept.length})
                  </summary>
                  <ul className="mt-1 space-y-1.5">
                    {kept.map((line, index) => (
                      <li key={`${line.id}:${index}`}>
                        {line.name}
                        {line.variant ? ` · ${line.variant}` : ''} × {line.quantity}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {existing?.totalCents != null && (
                <p className="text-muted-foreground">
                  Total actuel sur le portail · {formatPegolottiAmount(existing.totalCents)}
                </p>
              )}
              {review.confirmation && existing && !issue && targets.length > 0 && (
                <Label htmlFor={`${reviewId}-${supplierId}`} className="w-fit py-1">
                  <Checkbox
                    id={`${reviewId}-${supplierId}`}
                    checked={verified.has(supplierId)}
                    disabled={disabled}
                    onCheckedChange={(checked) => onVerify(supplierId, checked === true)}
                  />
                  J’ai vérifié le panier {supplierName}
                </Label>
              )}
            </div>
          )
        }
      )}
    </section>
  )
}
