import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useRef, useState } from 'react'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import type {
  PegolottiConnectionStatus,
  PegolottiLiveSupplierId
} from '../../../../shared/pegolotti'
import type { PegolottiSupplierPortalBusy } from '../../../../shared/pegolotti-supplier-collection-activity'

type Api = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'supplierAutomation' | 'onSupplierChange' | 'connect'
>

export function usePegolottiSupplierConnection(
  supplierId?: PegolottiLiveSupplierId,
  suppliedApi?: Api
): {
  status: PegolottiConnectionStatus | null
  supplierName?: string
  portalBusy?: PegolottiSupplierPortalBusy
  connecting: boolean
  connectionRevision: number | null
  connect: () => Promise<void>
} {
  const api = suppliedApi ?? window.api?.pegolotti
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const switching = useAppStore((state) => state.orcaProfileSwitching)
  const mounted = useMountedRef()
  const [status, setStatus] = useState<{
    api: Api
    profileId: string
    revision: number
    supplierId: PegolottiLiveSupplierId
    status: PegolottiConnectionStatus
    supplierName?: string
    portalBusy?: PegolottiSupplierPortalBusy
  } | null>(null)
  const [connecting, setConnecting] = useState<{
    api: Api
    profileId: string
    supplierId: string
  } | null>(null)
  const refreshConnection = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (!supplierId || !api || !profileId || switching) {
      return
    }
    let current = true
    let revision = 0
    const isCurrent = () => {
      const state = useAppStore.getState()
      return current && state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
    }
    const refresh = (): void => {
      if (!isCurrent()) {
        return
      }
      const request = (revision += 1)
      setStatus(null)
      void api.supplierAutomation(supplierId).then(
        ({ supplier }) => {
          if (isCurrent() && request === revision) {
            setStatus({
              api,
              profileId,
              revision: request,
              supplierId,
              status: supplier.connectionStatus ?? 'needs_login',
              supplierName: supplier.name,
              portalBusy: supplier.portalBusy
            })
          }
        },
        () => {
          if (isCurrent() && request === revision) {
            setStatus({ api, profileId, revision: request, supplierId, status: 'failed' })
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
  }, [supplierId, api, profileId, switching])
  const connection =
    !switching &&
    status !== null &&
    status.api === api &&
    status.profileId === profileId &&
    status.supplierId === supplierId
      ? status
      : null
  const isConnecting =
    !switching &&
    connecting !== null &&
    connecting.api === api &&
    connecting.profileId === profileId &&
    connecting.supplierId === supplierId
  return {
    status: connection?.status ?? null,
    supplierName: connection?.supplierName,
    portalBusy: connection?.portalBusy,
    connecting: isConnecting,
    connectionRevision: connection?.revision ?? null,
    connect: async () => {
      const refresh = refreshConnection.current
      const state = useAppStore.getState()
      if (
        !supplierId ||
        !api ||
        !profileId ||
        !refresh ||
        isConnecting ||
        connection?.portalBusy ||
        state.orcaProfileSwitching ||
        state.activeOrcaProfileId !== profileId
      ) {
        return
      }
      const operation = { api, profileId, supplierId }
      setConnecting(operation)
      await finishPegolottiAction(
        async () => {
          try {
            await api.connect(supplierId)
            if (refreshConnection.current === refresh) {
              refresh()
            }
          } catch {
            if (refreshConnection.current === refresh) {
              setStatus({
                api,
                profileId,
                revision: connection?.revision ?? 0,
                supplierId,
                status: 'failed'
              })
            }
          }
        },
        () => {
          if (mounted.current) {
            setConnecting((current) => (current === operation ? null : current))
          }
        }
      )
    }
  }
}
