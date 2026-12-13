import type { OrchestrationSessionWorker } from './orchestration-session-workers'
import type { RuntimeClientTarget } from './remote-runtime/host-catalog/runtime-client-target'

export const PEGOLOTTI_MISSION_TITLE_MAX = 100
export const PEGOLOTTI_MISSION_OBJECTIVE_MAX = 2_000

export type PegolottiMissionInput = { title: string; objective?: string }

export type PegolottiMission = {
  id: string
  title: string
  objective: string
}
export const PEGOLOTTI_MISSION_HISTORY_STATES = [
  'open',
  'completed',
  'failed',
  'stopped',
  'cancelled'
] as const
export type PegolottiMissionHistoryState = (typeof PEGOLOTTI_MISSION_HISTORY_STATES)[number]

export type PegolottiMissionHistoryQuery = {
  profileId: string
  ownerId?: string
  state?: PegolottiMissionHistoryState
  days?: 1 | 7 | 30
  search?: string
  before?: number
}

type MissionConversation = {
  sessionId: string
  worktreeId: string
  target: RuntimeClientTarget
  displayName: string
}

export type PegolottiMissionHistoryEntry = {
  id: string
  title: string
  state: PegolottiMissionHistoryState
  at: number
  owner: string
  coordinator: string | null
  specialist: string | null
  worker: OrchestrationSessionWorker | null
  workerConversation: MissionConversation | null
  originConversation: MissionConversation | null
}

export type PegolottiMissionHistoryPage = {
  entries: PegolottiMissionHistoryEntry[]
  owners: { id: string; label: string }[]
  next: number | null
}
