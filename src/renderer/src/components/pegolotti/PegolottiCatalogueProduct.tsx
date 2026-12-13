import { pegolottiCatalogueFormat } from '../../../../shared/pegolotti-product-measurements'
import { ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import type { PegolottiCatalogueProduct as Product } from '../../../../shared/pegolotti-catalogue'
import { formatPegolottiAmount, formatPegolottiDate } from './pegolotti-format'
import { PegolottiCatalogueImage } from './PegolottiCatalogueImage'
import { PegolottiCataloguePrices } from './PegolottiCataloguePrices'
import { PegolottiCartQuantityControl } from './PegolottiCartQuantityControl'
import { PegolottiOfferAvailability } from './PegolottiOfferAvailability'
import { PegolottiQuantityRules } from './PegolottiQuantityRules'
import { PegolottiCatalogueQualityBadge } from './PegolottiCatalogueQualityIssues'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiCatalogueProduct({
  product,
  gallery,
  showPromotion,
  showPromotionHistory,
  readImage,
  canAdd,
  disabled,
  quantity,
  pending,
  onSetQuantity,
  onOpen
}: {
  product: Product
  gallery: boolean
  showPromotion: boolean
  showPromotionHistory?: boolean
  readImage: React.ComponentProps<typeof PegolottiCatalogueImage>['readImage']
  canAdd: boolean
  disabled: boolean
  quantity: number
  pending?: boolean
  onSetQuantity: (absoluteQuantity: number) => void
  onOpen: (trigger: HTMLButtonElement) => void
}): React.JSX.Element {
  const t = useTranslate()
  const packaging = [
    ...new Set([
      product.variant,
      pegolottiCatalogueFormat(product),
      product.packaging,
      product.unit
    ])
  ]
    .filter(Boolean)
    .join(' · ')
  const latestPromotion = showPromotionHistory ? product.promotionPeriods?.[0] : undefined
  const promotionDate = latestPromotion?.endedAt ?? latestPromotion?.lastSeenAt
  const evidence = showPromotion ? product.promotionEvidence : undefined
  const canIncrease = canAdd && product.availability !== 'unavailable'

  return (
    <li
      className={cn(
        'flex min-w-0',
        gallery
          ? 'h-full flex-col rounded-xl border border-border bg-card text-card-foreground shadow-xs'
          : 'flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 hover:bg-accent/30 sm:px-4'
      )}
    >
      <Button
        type="button"
        variant="ghost"
        aria-label={product.name}
        aria-haspopup="dialog"
        className={cn(
          'h-auto min-w-0 justify-start text-left whitespace-normal',
          gallery
            ? 'w-full flex-col items-stretch gap-0 rounded-t-xl rounded-b-none p-0'
            : 'min-h-12 flex-1 basis-52 gap-3 px-2 py-1.5'
        )}
        onClick={(event) => onOpen(event.currentTarget)}
      >
        <PegolottiCatalogueImage
          key={product.imageUrl}
          product={product}
          gallery={gallery}
          readImage={readImage}
        />
        <span
          className={cn(
            'flex min-w-0 flex-1 items-start justify-between gap-2',
            gallery && 'px-4 pt-3 pb-2'
          )}
        >
          <span className="min-w-0">
            <span
              className={cn(
                'leading-snug font-semibold wrap-anywhere',
                gallery ? 'line-clamp-2 min-h-10' : 'block'
              )}
            >
              {product.name}
            </span>
            {(packaging || gallery) && (
              <span className="line-clamp-1 min-h-4 text-xs font-normal text-muted-foreground">
                {packaging}
              </span>
            )}
          </span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </span>
      </Button>
      <div
        className={cn(
          'flex min-w-0 flex-wrap items-center gap-3',
          gallery ? 'mt-auto justify-between border-t border-border px-4 py-3' : 'ml-auto'
        )}
      >
        <div className="min-w-0 space-y-1">
          <PegolottiCataloguePrices product={product} />
          <PegolottiQuantityRules
            minQuantity={product.minQuantity}
            quantityStep={product.quantityStep}
          />
          <div className="flex flex-wrap items-center gap-1">
            <PegolottiCatalogueQualityBadge issues={product.qualityIssues} />
            {product.promotion === 'active' && (
              <Badge variant="secondary">{t('pegolotti.products.fbeed3737eb4', 'Promotion')}</Badge>
            )}
            {!showPromotionHistory && (
              <PegolottiOfferAvailability
                availability={product.availability}
                stockEvidence={product.stockEvidence}
              />
            )}
          </div>
          {evidence && 'previousAmountCents' in evidence && (
            <p className="text-xs text-muted-foreground">
              {evidence.kind === 'struck-price'
                ? t('pegolotti.products.18e433553313', 'Strikethrough price')
                : t('pegolotti.products.52f9788f2ca7', 'Stated price before discount')}{' '}
              · {formatPegolottiAmount(evidence.previousAmountCents)}
            </p>
          )}
          {promotionDate && Number.isFinite(Date.parse(promotionDate)) && (
            <p className="text-xs text-muted-foreground">
              {latestPromotion?.source === 'invoice'
                ? t('pegolotti.products.9591b6905e1a', 'Invoiced on ')
                : latestPromotion?.endedAt
                  ? t('pegolotti.products.2bd426ec86c2', 'End observed on ')
                  : t('pegolotti.products.c6009bd550cc', 'Last observation on ')}
              <time dateTime={promotionDate}>{formatPegolottiDate(promotionDate)}</time>
            </p>
          )}
        </div>
        {!showPromotionHistory && (canAdd || quantity > 0) && (
          <PegolottiCartQuantityControl
            label={product.name}
            quantity={quantity}
            minQuantity={product.minQuantity}
            quantityStep={product.quantityStep}
            wholeUnits
            disabled={disabled}
            pending={pending}
            allowAdd={canIncrease}
            allowIncrease={canIncrease}
            onChange={onSetQuantity}
          />
        )}
      </div>
    </li>
  )
}
