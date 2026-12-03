import { ArrowRight, Store } from 'lucide-react'
import { useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { PegolottiInvoicePreview } from '@/components/pegolotti/PegolottiInvoicePreview'
import { PegolottiRecords } from '@/components/pegolotti/PegolottiRecords'
import {
  formatPegolottiDateRange,
  formatPegolottiInvoiceTitle
} from '@/components/pegolotti/pegolotti-format'
import { usePegolottiInvoiceOpening } from '@/components/pegolotti/use-pegolotti-invoice-opening'
import { usePegolottiSupplierDirectory } from '@/components/pegolotti/use-pegolotti-supplier-directory'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useAppStore } from '@/store'
import {
  pegolottiSupplierName,
  type PegolottiInvoice,
  type PegolottiLiveSupplierId,
  type PegolottiExplainablePrice
} from '../../../../../shared/pegolotti'
import type { PegolottiSupplierChatResult } from '../../../../../shared/pegolotti-supplier-chat'
import {
  isPegolottiInvoiceReviewable,
  PEGOLOTTI_REVIEW_INVOICE_TOOL
} from '../../../../../shared/pegolotti-invoice-review'
import { requestNativeChatComposerFocus } from '../composer/focus/native-chat-composer-focus-intent'
import { structuredAgentSessionDraftScopeKey } from '../drafts/native-chat-draft-scope'
import {
  appendNativeChatDraftCache,
  readNativeChatDraftCache
} from '../drafts/native-chat-draft-views'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'
import { NativeChatPegolottiCartChangeCard } from './NativeChatPegolottiCartChangeCard'
import { NativeChatPegolottiConnectionCard } from './NativeChatPegolottiConnectionCard'
import { NativeChatPegolottiBasketCard } from './NativeChatPegolottiBasketCard'
import { NativeChatPegolottiPurchasingAccessCard } from './NativeChatPegolottiPurchasingAccessCard'
import { NativeChatPegolottiDelegationCard } from './NativeChatPegolottiDelegationCard'
import { NativeChatPegolottiInvoiceReviewCard } from './NativeChatPegolottiInvoiceReviewCard'
import { NativeChatPegolottiInvoiceImportCard } from './NativeChatPegolottiInvoiceImportCard'
import { NativeChatPegolottiInvoiceRelationCard } from './NativeChatPegolottiInvoiceRelationCard'
import { NativeChatPegolottiInvoiceQueueCard } from './NativeChatPegolottiInvoiceQueueCard'
import { NativeChatPegolottiOrdersCard } from './NativeChatPegolottiOrdersCard'
import { NativeChatPegolottiStocksCard } from './NativeChatPegolottiStocksCard'
import {
  NativeChatPegolottiRecipeCard,
  NativeChatPegolottiRecipeImportCard
} from './NativeChatPegolottiRecipeCard'
import { NativeChatPegolottiTreasuryCard } from './NativeChatPegolottiTreasuryCard'
import { NativeChatPegolottiCommercialContractCard } from './NativeChatPegolottiCommercialContractCard'
import { PegolottiRecipeImportButton } from '@/components/pegolotti/PegolottiRecipeImportButton'
import { NativeChatPegolottiConnectorRequestCard } from './NativeChatPegolottiConnectorRequestCard'
import { NativeChatPegolottiConnectorLifecycleCard } from './NativeChatPegolottiConnectorLifecycleCard'
import { NativeChatPegolottiSignedInstallCard } from './NativeChatPegolottiSignedInstallCard'
import { NativeChatPegolottiPriceHistoryCard } from './NativeChatPegolottiPriceHistoryCard'
import { NativeChatPegolottiPromotionRunCard } from './NativeChatPegolottiPromotionRunCard'
import { NativeChatPegolottiRestaurantMenuCard } from './NativeChatPegolottiRestaurantMenuCard'
import { NativeChatPegolottiRestaurantMenuSource } from './NativeChatPegolottiRestaurantMenuSource'
import { PEGOLOTTI_CHAT_LIST_LIMIT } from './native-chat-pegolotti-supplier-results'
import { useTranslate } from '@/i18n/use-translate'

