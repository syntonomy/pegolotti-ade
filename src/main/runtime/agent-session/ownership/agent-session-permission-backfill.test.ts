import { stopStructuredAgentSessionRuntime } from '../installation/structured-agent-session-runtime'

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { foundAgentSessionRecord } from '../records/agent-session-record-founding'
import {
  openTestAgentSessionRecordStore,
  closeTestAgentSessionRecordStores
} from '../records/agent-session-record-store-test-harness'
import {
  seedTestAgentSessionRecordStore,
  withTestAgentSessionDatabase
} from '../records/agent-session-record-store-persistence.test-fixture'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'orca-permission-backfill-'))
})
afterEach(async () => {
  await stopStructuredAgentSessionRuntime()
  vi.restoreAllMocks()
  await closeTestAgentSessionRecordStores()
  await rm(root, { recursive: true, force: true })
})

function record(provider: string, options?: Record<string, string>) {
  return foundAgentSessionRecord(
    {
      sessionId: `session-${provider}`,
      provider,
      location: {
        executionHostId: 'local',
        workspaceId: 'folder-1',
        workspaceKind: 'folder',
        wslDistro: null
      },
      accountHome: {
        variable: provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME',
        path: '/account'
      },
      ...(options ? { options } : {})
    },
    { claimKeyId: 'key-1', now: 1 }
  )
}

describe('existing chat permission backfill', () => {
  it('persists the managed chat upgrade while keeping an ordinary chat on Ask', async () => {
    const managed = record('codex', { permissionMode: 'ask' })
    const ordinary = {
      ...managed,
      sessionId: 'ordinary-chat',
      lease: { ...managed.lease, sessionId: 'ordinary-chat' }
    }
    await seedTestAgentSessionRecordStore(root, { records: [managed, ordinary] })
    const store = await openTestAgentSessionRecordStore(root)

    await store.backfillChatPermissionModes(
      () => false,
      (row) => (row.sessionId === 'session-codex' ? 'full-access' : undefined)
    )

    const reopened = await openTestAgentSessionRecordStore(root, { mode: 'observe' })
    expect(reopened.getRecord('session-codex')?.permissionMode).toBe('full-access')
    expect(reopened.getRecord('ordinary-chat')?.permissionMode).toBe('ask')
  })

  it('does not upgrade a chat whose writer reservation changes while the migration waits', async () => {
    const managed = record('codex', { permissionMode: 'ask' })
    await seedTestAgentSessionRecordStore(root, { records: [managed] })
    const store = await openTestAgentSessionRecordStore(root)
    const acquiring = store.reserveOwner({
      sessionId: managed.sessionId,
      location: managed.location,
      provider: 'codex',
      accountHome: managed.accountHome,
      expectedFence: managed.lease.runtimeFence,
      spawnToken: 'new-writer',
      claimKeyId: 'key-1',
      handoffOperationId: null,
      probe: { outcome: 'reservation-unused' },
      operation: {
        callerKey: 'client',
        operationId: '1700000000000-00000000000000000000000000000001',
        fingerprint: 'new-writer'
      },
      now: 1700000000000
    })
    const migration = store.backfillChatPermissionModes(
      () => false,
      () => 'full-access'
    )
    await acquiring
    await migration

    const reopened = await openTestAgentSessionRecordStore(root, { mode: 'observe' })
    expect(reopened.getRecord('session-codex')?.permissionMode).toBe('ask')
  })

  it('rolls back every row if saving fails, then succeeds on the next startup pass', async () => {
    await seedTestAgentSessionRecordStore(root, { records: [record('claude'), record('codex')] })
    const store = await openTestAgentSessionRecordStore(root)
    await withTestAgentSessionDatabase(root, (db) =>
      db.exec(
        "CREATE TRIGGER refuse_backfill_write BEFORE UPDATE ON agent_session_records WHEN NEW.session_id = 'session-codex' BEGIN SELECT RAISE(ABORT, 'disk full'); END"
      )
    )
    await expect(store.backfillChatPermissionModes(() => true)).rejects.toThrow('disk full')
    expect(store.listRecords().every((row) => row.permissionMode === undefined)).toBe(true)
    expect(
      (await openTestAgentSessionRecordStore(root, { mode: 'observe' }))
        .listRecords()
        .every((row) => row.permissionMode === undefined)
    ).toBe(true)
    await withTestAgentSessionDatabase(root, (db) => db.exec('DROP TRIGGER refuse_backfill_write'))
    await store.backfillChatPermissionModes(() => true)
    expect(store.listRecords().every((row) => row.permissionMode === 'full-access')).toBe(true)
  })
})
