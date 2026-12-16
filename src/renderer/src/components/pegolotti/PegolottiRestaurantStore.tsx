import { useCallback, useMemo, useRef, useState } from 'react'
import { Package, Plus } from 'lucide-react'
import type { PegolottiStoreFocus } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import type { PegolottiStoreProduct } from '../../../../shared/pegolotti-restaurant-store'
import {
  PegolottiStoreOfferPicker,
  type PegolottiStoreOfferPickerTarget
} from './PegolottiStoreOfferPicker'
import { PegolottiStoreProductCreate } from './PegolottiStoreProductCreate'
import {
  PegolottiStorePurchaseHistory,
  type PurchaseHistoryApi
} from './PegolottiStorePurchaseHistory'
import { PegolottiStorePreparation } from './PegolottiStorePreparationControls'
import { PegolottiAgentButton } from './PegolottiAgentButton'
import { PegolottiStoreQuantity } from './PegolottiStoreQuantity'
import { usePegolottiStoreNeedDialog } from './PegolottiStoreNeedDialog'
import { PegolottiProductOrderCaseQueue } from './PegolottiProductOrderCaseQueue'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'
import { PegolottiStoreProducts, type StoreUnitFilter } from './PegolottiStoreProducts'
import { PegolottiStoreDiscoveryControls } from './PegolottiStoreDiscoveryControls'
import {
  PegolottiStoreProductAlternatives,
  PegolottiStoreProductPanel
} from './PegolottiStoreProductPanel'
import { PegolottiStoreReferences } from './PegolottiStoreReferences'
import { PegolottiStoreProposalReview } from './PegolottiStoreProposalReview'
import { PegolottiStoreMatchingProgress } from './PegolottiStoreMatchingProgress'
import { PegolottiStoreHistoryCoverage } from './PegolottiOrderHistoryCoverage'
import { PegolottiInventoryObservation } from './PegolottiInventoryObservation'
import { usePegolottiSupplierDirectory } from './use-pegolotti-supplier-directory'
import { usePegolottiStorePreparation } from './use-pegolotti-store-preparation'
import { usePegolottiStoreCatalogueRevision } from './use-pegolotti-store-catalogue-revision'
import { usePegolottiStoreProductDetail } from './use-pegolotti-store-product-detail'
import {
  usePegolottiStoreProductFilters,
  usePegolottiStoreProposalRevision,
  useStoreProductList
} from './use-pegolotti-store-product-filters'
import { useTranslate } from '@/i18n/use-translate'
import { usePegolottiConversationsMode } from '@/app-shell/use-pegolotti-conversations-mode'

type PegolottiApi = NonNullable<Window['api']['pegolotti']>
type Api = Pick<
  PegolottiApi,
  'catalogueProducts' | 'onSupplierChange' | 'basketDraft' | 'saveBasketDraft' | 'supplierDirectory'
> &
  PurchaseHistoryApi &
  Partial<
    Pick<
      PegolottiApi,
      'commercialModules' | 'onBasketDraftChange' | 'supplierDiscovery' | 'supplierRecords'
    >
  >

const emptyProducts = [] as const

