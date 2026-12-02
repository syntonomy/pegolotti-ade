import { MoveUpRight } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import {
  isPegolottiLiveSupplierId,
  type PegolottiDocumentPriceSource,
  type PegolottiPriceDocument,
  type PegolottiSupplierId
} from '../../../../shared/pegolotti'
import { PegolottiInvoicePdfButton } from './PegolottiInvoicePdfButton'
import type { PegolottiInvoiceActions } from './PegolottiRecordActions'

export function PegolottiPriceDocumentLink({
  source,
  supplierId,
  document,
  openInvoice,
  openingInvoice
}: {
  source: PegolottiDocumentPriceSource
  supplierId: PegolottiSupplierId
  document: PegolottiPriceDocument
} & PegolottiInvoiceActions): React.JSX.Element {
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const current = () => {
    const state = useAppStore.getState()
    return profileId && state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  }

  return (
    <div className="space-y-1 wrap-anywhere">
      <p className="text-xs text-muted-foreground">
        {document.label} · ligne {document.line}
      </p>
      {source === 'invoice' ? (
        <PegolottiInvoicePdfButton
          invoiceId={document.id}
          openingInvoice={openingInvoice}
          accessibilityLabel={`Ouvrir le PDF de la facture ${document.label}${document.page ? ` page ${document.page}` : ''}`}
          label={document.page ? `PDF · page ${document.page}` : 'PDF'}
          onOpenInvoice={(id) => {
            if (current()) {
              openInvoice(id, document.page)
            }
          }}
        />
      ) : (
        <Button
          type="button"
          size="xs"
          variant="outline"
          aria-label={`Ouvrir la commande ${document.label}`}
          onClick={() => {
            if (profileId && current() && isPegolottiLiveSupplierId(supplierId)) {
              requestPegolottiNavigation({
                destination: 'orders',
                supplierId,
                orderFocus: { id: document.id, profileId }
              })
            }
          }}
        >
          Commande <MoveUpRight aria-hidden="true" />
        </Button>
      )}
    </div>
  )
}
