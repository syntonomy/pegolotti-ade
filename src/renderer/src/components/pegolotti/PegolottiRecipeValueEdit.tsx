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
        aria-label={ingredient?.name ? `Modifier la quantité de ${ingredient.name}` : undefined}
        onClick={() => {
          setAmount(String(value ?? ''))
          setUnit(ingredient?.unit === 'unknown' ? undefined : ingredient?.unit)
          setFailed(false)
          setOpen(true)
        }}
      >
        {ingredient
          ? value === null
            ? 'Renseigner la quantité'
            : 'Modifier la quantité'
          : 'Modifier les portions'}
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
            {ingredient ? 'Quantité dans la fiche' : 'Portions de la fiche'}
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
            <Label htmlFor={`${inputId}-unit`}>Unité</Label>
            <Select
              value={unit ?? ''}
              onValueChange={(next) => setUnit(next as Unit)}
              disabled={disabled}
            >
              <SelectTrigger id={`${inputId}-unit`} size="sm" className="min-w-24">
                <SelectValue placeholder="Choisir" />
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
          Confirmer
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={() => setOpen(false)}
        >
          Annuler
        </Button>
      </div>
      {failed && (
        <p role="alert" className="text-muted-foreground">
          La valeur est indisponible. Réessaie.
        </p>
      )}
    </form>
  )
}
