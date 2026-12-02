import { Delete, Minus, Package, Plus } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import type { PegolottiBasketNeed } from '../../../../shared/pegolotti-basket'
import { pegolottiBasketNeedSchema } from '../../../../shared/pegolotti-basket-draft-edit'
import type {
  PegolottiRestaurantStoreApi,
  PegolottiStoreProduct,
  PegolottiStoreProductDetails
} from '../../../../shared/pegolotti-restaurant-store'
import { formatStoreQuantity, restaurantUnitLabels } from './PegolottiStoreSelect'
import type { OpenStoreNeed } from './PegolottiStoreQuantity'
import { storePackOptions } from './pegolotti-store-pack-options'
import type { usePegolottiStorePreparation } from './use-pegolotti-store-preparation'

export function usePegolottiStoreNeedDialog(
  api: Pick<PegolottiRestaurantStoreApi, 'product'>,
  profileId: string | null,
  preparation: ReturnType<typeof usePegolottiStorePreparation>,
  details: PegolottiStoreProductDetails | null
) {
  const [target, setTarget] = useState<{
    product: PegolottiStoreProduct
    trigger: HTMLButtonElement
    profileId: string
  } | null>(null)
  const { quantity, save } = preparation
  const available = Boolean(quantity)
  const openNeed = useCallback<OpenStoreNeed>(
    (product, trigger) => {
      if (profileId && available) {
        setTarget({ product, trigger, profileId })
      }
    },
    [available, profileId]
  )
  const dialog =
    target && target.profileId === profileId && quantity ? (
      <PegolottiStoreNeedDialog
        key={`${target.profileId}:${target.product.id}`}
        product={target.product}
        need={quantity.needs.get(target.product.id)}
        details={details?.product.id === target.product.id ? details : undefined}
        api={api}
        trigger={target.trigger}
        onClose={() => setTarget(null)}
        onSave={(amount, packQuantity) => {
          quantity.onChange(target.product.id, String(amount), target.product.unit, packQuantity)
          return save()
        }}
      />
    ) : null
  return { openNeed, dialog }
}

const keypad = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', 'delete']
const freeQuantity = 'free'
const unitNames = { piece: 'pièces', kg: 'kilogrammes', l: 'litres' }

function roundQuantity(amount: number): number {
  return Math.round(amount * 1000) / 1000
}

function inputQuantity(amount: number): string {
  return String(roundQuantity(amount)).replace('.', ',')
}

type NeedDialogProps = {
  product: PegolottiStoreProduct
  need?: PegolottiBasketNeed
  details?: PegolottiStoreProductDetails
  api: Pick<PegolottiRestaurantStoreApi, 'product'>
  trigger: HTMLButtonElement
  onClose: () => void
  onSave: (quantity: number, packQuantity?: number) => Promise<boolean>
}

