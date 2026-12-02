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
    command.current ??= createBrowserUuid()
    setSaving(true)
    setFailed(false)
    try {
      await onSave(
        { ...zone, id, name: draft.name.trim(), capacity, occupied, unit, storageRegime },
        command.current
      )
      toast.success('Zone enregistrée')
      onClose()
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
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
          <SheetTitle>{zone ? 'Modifier la zone' : 'Ajouter une zone'}</SheetTitle>
          <SheetDescription>
            Renseigne les mesures de l’emplacement pour le calcul des paniers.
          </SheetDescription>
        </SheetHeader>
        <form
          onSubmit={(event) => void submit(event)}
          className="scrollbar-sleek min-h-0 space-y-4 overflow-auto p-4"
        >
          <div className="space-y-2">
            <Label htmlFor={`${fieldId}-name`}>Nom de la zone</Label>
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
            <Label htmlFor={`${fieldId}-unit`}>Unité de mesure</Label>
            <Select
              value={draft.unit}
              onValueChange={(value) => change('unit', value)}
              disabled={saving || !!zone?.unit}
            >
              <SelectTrigger id={`${fieldId}-unit`} className="w-full">
                <SelectValue placeholder="Choisir une unité" />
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
            <Label htmlFor={`${fieldId}-regime`}>Conservation</Label>
            <Select
              value={draft.regime}
              onValueChange={(value) => change('regime', value)}
              disabled={saving}
            >
              <SelectTrigger id={`${fieldId}-regime`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Non renseignée</SelectItem>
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
              <Label htmlFor={`${fieldId}-capacity`}>Capacité</Label>
              <Input
                id={`${fieldId}-capacity`}
                inputMode="decimal"
                value={draft.capacity}
                aria-invalid={capacityInvalid || undefined}
                placeholder="Non renseignée"
                disabled={saving}
                onChange={(event) => change('capacity', event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${fieldId}-occupied`}>Occupation</Label>
              <Input
                id={`${fieldId}-occupied`}
                inputMode="decimal"
                value={draft.occupied}
                aria-invalid={occupiedInvalid || undefined}
                placeholder="Non renseignée"
                disabled={saving}
                onChange={(event) => change('occupied', event.target.value)}
              />
            </div>
          </div>
          {failed && (
            <p role="alert" className="text-sm text-destructive">
              La zone n’a pas pu être enregistrée. Réessaie ou actualise les données si elles ont
              changé.
            </p>
          )}
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
              Annuler
            </Button>
            <Button
              type="submit"
              disabled={saving || !draft.name.trim() || !unit || capacityInvalid || occupiedInvalid}
            >
              {saving ? 'Enregistrement…' : 'Enregistrer la zone'}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  )
}
