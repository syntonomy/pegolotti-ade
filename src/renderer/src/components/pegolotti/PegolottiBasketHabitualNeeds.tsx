import { useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiHabitualNeed } from '../../../../shared/pegolotti-basket-habitual-needs'
import type { PegolottiStoreProduct } from '../../../../shared/pegolotti-restaurant-store'
import { formatPegolottiDate } from './pegolotti-format'
import { formatStoreQuantity } from './PegolottiStoreSelect'
import { usePegolottiBasketPreferences } from './use-pegolotti-basket-preferences'

export function PegolottiBasketHabitualNeeds({
  profileId,
  draftProductIds,
  capacity,
  onAdd
}: {
  profileId: string
  draftProductIds: ReadonlySet<string>
  capacity: number
  onAdd: (additions: { product: PegolottiStoreProduct; quantity: number }[]) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const switchId = useId()
  const api = window.api?.pegolotti
  const { view, saving, failed, save } = usePegolottiBasketPreferences(profileId)
  const enabled = view?.habitualNeeds
  const [loaded, setLoaded] = useState<{ profileId: string; needs: PegolottiHabitualNeed[] }>()
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set())

  useEffect(() => {
    let active = true
    if (!enabled || !api?.basketHabitualNeeds) {
      return
    }
    void api
      .basketHabitualNeeds(profileId)
      .then((result) => {
        if (active) {
          setLoaded({ profileId, needs: result.enabled ? result.needs : [] })
        }
      })
      .catch(() => {
        if (active) {
          setLoaded({ profileId, needs: [] })
        }
      })
    return () => {
      active = false
    }
  }, [api, enabled, profileId])

  if (!view || !api?.basketHabitualNeeds) {
    return null
  }
  const proposals = (enabled && loaded?.profileId === profileId ? loaded.needs : []).filter(
    ({ product }) => !draftProductIds.has(product.id)
  )
  const selected = proposals
    .filter(({ product }) => !unchecked.has(product.id))
    .slice(0, Math.max(0, capacity))
  return (
    <section className="space-y-2 border-b border-border px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={switchId}>
          {t('pegolotti.baskets.habitualNeeds.setting', 'Propose my usual needs')}
        </Label>
        <Switch
          id={switchId}
          checked={Boolean(enabled)}
          pending={saving ? 'saving' : undefined}
          disabled={saving}
          onCheckedChange={(habitualNeeds) => save({ habitualNeeds })}
        />
      </div>
      {failed && (
        <p className="text-xs text-destructive">
          {t('pegolotti.baskets.priceSource.failed', 'This setting could not be saved.')}
        </p>
      )}
      {enabled && proposals.length > 0 && (
        <>
          <p className="text-xs text-muted-foreground">
            {t(
              'pegolotti.baskets.habitualNeeds.hint',
              'Due again according to your past orders. Check the lines to keep, then adjust each quantity in the list. Nothing is ordered.'
            )}
          </p>
          <ul className="space-y-1.5">
            {proposals.map((need) => (
              <HabitualNeedLine
                key={need.product.id}
                need={need}
                checked={!unchecked.has(need.product.id)}
                onCheckedChange={(checked) =>
                  setUnchecked((current) => {
                    const next = new Set(current)
                    if (checked) {
                      next.delete(need.product.id)
                    } else {
                      next.add(need.product.id)
                    }
                    return next
                  })
                }
              />
            ))}
          </ul>
          {capacity < proposals.length && (
            <p className="text-xs text-muted-foreground">
              {t(
                'pegolotti.baskets.habitualNeeds.capacity',
                'The order preparation keeps up to 40 items: only the first checked lines are added.'
              )}
            </p>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={selected.length === 0}
            onClick={() => onAdd(selected.map(({ product, quantity }) => ({ product, quantity })))}
          >
            {t('pegolotti.baskets.habitualNeeds.add', 'Add {{count}} usual items', {
              count: selected.length,
              defaultValue_one: 'Add {{count}} usual item'
            })}
          </Button>
        </>
      )}
    </section>
  )
}

function HabitualNeedLine({
  need,
  checked,
  onCheckedChange
}: {
  need: PegolottiHabitualNeed
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const nameId = useId()
  const { product } = need
  return (
    <li className="flex items-start gap-2">
      <Checkbox
        className="mt-0.5"
        aria-labelledby={nameId}
        checked={checked}
        onCheckedChange={(value) => onCheckedChange(value === true)}
      />
      <div className="min-w-0 flex-1">
        <span className="flex flex-wrap justify-between gap-x-2 text-sm">
          <span id={nameId} className="font-medium wrap-anywhere">
            {product.name}
          </span>
          <span className="tabular-nums">{formatStoreQuantity(need.quantity, product.unit)}</span>
        </span>
        <span className="block text-xs text-muted-foreground">
          {t(
            'pegolotti.baskets.habitualNeeds.rhythm',
            'About every {{count}} days, last ordered on {{date}} ({{orders}} orders)',
            {
              count: need.cadenceDays,
              date: formatPegolottiDate(need.lastOrderedOn),
              orders: need.orders,
              defaultValue_one: 'About every day, last ordered on {{date}} ({{orders}} orders)'
            }
          )}
          {need.quantity !== need.usualQuantity &&
            ` ${t(
              'pegolotti.baskets.habitualNeeds.rounded',
              'Usual quantity {{usual}}, rounded up to the supplier’s minimum and steps.',
              { usual: formatStoreQuantity(need.usualQuantity, product.unit) }
            )}`}
        </span>
      </div>
    </li>
  )
}