export function PegolottiStoreNeedDialog({
  product,
  need,
  details,
  api,
  trigger,
  onClose,
  onSave
}: NeedDialogProps): React.JSX.Element {
  const [loaded, setLoaded] = useState<PegolottiStoreProductDetails | null>()
  const [attempt, setAttempt] = useState(0)
  const pending = useRef(false)
  useEffect(() => {
    if (details) {
      return
    }
    let active = true
    void api.product(product.id).then(
      (result) => active && setLoaded(result),
      () => active && setLoaded(null)
    )
    return () => {
      active = false
    }
  }, [api, attempt, details, product.id])

  const record = details ?? loaded
  return (
    <Dialog open onOpenChange={(open) => !open && !pending.current && onClose()}>
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl"
        onCloseAutoFocus={(event) => {
          if (trigger.isConnected) {
            event.preventDefault()
            trigger.focus()
          }
        }}
      >
        <DialogHeader className="flex shrink-0 flex-row items-center gap-3 space-y-0 border-b border-border px-4 py-4 pr-12 text-left sm:px-6 sm:pr-12">
          <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-muted">
            <Package aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0 space-y-1">
            <DialogDescription>
              {need ? 'Modifier mon besoin' : 'Ajouter à la préparation'}
            </DialogDescription>
            <DialogTitle className="text-xl wrap-anywhere">Besoin pour {product.name}</DialogTitle>
          </div>
        </DialogHeader>
        {record ? (
          <NeedForm
            details={record}
            need={need}
            pending={pending}
            onClose={onClose}
            onSave={onSave}
          />
        ) : (
          <div className="space-y-2 px-4 py-5 sm:px-6">
            {record === null ? (
              <>
                <p role="alert" className="text-sm text-destructive">
                  Les conditionnements n’ont pas pu être chargés.
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setLoaded(undefined)
                    setAttempt((value) => value + 1)
                  }}
                >
                  Réessayer
                </Button>
              </>
            ) : (
              <p role="status" className="text-sm text-muted-foreground">
                Chargement des conditionnements…
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function NeedForm({
  details,
  need,
  pending,
  onClose,
  onSave
}: {
  details: PegolottiStoreProductDetails
  need?: PegolottiBasketNeed
  pending: React.RefObject<boolean>
  onClose: () => void
  onSave: NeedDialogProps['onSave']
}): React.JSX.Element {
  const { product } = details
  const formats = storePackOptions(details, need)
  const initialPack =
    need?.packQuantity ?? (!need && formats.length === 1 ? formats[0][0] : undefined)
  const [mode, setMode] = useState(initialPack === undefined ? freeQuantity : String(initialPack))
  const [raw, setRaw] = useState(
    need
      ? inputQuantity(initialPack ? Math.ceil(need.quantity / initialPack - 1e-9) : need.quantity)
      : '1'
  )
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const replaceDigits = useRef(true)
  const input = useRef<HTMLInputElement>(null)
  const formatLabel = useId()
  const quantityId = useId()
  const pack = mode === freeQuantity ? undefined : Number(mode)
  const wholeUnits = pack !== undefined || product.unit === 'piece'
  const packUnavailable = pack !== undefined && !formats.some(([amount]) => amount === pack)
  const amount = Number(raw.replace(',', '.'))
  const total = roundQuantity(amount * (pack ?? 1))
  const valid =
    !packUnavailable &&
    (!wholeUnits || Number.isInteger(amount)) &&
    pegolottiBasketNeedSchema.shape.quantity.safeParse(total).success
  const step = wholeUnits ? 1 : 0.1
  const unitLabel = pack ? 'colis' : restaurantUnitLabels[product.unit]

  useEffect(() => {
    input.current?.focus()
  }, [])

  function edit(value: string): void {
    if (/^\d{0,5}(?:[,.]\d{0,3})?$/.test(value) && (!wholeUnits || !/[,.]/u.test(value))) {
      replaceDigits.current = false
      setRaw(value)
      setFailed(false)
    }
  }

  function choose(next: string): void {
    replaceDigits.current = true
    setMode(next)
    setRaw(
      next === freeQuantity
        ? inputQuantity(total || 1)
        : String(Math.max(1, Math.ceil(total / Number(next) - 1e-9)))
    )
    setFailed(false)
  }

  function pressKey(key: string): void {
    const previous = replaceDigits.current ? '' : raw
    if (key === 'delete') {
      edit(previous.slice(0, -1))
    } else if (key === ',') {
      edit(`${previous || '0'},`)
    } else {
      edit(previous === '0' ? key : previous + key)
    }
  }

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (!valid || pending.current) {
      return
    }
    pending.current = true
    setSaving(true)
    try {
      if (await onSave(total, pack)) {
        onClose()
      } else {
        setFailed(true)
      }
    } catch {
      setFailed(true)
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => void submit(event)}>
      <div className="scrollbar-sleek grid min-h-0 gap-5 overflow-y-auto px-4 py-4 sm:grid-cols-2 sm:gap-6 sm:px-6">
        <div className="min-w-0 space-y-2">
          <h3 id={formatLabel} className="text-sm font-semibold">
            Conditionnement souhaité
          </h3>
          {need?.requiredReference && (
            <p className="text-xs text-muted-foreground">
              Référence imposée · {need.requiredReference.offerName}
            </p>
          )}
          <RadioGroup
            aria-labelledby={formatLabel}
            value={mode}
            onValueChange={choose}
            disabled={saving}
          >
            {formats.map(([quantity, suppliers]) => (
              <RadioGroupItem
                key={quantity}
                value={String(quantity)}
                variant="card"
                className="grid gap-0.5"
              >
                <span className="text-sm font-medium">
                  Colis de {formatStoreQuantity(quantity, product.unit)}
                </span>
                <span className="text-xs text-muted-foreground">
                  {suppliers.size} fournisseur{suppliers.size === 1 ? '' : 's'}
                </span>
              </RadioGroupItem>
            ))}
            <RadioGroupItem value={freeQuantity} variant="card" className="grid gap-0.5">
              <span className="text-sm font-medium">Quantité libre</span>
              <span className="text-xs text-muted-foreground">En {unitNames[product.unit]}</span>
            </RadioGroupItem>
          </RadioGroup>
          {packUnavailable && (
            <p role="alert" className="text-sm text-destructive">
              Le conditionnement enregistré n’est plus disponible. Choisis un format ou une quantité
              libre.
            </p>
          )}
        </div>
        <div className="min-w-0 space-y-2 sm:border-l sm:border-border sm:pl-6">
          <label className="block text-sm font-semibold" htmlFor={quantityId}>
            Quantité
          </label>
          <div className="flex items-center gap-1.5 rounded-md border border-border bg-card p-1">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Diminuer la quantité"
              disabled={saving || !amount || amount <= step}
              onClick={() => edit(inputQuantity(amount - step))}
            >
              <Minus aria-hidden="true" />
            </Button>
            <Input
              ref={input}
              id={quantityId}
              value={raw}
              inputMode={wholeUnits ? 'numeric' : 'decimal'}
              disabled={saving}
              onFocus={(event) => {
                replaceDigits.current = true
                event.currentTarget.select()
              }}
              onChange={(event) => edit(event.target.value)}
              className="min-w-0 border-0 text-center text-base font-semibold tabular-nums shadow-none"
            />
            <span className="shrink-0 text-xs text-muted-foreground">{unitLabel}</span>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Augmenter la quantité"
              disabled={saving || (amount + step) * (pack ?? 1) > 10000}
              onClick={() => edit(inputQuantity((amount || 0) + step))}
            >
              <Plus aria-hidden="true" />
            </Button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {keypad.map((key) => (
              <Button
                key={key}
                type="button"
                variant="outline"
                className="tabular-nums"
                disabled={saving || (key === ',' && wholeUnits)}
                aria-label={key === 'delete' ? 'Effacer le dernier chiffre' : undefined}
                onClick={() => pressKey(key)}
              >
                {key === 'delete' ? <Delete aria-hidden="true" /> : key}
              </Button>
            ))}
          </div>
          {wholeUnits && (
            <p className="text-xs text-muted-foreground">
              Nombre entier de {pack ? 'colis' : 'pièces'}.
            </p>
          )}
          {failed && (
            <p role="alert" className="text-sm text-destructive">
              Le besoin n’a pas pu être enregistré. Réessaie.
            </p>
          )}
        </div>
      </div>
      <DialogFooter className="shrink-0 items-start justify-between gap-2 border-t border-border px-4 py-3 sm:items-center sm:justify-between sm:px-6">
        <div className="min-w-0" aria-live="polite">
          <p className="text-sm text-muted-foreground">
            Total{' '}
            <strong className="ml-1 text-base text-foreground tabular-nums">
              {formatStoreQuantity(total || 0, product.unit)}
            </strong>
          </p>
          {pack !== undefined && (
            <p className="text-xs text-muted-foreground">
              {amount || 0} colis × {formatStoreQuantity(pack, product.unit)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" disabled={!valid || saving}>
            {saving ? 'Enregistrement…' : 'Enregistrer le besoin'}
          </Button>
        </div>
      </DialogFooter>
    </form>
  )
}
