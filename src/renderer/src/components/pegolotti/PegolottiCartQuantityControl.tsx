import { Loader2, Minus, Plus } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  isPegolottiCatalogueQuantityValid,
  PEGOLOTTI_CART_MAX_QUANTITY
} from '../../../../shared/pegolotti-cart-schema'
import { useTranslate } from '@/i18n/use-translate'

type Props = {
  label: string
  quantity: number
  minQuantity?: number | null
  quantityStep?: number | null
  increment?: number
  initialQuantity?: number
  decimalComma?: boolean
  editableWhenEmpty?: boolean
  groupLabel?: string
  wholeUnits?: boolean
  disabled?: boolean
  pending?: boolean
  allowAdd?: boolean
  allowIncrease?: boolean
  allowRemove?: boolean
  addLabel?: string
  addVariant?: 'outline' | 'default'
  onChange: (absoluteQuantity: number) => void
}

export function PegolottiCartQuantityControl({
  label,
  quantity,
  minQuantity,
  quantityStep,
  increment,
  initialQuantity: defaultQuantity,
  decimalComma = false,
  editableWhenEmpty = false,
  groupLabel,
  wholeUnits = false,
  disabled = false,
  pending = false,
  allowAdd = true,
  allowIncrease = true,
  allowRemove = true,
  addLabel = 'Ajouter',
  addVariant = 'outline',
  onChange
}: Props): React.JSX.Element {
  const t = useTranslate()
  const [draft, setDraft] = useState<string | null>(null)
  const resolvedGroupLabel = groupLabel ?? `Quantité dans le panier pour ${label}`
  const locked = disabled || pending
  const step = quantityStep || 1
  const minimum = minQuantity || step
  const initialQuantity = defaultQuantity ?? (wholeUnits ? Math.ceil(minimum) : minimum)

  function isAllowed(next: number): boolean {
    if (next === 0) {
      return allowRemove && quantity > 0
    }
    if (next > quantity && !(quantity ? allowIncrease : allowAdd)) {
      return false
    }
    if (wholeUnits) {
      return isPegolottiCatalogueQuantityValid(next, { minQuantity, quantityStep })
    }
    if (!Number.isFinite(next) || next <= 0 || next > PEGOLOTTI_CART_MAX_QUANTITY) {
      return false
    }
    if (minQuantity != null && next < minQuantity) {
      return false
    }
    const steps = (next - (minQuantity ?? 0)) / step
    return !quantityStep || Math.abs(steps - Math.round(steps)) < 1e-9
  }

  function changeQuantity(next: number): void {
    setDraft(null)
    if (!locked && next !== quantity && isAllowed(next)) {
      onChange(next)
    }
  }

  function keepDraftForStep(event: MouseEvent<HTMLButtonElement>): void {
    if (draft !== null) {
      event.preventDefault()
    }
  }

  if (!quantity && !editableWhenEmpty) {
    return (
      <Button
        type="button"
        variant={addVariant}
        size="sm"
        aria-label={`${addLabel} ${label}`}
        aria-busy={pending || undefined}
        disabled={locked || !isAllowed(initialQuantity)}
        onClick={() => changeQuantity(initialQuantity)}
      >
        {pending ? (
          <Loader2 aria-hidden="true" className="animate-spin" />
        ) : (
          <Plus aria-hidden="true" />
        )}
        {addLabel}
      </Button>
    )
  }

  const draftQuantity = draft?.trim()
    ? Number(decimalComma ? draft.replace(',', '.') : draft)
    : Number.NaN
  const validDraft = isAllowed(draftQuantity)
  const workingQuantity = validDraft && draftQuantity > 0 ? draftQuantity : quantity
  const decreased = Number((workingQuantity - (increment ?? step)).toPrecision(12))
  const previousQuantity = workingQuantity <= minimum ? 0 : Math.max(decreased, minQuantity ?? 0)
  const nextQuantity = workingQuantity
    ? Number((workingQuantity + (increment ?? step)).toPrecision(12))
    : initialQuantity

  return (
    <div
      role="group"
      aria-label={resolvedGroupLabel}
      aria-busy={pending || undefined}
      className="inline-flex h-8 max-w-full shrink-0 items-center rounded-md border border-border bg-background text-foreground"
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t('pegolotti.desktop.e333cd51b820', 'Decrease quantity for {{value0}}', {
          value0: label
        })}
        disabled={locked || !isAllowed(previousQuantity)}
        onMouseDown={keepDraftForStep}
        onClick={() => changeQuantity(previousQuantity)}
      >
        <Minus aria-hidden="true" />
      </Button>
      <Input
        type={decimalComma ? 'text' : 'number'}
        role={decimalComma ? 'spinbutton' : undefined}
        aria-valuemin={decimalComma ? (allowRemove ? 0 : minimum) : undefined}
        aria-valuemax={decimalComma ? PEGOLOTTI_CART_MAX_QUANTITY : undefined}
        aria-valuenow={decimalComma ? (validDraft ? draftQuantity : quantity) : undefined}
        inputMode={wholeUnits ? 'numeric' : 'decimal'}
        aria-label={t('pegolotti.desktop.049e5bb0c4a0', 'Quantity for {{value0}}', {
          value0: label
        })}
        aria-invalid={draft !== null && !validDraft}
        min={allowRemove ? 0 : minimum}
        max={PEGOLOTTI_CART_MAX_QUANTITY}
        step="any"
        disabled={locked}
        className="h-7 w-14 min-w-0 rounded-sm border-0 bg-transparent px-0 text-center tabular-nums shadow-none [appearance:textfield] focus-visible:z-10 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        value={draft ?? (decimalComma ? String(quantity).replace('.', ',') : quantity)}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={() => {
          if (draft !== null) {
            changeQuantity(draftQuantity)
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            event.currentTarget.blur()
          } else if (decimalComma && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
            event.preventDefault()
            changeQuantity(event.key === 'ArrowUp' ? nextQuantity : previousQuantity)
          }
        }}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t('pegolotti.desktop.eb849b1f67c1', 'Increase quantity for {{value0}}', {
          value0: label
        })}
        disabled={locked || !isAllowed(nextQuantity)}
        onMouseDown={keepDraftForStep}
        onClick={() => changeQuantity(nextQuantity)}
      >
        {pending ? (
          <Loader2 aria-hidden="true" className="animate-spin" />
        ) : (
          <Plus aria-hidden="true" />
        )}
      </Button>
    </div>
  )
}
