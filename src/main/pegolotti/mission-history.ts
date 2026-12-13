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
import type { ConnectorDeliveryOutcome } from './connector-delivery-outcomes'
import { easyCmdActivationKey } from './connector-easycmd-activation'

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
  receipts AS (
    SELECT json_extract(value, '$.key') AS key, json_extract(value, '$.state') AS state FROM json_each(?8)
  ),
  attempts AS (
    SELECT d.rowid AS seq, d.id, d.task_id, matches.owner_session,
      d.creator_orca_session_id, d.assignee_orca_session_id,
      d.status, d.last_failure, t.status AS task_status,
      CASE WHEN json_valid(t.result) THEN json_extract(t.result, '$.kind') END AS task_result_kind,
      COALESCE(d.completed_at, d.dispatched_at, d.created_at) AS recorded_at,
      COALESCE(NULLIF(t.task_title, ''), NULLIF(t.display_name, '')) AS title,
      d.id = (
        SELECT latest.id FROM dispatch_contexts latest
        WHERE latest.task_id = d.task_id ORDER BY latest.rowid DESC LIMIT 1
      ) AS is_latest
    FROM matches
    JOIN dispatch_contexts d ON d.id = matches.id
    LEFT JOIN tasks t ON t.id = d.task_id AND t.run_id = d.run_id
    WHERE (?2 IS NULL OR d.rowid < ?2)
  ),
  history AS (
    SELECT seq, id, task_id, owner_session, creator_orca_session_id, assignee_orca_session_id,
      recorded_at, title,
      CASE
        WHEN task_status = 'blocked' AND status <> 'completed'
          AND task_result_kind = 'pegolotti-connector-request-cancelled' AND is_latest
          THEN 'cancelled'
        -- A connector attempt succeeded only if its delivery was activated, whatever its worker reported.
        WHEN status IN ('completed', 'failed', 'circuit_broken') AND receipt_state IS NOT NULL
          THEN receipt_state
        WHEN last_failure IN ('abandoned', 'stopped') AND status = 'failed' THEN 'stopped'
        WHEN status = 'completed' THEN 'completed'
        WHEN status IN ('failed', 'circuit_broken') THEN 'failed'
        ELSE 'open'
      END AS state
    FROM (
      SELECT attempts.*, COALESCE(
        (SELECT state FROM receipts WHERE key = attempts.id),
        CASE WHEN is_latest
          THEN (SELECT state FROM receipts WHERE key = easy_cmd_activation_key(task_id)) END
      ) AS receipt_state
      FROM attempts
    )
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
  coordinators: readonly PegolottiMaintenanceCoordinator[] = [],
  receipts: readonly ConnectorDeliveryOutcome[] = []
): { rows: HistoryRow[]; next: number | null } {
  if (sessions.length === 0 && coordinators.length === 0) {
    return { rows: [], next: null }
  }
  db.db.function('fold_catalogue_text', foldCatalogueText)
  db.db.function('mission_history_title', (title) =>
    typeof title === 'string' ? missionHistoryTitle(title) : title
  )
  db.db.function('easy_cmd_activation_key', (taskId) =>
    typeof taskId === 'string' ? easyCmdActivationKey(taskId) : null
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
      JSON.stringify(coordinators),
      JSON.stringify(receipts)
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
  readReceipts: () => Promise<readonly ConnectorDeliveryOutcome[]> = async () => []
): Promise<PegolottiMissionHistoryPage> {
  await runtime.ensureStructuredAgentSessionHost()
  assertCurrentProfile()
  const store = getStructuredAgentSessionHost()?.deps.store
  if (!store) {
    return { entries: [], owners: [], next: null }
  }
  const db = runtime.getOrchestrationDb()
  const [coordinatorSnapshot, receipts] = await Promise.all([readCoordinators(), readReceipts()])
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
    eligibleCoordinators,
    receipts
  )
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
    if (!owner) {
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
        state: row.state,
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
