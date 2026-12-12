import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PegolottiConnectionStatus } from '../../shared/pegolotti'
import type { SupplierAdapter } from './supplier-adapter'
import { SupplierSessionKeepAlive } from './supplier-session-keep-alive'

const supplier = (id: string): SupplierAdapter => ({
  id,
  name: id,
  description: '',
  verifyAccount: async () => 'acct',
  usesNativeSession: () => true
})

let keepAlive: SupplierSessionKeepAlive | undefined

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  keepAlive?.stop()
  vi.useRealTimers()
})

it('reads only connected suppliers and stops once none is left', async () => {
  const statuses = new Map<string, PegolottiConnectionStatus>([
    ['khadispal', 'connected'],
    ['metro', 'needs_login']
  ])
  const verify = vi.fn(async (adapter: SupplierAdapter) => {
    statuses.set(adapter.id, 'needs_login')
  })
  keepAlive = new SupplierSessionKeepAlive({
    suppliers: () => [supplier('khadispal'), supplier('metro')],
    status: (id) => statuses.get(id),
    verify,
    busy: () => false,
    awaitsSignIn: () => false
  })
  keepAlive.start()

  await vi.advanceTimersByTimeAsync(15 * 60_000)
  expect(verify.mock.calls.map(([adapter]) => adapter.id)).toEqual(['khadispal'])

  await vi.advanceTimersByTimeAsync(60 * 60_000)
  expect(verify).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})

it('skips a busy supplier on that tick', async () => {
  const verify = vi.fn(async (_adapter: SupplierAdapter) => {})
  keepAlive = new SupplierSessionKeepAlive({
    suppliers: () => [supplier('khadispal'), supplier('metro')],
    status: () => 'connected',
    verify,
    busy: (id) => id === 'metro',
    awaitsSignIn: () => false
  })
  keepAlive.start()

  await vi.advanceTimersByTimeAsync(15 * 60_000)
  expect(verify.mock.calls.map(([adapter]) => adapter.id)).toEqual(['khadispal'])
})
