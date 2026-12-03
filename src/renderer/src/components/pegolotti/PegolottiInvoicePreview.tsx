import { ReceiptText } from 'lucide-react'
import { lazy, Suspense, useContext, useEffect, useMemo, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { useAppStore } from '@/store'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { PortalContainerContext } from '@/components/ui/portal-container-context'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/class-names'
import type { PegolottiInvoice } from '../../../../shared/pegolotti'
import type { PegolottiInvoiceVersionScope } from '../../../../shared/pegolotti-invoice-versions'
import type { PegolottiInvoiceRelationTarget } from '../../../../shared/pegolotti-invoice-relations'
import type { PegolottiInvoiceCorrection } from '../../../../shared/pegolotti-invoice-correction'
import {
  PegolottiInvoiceRelations,
  type InvoiceRelationsApi,
  type PegolottiInvoiceRelationPlan
} from './PegolottiInvoiceRelations'
import { PegolottiInvoiceReviewEvidence } from './PegolottiInvoiceReviewEvidence'
import { PegolottiInvoiceAssistedReading } from './PegolottiInvoiceAssistedReading'
import { PegolottiInvoiceProductProcessing } from './PegolottiInvoiceProductProcessing'
import { PegolottiInvoiceOrderDecision } from './PegolottiInvoiceOrderDecision'
import { PegolottiAgentButton } from './PegolottiAgentButton'
import { PegolottiInvoiceVersionControls } from './PegolottiInvoiceVersionControls'
import { PegolottiBusinessWorkspace } from './pegolotti-business-workspace'
import type { OpenedPegolottiInvoice } from './use-pegolotti-invoice-opening'
import {
  usePegolottiInvoiceVersions,
  type InvoiceVersionsApi
} from './use-pegolotti-invoice-versions'
import { useTranslate } from '@/i18n/use-translate'

const PdfViewer = lazy(() => import('../editor/pdf/PdfViewer'))

type ReadReconstructedOrderId = (scope: PegolottiInvoiceVersionScope) => Promise<string | null>

type InvoiceApi = InvoiceVersionsApi &
  Partial<
    InvoiceRelationsApi &
      Pick<NonNullable<Window['api']['pegolotti']>, 'confirmInvoiceCorrection' | 'readInvoicePdf'>
  >

export function PegolottiInvoicePreview({
  invoice,
  document,
  relationPlan,
  title,
  api,
  readReconstructedOrderId,
  onClose,
  onOpenChat,
  onRestoreFocus
}: {
  invoice: OpenedPegolottiInvoice | null
  document?: PegolottiInvoice
  relationPlan?: PegolottiInvoiceRelationPlan
  title: string
  api: InvoiceApi
  readReconstructedOrderId?: ReadReconstructedOrderId
  onClose: () => void
  onOpenChat?: () => void
  onRestoreFocus: () => void
}): React.JSX.Element {
  const container = useContext(PegolottiBusinessWorkspace)?.assistantDetailContainer
  return (
    <PortalContainerContext.Provider value={container ?? undefined}>
      <Sheet open={invoice !== null} modal={!container} onOpenChange={(open) => !open && onClose()}>
        <SheetContent
          aria-describedby={undefined}
          className={cn(
            'w-full sm:max-w-4xl',
            container && 'absolute inset-0 bg-card border-0 shadow-none sm:max-w-none'
          )}
          onOpenAutoFocus={container ? (event) => event.preventDefault() : undefined}
          onInteractOutside={container ? (event) => event.preventDefault() : undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            onRestoreFocus()
          }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="flex items-center gap-2">
              <ReceiptText aria-hidden="true" className="size-4 shrink-0" />
              <span className="min-w-0 truncate">{title}</span>
            </SheetTitle>
          </SheetHeader>
          {invoice && (
            <InvoicePreviewBody
              key={invoice.openingId}
              invoice={invoice}
              document={document}
              relationPlan={relationPlan}
              title={title}
              api={api}
              readReconstructedOrderId={readReconstructedOrderId}
              onOpenProcessing={onClose}
              onOpenChat={container ? undefined : onOpenChat}
            />
          )}
        </SheetContent>
      </Sheet>
    </PortalContainerContext.Provider>
  )
}

function InvoicePreviewBody({
  invoice,
  document,
  relationPlan,
  title,
  api,
  readReconstructedOrderId,
  onOpenProcessing,
  onOpenChat
}: {
  invoice: OpenedPegolottiInvoice
  document?: PegolottiInvoice
  relationPlan?: PegolottiInvoiceRelationPlan
  title: string
  api: InvoiceApi
  readReconstructedOrderId?: ReadReconstructedOrderId
  onOpenProcessing: () => void
  onOpenChat?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [reviewPage, setReviewPage] = useState(invoice.page)
  const [pdfDocument, setPdfDocument] = useState<PDFDocumentProxy | null>(null)
  const [relationPdf, setRelationPdf] = useState<{
    target: PegolottiInvoiceRelationTarget
    content: string
  } | null>(null)
  const versions = usePegolottiInvoiceVersions(invoice.versionScope, api)
  const selected = versions.version?.document
  const filename = (relationPdf?.target.title ?? selected?.number ?? title).replace(/[/\\]/g, '-')
  const relationApi = useMemo(() => {
    const {
      invoiceRelationTargets,
      previewInvoiceRelation,
      confirmInvoiceRelation,
      invoiceDocumentaryNet,
      readInvoicePdf
    } = api
    return invoiceRelationTargets &&
      previewInvoiceRelation &&
      confirmInvoiceRelation &&
      readInvoicePdf
      ? {
          invoiceRelationTargets,
          previewInvoiceRelation,
          confirmInvoiceRelation,
          invoiceDocumentaryNet,
          readInvoicePdf
        }
      : null
  }, [api])
  const scope = invoice.versionScope
  const [orderId, setOrderId] = useState<string | null>(null)
  useEffect(() => {
    if (!scope || !readReconstructedOrderId) {
      return
    }
    let active = true
    void readReconstructedOrderId(scope).then(
      (id) => {
        if (active) {
          setOrderId(id)
        }
      },
      () => {}
    )
    return () => {
      active = false
    }
  }, [scope, readReconstructedOrderId])
  const review = invoice.review
  const { prepareInvoicesAssistant } = window.api?.pegolotti ?? {}
  const readInvoicePdf = api.readInvoicePdf
  const assistedReview =
    scope &&
    review?.status === 'unavailable' &&
    review.diagnostic === 'no-text' &&
    review.pages > 0 &&
    review.supplierId === scope.supplierId &&
    review.invoiceId === scope.invoiceId &&
    !selected &&
    !relationPdf &&
    !versions.opening &&
    !isWebClientLocation()
      ? { source: { ...scope, sourceHash: review.sourceHash }, pages: review.pages }
      : undefined
  const profileId = invoice.versionScope?.profileId
  const confirm = api.confirmInvoiceCorrection
  const onConfirmReview =
    profileId && confirm
      ? (command: PegolottiInvoiceCorrection) => confirm({ ...command, profileId })
      : undefined
  return (
    <>
      {!relationPdf && <PegolottiInvoiceVersionControls versions={versions} />}
      {scope &&
        !selected &&
        !relationPdf &&
        !versions.opening &&
        onOpenChat &&
        prepareInvoicesAssistant &&
        !isWebClientLocation() && (
          <div className="shrink-0 border-b border-border px-4 py-2">
            <PegolottiAgentButton
              name="Demander sur cette facture"
              iconOnly
              prepare={prepareInvoicesAssistant}
              onOpened={() => {
                onOpenProcessing()
                onOpenChat()
              }}
              draft={{
                text: `Peux-tu m’expliquer « ${title} » et me dire ce qui reste à vérifier ?`,
                context: `Consulte la facture exacte avec lire_facture_fournisseur et ${JSON.stringify({ fournisseur: scope.supplierId, id: scope.invoiceId })}. Indique la pièce et ses montants.`
              }}
            />
          </div>
        )}
      {relationPdf && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-2">
          <p className="text-sm">
            {t('pegolotti.invoices.a21f9d00758f', 'Linked document ·')} {relationPdf.target.title}
          </p>
          <Button variant="outline" size="sm" onClick={() => setRelationPdf(null)}>
            {t('pegolotti.invoices.33c783767f27', 'Back to open PDF')}
          </Button>
        </div>
      )}
      {scope && orderId && !selected && !versions.opening && !relationPdf && (
        <div className="shrink-0 border-b border-border px-4 py-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              const state = useAppStore.getState()
              if (
                scope.profileId === state.activeOrcaProfileId &&
                !state.orcaProfileSwitching &&
                requestPegolottiNavigation({
                  destination: 'orders',
                  supplierId: scope.supplierId,
                  orderFocus: { id: orderId, profileId: scope.profileId }
                })
              ) {
                onOpenProcessing()
              }
            }}
          >
            {t('pegolotti.invoices.6310c91af734', 'View reconstructed order')}
          </Button>
        </div>
      )}
      {scope &&
        scope.supplierId === 'halal-food-service' &&
        !selected &&
        !relationPdf &&
        !versions.opening &&
        !isWebClientLocation() && (
          <PegolottiInvoiceOrderDecision
            scope={{ ...scope, supplierId: scope.supplierId }}
            onOpenOrder={onOpenProcessing}
          />
        )}
      {scope &&
        !selected &&
        !versions.opening &&
        (relationPlan ||
          document?.analysisStatus === 'complete' ||
          document?.analysisStatus === 'partial') &&
        relationApi && (
          <PegolottiInvoiceRelations
            scope={scope}
            documentState={document?.documentState}
            api={relationApi}
            prefill={relationPlan}
            onViewTarget={async (target, hash) => {
              const content = await relationApi.readInvoicePdf(target.id, {
                ...scope,
                invoiceId: target.id,
                sourceHash: hash
              })
              setRelationPdf({ target, content })
            }}
          />
        )}
      {invoice.review && (
        <div
          hidden={Boolean(selected) || Boolean(relationPdf) || versions.opening}
          className="scrollbar-sleek max-h-[35vh] shrink-0 overflow-auto border-b border-border px-5 py-3"
        >
          <PegolottiInvoiceReviewEvidence
            review={invoice.review}
            onOpenPage={setReviewPage}
            onConfirm={onConfirmReview}
          />
          {assistedReview &&
            readInvoicePdf &&
            prepareInvoicesAssistant &&
            pdfDocument &&
            pdfDocument.numPages === assistedReview.pages && (
              <PegolottiInvoiceAssistedReading
                source={assistedReview.source}
                content={invoice.content}
                pdf={pdfDocument}
                title={title}
                api={{ readInvoicePdf, prepareInvoicesAssistant }}
                onOpened={onOpenProcessing}
              />
            )}
        </div>
      )}
      {scope &&
        !selected &&
        !versions.opening &&
        !relationPdf &&
        (document?.analysisStatus === 'complete' || document?.analysisStatus === 'partial') && (
          <PegolottiInvoiceProductProcessing
            supplierId={scope.supplierId}
            document={{ kind: 'invoice', id: scope.invoiceId }}
            onOpened={onOpenProcessing}
          />
        )}
      <div className="min-h-0 flex-1">
        <Suspense
          fallback={
            <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground" role="status">
              <LoadingSpinner /> {t('pegolotti.invoices.32dab03b5736', 'Loading PDF…')}
            </p>
          }
        >
          <PdfViewer
            key={relationPdf?.target.id ?? selected?.id ?? 'original'}
            content={relationPdf?.content ?? versions.version?.content ?? invoice.content}
            initialPage={selected || relationPdf ? undefined : reviewPage}
            onDocumentChange={
              assistedReview && readInvoicePdf && prepareInvoicesAssistant
                ? setPdfDocument
                : undefined
            }
            filePath={filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`}
          />
        </Suspense>
      </div>
    </>
  )
}
