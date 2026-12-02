import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type { PegolottiDiscoveryProduct } from '../../../../shared/pegolotti-supplier-discovery'
import { PegolottiDetailDialog } from './PegolottiDetailDialog'

export function PegolottiSupplierDiscoveryPreferences({
  product,
  onSave,
  onClose
}: {
  product: PegolottiDiscoveryProduct
  onSave: (input: { enabled: boolean; notes: string }) => Promise<void>
  onClose: () => void
}): React.JSX.Element {
  const [enabled, setEnabled] = useState(product.enabled)
  const [notes, setNotes] = useState(product.notes)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setFailed(false)
    try {
      await onSave({ enabled, notes: notes.trim() })
      onClose()
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }
  return (
    <PegolottiDetailDialog onClose={onClose} size="form" scrollable busy={saving}>
      <DialogHeader>
        <DialogTitle>Préférences de recherche</DialogTitle>
        <DialogDescription>{product.name}</DialogDescription>
      </DialogHeader>
      <form onSubmit={(event) => void save(event)} className="space-y-4">
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
          <div className="space-y-1">
            <Label htmlFor="supplier-discovery-follow">Recherche automatique</Label>
            <p id="supplier-discovery-schedule" className="text-xs text-muted-foreground">
              L’Agent Recherche vérifie régulièrement les nouvelles offres.
            </p>
          </div>
          <Switch
            id="supplier-discovery-follow"
            aria-describedby="supplier-discovery-schedule"
            checked={enabled}
            onCheckedChange={setEnabled}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="supplier-discovery-notes">Critères pour l’agent</Label>
          <Textarea
            id="supplier-discovery-notes"
            placeholder="Dimensions, conditionnement, contraintes ou zone de livraison…"
            maxLength={1200}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </div>
        {failed && (
          <p role="alert" className="text-sm text-destructive">
            Impossible d’enregistrer les préférences.
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Annuler
          </Button>
          <Button
            type="submit"
            disabled={saving || (enabled === product.enabled && notes.trim() === product.notes)}
          >
            {saving ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </DialogFooter>
      </form>
    </PegolottiDetailDialog>
  )
}
