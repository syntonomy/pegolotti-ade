import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { PackageOpen } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useMountedRef } from '@/hooks/useMountedRef'
import { cn } from '@/lib/class-names'

import { openSupplierAutomation } from '@/components/automations/open-supplier-automation'
import {
  pegolottiSupplierName,
  type PegolottiLiveSupplierId,
  type PegolottiSupplierDirectoryEntry
} from '../../../../shared/pegolotti'
import type {
  PegolottiCatalogueFilters,
  PegolottiCatalogueProduct as Product
} from '../../../../shared/pegolotti-catalogue'
import {
  PegolottiCatalogueImport,
  PegolottiCatalogueImportActions
} from './PegolottiCatalogueImport'
import { PegolottiAgentButton } from './PegolottiAgentButton'
import { PegolottiCatalogueProduct } from './PegolottiCatalogueProduct'
import { PegolottiCataloguePagination } from './PegolottiCataloguePagination'
import {
  PegolottiCatalogueProductDialog,
  type CatalogueVerifiedOffer
} from './PegolottiCatalogueProductDialog'
import { PegolottiCatalogueRelatedProducts } from './PegolottiCatalogueRelatedProducts'
import { PegolottiPromotionNotice } from './PegolottiCataloguePromotions'
import { PegolottiCatalogueToolbar, type PegolottiCatalogueView } from './PegolottiCatalogueToolbar'
import { PegolottiSupplierCart } from './PegolottiSupplierCart'
import { PegolottiSupplierOrderPortalButton } from './PegolottiSupplierOrderPortalButton'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'

import { usePegolottiCatalogueCart } from './use-pegolotti-catalogue-cart'
import { catalogueMode, usePegolottiCataloguePage } from './use-pegolotti-catalogue-page'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiCatalogueViewApi } from './pegolotti-catalogue-view-api'

export type Api = PegolottiCatalogueViewApi

export type CatalogueFocus = {
  productId?: string
  query?: string
  filters?: PegolottiCatalogueFilters
}

const pageSize = 30

const offerKey = ({ id, observedAt, sourceUrl }: Product): string =>
  JSON.stringify([id, observedAt, sourceUrl])

