import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  isPegolottiPricePeriod,
  PEGOLOTTI_PRICE_PERIODS,
  type PegolottiPricePeriod
} from '../../../../shared/pegolotti'
import { useTranslate } from '@/i18n/use-translate'

const pricePeriods = PEGOLOTTI_PRICE_PERIODS.map(
  (days) => [String(days), days === 'all' ? 'Toutes les dates' : `${days} jours`] as const
)

export type PegolottiPricePeriodSelection = PegolottiPricePeriod | 'requested'

export function PegolottiPricePeriodToggle({
  value,
  requestedLabel,
  onChange
}: {
  value: PegolottiPricePeriodSelection
  requestedLabel?: string
  onChange: (value: PegolottiPricePeriodSelection) => void
}): React.JSX.Element {
  const t = useTranslate()
  const periods = requestedLabel
    ? [...pricePeriods, ['requested', requestedLabel] as const]
    : pricePeriods
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      value={String(value)}
      aria-label={t('pegolotti.prices.78ffacdc2007', 'Price tracking period')}
      className="max-w-full flex-wrap"
      onValueChange={(selected) => {
        const days = selected === 'all' || selected === 'requested' ? selected : Number(selected)
        if (days === 'requested' || isPegolottiPricePeriod(days)) {
          onChange(days)
        }
      }}
    >
      {periods.map(([value, label]) => (
        <ToggleGroupItem
          key={value}
          value={value}
          className="data-[state=on]:bg-foreground data-[state=on]:text-background"
        >
          {label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
