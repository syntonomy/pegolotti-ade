import { Pencil, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { PegolottiStoreProduct } from '../../../../shared/pegolotti-restaurant-store'
import { formatStoreQuantity } from './PegolottiStoreSelect'
import type { usePegolottiStorePreparation } from './use-pegolotti-store-preparation'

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
  const need = state?.needs.get(product.id)
  return (
    <Button
      type="button"
      variant={need ? 'secondary' : 'outline'}
      size="sm"
      className="transition-colors"
      aria-haspopup="dialog"
      aria-label={need ? `Modifier le besoin pour ${product.name}` : `Ajouter ${product.name}`}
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
          <Plus aria-hidden="true" /> Ajouter
        </>
      )}
    </Button>
  )
}