export function CatalogueForSupplier({
  api,
  profileId,
  supplier,
  suppliers,
  focus,
  chooseSupplier,
  view,
  onViewChange,
  onOpenChat
}: {
  api: Api
  profileId: string | null
  supplier: PegolottiLiveSupplierId
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  focus?: CatalogueFocus
  chooseSupplier: (id: PegolottiLiveSupplierId, focus?: CatalogueFocus) => void
  view: PegolottiCatalogueView
  onViewChange: (view: PegolottiCatalogueView) => void
  onOpenChat?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState(focus?.query ?? '')
  const [searchQuery, setSearchQuery] = useState(query)
  const [filters, setFilters] = useState<PegolottiCatalogueFilters>(focus?.filters ?? {})
  const [offset, setOffset] = useState(0)
  const [focusedProductId, setFocusedProductId] = useState(focus?.productId)
  const [selection, setSelection] = useState(focus?.productId ?? null)
  const [checkedOffers, setCheckedOffers] = useState<Record<string, CatalogueVerifiedOffer>>({})
  const productTrigger = useRef<HTMLButtonElement | null>(null)
  const [starting, setStarting] = useState(false)
  const mounted = useMountedRef()
  const { page, setPage, loadError, retry } = usePegolottiCataloguePage(
    api,
    supplier,
    { query: searchQuery, filters, offset, limit: pageSize, productId: focusedProductId },
    setOffset
  )
  const state = page?.state
  const cart = usePegolottiCatalogueCart(api, supplier, state?.cartAvailable === true)
  const canUseCart = cart.enabled
  const orderPortalAvailable = suppliers.some(
    ({ id, orderPortal }) => id === supplier && orderPortal
  )

  useEffect(() => {
    if (query === searchQuery) {
      return
    }
    const timer = window.setTimeout(() => {
      setSearchQuery(query)
      setOffset(0)
      setFocusedProductId(undefined)
      setSelection(null)
    }, 140)
    return () => window.clearTimeout(timer)
  }, [query, searchQuery])

  async function startCatalogue(): Promise<void> {
    setStarting(true)
    await finishPegolottiAction(
      async () => {
        try {
          const next = await api.importCatalogue(supplier)
          if (mounted.current) {
            setPage((previous) =>
              previous && (previous.state.updatedAt ?? '') <= (next.updatedAt ?? '')
                ? { ...previous, state: next }
                : previous
            )
          }
        } catch {
          if (mounted.current) {
            toast.error(
              t('pegolotti.catalogue.faa680312a57', "Could not start this supplier's import."),
              { closeButton: true }
            )
          }
        }
      },
      () => {
        if (mounted.current) {
          setStarting(false)
        }
      }
    )
  }

  const running = state?.status === 'running' || starting
  const total = page?.total ?? 0
  const gallery = view === 'gallery'
  const hasFilters = Boolean(
    query.trim() ||
    filters.category ||
    filters.brand ||
    filters.availability ||
    filters.promotionOnly ||
    filters.promotionHistory
  )
  const mode = catalogueMode(filters)
  const canAdd =
    mode !== 'history' &&
    canUseCart &&
    !(mode === 'promotions' && state?.promotionCheck?.lastSuccessAt)
  const supplierName = pegolottiSupplierName(supplier, suppliers)
  const selectedProduct = page?.mode === mode && page.products.find(({ id }) => id === selection)

  function clearProductFocus(): void {
    setFocusedProductId(undefined)
    setSelection(null)
  }

  function openRelatedProduct(offer: Pick<Product, 'id' | 'supplierId'>): void {
    productTrigger.current = null
    if (offer.supplierId !== supplier) {
      chooseSupplier(offer.supplierId, { productId: offer.id })
      return
    }
    setQuery('')
    setSearchQuery('')
    setFilters({})
    setOffset(0)
    setFocusedProductId(offer.id)
    setSelection(offer.id)
  }

  return (
    <PegolottiPage className="@container/catalogue flex flex-col overflow-hidden">
      <PegolottiPageHeader
        title={t('pegolotti.catalogue.40f7f9873b47', 'Catalogue')}
        icon={PackageOpen}
      >
        {profileId && orderPortalAvailable && api.openSupplierOrderPortal && (
          <PegolottiSupplierOrderPortalButton
            open={api.openSupplierOrderPortal}
            profileId={profileId}
            supplierId={supplier}
            supplierName={supplierName}
          />
        )}
        <PegolottiCatalogueImportActions
          state={state}
          connectionStatus={cart.connectionStatus}
          running={running}
          onImport={() => void startCatalogue()}
        />
      </PegolottiPageHeader>
      <PegolottiPageContent
        className={cn(
          'grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] gap-4',
          canUseCart &&
            'grid-rows-[minmax(0,1fr)_auto] @4xl/catalogue:grid-cols-[minmax(0,1fr)_clamp(16rem,25cqw,21rem)] @4xl/catalogue:grid-rows-[minmax(0,1fr)]'
        )}
      >
        <div className="@container/products scrollbar-sleek min-h-0 min-w-0 space-y-4 overflow-y-auto">
          <PegolottiCatalogueToolbar
            supplier={supplier}
            suppliers={suppliers}
            chooseSupplier={chooseSupplier}
            query={query}
            onQueryChange={setQuery}
            filters={filters}
            facets={page?.facets}
            onFiltersChange={(value) => {
              setFilters(value)
              setSearchQuery(query)
              setOffset(0)
              clearProductFocus()
            }}
            view={view}
            onViewChange={onViewChange}
            onShowAll={focusedProductId ? clearProductFocus : undefined}
          />
          <PegolottiCatalogueImport state={state} starting={starting} />
          {loadError && page?.mode !== mode && (
            <div className="flex flex-wrap items-center gap-3 px-1 text-sm" role="status">
              <p>{t('pegolotti.catalogue.f1b8af5d37b9', 'Could not display the catalogue.')}</p>
              <Button variant="outline" size="sm" onClick={retry}>
                {t('pegolotti.catalogue.b27828df6cf1', 'Retry')}
              </Button>
            </div>
          )}
          {filters.promotionOnly && (
            <PegolottiPromotionNotice
              supplierId={supplier}
              coverage={state?.promotionCoverage}
              check={state?.promotionCheck}
              onSchedule={
                state?.promotionCheck !== undefined &&
                (() => void openSupplierAutomation(supplier, 'promotions'))
              }
            />
          )}
          {page && page.mode === mode && (
            <Card
              className={cn(
                'gap-0 border-border py-0 shadow-xs',
                gallery && 'border-transparent bg-transparent shadow-none'
              )}
            >
              {page.products.length ? (
                <ul
                  className={
                    gallery
                      ? 'grid grid-cols-1 gap-3 @md/products:grid-cols-2 @2xl/products:grid-cols-3 @5xl/products:grid-cols-4'
                      : 'divide-y divide-border'
                  }
                >
                  {page.products.map((product) => {
                    const live = mode === 'catalogue' ? checkedOffers[offerKey(product)] : undefined
                    return (
                      <PegolottiCatalogueProduct
                        key={product.id}
                        product={
                          live
                            ? {
                                ...product,
                                availability: live.availability,
                                stockEvidence: live.stockEvidence
                              }
                            : product
                        }
                        gallery={gallery}
                        showPromotion={mode === 'promotions'}
                        showPromotionHistory={mode === 'history'}
                        readImage={api.catalogueProductImage}
                        canAdd={canAdd}
                        {...cart.forProduct(product.id)}
                        onOpen={(trigger) => {
                          productTrigger.current = trigger
                          setSelection(product.id)
                        }}
                      />
                    )
                  })}
                </ul>
              ) : (
                <p className="px-4 py-5 text-sm text-muted-foreground">
                  {running
                    ? t(
                        'pegolotti.catalogue.92ae9c151dbc',
                        'Products appear as the import progresses.'
                      )
                    : focusedProductId
                      ? t(
                          'pegolotti.catalogue.3c65ba1c3046',
                          'This sheet is no longer available in the catalogue.'
                        )
                      : mode === 'history'
                        ? t(
                            'pegolotti.catalogue.dbbd59fe9968',
                            'No past or current promotions for this selection.'
                          )
                        : mode === 'promotions'
                          ? t(
                              'pegolotti.catalogue.d0b25544ba4d',
                              'No promotions collected for this selection.'
                            )
                          : hasFilters
                            ? t(
                                'pegolotti.catalogue.3c679d6df1d2',
                                'No products match the filters.'
                              )
                            : t('pegolotti.catalogue.0dfadcd82ff3', 'No product sheets saved.')}
                </p>
              )}
              <PegolottiCataloguePagination
                {...{ offset, pageSize, total }}
                onPageChange={setOffset}
              />
            </Card>
          )}
        </div>
        {canUseCart && (
          <PegolottiSupplierCart
            {...cart}
            supplierName={supplierName}
            checkoutAvailable={
              typeof api.openSupplierCheckout === 'function' &&
              (cart.cart?.checkout === true ||
                suppliers.some(({ id, checkout }) => id === supplier && checkout))
            }
            onChange={(line, quantity) => cart.onSetQuantity({ lineId: line.id, quantity })}
            className="max-h-[min(40dvh,18rem)] @4xl/catalogue:max-h-none"
          />
        )}
      </PegolottiPageContent>
      {selectedProduct && (
        <PegolottiCatalogueProductDialog
          key={selectedProduct.id}
          product={selectedProduct}
          supplierName={supplierName}
          showPromotion={mode === 'promotions'}
          showPromotionHistory={mode === 'history'}
          readImage={api.catalogueProductImage}
          readLiveOffer={
            mode === 'catalogue' && state?.liveOfferAvailable
              ? api.checkCatalogueLiveOffer
              : undefined
          }
          readPromotionPeriods={api.cataloguePromotionPeriods}
          readPriceLinks={api.cataloguePriceLinks}
          readStockHistory={api.catalogueStockHistory}
          readStoreTarget={api.catalogueStoreTarget}
          relatedProducts={
            api.catalogueRelatedProducts &&
            mode === 'catalogue' && (
              <PegolottiCatalogueRelatedProducts
                product={selectedProduct}
                read={api.catalogueRelatedProducts}
                supplierName={(id) => pegolottiSupplierName(id, suppliers)}
                onOpenReference={openRelatedProduct}
              />
            )
          }
          verifiedOffer={
            mode === 'catalogue' ? checkedOffers[offerKey(selectedProduct)] : undefined
          }
          onOfferVerified={(offer) =>
            setCheckedOffers((current) => ({ ...current, [offerKey(selectedProduct)]: offer }))
          }
          assistantAction={
            onOpenChat &&
            api.prepareSuppliersAssistant && (
              <PegolottiAgentButton
                name="Demander sur ce produit"
                iconOnly
                prepare={api.prepareSuppliersAssistant}
                onOpened={() => {
                  productTrigger.current = null
                  setSelection(null)
                  onOpenChat()
                }}
                draft={{
                  text: `Quel est le prix de « ${[selectedProduct.name, selectedProduct.variant, selectedProduct.packaging].filter(Boolean).join(' · ')} » chez ${supplierName} ? Est-ce disponible ?`,
                  context: `Consulte la fiche exacte avec rechercher_catalogue_fournisseur et ${JSON.stringify({ fournisseur: supplier, produit: selectedProduct.id })}. Présente le prix observé, la disponibilité et le colisage, avec la date de la source.`
                }}
              />
            )
          }
          canAdd={canAdd}
          {...cart.forProduct(selectedProduct.id)}
          onClose={() => setSelection(null)}
          onCloseAutoFocus={(event) => {
            const trigger = productTrigger.current
            if (trigger?.isConnected) {
              event.preventDefault()
              trigger.focus()
            }
            productTrigger.current = null
          }}
        />
      )}
    </PegolottiPage>
  )
}