type SupplierApi = NonNullable<Window['api']['pegolotti']>
function SupplierRecordsCard({
  result,
  supplierId,
  api
}: {
  result: Extract<PegolottiSupplierChatResult, { kind: 'invoices' | 'prices' }>
  supplierId?: PegolottiLiveSupplierId
  api: SupplierApi
}): React.JSX.Element {
  const t = useTranslate()
  const owner = useNativeChatVisualOwner()
  const [showAll, setShowAll] = useState(false)
  const invoiceOpening = usePegolottiInvoiceOpening(api)
  const directory = usePegolottiSupplierDirectory(api)
  const supplierName = supplierId
    ? (result.kind === 'prices' && result.supplierName) ||
      pegolottiSupplierName(supplierId, directory)
    : undefined
  const hasManualImport = result.kind === 'invoices' && result.invoiceImport === 'manual'
  const invoiceFilters = result.kind === 'invoices' ? result.filters : undefined
  const subtitle = [
    formatPegolottiDateRange(invoiceFilters?.from, invoiceFilters?.to),
    result.filters?.query && `« ${result.filters.query} »`
  ]
    .filter(Boolean)
    .join(' · ')
  const availableCount = (result.kind === 'invoices' ? result.invoices : result.prices).length
  const visibleLimit = showAll ? availableCount : PEGOLOTTI_CHAT_LIST_LIMIT
  const prices = result.kind === 'prices' ? result.prices.slice(0, visibleLimit) : []
  const invoices: PegolottiInvoice[] =
    result.kind === 'invoices' && supplierId
      ? result.invoices.slice(0, visibleLimit).map((invoice) => ({ ...invoice, supplierId }))
      : []
  const preview = invoiceOpening.invoicePreview
  const selectedInvoice = preview && invoices.find(({ id }) => id === preview.id)

  function prepareQuestion(draft: string): void {
    if (!owner?.tabId) {
      return
    }
    const scope = structuredAgentSessionDraftScopeKey(owner.sessionId)
    if (!readNativeChatDraftCache(scope).includes(draft)) {
      appendNativeChatDraftCache(scope, draft)
    }
    requestNativeChatComposerFocus(owner.tabId, { revealDraft: true })
  }

  function explainVariation(price: PegolottiExplainablePrice): void {
    if ('document' in price) {
      return
    }
    prepareQuestion(
      `Explique la variation du prix chez ${pegolottiSupplierName(price.supplierId, directory)} pour la référence ${price.reference} relevée le ${price.observedAt}. Vérifie les relevés comparables et indique ce que les données permettent de conclure.`
    )
  }

  function inspectInvoice(invoice: PegolottiInvoice): void {
    if (isPegolottiInvoiceReviewable(invoice.analysisStatus)) {
      prepareQuestion(
        `Relis le PDF de cette facture avec ${PEGOLOTTI_REVIEW_INVOICE_TOOL} (fournisseur=${supplierId}, facture=${invoice.id}). Cite les pages et les lignes attestées et indique les éléments qui demandent vérification.`
      )
      return
    }
    const date = invoice.issuedOn ? ` du ${invoice.issuedOn}` : ''
    const title = invoice.number
      ? `n° ${invoice.number}`
      : `« ${formatPegolottiInvoiceTitle(invoice)} »`
    prepareQuestion(
      `Vérifie la facture ${supplierName ?? pegolottiSupplierName(invoice.supplierId, directory)} ${title}${date} à partir du texte du PDF original. Indique les informations que tu peux confirmer et les pages correspondantes.`
    )
  }

  return (
    <div className="space-y-2">
      <PegolottiRecords
        suppliers={
          supplierId && supplierName ? [{ id: supplierId, name: supplierName }] : directory
        }
        prices={prices}
        invoices={invoices}
        openingInvoice={invoiceOpening.openingInvoice}
        invoiceError={invoiceOpening.invoiceError}
        openInvoice={(id, page) => void invoiceOpening.openInvoice(id, 'invoice', page, supplierId)}
        view={result.kind}
        layout="widget"
        resultSubtitle={subtitle}
        resultTotal={result.total}
        priceAssistant={owner?.tabId ? { open: explainVariation } : undefined}
        onInspectInvoice={owner?.tabId ? inspectInvoice : undefined}
      />
      {result.kind === 'invoices' && (
        <PegolottiInvoicePreview
          invoice={selectedInvoice ? preview : null}
          title={
            selectedInvoice
              ? formatPegolottiInvoiceTitle(selectedInvoice)
              : t('pegolotti.suppliers.2063a399ddc0', 'Invoice PDF')
          }
          api={api}
          onClose={invoiceOpening.closeInvoicePreview}
          onRestoreFocus={invoiceOpening.restoreInvoiceFocus}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {availableCount > PEGOLOTTI_CHAT_LIST_LIMIT && (
          <Button
            size="xs"
            variant="outline"
            aria-expanded={showAll}
            onClick={() => setShowAll((expanded) => !expanded)}
          >
            {showAll
              ? t('pegolotti.suppliers.56135d6b6c7a', 'Show less')
              : t('pegolotti.suppliers.ca087c517fad', 'Show {{value0}} {{value1}}', {
                  value0: availableCount,
                  value1: result.kind === 'invoices' ? 'factures' : 'prix'
                })}
          </Button>
        )}
        {(result.total > 0 || hasManualImport) && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              requestPegolottiNavigation({
                destination: result.kind,
                supplierId,
                filters: result.filters
              })
            }
          >
            {hasManualImport && result.total === 0
              ? t('pegolotti.suppliers.48889fe28bfc', 'Import PDFs into Invoices')
              : result.kind === 'invoices'
                ? t('pegolotti.suppliers.9ced89e235e1', 'Open Invoices')
                : t('pegolotti.suppliers.c78e0bccf7e1', 'Open Price Tracking')}
            <ArrowRight aria-hidden="true" />
          </Button>
        )}
      </div>
    </div>
  )
}

