import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type {
  PegolottiRecipeArchiveUnit,
  PegolottiRecipeEdit
} from '../../../../shared/pegolotti-recipe-archive'
import { useTranslate } from '@/i18n/use-translate'

type Unit = Exclude<PegolottiRecipeArchiveUnit, 'unknown'>
export type RecipeValue =
  | Pick<Extract<PegolottiRecipeEdit, { kind: 'portions' }>, 'kind' | 'portions'>
  | Pick<
      Extract<PegolottiRecipeEdit, { kind: 'ingredient' }>,
      'kind' | 'ingredientId' | 'quantity' | 'unit'
    >

const units: Readonly<Record<Unit, string>> = { kg: 'kg', g: 'g', l: 'L', ml: 'mL', piece: 'Pièce' }

export function PegolottiRecipeValueEdit({
  value,
  ingredient,
  disabled,
  onSave
}: {
  value: number | null
  ingredient?: { id: string; name: string | null; unit: PegolottiRecipeArchiveUnit }
  disabled: boolean
  onSave: (change: RecipeValue) => Promise<boolean>
}): React.JSX.Element {
  const t = useTranslate()
  const inputId = useId()
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState('')
  const [unit, setUnit] = useState<Unit>()
  const [failed, setFailed] = useState(false)
  const toSave = Number(amount)
  const max = ingredient ? 1_000_000 : 100_000
  const actionable = Number.isFinite(toSave) && toSave > 0 && toSave <= max && (!ingredient || unit)

  if (!open) {
    return (
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={disabled}
        aria-label={
          ingredient?.name
            ? t('pegolotti.menu.0d04769ba8de', 'Edit quantity for {{value0}}', {
                value0: ingredient.name
              })
            : undefined
        }
        onClick={() => {
          setAmount(String(value ?? ''))
          setUnit(ingredient?.unit === 'unknown' ? undefined : ingredient?.unit)
          setFailed(false)
          setOpen(true)
        }}
      >
        {ingredient
          ? value === null
            ? t('pegolotti.menu.256dd1083979', 'Enter quantity')
            : t('pegolotti.menu.b31b51d41a35', 'Edit quantity')
          : t('pegolotti.menu.df00d937de36', 'Edit portions')}
      </Button>
    )
  }

  return (
    <form
      className="space-y-2"
      onSubmit={async (event) => {
        event.preventDefault()
        if (disabled || !actionable) {
          return
        }
        const change: RecipeValue =
          ingredient && unit
            ? { kind: 'ingredient', ingredientId: ingredient.id, quantity: toSave, unit }
            : { kind: 'portions', portions: toSave }
        const saved = await onSave(change)
        setFailed(!saved)
        setOpen(!saved)
      }}
    >
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label htmlFor={inputId}>
            {ingredient
              ? t('pegolotti.menu.04d947fc60d3', 'Quantity in the sheet')
              : t('pegolotti.menu.64d375f61ddf', 'Sheet portions')}
          </Label>
          <Input
            id={inputId}
            required
            type="number"
            step="any"
            max={max}
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            disabled={disabled}
            className="h-8 w-28"
          />
        </div>
        {ingredient?.unit === 'unknown' && (
          <div className="space-y-1">
            <Label htmlFor={`${inputId}-unit`}>{t('pegolotti.menu.7cc97d65bc77', 'Unit')}</Label>
            <Select
              value={unit ?? ''}
              onValueChange={(next) => setUnit(next as Unit)}
              disabled={disabled}
            >
              <SelectTrigger id={`${inputId}-unit`} size="sm" className="min-w-24">
                <SelectValue placeholder={t('pegolotti.menu.bfcd4e99e7bb', 'Choose')} />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(units).map(([key, label]) => (
                  <SelectItem key={key} value={key}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <Button type="submit" size="sm" disabled={disabled || !actionable}>
          {t('pegolotti.menu.ebf867e572f8', 'Confirm')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={() => setOpen(false)}
        >
          {t('pegolotti.menu.ed16599b6b00', 'Cancel')}
        </Button>
      </div>
      {failed && (
        <p role="alert" className="text-muted-foreground">
          {t('pegolotti.menu.208d9a7954e6', 'The value is unavailable. Try again.')}
        </p>
      )}
    </form>
  )
}
