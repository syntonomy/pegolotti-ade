import { expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type * as pdfClient from '../google/google-pdf-text-client'
import type * as workerThreadChildProcess from '../worker-thread-child-process/worker-thread-child-process'
import { runPegolottiConnectorRecipe } from './connector-recipe'
import { connectorActivationRejection } from './connector-activation-record'

vi.mock('../google/google-pdf-text-client', async (original) => {
  const { pdfText } = await import('../google/google-pdf-text')
  return { ...(await original<typeof pdfClient>()), pdfTextViaWorker: pdfText }
})
vi.mock('../worker-thread-child-process/worker-thread-child-process', async (original) => ({
  ...(await original<typeof workerThreadChildProcess>()),
  canSpawnOnWorkerThread: () => false
}))

it('admits a priced partial catalogue without declaring cart or complete pagination', async () => {
  const candidate = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fournisseur de recette en lecture',
    origin: 'https://read-only.example.com',
    loginPath: '/login',
    mode: 'catalogue-read-only',
    catalogueCoverage: 'partial',
    routes: { account: '/account', catalogue: '/catalogue' },
    invoiceImport: { mode: 'manual', reason: 'Téléchargement des factures non vérifié.' },
    promotions: { mode: 'unavailable', reason: 'Aucune promotion vérifiée.' },
    orderSource: 'invoice',
    checkout: { state: 'unavailable', reason: 'Panier et paiement non vérifiés.' },
    responses: {
      account: {
        kind: 'record',
        fields: {
          id: { kind: 'get', path: ['buyer', 'key'] },
          authenticated: { kind: 'get', path: ['buyer', 'authenticated'] }
        }
      },
      catalogue: {
        kind: 'record',
        fields: {
          products: {
            kind: 'list',
            path: ['rows'],
            item: {
              kind: 'record',
              fields: {
                id: { kind: 'get', path: ['sku'] },
                name: { kind: 'get', path: ['label'] },
                amountCents: { kind: 'get', path: ['net'], convert: 'euro-cents' },
                taxBasis: { kind: 'literal', value: 'HT' }
              }
            }
          },
          nextCursor: { kind: 'literal', value: null }
        }
      }
    },
    recipe: {
      account: { buyer: { key: 'fixture-account', authenticated: true } },
      catalogueFirst: { rows: [{ sku: 'rice-5', label: 'Riz basmati', net: '21,00' }] }
    }
  })
  const proof = await runPegolottiConnectorRecipe(candidate)
  expect(proof).toMatchObject({
    source: 'fixture',
    scope: 'catalogue-read-only',
    catalogueCoverage: 'partial',
    catalogue: ['references', 'prices'],
    cart: [],
    invoices: { mode: 'manual' },
    orders: 'invoice',
    checkout: { state: 'unavailable' }
  })
  expect(
    connectorActivationRejection(
      candidate,
      {
        taskId: 'task_readonly',
        dispatchId: 'ctx_readonly',
        commit: 'a'.repeat(64)
      },
      proof
    )
  ).toBeNull()
  expect(
    pegolottiDeclarativeSupplierManifestSchema.safeParse({
      ...candidate,
      recipe: { catalogueFirst: candidate.recipe?.catalogueFirst }
    }).success
  ).toBe(false)
})

it('verifies complete native PrestaShop pagination independently from purchasing capabilities', async () => {
  const marker =
    '<script>var prestashop = {"customer":{"is_logged":true,"email":"recipe@merchant.invalid"}};</script>'
  const candidate = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fournisseur natif sans panier',
    origin: 'https://read-only.example.com',
    loginPath: '/compte',
    mode: 'catalogue-read-only',
    catalogueCoverage: 'complete',
    routes: { account: '/compte', catalogue: '/10-epicerie' },
    prestashopAccount: true,
    prestashopCatalogue: { indexPath: '/', categoryPaths: ['/10-epicerie', '/11-riz'] },
    queryParameters: { catalogueCursor: 'page' },
    invoiceImport: { mode: 'manual', reason: 'Pas de téléchargement de factures vérifié.' },
    promotions: { mode: 'unavailable', reason: 'Pas de promotion observée.' },
    orderSource: 'invoice',
    checkout: { state: 'unavailable', reason: 'Pas de panier vérifié.' },
    htmlDom: { catalogue: true },
    responses: {
      catalogue: {
        kind: 'record',
        fields: {
          products: {
            kind: 'list',
            selector: { tag: 'article' },
            item: {
              kind: 'record',
              fields: {
                id: { kind: 'element', take: 'attribute', attribute: 'data-id' },
                name: { kind: 'element', take: 'attribute', attribute: 'data-name' },
                amountCents: {
                  kind: 'element',
                  take: 'attribute',
                  attribute: 'data-cents',
                  convert: 'number'
                },
                taxBasis: { kind: 'literal', value: 'HT' }
              }
            }
          },
          nextCursor: { kind: 'literal', value: null }
        }
      }
    },
    recipe: {
      catalogueFirst: `<body id="category">${marker}<article data-id="rice-5" data-name="Riz basmati" data-cents="2100"></article><a rel="next" href="?page=2">Suivante</a></body>`,
      catalogueNext: `<body id="category">${marker}<article data-id="rice-10" data-name="Riz basmati" data-cents="3900"></article></body>`
    }
  })
  const proof = await runPegolottiConnectorRecipe(candidate)
  expect(proof).toMatchObject({
    scope: 'catalogue-read-only',
    catalogueCoverage: 'complete',
    catalogue: ['pagination', 'references', 'prices'],
    cart: [],
    orders: 'invoice',
    checkout: { state: 'unavailable' }
  })
  const identity = { taskId: 'task_readonly', dispatchId: 'ctx_readonly', commit: 'a'.repeat(64) }
  expect(connectorActivationRejection(candidate, identity, proof)).toBeNull()
  expect(
    connectorActivationRejection(candidate, identity, { ...proof, catalogueCoverage: 'partial' })
  ).toBe('recipe-failed')
  for (const extra of [
    { prestashopAccount: undefined },
    { queryParameters: undefined },
    { recipe: { catalogueFirst: candidate.recipe?.catalogueFirst } }
  ]) {
    expect(
      pegolottiDeclarativeSupplierManifestSchema.safeParse({ ...candidate, ...extra }).success
    ).toBe(false)
  }
})
