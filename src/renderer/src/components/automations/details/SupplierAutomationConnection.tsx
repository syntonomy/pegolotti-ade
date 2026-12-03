import { useEffect, useState } from 'react'
import { Store } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { usePegolottiExpertMode } from '@/app-shell/use-pegolotti-expert-mode'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  pegolottiSupplierName,
  type PegolottiLiveSupplierId,
  type PegolottiSupplier
} from '../../../../../shared/pegolotti'
import { SupplierInvoiceCadence } from './SupplierInvoiceCadence'
import { useTranslate } from '@/i18n/use-translate'

export function SupplierAutomationConnection({
  supplierId,
  promotions = false
}: {
  supplierId: PegolottiLiveSupplierId
  promotions?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const api = window.api?.pegolotti
  const { expertMode } = usePegolottiExpertMode()
  const [supplier, setSupplier] = useState<PegolottiSupplier | null>()

  useEffect(() => {
    if (!api) {
      return
    }
    let current = 0
    async function read(): Promise<void> {
      const request = (current += 1)
      try {
        const snapshot = await api?.supplierAutomation(supplierId)
        if (request === current) {
          setSupplier(snapshot?.supplier ?? null)
        }
      } catch {
        if (request === current) {
          setSupplier(null)
        }
      }
    }
    const unsubscribe = api.onSupplierChange((id) => {
      if (id === supplierId) {
        void read()
      }
    })
    void read()
    return () => {
      current += 1
      unsubscribe()
    }
  }, [api, supplierId])

  const status = supplier?.connectionStatus
  const invoiceImport = supplier?.invoiceImport
  const statusLabel =
    !api || supplier === null
      ? 'Connexion indisponible'
      : supplier === undefined || status === 'checking'
        ? 'Vérification de la connexion…'
        : status === 'connected'
          ? 'Connecté'
          : status === 'awaiting_login'
            ? 'Identification en cours'
            : 'Connexion à vérifier'

  return (
    <section className="space-y-3 rounded-lg border border-border/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <Store aria-hidden="true" className="size-4" />{' '}
          {pegolottiSupplierName(supplierId, supplier ? [supplier] : [])}
        </h3>
        <Badge variant="outline">{statusLabel}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        {promotions
          ? t(
              'pegolotti.suppliers.2cdc3a229726',
              'Collect promotions from the portal while Pegolotti is open. Results appear in Catalogue.'
            )
          : invoiceImport === 'manual'
            ? t(
                'pegolotti.suppliers.3eb8a39f39ab',
                'Collect data from the portal. Import invoice PDFs manually into Invoices.'
              )
            : t(
                'pegolotti.suppliers.1abec439ac01',
                'Collect available data through the connector while Pegolotti is open.'
              )}
      </p>
      {!promotions && api?.invoiceCadence && invoiceImport === 'portal' && (
        <SupplierInvoiceCadence api={api} supplierId={supplierId} expertMode={expertMode} />
      )}
      {api && status !== 'connected' && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => requestPegolottiNavigation({ destination: 'suppliers' })}
        >
          {t('pegolotti.suppliers.24820d0786e2', 'Open suppliers')}
        </Button>
      )}
    </section>
  )
}
