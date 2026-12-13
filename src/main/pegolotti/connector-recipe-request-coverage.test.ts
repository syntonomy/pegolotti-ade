import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { connectorRecipeFixture } from './connector-recipe-fixture'
import { ConnectorRecipeFailure, connectorRecipeDiagnostic } from './connector-recipe-diagnostic'

const manifest = () =>
  pegolottiDeclarativeSupplierManifestSchema.parse({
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
    recipe: {
      account: { id: 'fixture-account', authenticated: true },
      catalogueFirst: { products: [], nextCursor: null }
    }
  })

function finalDiagnostic(
  fixture: ReturnType<typeof connectorRecipeFixture>,
  actions: ('add' | 'remove')[] = []
) {
  try {
    fixture.verifyRequests(actions)
  } catch (error) {
    return connectorRecipeDiagnostic(new ConnectorRecipeFailure('requests', error), 'protocol')
  }
  throw new Error('The incomplete fixture must fail its final verification')
}

it('retains the first rejected fixture request even after its caller swallows the error and completes the legitimate reads', async () => {
  const fixture = connectorRecipeFixture(manifest())
  await expect(fixture.transport.read('/detail?reference=private-first')).rejects.toThrow()
  await expect(fixture.transport.read('/later?token=private-last')).rejects.toThrow()
  await fixture.transport.readJson('/account')
  await fixture.transport.readJson('/catalogue')
  const diagnostic = finalDiagnostic(fixture)
  expect(diagnostic).toMatchObject({
    stage: 'requests',
    code: 'fixture-requests-incomplete',
    request: { route: '/detail', queryKeys: ['reference'] },
    actual: { rejected: true, missingReads: [], unexpectedReads: [], actions: [] }
  })
  expect(JSON.stringify(diagnostic)).not.toContain('private-first')
  expect(JSON.stringify(diagnostic)).not.toContain('private-last')
})

it('identifies the unexercised routes and cart actions instead of reducing the contract failure to false', async () => {
  const fixture = connectorRecipeFixture(manifest())
  await fixture.transport.readJson('/account')
  expect(finalDiagnostic(fixture, ['add', 'remove'])).toMatchObject({
    stage: 'requests',
    code: 'fixture-requests-incomplete',
    expected: {
      missingReads: [],
      unexpectedReads: [],
      rejected: false,
      actions: ['add', 'remove']
    },
    actual: {
      rejected: false,
      missingCount: 1,
      missingReads: [{ route: '/catalogue', queryKeys: [] }],
      unexpectedCount: 0,
      unexpectedReads: [],
      actions: []
    }
  })
  await fixture.transport.readJson('/catalogue')
  expect(() => fixture.verifyRequests([])).not.toThrow()
})
