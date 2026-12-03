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
import { useTranslate } from '@/i18n/use-translate'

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
  const t = useTranslate()
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const current = () => {
    const state = useAppStore.getState()
    return profileId && state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  }

  return (
    <div className="space-y-1 wrap-anywhere">
      <p className="text-xs text-muted-foreground">
        {document.label} {t('pegolotti.prices.ceaad48dcb1e', '· line')} {document.line}
      </p>
      {source === 'invoice' ? (
        <PegolottiInvoicePdfButton
          invoiceId={document.id}
          openingInvoice={openingInvoice}
          accessibilityLabel={t(
            'pegolotti.prices.84097177b6e1',
            'Open invoice PDF {{value0}}{{value1}}',
            { value0: document.label, value1: document.page ? ` page ${document.page}` : '' }
          )}
          label={
            document.page
              ? t('pegolotti.prices.f8b4a9e3e442', 'PDF · page {{value0}}', {
                  value0: document.page
                })
              : t('pegolotti.prices.fd27eedef299', 'PDF')
          }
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
          aria-label={t('pegolotti.prices.1b7a3776e1c3', 'Open order {{value0}}', {
            value0: document.label
          })}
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
          {t('pegolotti.prices.ba135a3fd768', 'Order')} <MoveUpRight aria-hidden="true" />
        </Button>
      )}
    </div>
  )
}
