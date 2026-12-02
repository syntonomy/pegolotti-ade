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
    try {
      onCreated(await api.createProduct({ name, unit }))
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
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
          <DialogTitle>Nouvel article</DialogTitle>
          <DialogDescription>
            Choisis le nom et l’unité que tu utilises dans ton restaurant.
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
            <Label htmlFor={nameId}>Nom de l’article</Label>
            <Input
              id={nameId}
              value={name}
              maxLength={150}
              onChange={(event) => setName(event.target.value)}
              required
            />
          </div>
          <PegolottiStoreSelect
            label="Unité du magasin"
            value={unit}
            choices={units}
            onChange={setUnit}
          />
          {failed && (
            <p role="alert" className="text-sm text-destructive">
              L’article n’a pas pu être enregistré.
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>
              Annuler
            </Button>
            <Button type="submit" disabled={!name.trim() || saving}>
              Créer l’article
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
