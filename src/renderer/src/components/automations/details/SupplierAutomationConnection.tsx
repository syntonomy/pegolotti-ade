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

export function SupplierAutomationConnection({
  supplierId,
  promotions = false
}: {
  supplierId: PegolottiLiveSupplierId
  promotions?: boolean
}): React.JSX.Element {
  const api = window.api?.pegolotti
  const { expertMode } = usePegolottiExpertMode()
  const [supplier, setSupplier] = useState<PegolottiSupplier | null>()

  useEffect(() => {
    if (!api) {
      return
    }
    let current = 0
    async function read(): Promise<void> {
      const request = ++current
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
          ? 'Relève les promotions du portail quand Pegolotti est ouvert. Les résultats apparaissent dans Catalogue.'
          : invoiceImport === 'manual'
            ? 'Relève les données du portail. Les factures PDF s’importent manuellement dans Factures.'
            : 'Relève les données disponibles via le connecteur quand Pegolotti est ouvert.'}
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
          Ouvrir les fournisseurs
        </Button>
      )}
    </section>
  )
}
