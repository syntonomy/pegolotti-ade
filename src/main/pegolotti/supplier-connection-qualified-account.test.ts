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

let root = ''
let parent = ''
let storage: SupplierStorage
let connections: SupplierConnections
const supplier: SupplierAdapter = {
  id: 'connector-1234567890abcdef',
  name: 'Fournisseur fictif',
  description: '',
  verifyAccount: async () => 'qualified-account'
}

beforeEach(async () => {
  parent = await realpath(tmpdir())
  root = await mkdtemp(join(parent, 'pegolotti-qualified-account-'))
  storage = new SupplierStorage(root, [supplier])
  await storage.ready
  connections = new SupplierConnections(storage, () => '2040-01-15T13:00:00.000Z')
})

afterEach(async () => {
  connections?.stop()
  storage?.dispose()
  if (root && dirname(root) === parent) {
    await rm(root, { recursive: true, force: true })
  }
})

it('allows a first restored binding only for its qualified account and preserves it on a later mismatch', async () => {
  await expect(connections.verifyForOnboarding(supplier, true, () => true)).resolves.toBeNull()
  expect(await storage.boundAccount(supplier.id)).toBeUndefined()
  await expect(
    connections.verifyForOnboarding(supplier, true, () => true, 'qualified-account')
  ).resolves.toBe('qualified-account')
  expect(await storage.boundAccount(supplier.id)).toBe('qualified-account')

  const other: SupplierAdapter = { ...supplier, verifyAccount: async () => 'other-account' }
  await expect(connections.verify(other, true, 'qualified-account')).rejects.toBeInstanceOf(
    SupplierLoginRequired
  )
  expect(await storage.boundAccount(supplier.id)).toBe('qualified-account')
})

it('does not create a binding when the current account differs from its durable qualification', async () => {
  await expect(
    connections.verifyForOnboarding(supplier, true, () => true, 'other-qualified-account')
  ).resolves.toBeNull()
  expect(await storage.boundAccount(supplier.id)).toBeUndefined()
})

it('does not bind after the deployment authority is revoked during account verification', async () => {
  const entered = Promise.withResolvers<void>()
  const account = Promise.withResolvers<string>()
  const waiting: SupplierAdapter = {
    ...supplier,
    verifyAccount: async () => {
      entered.resolve()
      return account.promise
    }
  }
  let current = true
  const pending = connections.verifyForOnboarding(waiting, true, () => current, 'qualified-account')
  await entered.promise
  current = false
  account.resolve('qualified-account')
  await expect(pending).resolves.toBeNull()
  expect(await storage.boundAccount(supplier.id)).toBeUndefined()
})
