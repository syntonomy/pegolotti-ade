import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { CONNECTOR_PROGRAM_AUTHORING_EXAMPLE } from './connector-program-authoring'
import { runSupplierConnectorProgram } from './connector-program'
import { connectorProgramReadCache } from './connector-program-read-cache'

// Guards audit finding WEB-07: HFS fetched each product page about four times per catalogue import.
it('fetches a product listed in two categories once per catalogue import', async () => {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    ...CONNECTOR_PROGRAM_AUTHORING_EXAMPLE,
    programs: {
      catalogue: {
        source: `
          const replies = broker.readMany(['/api/product?reference=a', '/api/product?reference=b']);
          return replies.map(function(reply) { return JSON.parse(reply.body).reference; });
        `,
        reads: [{ path: '/api/product', queryParameters: { reference: null } }]
      }
    }
  })
  const fetched: string[] = []
  const transport = {
    read: async (url: string) => {
      fetched.push(new URL(url).searchParams.get('reference')!)
      const response = Response.json({ reference: new URL(url).searchParams.get('reference') })
      Object.defineProperty(response, 'url', { value: url })
      return response
    }
  }
  const cache = connectorProgramReadCache(undefined, 'account', true)
  const promotions = await runSupplierConnectorProgram(
    manifest,
    'catalogue',
    { path: '/promotions' },
    transport,
    undefined,
    cache
  )
  const category = await runSupplierConnectorProgram(
    manifest,
    'catalogue',
    { path: '/boissons' },
    transport,
    undefined,
    connectorProgramReadCache(cache, 'account', false)
  )
  expect([promotions, category]).toEqual([
    ['a', 'b'],
    ['a', 'b']
  ])
  expect(fetched.sort()).toEqual(['a', 'b'])
  await runSupplierConnectorProgram(
    manifest,
    'catalogue',
    { path: '/promotions' },
    transport,
    undefined,
    connectorProgramReadCache(cache, 'account', true)
  )
  expect(fetched).toHaveLength(4)
})
