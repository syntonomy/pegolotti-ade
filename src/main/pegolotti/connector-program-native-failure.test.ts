import { expect, it } from 'vitest'
import { runConnectorProgram, type ConnectorProgramBroker } from './connector-program-runtime'
import { SupplierLoginRequired } from './supplier-adapter'
import { connectorProgramSourcePosition } from './connector-program-source-position'
import {
  SupplierPortalContractError,
  SupplierPortalHttpError,
  SupplierPortalTransportError,
  supplierFailureLog
} from './supplier-failure-log'

const operations = [
  { operation: 'read', source: "return broker.read('/document');" },
  { operation: 'render', source: "return broker.render('/document');" },
  { operation: 'write', source: "return broker.write({path:'/cart',encoding:'json',body:{}});" }
] as const

it('reports the failing script line without disclosing the thrown supplier value', async () => {
  const failure: unknown = await runConnectorProgram(
    { source: 'const value = input.secret;\nthrow new Error(value);' },
    { secret: 'private-account token=private-token' }
  ).catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(SupplierPortalContractError)
  expect(connectorProgramSourcePosition(failure)).toMatchObject({ line: 2 })
  expect(String(failure)).not.toContain('private-account')
  expect(String(failure)).not.toContain('private-token')
})

it.each(operations)(
  'preserves native authentication, HTTP and transport errors escaping $operation',
  async ({ operation, source }) => {
    const failures = [
      {
        error: new SupplierLoginRequired('private-account@example.test'),
        diagnostic: { code: 'login-required' }
      },
      {
        error: new SupplierPortalHttpError('private-response-body', 429, '120'),
        diagnostic: {
          code: 'temporary-unavailable',
          httpStatus: 429,
          retryAt: '2026-01-01T00:02:00.000Z'
        }
      },
      {
        error: new SupplierPortalTransportError('private-network-details'),
        diagnostic: { code: 'temporary-unavailable' }
      }
    ]
    for (const { error, diagnostic } of failures) {
      const broker: ConnectorProgramBroker = {
        [operation]: async () => {
          throw error
        }
      }
      const failure = await runConnectorProgram({ source }, {}, broker).catch(
        (cause: unknown) => cause
      )
      expect(failure).toBe(error)
      expect(supplierFailureLog(failure, Date.parse('2026-01-01T00:00:00.000Z'))).toEqual(
        diagnostic
      )
    }
  }
)

it('exposes only the bounded broker code inside the VM and permits deliberate recovery', async () => {
  const result = await runConnectorProgram(
    {
      source: `try { broker.read('/private'); }
catch (error) { return {message:error.message,cause:typeof error.cause,status:typeof error.status,retryAfter:typeof error.retryAfter}; }`
    },
    {},
    {
      read: async () => {
        throw new SupplierPortalHttpError('private-account token=private-token', 503)
      }
    }
  )
  expect(result).toEqual({
    message: 'program-broker-rejected',
    cause: 'undefined',
    status: 'undefined',
    retryAfter: 'undefined'
  })
  expect(JSON.stringify(result)).not.toContain('private-account')
  expect(JSON.stringify(result)).not.toContain('private-token')
})

it('keeps a new program error incompatible after recovering from a native transport failure', async () => {
  const failure = await runConnectorProgram(
    {
      source: `try { broker.read('/private'); } catch (error) {}
throw new Error('program-private-account');`
    },
    {},
    {
      read: async () => {
        throw new SupplierPortalTransportError('private-transport')
      }
    }
  ).catch((cause: unknown) => cause)
  expect(failure).toBeInstanceOf(SupplierPortalContractError)
  expect(supplierFailureLog(failure)).toEqual({ code: 'incompatible-response' })
  expect(failure instanceof Error && failure.message).toContain('program-execution-failed')
  expect(failure instanceof Error && failure.message).not.toContain('private-account')
})

it('uses the exact rethrown VM error rather than the most recent native error or a copied message', async () => {
  const earlier = new SupplierLoginRequired('private-account')
  const later = new SupplierPortalHttpError('private-body', 503)
  const broker: ConnectorProgramBroker = {
    read: async (path) => {
      throw path === '/first' ? earlier : later
    }
  }
  const original = await runConnectorProgram(
    {
      source: `let original;
try { broker.read('/first'); } catch (error) { original = error; }
try { broker.read('/second'); } catch (error) {}
throw original;`
    },
    {},
    broker
  ).catch((cause: unknown) => cause)
  expect(original).toBe(earlier)
  const copied = await runConnectorProgram(
    {
      source: `try { broker.read('/first'); }
catch (error) { throw new Error(error.message); }`
    },
    {},
    broker
  ).catch((cause: unknown) => cause)
  expect(copied).toBeInstanceOf(SupplierPortalContractError)
  expect(copied).not.toBe(earlier)
})
