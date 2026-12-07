import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useRef, useState } from 'react'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import { pegolottiSupplierName, type PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type { PegolottiBasketCartApplication } from '../../../../shared/pegolotti-basket-carts'
import type { PegolottiBasketResult } from '../../../../shared/pegolotti-basket'
import type { PegolottiSupplierCheckoutResult } from '../../../../shared/pegolotti-catalogue'
import { PegolottiSupplierCheckoutButton } from './PegolottiSupplierCheckoutButton'
import { PegolottiSupplierOrderConditions } from './PegolottiSupplierOrderConditions'
import { usePegolottiPreparedOrderConditions } from './use-pegolotti-prepared-order-conditions'
import { usePegolottiSupplierDirectory } from './use-pegolotti-supplier-directory'
import { useTranslate } from '@/i18n/use-translate'

type Api = NonNullable<Window['api']['pegolotti']>
export type PegolottiPreparedCheckoutApi = Partial<
  Pick<
    Api,
    | 'openSupplierCheckout'
    | 'openSupplierOrderPortal'
    | 'readSupplierCart'
    | 'supplierDirectory'
    | 'onSupplierChange'
  >
>

export function PegolottiPreparedCheckoutActions({
  api,
  application,
  result,
  profileId,
  disabled,
  onBusyChange
}: {
  api: PegolottiPreparedCheckoutApi
  application: PegolottiBasketCartApplication
  result: Extract<PegolottiBasketResult, { suppliers: unknown }>
  profileId: string
  disabled: boolean
  onBusyChange?: (busy: boolean) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const directory = usePegolottiSupplierDirectory(api)
  const mounted = useMountedRef()
  const busy = useRef(false)
  const [opening, setOpening] = useState<PegolottiLiveSupplierId>()
  const readySuppliers = result.suppliers.filter(({ supplierId }) => {
    const planned = result.lines.filter((line) => line.supplierId === supplierId)
    return (
      planned.length > 0 &&
      planned.every(({ supplierProductId }) =>
        application.confirmed.some(
          (item) => item.supplierId === supplierId && item.supplierProductId === supplierProductId
        )
      )
    )
  })
  const carts = usePegolottiPreparedOrderConditions(
    api,
    profileId,
    readySuppliers.map(({ supplierId }) => supplierId)
  )

  async function open(
    supplierId: PegolottiLiveSupplierId
  ): Promise<PegolottiSupplierCheckoutResult> {
    const { readSupplierCart, openSupplierCheckout } = api
    const isCurrent = () => {
      const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()
      return mounted.current && activeOrcaProfileId === profileId && !orcaProfileSwitching
    }
    if (!isCurrent() || busy.current || !readSupplierCart || !openSupplierCheckout) {
      throw new Error(
        t(
          'pegolotti.suppliers.checkout.currentlyUnavailable',
          'The supplier order is currently unavailable.'
        )
      )
    }
    busy.current = true
    setOpening(supplierId)
    onBusyChange?.(true)
    return await finishPegolottiAction(
      async () => {
        const current = await readSupplierCart(supplierId)
        if (!isCurrent() || current.supplierId !== supplierId || !current.proof) {
          throw new Error(
            t(
              'pegolotti.suppliers.checkout.profileNotVerified',
              'The cart could not be verified in this profile.'
            )
          )
        }
        const verified = application.confirmed.filter((item) => item.supplierId === supplierId)
        if (
          !verified.every(({ supplierProductId, packs }) => {
            const lines = current.lines.filter((line) => line.productId === supplierProductId)
            return lines.length === 1 && lines[0]?.quantity === packs
          })
        ) {
          throw new Error(
            t(
              'pegolotti.suppliers.checkout.cartChanged',
              'The supplier cart has changed. Check its contents in the catalogue before continuing.'
            )
          )
        }
        return await openSupplierCheckout({ profileId, supplierId, proof: current.proof })
      },
      () => {
        busy.current = false
        if (mounted.current) {
          setOpening(undefined)
        }
        onBusyChange?.(false)
      }
    )
  }

  if (!readySuppliers.length || !api.openSupplierCheckout || !api.readSupplierCart) {
    return null
  }
  return (
    <ul
      className="space-y-2"
      aria-label={t('pegolotti.desktop.862edfef0cf6', 'Supplier cart payment')}
    >
      {readySuppliers.map(({ supplierId, supplierName }) => {
        const name = supplierName ?? pegolottiSupplierName(supplierId, directory)
        const cart = carts?.get(supplierId)
        const available =
          cart?.checkout || directory.some(({ id, checkout }) => id === supplierId && checkout)
        return (
          <li key={supplierId} className="space-y-2">
            <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
              <span className="py-1 text-xs font-medium wrap-anywhere">{name}</span>
              {available ? (
                <PegolottiSupplierCheckoutButton
                  supplierName={name}
                  open={() => open(supplierId)}
                  reviewCart={cart?.orderConditions?.some((condition) => condition.blocksCheckout)}
                  disabled={disabled || (opening !== undefined && opening !== supplierId)}
                />
              ) : (
                <span className="py-1 text-xs text-muted-foreground">
                  {t('pegolotti.desktop.48500771e489', 'Opening payment is unavailable.')}
                </span>
              )}
            </div>
            <PegolottiSupplierOrderConditions conditions={cart?.orderConditions} />
            {carts?.has(supplierId) && !cart && (
              <p className="text-xs text-muted-foreground">
                {t(
                  'pegolotti.suppliers.orderConditions.verificationFailed',
                  'The cart conditions could not be verified. Read the supplier cart again.'
                )}
              </p>
            )}
          </li>
        )
      })}
    </ul>
  )
}
