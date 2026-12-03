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

type Api = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'readSupplierCart' | 'setCatalogueCartQuantity' | 'openSupplierCheckout'
>

export function usePegolottiCatalogueCart(
  api: Api,
  supplier: PegolottiLiveSupplierId,
  enabled: boolean
) {
  const [cart, setCart] = useState<PegolottiSupplierCart | null>(null)
  const [pending, setPending] = useState(false)
  const [checkingOut, setCheckingOut] = useState(false)
  const [target, setTarget] = useState<PegolottiCatalogueCartQuantity>()
  const [error, setError] = useState<string | null>(null)
  const snapshot = useRef<PegolottiSupplierCart | null>(null)
  const busy = useRef(false)
  const mounted = useMountedRef()
  const profileSwitching = useAppStore((state) => state.orcaProfileSwitching)

  const run = useCallback(
    async (change?: PegolottiCatalogueCartQuantity) => {
      if (!enabled || busy.current || (change && !snapshot.current)) {
        return
      }
      const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()
      if (orcaProfileSwitching) {
        return
      }
      const isCurrent = () => {
        const current = useAppStore.getState()
        return (
          mounted.current &&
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
          } catch {
            if (isCurrent()) {
              snapshot.current = null
              setCart(null)
              setError(
                change
                  ? 'La quantité n’a pas pu être vérifiée. Actualise le panier avant de réessayer.'
                  : 'Panier indisponible. Vérifie la connexion au fournisseur, puis réessaie.'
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
          busy.current = false
          if (mounted.current) {
            setPending(false)
            setTarget(undefined)
          }
        }
      )
    },
    [api, enabled, mounted, supplier]
  )

  useEffect(() => {
    if (!profileSwitching) {
      void run()
    }
  }, [profileSwitching, run])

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
      busy.current ||
      !activeOrcaProfileId ||
      orcaProfileSwitching ||
      !current?.lines.length ||
      !current.proof
    ) {
      throw new Error('Actualise le panier fournisseur avant de continuer.')
    }
    const proof = current.proof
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
        busy.current = false
        if (mounted.current) {
          setCheckingOut(false)
        }
      }
    )
  }

  return {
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
