import { PackageOpen } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useMountedRef } from '@/hooks/useMountedRef'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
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
import { usePegolottiSupplierDirectoryState } from './use-pegolotti-supplier-directory'
import { usePegolottiCatalogueCart } from './use-pegolotti-catalogue-cart'
import { catalogueMode, usePegolottiCataloguePage } from './use-pegolotti-catalogue-page'

type Api = NonNullable<Window['api']['pegolotti']>
type CatalogueFocus = { productId?: string; query?: string; filters?: PegolottiCatalogueFilters }
const pageSize = 30
const offerKey = ({ id, observedAt, sourceUrl }: Product): string =>
  JSON.stringify([id, observedAt, sourceUrl])

function CatalogueForSupplier({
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
  const canUseCart = state?.cartAvailable === true
  const cart = usePegolottiCatalogueCart(api, supplier, canUseCart)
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
        toast.error('Impossible de démarrer l’import de ce fournisseur.', { closeButton: true })
      }
    } finally {
      if (mounted.current) {
        setStarting(false)
      }
    }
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
      <PegolottiPageHeader title="Catalogue" icon={PackageOpen}>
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
              <p>Impossible d’afficher le catalogue.</p>
              <Button variant="outline" size="sm" onClick={retry}>
                Réessayer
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
                    ? 'Les produits s’affichent au fil de l’import.'
                    : focusedProductId
                      ? 'Cette fiche n’est plus disponible dans le catalogue.'
                      : mode === 'history'
                        ? 'Aucune promotion passée ou en cours pour cette sélection.'
                        : mode === 'promotions'
                          ? 'Aucune promotion relevée pour cette sélection.'
                          : hasFilters
                            ? 'Aucun produit ne correspond aux filtres.'
                            : 'Aucune fiche produit enregistrée.'}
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

export function PegolottiCatalogue({
  api,
  initialSupplier,
  initialFocus,
  onOpenChat
}: {
  api: Api
  initialSupplier?: PegolottiLiveSupplierId
  initialFocus?: CatalogueFocus
  onOpenChat?: () => void
}): React.JSX.Element {
  const [preferredSupplier, chooseSupplier] = useState(initialSupplier)
  const activeProfileId = useAppStore((state) => state.activeOrcaProfileId)
  const { suppliers, status } = usePegolottiSupplierDirectoryState(api)
  const [view, setView] = useState<PegolottiCatalogueView>('list')
  const [focus, setFocus] = useState(initialFocus)
  const preferred = preferredSupplier && suppliers.find(({ id }) => id === preferredSupplier)
  const supplier = (preferred || suppliers[0])?.id
  if (!supplier || (!preferred && preferredSupplier && focus)) {
    return (
      <PegolottiPage>
        <PegolottiPageHeader title="Catalogue" icon={PackageOpen} />
        <PegolottiPageContent>
          <p role="status" className="text-sm text-muted-foreground">
            {status === 'loading'
              ? 'Chargement des fournisseurs…'
              : status === 'failed'
                ? 'Impossible de charger les fournisseurs.'
                : preferredSupplier && focus
                  ? 'Ce fournisseur est indisponible dans ce profil.'
                  : 'Ajoute un fournisseur pour consulter son catalogue.'}
          </p>
        </PegolottiPageContent>
      </PegolottiPage>
    )
  }
  return (
    <CatalogueForSupplier
      key={JSON.stringify([activeProfileId, supplier])}
      api={api}
      profileId={activeProfileId}
      supplier={supplier}
      suppliers={suppliers}
      focus={focus}
      chooseSupplier={(id, nextFocus) => {
        chooseSupplier(id)
        setFocus(nextFocus)
      }}
      view={view}
      onViewChange={setView}
      onOpenChat={onOpenChat}
    />
  )
}
