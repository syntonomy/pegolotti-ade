import { useId, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiConnectorRequestForm({
  name,
  portal,
  onNameChange,
  onPortalChange,
  readOnly,
  busy,
  disabled,
  failed,
  notConfigured,
  onSubmit
}: {
  name: string
  portal: string
  onNameChange: (value: string) => void
  onPortalChange: (value: string) => void
  readOnly: boolean
  busy: boolean
  disabled: boolean
  failed: boolean
  notConfigured: boolean
  onSubmit: (event: FormEvent) => Promise<void>
}) {
  const t = useTranslate()
  const nameInputId = useId()
  const portalInputId = useId()
  return (
    <form className="space-y-4" onSubmit={(event) => void onSubmit(event)}>
      <div className="space-y-2">
        <Label htmlFor={nameInputId}>
          {t('pegolotti.connectors.876ed9a6c667', 'Supplier name')}
        </Label>
        <Input
          id={nameInputId}
          required
          maxLength={80}
          readOnly={readOnly}
          value={name}
          onChange={(event) => onNameChange(event.target.value)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={portalInputId}>
          {t('pegolotti.connectors.2c65652e3ff3', 'Official portal address')}
        </Label>
        <Input
          id={portalInputId}
          required
          type="url"
          maxLength={512}
          readOnly={readOnly}
          value={portal}
          onChange={(event) => onPortalChange(event.target.value)}
        />
      </div>
      {(failed || notConfigured) && (
        <p role="alert" className="text-sm text-destructive">
          {failed
            ? t(
                'pegolotti.connectors.e82e2c93a8f7',
                "The request did not complete. Check the name, the portal's HTTPS address and Codex availability."
              )
            : t(
                'pegolotti.connectors.6197107acdcc',
                'The Pegolotti profile is loading. Try again shortly.'
              )}
        </p>
      )}
      <DialogFooter>
        <Button type="submit" disabled={busy || disabled}>
          {busy
            ? t('pegolotti.connectors.5b18b8bf9f60', 'Saving…')
            : t('pegolotti.connectors.904ee5fe30ec', 'Create task')}
        </Button>
      </DialogFooter>
    </form>
  )
}
