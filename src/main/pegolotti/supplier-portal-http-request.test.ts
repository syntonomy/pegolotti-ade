import { EventEmitter } from 'node:events'
import type { Session } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { requestSupplierPortal, supplierPortalForm } from './supplier-portal-http-request'
import { connectorRecipeDiagnostic } from './connector-recipe-diagnostic'
import { SupplierPortalTransportError } from './supplier-failure-log'
import { pegolottiConnectorRecipeDiagnosticSchema } from '../../shared/pegolotti-connector-recipe-diagnostic'

const host = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('electron', () => ({ net: { request: host.request } }))
const origin = 'https://supplier.example.com'
const url = new URL('/catalogue', origin)

function connection(retry = true, lifetime = new AbortController().signal) {
  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the HTTP owner forwards this opaque Session to mocked net.request.
    session: {} as Session,
    name: 'Fournisseur',
    readUrl: (value: string) => new URL(value),
    lifetime,
    ...(retry && { retryReadUrl: () => true })
  }
}

function response(status: number, body: string, headers: Record<string, string> = {}) {
  host.request.mockImplementationOnce(() => {
    const request = Object.assign(new EventEmitter(), {
      abort() {},
      setHeader() {},
      followRedirect() {},
      end() {
        queueMicrotask(() => {
          const incoming = Object.assign(new EventEmitter(), { statusCode: status, headers })
          request.emit('response', incoming)
          incoming.emit('data', Buffer.from(body))
          incoming.emit('end')
        })
      }
    })
    return request
  })
}

function disconnected(beforeError?: () => void) {
  host.request.mockImplementationOnce(() => {
    const request = Object.assign(new EventEmitter(), {
      abort() {},
      setHeader() {},
      followRedirect() {},
      end() {
        queueMicrotask(() => {
          beforeError?.()
          request.emit(
            'error',
            new Error('net::ERR_CONNECTION_RESET https://private.test/?token=secret')
          )
        })
      }
    })
    return request
  })
}

afterEach(() => {
  host.request.mockReset()
})

it('completes an explicitly safe GET after network and server failures', async () => {
  disconnected()
  response(503, 'unavailable')
  response(200, 'all products')
  expect(await (await requestSupplierPortal(connection(), url)).text()).toBe('all products')
})

it('does not replay an unqualified GET or a cart POST even when another attempt could succeed', async () => {
  disconnected()
  response(200, 'unexpected duplicate')
  await expect(requestSupplierPortal(connection(false), url)).rejects.toMatchObject({
    transport: { reason: 'network', networkCode: 'ERR_CONNECTION_RESET' }
  })
  host.request.mockReset()
  disconnected()
  response(200, 'unexpected duplicate')
  await expect(
    requestSupplierPortal(
      connection(),
      url,
      supplierPortalForm(new URLSearchParams({ qty: '1' }), false)
    )
  ).rejects.toMatchObject({ transport: { reason: 'network' } })
})

it('returns authentication refusals and long server retry instructions without replay', async () => {
  response(403, 'forbidden')
  response(200, 'unexpected retry')
  expect((await requestSupplierPortal(connection(), url)).status).toBe(403)
  host.request.mockReset()
  response(429, 'wait', { 'retry-after': '3600' })
  response(200, 'unexpected retry')
  expect((await requestSupplierPortal(connection(), url)).status).toBe(429)
})

it('stops read recovery when the owning session is cancelled', async () => {
  const controller = new AbortController()
  disconnected(() => controller.abort(new Error('session-cancelled')))
  response(200, 'unexpected retry')
  await expect(
    requestSupplierPortal(connection(true, controller.signal), url)
  ).rejects.not.toBeInstanceOf(SupplierPortalTransportError)
})

it('does not begin another attempt beyond the caller budget', async () => {
  disconnected()
  response(200, 'unexpected retry')
  await expect(
    requestSupplierPortal({ ...connection(), readDeadline: 0 }, url)
  ).rejects.toMatchObject({ transport: { reason: 'timeout', attempts: 1 } })
})

it('exhausts bounded recovery with a useful diagnostic without disclosing native error text', async () => {
  disconnected()
  disconnected()
  disconnected()
  const failure = await requestSupplierPortal(connection(), url).catch((error) => error)
  const diagnostic = pegolottiConnectorRecipeDiagnosticSchema.parse(
    connectorRecipeDiagnostic(failure, 'portal')
  )
  expect(diagnostic).toMatchObject({
    code: 'temporary-unavailable',
    transport: {
      reason: 'network',
      networkCode: 'ERR_CONNECTION_RESET',
      attempts: 3
    }
  })
  expect(JSON.stringify(diagnostic)).not.toContain('secret')
})

it('preserves a successful cart POST authorized separately from read routes', async () => {
  response(200, 'cart updated')
  const reply = await requestSupplierPortal(
    { ...connection(), readUrl: () => null },
    new URL('/cart-write', origin),
    supplierPortalForm(new URLSearchParams({ qty: '2' }), false)
  )
  expect(await reply.text()).toBe('cart updated')
})
