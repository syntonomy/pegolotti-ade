import { useEffect, useState } from 'react'
import type {
  PegolottiRestaurantStoreApi,
  PegolottiStoreProductDetails
} from '../../../../shared/pegolotti-restaurant-store'

type ProductDetailResult = {
  profileId: string
  productId: string
  details: PegolottiStoreProductDetails | null
  error: boolean
}

export function usePegolottiStoreProductDetail(
  api: Pick<PegolottiRestaurantStoreApi, 'product'>,
  profileId: string | null,
  productId: string | null,
  revision: number
) {
  const [result, setResult] = useState<ProductDetailResult | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!profileId || !productId) {
      return
    }
    let active = true
    void api.product(productId).then(
      (details) => {
        if (active) {
          setResult({ profileId, productId, details, error: details === null })
        }
      },
      () => {
        if (active) {
          setResult((previous) => ({
            profileId,
            productId,
            details:
              previous?.profileId === profileId && previous.productId === productId
                ? previous.details
                : null,
            error: true
          }))
        }
      }
    )
    return () => {
      active = false
    }
  }, [api, attempt, profileId, productId, revision])

  const current = result?.profileId === profileId && result.productId === productId ? result : null

  return {
    details: current?.details ?? null,
    error: current?.error ?? false,
    retry: () => {
      setResult((previous) =>
        previous === current && previous ? { ...previous, error: false } : previous
      )
      setAttempt((value) => value + 1)
    },
    update: (apply: (details: PegolottiStoreProductDetails) => PegolottiStoreProductDetails) => {
      setResult((previous) =>
        previous?.profileId === profileId && previous.productId === productId && previous.details
          ? { ...previous, details: apply(previous.details), error: false }
          : previous
      )
    }
  }
}
