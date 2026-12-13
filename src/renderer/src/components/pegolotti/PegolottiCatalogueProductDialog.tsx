import { pegolottiCatalogueFormat } from '../../../../shared/pegolotti-product-measurements'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { ExternalLink } from 'lucide-react'
import { useRef } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/class-names'
import type { PegolottiCatalogueProduct as Product } from '../../../../shared/pegolotti-catalogue'
import type { PegolottiCatalogueLiveOffer } from '../../../../shared/pegolotti-catalogue-live-offer'
import { PegolottiCatalogueImage } from './PegolottiCatalogueImage'
import { PegolottiCatalogueCharacteristics } from './PegolottiCatalogueCharacteristics'
import { PegolottiCataloguePrices } from './PegolottiCataloguePrices'
import { PegolottiCatalogueQualityIssues } from './PegolottiCatalogueQualityIssues'
import { PegolottiCatalogueLiveOffer as LiveOfferCheck } from './PegolottiCatalogueLiveOffer'
import { PegolottiCataloguePriceLinks } from './PegolottiCataloguePriceLinks'
import {
  PegolottiProductPromotionHistory,
  PegolottiPromotionObservation,
  PegolottiPromotionPeriods
} from './PegolottiCataloguePromotions'
import { PegolottiCatalogueStockHistory } from './PegolottiCatalogueStockHistory'
import { PegolottiDetailDialog } from './PegolottiDetailDialog'
import { PegolottiCatalogueStoreLink } from './PegolottiCatalogueStoreLink'
import { PegolottiCartQuantityControl } from './PegolottiCartQuantityControl'
import { PegolottiQuantityRules } from './PegolottiQuantityRules'
import {
  PegolottiOfferAvailability,
  PegolottiSupplierStockDetails
} from './PegolottiOfferAvailability'
import { formatPegolottiAmount, formatPegolottiDate } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

type Api = NonNullable<Window['api']['pegolotti']>
export type CatalogueVerifiedOffer = Extract<PegolottiCatalogueLiveOffer, { status: 'verified' }>
type Props = {
  product: Product
  supplierName: string
  showPromotion: boolean
  showPromotionHistory?: boolean
  readImage: Api['catalogueProductImage']
  readLiveOffer?: Api['checkCatalogueLiveOffer']
  verifiedOffer?: CatalogueVerifiedOffer
  readPromotionPeriods?: Api['cataloguePromotionPeriods']
  readPriceLinks?: Api['cataloguePriceLinks']
  readStockHistory?: Api['catalogueStockHistory']
  readStoreTarget?: Api['catalogueStoreTarget']
  relatedProducts?: React.ReactNode
  assistantAction?: React.ReactNode
  canAdd: boolean
  disabled: boolean
  quantity: number
  pending?: boolean
  onSetQuantity: (absoluteQuantity: number) => void
  onOfferVerified: (offer: CatalogueVerifiedOffer) => void
  onClose: () => void
  onCloseAutoFocus?: (event: Event) => void
}

