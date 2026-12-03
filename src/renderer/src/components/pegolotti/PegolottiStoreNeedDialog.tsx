import { NeedForm } from './PegolottiStoreNeedForm'

import { Package } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'

import type { PegolottiBasketNeed } from '../../../../shared/pegolotti-basket'

import type {
  PegolottiRestaurantStoreApi,
  PegolottiStoreProduct,
  PegolottiStoreProductDetails
} from '../../../../shared/pegolotti-restaurant-store'

import type { OpenStoreNeed } from './PegolottiStoreQuantity'

import type { usePegolottiStorePreparation } from './use-pegolotti-store-preparation'
import { useTranslate } from '@/i18n/use-translate'

export function usePegolottiStoreNeedDialog(
  api: Pick<PegolottiRestaurantStoreApi, 'product'>,
  profileId: string | null,
  preparation: ReturnType<typeof usePegolottiStorePreparation>,
  details: PegolottiStoreProductDetails | null
) {
  const [target, setTarget] = useState<{
    product: PegolottiStoreProduct
    trigger: HTMLButtonElement
    profileId: string
  } | null>(null)
  const { quantity, save } = preparation
  const available = Boolean(quantity)
  const openNeed = useCallback<OpenStoreNeed>(
    (product, trigger) => {
      if (profileId && available) {
        setTarget({ product, trigger, profileId })
      }
    },
    [available, profileId]
  )
  const dialog =
    target && target.profileId === profileId && quantity ? (
      <PegolottiStoreNeedDialog
        key={`${target.profileId}:${target.product.id}`}
        product={target.product}
        need={quantity.needs.get(target.product.id)}
        details={details?.product.id === target.product.id ? details : undefined}
        api={api}
        trigger={target.trigger}
        onClose={() => setTarget(null)}
        onSave={(amount, packQuantity) => {
          quantity.onChange(target.product.id, String(amount), target.product.unit, packQuantity)
          return save()
        }}
      />
    ) : null
  return { openNeed, dialog }
}

type NeedDialogProps = {
  product: PegolottiStoreProduct
  need?: PegolottiBasketNeed
  details?: PegolottiStoreProductDetails
  api: Pick<PegolottiRestaurantStoreApi, 'product'>
  trigger: HTMLButtonElement
  onClose: () => void
  onSave: (quantity: number, packQuantity?: number) => Promise<boolean>
}

export function PegolottiStoreNeedDialog({
  product,
  need,
  details,
  api,
  trigger,
  onClose,
  onSave
}: NeedDialogProps): React.JSX.Element {
  const t = useTranslate()
  const [loaded, setLoaded] = useState<PegolottiStoreProductDetails | null>()
  const [attempt, setAttempt] = useState(0)
  const pending = useRef(false)
  useEffect(() => {
    if (details) {
      return
    }
    let active = true
    void api.product(product.id).then(
      (result) => active && setLoaded(result),
      () => active && setLoaded(null)
    )
    return () => {
      active = false
    }
  }, [api, attempt, details, product.id])

  const record = details ?? loaded
  return (
    <Dialog open onOpenChange={(open) => !open && !pending.current && onClose()}>
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl"
        onCloseAutoFocus={(event) => {
          if (trigger.isConnected) {
            event.preventDefault()
            trigger.focus()
          }
        }}
      >
        <DialogHeader className="flex shrink-0 flex-row items-center gap-3 space-y-0 border-b border-border px-4 py-4 pr-12 text-left sm:px-6 sm:pr-12">
          <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-muted">
            <Package aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0 space-y-1">
            <DialogDescription>
              {need
                ? t('pegolotti.desktop.115c55c19844', 'Edit my requirement')
                : t('pegolotti.desktop.4cadfb259f45', 'Add to order preparation')}
            </DialogDescription>
            <DialogTitle className="wrap-anywhere">
              {t('pegolotti.desktop.f0807d69464c', 'Requirement for')} {product.name}
            </DialogTitle>
          </div>
        </DialogHeader>
        {record ? (
          <NeedForm
            details={record}
            need={need}
            beginSave={() => {
              if (pending.current) {
                return false
              }
              pending.current = true
              return true
            }}
            finishSave={() => {
              pending.current = false
            }}
            onClose={onClose}
            onSave={onSave}
          />
        ) : (
          <div className="space-y-2 px-4 py-5 sm:px-6">
            {record === null ? (
              <>
                <p role="alert" className="text-sm text-destructive">
                  {t('pegolotti.desktop.544af32b7ee6', 'Packaging could not be loaded.')}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setLoaded(undefined)
                    setAttempt((value) => value + 1)
                  }}
                >
                  {t('pegolotti.desktop.caf71a43bf32', 'Retry')}
                </Button>
              </>
            ) : (
              <p role="status" className="text-sm text-muted-foreground">
                {t('pegolotti.desktop.4c671c7a98b2', 'Loading packaging…')}
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
