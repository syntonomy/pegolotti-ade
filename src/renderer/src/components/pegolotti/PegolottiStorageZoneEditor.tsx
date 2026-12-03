import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useId, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle
} from '@/components/ui/sheet'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type { PegolottiStorageZone } from '../../../../shared/pegolotti-commercial-modules'
import { useTranslate } from '@/i18n/use-translate'

export const pegolottiStorageUnits = [
  ['kg', 'kg'],
  ['m3', 'm³'],
  ['pallet', 'palette(s)']
] as const
export const pegolottiStorageRegimes = [
  ['ambient', 'Ambiant'],
  ['chilled', 'Frais'],
  ['frozen', 'Surgelé']
] as const

function readQuantity(value: string): number | null {
  const input = value.trim().replace(',', '.')
  if (!/^\d+(?:\.\d+)?$/.test(input)) {
    return null
  }
  const parsed = Number(input)
  return Number.isFinite(parsed) ? parsed : null
}

export function PegolottiStorageZoneEditor({
  zone,
  trigger,
  onSave,
  onClose
}: {
  zone: PegolottiStorageZone | null
  trigger: HTMLButtonElement
  onSave: (zone: PegolottiStorageZone, commandId: string) => Promise<void>
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const fieldId = useId()
  const [id] = useState(() => zone?.id ?? createBrowserUuid())
  const [draft, setDraft] = useState({
    name: zone?.name ?? '',
    capacity: zone?.capacity?.toString() ?? '',
    occupied: zone?.occupied?.toString() ?? '',
    unit: zone?.unit ?? '',
    regime: zone?.storageRegime ?? 'none'
  })
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const command = useRef<string | null>(null)
  const capacity = readQuantity(draft.capacity)
  const occupied = readQuantity(draft.occupied)
  const capacityInvalid = draft.capacity.trim() !== '' && capacity === null
  const occupiedInvalid = draft.occupied.trim() !== '' && occupied === null
  const unit = pegolottiStorageUnits.find(([value]) => value === draft.unit)?.[0]
  const storageRegime =
    pegolottiStorageRegimes.find(([value]) => value === draft.regime)?.[0] ?? null

  function change(field: keyof typeof draft, value: string): void {
    command.current = null
    setDraft((current) => ({ ...current, [field]: value }))
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (saving || !draft.name.trim() || !unit || capacityInvalid || occupiedInvalid) {
      return
    }
    if (command.current == null) {
      command.current = createBrowserUuid()
    }
    const commandId = command.current
    setSaving(true)
    setFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          await onSave(
            { ...zone, id, name: draft.name.trim(), capacity, occupied, unit, storageRegime },
            commandId
          )
          toast.success(t('pegolotti.desktop.18b33bb221c4', 'Zone saved'))
          onClose()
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
    <Sheet open onOpenChange={(open) => !open && !saving && onClose()}>
      <SheetContent
        className="w-full"
        onCloseAutoFocus={(event) => {
          if (trigger.isConnected) {
            event.preventDefault()
            trigger.focus()
          }
        }}
      >
        <SheetHeader className="border-b border-border pr-12">
          <SheetTitle>
            {zone
              ? t('pegolotti.desktop.5b3d7ef1e064', 'Edit zone')
              : t('pegolotti.desktop.9bfca58541c6', 'Add zone')}
          </SheetTitle>
          <SheetDescription>
            {t(
              'pegolotti.desktop.5653bbe12b01',
              "Enter the storage location's measurements for cart calculations."
            )}
          </SheetDescription>
        </SheetHeader>
        <form
          onSubmit={(event) => void submit(event)}
          className="scrollbar-sleek min-h-0 space-y-4 overflow-auto p-4"
        >
          <div className="space-y-2">
            <Label htmlFor={`${fieldId}-name`}>
              {t('pegolotti.desktop.4a21047d81a9', 'Zone name')}
            </Label>
            <Input
              id={`${fieldId}-name`}
              required
              maxLength={160}
              value={draft.name}
              disabled={saving}
              onChange={(event) => change('name', event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${fieldId}-unit`}>
              {t('pegolotti.desktop.b1ca8f355713', 'Measurement unit')}
            </Label>
            <Select
              value={draft.unit}
              onValueChange={(value) => change('unit', value)}
              disabled={saving || !!zone?.unit}
            >
              <SelectTrigger id={`${fieldId}-unit`} className="w-full">
                <SelectValue placeholder={t('pegolotti.desktop.d9849e1c8269', 'Choose a unit')} />
              </SelectTrigger>
              <SelectContent>
                {pegolottiStorageUnits.map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${fieldId}-regime`}>
              {t('pegolotti.desktop.77b5f7e8fa8e', 'Storage')}
            </Label>
            <Select
              value={draft.regime}
              onValueChange={(value) => change('regime', value)}
              disabled={saving}
            >
              <SelectTrigger id={`${fieldId}-regime`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">
                  {t('pegolotti.desktop.c5de7e180ebd', 'Not provided')}
                </SelectItem>
                {pegolottiStorageRegimes.map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor={`${fieldId}-capacity`}>
                {t('pegolotti.desktop.e8b1f773173c', 'Capacity')}
              </Label>
              <Input
                id={`${fieldId}-capacity`}
                inputMode="decimal"
                value={draft.capacity}
                aria-invalid={capacityInvalid || undefined}
                placeholder={t('pegolotti.desktop.c5de7e180ebd', 'Not provided')}
                disabled={saving}
                onChange={(event) => change('capacity', event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${fieldId}-occupied`}>
                {t('pegolotti.desktop.325794fd12f8', 'Occupancy')}
              </Label>
              <Input
                id={`${fieldId}-occupied`}
                inputMode="decimal"
                value={draft.occupied}
                aria-invalid={occupiedInvalid || undefined}
                placeholder={t('pegolotti.desktop.c5de7e180ebd', 'Not provided')}
                disabled={saving}
                onChange={(event) => change('occupied', event.target.value)}
              />
            </div>
          </div>
          {failed && (
            <p role="alert" className="text-sm text-destructive">
              {t(
                'pegolotti.desktop.13599c8389cf',
                'The zone could not be saved. Try again or refresh the data if it changed.'
              )}
            </p>
          )}
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
              {t('pegolotti.desktop.6ce22a4ea80d', 'Cancel')}
            </Button>
            <Button
              type="submit"
              disabled={saving || !draft.name.trim() || !unit || capacityInvalid || occupiedInvalid}
            >
              {saving
                ? t('pegolotti.desktop.99114947caf8', 'Saving…')
                : t('pegolotti.desktop.08b863380c32', 'Save zone')}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  )
}
