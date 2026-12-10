import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { runPegolottiConnectorRecipe } from './connector-recipe'
import { connectorWorkflowDigest, newConnectorWorkflow } from './connector-workflow-plan'
import { freshConnectorWorkflowLiveProof } from './connector-workflow-live-proof'
import { SupplierLoginRequired } from './supplier-adapter'

async function admittedRecipe() {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Grossiste',
    origin: 'https://grossiste.example.com',
    loginPath: '/compte',
    routes: {
      account: '/api/me',
      catalogue: '/api/products',
      cart: '/api/cart',
      cartMutation: '/api/cart/lines',
      orders: '/api/orders',
      invoices: '/api/invoices',
      invoicePdf: '/api/invoice/pdf'
    },
    orderSource: 'portal'
  })
  const recipe = await runPegolottiConnectorRecipe(manifest)
  const owner = { dispatchId: 'ctx_111111111111', sessionId: 'worker-one', fence: 7 }
  const workflow = newConnectorWorkflow('task_111111111111', manifest.origin, owner)
  for (const step of workflow.steps.slice(0, 4)) {
    step.state = 'verified'
  }
  workflow.fixture = {
    manifestDigest: connectorWorkflowDigest(manifest),
    roleHashes: [],
    recipeProof: {
      ...recipe,
      liveRead: {
        accountKey: 'account-a',
        cartRead: true,
        catalogueRead: {
          complete: true,
          pages: 1,
          products: 2,
          pricedProducts: 2,
          imageUrls: 2,
          minimums: 2,
          quantitySteps: 2,
          stockEvidence: 2
        }
      }
    }
  }
  workflow.portal = {
    manifestDigest: connectorWorkflowDigest(manifest),
    owner,
    accountFingerprint: connectorWorkflowDigest('account-a'),
    cartRestored: true,
    verifiedAt: 999_000
  }
  return {
    manifest,
    recipe,
    workflow,
    owner,
    taskId: 'task_111111111111',
    current: () => true,
    now: () => 1_000_000,
    verifyAccount: async () => 'account-a'
  }
}

it('admits a recent complete native recipe only for its source, restored cart and current owner', async () => {
  const input = await admittedRecipe()
  await expect(freshConnectorWorkflowLiveProof(input)).resolves.toMatchObject({
    accountKey: 'account-a',
    catalogueRead: { complete: true, products: 2, pricedProducts: 2 }
  })
  await expect(
    freshConnectorWorkflowLiveProof({
      ...input,
      owner: { ...input.owner, fence: 8 }
    })
  ).resolves.toBeUndefined()
  await expect(
    freshConnectorWorkflowLiveProof({
      ...input,
      manifest: { ...input.manifest, name: 'Autre candidat' }
    })
  ).resolves.toBeUndefined()
  input.workflow.portal!.cartRestored = false
  await expect(freshConnectorWorkflowLiveProof(input)).resolves.toBeUndefined()
})

it('requires a fresh account and discards expired or revoked authority without reusing its evidence', async () => {
  const input = await admittedRecipe()
  await expect(
    freshConnectorWorkflowLiveProof({
      ...input,
      verifyAccount: async () => 'account-b'
    })
  ).rejects.toBeInstanceOf(SupplierLoginRequired)
  await expect(
    freshConnectorWorkflowLiveProof({ ...input, now: () => 2_000_000 })
  ).resolves.toBeUndefined()
  let current = true
  await expect(
    freshConnectorWorkflowLiveProof({
      ...input,
      current: () => current,
      verifyAccount: async () => {
        current = false
        return 'account-a'
      }
    })
  ).resolves.toBeUndefined()
})

it('does not reuse a legacy native receipt whose promotions are partial despite the listed contract', async () => {
  const input = await admittedRecipe()
  input.manifest.promotions = { mode: 'catalogue', coverage: 'listed' }
  input.recipe = await runPegolottiConnectorRecipe(input.manifest)
  const liveRead = input.workflow.fixture!.recipeProof!.liveRead!
  input.workflow.fixture!.recipeProof = {
    ...input.recipe,
    liveRead: { ...liveRead, promotionsRead: { products: 1, coverage: 'partial', sampled: true } }
  }
  input.workflow.fixture!.manifestDigest = connectorWorkflowDigest(input.manifest)
  input.workflow.portal!.manifestDigest = connectorWorkflowDigest(input.manifest)
  await expect(freshConnectorWorkflowLiveProof(input)).resolves.toBeUndefined()
})
