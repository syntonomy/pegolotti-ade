import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type {
  PegolottiCatalogueCartQuantity,
  PegolottiSupplierCart,
  PegolottiSupplierCheckoutResult
} from '../../../../shared/pegolotti-catalogue'
import { translate } from '@/i18n/i18n'
import { usePegolottiSupplierConnection } from './use-pegolotti-supplier-connection'

type Api = Pick<
  NonNullable<Window['api']['pegolotti']>,
  | 'readSupplierCart'
  | 'setCatalogueCartQuantity'
  | 'openSupplierCheckout'
  | 'supplierAutomation'
  | 'onSupplierChange'
  | 'connect'
>

export function usePegolottiCatalogueCart(
  api: Api,
  supplier: PegolottiLiveSupplierId,
  available: boolean
) {
  const connection = usePegolottiSupplierConnection(available ? supplier : undefined, api)
  const enabled = available && connection.status === 'connected'
  const [cart, setCart] = useState<PegolottiSupplierCart | null>(null)
  const [pending, setPending] = useState(false)
  const [checkingOut, setCheckingOut] = useState(false)
  const [target, setTarget] = useState<PegolottiCatalogueCartQuantity>()
  const [error, setError] = useState<string | null>(null)
  const snapshot = useRef<PegolottiSupplierCart | null>(null)
  const busy = useRef(false)
  const generation = useRef(0)
  const connectionActive = useRef(false)
  const mounted = useMountedRef()
  const profileSwitching = useAppStore((state) => state.orcaProfileSwitching)
  const profileId = useAppStore((state) => state.activeOrcaProfileId)

  const run = useCallback(
    async (change?: PegolottiCatalogueCartQuantity) => {
      if (
        !enabled ||
        !connectionActive.current ||
        !mounted.current ||
        busy.current ||
        (change && !snapshot.current)
      ) {
        return
      }
      const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()
      if (orcaProfileSwitching || !activeOrcaProfileId || activeOrcaProfileId !== profileId) {
        return
      }
      const request = generation.current
      const isCurrent = () => {
        const current = useAppStore.getState()
        return (
          mounted.current &&
          generation.current === request &&
          !current.orcaProfileSwitching &&
          current.activeOrcaProfileId === activeOrcaProfileId
        )
      }
      const scopeFingerprint = snapshot.current?.proof?.scopeFingerprint ?? undefined
      busy.current = true
      setPending(true)
      setTarget(change)
      setError(null)
      await finishPegolottiAction(
        async () => {
          try {
            const next = change
              ? await api.setCatalogueCartQuantity(supplier, { ...change, scopeFingerprint })
              : await api.readSupplierCart(supplier)
            if (isCurrent()) {
              snapshot.current = next
              setCart(next)
            }
          } catch (failure) {
            if (isCurrent()) {
              snapshot.current = null
              setCart(null)
              const reason =
                failure instanceof Error
                  ? failure.message
                      .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
                      .trim()
                      .slice(0, 400)
                  : ''
              setError(
                change
                  ? 'La quantité n’a pas pu être vérifiée. Actualise le panier avant de réessayer.'
                  : reason || 'Le panier n’a pas pu être lu. Actualise-le pour réessayer.'
              )
              if (change) {
                toast.error(
                  translate(
                    'pegolotti.catalogue.ec50cf28081b',
                    'The quantity could not be verified.'
                  )
                )
              }
            }
          }
        },
        () => {
          if (generation.current !== request) {
            return
          }
          busy.current = false
          if (mounted.current) {
            setPending(false)
            setTarget(undefined)
          }
        }
      )
    },
    [api, enabled, mounted, supplier, profileId]
  )

  useEffect(() => {
    generation.current += 1
    connectionActive.current = enabled && !profileSwitching
    busy.current = false
    snapshot.current = null
    setCart(null)
    setError(null)
    setPending(false)
    setTarget(undefined)
    setCheckingOut(false)
    if (enabled && !profileSwitching) {
      void run()
    }
    return () => {
      generation.current += 1
      connectionActive.current = false
    }
  }, [enabled, connection.connectionRevision, profileSwitching, run])

  const linesByProduct = useMemo(() => {
    const linesByProduct = new Map<string, PegolottiSupplierCart['lines']>()
    for (const line of cart?.lines ?? []) {
      const lines = linesByProduct.get(line.productId) ?? []
      lines.push(line)
      linesByProduct.set(line.productId, lines)
    }
    return linesByProduct
  }, [cart])
  const pendingLineId =
    target?.lineId ??
    (target?.productId ? linesByProduct.get(target.productId)?.[0]?.id : undefined)

  async function openCheckout(): Promise<PegolottiSupplierCheckoutResult> {
    const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()
    const current = snapshot.current
    if (
      !enabled ||
      !connectionActive.current ||
      !mounted.current ||
      busy.current ||
      !activeOrcaProfileId ||
      activeOrcaProfileId !== profileId ||
      orcaProfileSwitching ||
      !current?.lines.length ||
      !current.proof
    ) {
      throw new Error('Actualise le panier fournisseur avant de continuer.')
    }
    const proof = current.proof
    const request = generation.current
    busy.current = true
    setCheckingOut(true)
    return await finishPegolottiAction(
      async () => {
        return await api.openSupplierCheckout({
          profileId: activeOrcaProfileId,
          supplierId: supplier,
          proof
        })
      },
      () => {
        if (generation.current !== request) {
          return
        }
        busy.current = false
        if (mounted.current) {
          setCheckingOut(false)
        }
      }
    )
  }

  return {
    enabled,
    connectionStatus: connection.status,
    cart,
    pending,
    checkingOut,
    pendingLineId,
    error,
    onRefresh: () => void run(),
    openCheckout,
    onSetQuantity: (change: PegolottiCatalogueCartQuantity) => void run(change),
    forProduct(productId: string) {
      const lines = linesByProduct.get(productId) ?? []
      return {
        quantity: lines.reduce((sum, line) => sum + line.quantity, 0),
        disabled:
          !enabled ||
          !cart ||
          pending ||
          checkingOut ||
          profileSwitching ||
          lines.length > 1 ||
          lines.some((line) => line.variantKey !== undefined && line.variantKey !== productId),
        pending: target?.productId === productId || lines.some((line) => line.id === pendingLineId),
        onSetQuantity: (quantity: number) => void run({ productId, quantity })
      }
    }
  }
}
