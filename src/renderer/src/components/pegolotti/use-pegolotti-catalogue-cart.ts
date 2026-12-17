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
import { portalReason, reachPortal } from './pegolotti-supplier-portal-reach'
import {
  forgetLastSupplierCart,
  keepLastSupplierCart,
  lastSupplierCart
} from './pegolotti-last-supplier-cart'
import {
  followAddedCartLines,
  showWantedCartQuantities,
  wantedCartQuantityKey,
  type PegolottiWantedCartQuantities,
  type PegolottiWantedCartQuantity
} from './pegolotti-cart-wanted-quantities'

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
  const [saving, setSaving] = useState(false)
  const [wants, setWants] = useState<PegolottiWantedCartQuantities>(new Map())
  const wanted = useRef(new Map<string, PegolottiWantedCartQuantity>())
  const [error, setError] = useState<string | null>(null)
  const snapshot = useRef<PegolottiSupplierCart | null>(null)
  const busy = useRef(false)
  const generation = useRef(0)
  const connectionActive = useRef(false)
  const mounted = useMountedRef()
  const profileSwitching = useAppStore((state) => state.orcaProfileSwitching)
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const cacheKey = `${profileId}:${supplier}`
  const { status: signedOut, connectionRevision: revision } = connection
  const sendWanted = useRef<() => void>(() => {})
  const keep = useCallback(
    (next: PegolottiSupplierCart) => {
      keepLastSupplierCart(cacheKey, next)
      snapshot.current = next
      setCart(next)
    },
    [cacheKey]
  )

  const begin = useCallback(() => {
    if (!enabled || !connectionActive.current || !mounted.current || busy.current) {
      return null
    }
    const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()
    if (orcaProfileSwitching || !activeOrcaProfileId || activeOrcaProfileId !== profileId) {
      return null
    }
    const request = generation.current
    busy.current = true
    return {
      request,
      isCurrent: () => {
        const current = useAppStore.getState()
        return (
          mounted.current &&
          generation.current === request &&
          !current.orcaProfileSwitching &&
          current.activeOrcaProfileId === activeOrcaProfileId
        )
      }
    }
  }, [enabled, mounted, profileId])

  const run = useCallback(async () => {
    const turn = begin()
    if (!turn) {
      return
    }
    setPending(true)
    setError(null)
    await finishPegolottiAction(
      async () => {
        try {
          const next = await reachPortal(() => api.readSupplierCart(supplier), turn.isCurrent)
          if (turn.isCurrent()) {
            keep(next)
          }
        } catch (failure) {
          if (turn.isCurrent()) {
            setError(
              portalReason(failure) || 'Le panier n’a pas pu être lu. Actualise-le pour réessayer.'
            )
          }
        }
      },
      () => {
        if (generation.current !== turn.request) {
          return
        }
        busy.current = false
        if (mounted.current) {
          setPending(false)
          sendWanted.current()
        }
      }
    )
  }, [api, begin, keep, mounted, supplier])

  // The portal takes one change at a time: the latest quantity asked for each line is sent next.
  const send = useCallback(async () => {
    const turn = wanted.current.size ? begin() : null
    if (!turn) {
      return
    }
    let failed = false
    setSaving(true)
    await finishPegolottiAction(
      async () => {
        try {
          for (;;) {
            const first = wanted.current.entries().next()
            if (first.done) {
              break
            }
            const [key, want] = first.value
            const scopeFingerprint = snapshot.current?.proof?.scopeFingerprint ?? undefined
            const next = await reachPortal(
              () => api.setCatalogueCartQuantity(supplier, { ...want.change, scopeFingerprint }),
              turn.isCurrent
            )
            if (!turn.isCurrent()) {
              return
            }
            if (wanted.current.get(key) === want) {
              wanted.current.delete(key)
            }
            followAddedCartLines(next, wanted.current)
            keep(next)
            setWants(new Map(wanted.current))
          }
        } catch (failure) {
          if (turn.isCurrent()) {
            failed = true
            wanted.current.clear()
            setWants(new Map())
            toast.error(
              portalReason(failure) ||
                translate('pegolotti.catalogue.ec50cf28081b', 'The quantity could not be verified.')
            )
          }
        }
      },
      () => {
        if (generation.current !== turn.request) {
          return
        }
        busy.current = false
        if (mounted.current) {
          setSaving(false)
        }
      }
    )
    if (failed) {
      await run()
    }
  }, [api, begin, keep, mounted, run, supplier])
  useEffect(() => {
    sendWanted.current = () => void send()
  }, [send])

  function setQuantity(change: PegolottiCatalogueCartQuantity, name?: string): void {
    const current = snapshot.current
    if (!enabled || !current) {
      return
    }
    const key = wantedCartQuantityKey(current, change)
    const added = wanted.current.get(key)?.change.productId
    // A line shown before the portal knows it is still addressed by its product.
    wanted.current.set(key, {
      change:
        change.lineId !== undefined && added !== undefined
          ? { productId: added, quantity: change.quantity }
          : change,
      name: name ?? wanted.current.get(key)?.name
    })
    setWants(new Map(wanted.current))
    void send()
  }

  useEffect(() => {
    generation.current += 1
    connectionActive.current = enabled && !profileSwitching
    busy.current = false
    // A cart kept for an account that is no longer signed in must not come back.
    if (available && (signedOut === 'needs_login' || signedOut === 'awaiting_login')) {
      forgetLastSupplierCart(cacheKey)
    }
    snapshot.current = (enabled && lastSupplierCart(cacheKey)) || null
    setCart(snapshot.current)
    setError(null)
    setPending(false)
    setSaving(false)
    wanted.current.clear()
    setWants(new Map())
    setCheckingOut(false)
    if (enabled && !profileSwitching) {
      void run()
    }
    return () => {
      generation.current += 1
      connectionActive.current = false
    }
  }, [enabled, available, signedOut, revision, cacheKey, profileSwitching, run])

  const shown = useMemo(() => cart && showWantedCartQuantities(cart, wants), [cart, wants])
  const linesByProduct = useMemo(() => {
    const linesByProduct = new Map<string, PegolottiSupplierCart['lines']>()
    for (const line of shown?.lines ?? []) {
      const lines = linesByProduct.get(line.productId) ?? []
      lines.push(line)
      linesByProduct.set(line.productId, lines)
    }
    return linesByProduct
  }, [shown])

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
    cart: shown,
    pending,
    saving,
    checkingOut,
    error,
    onRefresh: () => void run(),
    openCheckout,
    onSetQuantity: (change: PegolottiCatalogueCartQuantity) => setQuantity(change),
    forProduct(productId: string, name?: string) {
      const lines = linesByProduct.get(productId) ?? []
      return {
        quantity: lines.reduce((sum, line) => sum + line.quantity, 0),
        disabled:
          !enabled ||
          !cart ||
          checkingOut ||
          profileSwitching ||
          lines.length > 1 ||
          lines.some((line) => line.variantKey != null && line.variantKey !== productId),
        onSetQuantity: (quantity: number) => setQuantity({ productId, quantity }, name)
      }
    }
  }
}
