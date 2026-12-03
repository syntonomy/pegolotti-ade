import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type { PegolottiDiscoveryProduct } from '../../../../shared/pegolotti-supplier-discovery'
import { PegolottiDetailDialog } from './PegolottiDetailDialog'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiSupplierDiscoveryPreferences({
  product,
  onSave,
  onClose
}: {
  product: PegolottiDiscoveryProduct
  onSave: (input: { enabled: boolean; notes: string }) => Promise<void>
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [enabled, setEnabled] = useState(product.enabled)
  const [notes, setNotes] = useState(product.notes)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          await onSave({ enabled, notes: notes.trim() })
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
    <PegolottiDetailDialog onClose={onClose} size="form" scrollable busy={saving}>
      <DialogHeader>
        <DialogTitle>{t('pegolotti.suppliers.97ac12588330', 'Search preferences')}</DialogTitle>
        <DialogDescription>{product.name}</DialogDescription>
      </DialogHeader>
      <form onSubmit={(event) => void save(event)} className="space-y-4">
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
          <div className="space-y-1">
            <Label htmlFor="supplier-discovery-follow">
              {t('pegolotti.suppliers.936ebedf96e1', 'Automatic search')}
            </Label>
            <p id="supplier-discovery-schedule" className="text-xs text-muted-foreground">
              {t(
                'pegolotti.suppliers.ffb61288f20b',
                'The Research Agent regularly checks for new offers.'
              )}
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
          <Label htmlFor="supplier-discovery-notes">
            {t('pegolotti.suppliers.3ddb5a4dca11', 'Agent criteria')}
          </Label>
          <Textarea
            id="supplier-discovery-notes"
            placeholder={t(
              'pegolotti.suppliers.f92764535c2c',
              'Dimensions, packaging, constraints or delivery area…'
            )}
            maxLength={1200}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </div>
        {failed && (
          <p role="alert" className="text-sm text-destructive">
            {t('pegolotti.suppliers.1d72137a1a28', 'Could not save preferences.')}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
            {t('pegolotti.suppliers.c15b4d6f8de8', 'Cancel')}
          </Button>
          <Button
            type="submit"
            disabled={saving || (enabled === product.enabled && notes.trim() === product.notes)}
          >
            {saving
              ? t('pegolotti.suppliers.6e9ec39f9076', 'Saving…')
              : t('pegolotti.suppliers.48440f30cc6c', 'Save')}
          </Button>
        </DialogFooter>
      </form>
    </PegolottiDetailDialog>
  )
}
