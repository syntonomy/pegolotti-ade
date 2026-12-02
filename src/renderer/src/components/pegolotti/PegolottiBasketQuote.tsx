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
import { PegolottiBasketStockLinks } from './PegolottiBasketStockLinks'
import { formatPegolottiAmount, formatPegolottiDate } from './pegolotti-format'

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
        aria-label={`Conditions d’achat de ${name}`}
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
        Conditions d’achat <ArrowRight aria-hidden="true" />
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
              ? `${productCount} article${productCount === 1 ? '' : 's'} à vérifier dans la liste.`
              : 'La répartition demande une vérification.'}
          </p>
          <PegolottiBasketIssueList
            issues={engine.issues.filter(({ productId }) => !productId)}
            profileId={profileId}
          />
          <PegolottiBasketStockLinks profileId={profileId} targets={engine.stockTargets} />
          {engine.offerEvidence?.length ? (
            <details className="space-y-2">
              <summary className="cursor-pointer text-muted-foreground">Offres consultées</summary>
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
              ? `Informations manquantes${labels ? ` pour ${labels}` : ''}`
              : result.status === 'search-limited'
                ? 'La recherche a atteint sa limite'
                : 'Aucun panier admissible'}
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
          Montant fournisseur {formatPegolottiAmount(result.payableCents)} HT
        </p>
        <Badge variant="secondary">
          {result.status === 'optimal'
            ? engine?.referenceScope?.length
              ? 'Optimum sur ce périmètre'
              : 'Optimum prouvé'
            : 'Meilleur panier trouvé'}
        </Badge>
      </div>
      {showPayableTtc && result.directCashTtcCents != null && (
        <dl className="flex items-baseline justify-between gap-2 rounded-md bg-muted p-2.5">
          <dt>{demoCartStatus ? 'Total simulé TTC' : 'Total à payer TTC'}</dt>
          <dd className="font-semibold tabular-nums">
            {formatPegolottiAmount(result.directCashTtcCents)}
          </dd>
        </dl>
      )}
      {result.engine && (
        <p className="text-muted-foreground">
          Sources du
          {formatPegolottiDate(result.engine.asOf)}
          {!result.engine.searchComplete && ' · Recherche bornée'}
        </p>
      )}
      {engine?.offerEvidence?.length || engine?.referenceScope?.length ? (
        <details className="space-y-2">
          <summary className="cursor-pointer text-muted-foreground">Offres consultées</summary>
          <PegolottiBasketOfferEvidence engine={engine} {...referenceActions} />
        </details>
      ) : null}
      {result.pricingBasis === 'declared-current-purchase' && (
        <p className="text-muted-foreground">Comparaison des montants d’achat immédiat.</p>
      )}
      {result.economicCostHtCents != null && (
        <dl className="flex items-baseline justify-between gap-2 rounded-md bg-muted p-2.5">
          <dt className="text-muted-foreground">Coût économique HT</dt>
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
                  {demoCartStatus === 'filled' ? 'Rempli' : 'Préparé'}
                </Badge>
              )}
            </span>
            <span className="font-semibold tabular-nums">
              {formatPegolottiAmount(supplier.payableCents)} HT
            </span>
          </div>
          <p className="text-muted-foreground">
            Produits {amountLabel(supplier.subtotalCents)} · Livraison{' '}
            {amountLabel(supplier.deliveryCents)} · Remise immédiate{' '}
            {amountLabel(supplier.discountCents)}
          </p>
          {supplier.declaredConditions && (
            <p className="text-muted-foreground">
              {supplier.declaredConditions.annualRebate === 'none'
                ? 'Aucune ristourne annuelle prévue'
                : supplier.declaredConditions.annualRebateDetails
                  ? `Ristourne annuelle estimée pour ce panier ${formatPegolottiAmount(supplier.declaredConditions.annualRebateDetails.estimatedIncrementHtEur * 100)} HT${supplier.declaredConditions.annualRebateDetails.includedInEconomic ? ' · Incluse dans le coût économique' : ' · Hors du coût économique'}`
                  : 'Ristourne annuelle en attente de données confirmées'}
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
                          ? 'unité'
                          : 'unités'
                        : line.unit}
                    </span>
                    <span className="tabular-nums">
                      {formatPegolottiAmount(line.subtotalCents)} HT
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
                    <span className="text-muted-foreground"> · Réf. {line.supplierProductId}</span>
                  )}
                  {line.datedDeliveryPrice && (
                    <p className="text-muted-foreground">
                      {demoCartStatus ? 'Tarif de démonstration' : 'Tarif vérifié'} pour la
                      livraison du {formatPegolottiDate(line.datedDeliveryPrice.date)} ·{' '}
                      {line.datedDeliveryPrice.establishment}
                    </p>
                  )}
                  {line.currentPriceOnly && (
                    <p className="text-muted-foreground">
                      Prix vérifié{engine?.asOf && ` le ${formatPegolottiDate(engine.asOf)}`} · Date
                      de réception non communiquée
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
          <p className="text-muted-foreground">Panier vide</p>
        </div>
      ))}
      {result.deferredCreditCents > 0 && (
        <p className="text-muted-foreground">
          Crédit différé estimé {formatPegolottiAmount(result.deferredCreditCents)} HT
        </p>
      )}
      {(result.incrementalRebateCents ?? 0) > 0 && (
        <p className="text-muted-foreground">
          Remise de fin d’année estimée {formatPegolottiAmount(result.incrementalRebateCents!)} HT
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
