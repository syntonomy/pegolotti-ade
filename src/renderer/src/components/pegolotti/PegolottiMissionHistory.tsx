import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import {
  PEGOLOTTI_MISSION_HISTORY_STATES,
  type PegolottiMissionHistoryEntry,
  type PegolottiMissionHistoryPage,
  type PegolottiMissionHistoryQuery,
  type PegolottiMissionHistoryState
} from '../../../../shared/pegolotti-missions'
import { WorkerActivityRow } from '../bots/WorkerActivityRow'

import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'

const stateLabels: Record<PegolottiMissionHistoryState, string> = {
  get open() {
    return translate('pegolotti.missionHistory.stateOpen', 'In progress')
  },
  get completed() {
    return translate('pegolotti.missionHistory.stateCompleted', 'Done')
  },
  get failed() {
    return translate('pegolotti.missionHistory.stateFailed', 'Failed')
  },
  get stopped() {
    return translate('pegolotti.missionHistory.stateStopped', 'Stopped')
  },
  get cancelled() {
    return translate('pegolotti.missionHistory.stateCancelled', 'Cancelled')
  }
}

const dateFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })

function MissionHistoryRow({
  entry,
  profileId,
  expertMode,
  onOpened
}: {
  entry: PegolottiMissionHistoryEntry
  profileId: string
  expertMode: boolean
  onOpened: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { worker, workerConversation, originConversation, specialist, coordinator } = entry
  const destination = workerConversation ?? originConversation
  const distinctOrigin =
    originConversation &&
    workerConversation &&
    workerConversation.sessionId !== originConversation.sessionId
      ? originConversation
      : null
  return (
    <li className="border-b border-border px-1 py-1.5 last:border-b-0">
      <WorkerActivityRow
        dispatchId={entry.id}
        title={entry.title}
        dot={null}
        running={entry.state === 'open'}
        coordinator={coordinator ?? entry.owner}
        workspaceId={worker?.worktreeId ?? null}
        worker={worker}
        canStop={false}
        onOpen={
          destination
            ? () => void openPegolottiConversation({ ...destination, profileId, onOpened })
            : undefined
        }
        detail={
          <span className="block space-y-1 text-2xs text-muted-foreground">
            <span className="block">
              {coordinator && specialist && coordinator !== specialist
                ? `${coordinator} → ${specialist}`
                : (specialist ?? coordinator ?? entry.owner)}
            </span>
            <span className="block">
              {stateLabels[entry.state]}
              {Number.isFinite(entry.at) && ` · ${dateFormat.format(entry.at)}`}
              {!workerConversation &&
                originConversation &&
                t('pegolotti.desktop.760fb0d0f7a0', ' · Original thread')}
            </span>
            {expertMode && worker?.summary && (
              <span className="block wrap-anywhere whitespace-pre-wrap">{worker.summary}</span>
            )}
            {expertMode && worker && (
              <span className="block wrap-anywhere">
                {t('pegolotti.desktop.9eee99a198cc', 'Task')} {worker.taskId}
              </span>
            )}
          </span>
        }
      />
      {distinctOrigin && (
        <Button
          variant="ghost"
          size="sm"
          className="ml-6"
          onClick={() => void openPegolottiConversation({ ...distinctOrigin, profileId, onOpened })}
        >
          {t('pegolotti.desktop.6c0c0e0b31e0', 'Original thread')}
        </Button>
      )}
    </li>
  )
}

export function PegolottiMissionHistory({
  profileId,
  expertMode,
  onOpened
}: {
  profileId: string
  expertMode: boolean
  onOpened: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const periods = [
    {
      value: 'all',
      label: t('pegolotti.desktop.c640695ad22b', 'All dates')
    },
    {
      value: '1',
      label: t('pegolotti.desktop.aa22a5f5a468', 'Last 24 hours')
    },
    {
      value: '7',
      label: t('pegolotti.desktop.47d09e2d8651', 'Last 7 days')
    },
    {
      value: '30',
      label: t('pegolotti.desktop.8b3117b9c6e7', 'Last 30 days')
    }
  ]
  const [ownerId, setOwnerId] = useState('all')
  const [state, setState] = useState('all')
  const [period, setPeriod] = useState('all')
  const [search, setSearch] = useState('')
  const [cursors, setCursors] = useState<number[]>([])
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<{
    key: string
    page: PegolottiMissionHistoryPage | null
  }>()
  const pegolotti = window.api.pegolotti
  const before = cursors.at(-1)
  const key = JSON.stringify([profileId, ownerId, state, period, search, before])
  const page = !pegolotti ? null : result?.key === key ? result.page : undefined
  const owners = result?.page?.owners ?? []

  useEffect(() => {
    if (before !== undefined || !pegolotti) {
      return
    }
    let refresh: number | undefined
    const stop = window.api.runtime?.onOrchestrationSessionWorkersChanged?.(() => {
      if (refresh == null) {
        refresh = window.setTimeout(() => {
          refresh = undefined
          setRevision((value) => value + 1)
        }, 300)
      }
    })
    return () => {
      window.clearTimeout(refresh)
      stop?.()
    }
  }, [before, pegolotti, profileId])

  useEffect(() => {
    if (!pegolotti) {
      return
    }
    let current = true
    const days: PegolottiMissionHistoryQuery['days'] =
      period === '1' ? 1 : period === '7' ? 7 : period === '30' ? 30 : undefined
    const timer = window.setTimeout(
      () => {
        void pegolotti
          .missionHistory({
            profileId,
            ownerId: ownerId === 'all' ? undefined : ownerId,
            state: PEGOLOTTI_MISSION_HISTORY_STATES.find((value) => value === state),
            days,
            search,
            before
          })
          .then(
            (loaded) => {
              if (current) {
                setResult({ key, page: loaded })
              }
            },
            () => {
              if (current) {
                setResult({ key, page: null })
              }
            }
          )
      },
      search ? 200 : 0
    )
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [before, key, ownerId, pegolotti, period, profileId, revision, search, state])

  function changeFilter(set: (value: string) => void, value: string): void {
    set(value)
    setCursors([])
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <Input
            aria-label={t('pegolotti.desktop.9a288d1be1ad', 'Search for work')}
            placeholder={t('pegolotti.desktop.6de64f2ff811', 'Search for work…')}
            value={search}
            maxLength={100}
            onChange={(event) => changeFilter(setSearch, event.target.value)}
          />
          <Button
            variant="outline"
            size="icon"
            className="shrink-0"
            aria-label={t('pegolotti.desktop.380f136f23fe', 'Refresh history')}
            onClick={() => setRevision((value) => value + 1)}
          >
            <RefreshCw aria-hidden="true" />
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Select value={ownerId} onValueChange={(value) => changeFilter(setOwnerId, value)}>
            <SelectTrigger
              className="col-span-2 w-full"
              aria-label={t('pegolotti.desktop.fedc42a96602', 'Assistant or task')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">
                {t('pegolotti.desktop.79279074c570', 'All assistants and tasks')}
              </SelectItem>
              {owners.map((owner) => (
                <SelectItem key={owner.id} value={owner.id}>
                  {owner.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={state} onValueChange={(value) => changeFilter(setState, value)}>
            <SelectTrigger
              className="w-full"
              aria-label={t('pegolotti.desktop.1d46df9dd7ff', 'Work status')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">
                {t('pegolotti.desktop.97f1a9a48fac', 'All statuses')}
              </SelectItem>
              {PEGOLOTTI_MISSION_HISTORY_STATES.map((value) => (
                <SelectItem key={value} value={value}>
                  {stateLabels[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={period} onValueChange={(value) => changeFilter(setPeriod, value)}>
            <SelectTrigger
              className="w-full"
              aria-label={t('pegolotti.desktop.0d3ba2d50a5b', 'Work period')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {periods.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {page === undefined ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('pegolotti.desktop.48a53ee7cef4', 'Loading history…')}
        </p>
      ) : page === null ? (
        <p role="alert" className="text-sm text-destructive">
          {t('pegolotti.desktop.d7a6e8bd5947', 'Could not load history.')}
        </p>
      ) : page.entries.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('pegolotti.desktop.61c3608a9290', 'No saved work matches these filters.')}
        </p>
      ) : (
        <ul
          className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto"
          aria-label={t('pegolotti.desktop.bf2fa6584707', 'Work')}
        >
          {page.entries.map((entry) => (
            <MissionHistoryRow
              key={entry.id}
              entry={entry}
              profileId={profileId}
              expertMode={expertMode}
              onOpened={onOpened}
            />
          ))}
        </ul>
      )}
      {(cursors.length > 0 || (page && page.next !== null)) && (
        <nav
          className="mt-auto flex justify-between gap-2"
          aria-label={t('pegolotti.desktop.c24c58f6cec3', 'History pages')}
        >
          <Button
            variant="outline"
            size="sm"
            disabled={cursors.length === 0}
            onClick={() => setCursors((previous) => previous.slice(0, -1))}
          >
            <ArrowLeft aria-hidden="true" />
            {t('pegolotti.desktop.912a1c2f2a19', 'Previous')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!page?.next}
            onClick={() => {
              const next = page?.next
              if (next) {
                setCursors((previous) => [...previous, next])
              }
            }}
          >
            {t('pegolotti.desktop.556581e61d0d', 'Next')}
            <ArrowRight aria-hidden="true" />
          </Button>
        </nav>
      )}
    </div>
  )
}