function ProductCard({
  result
}: {
  result: Extract<PegolottiSupplierChatResult, { kind: 'catalogue-product' | 'store-product' }>
}): React.JSX.Element {
  const t = useTranslate()
  const owner = useNativeChatVisualOwner()
  const isCurrent = useAppStore(
    ({ activeOrcaProfileId, orcaProfileSwitching }) =>
      activeOrcaProfileId === result.profileId && !orcaProfileSwitching
  )
  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardContent className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <Store aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <p className="min-w-0 wrap-anywhere text-sm font-medium">{result.label}</p>
        </div>
        {isCurrent && owner?.target.kind === 'local' && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()
              if (activeOrcaProfileId === result.profileId && !orcaProfileSwitching) {
                requestPegolottiNavigation(
                  result.kind === 'store-product'
                    ? {
                        destination: 'store',
                        focus: { profileId: result.profileId, productId: result.productId }
                      }
                    : {
                        destination: 'catalogue',
                        supplierId: result.supplierId,
                        productId: result.productId
                      }
                )
              }
            }}
          >
            {t('pegolotti.suppliers.4db15e13296a', 'Open sheet')} <ArrowRight aria-hidden="true" />
          </Button>
        )}
      </CardContent>
    </Card>
  )
}

function RecipeFilePickerCard({ profileId }: { profileId: string }): React.JSX.Element | null {
  const owner = useNativeChatVisualOwner()
  const current = useAppStore(
    (state) => state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  )
  const api = window.api?.pegolotti?.recipeArchive
  if (!current || owner?.target.kind !== 'local' || !api?.stageImport) {
    return null
  }
  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardContent className="px-4 py-3">
        <PegolottiRecipeImportButton api={api} profileId={profileId} />
      </CardContent>
    </Card>
  )
}