export function PegolottiRestaurantStore({
  api,
  focus,
  initialQuery = '',
  initialUnit = 'all',
  stocksAvailable = true,
  discoveryAvailable,
  onOpenChat
}: {
  api: Api
  focus?: PegolottiStoreFocus
  initialQuery?: string
  initialUnit?: StoreUnitFilter
  stocksAvailable?: boolean
  discoveryAvailable?: boolean
  onOpenChat: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const switchingProfile = useAppStore((state) => state.orcaProfileSwitching)
  const activeProfile = switchingProfile ? null : profileId
  const preparation = usePegolottiStorePreparation(api, activeProfile)
  const suppliers = usePegolottiSupplierDirectory(api)
  const { conversations } = usePegolottiConversationsMode()
  const readImage = window.api?.pegolotti?.catalogueProductImage
  const gallery = useMemo(
    () =>
      conversations && readImage
        ? { supplierNames: new Map(suppliers.map(({ id, name }) => [id, name])), readImage }
        : undefined,
    [conversations, readImage, suppliers]
  )
  const [query, setQuery] = useState(initialQuery)
  const [unit, setUnit] = useState(initialUnit)
  const search = query.trim()
  const [selection, select] = useState<{
    id: string
    profileId: string
    preview?: PegolottiStoreProduct
  } | null>(focus ? { id: focus.productId, profileId: focus.profileId } : null)
  const productTrigger = useRef<HTMLButtonElement | null>(null)
  const [creating, setCreating] = useState(false)
  const [linking, setLinking] = useState<PegolottiStoreOfferPickerTarget>(null)
  const [catalogueRevision, refreshCatalogue] = usePegolottiStoreCatalogueRevision(
    api,
    activeProfile
  )
  const proposalRevision = usePegolottiStoreProposalRevision(activeProfile)
  const listRevision = catalogueRevision + proposalRevision
  const allProducts = useStoreProductList(api.restaurantStore, activeProfile, '', listRevision)
  const searchResults = useStoreProductList(
    api.restaurantStore,
    activeProfile,
    search || null,
    listRevision
  )
  const {
    products,
    appliedSearch,
    error: listError
  } = search && searchResults.appliedSearch ? searchResults : allProducts
  const { visibleProducts, filterControls } = usePegolottiStoreProductFilters(products, unit)
  const selectedFocus = focus && selection?.id === focus.productId ? focus : null
  const currentFocus =
    selectedFocus && !switchingProfile && selectedFocus.profileId === profileId
      ? selectedFocus
      : null
  const currentProposal = currentFocus?.proposalUid
    ? { ...currentFocus, proposalUid: currentFocus.proposalUid }
    : null
  const productId = selection && selection.profileId === activeProfile ? selection.id : null
  const detail = usePegolottiStoreProductDetail(
    api.restaurantStore,
    activeProfile,
    productId,
    listRevision
  )
  const current = detail.details
  const purchasedLink =
    current?.offers.find((link) => link.id === current.defaultOfferLinkId) ??
    current?.offers.find((link) => link.kind === 'exact')
  const purchasedOffer = purchasedLink?.offer ?? purchasedLink?.offerWhenLinked ?? null
  const need = usePegolottiStoreNeedDialog(api.restaurantStore, activeProfile, preparation, current)
  const proposals = new Set(current?.proposalUids)
  if (currentProposal) {
    proposals.add(currentProposal.proposalUid)
  }
  const candidate =
    typeof linking === 'object' && linking && 'candidate' in linking ? linking : null

  const openProduct = useCallback(
    (target: PegolottiStoreProduct | string, trigger: HTMLButtonElement): void => {
      if (activeProfile) {
        productTrigger.current = trigger
        const preview =
          typeof target === 'string'
            ? allProducts.products?.find((product) => product.id === target)
            : target
        select({ id: preview?.id ?? String(target), profileId: activeProfile, preview })
      }
    },
    [activeProfile, allProducts.products]
  )

  return (
    <PegolottiPage className="@container/store">
      <PegolottiPageHeader title={t('pegolotti.desktop.21df5abe8b3e', 'My Store')} icon={Package}>
        <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
          <Plus aria-hidden="true" /> {t('pegolotti.desktop.dc820074ffd2', 'New item')}
        </Button>
      </PegolottiPageHeader>
      <PegolottiPageContent className="grid min-w-0 items-start gap-4 @4xl/store:grid-cols-[minmax(0,1fr)_clamp(16rem,25cqw,21rem)]">
        <div className="min-w-0 space-y-3">
          {activeProfile && (
            <PegolottiStoreMatchingProgress
              key={activeProfile}
              profileId={activeProfile}
              onChanged={refreshCatalogue}
              onOpenArticle={openProduct}
            />
          )}
          <PegolottiStoreHistoryCoverage api={api} />
          {selectedFocus && !currentFocus && (
            <p role="status" className="text-sm text-muted-foreground">
              {selectedFocus.proposalUid
                ? t('pegolotti.desktop.424307570fdc', 'This decision belongs to another profile.')
                : t('pegolotti.desktop.54f740dde0b4', 'This item belongs to another profile.')}
            </p>
          )}
          <PegolottiStoreProducts
            products={visibleProducts}
            error={listError}
            query={query}
            appliedSearch={appliedSearch}
            onQueryChange={setQuery}
            unit={unit}
            onUnitChange={setUnit}
            {...filterControls}
            activeId={activeProfile ? productId : null}
            onSelect={openProduct}
            onOpenNeed={need.openNeed}
            quantity={preparation.quantity}
            gallery={gallery}
            agentAction={
              window.api?.pegolotti?.prepareProductsAssistant && (
                <PegolottiAgentButton
                  name="Agent Produits"
                  role="products"
                  prepare={window.api.pegolotti.prepareProductsAssistant}
                  iconOnly
                  onOpened={onOpenChat}
                />
              )
            }
          />
          {activeProfile && (
            <PegolottiProductOrderCaseQueue
              key={activeProfile}
              profileId={activeProfile}
              onExamOpened={onOpenChat}
            />
          )}
        </div>
        <PegolottiStorePreparation
          key={activeProfile}
          products={allProducts.products ?? emptyProducts}
          preparation={preparation}
          onOpenProduct={openProduct}
          onOpenNeed={need.openNeed}
          className="order-first max-h-[min(34dvh,17rem)] @4xl/store:sticky @4xl/store:top-4 @4xl/store:order-last @4xl/store:max-h-[72dvh]"
        />
      </PegolottiPageContent>
      {activeProfile && productId && (
        <PegolottiStoreProductPanel
          key={productId}
          details={current}
          preview={selection?.preview}
          suppliers={suppliers}
          loadFailed={detail.error}
          onRetry={detail.retry}
          onRename={
            current && api.restaurantStore.renameProduct
              ? async (name) => {
                  const renamed = await api.restaurantStore.renameProduct(current.product.id, name)
                  if (useAppStore.getState().activeOrcaProfileId !== activeProfile) {
                    return
                  }
                  detail.update((loaded) =>
                    loaded.product.id === renamed.id ? { ...loaded, product: renamed } : loaded
                  )
                  refreshCatalogue()
                }
              : undefined
          }
          onClose={() => {
            setLinking(null)
            select(null)
          }}
          onCloseAutoFocus={(event) => {
            if (productTrigger.current?.isConnected) {
              event.preventDefault()
              productTrigger.current.focus()
            }
            productTrigger.current = null
          }}
          quantity={
            current && (
              <PegolottiStoreQuantity
                product={current.product}
                state={preparation.quantity}
                onOpen={need.openNeed}
              />
            )
          }
          actions={
            current &&
            discoveryAvailable &&
            api.supplierDiscovery && (
              <PegolottiStoreDiscoveryControls
                api={api.supplierDiscovery}
                profileId={activeProfile}
                productId={current.product.id}
              />
            )
          }
          references={
            current && (
              <>
                {profileId &&
                  !switchingProfile &&
                  Array.from(proposals, (proposalUid) => (
                    <PegolottiStoreProposalReview
                      key={`${profileId}:${proposalUid}`}
                      api={api.restaurantStore}
                      focus={{ profileId, productId: current.product.id, proposalUid }}
                      purchased={purchasedOffer}
                      suppliers={suppliers}
                      refresh={catalogueRevision + proposalRevision}
                      onRejected={() => refreshCatalogue()}
                      onExamine={(offer, proposal, initialRelationship, initialQuantity) =>
                        setLinking({
                          candidate: offer,
                          proposal,
                          initialRelationship,
                          initialQuantity
                        })
                      }
                    />
                  ))}
                <PegolottiStoreReferences
                  api={api}
                  suppliers={suppliers}
                  details={current}
                  profileId={switchingProfile ? undefined : (profileId ?? undefined)}
                  onLink={() => setLinking('new')}
                  onEdit={(existing) => setLinking({ existing })}
                  onUpdated={(updated, action) => {
                    detail.update(() => updated)
                    if (action === 'withdraw') {
                      refreshCatalogue()
                    }
                  }}
                />
                <PegolottiStoreProductAlternatives
                  candidates={current.candidates}
                  suppliers={suppliers}
                  onExamine={({ offer, relationship, quantityPerPack }) =>
                    setLinking({
                      candidate: offer,
                      initialRelationship: relationship,
                      initialQuantity: quantityPerPack
                    })
                  }
                />
              </>
            )
          }
          history={
            current && (
              <PegolottiStorePurchaseHistory
                api={api}
                profileId={activeProfile}
                productId={current.product.id}
                revision={catalogueRevision}
                suppliers={suppliers}
              />
            )
          }
          stock={
            current &&
            stocksAvailable &&
            typeof api.commercialModules?.readInventory === 'function' && (
              <PegolottiInventoryObservation
                key={`${activeProfile}:${current.product.id}`}
                api={api.commercialModules}
                profileId={activeProfile}
                productId={current.product.id}
              />
            )
          }
        >
          {current &&
            linking &&
            (!candidate?.proposal || candidate.proposal.profileId === profileId) && (
              <PegolottiStoreOfferPicker
                suppliers={suppliers}
                api={api}
                product={current.product}
                existing={
                  typeof linking === 'object' && 'existing' in linking
                    ? linking.existing
                    : undefined
                }
                candidate={candidate?.candidate}
                proposal={candidate?.proposal}
                initialRelationship={candidate?.initialRelationship}
                initialQuantity={candidate?.initialQuantity}
                onClose={() => setLinking(null)}
                onLinked={(updated) => {
                  detail.update(() => updated)
                  refreshCatalogue()
                  setLinking(null)
                }}
              />
            )}
        </PegolottiStoreProductPanel>
      )}
      {need.dialog}
      {creating && (
        <PegolottiStoreProductCreate
          api={api.restaurantStore}
          onClose={() => setCreating(false)}
          onCreated={(product) => {
            setCreating(false)
            setQuery('')
            setUnit('all')
            if (activeProfile) {
              select({ id: product.id, profileId: activeProfile, preview: product })
            }
            refreshCatalogue()
          }}
        />
      )}
    </PegolottiPage>
  )
}
