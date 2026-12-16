import { useEffect, useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { useAppStore } from '@/store'
import type { PegolottiLiveSupplierId } from '../../../../../shared/pegolotti'
import type { PegolottiCataloguePage } from '../../../../../shared/pegolotti-catalogue'
import type { PegolottiSupplierOrderPreview } from '../../../../../shared/pegolotti-supplier-records'
import { usePegolottiCatalogueCart } from '../use-pegolotti-catalogue-cart'
import { PegolottiSupplierHomeView } from './PegolottiSupplierHomeView'

type Api = NonNullable<Window['api']['pegolotti']>

function useCataloguePeek(
  api: Api,
  supplierId: PegolottiLiveSupplierId,
  enabled: boolean
): PegolottiCataloguePage | undefined {
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const [peek, setPeek] = useState<{ key: string; page: PegolottiCataloguePage }>()
  const key = `${profileId}:${supplierId}`
  useEffect(() => {
    if (!enabled || !profileId) {
      return
    }
    let active = true
    const read = (): void => {
      void api.catalogueProducts(supplierId, { query: '', offset: 0, limit: 4 }).then(
        (page) => {
          if (active && useAppStore.getState().activeOrcaProfileId === profileId) {
            setPeek({ key, page })
          }
        },
        () => {}
      )
    }
    read()
    const unsubscribe = api.onSupplierChange?.((id) => {
      if (id === supplierId) {
        read()
      }
    })
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [api, enabled, key, profileId, supplierId])
  return peek?.key === key ? peek.page : undefined
}

export function PegolottiSupplierHome({
  api,
  supplierId,
  hasCatalogue,
  recentOrders,
  orderCount
}: {
  api: Api
  supplierId: PegolottiLiveSupplierId
  hasCatalogue: boolean
  recentOrders: readonly PegolottiSupplierOrderPreview[] | undefined
  orderCount: number
}): React.JSX.Element {
  const basket = usePegolottiCatalogueCart(api, supplierId, hasCatalogue)
  const peek = useCataloguePeek(api, supplierId, hasCatalogue)
  return (
    <PegolottiSupplierHomeView
      cart={
        !basket.enabled
          ? undefined
          : basket.cart
            ? { state: 'read', cart: basket.cart }
            : basket.error
              ? { state: 'failed', reason: basket.error }
              : { state: 'reading' }
      }
      products={peek?.products}
      catalogueTotal={peek?.total ?? 0}
      orders={recentOrders?.slice(0, 3) ?? []}
      orderCount={orderCount}
      readImage={api.catalogueProductImage}
      onOpenCatalogue={() => requestPegolottiNavigation({ destination: 'catalogue', supplierId })}
      onOpenOrders={() => requestPegolottiNavigation({ destination: 'orders', supplierId })}
    />
  )
}
