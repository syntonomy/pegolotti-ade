import { ArrowRight } from 'lucide-react'
import { toast } from 'sonner'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import { useAppStore } from '@/store'
import {
  samePegolottiOrchestratedWork,
  type PegolottiOrchestratedWork
} from '../../../../../shared/pegolotti-orchestrated-work'
import { formatPegolottiDate } from '../pegolotti-format'
import { orchestratedWorkLabels, orchestratedWorkTitle } from './world-orchestrated-work'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'

export async function openPegolottiOrchestratedWork(
  selected: PegolottiOrchestratedWork,
  actorName: string,
  onOpened?: () => void
): Promise<void> {
  const current = () => {
    const state = useAppStore.getState()
    return state.activeOrcaProfileId === selected.profileId && !state.orcaProfileSwitching
  }
  if (!current()) {
    return
  }
  const update = await window.api.pegolotti?.orchestratedWork().catch(() => undefined)
  if (!current()) {
    return
  }
  const work = update?.activity?.work.find((entry) =>
    samePegolottiOrchestratedWork(selected, entry)
  )
  if (!work || update?.profileId !== selected.profileId) {
    toast.error(translate('pegolotti.desktop.bd14e45b8d07', 'This task is no longer running.'))
    return
  }
  if (work.conversation) {
    await openPegolottiConversation({
      ...work.conversation,
      profileId: work.profileId,
      target: { kind: 'local' },
      displayName: actorName,
      onOpened
    })
    return
  }
  const { profileId, taskId, dispatchId, runId } = work
  const opened =
    work.task.kind === 'connector-request'
      ? requestPegolottiNavigation({ destination: 'suppliers', connectorRequest: work.task.card })
      : requestPegolottiNavigation({
          destination: 'logs',
          incidentWork: { profileId, taskId, dispatchId, runId }
        })
  if (opened) {
    onOpened?.()
  }
}

export function PegolottiOrchestratedActivity({
  work,
  actorName,
  onOpened
}: {
  work: readonly PegolottiOrchestratedWork[]
  actorName: string
  onOpened?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <ul className="divide-y divide-border">
      {work.map((entry) => (
        <li
          key={entry.dispatchId}
          className="flex flex-wrap items-center justify-between gap-2 py-1.5"
        >
          <div className="min-w-0">
            <p className="text-sm">{orchestratedWorkTitle(entry)}</p>
            <p className="text-xs text-muted-foreground">
              {orchestratedWorkLabels[entry.state]}
              {entry.observedAt &&
                ` · ${formatPegolottiDate(new Date(entry.observedAt).toISOString())}`}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => void openPegolottiOrchestratedWork(entry, actorName, onOpened)}
          >
            {entry.conversation
              ? t('pegolotti.desktop.744beacbf132', 'View conversation')
              : t('pegolotti.desktop.5a09a154c26d', 'View task')}{' '}
            <ArrowRight aria-hidden="true" />
          </Button>
        </li>
      ))}
    </ul>
  )
}
