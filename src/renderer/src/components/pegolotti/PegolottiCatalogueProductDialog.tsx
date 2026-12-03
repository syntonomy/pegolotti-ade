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
import {
  PEGOLOTTI_ATTRIBUTE_LABELS,
  readPegolottiCatalogueAttributes
} from '../../../../shared/pegolotti-product-attributes'
import { PEGOLOTTI_MEASUREMENT_LABELS } from '../../../../shared/pegolotti-product-measurements'
import { PegolottiCatalogueImage } from './PegolottiCatalogueImage'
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

function ProductCharacteristics({ product }: { product: Product }): React.JSX.Element {
  const t = useTranslate()
  const evidence = readPegolottiCatalogueAttributes(product)
  const properties = [
    { name: 'Référence', value: product.reference },
    { name: 'Marque', value: product.brand },
    { name: 'Catégorie', value: product.category },
    { name: 'Variante', value: product.variant },
    { name: 'Conditionnement', value: product.packaging },
    { name: 'Unité', value: product.unit },
    { name: 'Quantité minimale', value: product.minQuantity },
    { name: 'Pas de quantité', value: product.quantityStep },
    ...(product.measurements ?? []).map(({ key, unit, value, status }) => ({
      name: PEGOLOTTI_MEASUREMENT_LABELS[key],
      value:
        value !== null
          ? `${value.toLocaleString('fr-FR')} ${unit}`
          : status === 'conflict'
            ? 'Valeurs contradictoires'
            : 'Unité ou valeur à vérifier'
    })),
    ...(product.attributes ?? [])
  ].filter(({ value }) => value != null && value !== '')

  return (
    <div className="space-y-4">
      {product.description && (
        <p className="wrap-anywhere whitespace-pre-line">{product.description}</p>
      )}
      {properties.length > 0 && (
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {properties.map(({ name, value }, index) => (
            <div key={`${name}-${index}`} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{name}</dt>
              <dd className="wrap-anywhere font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {evidence.length > 0 && (
        <section className="space-y-2 border-t border-border pt-3">
          <h3 className="font-medium">
            {t('pegolotti.products.f5ee3f89e837', 'Comparable specifications')}
          </h3>
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {evidence.map(({ key, status, value, sources }) => (
              <div key={key} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{PEGOLOTTI_ATTRIBUTE_LABELS[key]}</dt>
                <dd className="wrap-anywhere">
                  {value ??
                    (status === 'conflict'
                      ? t('pegolotti.products.3bb1cace4c95', 'Conflicting values')
                      : t('pegolotti.products.38232e9ff56e', 'To specify'))}
                  {status !== 'observed' && (
                    <span className="block text-xs text-muted-foreground">
                      {sources.map((source) => `${source.name} · ${source.value}`).join(' / ')}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {!product.description && !properties.length && !evidence.length && (
        <p className="text-muted-foreground">
          {t('pegolotti.products.d89401a4cc24', 'No specifications provided.')}
        </p>
      )}
    </div>
  )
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
  const quantityHelp = [
    minQuantity != null && minQuantity > 1 && `Minimum ${minQuantity.toLocaleString('fr-FR')}`,
    quantityStep != null && quantityStep !== 1 && `Pas ${quantityStep.toLocaleString('fr-FR')}`
  ]
    .filter(Boolean)
    .join(' · ')
  const price =
    offer.amountCents == null
      ? live
        ? 'Prix indisponible'
        : 'Prix non publié'
      : [formatPegolottiAmount(offer.amountCents), offer.taxBasis].filter(Boolean).join(' ')
  const recordedPrice =
    live &&
    product.amountCents != null &&
    (live.amountCents !== product.amountCents || live.taxBasis !== (product.taxBasis ?? null))
      ? [formatPegolottiAmount(product.amountCents), product.taxBasis].filter(Boolean).join(' ')
      : null
  const packaging = [
    ...new Set([product.variant, offer.packaging, product.unit].filter(Boolean))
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
                <p className="text-2xl font-semibold tabular-nums">{price}</p>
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
                {quantityHelp && <p className="text-xs text-muted-foreground">{quantityHelp}</p>}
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
            <ProductCharacteristics product={product} />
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
