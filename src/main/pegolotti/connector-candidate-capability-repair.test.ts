import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { inspectConnectorCandidateManifest } from './connector-candidate-manifest'
import { verifyConnectorCandidateRecipe } from './connector-candidate-recipe'
import { PegolottiConnectorActivationStore } from './connector-activation-store'
import { foreignPortalPromotionRecipe } from './connector-recipe-foreign-portal.test-support'

const candidate = {
  version: 1,
  name: 'Fournisseur',
  origin: 'https://supplier.example.com',
  loginPath: '/compte',
  routes: {
    account: '/compte',
    catalogue: '/catalogue',
    orders: '/commandes',
    cart: '/basket',
    cartMutation: '/basket/lines'
  },
  orderSource: 'portal',
  ...foreignPortalPromotionRecipe
} as const

async function verified(manifest: Parameters<typeof verifyConnectorCandidateRecipe>[0]) {
  const proof = await verifyConnectorCandidateRecipe(
    manifest,
    'task_repair',
    () => true,
    undefined,
    async () => ({
      accountKey: 'same-account',
      cartRead: true,
      catalogueRead: {
        complete: true,
        pages: 2,
        products: 2,
        pricedProducts: 2,
        imageUrls: 0,
        minimums: 0,
        quantitySteps: 0,
        stockEvidence: 0
      },
      ...(manifest.version === 1 &&
        manifest.promotions?.mode === 'catalogue' && {
          promotionsRead: { products: 1, coverage: manifest.promotions.coverage, sampled: true }
        }),
      ...(manifest.checkout?.state === 'supported' && {
        checkout: {
          eligible: true,
          reviewObserved: true,
          reviewVerified: true,
          reviewPath: manifest.checkout.reviewPath,
          finalNotCommitted: true,
          blockingRequirements: []
        }
      })
    })
  )
  if (!proof || proof === 'recipe-failed') {
    throw new Error('The fictional and native candidate recipe failed')
  }
  return proof
}

