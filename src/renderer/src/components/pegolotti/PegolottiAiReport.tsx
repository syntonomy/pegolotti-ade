import { useId, useState } from 'react'
import { Flag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { finishPegolottiAction } from './pegolotti-action-lifecycle'

export function PegolottiAiReport(): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const mounted = useMountedRef()
  const [open, setOpen] = useState(false)
  const [description, setDescription] = useState('')
  const [includeExcerpt, setIncludeExcerpt] = useState(false)
  const [excerpt, setExcerpt] = useState('')
  const [preparing, setPreparing] = useState(false)
  const [error, setError] = useState(false)

  function changeOpen(next: boolean): void {
    setOpen(next)
    if (!next) {
      setDescription('')
      setIncludeExcerpt(false)
      setExcerpt('')
      setError(false)
    }
  }

  async function prepareEmail(): Promise<void> {
    if (!description.trim() || preparing) {
      return
    }
    const pegolotti = window.api.pegolotti
    if (!pegolotti) {
      setError(true)
      return
    }
    setPreparing(true)
    setError(false)
    await finishPegolottiAction(
      async () => {
        try {
          await pegolotti.aiSharing.prepareReport({
            description: description.trim(),
            ...(includeExcerpt ? { excerpt: excerpt.trim() } : {})
          })
          if (mounted.current) {
            changeOpen(false)
          }
        } catch {
          if (mounted.current) {
            setError(true)
          }
        }
      },
      () => {
        if (mounted.current) {
          setPreparing(false)
        }
      }
    )
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          aria-label={t('pegolotti.aiReport.action', 'Report an AI response')}
        >
          <Flag aria-hidden="true" />
          <span className="@max-md/pego:hidden">
            {t('pegolotti.aiReport.action', 'Report an AI response')}
          </span>
        </Button>
      </DialogTrigger>
      <DialogContent surface="security">
        <DialogHeader>
          <DialogTitle>
            {t('pegolotti.aiReport.title', 'Report inappropriate AI content')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'pegolotti.aiReport.explanation',
              'Describe the issue for welcome@syntonomy.com. No conversation or file is attached automatically. You will review and send the draft in your email app.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor={`${id}-description`}>
            {t('pegolotti.aiReport.description', 'Issue description')}
          </Label>
          <Textarea
            id={`${id}-description`}
            value={description}
            maxLength={1000}
            onChange={(event) => setDescription(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {t(
              'pegolotti.aiReport.redact',
              'Remove names, supplier documents, passwords and other confidential information before sharing.'
            )}
          </p>
        </div>
        <div className="flex items-start gap-2">
          <Checkbox
            id={`${id}-consent`}
            checked={includeExcerpt}
            onCheckedChange={(checked) => {
              setIncludeExcerpt(checked === true)
              if (checked !== true) {
                setExcerpt('')
              }
            }}
          />
          <Label htmlFor={`${id}-consent`}>
            {t(
              'pegolotti.aiReport.include',
              'I choose to include an anonymized excerpt that I paste below.'
            )}
          </Label>
        </div>
        {includeExcerpt && (
          <div className="space-y-2">
            <Label htmlFor={`${id}-excerpt`}>
              {t('pegolotti.aiReport.excerpt', 'Optional excerpt')}
            </Label>
            <Textarea
              id={`${id}-excerpt`}
              value={excerpt}
              maxLength={1000}
              onChange={(event) => setExcerpt(event.target.value)}
            />
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm">
            {t(
              'pegolotti.aiReport.failed',
              'The email draft could not be opened. You can write to welcome@syntonomy.com directly.'
            )}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => changeOpen(false)}>
            {t('pegolotti.aiReport.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            disabled={!description.trim() || preparing}
            onClick={() => void prepareEmail()}
          >
            {t('pegolotti.aiReport.prepare', 'Prepare email draft')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
