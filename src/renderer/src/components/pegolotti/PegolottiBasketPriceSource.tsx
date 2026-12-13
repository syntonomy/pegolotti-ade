import { useId } from 'react'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { usePegolottiBasketPreferences } from './use-pegolotti-basket-preferences'
import { PegolottiPriceFulfillmentSelect } from './PegolottiSupplierPriceFulfillment'
import { pegolottiSupplierName } from '../../../../shared/pegolotti'
import {
  pegolottiPriceFulfillment,
  type PegolottiOrderFulfillments
} from '../../../../shared/pegolotti-basket-preferences'

export function PegolottiBasketPriceSource({
  profileId,
  disabled,
  fulfillments,
  onFulfillmentsChange
}: {
  profileId: string
  disabled: boolean
  fulfillments: PegolottiOrderFulfillments
  onFulfillmentsChange: (next: PegolottiOrderFulfillments) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const label = useId()
  const hint = useId()
  const { view, saving, failed, save } = usePegolottiBasketPreferences(profileId)
  if (!view) {
    return null
  }
  return (
    <div className="space-y-1">
      <Label id={label}>
        {t('pegolotti.baskets.priceSource.label', 'Prices used to prepare an order')}
      </Label>
      <Select
        value={view.offerPrices}
        disabled={disabled || saving}
        onValueChange={(value) => {
          if (value === 'same-day-catalogue' || value === 'live-reread') {
            save({ offerPrices: value })
          }
        }}
      >
        <SelectTrigger size="sm" aria-labelledby={label} aria-describedby={hint}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="same-day-catalogue">
            {t('pegolotti.baskets.priceSource.sameDay', "Today's catalogue reading")}
          </SelectItem>
          <SelectItem value="live-reread">
            {t('pegolotti.baskets.priceSource.liveReread', 'Live re-read required when preparing')}
          </SelectItem>
        </SelectContent>
      </Select>
      <p id={hint} className="text-xs text-muted-foreground">
        {failed
          ? t('pegolotti.baskets.priceSource.failed', 'This setting could not be saved.')
          : view.offerPrices === 'same-day-catalogue'
            ? t(
                'pegolotti.baskets.priceSource.sameDayHint',
                "Prices collected today count as the day's offer. Each line is marked for a price check in the supplier's cart, and Pegolotti never places the order."
              )
            : t(
                'pegolotti.baskets.priceSource.liveRereadHint',
                'Only references the connector can re-read live are used.'
              )}
      </p>
      {view.dualPriceSuppliers.map((supplierId) => (
        <PegolottiPriceFulfillmentSelect
          key={supplierId}
          value={pegolottiPriceFulfillment(view, supplierId, fulfillments)}
          label={t('pegolotti.baskets.orderFulfillment.label', '{{supplier}} for this order', {
            supplier: pegolottiSupplierName(supplierId)
          })}
          disabled={disabled}
          onChange={(fulfillment) =>
            onFulfillmentsChange({ ...fulfillments, [supplierId]: fulfillment })
          }
        />
      ))}
    </div>
  )
}
