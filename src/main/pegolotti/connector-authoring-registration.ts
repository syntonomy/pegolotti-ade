import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import {
  createOrcaSessionId,
  isOrcaSessionId
} from '../../shared/agent-session/identity/orca-session-address'
import { withPegolottiRequestDatabase } from './database-worker/pegolotti-request-database'
import { connectorRegistryTableExists } from './connector-registry-table'
import { connectorRegistryPath } from './connector-activation-schema'
import type { PegolottiMaintenanceCoordinator } from './incident-orchestration'

const table = 'pegolottiConnectorAuthoringRegistration'
const nativeTable = 'pegolottiConnectorNativeAuthoringRegistration'

export function reservePegolottiConnectorSession(
  profileDirectory: string,
  mode?: 'native'
): string {
  const registration = mode === 'native' ? nativeTable : table
  mkdirSync(profileDirectory, { recursive: true, mode: 0o700 })
  return withPegolottiRequestDatabase(
    connectorRegistryPath(profileDirectory),
    { timeout: 1000 },
    (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS ${registration} (
      slot INTEGER PRIMARY KEY CHECK (slot = 1), sessionId TEXT NOT NULL, workspaceId TEXT, runId TEXT
    )`)
      db.prepare(`INSERT OR IGNORE INTO ${registration} (slot, sessionId) VALUES (1, ?)`).run(
        createOrcaSessionId(randomUUID)
      )
      const sessionId = db
        .prepare(`SELECT sessionId FROM ${registration} WHERE slot = 1`)
        .get()?.sessionId
      if (typeof sessionId !== 'string' || !isOrcaSessionId(sessionId)) {
        throw new Error('L’identité locale de l’Agent Connecteurs est invalide.')
      }
      return sessionId
    }
  )
}

export function savePegolottiConnectorCoordinator(
  profileDirectory: string,
  coordinator: PegolottiMaintenanceCoordinator
): void {
  const registration = coordinator.connectorMode === 'native' ? nativeTable : table
  return withPegolottiRequestDatabase(
    connectorRegistryPath(profileDirectory),
    { timeout: 1000 },
    (db) => {
      const { changes } = db
        .prepare(`UPDATE ${registration} SET workspaceId = ?, runId = ?
      WHERE slot = 1 AND sessionId = ? AND (workspaceId IS NULL OR workspaceId = ?)`)
        .run(
          coordinator.workspaceId,
          coordinator.runId,
          coordinator.sessionId,
          coordinator.workspaceId
        )
      if (Number(changes) !== 1) {
        throw new Error('La conversation de l’Agent Connecteurs ne correspond plus à ce profil.')
      }
    }
  )
}

export function readPegolottiConnectorCoordinator(
  profileDirectory: string
): PegolottiMaintenanceCoordinator | null {
  return readPegolottiConnectorCoordinators(profileDirectory)[0] ?? null
}

export function readPegolottiConnectorCoordinators(
  profileDirectory: string
): PegolottiMaintenanceCoordinator[] {
  const path = connectorRegistryPath(profileDirectory)
  if (!existsSync(path)) {
    return []
  }
  return withPegolottiRequestDatabase(path, { readonly: true, timeout: 1000 }, (db) => {
    return [nativeTable, table].flatMap((registration) => {
      if (!connectorRegistryTableExists(db, registration)) {
        return []
      }
      const value = db
        .prepare(`SELECT sessionId, workspaceId, runId FROM ${registration} WHERE slot = 1`)
        .get()
      return typeof value?.sessionId === 'string' &&
        isOrcaSessionId(value.sessionId) &&
        typeof value.workspaceId === 'string' &&
        typeof value.runId === 'string'
        ? [
            {
              sessionId: value.sessionId,
              workspaceId: value.workspaceId,
              runId: value.runId,
              ...(registration === nativeTable && { connectorMode: 'native' as const })
            }
          ]
        : []
    })
  })
}
