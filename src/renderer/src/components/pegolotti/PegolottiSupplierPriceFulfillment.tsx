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
import {
  pegolottiPriceFulfillment,
  type PegolottiPriceFulfillment
} from '../../../../shared/pegolotti-basket-preferences'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import { usePegolottiBasketPreferences } from './use-pegolotti-basket-preferences'

function isPegolottiPriceFulfillment(value: string): value is PegolottiPriceFulfillment {
  return value === 'delivery' || value === 'pickup'
}

/** Delivery or pickup price basis for a supplier listing both. */
export function PegolottiPriceFulfillmentSelect({
  value,
  label,
  disabled,
  onChange
}: {
  value: PegolottiPriceFulfillment
  label: string
  disabled: boolean
  onChange: (value: PegolottiPriceFulfillment) => void
}): React.JSX.Element {
  const t = useTranslate()
  const labelId = useId()
  return (
    <div className="space-y-1">
      <Label id={labelId}>{label}</Label>
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          if (isPegolottiPriceFulfillment(next)) {
            onChange(next)
          }
        }}
      >
        <SelectTrigger size="sm" aria-labelledby={labelId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="delivery">
            {t('pegolotti.suppliers.priceFulfillment.delivery', 'Delivery prices')}
          </SelectItem>
          <SelectItem value="pickup">
            {t('pegolotti.suppliers.priceFulfillment.pickup', 'Pickup prices')}
          </SelectItem>
        </SelectContent>
      </Select>
    </div>
  )
}

export function PegolottiSupplierPriceFulfillment({
  profileId,
  supplierId
}: {
  profileId: string
  supplierId: PegolottiLiveSupplierId
}): React.JSX.Element | null {
  const t = useTranslate()
  const { view, saving, failed, save } = usePegolottiBasketPreferences(profileId)
  if (!view?.dualPriceSuppliers.includes(supplierId)) {
    return null
  }
  return (
    <div className="space-y-1">
      <PegolottiPriceFulfillmentSelect
        value={pegolottiPriceFulfillment(view, supplierId)}
        label={t('pegolotti.suppliers.priceFulfillment.label', 'Prices used to prepare orders')}
        disabled={saving}
        onChange={(fulfillment) => save({ supplierId, fulfillment })}
      />
      <p className="text-xs text-muted-foreground">
        {failed
          ? t('pegolotti.suppliers.minimumScope.failed', 'This choice could not be saved.')
          : t(
              'pegolotti.suppliers.priceFulfillment.hint',
              'This supplier shows a delivery price and a pickup price. You can change it for one order when preparing it.'
            )}
      </p>
    </div>
  )
}
