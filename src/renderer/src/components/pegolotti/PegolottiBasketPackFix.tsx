import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiBasketIssue } from '../../../../shared/pegolotti-basket'
import {
  storeLinkRelationship,
  type PegolottiStoreUnit
} from '../../../../shared/pegolotti-restaurant-store'
import { finishPegolottiAction } from './pegolotti-action-lifecycle'
import { restaurantUnitLabels } from './PegolottiStoreSelect'
import { portalReason } from './pegolotti-supplier-portal-reach'

/** Settles a reference's pack size where the preparation reports it, without leaving the screen. */
export function PegolottiBasketPackFix({
  issue,
  unit,
  onFixed
}: {
  issue: PegolottiBasketIssue
  unit: PegolottiStoreUnit
  onFixed: (productId: string, supplierProductId: string) => void
}) {
  const t = useTranslate()
  const id = useId()
  const suggested = issue.packaging?.suggestedQuantity
  const [value, setValue] = useState(suggested === undefined ? '' : String(suggested))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const store = window.api?.pegolotti?.restaurantStore
  const { productId, supplierId, supplierProductId } = issue
  const quantity = Number(value.trim().replace(',', '.'))
  const valid =
    /^\d+(?:[.,]\d+)?$/.test(value.trim()) &&
    quantity > 0 &&
    quantity <= 1_000_000 &&
    (unit !== 'piece' || Number.isInteger(quantity))
  if (!store || !productId || !supplierId || !supplierProductId) {
    return null
  }

  async function confirm(): Promise<void> {
    if (!store || !productId || !supplierId || !supplierProductId || !valid || saving) {
      return
    }
    setSaving(true)
    setError(null)
    await finishPegolottiAction(
      async () => {
        try {
          const record = await store.product(productId)
          const link = record?.offers.find(
            (candidate) =>
              candidate.endedAt === null &&
              candidate.supplierId === supplierId &&
              candidate.supplierProductId === supplierProductId
          )
          if (!link) {
            setError(
              t('pegolotti.baskets.packFix.gone', 'This reference is no longer linked to the item.')
            )
            return
          }
          await store.linkOffer({
            productId,
            supplierId,
            supplierProductId,
            kind: link.kind,
            relationship: storeLinkRelationship(link),
            quantityPerPack: quantity,
            ...(link.usageComment && { usageComment: link.usageComment })
          })
          onFixed(productId, supplierProductId)
        } catch (failure) {
          setError(
            portalReason(failure) ||
              t('pegolotti.baskets.packFix.failed', 'The pack size could not be saved.')
          )
        }
      },
      () => setSaving(false)
    )
  }

  return (
    <span className="mt-2 block space-y-1.5 rounded-md border border-border bg-card px-3 py-2">
      {issue.offerName && (
        <span className="block text-sm font-medium wrap-anywhere">{issue.offerName}</span>
      )}
      {issue.packaging?.supplierText && (
        <span className="block text-xs text-muted-foreground wrap-anywhere">
          {t('pegolotti.baskets.packFix.supplier', 'Supplier packaging ·')}{' '}
          {issue.packaging.supplierText}
        </span>
      )}
      <span className="flex flex-wrap items-center gap-2">
        <Label htmlFor={id}>{t('pegolotti.baskets.packFix.label', 'Quantity per pack')}</Label>
        <Input
          id={id}
          inputMode="decimal"
          value={value}
          disabled={saving}
          className="w-24"
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              void confirm()
            }
          }}
        />
        <span className="text-sm text-muted-foreground">{restaurantUnitLabels[unit]}</span>
        <Button type="button" size="xs" disabled={!valid || saving} onClick={() => void confirm()}>
          {t('pegolotti.baskets.packFix.confirm', 'Confirm')}
        </Button>
      </span>
      {error && (
        <span role="alert" className="block text-xs text-destructive">
          {error}
        </span>
      )}
    </span>
  )
}
