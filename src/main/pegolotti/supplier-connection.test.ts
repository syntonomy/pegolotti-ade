import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as workerThreadChildProcess from '../worker-thread-child-process/worker-thread-child-process'
import { SupplierStorage } from './database-worker/supplier-storage-client'
import { SupplierConnections } from './supplier-connection'
import { SupplierLoginRequired, type SupplierAdapter } from './supplier-adapter'

vi.mock('../worker-thread-child-process/worker-thread-child-process', async (original) => ({
  ...(await original<typeof workerThreadChildProcess>()),
  canSpawnOnWorkerThread: () => false
}))

const id = 'connector-1234567890abcdef'
let root = ''
let parent = ''
let storage: SupplierStorage
let connections: SupplierConnections

beforeEach(async () => {
  parent = await realpath(tmpdir())
  root = await mkdtemp(join(parent, 'pegolotti-automatic-sign-in-'))
  storage = new SupplierStorage(root, [{ id, name: 'Fournisseur fictif', description: '' }])
  await storage.ready
  await storage.bindAccount(id, 'acct-1')
  connections = new SupplierConnections(storage, () => '2040-01-15T13:00:00.000Z')
})

afterEach(async () => {
  connections?.stop()
  storage?.dispose()
  if (root && dirname(root) === parent) {
    await rm(root, { recursive: true, force: true })
  }
})

it('signs in again once after an expired session and keeps reading the same account', async () => {
  const verifyAccount = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new SupplierLoginRequired('Session expirée'))
    .mockResolvedValue('acct-1')
  const signInAutomatically = vi.fn(async () => 'submitted' as const)
  const persistSession = vi.fn(async () => {})
  const supplier: SupplierAdapter = {
    id,
    name: 'Fournisseur fictif',
    description: '',
    verifyAccount,
    signInAutomatically,
    persistSession
  }

  await expect(connections.verify(supplier, true)).resolves.toBe('acct-1')

  expect((await connections.read(id)).connectionStatus).toBe('connected')
  expect(signInAutomatically).toHaveBeenCalledTimes(1)
  expect(persistSession).toHaveBeenCalledTimes(1)
  expect(connections.reconnectNotice(id)).toBeNull()
})

it('tries a captcha portal once per episode and keeps one reconnect notice until connected', async () => {
  let signedIn = false
  const signInAutomatically = vi.fn(async () => 'captcha' as const)
  const supplier: SupplierAdapter = {
    id,
    name: 'Fournisseur fictif',
    description: '',
    verifyAccount: async () => {
      if (!signedIn) {
        throw new SupplierLoginRequired('Session expirée')
      }
      return 'acct-1'
    },
    signInAutomatically
  }

  await expect(connections.verify(supplier, true)).rejects.toBeInstanceOf(SupplierLoginRequired)
  await expect(connections.verify(supplier, true)).rejects.toBeInstanceOf(SupplierLoginRequired)

  expect(signInAutomatically).toHaveBeenCalledTimes(1)
  expect(connections.reconnectNotice(id)).not.toBeNull()
  signedIn = true
  await expect(connections.verify(supplier, true)).resolves.toBe('acct-1')
  expect(connections.reconnectNotice(id)).toBeNull()
})
