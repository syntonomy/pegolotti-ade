import type { PegolottiMaintenanceCoordinator } from './maintenance-coordinator'

export function samePegolottiCoordinator(
  left: PegolottiMaintenanceCoordinator,
  right: PegolottiMaintenanceCoordinator | null | undefined
): boolean {
  return (
    left.runId === right?.runId &&
    left.sessionId === right.sessionId &&
    left.workspaceId === right.workspaceId &&
    left.connectorMode === right.connectorMode
  )
}
