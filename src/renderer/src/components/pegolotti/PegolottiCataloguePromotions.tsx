import { ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type {
  PegolottiCatalogueProduct,
  PegolottiPromotionCoverage,
  PegolottiPromotionDailyCheck,
  PegolottiPromotionPeriod
} from '../../../../shared/pegolotti-catalogue'
import {
  formatPegolottiAmount,
  formatPegolottiDate,
  formatPegolottiUnitPrice
} from './pegolotti-format'
import { PegolottiPromotionRunActions } from './PegolottiPromotionRunActions'

const coverageStatus: Record<PegolottiPromotionCoverage, string> = {
  partial: 'Couverture partielle. Offres signalées sur les fiches du catalogue importé.',
  unknown: 'Couverture inconnue. Importe le catalogue pour relever les promotions documentées.',
  unavailable: 'Le connecteur ne relève pas encore les promotions de ce fournisseur.'
}

export function PegolottiPromotionNotice({
  coverage = 'unknown',
  check,
  supplierId,
  onSchedule
}: {
  coverage?: PegolottiPromotionCoverage
  check?: PegolottiPromotionDailyCheck | null
  supplierId?: PegolottiLiveSupplierId
  onSchedule?: (() => void) | false
}): React.JSX.Element {
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const summary = check?.lastSuccessAt
    ? [
        `Relevé du ${formatPegolottiDate(check.lastSuccessAt)}`,
        check.count != null && `${check.count} offres`,
        check.coverage === 'listed' && 'Sélection du portail',
        check.coverage === 'partial' && 'Couverture partielle'
      ]
        .filter(Boolean)
        .join(' · ')
    : coverageStatus[coverage]
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm text-muted-foreground">
      <p>{summary}</p>
      <div className="flex flex-wrap items-start gap-2">
        {profileId && supplierId && check !== undefined && (
          <PegolottiPromotionRunActions
            key={`${profileId}:${supplierId}`}
            profileId={profileId}
            supplierId={supplierId}
            lastRunId={check?.runId}
          />
        )}
        {onSchedule && (
          <Button type="button" variant="ghost" size="sm" onClick={onSchedule}>
            Gérer le relevé quotidien
          </Button>
        )}
      </div>
    </div>
  )
}

export function PegolottiPromotionObservation({
  product
}: {
  product: PegolottiCatalogueProduct
}): React.JSX.Element {
  const evidence = product.promotionEvidence
  const hall =
    product.supplierId === 'metro'
      ? product.attributes?.find(({ name }) => name === 'Halle METRO')?.value
      : undefined
  const current = product.promotionPeriods?.find(({ endedAt, store }) => !endedAt && store === hall)
  return (
    <div className="space-y-1 px-4 pb-3 text-xs text-muted-foreground">
      {evidence?.kind === 'struck-price' && (
        <p>Prix barré affiché · {formatPegolottiAmount(evidence.previousAmountCents)}</p>
      )}
      {evidence?.kind === 'delivery-discount' && (
        <p>Prix avant remise indiqué · {formatPegolottiAmount(evidence.previousAmountCents)}</p>
      )}
      {evidence?.kind === 'store-promotion' && <p className="wrap-anywhere">{evidence.label}</p>}
      {evidence?.kind === 'supplier-listing' && <p className="wrap-anywhere">{evidence.label}</p>}
      {evidence?.kind === 'variant-flag' && <p>Remise signalée pour cette variante</p>}
      {!!hall && <p>Halle METRO · {hall}</p>}
      {current && (
        <p>
          Première observation le{' '}
          <time dateTime={current.firstSeenAt}>{formatPegolottiDate(current.firstSeenAt)}</time>
        </p>
      )}
      {Number.isFinite(Date.parse(product.observedAt)) && (
        <p>
          Observée le{' '}
          <time dateTime={product.observedAt}>{formatPegolottiDate(product.observedAt)}</time>
        </p>
      )}
    </div>
  )
}

