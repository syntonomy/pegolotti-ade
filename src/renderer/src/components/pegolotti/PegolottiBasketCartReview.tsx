import { useId } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type {
  PegolottiBasketLine,
  PegolottiBasketSupplierQuote
} from '../../../../shared/pegolotti-basket'
import type { PegolottiBasketCartReview as Review } from '../../../../shared/pegolotti-basket-carts'
import { formatPegolottiAmount } from './pegolotti-format'
import { PegolottiBasketCartPriceCheck } from './PegolottiBasketCartPriceCheck'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiBasketCartReview({
  review,
  quotes,
  lines,
  verified,
  disabled,
  onVerify
}: {
  review: Review
  quotes: readonly PegolottiBasketSupplierQuote[]
  lines: readonly PegolottiBasketLine[]
  verified: ReadonlySet<PegolottiLiveSupplierId>
  disabled: boolean
  onVerify: (supplierId: PegolottiLiveSupplierId, checked: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const reviewId = useId()
  const ready = review.confirmation
    ? review.suppliers.filter(
        ({ existing, issue, targets }) => existing && !issue && targets.length > 0
      )
    : []
  const allReady = ready.length > 0 && ready.every(({ supplierId }) => verified.has(supplierId))
  return (
    <section
      aria-label={t('pegolotti.baskets.a71a5524489b', 'Carts to verify')}
      className="space-y-3"
      aria-live="polite"
    >
      {ready.length > 1 && (
        <Label htmlFor={`${reviewId}-all`} className="w-fit">
          <Checkbox
            id={`${reviewId}-all`}
            checked={allReady}
            disabled={disabled}
            onCheckedChange={(checked) => {
              for (const { supplierId } of ready) {
                onVerify(supplierId, checked === true)
              }
            }}
          />
          {t('pegolotti.baskets.verifyAllReady', 'I checked all {{total}} ready carts', {
            total: ready.length
          })}
        </Label>
      )}
      {review.suppliers.map(
        ({ supplierId, supplierName, establishment, existing, targets: productLines, issue }) => {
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
              (line) => !productLines.some((target) => target.supplierProductId === line.productId)
            ) ?? []
          return (
            <div key={supplierId} className="space-y-2 rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-1.5">
                <h4 className="font-semibold">{supplierName}</h4>
                {existing && (
                  <p className="text-xs text-muted-foreground">
                    {t('pegolotti.baskets.7ec56b6928c2', 'Verified account')}
                    {establishment ? ` · ${establishment}` : ''}
                  </p>
                )}
              </div>
              {issue && !productLines.some((target) => target.issue === issue) && (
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
                        {cents === null
                          ? t('pegolotti.baskets.bb79d599a35c', 'Not provided')
                          : t('pegolotti.baskets.acfe93ef4b40', '{{value0}} excluding tax', {
                              value0: formatPegolottiAmount(cents)
                            })}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              <dl className="space-y-1.5">
                {productLines.map(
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
                            {t('pegolotti.baskets.7d5174513261', 'Ref.')} {reference}
                          </span>
                        )}
                      </dt>
                      <dd className="font-medium tabular-nums">
                        {currentPacks ?? '—'} → {plannedPacks}{' '}
                        {t('pegolotti.baskets.3d746c2e9037', 'packages')}
                      </dd>
                      <PegolottiBasketCartPriceCheck
                        line={lines.find(
                          (line) =>
                            line.supplierId === supplierId &&
                            line.supplierProductId === supplierProductId
                        )}
                        cart={existing}
                      />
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
                    {t('pegolotti.baskets.e482cd20f6c0', 'Saved items (')}
                    {kept.length})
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
                  {t('pegolotti.baskets.e6707f0beb94', 'Current portal total ·')}{' '}
                  {formatPegolottiAmount(existing.totalCents)}
                </p>
              )}
              {ready.some((entry) => entry.supplierId === supplierId) && (
                <Label htmlFor={`${reviewId}-${supplierId}`} className="w-fit py-1">
                  <Checkbox
                    id={`${reviewId}-${supplierId}`}
                    checked={verified.has(supplierId)}
                    disabled={disabled}
                    onCheckedChange={(checked) => onVerify(supplierId, checked === true)}
                  />
                  {t('pegolotti.baskets.1e83250ab72a', 'I checked the cart')} {supplierName}
                </Label>
              )}
            </div>
          )
        }
      )}
    </section>
  )
}
