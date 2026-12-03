import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useId, useState } from 'react'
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
import { Label } from '@/components/ui/label'
import {
  PEGOLOTTI_STORE_UNITS,
  type PegolottiRestaurantStoreApi,
  type PegolottiStoreProduct,
  type PegolottiStoreUnit
} from '../../../../shared/pegolotti-restaurant-store'
import { PegolottiStoreSelect, restaurantUnitLabels } from './PegolottiStoreSelect'
import { useTranslate } from '@/i18n/use-translate'
const units = PEGOLOTTI_STORE_UNITS.map((id) => ({ id, name: restaurantUnitLabels[id] }))

export function PegolottiStoreProductCreate({
  api,
  onClose,
  onCreated
}: {
  api: PegolottiRestaurantStoreApi
  onClose: () => void
  onCreated: (product: PegolottiStoreProduct) => void
}): React.JSX.Element {
  const t = useTranslate()
  const nameId = useId()
  const [name, setName] = useState('')
  const [unit, setUnit] = useState<PegolottiStoreUnit>('piece')
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)

  async function create(): Promise<void> {
    if (!name.trim() || saving) {
      return
    }
    setSaving(true)
    setFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          onCreated(await api.createProduct({ name, unit }))
        } catch {
          setFailed(true)
        }
      },
      () => {
        setSaving(false)
      }
    )
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) {
          onClose()
        }
      }}
    >
      <DialogContent
        size="form"
        busy={saving}
        overlayClassName="bg-foreground/55 dark:bg-background/70"
        className="border-border bg-card"
      >
        <DialogHeader>
          <DialogTitle>{t('pegolotti.products.14aa12b410bf', 'New item')}</DialogTitle>
          <DialogDescription>
            {t(
              'pegolotti.products.fe07a24ebae2',
              'Choose the name and unit you use in your restaurant.'
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            void create()
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor={nameId}>{t('pegolotti.products.eeb82f03bdb4', 'Item name')}</Label>
            <Input
              id={nameId}
              value={name}
              maxLength={150}
              onChange={(event) => setName(event.target.value)}
              required
            />
          </div>
          <PegolottiStoreSelect
            label={t('pegolotti.products.fc83588d8549', 'Store unit')}
            value={unit}
            choices={units}
            onChange={setUnit}
          />
          {failed && (
            <p role="alert" className="text-sm text-destructive">
              {t('pegolotti.products.1089234898ce', 'The item could not be saved.')}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>
              {t('pegolotti.products.c148e83eb18f', 'Cancel')}
            </Button>
            <Button type="submit" disabled={!name.trim() || saving}>
              {t('pegolotti.products.b59516fef17f', 'Create item')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