export function PegolottiPromotionPeriods({
  periods,
  inline
}: {
  periods?: PegolottiPromotionPeriod[]
  inline?: boolean
}): React.JSX.Element | null {
  if (!periods?.length) {
    return null
  }
  return (
    <ul
      className={cn('divide-y border-t text-xs text-muted-foreground', !inline && 'mx-4 pb-3')}
      aria-label="Périodes observées"
    >
      {periods.map(
        ({ firstSeenAt, lastSeenAt, endedAt, store, source, amountMicros, taxBasis }) => (
          <li key={`${store ?? ''}:${firstSeenAt}:${endedAt ?? ''}`} className="space-y-1 py-2">
            {source === 'invoice' ? (
              <p>
                Facturée le <time dateTime={firstSeenAt}>{formatPegolottiDate(firstSeenAt)}</time>
                {amountMicros !== undefined &&
                  ` · ${formatPegolottiUnitPrice(amountMicros)}${taxBasis ? ` ${taxBasis}` : ''}`}
              </p>
            ) : (
              <>
                {store && <p>Halle METRO · {store}</p>}
                <p>
                  {lastSeenAt === firstSeenAt
                    ? 'Première et dernière observation le '
                    : 'Première observation le '}
                  <time dateTime={firstSeenAt}>{formatPegolottiDate(firstSeenAt)}</time>
                </p>
                {lastSeenAt !== firstSeenAt && (
                  <p>
                    Dernière observation le{' '}
                    <time dateTime={lastSeenAt}>{formatPegolottiDate(lastSeenAt)}</time>
                  </p>
                )}
                {endedAt ? (
                  <p>
                    Fin constatée le <time dateTime={endedAt}>{formatPegolottiDate(endedAt)}</time>
                  </p>
                ) : (
                  <p>Fin non constatée</p>
                )}
              </>
            )}
          </li>
        )
      )}
    </ul>
  )
}

type ProductPromotionHistoryProps = {
  product: Pick<PegolottiCatalogueProduct, 'supplierId' | 'id'>
  read: NonNullable<Window['api']['pegolotti']>['cataloguePromotionPeriods']
  inline?: boolean
}

export function PegolottiProductPromotionHistory(props: ProductPromotionHistoryProps) {
  const [open, setOpen] = useState(false)
  if (props.inline) {
    return <ProductPromotionHistoryContent {...props} />
  }
  return (
    <Collapsible
      className="group/promotion rounded-md border border-border"
      open={open}
      onOpenChange={setOpen}
    >
      <CollapsibleTrigger variant="summary" className="justify-start">
        <ChevronRight
          aria-hidden="true"
          className="size-4 group-data-[state=open]/promotion:rotate-90"
        />
        Historique des promotions
      </CollapsibleTrigger>
      <CollapsibleContent>
        {open && <ProductPromotionHistoryContent {...props} />}
      </CollapsibleContent>
    </Collapsible>
  )
}

function ProductPromotionHistoryContent({
  product: { supplierId, id: productId },
  read,
  inline
}: ProductPromotionHistoryProps) {
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const scope = JSON.stringify([profileId, supplierId, productId])
  const [loaded, setLoaded] = useState<{
    scope: string
    periods: PegolottiPromotionPeriod[] | null
  }>()
  useEffect(() => {
    if (!profileId) {
      return
    }
    let current = true
    void read({ profileId, supplierId, productId }).then(
      (periods) => {
        if (current) {
          setLoaded({ scope, periods })
        }
      },
      () => {
        if (current) {
          setLoaded({ scope, periods: null })
        }
      }
    )
    return () => {
      current = false
    }
  }, [profileId, productId, read, scope, supplierId])

  if (profileId && loaded?.scope === scope && loaded.periods?.length) {
    return <PegolottiPromotionPeriods periods={loaded.periods} inline={inline} />
  }
  const message = !profileId
    ? 'Le profil actif est indisponible.'
    : loaded?.scope !== scope
      ? 'Chargement des promotions…'
      : loaded.periods === null
        ? 'L’historique des promotions est indisponible.'
        : 'Aucune période de promotion observée pour cette référence.'
  return (
    <p role="status" className={cn('text-xs text-muted-foreground', !inline && 'px-3 pb-3')}>
      {message}
    </p>
  )
}
