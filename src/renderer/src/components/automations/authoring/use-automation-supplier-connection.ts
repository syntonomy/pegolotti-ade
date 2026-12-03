import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useRef, useState } from 'react'
import type {
  PegolottiConnectionStatus,
  PegolottiLiveSupplierId
} from '../../../../../shared/pegolotti'
import type { PegolottiSupplierPortalBusy } from '../../../../../shared/pegolotti-supplier-collection-activity'

export function useAutomationSupplierConnection(supplierId?: PegolottiLiveSupplierId): {
  status: PegolottiConnectionStatus | null
  supplierName?: string
  portalBusy?: PegolottiSupplierPortalBusy
  connecting: boolean
  connect: () => Promise<void>
} {
  const api = window.api?.pegolotti
  const [status, setStatus] = useState<{
    supplierId: PegolottiLiveSupplierId
    status: PegolottiConnectionStatus
    supplierName?: string
    portalBusy?: PegolottiSupplierPortalBusy
  } | null>(null)
  const [connecting, setConnecting] = useState(false)
  const refreshConnection = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (!supplierId || !api) {
      setStatus(null)
      return
    }
    let current = true
    let revision = 0
    const refresh = (): void => {
      const request = (revision += 1)
      void api.supplierAutomation(supplierId).then(
        ({ supplier }) => {
          if (current && request === revision) {
            setStatus({
              supplierId,
              status: supplier.connectionStatus ?? 'needs_login',
              supplierName: supplier.name,
              portalBusy: supplier.portalBusy
            })
          }
        },
        () => {
          if (current && request === revision) {
            setStatus({ supplierId, status: 'failed' })
          }
        }
      )
    }
    const stop = api.onSupplierChange((id) => {
      if (id === supplierId) {
        refresh()
      }
    })
    refreshConnection.current = refresh
    refresh()
    return () => {
      current = false
      refreshConnection.current = null
      stop()
    }
  }, [supplierId, api])
  const connection = status?.supplierId === supplierId ? status : null
  return {
    status: connection?.status ?? null,
    supplierName: connection?.supplierName,
    portalBusy: connection?.portalBusy,
    connecting,
    connect: async () => {
      const refresh = refreshConnection.current
      if (!supplierId || !api || !refresh || connecting || connection?.portalBusy) {
        return
      }
      setConnecting(true)
      await finishPegolottiAction(
        async () => {
          try {
            await api.connect(supplierId)
            if (refreshConnection.current === refresh) {
              refresh()
            }
          } catch {
            if (refreshConnection.current === refresh) {
              setStatus({ supplierId, status: 'failed' })
            }
          }
        },
        () => {
          setConnecting(false)
        }
      )
    }
  }
}
