import assert from 'node:assert/strict'
import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { CONNECTOR_PROGRAM_AUTHORING_EXAMPLE } from './connector-program-authoring'
import { runPegolottiConnectorRecipe } from './connector-recipe'
import { connectorProgramTestSchema, runConnectorProgramTest } from './connector-program-recipe'
import { connectorRecipeDiagnostic } from './connector-recipe-diagnostic'
import { connectorObservedCapabilityIssues } from './connector-observed-capabilities'

it('replays a delivered catalogue script with linked detail fixtures through the native integration recipe', async () => {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse(
    CONNECTOR_PROGRAM_AUTHORING_EXAMPLE
  )
  await expect(runPegolottiConnectorRecipe(manifest)).resolves.toMatchObject({
    source: 'fixture',
    scope: 'catalogue-read-only',
    catalogueCoverage: 'complete',
    catalogue: ['pagination', 'references', 'prices']
  })
})

it('tests a different reference and non-unit quantity rules without copying integration-rice values', async () => {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse(
    CONNECTOR_PROGRAM_AUTHORING_EXAMPLE
  )
  const test = connectorProgramTestSchema.parse({
    name: 'Fiche liée',
    role: 'catalogue',
    input: { path: '/api/catalogue' },
    responses: [
      {
        path: '/api/catalogue',
        body: JSON.stringify({
          items: [{ id: 'flour-7', name: 'Farine', reference: 'FAR-7' }],
          next: null
        })
      },
      {
        path: '/api/product?reference=FAR-7',
        body: JSON.stringify({ amountCents: 899, taxBasis: 'TTC', minimum: 6, step: 2 })
      }
    ],
    expected: {
      products: [
        {
          id: 'flour-7',
          name: 'Farine',
          reference: 'FAR-7',
          amountCents: 899,
          taxBasis: 'TTC',
          minQuantity: 6,
          quantityStep: 2,
          imageUrl: null,
          stockEvidence: null
        }
      ],
      nextCursor: null
    }
  })
  await expect(runConnectorProgramTest(manifest, test)).resolves.toBe('catalogue')
  await expect(
    runConnectorProgramTest(manifest, { ...test, expected: { products: [], nextCursor: null } })
  ).rejects.toThrow()
})

it('reports fixture fields while masking private customer records in mismatch diagnostics', () => {
  let failure: unknown
  try {
    assert.deepEqual(
      { customer: { email: 'private@example.test' }, price: 99 },
      { customer: { email: 'other@example.test' }, price: 100 }
    )
  } catch (error) {
    failure = error
  }
  const diagnostic = connectorRecipeDiagnostic(failure, 'catalogue')
  expect(diagnostic).toMatchObject({
    stage: 'catalogue',
    code: 'fixture-mismatch',
    expected: { customer: '[donnée privée masquée]', price: 100 },
    actual: { customer: '[donnée privée masquée]', price: 99 }
  })
  expect(JSON.stringify(diagnostic)).not.toContain('private@example.test')
})

it('refuses to omit quantity rules observed in the portal or to return no rules from the real script', () => {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse(
    CONNECTOR_PROGRAM_AUTHORING_EXAMPLE
  )
  expect(
    connectorObservedCapabilityIssues({ ...manifest, programs: undefined }, [
      { capability: 'minQuantity', state: 'verified', source: '/catalogue' }
    ])
  ).toMatchObject([{ path: ['minQuantity'], code: 'observed-capability-omitted' }])
  expect(
    connectorObservedCapabilityIssues(
      manifest,
      [{ capability: 'quantityStep', state: 'verified', source: '/catalogue' }],
      {
        accountKey: 'fixture',
        catalogueRead: {
          complete: true,
          pages: 1,
          products: 1,
          pricedProducts: 1,
          imageUrls: 0,
          minimums: 1,
          quantitySteps: 0,
          stockEvidence: 0
        }
      }
    )
  ).toMatchObject([{ path: ['quantityStep'], code: 'observed-capability-omitted' }])
})