export function PegolottiCatalogueProductDialog({
  product,
  supplierName,
  showPromotion,
  showPromotionHistory,
  readImage,
  readLiveOffer,
  verifiedOffer: live,
  readPromotionPeriods,
  readPriceLinks,
  readStockHistory,
  readStoreTarget,
  relatedProducts,
  assistantAction,
  canAdd,
  disabled,
  quantity,
  pending,
  onSetQuantity,
  onOfferVerified,
  onClose,
  onCloseAutoFocus
}: Props): React.JSX.Element {
  const t = useTranslate()
  const title = useRef<HTMLHeadingElement>(null)
  const offerKey = JSON.stringify([
    product.supplierId,
    product.id,
    product.observedAt,
    product.sourceUrl
  ])
  const offer = live ?? product
  const minQuantity = live?.minQuantity ?? product.minQuantity
  const quantityStep = live?.quantityStep ?? product.quantityStep
  const canIncrease = canAdd && offer.availability !== 'unavailable'
  const recordedPrice =
    live &&
    product.amountCents != null &&
    (live.amountCents !== product.amountCents || live.taxBasis !== (product.taxBasis ?? null))
      ? [formatPegolottiAmount(product.amountCents), product.taxBasis].filter(Boolean).join(' ')
      : null
  const packaging = [
    ...new Set(
      [product.variant, pegolottiCatalogueFormat(offer), offer.packaging, product.unit].filter(
        Boolean
      )
    )
  ].join(' · ')
  const stockTab = !showPromotionHistory && Boolean(readStockHistory || offer.stockEvidence)
  const promotionTab = Boolean(
    showPromotion ||
    showPromotionHistory ||
    product.promotion === 'active' ||
    product.promotionPeriods?.length ||
    readPromotionPeriods
  )

  return (
    <PegolottiDetailDialog
      onClose={onClose}
      className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl lg:max-w-5xl"
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        title.current?.focus()
      }}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <DialogHeader className="shrink-0 gap-1 border-b border-border px-4 py-4 pr-12 text-left sm:px-6 sm:pr-12">
        <DialogDescription>
          {[supplierName, product.category].filter(Boolean).join(' · ')}
        </DialogDescription>
        <DialogTitle ref={title} tabIndex={-1} className="wrap-anywhere text-xl outline-none">
          {product.name}
        </DialogTitle>
      </DialogHeader>
      <div className="min-h-0 overflow-y-auto overscroll-contain scrollbar-sleek">
        <div
          className={cn(
            'grid items-start gap-4 px-4 py-4 sm:gap-6 sm:px-6 sm:py-5',
            product.imageUrl && 'sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]'
          )}
        >
          {product.imageUrl && (
            <PegolottiCatalogueImage
              key={product.imageUrl}
              product={product}
              gallery
              readImage={readImage}
              className="max-h-56 rounded-xl border border-border sm:max-h-64"
            />
          )}
          <div className="min-w-0 space-y-3">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <PegolottiCataloguePrices product={offer} detail />
                {!showPromotionHistory && (
                  <PegolottiOfferAvailability
                    availability={offer.availability}
                    stockEvidence={offer.stockEvidence}
                  />
                )}
                {product.promotion === 'active' && (
                  <Badge variant="secondary">
                    {t('pegolotti.products.f4fa0bd69ad0', 'Observed promotion')}
                  </Badge>
                )}
              </div>
              {recordedPrice && (
                <p className="text-xs text-muted-foreground">
                  {t('pegolotti.products.8c068fe29e31', 'Last collection ·')} {recordedPrice}
                </p>
              )}
              {packaging && (
                <p className="wrap-anywhere text-sm text-muted-foreground">{packaging}</p>
              )}
              {Number.isFinite(Date.parse(offer.observedAt)) && (
                <p className="text-xs text-muted-foreground">
                  {live
                    ? t('pegolotti.products.6a409b21e104', 'Offer verified on ')
                    : t('pegolotti.products.475eda329dfb', 'Sheet collected on ')}
                  <time dateTime={offer.observedAt}>{formatPegolottiDate(offer.observedAt)}</time>
                </p>
              )}
            </div>
            {!showPromotionHistory && (canAdd || quantity > 0) && (
              <div className="space-y-2">
                <PegolottiCartQuantityControl
                  label={product.name}
                  quantity={quantity}
                  minQuantity={minQuantity}
                  quantityStep={quantityStep}
                  wholeUnits
                  disabled={disabled}
                  pending={pending}
                  allowAdd={canIncrease}
                  allowIncrease={canIncrease}
                  addLabel="Ajouter au panier"
                  addVariant="default"
                  onChange={onSetQuantity}
                />
                <PegolottiQuantityRules minQuantity={minQuantity} quantityStep={quantityStep} />
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 empty:hidden">
              {product.sourceUrl && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={t('pegolotti.products.8c5046c4dd54', 'View supplier sheet')}
                  onClick={(event) =>
                    product.sourceUrl && openAppHttpLink(product.sourceUrl, { event })
                  }
                >
                  <ExternalLink aria-hidden="true" />{' '}
                  {t('pegolotti.products.8ba3210bd5f2', 'Supplier sheet')}
                </Button>
              )}
              {readStoreTarget && (
                <PegolottiCatalogueStoreLink product={product} read={readStoreTarget} />
              )}
              {assistantAction}
            </div>
            {readLiveOffer && (
              <LiveOfferCheck
                key={offerKey}
                supplierId={product.supplierId}
                productId={product.id}
                read={readLiveOffer}
                onVerified={onOfferVerified}
              />
            )}
          </div>
        </div>
        {product.qualityIssues?.length ? (
          <div className="px-4 pb-4 sm:px-6">
            <PegolottiCatalogueQualityIssues issues={product.qualityIssues} />
          </div>
        ) : null}
        <Tabs
          defaultValue={showPromotionHistory ? 'promotions' : 'characteristics'}
          className="gap-0"
        >
          <div className="overflow-x-auto border-y border-border px-3 pb-1 sm:px-5">
            <TabsList
              variant="line"
              aria-label={t('pegolotti.products.b53cbe78ae4f', 'Product information')}
              className="min-w-max justify-start"
            >
              <TabsTrigger value="characteristics">
                {t('pegolotti.products.1c7ec8e388fd', 'Specifications')}
              </TabsTrigger>
              {relatedProducts && (
                <TabsTrigger value="references">
                  {t('pegolotti.products.3146e215eee8', 'Linked references')}
                </TabsTrigger>
              )}
              {readPriceLinks && (
                <TabsTrigger value="prices">
                  {t('pegolotti.products.3133043b96b3', 'Price')}
                </TabsTrigger>
              )}
              {stockTab && (
                <TabsTrigger value="stock">
                  {t('pegolotti.products.fe10705e3849', 'Stock')}
                </TabsTrigger>
              )}
              {promotionTab && (
                <TabsTrigger value="promotions">
                  {t('pegolotti.products.5f3328bf4449', 'Promotions')}
                </TabsTrigger>
              )}
            </TabsList>
          </div>
          <TabsContent value="characteristics" className="px-4 py-4 text-sm sm:px-6">
            <PegolottiCatalogueCharacteristics product={product} />
          </TabsContent>
          {relatedProducts && (
            <TabsContent value="references" className="px-4 py-4 text-sm sm:px-6">
              {relatedProducts}
            </TabsContent>
          )}
          {readPriceLinks && (
            <TabsContent value="prices" className="px-4 py-4 text-sm sm:px-6">
              <PegolottiCataloguePriceLinks product={product} read={readPriceLinks} inline />
            </TabsContent>
          )}
          {stockTab && (
            <TabsContent value="stock" className="space-y-3 px-4 py-4 text-sm sm:px-6">
              <PegolottiSupplierStockDetails stockEvidence={offer.stockEvidence} />
              {readStockHistory && (
                <PegolottiCatalogueStockHistory
                  product={product}
                  observedAt={offer.observedAt}
                  read={readStockHistory}
                  inline
                />
              )}
            </TabsContent>
          )}
          {promotionTab && (
            <TabsContent value="promotions" className="space-y-3 px-4 py-4 text-sm sm:px-6">
              {product.promotion === 'active' && (
                <PegolottiPromotionObservation product={product} />
              )}
              {showPromotionHistory || !readPromotionPeriods ? (
                product.promotionPeriods?.length ? (
                  <PegolottiPromotionPeriods periods={product.promotionPeriods} inline />
                ) : (
                  <p className="text-muted-foreground">
                    {t('pegolotti.products.9407cdf43eae', 'No promotional periods saved.')}
                  </p>
                )
              ) : (
                <PegolottiProductPromotionHistory
                  product={product}
                  read={readPromotionPeriods}
                  inline
                />
              )}
            </TabsContent>
          )}
        </Tabs>
      </div>
    </PegolottiDetailDialog>
  )
}
