import { EventEmitter } from 'node:events'
import type { Session } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import {
  requestSupplierPortal,
  supplierPortalForm,
  type SupplierPortalPost
} from './supplier-portal-http-request'
import { SupplierPortalPacer } from './supplier-portal-pacer'
import { connectorRecipeDiagnostic } from './connector-recipe-diagnostic'
import { SupplierPortalContextError, SupplierPortalTransportError } from './supplier-failure-log'
import { pegolottiConnectorRecipeDiagnosticSchema } from '../../shared/pegolotti-connector-recipe-diagnostic'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { CONNECTOR_PROGRAM_AUTHORING_EXAMPLE } from './connector-program-authoring'
import { runSupplierConnectorProgram } from './connector-program'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'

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
  vi.useRealTimers()
})

// The session sends every request through its pacer, which retries only qualified reads.
function paced(
  owner: ReturnType<typeof connection> & { readDeadline?: number },
  target: URL,
  post?: SupplierPortalPost
) {
  return new SupplierPortalPacer(owner.lifetime, owner.readDeadline).request(
    () => requestSupplierPortal(owner, target, post),
    Boolean(!post && owner.retryReadUrl?.())
  )
}

async function settle<T>(pending: Promise<T>): Promise<T> {
  let done = false
  const tracked = pending.finally(() => {
    done = true
  })
  tracked.catch(() => undefined)
  for (let step = 0; !done && step < 100; step++) {
    await vi.advanceTimersByTimeAsync(1_000)
  }
  return tracked
}

function runReadProgram(source: string) {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    ...CONNECTOR_PROGRAM_AUTHORING_EXAMPLE,
    origin,
    routes: { account: '/account', catalogue: '/catalogue' },
    programs: { catalogue: { source } }
  })
  return runSupplierConnectorProgram(
    manifest,
    'catalogue',
    {},
    {
      read: (path) => paced(connection(), new URL(path))
    }
  )
}

it('completes an explicitly safe GET after network and server failures', async () => {
  vi.useFakeTimers()
  disconnected()
  response(503, 'unavailable')
  response(200, 'all products')
  expect(await (await settle(paced(connection(), url))).text()).toBe('all products')
})

it('does not replay an unqualified GET or a cart POST even when another attempt could succeed', async () => {
  disconnected()
  response(200, 'unexpected duplicate')
  await expect(paced(connection(false), url)).rejects.toMatchObject({
    transport: { reason: 'network', networkCode: 'ERR_CONNECTION_RESET' }
  })
  host.request.mockReset()
  disconnected()
  response(200, 'unexpected duplicate')
  await expect(
    paced(connection(), url, supplierPortalForm(new URLSearchParams({ qty: '1' }), false))
  ).rejects.toMatchObject({ transport: { reason: 'network' } })
})

it('returns authentication refusals and long server retry instructions without replay', async () => {
  response(403, 'forbidden')
  response(200, 'unexpected retry')
  expect((await paced(connection(), url)).status).toBe(403)
  host.request.mockReset()
  response(429, 'wait', { 'retry-after': '3600' })
  response(200, 'unexpected retry')
  expect((await paced(connection(), url)).status).toBe(429)
})

it('stops read recovery when the owning session is cancelled', async () => {
  const controller = new AbortController()
  disconnected(() => controller.abort(new Error('session-cancelled')))
  response(200, 'unexpected retry')
  await expect(paced(connection(true, controller.signal), url)).rejects.not.toBeInstanceOf(
    SupplierPortalTransportError
  )
})

it('does not begin another attempt beyond the caller budget', async () => {
  disconnected()
  response(200, 'unexpected retry')
  await expect(paced({ ...connection(), readDeadline: 0 }, url)).rejects.toMatchObject({
    transport: { reason: 'timeout', attempts: 1 }
  })
})

it('exhausts bounded recovery with a useful diagnostic without disclosing native error text', async () => {
  vi.useFakeTimers()
  disconnected()
  disconnected()
  disconnected()
  const failure = await settle(paced(connection(), url)).catch((error) => error)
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

it('rejects native read recovery after the programme owner loses its authority', async () => {
  let authorized = true
  disconnected(() => {
    authorized = false
  })
  response(200, '{"cents":153}')
  const pending = withPegolottiDatabaseAuthority(
    () => {
      if (!authorized) {
        throw new SupplierPortalContextError('The programme owner changed.')
      }
    },
    () => runReadProgram("return JSON.parse(broker.read('/catalogue').body);")
  )
  await expect(pending).rejects.toBeInstanceOf(SupplierPortalContextError)
})

it('includes a recovered GET in the programme request budget', async () => {
  disconnected()
  for (let index = 0; index < 128; index++) {
    response(200, '{"cents":153}')
  }
  await expect(
    runReadProgram(`
      for (let index = 0; index < 128; index++) {
        broker.read('/catalogue');
      }
      return {accepted:true};
    `)
  ).rejects.toThrow('program-request-limit')
})
