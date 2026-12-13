import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { ArrowRight, MessageSquare, Plus, RefreshCw } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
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
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import { useAppStore } from '@/store'
import type {
  PegolottiConnectorRequest as Request,
  PegolottiConnectorRequestResult
} from '../../../../shared/pegolotti-connector-checklist'
import type { PegolottiConnectorRequestCard } from '../../../../shared/pegolotti-connector-request-card'
import type { PegolottiConnectorActivationStatus } from '../../../../shared/pegolotti-maintenance-validation'
import type { PegolottiOrchestratedWork } from '../../../../shared/pegolotti-orchestrated-work'
import { PegolottiConnectorRequestForm } from './PegolottiConnectorRequestForm'
import { PegolottiConnectorPortal } from './PegolottiConnectorPortal'
import { PegolottiConnectorSharing } from './PegolottiConnectorSharing'
import {
  pegolottiCandidateStatus,
  pegolottiConnectorRequestStatus
} from './pegolotti-candidate-status'
import { subscribeToPegolottiOrchestratedWork } from './world/orchestrated-work-feed'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiConnectorRequest({
  request,
  inspect,
  initial,
  initialOpen,
  triggerLabel,
  prefill,
  onSaved,
  onCreated,
  onOpenChat
}: {
  request: (input: Request) => Promise<PegolottiConnectorRequestResult>
  inspect?: (taskId: string) => Promise<PegolottiConnectorActivationStatus>
  initial?: PegolottiConnectorRequestCard
  initialOpen?: boolean
  triggerLabel?: string
  prefill?: Request
  onSaved?: () => void
  onCreated?: (card: PegolottiConnectorRequestCard) => void
  onOpenChat?: () => void
}) {
  const t = useTranslate()
  const [open, setOpen] = useState(initialOpen ?? Boolean(initial))
  const [name, setName] = useState(initial?.name ?? prefill?.name ?? '')
  const [portal, setPortal] = useState(prefill?.portal ?? '')
  const [busy, setBusy] = useState(false)
  const [savedResult, setResult] = useState<{
    profileId: string
    value: PegolottiConnectorRequestResult
  } | null>(initial ? { profileId: initial.profileId, value: initial } : null)
  const [failed, setFailed] = useState(false)
  const [inspection, setInspection] = useState<PegolottiConnectorActivationStatus | null>(null)
  const [inspectionFailed, setInspectionFailed] = useState(false)
  const [inspectionVersion, refreshInspection] = useState(0)
  const [nativeWork, setNativeWork] = useState<PegolottiOrchestratedWork | null>(null)
  const [nativeUnavailable, setNativeUnavailable] = useState(false)
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const saved = savedResult && savedResult.profileId === profileId ? savedResult.value : null
  const result =
    saved &&
    initial?.profileId === profileId &&
    'task' in saved &&
    saved.task.taskId === initial.task.taskId
      ? { ...saved, task: initial.task }
      : saved
  const taskId = result && 'task' in result ? result.task.taskId : undefined
  const runId = result && 'task' in result ? result.task.runId : undefined
  const currentProfile = () => {
    const state = useAppStore.getState()
    return Boolean(
      profileId && state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
    )
  }

  useEffect(() => {
    if (!open || !profileId || !taskId || !runId) {
      return
    }
    return subscribeToPegolottiOrchestratedWork(profileId, (activity) =>
      setNativeWork(
        activity?.work.find(
          (work) =>
            work.role === 'connectors' &&
            work.task.kind === 'connector-request' &&
            work.profileId === profileId &&
            work.taskId === taskId &&
            work.runId === runId
        ) ?? null
      )
    )
  }, [open, profileId, taskId, runId])

  useEffect(() => {
    if (!open || !taskId || !inspect) {
      return
    }
    let current = true
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      try {
        const status = await inspect(taskId)
        if (!current) {
          return
        }
        setInspection(status)
        setInspectionFailed(false)
        if (
          status.status === 'activated' ||
          status.status === 'rejected' ||
          status.status === 'blocked' ||
          status.status === 'failed'
        ) {
          return
        }
      } catch {
        if (current) {
          setInspectionFailed(true)
        }
      }
      if (current) {
        timer = setTimeout(() => void refresh(), 2000)
      }
    }
    void refresh()
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [inspect, open, taskId, inspectionVersion])

  async function openNativeMission(): Promise<void> {
    const api = window.api?.pegolotti
    if (!nativeWork?.conversation || !api?.orchestratedWork || !currentProfile()) {
      return
    }
    const update = await api.orchestratedWork().catch(() => undefined)
    if (!currentProfile()) {
      return
    }
    const work = update?.activity?.work.find(
      (entry) =>
        entry.role === 'connectors' &&
        entry.task.kind === 'connector-request' &&
        entry.profileId === profileId &&
        entry.taskId === taskId &&
        entry.runId === runId &&
        entry.dispatchId === nativeWork.dispatchId
    )
    if (!work?.conversation || update?.profileId !== profileId) {
      setNativeUnavailable(true)
      return
    }
    await openPegolottiConversation({
      ...work.conversation,
      profileId,
      displayName: 'Agent Connecteurs',
      target: { kind: 'local' },
      onOpened: () => {
        setOpen(false)
        onOpenChat?.()
      }
    })
  }

  function reset(): void {
    setName(prefill?.name ?? '')
    setPortal(prefill?.portal ?? '')
    setResult(null)
    setFailed(false)
    setInspection(null)
    setInspectionFailed(false)
    setNativeWork(null)
    setNativeUnavailable(false)
  }

  async function submitRequest(): Promise<void> {
    if (!profileId) {
      return
    }
    setBusy(true)
    setResult(null)
    setFailed(false)
    setInspection(null)
    setInspectionFailed(false)
    setNativeWork(null)
    setNativeUnavailable(false)
    await finishPegolottiAction(
      async () => {
        try {
          const value = await request({ name, portal })
          setResult({ profileId, value })
          if (currentProfile()) {
            onSaved?.()
            if (onCreated && 'task' in value) {
              setOpen(false)
              onCreated({
                kind: 'connector-request',
                profileId,
                name,
                agent: value.agent,
                task: {
                  runId: value.task.runId,
                  taskId: value.task.taskId,
                  status: value.task.status
                }
              })
              reset()
            }
          }
        } catch {
          if (currentProfile()) {
            setFailed(true)
          }
        }
      },
      () => {
        setBusy(false)
      }
    )
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    await submitRequest()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) {
          setOpen(next)
        }
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant={triggerLabel ? 'outline' : 'default'}>
          {!triggerLabel && <Plus aria-hidden="true" />}{' '}
          {triggerLabel ??
            (prefill
              ? t('pegolotti.connectors.49ed2ed42a2a', 'Reinstall connector')
              : t('pegolotti.connectors.556f498f072c', 'Request a supplier'))}
        </Button>
      </DialogTrigger>
      <DialogContent surface="security" className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {initial && result && 'task' in result
              ? t('pegolotti.connectors.99c626c754b4', 'Connector · {{value0}}', {
                  value0: initial.name
                })
              : (triggerLabel ??
                (prefill
                  ? t('pegolotti.connectors.49ed2ed42a2a', 'Reinstall connector')
                  : t('pegolotti.connectors.556f498f072c', 'Request a supplier')))}
          </DialogTitle>
          <DialogDescription>
            {t(
              'pegolotti.connectors.ccd876c4668a',
              'After you sign in to the portal, the Connector Agent prepares and tests the integration.'
            )}
          </DialogDescription>
          <p className="text-sm text-muted-foreground">
            {t(
              'pegolotti.browserExtension.requestHint',
              'Choose the supplier browser in Connections. The Pegolotti extension can use a session already open in Chrome.'
            )}
          </p>
        </DialogHeader>
        {result && 'task' in result ? (
          <div className="space-y-4">
            <p role="status" className="text-sm">
              {pegolottiConnectorRequestStatus(result)}
            </p>
            {open &&
              taskId &&
              result.task.status !== 'completed' &&
              result.task.status !== 'failed' &&
              inspection?.status !== 'activated' && (
                <PegolottiConnectorPortal key={taskId} taskId={taskId} />
              )}
            {inspection && (inspection.status !== 'waiting' || nativeWork) && (
              <p role="status" className="text-sm text-muted-foreground">
                {pegolottiCandidateStatus(inspection)}
              </p>
            )}
            {inspectionFailed && (
              <p role="alert" className="text-sm text-destructive">
                {t(
                  'pegolotti.connectors.7b987ec30ffe',
                  "This task's result could not be verified."
                )}
              </p>
            )}
            {nativeUnavailable && (
              <p role="status" className="text-sm text-muted-foreground">
                {t(
                  'pegolotti.connectors.eeda3e02fba2',
                  "This attempt's conversation is no longer available."
                )}
              </p>
            )}
            {inspection?.status === 'activated' && (
              <Button
                type="button"
                onClick={() => {
                  if (
                    currentProfile() &&
                    requestPegolottiNavigation({
                      destination: 'suppliers',
                      supplierId: inspection.supplierId
                    })
                  ) {
                    setOpen(false)
                  }
                }}
              >
                {t('pegolotti.connectors.3f5b3c806796', 'Open supplier sheet')}{' '}
                <ArrowRight aria-hidden="true" />
              </Button>
            )}
            <DialogFooter>
              {nativeWork &&
                nativeWork.profileId === profileId &&
                nativeWork.taskId === taskId &&
                nativeWork.runId === runId &&
                nativeWork.conversation && (
                  <Button type="button" variant="outline" onClick={() => void openNativeMission()}>
                    <MessageSquare aria-hidden="true" />{' '}
                    {t('pegolotti.connectors.e458ad58a7b2', 'View Connector Agent work')}
                  </Button>
                )}
              {inspectionFailed && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => refreshInspection((version) => version + 1)}
                >
                  <RefreshCw aria-hidden="true" />{' '}
                  {t('pegolotti.connectors.886c6f4b0062', 'Verify status')}
                </Button>
              )}
              <Button type="button" variant="ghost" onClick={reset} disabled={busy}>
                {t('pegolotti.connectors.1d555ca13be1', 'New request')}
              </Button>
              <DialogClose asChild>
                <Button type="button" disabled={busy}>
                  {t('pegolotti.connectors.95fe63e32d0c', 'Close')}
                </Button>
              </DialogClose>
            </DialogFooter>
          </div>
        ) : result?.agent === 'sharing-required' ? (
          <PegolottiConnectorSharing
            key={JSON.stringify(result.scope)}
            scope={result.scope}
            busy={busy}
            onContinue={() => void submitRequest()}
          />
        ) : (
          <PegolottiConnectorRequestForm
            name={name}
            portal={portal}
            onNameChange={setName}
            onPortalChange={setPortal}
            readOnly={Boolean(prefill)}
            busy={busy}
            disabled={!profileId}
            failed={failed}
            notConfigured={result?.agent === 'not-configured'}
            onSubmit={submit}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
