import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { Delete, Minus, Plus } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import type { PegolottiBasketNeed } from '../../../../shared/pegolotti-basket'
import { pegolottiBasketNeedSchema } from '../../../../shared/pegolotti-basket-draft-edit'
import type { PegolottiStoreProductDetails } from '../../../../shared/pegolotti-restaurant-store'
import { formatStoreQuantity, restaurantUnitLabels } from './PegolottiStoreSelect'

import { storePackOptions } from './pegolotti-store-pack-options'

import { useTranslate } from '@/i18n/use-translate'

const keypad = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', 'delete']

const freeQuantity = 'free'

const unitNames = { piece: 'pièces', kg: 'kilogrammes', l: 'litres' }

function roundQuantity(amount: number): number {
  return Math.round(amount * 1000) / 1000
}

function inputQuantity(amount: number): string {
  return String(roundQuantity(amount)).replace('.', ',')
}

export function NeedForm({
  details,
  need,
  beginSave,
  finishSave,
  onClose,
  onSave
}: {
  details: PegolottiStoreProductDetails
  need?: PegolottiBasketNeed
  beginSave: () => boolean
  finishSave: () => void
  onClose: () => void
  onSave: (quantity: number, packQuantity?: number) => Promise<boolean>
}): React.JSX.Element {
  const t = useTranslate()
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
    if (!valid || !beginSave()) {
      return
    }
    setSaving(true)
    await finishPegolottiAction(
      async () => {
        try {
          if (await onSave(total, pack)) {
            onClose()
          } else {
            setFailed(true)
          }
        } catch {
          setFailed(true)
        }
      },
      () => {
        finishSave()
        setSaving(false)
      }
    )
  }

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => void submit(event)}>
      <div className="scrollbar-sleek grid min-h-0 gap-5 overflow-y-auto px-4 py-4 sm:grid-cols-2 sm:gap-6 sm:px-6">
        <div className="min-w-0 space-y-2">
          <h3 id={formatLabel} className="text-sm font-semibold">
            {t('pegolotti.desktop.63757897a339', 'Preferred packaging')}
          </h3>
          {need?.requiredReference && (
            <p className="text-xs text-muted-foreground">
              {t('pegolotti.desktop.4479bcf7b980', 'Required reference ·')}{' '}
              {need.requiredReference.offerName}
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
                  {t('pegolotti.desktop.f737cd9cf7e9', 'Pack of')}{' '}
                  {formatStoreQuantity(quantity, product.unit)}
                </span>
                <span className="text-xs text-muted-foreground">
                  {suppliers.size} {t('pegolotti.desktop.502f3be67f0a', 'supplier')}
                  {suppliers.size === 1 ? '' : 's'}
                </span>
              </RadioGroupItem>
            ))}
            <RadioGroupItem value={freeQuantity} variant="card" className="grid gap-0.5">
              <span className="text-sm font-medium">
                {t('pegolotti.desktop.73e75d4da793', 'Custom quantity')}
              </span>
              <span className="text-xs text-muted-foreground">
                {t('pegolotti.desktop.721a20f11ed3', 'In')} {unitNames[product.unit]}
              </span>
            </RadioGroupItem>
          </RadioGroup>
          {packUnavailable && (
            <p role="alert" className="text-sm text-destructive">
              {t(
                'pegolotti.desktop.2719e82d676b',
                'The saved packaging is no longer available. Choose a format or a custom quantity.'
              )}
            </p>
          )}
        </div>
        <div className="min-w-0 space-y-2 sm:border-l sm:border-border sm:pl-6">
          <label className="block text-sm font-semibold" htmlFor={quantityId}>
            {t('pegolotti.desktop.ec2a72a13af4', 'Quantity')}
          </label>
          <div className="flex items-center gap-1.5 rounded-md border border-border bg-card p-1">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={t('pegolotti.desktop.2122bb254520', 'Decrease quantity')}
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
              aria-label={t('pegolotti.desktop.8c859093e9f7', 'Increase quantity')}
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
                aria-label={
                  key === 'delete'
                    ? t('pegolotti.desktop.f731b18e8b86', 'Clear last digit')
                    : undefined
                }
                onClick={() => pressKey(key)}
              >
                {key === 'delete' ? <Delete aria-hidden="true" /> : key}
              </Button>
            ))}
          </div>
          {wholeUnits && (
            <p className="text-xs text-muted-foreground">
              {t('pegolotti.desktop.5160956a2c42', 'Whole number of')}{' '}
              {pack
                ? t('pegolotti.desktop.0d4bcc68908f', 'packages')
                : t('pegolotti.desktop.b03f2130037c', 'documents')}
              .
            </p>
          )}
          {failed && (
            <p role="alert" className="text-sm text-destructive">
              {t(
                'pegolotti.desktop.337812b68f75',
                'The requirement could not be saved. Try again.'
              )}
            </p>
          )}
        </div>
      </div>
      <DialogFooter className="shrink-0 items-start justify-between gap-2 border-t border-border px-4 py-3 sm:items-center sm:justify-between sm:px-6">
        <div className="min-w-0" aria-live="polite">
          <p className="text-sm text-muted-foreground">
            {t('pegolotti.desktop.2196400aeb6a', 'Total')}{' '}
            <strong className="ml-1 text-base text-foreground tabular-nums">
              {formatStoreQuantity(total || 0, product.unit)}
            </strong>
          </p>
          {pack !== undefined && (
            <p className="text-xs text-muted-foreground">
              {amount || 0} {t('pegolotti.desktop.692f7bcb8624', 'packages ×')}{' '}
              {formatStoreQuantity(pack, product.unit)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>
            {t('pegolotti.desktop.633d548cca29', 'Cancel')}
          </Button>
          <Button type="submit" disabled={!valid || saving}>
            {saving
              ? t('pegolotti.desktop.b538c098e50d', 'Saving…')
              : t('pegolotti.desktop.b070a1f14d71', 'Save requirement')}
          </Button>
        </div>
      </DialogFooter>
    </form>
  )
}
