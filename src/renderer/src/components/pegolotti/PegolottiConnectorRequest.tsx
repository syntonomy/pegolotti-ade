import { ArrowRight, MessageSquare, Plus, RefreshCw } from 'lucide-react'
import { useEffect, useId, useState, type FormEvent } from 'react'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import { useAppStore } from '@/store'
import type {
  PegolottiConnectorRequest as Request,
  PegolottiConnectorRequestResult
} from '../../../../shared/pegolotti-connector-checklist'
import type { PegolottiConnectorRequestCard } from '../../../../shared/pegolotti-connector-request-card'
import type { PegolottiConnectorActivationStatus } from '../../../../shared/pegolotti-maintenance-validation'
import type { PegolottiOrchestratedWork } from '../../../../shared/pegolotti-orchestrated-work'
import { PegolottiConnectorPortal } from './PegolottiConnectorPortal'
import { pegolottiCandidateStatus } from './pegolotti-candidate-status'
import { subscribeToPegolottiOrchestratedWork } from './world/orchestrated-work-feed'

function connectorRequestStatus(
  result: Extract<PegolottiConnectorRequestResult, { task: unknown }>
): string {
  if (result.task.status === 'failed' || result.task.status === 'blocked') {
    return 'La tâche a été enregistrée. L’agent n’a pas pu terminer cette tentative.'
  }
  if (result.task.status === 'completed') {
    return 'L’agent a remis sa livraison.'
  }
  return result.agent === 'started'
    ? 'La tâche a été enregistrée et l’Agent Connecteurs a démarré.'
    : 'La demande est enregistrée.'
}

export function PegolottiConnectorRequest({
  request,
  inspect,
  initial,
  prefill,
  onOpenChat
}: {
  request: (input: Request) => Promise<PegolottiConnectorRequestResult>
  inspect?: (taskId: string) => Promise<PegolottiConnectorActivationStatus>
  initial?: PegolottiConnectorRequestCard
  prefill?: Request
  onOpenChat?: () => void
}) {
  const nameInputId = useId()
  const portalInputId = useId()
  const [open, setOpen] = useState(Boolean(initial))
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
  const result = savedResult && savedResult.profileId === profileId ? savedResult.value : null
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

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (!profileId) {
      return
    }
    setBusy(true)
    setFailed(false)
    setInspection(null)
    setInspectionFailed(false)
    setNativeWork(null)
    setNativeUnavailable(false)
    try {
      const value = await request({ name, portal })
      setResult({ profileId, value })
    } catch {
      if (currentProfile()) {
        setFailed(true)
      }
    } finally {
      setBusy(false)
    }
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
        <Button type="button" size="sm">
          <Plus aria-hidden="true" />{' '}
          {prefill ? 'Réinstaller le connecteur' : 'Demander un fournisseur'}
        </Button>
      </DialogTrigger>
      <DialogContent surface="security" className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {initial && result && 'task' in result
              ? `Connecteur · ${initial.name}`
              : prefill
                ? 'Réinstaller le connecteur'
                : 'Demander un fournisseur'}
          </DialogTitle>
          <DialogDescription>
            Après connexion au portail, l’Agent Connecteurs prépare et teste l’intégration.
          </DialogDescription>
        </DialogHeader>
        {result && 'task' in result ? (
          <div className="space-y-4">
            <p role="status" className="text-sm">
              {connectorRequestStatus(result)}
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
                Le résultat de cette tâche n’a pas pu être vérifié.
              </p>
            )}
            {nativeUnavailable && (
              <p role="status" className="text-sm text-muted-foreground">
                La conversation de cette tentative n’est plus disponible.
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
                Ouvrir la fiche du fournisseur <ArrowRight aria-hidden="true" />
              </Button>
            )}
            <DialogFooter>
              {nativeWork &&
                nativeWork.profileId === profileId &&
                nativeWork.taskId === taskId &&
                nativeWork.runId === runId &&
                nativeWork.conversation && (
                  <Button type="button" variant="outline" onClick={() => void openNativeMission()}>
                    <MessageSquare aria-hidden="true" /> Voir le travail de l’Agent Connecteurs
                  </Button>
                )}
              {inspectionFailed && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => refreshInspection((version) => version + 1)}
                >
                  <RefreshCw aria-hidden="true" /> Vérifier l’état
                </Button>
              )}
              <Button type="button" variant="ghost" onClick={reset} disabled={busy}>
                Nouvelle demande
              </Button>
              <DialogClose asChild>
                <Button type="button" disabled={busy}>
                  Fermer
                </Button>
              </DialogClose>
            </DialogFooter>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={(event) => void submit(event)}>
            <div className="space-y-2">
              <Label htmlFor={nameInputId}>Nom du fournisseur</Label>
              <Input
                id={nameInputId}
                required
                maxLength={80}
                readOnly={Boolean(prefill)}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={portalInputId}>Adresse du portail officiel</Label>
              <Input
                id={portalInputId}
                required
                type="url"
                maxLength={512}
                readOnly={Boolean(prefill)}
                value={portal}
                onChange={(event) => setPortal(event.target.value)}
              />
            </div>
            {(failed || result?.agent === 'not-configured') && (
              <p role="alert" className="text-sm text-destructive">
                {failed
                  ? 'La demande n’a pas abouti. Vérifie le nom, l’adresse HTTPS du portail et la disponibilité de Codex.'
                  : 'Le profil Pegolotti est en cours de chargement. Réessaie dans un instant.'}
              </p>
            )}
            <DialogFooter>
              <Button type="submit" disabled={busy || !profileId}>
                {busy ? 'Enregistrement…' : 'Créer la tâche'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
