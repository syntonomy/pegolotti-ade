import { ReceiptText } from 'lucide-react'
import { PegolottiInvoicePreview } from '@/components/pegolotti/PegolottiInvoicePreview'
import { PegolottiInvoiceReviewEvidence } from '@/components/pegolotti/PegolottiInvoiceReviewEvidence'
import { usePegolottiInvoiceOpening } from '@/components/pegolotti/use-pegolotti-invoice-opening'
import type { InvoiceVersionsApi } from '@/components/pegolotti/use-pegolotti-invoice-versions'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { useAppStore } from '@/store'
import type { PegolottiInvoiceReviewChatResult } from '../../../../../shared/pegolotti-supplier-chat'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'

type InvoiceApi = NonNullable<Window['api']['pegolotti']>
type InvoiceReviewCardApi = InvoiceVersionsApi &
  Pick<InvoiceApi, 'readInvoicePdf'> &
  Partial<Pick<InvoiceApi, 'confirmInvoiceCorrection'>>

export function NativeChatPegolottiInvoiceReviewCard({
  review,
  api
}: {
  review: PegolottiInvoiceReviewChatResult
  api: InvoiceReviewCardApi
}): React.JSX.Element | null {
  const owner = useNativeChatVisualOwner()
  const active = useAppStore(
    (state) => state.activeOrcaProfileId === review.profileId && !state.orcaProfileSwitching
  )
  const {
    openInvoice,
    invoicePreview,
    invoiceError,
    openingInvoice,
    closeInvoicePreview,
    restoreInvoiceFocus
  } = usePegolottiInvoiceOpening(api)
  if (review.profileId && !active) {
    return null
  }
  const proof =
    active && owner?.target.kind === 'local' && review.profileId && 'sourceHash' in review
      ? { ...review, profileId: review.profileId }
      : undefined
  const title = ('invoiceNumber' in review && review.invoiceNumber) || 'Facture PDF'
  const openOriginal = (page?: number) => {
    if (proof) {
      void openInvoice(proof.invoiceId, 'invoice', page, proof.supplierId, proof)
    }
  }

  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardHeader className="flex items-center gap-2.5 border-b px-4 py-3">
        <ReceiptText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="text-sm font-semibold wrap-anywhere">{title}</h2>
      </CardHeader>
      <CardContent className="space-y-2.5 px-4 py-3">
        <PegolottiInvoiceReviewEvidence
          review={review}
          onOpenPage={proof ? openOriginal : undefined}
        />
        {!review.profileId && (
          <p className="text-xs text-muted-foreground">
            Relance la relecture depuis Factures pour vérifier le PDF associé.
          </p>
        )}
        {invoiceError && (
          <p role="alert" className="text-xs text-destructive">
            {invoiceError} Relance la relecture depuis Factures.
          </p>
        )}
        {proof && (
          <Button
            size="xs"
            variant="ghost"
            disabled={openingInvoice !== null}
            onClick={() => openOriginal(proof.lines[0]?.page)}
          >
            {review.status === 'proposal' ? 'Vérifier sur le PDF' : 'Ouvrir le PDF'}
          </Button>
        )}
      </CardContent>
      <PegolottiInvoicePreview
        invoice={invoicePreview}
        title={title}
        api={api}
        onClose={closeInvoicePreview}
        onRestoreFocus={restoreInvoiceFocus}
      />
    </Card>
  )
}
