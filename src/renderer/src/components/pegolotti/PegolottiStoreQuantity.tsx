import { Pencil, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { PegolottiStoreProduct } from '../../../../shared/pegolotti-restaurant-store'
import { formatStoreQuantity } from './PegolottiStoreSelect'
import type { usePegolottiStorePreparation } from './use-pegolotti-store-preparation'
import { useTranslate } from '@/i18n/use-translate'

export type PegolottiStoreQuantityState = ReturnType<
  typeof usePegolottiStorePreparation
>['quantity']
export type OpenStoreNeed = (product: PegolottiStoreProduct, trigger: HTMLButtonElement) => void

export function PegolottiStoreQuantity({
  product,
  state,
  onOpen
}: {
  product: PegolottiStoreProduct
  state: PegolottiStoreQuantityState
  onOpen: OpenStoreNeed
}) {
  const t = useTranslate()
  const need = state?.needs.get(product.id)
  return (
    <Button
      type="button"
      variant={need ? 'secondary' : 'outline'}
      size="sm"
      className="transition-colors"
      aria-haspopup="dialog"
      aria-label={
        need
          ? t('pegolotti.desktop.c8ca17d02be6', 'Edit requirement for {{value0}}', {
              value0: product.name
            })
          : t('pegolotti.desktop.eb97a750e920', 'Add {{value0}}', {
              value0: product.name
            })
      }
      disabled={!state || state.disabled}
      onClick={(event) => onOpen(product, event.currentTarget)}
    >
      {need ? (
        <>
          <span className="tabular-nums">{formatStoreQuantity(need.quantity, product.unit)}</span>
          <Pencil aria-hidden="true" className="text-muted-foreground" />
        </>
      ) : (
        <>
          <Plus aria-hidden="true" /> {t('pegolotti.desktop.814230b0b01f', 'Add')}
        </>
      )}
    </Button>
  )
}
