import { SlidersHorizontal, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { PegolottiBasketRequiredReference } from '../../../../shared/pegolotti-basket-draft-edit'
import type { PegolottiStoreProduct } from '../../../../shared/pegolotti-restaurant-store'
import { PegolottiCartQuantityControl } from './PegolottiCartQuantityControl'
import { formatStoreQuantity, restaurantUnitLabels } from './PegolottiStoreSelect'
import { useTranslate } from '@/i18n/use-translate'

export type BasketNeedDraft = {
  productId: string
  quantity: string
  maximum: string
  acceptAlternatives: boolean
  packQuantity?: number
  requiredReference?: PegolottiBasketRequiredReference
  releaseReference?: boolean
}

export function PegolottiBasketNeedRow({
  product,
  need,
  onUpdate,
  onRemove,
  issue,
  editingDisabled = false,
  reviewingReference = false
}: {
  product: PegolottiStoreProduct | undefined
  need: BasketNeedDraft
  onUpdate: (patch: Partial<BasketNeedDraft>) => void
  onRemove: () => void
  issue?: ReactNode
  editingDisabled?: boolean
  reviewingReference?: boolean
}) {
  const t = useTranslate()
  const unit = product && restaurantUnitLabels[product.unit]
  const wholeUnits = product?.unit === 'piece'
  const step = wholeUnits ? 1 : 0.001
  const quantity = Number(need.quantity)
  const name = product?.name ?? 'Article indisponible'

  return (
    <Collapsible asChild defaultOpen={reviewingReference && !editingDisabled}>
      <li className="group space-y-2.5 px-4 py-3">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold wrap-anywhere">{name}</p>
            {unit && <p className="text-xs text-muted-foreground">{unit}</p>}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <PegolottiCartQuantityControl
              label={name}
              groupLabel={`Quantité à acheter pour ${name}`}
              quantity={Number.isFinite(quantity) ? quantity : 0}
              wholeUnits={wholeUnits}
              decimalComma={!wholeUnits}
              minQuantity={step}
              quantityStep={step}
              increment={need.packQuantity ?? (wholeUnits ? 1 : 0.1)}
              initialQuantity={1}
              editableWhenEmpty
              disabled={editingDisabled || !product}
              allowRemove={!reviewingReference}
              onChange={(next) => {
                if (next === 0) {
                  onRemove()
                  return
                }
                onUpdate({
                  quantity: String(next),
                  maximum: String(
                    need.maximum === need.quantity
                      ? next
                      : Math.max(next, Number(need.maximum) || 0)
                  )
                })
              }}
            />
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t('pegolotti.baskets.57f72a15a31e', 'Options for {{value0}}', {
                  value0: name
                })}
              >
                <SlidersHorizontal aria-hidden="true" />
              </Button>
            </CollapsibleTrigger>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t(
                'pegolotti.baskets.7492767a146a',
                'Remove {{value0}} from order preparation',
                { value0: name }
              )}
              disabled={reviewingReference || editingDisabled}
              onClick={onRemove}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
        </div>
        {issue}
        {product && need.packQuantity !== undefined && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
            <p className="text-sm font-medium">
              {t('pegolotti.baskets.bf706cc8f97d', 'Pack of')}{' '}
              {formatStoreQuantity(need.packQuantity, product.unit)}
            </p>
            {!reviewingReference && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={editingDisabled}
                onClick={() => onUpdate({ packQuantity: undefined })}
              >
                {t('pegolotti.baskets.703f2a00d047', 'Switch to custom quantity')}
              </Button>
            )}
          </div>
        )}
        {need.requiredReference && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
            <div>
              <p className="text-sm font-medium">
                {t('pegolotti.baskets.4d790a08209a', 'Required reference ·')}{' '}
                {need.requiredReference.offerName}
              </p>
              <p className="text-xs text-muted-foreground">
                {need.requiredReference.quantityPerPack.toLocaleString('fr-FR')} {unit}{' '}
                {t('pegolotti.baskets.4e208cdebd0f', 'per unit sold')}
              </p>
            </div>
            {!reviewingReference && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => onUpdate({ requiredReference: undefined, releaseReference: true })}
              >
                {t('pegolotti.baskets.32afe01cc169', 'Clear selection')}
              </Button>
            )}
          </div>
        )}
        <CollapsibleContent className="space-y-3 rounded-md bg-muted/40 px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <Label htmlFor={`max-${need.productId}`}>
              {t('pegolotti.baskets.1483a9a9a4db', 'Maximum accepted quantity')}
            </Label>
            <Input
              id={`max-${need.productId}`}
              type="number"
              min={need.quantity || step}
              max={10000}
              step={step}
              required
              disabled={editingDisabled}
              value={need.maximum}
              className="w-24 tabular-nums"
              onChange={(event) => onUpdate({ maximum: event.target.value })}
            />
          </div>
          {!need.requiredReference && (
            <div className="flex min-h-7 items-center gap-2">
              <Checkbox
                id={`alternatives-${need.productId}`}
                checked={need.acceptAlternatives}
                disabled={editingDisabled}
                onCheckedChange={(checked) => onUpdate({ acceptAlternatives: checked === true })}
              />
              <Label htmlFor={`alternatives-${need.productId}`}>
                {t('pegolotti.baskets.a36fd5cd5d09', 'Include approved alternatives')}
              </Label>
            </div>
          )}
        </CollapsibleContent>
      </li>
    </Collapsible>
  )
}
