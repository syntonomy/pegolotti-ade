import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { pegolottiConnectorRecipeDiagnosticSchema } from '../../shared/pegolotti-connector-recipe-diagnostic'
import { readConnectorResponse } from './declarative-supplier-response'
import { declarativeCatalogue } from './declarative-supplier-payloads'
import {
  connectorRecipeDiagnostic,
  withConnectorLiveReadStage
} from './connector-recipe-diagnostic'

it.each(['program', 'json', 'rendered'] as const)(
  'identifies malformed canonical fields at the %s response boundary without disclosing their values',
  async (mode) => {
    const output = {
      products: [{ id: 'item', name: 'private-product', amountCents: 'private-price' }],
      nextCursor: null
    }
    const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
      version: 1,
      name: 'Fournisseur de recette',
      origin: 'https://supplier.example.com',
      loginPath: '/login',
      mode: 'catalogue-read-only',
      catalogueCoverage: 'partial',
      routes: { account: '/account', catalogue: '/catalogue' },
      invoiceImport: { mode: 'manual', reason: 'Pas de factures dans cette recette.' },
      orderSource: 'invoice',
      checkout: { state: 'unavailable', reason: 'Lecture seule.' },
      ...(mode === 'program' && {
        programs: { catalogue: { source: `return ${JSON.stringify(output)};` } }
      }),
      ...(mode === 'rendered' && {
        renderedNetwork: {
          catalogue: { pagePath: '/catalogue', responsePath: '/api/products' }
        }
      }),
      recipe: {
        account: { id: 'fixture-account', authenticated: true },
        catalogueFirst: { products: [], nextCursor: null }
      }
    })
    const read = async () => Response.json(output)
    const transport = {
      read,
      readJson: read,
      readRenderedNetwork: async <T>(
        _page: string,
        _response: string,
        project: (value: unknown) => T
      ) => project(output)
    }
    const failure = await withConnectorLiveReadStage('catalogue', () =>
      readConnectorResponse(transport, manifest, 'catalogue', '/catalogue', declarativeCatalogue)
    ).catch((error: unknown) => error)
    const diagnostic = connectorRecipeDiagnostic(failure, 'portal')
    expect(diagnostic).toMatchObject({
      stage: 'catalogue',
      code: 'response-schema-invalid',
      request: {
        role: 'catalogue',
        route: mode === 'rendered' ? '/api/products' : '/catalogue',
        queryKeys: []
      },
      issues: [{ path: ['products', 0, 'amountCents'], code: 'invalid_type' }]
    })
    expect(pegolottiConnectorRecipeDiagnosticSchema.safeParse(diagnostic).success).toBe(true)
    expect(JSON.stringify(diagnostic)).not.toContain('private-product')
    expect(JSON.stringify(diagnostic)).not.toContain('private-price')
    expect(diagnostic).not.toHaveProperty('actual')
    expect(diagnostic).not.toHaveProperty('expected')
  }
)
