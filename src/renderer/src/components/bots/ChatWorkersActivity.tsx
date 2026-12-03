import { useTranslate } from '@/i18n/use-translate'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import { useFocusedChatWorkers, type FocusedChatWorkerScope } from '@/lib/focused-chat-workers'
import { openOrchestrationWorker } from '@/lib/open-orchestration-worker'
import { canStopOrchestrationWorker } from '@/lib/stop-orchestration-worker'
import { sessionWorkerLook } from '@/lib/orchestration-session-worker-status'
import {
  sessionWorkerIsRunning,
  type OrchestrationSessionWorker
} from '../../../../shared/orchestration-session-workers'
import { ActivitySection, workersHeading } from './ActivitySection'
import { WorkerActivityRow } from './WorkerActivityRow'

/** The focused chat's workers: open ones (counted only while working), then those that ended; all under "Workers" once none is open. */
export function ChatWorkersActivity({
  scope,
  onOpened
}: { scope?: FocusedChatWorkerScope; onOpened?: () => void } = {}): React.JSX.Element | null {
  const t = useTranslate()
  const { tab, target, workers } = useFocusedChatWorkers(true, scope)
  if (!tab || workers.length === 0) {
    return scope ? (
      <p role="status" className="px-4 py-3 text-sm text-muted-foreground">
        {tab
          ? t('pegolotti.assistants.db59aac77cff', 'No work shown for this conversation.')
          : t('pegolotti.assistants.14c9ad7ab31d', 'Open a conversation to view its work.')}
      </p>
    ) : null
  }
  const chatName = tab.customLabel ?? tab.label
  const origin = t('bots.activity.startedIn', 'Started in {{name}}', { name: chatName })
  const running = workers.filter(sessionWorkerIsRunning)
  const ended = workers.filter((worker) => !sessionWorkerIsRunning(worker))

  function open(worker: OrchestrationSessionWorker): (() => void) | undefined {
    if (!scope) {
      return () => openOrchestrationWorker(worker, target)
    }
    const { chatSessionId, worktreeId } = worker
    if (chatSessionId && worktreeId) {
      return () =>
        void openPegolottiConversation({
          profileId: scope.profileId,
          sessionId: chatSessionId,
          worktreeId,
          target,
          displayName: worker.title,
          onOpened
        })
    }
    return undefined
  }

  const row = (worker: OrchestrationSessionWorker): React.JSX.Element => (
    <WorkerActivityRow
      key={worker.dispatchId}
      dispatchId={worker.dispatchId}
      title={worker.title}
      dot={null}
      running={sessionWorkerIsRunning(worker)}
      origin={origin}
      coordinator={chatName}
      workspaceId={worker.worktreeId}
      worker={worker}
      detail={
        scope && worker.summary ? (
          <span className="block text-2xs text-muted-foreground wrap-anywhere whitespace-pre-wrap">
            {worker.summary}
          </span>
        ) : undefined
      }
      canStop={!scope && canStopOrchestrationWorker(target)}
      onOpen={open(worker)}
    />
  )
  return (
    <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 py-3">
      {running.length > 0 ? (
        <>
          <ActivitySection
            title={
              scope
                ? t('pegolotti.assistants.2cfdd0454be5', 'In progress')
                : workersHeading(
                    running.filter((worker) => sessionWorkerLook(worker).group === 'working')
                      .length,
                    t
                  )
            }
          >
            {running.map(row)}
          </ActivitySection>
          {ended.length > 0 ? (
            <ActivitySection
              title={
                scope
                  ? t('pegolotti.assistants.a11404c7248f', 'Completed work')
                  : t('bots.activity.completed', 'Completed')
              }
            >
              {ended.map(row)}
            </ActivitySection>
          ) : null}
        </>
      ) : (
        <ActivitySection
          title={
            scope ? t('pegolotti.assistants.a11404c7248f', 'Completed work') : workersHeading(0, t)
          }
        >
          {ended.map(row)}
        </ActivitySection>
      )}
    </div>
  )
}
