import { useState } from 'react'
import { openOrchestrationWorker } from '@/lib/open-orchestration-worker'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Label } from '@/components/ui/label'
import type {
  PegolottiLog,
  PegolottiLogTask,
  PegolottiMaintenanceConversation,
  PegolottiMaintenanceSettings
} from '../../../../shared/pegolotti-logs'
import type { PegolottiMaintenanceInspection } from '../../../../shared/pegolotti-maintenance-validation'
import type { PegolottiOrchestratedWork } from '../../../../shared/pegolotti-orchestrated-work'
import { pegolottiCandidateStatus } from './pegolotti-candidate-status'
import { RecordSelect } from './PegolottiRecordView'
import { openPegolottiOrchestratedWork } from './world/PegolottiOrchestratedActivity'
import { releaseRefusal } from './pegolotti-release-copy'

export type PegolottiLogMaintenanceApi = Pick<
  NonNullable<Window['api']['pegolotti']>,
  | 'maintenanceSettings'
  | 'maintenanceConversations'
  | 'setupMaintenance'
  | 'openMaintenanceTask'
  | 'startMaintenanceWorker'
  | 'inspectMaintenanceCandidate'
  | 'importSignedRelease'
  | 'installSignedRelease'
>

export function PegolottiMaintenanceControls({
  api,
  settings,
  onSave
}: {
  api: PegolottiLogMaintenanceApi
  settings: PegolottiMaintenanceSettings
  onSave: (settings: PegolottiMaintenanceSettings) => void
}): React.JSX.Element {
  const [conversations, setConversations] = useState<PegolottiMaintenanceConversation[] | null>(
    null
  )
  const [selected, setSelected] = useState(settings.coordinator?.sessionId ?? '')
  const [automatic, setAutomatic] = useState(Boolean(settings.automaticSince))
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const chosen = conversations?.find(({ sessionId }) => sessionId === selected)

  async function load(): Promise<void> {
    setLoading(true)
    setError(null)
    try {
      const choices = await api.maintenanceConversations()
      setConversations(choices)
      setSelected((previous) =>
        choices.some(({ sessionId }) => sessionId === previous)
          ? previous
          : (choices[0]?.sessionId ?? '')
      )
    } catch {
      setError('Les conversations de maintenance sont indisponibles pour le moment.')
    } finally {
      setLoading(false)
    }
  }

  async function save(conversation: { sessionId: string; workspaceId: string }): Promise<void> {
    setSaving(true)
    setError(null)
    try {
      onSave(
        await api.setupMaintenance({
          sessionId: conversation.sessionId,
          workspaceId: conversation.workspaceId,
          automatic
        })
      )
    } catch {
      setError('Choisis une conversation Codex dans un espace Git dédié à Pegolotti.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Collapsible className="rounded-md border border-border">
      <CollapsibleTrigger variant="row" className="justify-start px-4">
        Coordination de maintenance
        <span className="ml-auto text-xs font-normal text-muted-foreground">
          {settings.automaticSince
            ? 'Tâches automatiques'
            : settings.coordinator
              ? 'Tâches à la demande'
              : 'À configurer'}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 border-t border-border px-4 py-3">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void load()}
          disabled={loading || saving}
        >
          {loading ? 'Chargement des conversations…' : 'Choisir une conversation'}
        </Button>
        {conversations &&
          (conversations.length ? (
            <RecordSelect
              label="Conversation Codex"
              value={selected}
              onChange={setSelected}
              options={conversations.map(({ sessionId, label }) => [sessionId, label])}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              Ouvre une conversation Codex dans un espace Git dédié à Pegolotti.
            </p>
          ))}
        <Label className="gap-2 text-sm">
          <Checkbox
            checked={automatic}
            disabled={saving}
            onCheckedChange={(enabled) => setAutomatic(enabled === true)}
          />
          Ouvrir automatiquement les tâches de maintenance
        </Label>
        <Button
          type="button"
          size="sm"
          disabled={saving || (!chosen && !settings.coordinator)}
          onClick={() => {
            const conversation = chosen ?? settings.coordinator
            if (conversation) {
              void save(conversation)
            }
          }}
        >
          {saving ? 'Enregistrement…' : 'Enregistrer'}
        </Button>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}

const taskStatuses: Record<PegolottiLogTask['status'], string> = {
  pending: 'En attente',
  ready: 'Prête',
  dispatched: 'Affectée',
  completed: 'Terminée',
  failed: 'Échec',
  blocked: 'Bloquée'
}

const logAgentName = (role: PegolottiLogTask['role']): string =>
  role === 'connectors' ? 'Agent Connecteurs' : 'Agent développeur'

export function pegolottiLogTaskLabel(task: PegolottiLogTask): string {
  return `${task.role ? logAgentName(task.role) : 'Tâche'} · ${taskStatuses[task.status]}`
}

export function PegolottiLogTaskActions({
  api,
  log,
  configured,
  expertMode,
  work
}: {
  api: PegolottiLogMaintenanceApi
  log: PegolottiLog
  configured: boolean
  expertMode: boolean
  work?: PegolottiOrchestratedWork
}): React.JSX.Element | null {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [checked, setChecked] = useState<{
    dispatchId: string
    result: PegolottiMaintenanceInspection
  } | null>(null)
  if (log.category !== 'incident' || (!configured && !log.task)) {
    return null
  }
  const task = log.task
  const workerTitle = logAgentName(task?.role)
  const inspected = checked && checked.dispatchId === task?.dispatchId ? checked.result : null
  const inspection =
    inspected && inspected.status !== 'desktop-source-reviewed'
      ? inspected
      : task?.sourceReview?.signedVersions
        ? task.sourceReview
        : (inspected ?? task?.sourceReview)
  async function run(
    action: 'create' | 'launch' | 'focus' | 'inspect' | 'release' | 'install'
  ): Promise<void> {
    setPending(true)
    setError(null)
    try {
      if (action === 'focus' && work?.conversation) {
        await openPegolottiOrchestratedWork(work, workerTitle)
      } else if (action === 'focus' && expertMode && task?.dispatchId) {
        openOrchestrationWorker(
          {
            dispatchId: task.dispatchId,
            title: workerTitle,
            worktreeId: null,
            chatSessionId: null
          },
          { kind: 'local' }
        )
      } else if ((action === 'release' || action === 'install') && task?.dispatchId) {
        const result =
          action === 'release'
            ? await api.importSignedRelease(log.id)
            : await api.installSignedRelease(log.id)
        if (result.status === 'recorded') {
          setChecked({ dispatchId: task.dispatchId, result: result.review })
        } else if (result.status === 'refused') {
          setError(releaseRefusal[result.reason])
        } else if (result.status === 'unavailable') {
          setError(result.message)
        }
      } else if (action === 'inspect' && task?.dispatchId) {
        setChecked({
          dispatchId: task.dispatchId,
          result: await api.inspectMaintenanceCandidate(log.id)
        })
      } else if (action === 'launch') {
        await api.startMaintenanceWorker(log.id)
      } else {
        await api.openMaintenanceTask(log.id)
      }
    } catch {
      setError(
        action === 'launch'
          ? 'Le diagnostic nécessite une conversation de maintenance et une version du code enregistrée dans Git.'
          : action === 'release' || action === 'install'
            ? 'Le dossier de publication n’a pas pu être vérifié.'
            : 'La tâche de maintenance n’a pas pu être ouverte.'
      )
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {configured && !task && (
        <Button variant="outline" size="sm" disabled={pending} onClick={() => void run('create')}>
          Créer une tâche de diagnostic
        </Button>
      )}
      {expertMode &&
        configured &&
        task &&
        (task.status === 'pending' || task.status === 'ready') && (
          <Button variant="outline" size="sm" disabled={pending} onClick={() => void run('launch')}>
            Démarrer l’{workerTitle}
          </Button>
        )}
      {(work?.conversation || (expertMode && task?.dispatchId)) && (
        <Button variant="outline" size="sm" disabled={pending} onClick={() => void run('focus')}>
          {work?.conversation ? 'Voir la conversation' : 'Voir l’agent'}
        </Button>
      )}
      {expertMode && configured && task?.status === 'completed' && task.dispatchId && (
        <Button variant="outline" size="sm" disabled={pending} onClick={() => void run('inspect')}>
          Examiner le correctif
        </Button>
      )}
      {expertMode &&
        task?.role === 'developer' &&
        inspection?.status === 'desktop-source-reviewed' &&
        !inspection.signedVersions && (
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => void run('release')}
          >
            Vérifier une livraison signée
          </Button>
        )}
      {inspection && (
        <p role="status" className="basis-full text-xs text-muted-foreground">
          {pegolottiCandidateStatus(inspection, expertMode)}
        </p>
      )}
      {expertMode &&
        inspection?.status === 'desktop-source-reviewed' &&
        inspection.delivery === 'verified' &&
        inspection.signedVersions &&
        getRendererAppPlatform() === 'win32' && (
          <Button size="sm" disabled={pending} onClick={() => void run('install')}>
            Installer la version signée
          </Button>
        )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
