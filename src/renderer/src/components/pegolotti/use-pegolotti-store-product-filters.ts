import { useEffect, useMemo, useState } from 'react'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type {
  PegolottiRestaurantStoreApi,
  PegolottiStoreProduct
} from '../../../../shared/pegolotti-restaurant-store'
import type { StoreUnitFilter } from './PegolottiStoreProducts'

type ReferenceFilter = 'all' | 'missing' | 'proposals'
const searchDelayMs = 150

export function useStoreProductList(
  api: PegolottiRestaurantStoreApi,
  profileId: string | null,
  query: string | null,
  revision: number
) {
  const [result, setResult] = useState<{
    profileId: string
    query: string
    products: PegolottiStoreProduct[] | null
  }>()
  useEffect(() => {
    if (!profileId || query === null) {
      return
    }
    let active = true
    const load = (): void => {
      void api.listProducts(query).then(
        (products) => active && setResult({ profileId, query, products }),
        () => active && setResult({ profileId, query, products: null })
      )
    }
    const timer = query ? setTimeout(load, searchDelayMs) : undefined
    if (!query) {
      load()
    }
    return () => {
      clearTimeout(timer)
      active = false
    }
  }, [api, profileId, query, revision])
  const current = result?.profileId === profileId ? result : undefined
  return {
    products: current?.products ?? null,
    appliedSearch: current?.query ?? '',
    error: current?.query === query && current?.products === null
  }
}

export function usePegolottiStoreProductFilters(
  products: readonly PegolottiStoreProduct[] | null,
  unit: StoreUnitFilter
) {
  const [filter, setFilter] = useState<ReferenceFilter>('all')
  const { productsByUnit, missingReferences, pendingProposals, proposalsLoaded } = useMemo(() => {
    const productsByUnit =
      unit === 'all' ? products : (products?.filter((product) => product.unit === unit) ?? null)
    return {
      productsByUnit,
      missingReferences: productsByUnit?.filter(
        ({ hasSupplierReference }) => hasSupplierReference === false
      ),
      pendingProposals: productsByUnit?.filter(({ pendingSupplierProposalCount }) =>
        Boolean(pendingSupplierProposalCount)
      ),
      proposalsLoaded:
        products?.length === 0 ||
        products?.some(
          ({ pendingSupplierProposalCount }) => pendingSupplierProposalCount !== undefined
        )
    }
  }, [products, unit])

  const visibleProducts =
    filter === 'missing'
      ? (missingReferences ?? null)
      : filter === 'proposals'
        ? (pendingProposals ?? null)
        : productsByUnit
  return {
    visibleProducts,
    filterControls: {
      missingReferenceCount: missingReferences?.length ?? null,
      onlyMissingReference: filter === 'missing',
      onMissingReferenceChange: (enabled: boolean) => setFilter(enabled ? 'missing' : 'all'),
      pendingProposalCount: proposalsLoaded ? (pendingProposals?.length ?? 0) : null,
      onlyPendingProposals: filter === 'proposals',
      onPendingProposalsChange: (enabled: boolean) => setFilter(enabled ? 'proposals' : 'all')
    }
  }
}

export function usePegolottiStoreProposalRevision(profileId: string | null): number {
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!profileId) {
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = onBotsChanged(
      () => {
        if (timer == null) {
          timer = setTimeout(() => {
            timer = undefined
            setRevision((value) => value + 1)
          }, 250)
        }
      },
      LOCAL_EXECUTION_HOST_ID,
      { kinds: ['items'] }
    )
    return () => {
      clearTimeout(timer)
      unsubscribe()
    }
  }, [profileId])
  return revision
}
