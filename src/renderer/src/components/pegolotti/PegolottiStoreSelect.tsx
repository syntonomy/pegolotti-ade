import { useId } from 'react'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type { PegolottiStoreUnit } from '../../../../shared/pegolotti-restaurant-store'

export const restaurantUnitLabels: Record<PegolottiStoreUnit, string> = {
  piece: 'pièce',
  kg: 'kg',
  l: 'L'
}

const storeAmount = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 })

export function formatStoreQuantity(amount: number, unit: PegolottiStoreUnit): string {
  const label = unit === 'piece' && amount !== 1 ? 'pièces' : restaurantUnitLabels[unit]
  return `${storeAmount.format(amount)} ${label}`
}

export function PegolottiStoreSelect<Value extends string>({
  label,
  value,
  onChange,
  choices
}: {
  label: string
  value: Value
  onChange: (value: Value) => void
  choices: readonly { id: Value; name: string }[]
}): React.JSX.Element {
  const id = useId()
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={value}
        onValueChange={(next) => {
          const choice = choices.find((item) => item.id === next)
          if (choice) {
            onChange(choice.id)
          }
        }}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" align="start">
          {choices.map((choice) => (
            <SelectItem key={choice.id} value={choice.id}>
              {choice.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
