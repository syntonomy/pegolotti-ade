import { afterEach, expect, it, vi } from 'vitest'
import { SupplierPortalPacingPause } from './supplier-failure-log'
import { SupplierPortalPacer } from './supplier-portal-pacer'
import {
  createSupplierPortalPass,
  withStoredSupplierPortalWait,
  withSupplierPortalDocumentRead
} from './supplier-portal-pass'

afterEach(() => {
  vi.useRealTimers()
})

it('keeps honouring a long portal wait in later passes and owner reads without contacting the portal', async () => {
  vi.useFakeTimers({ now: Date.parse('2040-01-15T12:00:00.000Z') })
  const pacer = new SupplierPortalPacer(new AbortController().signal)
  const read = vi.fn(
    async () => new Response(null, { status: 429, headers: { 'retry-after': '3600' } })
  )
  const first = createSupplierPortalPass()
  await expect(first.run(() => pacer.request(read, true))).rejects.toEqual(
    new SupplierPortalPacingPause('2040-01-15T13:00:00.000Z')
  )
  expect(first.resumeAt()).toBe('2040-01-15T13:00:00.000Z')

  const next = createSupplierPortalPass()
  await expect(next.run(() => pacer.request(read, true))).rejects.toBeInstanceOf(
    SupplierPortalPacingPause
  )
  expect(next.resumeAt()).toBe('2040-01-15T13:00:00.000Z')
  await expect(pacer.request(read, false)).rejects.toBeInstanceOf(SupplierPortalPacingPause)
  expect(read).toHaveBeenCalledTimes(1)
})

it('keeps a pass resumable when the portal turns a read away that is not replayed', async () => {
  vi.useFakeTimers({ now: Date.parse('2040-01-15T12:00:00.000Z') })
  const pacer = new SupplierPortalPacer(new AbortController().signal)
  const pass = createSupplierPortalPass()
  const response = await pass.run(() =>
    pacer.request(async () => new Response(null, { status: 503 }), false)
  )
  expect(response.status).toBe(503)
  expect(pass.resumeAt()).toBe('2040-01-15T12:15:00.000Z')
})

it('lets an owner read through while a pass waits between documents', async () => {
  const noon = Date.parse('2040-01-15T12:00:00.000Z')
  vi.useFakeTimers({ now: noon })
  const pacer = new SupplierPortalPacer(new AbortController().signal)
  const read = vi.fn(async () => new Response('ok'))
  const documents = createSupplierPortalPass().run(() =>
    withSupplierPortalDocumentRead(5_000, async () => {
      await pacer.request(read, true)
      await pacer.request(read, true)
    })
  )
  await vi.advanceTimersByTimeAsync(0)
  await pacer.request(read, false)
  expect(read).toHaveBeenCalledTimes(2)
  expect(Date.now()).toBe(noon)
  await vi.advanceTimersByTimeAsync(5_000)
  await documents
  expect(read).toHaveBeenCalledTimes(3)
})

it('lets a pass caller cancel its wait between documents', async () => {
  vi.useFakeTimers({ now: Date.parse('2040-01-15T12:00:00.000Z') })
  const pacer = new SupplierPortalPacer(new AbortController().signal)
  const read = vi.fn(async () => new Response('ok'))
  const caller = new AbortController()
  const pass = createSupplierPortalPass(caller.signal)
  const documents = pass.run(() =>
    withSupplierPortalDocumentRead(80_000, async () => {
      await pacer.request(read, true)
      await pacer.request(read, true)
    })
  )
  const settled = expect(documents).rejects.toBe('stopped')
  await vi.advanceTimersByTimeAsync(1_000)
  caller.abort('stopped')
  await settled
  expect(read).toHaveBeenCalledTimes(1)
  expect(pass.interrupted()).toBe(false)
})

it('holds a new session for a portal wait stored before a restart and stores a new one', async () => {
  vi.useFakeTimers({ now: Date.parse('2040-01-15T12:00:00.000Z') })
  const read = vi.fn(
    async () => new Response(null, { status: 429, headers: { 'retry-after': '7200' } })
  )
  const record = vi.fn()
  const stored = {
    read: () => ({ portalUntil: Date.parse('2040-01-15T13:00:00.000Z'), passUntil: null }),
    record
  }
  await expect(
    withStoredSupplierPortalWait(stored, () =>
      new SupplierPortalPacer(new AbortController().signal).request(read, false)
    )
  ).rejects.toEqual(new SupplierPortalPacingPause('2040-01-15T13:00:00.000Z'))
  expect(read).not.toHaveBeenCalled()

  vi.setSystemTime(Date.parse('2040-01-15T13:00:00.000Z'))
  const response = await withStoredSupplierPortalWait(stored, () =>
    new SupplierPortalPacer(new AbortController().signal).request(read, false)
  )
  expect(response.status).toBe(429)
  expect(record).toHaveBeenCalledWith(Date.parse('2040-01-15T15:00:00.000Z'))
})

it('holds only the background pass for its own resume date, not owner reads on the same session', async () => {
  vi.useFakeTimers({ now: Date.parse('2040-01-15T12:00:00.000Z') })
  const pacer = new SupplierPortalPacer(new AbortController().signal)
  const read = vi.fn(async () => new Response(null, { status: 200 }))
  const background = {
    read: () => ({ portalUntil: null, passUntil: Date.parse('2040-01-15T14:00:00.000Z') }),
    record: vi.fn()
  }
  const pass = createSupplierPortalPass()
  await expect(
    withStoredSupplierPortalWait(background, () => pass.run(() => pacer.request(read, false)))
  ).rejects.toEqual(new SupplierPortalPacingPause('2040-01-15T14:00:00.000Z'))
  const owner = { read: () => ({ portalUntil: null, passUntil: null }), record: vi.fn() }
  const response = await withStoredSupplierPortalWait(owner, () => pacer.request(read, false))
  expect(response.status).toBe(200)
  expect(read).toHaveBeenCalledTimes(1)
})
