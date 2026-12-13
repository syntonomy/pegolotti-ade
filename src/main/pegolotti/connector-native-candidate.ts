import { PEGOLOTTI_CONNECTOR_MANIFEST_MAX_BYTES } from '../../shared/pegolotti-connector-program'
import { createHash } from 'node:crypto'
import { mkdirSync, existsSync } from 'node:fs'
import { z } from 'zod'
import { connectorRegistryPath } from './connector-activation-schema'
import { connectorRegistryTableExists } from './connector-registry-table'
import { withPegolottiRequestDatabase } from './database-worker/pegolotti-request-database'

const table = 'pegolottiConnectorNativeCandidates'
const candidate = z.object({
  taskId: z.string().regex(/^task_[a-f0-9]{12}$/),
  dispatchId: z.string().regex(/^ctx_[a-f0-9]{12}$/),
  sessionId: z.string().min(1).max(256),
  blob: z.string().min(1).max(PEGOLOTTI_CONNECTOR_MANIFEST_MAX_BYTES)
})
export type PegolottiNativeConnectorCandidate = z.infer<typeof candidate> & { sha256: string }

export function saveNativeConnectorCandidate(
  root: string,
  input: z.infer<typeof candidate>
): string {
  const parsed = candidate.parse(input)
  if (Buffer.byteLength(parsed.blob) > PEGOLOTTI_CONNECTOR_MANIFEST_MAX_BYTES) {
    throw new Error('Le manifeste du connecteur dépasse la taille autorisée.')
  }
  const sha256 = createHash('sha256').update(parsed.blob).digest('hex')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  return withPegolottiRequestDatabase(connectorRegistryPath(root), { timeout: 1000 }, (db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS ${table} (
      dispatchId TEXT PRIMARY KEY, taskId TEXT NOT NULL, sessionId TEXT NOT NULL,
      blob TEXT NOT NULL, sha256 TEXT NOT NULL
    )`)
    db.prepare(`INSERT OR IGNORE INTO ${table} (dispatchId, taskId, sessionId, blob, sha256)
      VALUES (?, ?, ?, ?, ?)`).run(
      parsed.dispatchId,
      parsed.taskId,
      parsed.sessionId,
      parsed.blob,
      sha256
    )
    const saved = db.prepare(`SELECT * FROM ${table} WHERE dispatchId = ?`).get(parsed.dispatchId)
    if (
      saved?.taskId !== parsed.taskId ||
      saved.sessionId !== parsed.sessionId ||
      saved.blob !== parsed.blob ||
      saved.sha256 !== sha256
    ) {
      throw new Error('Une autre livraison existe pour cette tentative de connecteur.')
    }
    return sha256
  })
}

export function readNativeConnectorCandidate(
  root: string,
  dispatchId: string
): PegolottiNativeConnectorCandidate | null {
  const path = connectorRegistryPath(root)
  if (!existsSync(path)) {
    return null
  }
  return withPegolottiRequestDatabase(path, { readonly: true, timeout: 1000 }, (db) => {
    if (!connectorRegistryTableExists(db, table)) {
      return null
    }
    const row = db.prepare(`SELECT * FROM ${table} WHERE dispatchId = ?`).get(dispatchId)
    const parsed = candidate.extend({ sha256: z.string().regex(/^[a-f0-9]{64}$/) }).safeParse(row)
    return parsed.success &&
      createHash('sha256').update(parsed.data.blob).digest('hex') === parsed.data.sha256
      ? parsed.data
      : null
  })
}
