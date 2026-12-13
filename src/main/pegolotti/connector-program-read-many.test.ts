import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { CONNECTOR_PROGRAM_AUTHORING_EXAMPLE } from './connector-program-authoring'
import { runSupplierConnectorProgram } from './connector-program'
import { connectorRecipeDiagnostic } from './connector-recipe-diagnostic'
import { supplierFailureLog, SupplierPortalContextError } from './supplier-failure-log'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import { SupplierLoginRequired } from './supplier-adapter'

function manifest(source: string) {
  return pegolottiDeclarativeSupplierManifestSchema.parse({
    ...CONNECTOR_PROGRAM_AUTHORING_EXAMPLE,
    programs: {
      catalogue: {
        source,
        reads: [{ path: '/api/product', queryParameters: { reference: null } }]
      }
    }
  })
}
function reply(url: string, value: unknown) {
  const response = Response.json(value)
  Object.defineProperty(response, 'url', { value: url })
  return response
}

it('executes grouped GETs through the real VM and preserves input order when replies finish out of order', async () => {
  const definition = manifest(`
    const replies = broker.readMany(['/api/product?reference=c', '/api/product?reference=a', '/api/product?reference=b']);
    const rows = replies.map(function(reply) { return JSON.parse(reply.body); });
    return {references: rows.map(function(row) {return row.reference;}), cents: rows.reduce(function(sum,row){return sum+row.cents;},0)};
  `)
  const prices = new Map([
    ['a', 153],
    ['b', 699],
    ['c', 250]
  ])
  const result = await runSupplierConnectorProgram(
    definition,
    'catalogue',
    {},
    {
      read: async (url) => {
        const reference = new URL(url).searchParams.get('reference')!
        if (reference === 'c') {
          await new Promise<void>((resolve) => queueMicrotask(() => queueMicrotask(resolve)))
        }
        return reply(url, { reference, cents: prices.get(reference) })
      }
    }
  )
  expect(result).toEqual({ references: ['c', 'a', 'b'], cents: 1102 })
})

it('refuses an unauthorized batch destination through the same GET route policy', async () => {
  const failure = await runSupplierConnectorProgram(
    manifest(`
    return broker.readMany(['/api/product?reference=a', 'https://outside.example.com/forbidden?token=private-value']);
  `),
    'catalogue',
    {},
    { read: async (url) => reply(url, { accepted: true }) }
  ).catch((error: unknown) => error)
  expect(connectorRecipeDiagnostic(failure, 'portal')).toMatchObject({
    code: 'incompatible-response',
    request: { route: '/forbidden', queryKeys: ['token'], failureCode: 'program-route-rejected' }
  })
  expect(JSON.stringify(connectorRecipeDiagnostic(failure, 'portal'))).not.toContain(
    'private-value'
  )
})

it('retains the failing GET redirect instead of a successful sibling route through Asyncify', async () => {
  const failure = await runSupplierConnectorProgram(
    manifest(`
    return broker.readMany(['/api/product?reference=bad', '/api/product?reference=good']);
  `),
    'catalogue',
    {},
    {
      read: async (url) =>
        reply(
          new URL(url).searchParams.get('reference') === 'bad'
            ? 'https://outside.example.com/unsafe?token=private-value'
            : url,
          {}
        )
    }
  ).catch((error: unknown) => error)
  const diagnostic = connectorRecipeDiagnostic(failure, 'portal')
  expect(diagnostic).toMatchObject({
    code: 'incompatible-response',
    request: { route: '/unsafe', queryKeys: ['token'], failureCode: 'program-redirect-rejected' }
  })
  expect(JSON.stringify(diagnostic)).not.toContain('private-value')
})

it('rejects the whole group when its captured profile authority is revoked during a GET', async () => {
  let authorized = true
  const pending = withPegolottiDatabaseAuthority(
    () => {
      if (!authorized) {
        throw new SupplierPortalContextError('The profile authority changed.')
      }
    },
    () =>
      runSupplierConnectorProgram(
        manifest(`
    return broker.readMany(['/api/product?reference=a','/api/product?reference=b','/api/product?reference=c','/api/product?reference=d']);
  `),
        'catalogue',
        {},
        {
          read: async (url) => {
            authorized = false
            return reply(url, {})
          }
        }
      )
  )
  expect(supplierFailureLog(await pending.catch((error: unknown) => error))).toEqual({
    code: 'operation-failed',
    catalogueReason: 'portal-context-missing'
  })
})

it('rejects the whole group with native login-required when a sibling GET returns HTTP 401', async () => {
  const failure = await runSupplierConnectorProgram(
    manifest(`
    return broker.readMany(['/api/product?reference=public', '/api/product?reference=protected']);
  `),
    'catalogue',
    {},
    {
      read: async (url) => {
        const response = Response.json(
          { accepted: true },
          {
            status: new URL(url).searchParams.get('reference') === 'protected' ? 401 : 200
          }
        )
        Object.defineProperty(response, 'url', { value: url })
        return response
      }
    }
  ).catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(SupplierLoginRequired)
  expect(supplierFailureLog(failure)).toEqual({ code: 'login-required' })
})
