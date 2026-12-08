import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { structuralValuesEqual } from '../../../../shared/collections/structural-value-equality'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type {
  PegolottiCatalogueFilters,
  PegolottiCataloguePage,
  PegolottiCatalogueQuery
} from '../../../../shared/pegolotti-catalogue'

type CatalogueApi = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'catalogueProducts' | 'onSupplierChange'
> &
  Partial<Pick<NonNullable<Window['api']['pegolotti']>, 'importCatalogue'>>

export function catalogueMode(
  filters?: PegolottiCatalogueFilters
): 'catalogue' | 'promotions' | 'history' {
  if (filters?.promotionHistory) {
    return 'history'
  }
  return filters?.promotionOnly ? 'promotions' : 'catalogue'
}

export function usePegolottiCataloguePage(
  api: CatalogueApi,
  supplier: PegolottiLiveSupplierId,
  { query, offset, limit, productId, filters }: PegolottiCatalogueQuery,
  setOffset: (offset: number) => void
) {
  const [page, setPage] = useState<
    (PegolottiCataloguePage & { mode: ReturnType<typeof catalogueMode> }) | null
  >(null)
  const t = useTranslate()
  const mounted = useMountedRef()
  const [starting, setStarting] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let current = true
    let loading = false
    let reloadRequested = false
    let refreshTimer: number | undefined
    const update = async () => {
      if (loading) {
        reloadRequested = true
        return
      }
      loading = true
      await finishPegolottiAction(
        async () => {
          try {
            const next = await api.catalogueProducts(supplier, {
              query,
              offset,
              limit,
              productId,
              filters
            })
            if (current) {
              const lastPage = Math.floor(Math.max(0, next.total - 1) / limit) * limit
              if (offset > lastPage) {
                setOffset(lastPage)
              } else {
                setPage((previous) => ({
                  ...next,
                  mode: catalogueMode(filters),
                  facets: structuralValuesEqual(previous?.facets, next.facets)
                    ? previous?.facets
                    : next.facets
                }))
                setLoadError(false)
              }
            }
          } catch {
            if (current) {
              setLoadError(true)
            }
          }
        },
        () => {
          loading = false
          if (current && reloadRequested) {
            reloadRequested = false
            void update()
          }
        }
      )
    }
    const unsubscribe = api.onSupplierChange((id) => {
      if (id === supplier && refreshTimer === undefined) {
        refreshTimer = window.setTimeout(() => {
          refreshTimer = undefined
          void update()
        }, 140)
      }
    })
    void update()
    return () => {
      current = false
      window.clearTimeout(refreshTimer)
      unsubscribe()
    }
  }, [api, supplier, query, filters, offset, limit, productId, retry, setOffset])

  async function startCatalogue(): Promise<void> {
    const importCatalogue = api.importCatalogue
    if (!importCatalogue) {
      return
    }
    setStarting(true)
    await finishPegolottiAction(
      async () => {
        try {
          const next = await importCatalogue(supplier)
          if (mounted.current) {
            setPage((previous) =>
              previous && (previous.state.updatedAt ?? '') <= (next.updatedAt ?? '')
                ? { ...previous, state: next }
                : previous
            )
          }
        } catch {
          if (mounted.current) {
            toast.error(
              t('pegolotti.catalogue.faa680312a57', "Could not start this supplier's import."),
              { closeButton: true }
            )
          }
        }
      },
      () => {
        if (mounted.current) {
          setStarting(false)
        }
      }
    )
  }

  return {
    page,
    setPage,
    loadError,
    starting,
    startCatalogue,
    retry: () => setRetry((number) => number + 1)
  }
}