export function NativeChatPegolottiSupplierCard({
  result
}: {
  result: PegolottiSupplierChatResult
}): React.JSX.Element | null {
  const api = window.api?.pegolotti
  if (!api || result.kind === 'assistant-view') {
    return null
  }
  if (result.kind === 'basket-receipt' || result.kind === 'basket-draft-change') {
    return <NativeChatPegolottiBasketCard result={result} api={api} />
  }
  if (result.kind === 'basket-supplier-access') {
    return <NativeChatPegolottiPurchasingAccessCard proposal={result} api={api} />
  }
  if (result.kind === 'catalogue-product' || result.kind === 'store-product') {
    return <ProductCard result={result} />
  }
  if (result.kind === 'recipe-detail') {
    return <NativeChatPegolottiRecipeCard result={result} />
  }
  if (result.kind === 'recipe-import') {
    return <NativeChatPegolottiRecipeImportCard result={result} />
  }
  if (result.kind === 'restaurant-menu-import') {
    return <NativeChatPegolottiRestaurantMenuCard result={result} />
  }
  if (result.kind === 'restaurant-menu-source') {
    return <NativeChatPegolottiRestaurantMenuSource result={result} />
  }
  if (result.kind === 'recipe-file-picker') {
    return <RecipeFilePickerCard profileId={result.profileId} />
  }
  if (
    result.kind === 'invoice-delegation' ||
    result.kind === 'order-delegation' ||
    result.kind === 'catalogue-delegation' ||
    result.kind === 'basket-delegation' ||
    result.kind === 'stock-delegation'
  ) {
    return <NativeChatPegolottiDelegationCard result={result} />
  }
  if (result.kind === 'invoice-review') {
    return <NativeChatPegolottiInvoiceReviewCard review={result} api={api} />
  }
  if (result.kind === 'invoice-chat-import') {
    return api.invoiceChatImport ? (
      <NativeChatPegolottiInvoiceImportCard
        source={result}
        actions={api.invoiceChatImport}
        api={api}
      />
    ) : null
  }
  if (result.kind === 'invoice-relation-proposal') {
    return <NativeChatPegolottiInvoiceRelationCard proposal={result} api={api} />
  }
  if (result.kind === 'invoice-queue') {
    return <NativeChatPegolottiInvoiceQueueCard result={result} api={api} />
  }
  if (result.kind === 'orders') {
    return <NativeChatPegolottiOrdersCard result={result} api={api} />
  }
  if (result.kind === 'stock-item' || result.kind === 'stock-correction-proposal') {
    return <NativeChatPegolottiStocksCard result={result} />
  }
  if (result.kind === 'treasury-budget-proposal') {
    return <NativeChatPegolottiTreasuryCard result={result} />
  }
  if (result.kind === 'commercial-contract-import') {
    return api.importDeclaredCommercialContract ? (
      <NativeChatPegolottiCommercialContractCard
        result={result}
        importContract={api.importDeclaredCommercialContract}
      />
    ) : null
  }
  if (result.kind === 'connector-request') {
    return <NativeChatPegolottiConnectorRequestCard result={result} />
  }
  if (result.kind === 'connector-lifecycle') {
    return <NativeChatPegolottiConnectorLifecycleCard result={result} api={api} />
  }
  if (result.kind === 'signed-install') {
    return <NativeChatPegolottiSignedInstallCard result={result} api={api} />
  }
  if (result.kind === 'price-history' || result.kind === 'document-price-history') {
    return <NativeChatPegolottiPriceHistoryCard result={result} api={api} />
  }
  if (result.kind === 'promotion-run') {
    return <NativeChatPegolottiPromotionRunCard result={result} />
  }
  if (result.kind === 'cart-change') {
    return typeof api.confirmCartChange === 'function' ? (
      <NativeChatPegolottiCartChangeCard result={result} confirm={api.confirmCartChange} />
    ) : null
  }
  if (result.kind === 'connection') {
    return result.supplierId ? (
      <NativeChatPegolottiConnectionCard result={result} supplierId={result.supplierId} api={api} />
    ) : null
  }
  return <SupplierRecordsCard result={result} supplierId={result.supplierId} api={api} />
}
