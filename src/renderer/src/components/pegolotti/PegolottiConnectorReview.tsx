import { useId, useRef, useState, type FormEvent } from 'react'
import { ClipboardCheck } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Textarea } from '@/components/ui/textarea'
import { useMountedGuard } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { finishPegolottiAction } from './pegolotti-action-lifecycle'
import type { PegolottiConnectorId } from '../../../../shared/pegolotti'

type Api = NonNullable<Window['api']['pegolotti']>

export function PegolottiConnectorReview({
  supplierId,
  supplierName,
  request,
  disabled
}: {
  supplierId: PegolottiConnectorId
  supplierName: string
  request: NonNullable<Api['requestConnectorReview']>
  disabled?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const reasonId = useId()
  const mounted = useMountedGuard()
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<'request' | 'configuration' | null>(null)
  const submitting = useRef(false)
  const current = () => {
    const state = useAppStore.getState()
    return mounted() && state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  }
  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (!profileId || !current() || !reason.trim() || disabled || submitting.current) {
      return
    }
    submitting.current = true
    setBusy(true)
    setFailure(null)
    await finishPegolottiAction(
      async () => {
        try {
          const result = await request({ profileId, supplierId, reason: reason.trim() })
          if (!current()) {
            return
          }
          if ('task' in result) {
            setOpen(false)
            requestPegolottiNavigation({
              destination: 'suppliers',
              supplierId,
              connectorRequest: {
                kind: 'connector-request',
                profileId,
                name: supplierName,
                agent: result.agent,
                task: {
                  runId: result.task.runId,
                  taskId: result.task.taskId,
                  status: result.task.status
                }
              }
            })
          } else {
            setFailure('configuration')
          }
        } catch {
          if (current()) {
            setFailure('request')
          }
        }
      },
      () => {
        submitting.current = false
        if (mounted()) {
          setBusy(false)
        }
      }
    )
  }
  return (
    <Dialog open={open} onOpenChange={(value) => !busy && setOpen(value)}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" disabled={disabled || !profileId}>
          <ClipboardCheck aria-hidden="true" />
          {t('pegolotti.connectorReview.trigger', 'Verify and complete')}
        </Button>
      </DialogTrigger>
      <DialogContent surface="security" className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t('pegolotti.connectorReview.title', 'Verify the connector for {{name}}', {
              name: supplierName
            })}
          </DialogTitle>
          <DialogDescription>
            {t(
              'pegolotti.connectorReview.description',
              'The agent examines the reported points, updates the readers and tests the result before enabling the correction.'
            )}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(event) => void submit(event)}>
          <div className="space-y-2">
            <Label htmlFor={reasonId}>
              {t('pegolotti.connectorReview.reason', 'Missing information or points to verify')}
            </Label>
            <Textarea
              id={reasonId}
              required
              maxLength={2000}
              value={reason}
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
              placeholder={t(
                'pegolotti.connectorReview.placeholder',
                'For example: delivery and pickup prices, pack sizes, missing references…'
              )}
            />
          </div>
          {failure && (
            <p role="alert" className="text-sm text-destructive">
              {failure === 'request'
                ? t(
                    'pegolotti.connectorReview.failed',
                    'The request could not be saved. Try again.'
                  )
                : t(
                    'pegolotti.connectorReview.configuration',
                    'Check the AI configuration in Connections before starting the agent.'
                  )}
            </p>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="ghost" disabled={busy}>
                {t('pegolotti.connectors.73a56be3ed11', 'Cancel')}
              </Button>
            </DialogClose>
            <Button type="submit" disabled={busy || !reason.trim() || !profileId}>
              {busy && <LoadingSpinner />}
              {t('pegolotti.connectorReview.start', 'Start verification')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