it.each(['unavailable', 'partial'] as const)(
  'activates verified capability upgrades from %s and excludes weaker archived versions',
  async (initialCoverage) => {
    const root = mkdtempSync(join(tmpdir(), 'pegolotti-capability-repair-'))
    const store = new PegolottiConnectorActivationStore(root)
    try {
      const initial = pegolottiDeclarativeSupplierManifestSchema.parse({
        ...candidate,
        promotions:
          initialCoverage === 'partial'
            ? { mode: 'catalogue', coverage: 'partial' }
            : { mode: 'unavailable', reason: 'Pas encore qualifiées.' },
        checkout: { state: 'unavailable', reason: 'Récapitulatif à qualifier.' },
        ...(initialCoverage === 'unavailable' && {
          recipe: { ...candidate.recipe, promotionChecks: undefined }
        }),
        ...(initialCoverage === 'partial' && {
          recipe: {
            ...candidate.recipe,
            promotionChecks: {
              ...candidate.recipe.promotionChecks,
              settled: [
                candidate.recipe.promotionChecks.settled[0],
                candidate.recipe.catalogueNext.replace(
                  'data-promotion="active"',
                  'data-promotion="inactive"'
                )
              ]
            }
          }
        })
      })
      const first = store.complete(
        { taskId: 'task_initial', dispatchId: 'ctx_111111111111', commit: 'a'.repeat(40) },
        initial,
        await verified(initial)
      )
      if (first.status !== 'activated') {
        throw new Error('Initial connector was not activated')
      }
      const request = {
        runId: 'run_repair',
        taskId: 'task_repair',
        status: 'dispatched' as const,
        name: initial.name,
        origin: initial.origin,
        seedOrigin: initial.origin,
        portal: `${initial.origin}/`,
        requiresPortalPreview: false,
        repair: {
          supplierId: first.supplierId,
          incidentId: '00000000-0000-4000-8000-000000000001',
          replacesDispatchId: 'ctx_111111111111',
          operation: 'catalogue' as const
        }
      }
      expect(
        await inspectConnectorCandidateManifest(
          JSON.stringify({
            ...initial,
            checkout: { state: 'unavailable', reason: 'Limite réexaminée sur le portail.' }
          }),
          request,
          store
        )
      ).toMatchObject({
        checkout: { state: 'unavailable', reason: 'Limite réexaminée sur le portail.' }
      })
      const upgraded = await inspectConnectorCandidateManifest(
        JSON.stringify({ ...candidate, checkout: { state: 'supported', reviewPath: '/review' } }),
        request,
        store
      )
      expect(upgraded).toMatchObject({
        promotions: { mode: 'catalogue', coverage: 'listed' },
        checkout: { state: 'supported', reviewPath: '/review' }
      })
      if (typeof upgraded === 'string') {
        throw new Error(upgraded)
      }
      expect(
        await verifyConnectorCandidateRecipe(
          upgraded,
          request.taskId,
          () => true,
          undefined,
          async () => false
        )
      ).toBe('recipe-failed')
      expect(
        store.complete(
          {
            taskId: 'task_failed',
            dispatchId: 'ctx_444444444444',
            replacesDispatchId: 'ctx_111111111111',
            commit: 'd'.repeat(40)
          },
          'recipe-failed'
        )
      ).toMatchObject({ status: 'rejected', reason: 'recipe-failed' })
      expect(store.activeDelivery(first.supplierId)?.dispatchId).toBe('ctx_111111111111')
      expect(
        store.complete(
          {
            taskId: request.taskId,
            dispatchId: 'ctx_222222222222',
            replacesDispatchId: 'ctx_111111111111',
            commit: 'b'.repeat(40)
          },
          upgraded,
          await verified(upgraded)
        )
      ).toMatchObject({ status: 'activated' })
      const active = store.activeDelivery(first.supplierId)!
      expect(active.manifest).toMatchObject({
        promotions: { mode: 'catalogue', coverage: 'listed' },
        checkout: { state: 'supported', reviewPath: '/review' }
      })
      expect(store.previousDelivery(active)).toBeNull()
      const nextRequest = {
        ...request,
        repair: { ...request.repair, replacesDispatchId: 'ctx_222222222222' }
      }
      for (const invalid of [
        { ...upgraded, promotions: { mode: 'catalogue', coverage: 'partial' } },
        {
          ...upgraded,
          promotions: { mode: 'unavailable', reason: 'Retirées.' },
          recipe: { ...candidate.recipe, promotionChecks: undefined }
        },
        { ...upgraded, checkout: { state: 'unavailable', reason: 'Retiré.' } },
        {
          ...upgraded,
          checkout: { state: 'supported', reviewPath: '/review', cartPath: '/different-basket' }
        },
        { ...upgraded, routes: { ...upgraded.routes, account: '/another-account' } },
        { ...upgraded, routes: { ...upgraded.routes, cartMutation: '/privileged-write' } }
      ]) {
        expect(
          await inspectConnectorCandidateManifest(JSON.stringify(invalid), nextRequest, store)
        ).toBe('repair-contract-changed')
      }
      expect(
        await inspectConnectorCandidateManifest(
          JSON.stringify({
            ...upgraded,
            checkout: { state: 'supported', reviewPath: '/place-order' }
          }),
          nextRequest,
          store
        )
      ).toBe('manifest-invalid')
      const corrected = await inspectConnectorCandidateManifest(
        JSON.stringify({
          ...upgraded,
          checkout: { state: 'supported', reviewPath: '/review-corrected' }
        }),
        nextRequest,
        store
      )
      if (typeof corrected === 'string') {
        throw new Error(corrected)
      }
      expect(
        store.complete(
          {
            taskId: 'task_corrected',
            dispatchId: 'ctx_333333333333',
            replacesDispatchId: 'ctx_222222222222',
            commit: 'c'.repeat(40)
          },
          corrected,
          await verified(corrected)
        )
      ).toMatchObject({ status: 'activated' })
      expect(store.activeDelivery(first.supplierId)?.manifest).toMatchObject({
        checkout: { state: 'supported', reviewPath: '/review-corrected' }
      })
      expect(store.previousDelivery(store.activeDelivery(first.supplierId)!)).toMatchObject({
        dispatchId: 'ctx_222222222222',
        manifest: { checkout: { state: 'supported', reviewPath: '/review' } }
      })
    } finally {
      rmSync(root, { force: true, recursive: true })
    }
  }
)
