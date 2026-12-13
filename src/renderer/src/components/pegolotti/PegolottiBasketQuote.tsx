import { ArrowRight, CircleAlert, Store } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { pegolottiSupplierName, type PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type { PegolottiBasketResult } from '../../../../shared/pegolotti-basket'
import type { PegolottiStoreProduct } from '../../../../shared/pegolotti-restaurant-store'
import { PegolottiBasketConditionProof } from './PegolottiBasketConditionProof'
import { PegolottiBasketOfferEvidence } from './PegolottiBasketOfferEvidence'
import { PegolottiBasketIssueList } from './PegolottiBasketIssues'
import { PegolottiPriceBasis } from './PegolottiBasketCartPriceCheck'
import { PegolottiBasketStockLinks } from './PegolottiBasketStockLinks'
import { formatPegolottiAmount, formatPegolottiDate } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

function amountLabel(value: number | null): string {
  return value === null ? 'inconnu' : formatPegolottiAmount(value)
}

export function PegolottiBasketQuote({
  result,
  products,
  includeEmptySuppliers,
  demoCartStatus,
  showPayableTtc = false,
  compactIssues = false,
  profileId,
  ...referenceActions
}: {
  result: PegolottiBasketResult
  products: readonly PegolottiStoreProduct[]
  includeEmptySuppliers?: readonly PegolottiLiveSupplierId[]
  demoCartStatus?: 'prepared' | 'filled'
  showPayableTtc?: boolean
  compactIssues?: boolean
  profileId?: string
} & Omit<React.ComponentProps<typeof PegolottiBasketOfferEvidence>, 'engine'>) {
  const t = useTranslate()
  const { engine } = result
  function conditionsButton(supplierId: PegolottiLiveSupplierId, name: string) {
    if (!profileId || demoCartStatus) {
      return null
    }
    return (
      <Button
        type="button"
        variant="outline"
        size="xs"
        aria-label={t('pegolotti.baskets.61145b2ca077', 'Purchase terms for {{value0}}', {
          value0: name
        })}
        onClick={() => {
          if (
            requestPegolottiNavigation({
              destination: 'suppliers',
              supplierId,
              conditionsFocus: { profileId }
            })
          ) {
            referenceActions.onCatalogueOpened?.()
          }
        }}
      >
        {t('pegolotti.baskets.7a78bbbd25b4', 'Purchase terms')} <ArrowRight aria-hidden="true" />
      </Button>
    )
  }

  if (!('suppliers' in result)) {
    if (compactIssues && engine?.issues?.length) {
      const productCount = new Set(engine.issues.flatMap(({ productId }) => productId ?? [])).size
      return (
        <div className="space-y-3 p-4 text-sm" role="status">
          <p className="font-medium">
            {productCount
              ? t('pegolotti.baskets.2edbc53c9d1a', '{{count}} items to verify in the list.', {
                  count: productCount,
                  defaultValue_one: '{{count}} item to verify in the list.'
                })
              : t('pegolotti.baskets.45ad19c31caa', 'The allocation needs verification.')}
          </p>
          <PegolottiBasketIssueList
            issues={engine.issues.filter(({ productId }) => !productId)}
            profileId={profileId}
          />
          <PegolottiBasketStockLinks profileId={profileId} targets={engine.stockTargets} />
          {engine.offerEvidence?.length ? (
            <details className="space-y-2">
              <summary className="cursor-pointer text-muted-foreground">
                {t('pegolotti.baskets.c8482b87e021', 'Viewed offers')}
              </summary>
              <PegolottiBasketOfferEvidence engine={engine} {...referenceActions} />
            </details>
          ) : null}
        </div>
      )
    }
    const labels = result.productIds
      .map((id) => products.find((product) => product.id === id)?.name)
      .filter(Boolean)
      .join(', ')
    const referenced = new Set(
      engine?.offerEvidence?.flatMap(({ references }) => references.map(({ blocker }) => blocker))
    )
    const reasons = [...new Set([...(result.reasons ?? []), ...(engine?.blockers ?? [])])].filter(
      (reason) => !referenced.has(reason)
    )
    return (
      <div role="status" className="space-y-2 p-4 text-sm">
        <p className="flex items-start gap-2 font-semibold">
          <CircleAlert
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-status-warning-text"
          />
          <span>
            {result.status === 'incomplete'
              ? t('pegolotti.baskets.85930377d24e', 'Missing information{{value0}}', {
                  value0: labels ? ` pour ${labels}` : ''
                })
              : result.status === 'search-limited'
                ? t('pegolotti.baskets.c5d5e27db275', 'The search reached its limit')
                : t('pegolotti.baskets.3386d5d16537', 'No eligible carts')}
          </span>
        </p>
        {reasons.length > 0 && (
          <ul className="list-disc space-y-1 pl-6">
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        )}
        {profileId && Boolean(engine?.conditionSuppliers?.length) && (
          <ul className="flex flex-wrap gap-x-4 gap-y-2">
            {engine?.conditionSuppliers?.map(({ id, name }) => (
              <li key={id} className="flex items-center gap-2">
                {name} {conditionsButton(id, name)}
              </li>
            ))}
          </ul>
        )}
        <PegolottiBasketStockLinks
          profileId={profileId}
          targets={engine?.stockTargets}
          onOpened={referenceActions.onCatalogueOpened}
        />
        <PegolottiBasketOfferEvidence engine={engine} {...referenceActions} />
      </div>
    )
  }

  const emptySuppliers = includeEmptySuppliers?.filter(
    (id) => !result.suppliers.some((supplier) => supplier.supplierId === id)
  )

  return (
    <div className="space-y-4 p-4 text-sm" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold tabular-nums">
          {t('pegolotti.baskets.80bc13966518', 'Supplier amount')}{' '}
          {formatPegolottiAmount(result.payableCents)}{' '}
          {t('pegolotti.baskets.73e942f03b8d', 'Excl. tax')}
        </p>
        <Badge variant="secondary">
          {result.status === 'optimal'
            ? engine?.referenceScope?.length
              ? t('pegolotti.baskets.2fc575387156', 'Optimum within this scope')
              : t('pegolotti.baskets.a69ce4f1adc6', 'Proven optimum')
            : t('pegolotti.baskets.88d670d14648', 'Best cart found')}
        </Badge>
      </div>
      {showPayableTtc && result.directCashTtcCents != null && (
        <dl className="flex items-baseline justify-between gap-2 rounded-md bg-muted p-2.5">
          <dt>
            {demoCartStatus
              ? t('pegolotti.baskets.4999189e2d60', 'Simulated total including tax')
              : t('pegolotti.baskets.4595c5ad2e34', 'Total to pay including tax')}
          </dt>
          <dd className="font-semibold tabular-nums">
            {formatPegolottiAmount(result.directCashTtcCents)}
          </dd>
        </dl>
      )}
      {result.engine && (
        <p className="text-muted-foreground">
          {t('pegolotti.baskets.09d76aeef977', 'Sources from')}
          {formatPegolottiDate(result.engine.asOf)}
          {!result.engine.searchComplete &&
            t('pegolotti.baskets.3fc2c9fb0f75', ' · Bounded search')}
        </p>
      )}
      {engine?.offerEvidence?.length || engine?.referenceScope?.length ? (
        <details className="space-y-2">
          <summary className="cursor-pointer text-muted-foreground">
            {t('pegolotti.baskets.c8482b87e021', 'Viewed offers')}
          </summary>
          <PegolottiBasketOfferEvidence engine={engine} {...referenceActions} />
        </details>
      ) : null}
      {result.pricingBasis === 'declared-current-purchase' && (
        <p className="text-muted-foreground">
          {t('pegolotti.baskets.e6908f3583c3', 'Comparison of immediate purchase amounts.')}
        </p>
      )}
      {result.economicCostHtCents != null && (
        <dl className="flex items-baseline justify-between gap-2 rounded-md bg-muted p-2.5">
          <dt className="text-muted-foreground">
            {t('pegolotti.baskets.236907c66b28', 'Economic cost excluding tax')}
          </dt>
          <dd className="font-medium tabular-nums">
            {formatPegolottiAmount(result.economicCostHtCents)}
          </dd>
        </dl>
      )}
      {result.suppliers.map((supplier) => (
        <div key={supplier.supplierId} className="space-y-2 rounded-md border border-border p-3">
          <div className="flex flex-wrap justify-between gap-2 font-medium">
            <span className="flex items-center gap-2">
              <Store aria-hidden="true" className="size-4 text-muted-foreground" />
              {supplier.supplierName ?? pegolottiSupplierName(supplier.supplierId)}
              {demoCartStatus && (
                <Badge variant="outline">
                  {demoCartStatus === 'filled'
                    ? t('pegolotti.baskets.037ea4e7148f', 'Filled')
                    : t('pegolotti.baskets.35844820df07', 'Prepared')}
                </Badge>
              )}
            </span>
            <span className="font-semibold tabular-nums">
              {formatPegolottiAmount(supplier.payableCents)}{' '}
              {t('pegolotti.baskets.73e942f03b8d', 'Excl. tax')}
            </span>
          </div>
          <p className="text-muted-foreground">
            {t('pegolotti.baskets.bda2bbf16cec', 'Products')} {amountLabel(supplier.subtotalCents)}{' '}
            {t('pegolotti.baskets.24897b290e0b', '· Delivery')}{' '}
            {amountLabel(supplier.deliveryCents)}{' '}
            {t('pegolotti.baskets.c3bdab2821a9', '· Immediate discount')}{' '}
            {amountLabel(supplier.discountCents)}
          </p>
          {supplier.declaredConditions && (
            <p className="text-muted-foreground">
              {supplier.declaredConditions.annualRebate === 'none'
                ? t('pegolotti.baskets.a2304399faee', 'No annual rebate planned')
                : supplier.declaredConditions.annualRebateDetails
                  ? t(
                      'pegolotti.baskets.85b5711e94c2',
                      'Estimated annual rebate for this cart {{value0}} excluding tax{{value1}}',
                      {
                        value0: formatPegolottiAmount(
                          supplier.declaredConditions.annualRebateDetails.estimatedIncrementHtEur *
                            100
                        ),
                        value1: supplier.declaredConditions.annualRebateDetails.includedInEconomic
                          ? ' · Incluse dans le coût économique'
                          : ' · Hors du coût économique'
                      }
                    )
                  : t('pegolotti.baskets.9f511ef0361e', 'Annual rebate awaiting confirmed data')}
            </p>
          )}
          <ul className="space-y-1">
            {result.lines
              .filter((line) => line.supplierId === supplier.supplierId)
              .map((line) => (
                <li key={`${line.productId}:${line.supplierProductId}`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                    <span>
                      {line.productName} · {line.packs} × {line.offerName} ·{' '}
                      {line.quantity.toLocaleString('fr-FR', { maximumFractionDigits: 6 })}{' '}
                      {line.unit === 'piece'
                        ? line.quantity === 1
                          ? t('pegolotti.baskets.f1578b4f38af', 'unit')
                          : t('pegolotti.baskets.84c48e5ffe4e', 'units')
                        : line.unit}
                    </span>
                    <span className="tabular-nums">
                      {formatPegolottiAmount(line.subtotalCents)}{' '}
                      {t('pegolotti.baskets.73e942f03b8d', 'Excl. tax')}
                    </span>
                  </div>
                  {(line.supplierReference || line.packText || line.alternative) && (
                    <p className="text-muted-foreground">
                      {[
                        line.supplierReference && `Réf. ${line.supplierReference}`,
                        line.packText,
                        line.alternative && 'Alternative autorisée'
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                  {demoCartStatus && !line.supplierReference && (
                    <span className="text-muted-foreground">
                      {' '}
                      {t('pegolotti.baskets.341f940974a0', '· Ref.')} {line.supplierProductId}
                    </span>
                  )}
                  {line.datedDeliveryPrice && (
                    <p className="text-muted-foreground">
                      {demoCartStatus
                        ? t('pegolotti.baskets.c4dd64a5d77e', 'Demo price')
                        : t('pegolotti.baskets.c77af025dc14', 'Verified price')}{' '}
                      {t('pegolotti.baskets.43fedfeef55f', 'for delivery on')}{' '}
                      {formatPegolottiDate(line.datedDeliveryPrice.date)} ·{' '}
                      {line.datedDeliveryPrice.establishment}
                    </p>
                  )}
                  {line.priceToRecheck && (
                    <p className="text-muted-foreground">
                      {t(
                        'pegolotti.baskets.priceToRecheck',
                        "Price from today's catalogue reading, to recheck in the supplier's cart"
                      )}
                      {line.priceFulfillment && ' · '}
                      {line.priceFulfillment && (
                        <PegolottiPriceBasis fulfillment={line.priceFulfillment} />
                      )}
                    </p>
                  )}
                  {line.currentPriceOnly && !line.priceToRecheck && (
                    <p className="text-muted-foreground">
                      {t('pegolotti.baskets.d4b139584891', 'Verified price')}
                      {engine?.asOf &&
                        t('pegolotti.baskets.cd747095480a', ' on {{value0}}', {
                          value0: formatPegolottiDate(engine.asOf)
                        })}{' '}
                      {t('pegolotti.baskets.f16d23860130', '· Receipt date not provided')}
                    </p>
                  )}
                </li>
              ))}
          </ul>
          {(supplier.conditionProof || supplier.declaredConditions) && (
            <PegolottiBasketConditionProof
              proof={supplier.conditionProof}
              lines={result.lines.filter(({ supplierId }) => supplierId === supplier.supplierId)}
              declaration={supplier.declaredConditions}
            />
          )}
          {conditionsButton(
            supplier.supplierId,
            supplier.supplierName ?? pegolottiSupplierName(supplier.supplierId)
          )}
        </div>
      ))}
      {emptySuppliers?.map((supplierId) => (
        <div key={supplierId} className="space-y-2 rounded-md border border-border p-3">
          <p className="flex items-center gap-2 font-medium">
            <Store aria-hidden="true" className="size-4 text-muted-foreground" />
            {pegolottiSupplierName(supplierId)}
          </p>
          <p className="text-muted-foreground">
            {t('pegolotti.baskets.a2f669df903c', 'Empty cart')}
          </p>
        </div>
      ))}
      {result.deferredCreditCents > 0 && (
        <p className="text-muted-foreground">
          {t('pegolotti.baskets.be7294d57602', 'Estimated deferred credit')}{' '}
          {formatPegolottiAmount(result.deferredCreditCents)}{' '}
          {t('pegolotti.baskets.73e942f03b8d', 'Excl. tax')}
        </p>
      )}
      {(result.incrementalRebateCents ?? 0) > 0 && (
        <p className="text-muted-foreground">
          {t('pegolotti.baskets.5a587a939d73', 'Estimated year-end rebate')}{' '}
          {formatPegolottiAmount(result.incrementalRebateCents!)}{' '}
          {t('pegolotti.baskets.73e942f03b8d', 'Excl. tax')}
        </p>
      )}
      <PegolottiBasketStockLinks
        profileId={profileId}
        uses={result.stockUses}
        targets={engine?.stockTargets}
        onOpened={referenceActions.onCatalogueOpened}
      />
    </div>
  )
}
