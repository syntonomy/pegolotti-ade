import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import {
  createOrcaSessionId,
  isOrcaSessionId
} from '../../shared/agent-session/identity/orca-session-address'
import Database from '../sqlite/sync-database'
import { connectorRegistryTableExists } from './connector-activation-record'
import { connectorRegistryPath } from './connector-activation-schema'
import type { PegolottiMaintenanceCoordinator } from './incident-orchestration'

const table = 'pegolottiConnectorAuthoringRegistration'

export function reservePegolottiConnectorSession(profileDirectory: string): string {
  mkdirSync(profileDirectory, { recursive: true, mode: 0o700 })
  const db = new Database(connectorRegistryPath(profileDirectory), { timeout: 1000 })
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS ${table} (
      slot INTEGER PRIMARY KEY CHECK (slot = 1), sessionId TEXT NOT NULL, workspaceId TEXT, runId TEXT
    )`)
    db.prepare(`INSERT OR IGNORE INTO ${table} (slot, sessionId) VALUES (1, ?)`).run(
      createOrcaSessionId(randomUUID)
    )
    const sessionId = db.prepare(`SELECT sessionId FROM ${table} WHERE slot = 1`).get()?.sessionId
    if (typeof sessionId !== 'string' || !isOrcaSessionId(sessionId)) {
      throw new Error('L’identité locale de l’Agent Connecteurs est invalide.')
    }
    return sessionId
  } finally {
    db.close()
  }
}

export function savePegolottiConnectorCoordinator(
  profileDirectory: string,
  coordinator: PegolottiMaintenanceCoordinator
): void {
  const db = new Database(connectorRegistryPath(profileDirectory), { timeout: 1000 })
  try {
    const { changes } = db
      .prepare(`UPDATE ${table} SET workspaceId = ?, runId = ?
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
  } finally {
    db.close()
  }
}

export function readPegolottiConnectorCoordinator(
  profileDirectory: string
): PegolottiMaintenanceCoordinator | null {
  const path = connectorRegistryPath(profileDirectory)
  if (!existsSync(path)) {
    return null
  }
  const db = new Database(path, { readonly: true, timeout: 1000 })
  try {
    if (!connectorRegistryTableExists(db, table)) {
      return null
    }
    const value = db
      .prepare(`SELECT sessionId, workspaceId, runId FROM ${table} WHERE slot = 1`)
      .get()
    return typeof value?.sessionId === 'string' &&
      isOrcaSessionId(value.sessionId) &&
      typeof value.workspaceId === 'string' &&
      typeof value.runId === 'string'
      ? { sessionId: value.sessionId, workspaceId: value.workspaceId, runId: value.runId }
      : null
  } finally {
    db.close()
  }
}
