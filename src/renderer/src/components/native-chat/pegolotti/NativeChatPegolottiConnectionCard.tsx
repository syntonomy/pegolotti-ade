import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Store } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { PegolottiSupplierConnection } from '@/components/pegolotti/PegolottiSupplierConnection'
import { formatPegolottiDate } from '@/components/pegolotti/pegolotti-format'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { useMountedRef } from '@/hooks/useMountedRef'
import type { PegolottiLiveSupplierId, PegolottiSupplier } from '../../../../../shared/pegolotti'
import type { PegolottiSupplierChatResult } from '../../../../../shared/pegolotti-supplier-chat'
import { useTranslate } from '@/i18n/use-translate'

type SupplierApi = NonNullable<Window['api']['pegolotti']>
type ConnectionAction = 'connect' | 'checkConnection'
type ConnectionResult = Extract<PegolottiSupplierChatResult, { kind: 'connection' }>

export function NativeChatPegolottiConnectionCard({
  result,
  supplierId,
  api
}: {
  result: ConnectionResult
  supplierId: PegolottiLiveSupplierId
  api: SupplierApi
}): React.JSX.Element {
  const t = useTranslate()
  const [supplier, setSupplier] = useState<PegolottiSupplier | null>(null)
  const [pending, setPending] = useState<ConnectionAction>()
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef(false)
  const refreshId = useRef(0)
  const mounted = useMountedRef()
  const refresh = useCallback(async () => {
    const request = ++refreshId.current
    try {
      const latest = await api.supplierAutomation(supplierId)
      if (mounted.current && request === refreshId.current) {
        setSupplier(latest.supplier)
      }
    } catch {
      // Use the connection state from the conversation until the supplier can be read.
    }
  }, [api, mounted, supplierId])

  useEffect(() => {
    const unsubscribe = api.onSupplierChange((id) => {
      if (id === supplierId) {
        void refresh()
      }
    })
    void refresh()
    return unsubscribe
  }, [api, refresh, supplierId])

  async function runConnectionAction(action: ConnectionAction): Promise<void> {
    if (inFlight.current) {
      return
    }
    inFlight.current = true
    setPending(action)
    setError(null)
    await finishPegolottiAction(
      async () => {
        try {
          await api[action](supplierId)
        } catch {
          if (mounted.current) {
            setError(
              action === 'connect'
                ? `Le portail ${result.supplierName} n’a pas pu être ouvert. Réessayez.`
                : `La connexion ${result.supplierName} n’a pas pu être vérifiée. Réessayez.`
            )
          }
        }
      },
      async () => {
        if (mounted.current) {
          await refresh()
        }
        inFlight.current = false
        if (mounted.current) {
          setPending(undefined)
        }
      }
    )
  }

  const status = supplier?.connectionStatus ?? result.connectionStatus
  const lastSyncedAt = supplier ? supplier.lastSyncedAt : result.lastSyncedAt
  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardHeader className="flex items-center gap-2.5 border-b border-border px-4 py-3 [.border-b]:pb-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
          <Store aria-hidden="true" className="size-4" />
        </span>
        <h2 className="text-sm font-semibold">{result.supplierName}</h2>
      </CardHeader>
      <CardContent className="space-y-3 px-4 py-3">
        <PegolottiSupplierConnection
          supplierName={result.supplierName}
          status={status}
          error={supplier?.connectionError}
          hasCollected={lastSyncedAt !== null}
          firstRunInProgress={supplier?.status === 'running' && lastSyncedAt === null}
          pending={pending}
          onConnect={() => void runConnectionAction('connect')}
          onCheckConnection={() => void runConnectionAction('checkConnection')}
        />
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        {supplier?.error && supplier.error !== supplier.connectionError && (
          <p className="text-xs text-muted-foreground" role="status">
            {supplier.error.slice(0, 250)}
          </p>
        )}
        {lastSyncedAt && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {t('pegolotti.assistants.59c38b8a5566', 'Last collection on')}{' '}
              {formatPegolottiDate(lastSyncedAt)}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="xs"
                variant="ghost"
                onClick={() => requestPegolottiNavigation({ destination: 'invoices', supplierId })}
              >
                {t('pegolotti.assistants.a7ec83237db6', 'View invoices')}
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => requestPegolottiNavigation({ destination: 'prices', supplierId })}
              >
                {t('pegolotti.assistants.9581773b3488', 'View prices')}
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
