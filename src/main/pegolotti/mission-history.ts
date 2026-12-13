import type { AgentSessionExecutionLocation } from '../../shared/agent-session/lifecycle/agent-session-record'
import { isPegolottiBotTemplate } from '../../shared/bots/bot-template-catalog/pegolotti'
import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import type { PegolottiMaintenanceCoordinator } from '../../shared/pegolotti-logs'
import type {
  PegolottiMissionHistoryEntry,
  PegolottiMissionHistoryPage,
  PegolottiMissionHistoryQuery,
  PegolottiMissionHistoryState
} from '../../shared/pegolotti-missions'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { currentRunCoordinatorOrcaSessionId } from '../runtime/orchestration/db/runs/run-coordinator-orca-session'
import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readDispatchWorkers } from '../runtime/rpc/methods/orchestration/worker/session-workers-method'
import { missionWorkspaces } from './missions'
import { foldCatalogueText } from './supplier-catalogue'
import { missionHistoryTitle } from './mission-history-title'
import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import { readPegolottiConnectorTaskRequest } from './connector-task-request'

const PAGE_SIZE = 20

const HISTORY_SQL = `
  WITH RECURSIVE links(id, owner_session) AS (
    SELECT id, creator_orca_session_id FROM dispatch_contexts
      WHERE creator_orca_session_id IN (SELECT value FROM json_each(?1))
    UNION
    SELECT id, assignee_orca_session_id FROM dispatch_contexts
      WHERE assignee_orca_session_id IN (SELECT value FROM json_each(?1))
    UNION
    SELECT d.id, 'run:' || d.run_id FROM dispatch_contexts d
      JOIN json_each(?7) source ON d.run_id = json_extract(source.value, '$.runId')
        AND d.creator_orca_session_id = json_extract(source.value, '$.sessionId')
    UNION
    SELECT child.id, links.owner_session
      FROM dispatch_contexts child JOIN links ON child.creator_dispatch_id = links.id
  ),
  matches AS (
    SELECT id, MIN(owner_session) AS owner_session FROM links GROUP BY id
  ),
  history AS (
    SELECT d.rowid AS seq, d.id, d.task_id, matches.owner_session,
      d.creator_orca_session_id, d.assignee_orca_session_id,
      COALESCE(d.completed_at, d.dispatched_at, d.created_at) AS recorded_at,
      COALESCE(NULLIF(t.task_title, ''), NULLIF(t.display_name, '')) AS title,
      CASE
        WHEN t.status = 'blocked' AND d.status <> 'completed'
          AND (CASE WHEN json_valid(t.result) THEN json_extract(t.result, '$.kind') END)
            = 'pegolotti-connector-request-cancelled'
          AND d.id = (
            SELECT latest.id FROM dispatch_contexts latest
            WHERE latest.task_id = d.task_id ORDER BY latest.rowid DESC LIMIT 1
          ) THEN 'cancelled'
        WHEN d.last_failure IN ('abandoned', 'stopped') AND d.status = 'failed' THEN 'stopped'
        WHEN d.status = 'completed' THEN 'completed'
        WHEN d.status IN ('failed', 'circuit_broken') THEN 'failed'
        ELSE 'open'
      END AS state
    FROM matches
    JOIN dispatch_contexts d ON d.id = matches.id
    LEFT JOIN tasks t ON t.id = d.task_id AND t.run_id = d.run_id
    WHERE (?2 IS NULL OR d.rowid < ?2)
  )
  SELECT * FROM history
  WHERE (?3 IS NULL OR state = ?3)
    AND (?4 IS NULL OR julianday(recorded_at) >= julianday(?4))
    AND (?5 = '' OR instr(fold_catalogue_text(mission_history_title(COALESCE(title, task_id))), ?5) > 0)
  ORDER BY seq DESC
  LIMIT ?6`

