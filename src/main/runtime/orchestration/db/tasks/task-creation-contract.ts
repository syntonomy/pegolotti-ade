import type { RunRow } from '../orchestration-records'

export type OrchestrationTaskCreationInput = {
  id?: string
  spec: string
  taskTitle?: string
  displayName?: string
  deps?: string[]
  parentId?: string
  createdByTerminalHandle?: string
  createdByPaneKey?: string
  createdByProcessIncarnation?: string
  createdByRunGeneration?: number
  runId?: string
}

export type OrchestrationTaskCreationPolicy = {
  run: Pick<
    RunRow,
    | 'id'
    | 'consumer_generation'
    | 'coordinator_handle'
    | 'coordinator_pane_key'
    | 'coordinator_orca_session_id'
    | 'coordinator_orca_session_id_generation'
    | 'objective'
    | 'legacy'
  >
  stableSpecPrefix?: string
}

export class OrchestrationTaskCreationRefused extends Error {}
