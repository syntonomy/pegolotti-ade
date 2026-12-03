import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { ArrowUpRight } from 'lucide-react'
import { useRef, useState } from 'react'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import { useTranslate } from '@/i18n/use-translate'

type OpenOrderPortal = NonNullable<Window['api']['pegolotti']>['openSupplierOrderPortal']

export function PegolottiSupplierOrderPortalButton({
  open,
  profileId,
  supplierId,
  supplierName,
  disabled
}: {
  open: OpenOrderPortal
  profileId: string
  supplierId: PegolottiLiveSupplierId
  supplierName: string
  disabled?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const opening = useRef(false)
  const mounted = useMountedRef()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()
  const loading = useDeferredPending(pending)

  async function openOrderPortal(): Promise<void> {
    const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()
    if (opening.current || disabled || orcaProfileSwitching || activeOrcaProfileId !== profileId) {
      return
    }
    opening.current = true
    setPending(true)
    setError(undefined)
    await finishPegolottiAction(
      async () => {
        try {
          const result = await open({ profileId, supplierId })
          if (mounted.current && result.status === 'session-required') {
            setError('Reconnecte ce fournisseur depuis Fournisseurs, puis rouvre la commande.')
          }
        } catch {
          if (mounted.current) {
            setError('Impossible d’ouvrir la commande fournisseur. Réessaie.')
          }
        }
      },
      () => {
        opening.current = false
        if (mounted.current) {
          setPending(false)
        }
      }
    )
  }

  return (
    <div className="min-w-0 space-y-1.5">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled || pending}
        aria-busy={pending}
        onClick={() => void openOrderPortal()}
      >
        {loading ? <LoadingSpinner /> : <ArrowUpRight aria-hidden="true" />}
        {t('pegolotti.orders.c3574a158688', 'Open order at')} {supplierName}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