type HistoryRow = {
  seq: number
  id: string
  task_id: string
  owner_session: string
  creator_orca_session_id: string | null
  assignee_orca_session_id: string | null
  recorded_at: string
  title: string | null
  state: PegolottiMissionHistoryState
}

export function readMissionDispatchPage(
  db: OrchestrationDb,
  sessions: readonly string[],
  query: PegolottiMissionHistoryQuery,
  now = Date.now(),
  coordinators: readonly PegolottiMaintenanceCoordinator[] = []
): { rows: HistoryRow[]; next: number | null } {
  if (sessions.length === 0 && coordinators.length === 0) {
    return { rows: [], next: null }
  }
  db.db.function('fold_catalogue_text', foldCatalogueText)
  db.db.function('mission_history_title', (title) =>
    typeof title === 'string' ? missionHistoryTitle(title) : title
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these columns and states are projected by HISTORY_SQL.
  const matches = db.db
    .prepare(HISTORY_SQL)
    .all(
      JSON.stringify(sessions),
      query.before ?? null,
      query.state ?? null,
      query.days ? new Date(now - query.days * 86_400_000).toISOString() : null,
      foldCatalogueText(query.search ?? ''),
      PAGE_SIZE + 1,
      JSON.stringify(coordinators)
    ) as HistoryRow[]
  const rows = matches.slice(0, PAGE_SIZE)
  return { rows, next: matches.length > PAGE_SIZE ? (rows.at(-1)?.seq ?? null) : null }
}

const localHistoryWorkspaces = ({ location }: { location: AgentSessionExecutionLocation }) =>
  isNativeLocalLocation(location) && location.workspaceKind === 'folder'
    ? [location.workspaceId]
    : []

export async function readPegolottiMissionHistory(
  runtime: OrcaRuntimeService,
  directory: string,
  query: PegolottiMissionHistoryQuery,
  readCoordinators: () =>
    | readonly PegolottiMaintenanceCoordinator[]
    | Promise<readonly PegolottiMaintenanceCoordinator[]>,
  assertCurrentProfile: () => void,
  readReceipt?: (dispatchId: string) => Promise<PegolottiConnectorReceipt | null>
): Promise<PegolottiMissionHistoryPage> {
  await runtime.ensureStructuredAgentSessionHost()
  assertCurrentProfile()
  const store = getStructuredAgentSessionHost()?.deps.store
  if (!store) {
    return { entries: [], owners: [], next: null }
  }
  const db = runtime.getOrchestrationDb()
  const coordinatorSnapshot = await readCoordinators()
  assertCurrentProfile()
  const coordinators = coordinatorSnapshot.filter((coordinator) => {
    const record = store.getRecord(coordinator.sessionId)
    const run = db.getRun(coordinator.runId)
    return (
      record &&
      isNativeLocalLocation(record.location) &&
      record.location.workspaceId === coordinator.workspaceId &&
      run &&
      currentRunCoordinatorOrcaSessionId(run) === coordinator.sessionId
    )
  })
  const coordinatorOwner = {
    id: 'native-coordinators',
    label: 'Connecteurs et maintenance'
  }
  const owners = [
    ...runtime.bots
      .list()
      .filter((bot) => bot.pegolottiManagedRole || isPegolottiBotTemplate(bot.templateId))
      .map((bot) => ({
        id: `assistant:${bot.id}`,
        label: bot.name,
        workspaceId: folderWorkspaceKey(bot.folderWorkspaceId),
        homeSessionId: bot.chatSessionId
      })),
    ...missionWorkspaces(runtime, directory, { includeArchived: true }).map((mission) => ({
      id: `mission:${mission.id}`,
      label: mission.name,
      workspaceId: folderWorkspaceKey(mission.id),
      homeSessionId: null
    }))
  ]
  const sessionOwners = new Map<string, (typeof owners)[number]>()
  for (const owner of owners) {
    const sessions = store.conversationsKeyedBy(localHistoryWorkspaces, owner.workspaceId)
    for (const session of sessions) {
      sessionOwners.set(session.sessionId, owner)
    }
    if (owner.homeSessionId && !store.getRecord(owner.homeSessionId)) {
      sessionOwners.set(owner.homeSessionId, owner)
    }
  }
  const sessionIds = [...sessionOwners].flatMap(([id, owner]) =>
    !query.ownerId || query.ownerId === owner.id ? [id] : []
  )
  const eligibleCoordinators =
    !query.ownerId || query.ownerId === coordinatorOwner.id ? coordinators : []
  const { rows, next } = readMissionDispatchPage(
    db,
    sessionIds,
    query,
    Date.now(),
    eligibleCoordinators
  )
  // A connector attempt succeeded only if its delivery was activated, whatever its worker reported.
  const receiptStates = new Map<string, PegolottiMissionHistoryState>()
  for (const row of rows) {
    if (
      readReceipt &&
      (row.state === 'completed' || row.state === 'failed' || row.state === 'stopped') &&
      readPegolottiConnectorTaskRequest(runtime, row.task_id)
    ) {
      const receipt = await readReceipt(row.id).catch(() => null)
      if (receipt) {
        receiptStates.set(row.id, receipt.status === 'activated' ? 'completed' : 'failed')
      }
    }
  }
  assertCurrentProfile()
  const workers = await readDispatchWorkers(
    runtime,
    rows.map(({ id }) => id)
  )
  assertCurrentProfile()
  const byDispatch = new Map(workers.map((worker) => [worker.dispatchId, worker]))

  function nativeConversation(
    sessionId: string | null,
    name: string,
    worktreeId?: string | null
  ): PegolottiMissionHistoryEntry['originConversation'] {
    const record = sessionId ? store?.getRecord(sessionId) : null
    return record &&
      isNativeLocalLocation(record.location) &&
      (!worktreeId || record.location.workspaceId === worktreeId)
      ? {
          sessionId: record.sessionId,
          worktreeId: record.location.workspaceId,
          target: { kind: 'local' },
          displayName: record.conversationName ?? name
        }
      : null
  }

  const entries = rows.flatMap((row): PegolottiMissionHistoryEntry[] => {
    const owner = row.owner_session.startsWith('run:')
      ? coordinatorOwner
      : sessionOwners.get(row.owner_session)
    const state = receiptStates.get(row.id) ?? row.state
    if (!owner || (query.state && state !== query.state)) {
      return []
    }
    const worker = byDispatch.get(row.id) ?? null
    const coordinator = row.creator_orca_session_id
      ? (sessionOwners.get(row.creator_orca_session_id)?.label ?? null)
      : null
    const specialist = row.assignee_orca_session_id
      ? (sessionOwners.get(row.assignee_orca_session_id)?.label ?? null)
      : null
    const title = missionHistoryTitle(worker?.title ?? row.title ?? row.task_id)
    const workerConversation =
      worker?.host === 'remote' &&
      worker.chatSessionId &&
      worker.worktreeId &&
      worker.hostEnvironmentId
        ? {
            sessionId: worker.chatSessionId,
            worktreeId: worker.worktreeId,
            target: { kind: 'environment' as const, environmentId: worker.hostEnvironmentId },
            displayName: title
          }
        : nativeConversation(
            worker?.chatSessionId ?? row.assignee_orca_session_id,
            title,
            worker?.worktreeId
          )
    return [
      {
        id: row.id,
        title,
        state,
        at: Date.parse(exposeUtcTimestamp(row.recorded_at) ?? row.recorded_at),
        owner: owner.label,
        coordinator,
        specialist,
        worker,
        workerConversation,
        originConversation: nativeConversation(row.creator_orca_session_id, coordinator ?? title)
      }
    ]
  })
  return {
    entries,
    owners: [
      ...owners.map(({ id, label }) => ({ id, label })),
      ...(coordinators.length ? [coordinatorOwner] : [])
    ],
    next
  }
}
