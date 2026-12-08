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
import { useTranslate } from '@/i18n/use-translate'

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
  const t = useTranslate()
  const listed = t(
    'pegolotti.promotions.currentSelectionVerified',
    'Current portal selection verified'
  )
  const coverageStatus: Record<PegolottiPromotionCoverage, string> = {
    listed,
    partial: 'Couverture partielle. Offres signalées sur les fiches du catalogue importé.',
    unknown: 'Couverture inconnue. Importe le catalogue pour relever les promotions documentées.',
    unavailable: 'Le connecteur ne relève pas encore les promotions de ce fournisseur.'
  }
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const summary = check?.lastSuccessAt
    ? [
        `Relevé du ${formatPegolottiDate(check.lastSuccessAt)}`,
        check.count != null && `${check.count} offres`,
        check.coverage === 'listed' && listed,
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
            {t('pegolotti.promotions.e50f8f42b47d', 'Manage daily collection')}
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
  const t = useTranslate()
  const evidence = product.promotionEvidence
  const hall =
    product.supplierId === 'metro'
      ? product.attributes?.find(({ name }) => name === 'Halle METRO')?.value
      : undefined
  const current = product.promotionPeriods?.find(({ endedAt, store }) => !endedAt && store === hall)
  return (
    <div className="space-y-1 px-4 pb-3 text-xs text-muted-foreground">
      {evidence?.kind === 'struck-price' && (
        <p>
          {t('pegolotti.promotions.9841b4dfdaac', 'Displayed strikethrough price ·')}{' '}
          {formatPegolottiAmount(evidence.previousAmountCents)}
        </p>
      )}
      {evidence?.kind === 'delivery-discount' && (
        <p>
          {t('pegolotti.promotions.7c11b5667870', 'Stated price before discount ·')}{' '}
          {formatPegolottiAmount(evidence.previousAmountCents)}
        </p>
      )}
      {evidence?.kind === 'store-promotion' && <p className="wrap-anywhere">{evidence.label}</p>}
      {evidence?.kind === 'supplier-listing' && <p className="wrap-anywhere">{evidence.label}</p>}
      {evidence?.kind === 'variant-flag' && (
        <p>{t('pegolotti.promotions.f656e77116a1', 'Discount reported for this variant')}</p>
      )}
      {!!hall && (
        <p>
          {t('pegolotti.promotions.06afbc8b820e', 'METRO warehouse ·')} {hall}
        </p>
      )}
      {current && (
        <p>
          {t('pegolotti.promotions.631790ad10ab', 'First observation on')}{' '}
          <time dateTime={current.firstSeenAt}>{formatPegolottiDate(current.firstSeenAt)}</time>
        </p>
      )}
      {Number.isFinite(Date.parse(product.observedAt)) && (
        <p>
          {t('pegolotti.promotions.9cc4ece26113', 'Observed on')}{' '}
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
  const t = useTranslate()
  if (!periods?.length) {
    return null
  }
  return (
    <ul
      className={cn('divide-y border-t text-xs text-muted-foreground', !inline && 'mx-4 pb-3')}
      aria-label={t('pegolotti.promotions.344bd33e2749', 'Observed periods')}
    >
      {periods.map(
        ({ firstSeenAt, lastSeenAt, endedAt, store, source, amountMicros, taxBasis }) => (
          <li key={`${store ?? ''}:${firstSeenAt}:${endedAt ?? ''}`} className="space-y-1 py-2">
            {source === 'invoice' ? (
              <p>
                {t('pegolotti.promotions.8847e9df1168', 'Invoiced on')}{' '}
                <time dateTime={firstSeenAt}>{formatPegolottiDate(firstSeenAt)}</time>
                {amountMicros !== undefined &&
                  ` · ${formatPegolottiUnitPrice(amountMicros)}${taxBasis ? ` ${taxBasis}` : ''}`}
              </p>
            ) : (
              <>
                {store && (
                  <p>
                    {t('pegolotti.promotions.06afbc8b820e', 'METRO warehouse ·')} {store}
                  </p>
                )}
                <p>
                  {lastSeenAt === firstSeenAt
                    ? t('pegolotti.promotions.62d2839ab987', 'First and last observation on ')
                    : t('pegolotti.promotions.cd5d3d406a22', 'First observation on ')}
                  <time dateTime={firstSeenAt}>{formatPegolottiDate(firstSeenAt)}</time>
                </p>
                {lastSeenAt !== firstSeenAt && (
                  <p>
                    {t('pegolotti.promotions.3fa24485cfd1', 'Last observation on')}{' '}
                    <time dateTime={lastSeenAt}>{formatPegolottiDate(lastSeenAt)}</time>
                  </p>
                )}
                {endedAt ? (
                  <p>
                    {t('pegolotti.promotions.9ddc5b089aff', 'End observed on')}{' '}
                    <time dateTime={endedAt}>{formatPegolottiDate(endedAt)}</time>
                  </p>
                ) : (
                  <p>{t('pegolotti.promotions.993446d5b11c', 'End not observed')}</p>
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
  const t = useTranslate()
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
        {t('pegolotti.promotions.6191d3af4df0', 'Promotion history')}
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
