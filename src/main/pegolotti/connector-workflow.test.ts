import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import { build } from 'esbuild'
import type * as DatabaseWorkerHost from './database-worker/pegolotti-database-worker-host'
import { tmpdir } from 'node:os'
import { expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import {
  readConnectorWorkflowRecord,
  saveConnectorWorkflowRecord
} from './connector-workflow-store'
import {
  newConnectorWorkflow,
  connectorWorkflowStep,
  updateConnectorWorkflowDraft,
  connectorWorkflowDigest
} from './connector-workflow-plan'
import { rebindConnectorWorkflowOwner } from './connector-workflow-owner-rebind'
import {
  recordConnectorWorkflowObservation,
  recordConnectorWorkflowSource
} from './connector-workflow-authoring'
import { recordConnectorCartReview } from './connector-cart-review'
import { validateConnectorAuthoring } from './connector-workflow-validation'
import {
  CONNECTOR_PROGRAM_AUTHORING_EXAMPLE,
  CONNECTOR_PROGRAM_TEST_EXAMPLE
} from './connector-program-authoring'
import { connectorProgramTestSchema } from './connector-program-recipe'
import {
  PegolottiConnectorActivationStore as RemoteStore,
  disposePegolottiConnectorStorage
} from './database-worker/connector-storage-client'

const portal = vi.hoisted(() => ({ fail: true }))
const nativeWorker = vi.hoisted(() => ({ entry: '' }))
vi.mock('./database-worker/pegolotti-database-worker-host', async (original) => {
  const actual = await original<typeof DatabaseWorkerHost>()
  return {
    ...actual,
    spawnPegolottiDatabaseWorker: () =>
      nativeWorker.entry ? new Worker(nativeWorker.entry) : actual.spawnPegolottiDatabaseWorker()
  }
})
vi.mock('./supplier-connectors', () => ({
  verifySupplierConnectorLiveRead: async () => {
    if (portal.fail) {
      throw new Error('No private portal is available in this fixture.')
    }
    return {
      accountKey: 'fixture-account',
      catalogueRead: {
        complete: true,
        pages: 2,
        products: 2,
        pricedProducts: 2,
        imageUrls: 0,
        minimums: 0,
        quantitySteps: 0,
        stockEvidence: 0
      }
    }
  }
}))
vi.mock('./connector-portal-onboarding', () => ({ getConnectorPortalDiscovery: () => undefined }))

const taskId = 'task_111111111111'
const origin = 'https://grossiste.example.com'
const owner = { dispatchId: 'ctx_111111111111', sessionId: 'worker-one', fence: 7 }

it('persists an authored workflow with compare-and-swap and isolates other requests and origins', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-workflow-cas-'))
  try {
    const record = newConnectorWorkflow(taskId, origin, owner)
    const saved = saveConnectorWorkflowRecord(root, record, 0)
    expect(saved).toMatchObject({ revision: 1, owner: { sessionId: 'worker-one' } })
    expect(saveConnectorWorkflowRecord(root, record, 0)).toBeNull()
    expect(readConnectorWorkflowRecord(root, taskId, origin)).toMatchObject({ revision: 1 })
    expect(readConnectorWorkflowRecord(root, 'task_222222222222', origin)).toBeNull()
    expect(readConnectorWorkflowRecord(root, taskId, 'https://other.example.com')).toBeNull()
    if (!saved) {
      throw new Error('The native workflow was not saved.')
    }
    saved.recovery = {
      attempts: 2,
      limit: 8,
      signature: 'fixture',
      nextAt: 100,
      state: 'scheduled'
    }
    expect(saveConnectorWorkflowRecord(root, saved, 1)).toMatchObject({ revision: 2 })
    expect(saveConnectorWorkflowRecord(root, saved, 1)).toBeNull()
    expect(readConnectorWorkflowRecord(root, taskId, origin)?.recovery).toMatchObject({
      attempts: 2
    })
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
})

it('keeps unchanged role fixtures while invalidating a changed program, integrated recipe and old live owner', () => {
  const first = pegolottiDeclarativeSupplierManifestSchema.parse({
    ...CONNECTOR_PROGRAM_AUTHORING_EXAMPLE,
    programs: {
      ...CONNECTOR_PROGRAM_AUTHORING_EXAMPLE.programs,
      account: { source: 'return input' }
    }
  })
  const record = newConnectorWorkflow(taskId, origin, owner)
  record.observedPaths = ['/api/catalogue']
  updateConnectorWorkflowDraft(record, first, JSON.stringify(first), [])
  for (const role of record.roles) {
    role.fixtureHash = role.implementationHash
    Object.assign(connectorWorkflowStep(record, 'recette-fictive', role.role), {
      state: 'verified',
      proofKind: 'native-fixture'
    })
  }
  record.fixture = { manifestDigest: connectorWorkflowDigest(first), roleHashes: [] }
  record.portal = {
    manifestDigest: connectorWorkflowDigest(first),
    owner,
    accountFingerprint: 'a'.repeat(64),
    cartRestored: true,
    verifiedAt: 1
  }
  const changed = pegolottiDeclarativeSupplierManifestSchema.parse({
    ...first,
    programs: {
      ...first.programs,
      catalogue: { ...first.programs?.catalogue, source: 'return {products:[],nextCursor:null}' }
    }
  })
  updateConnectorWorkflowDraft(record, changed, JSON.stringify(changed), [])
  expect(
    record.roles
      .find(({ role }) => role === 'account')
      ?.steps.find(({ phase }) => phase === 'recette-fictive')?.state
  ).toBe('verified')
  expect(record.roles.find(({ role }) => role === 'catalogue')?.fixtureHash).toBeUndefined()
  expect(record.fixture).toBeUndefined()
  expect(record.portal).toBeUndefined()
  record.portal = {
    manifestDigest: connectorWorkflowDigest(changed),
    owner,
    accountFingerprint: 'a'.repeat(64),
    cartRestored: true,
    verifiedAt: 1
  }
  rebindConnectorWorkflowOwner(record, { ...owner, dispatchId: 'ctx_222222222222', fence: 8 })
  expect(record.portal).toBeUndefined()
  expect(connectorWorkflowStep(record, 'recette-portail').state).toBe('locked')
})

it('keeps coordinator authority during a guarded workflow write in the real worker while candidate writes still revoke it', async () => {
  const scratch = resolve('.build/pegolotti-workflow-tests.noindex')
  mkdirSync(scratch, { recursive: true })
  const root = mkdtempSync(join(scratch, 'profile-'))
  nativeWorker.entry = join(root, 'pegolotti-database-worker-entry.cjs')
  await build({
    entryPoints: [resolve('src/main/pegolotti/database-worker/pegolotti-database-worker-entry.ts')],
    outfile: nativeWorker.entry,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    logLevel: 'silent'
  })
  const store = new RemoteStore(root)
  const revision = store.revision()
  const context = { store, taskId, origin, owner, current: () => store.revision() === revision }
  try {
    await recordConnectorWorkflowObservation({ ...context, role: 'account', state: 'verified' })
    expect(
      (await store.readWorkflow(taskId, origin))?.roles
        .find(({ role }) => role === 'account')
        ?.steps.find(({ phase }) => phase === 'decouvrir')?.state
    ).toBe('verified')
    await store.stageNativeCandidate({
      taskId,
      dispatchId: owner.dispatchId,
      sessionId: owner.sessionId,
      blob: '{}'
    })
    await expect(
      recordConnectorWorkflowObservation({ ...context, role: 'catalogue', state: 'verified' })
    ).rejects.toThrow('connector-workflow-changed')
    expect(
      (await store.readWorkflow(taskId, origin))?.roles.some(({ role }) => role === 'catalogue')
    ).toBe(false)
  } finally {
    disposePegolottiConnectorStorage(root)
    nativeWorker.entry = ''
    rmSync(root, { force: true, recursive: true })
  }
})

it('runs the fictional phase without a portal and preserves that proof after the real phase fails', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-workflow-phases-'))
  const store = {
    readWorkflow: (id: string, value: string) => readConnectorWorkflowRecord(root, id, value),
    saveWorkflow: (record: Parameters<typeof saveConnectorWorkflowRecord>[1], revision: number) =>
      saveConnectorWorkflowRecord(root, record, revision)
  }
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse(
    CONNECTOR_PROGRAM_AUTHORING_EXAMPLE
  )
  const context = { store, taskId, origin, owner, current: () => true }
  const input = {
    blob: JSON.stringify(manifest),
    profileId: 'fixture-profile',
    request: {
      runId: 'fixture-run',
      taskId,
      status: 'dispatched' as const,
      name: manifest.name,
      origin,
      seedOrigin: origin,
      portal: `${origin}/`,
      requiresPortalPreview: false
    },
    store: { activeDelivery: async () => null },
    scopeKey: 'fixture-workflow',
    current: () => true,
    mode: 'test' as const,
    tests: [connectorProgramTestSchema.parse(CONNECTOR_PROGRAM_TEST_EXAMPLE)],
    workflow: { store, owner }
  }
  try {
    const { loginPath: _omitted, ...withoutLogin } = manifest
    const invalidIssue = { path: ['loginPath'], message: expect.any(String) }
    expect(
      await validateConnectorAuthoring({ ...input, blob: JSON.stringify(withoutLogin) })
    ).toMatchObject({
      success: false,
      report: { code: 'manifest-invalid', issues: [invalidIssue] }
    })
    expect(store.readWorkflow(taskId, origin)?.draft?.manifestIssues).toEqual([invalidIssue])
    expect(await validateConnectorAuthoring({ ...input, phase: 'fictive' })).toMatchObject({
      success: false,
      report: { status: 'waiting', blockedBy: ['decouvrir'] }
    })
    expect(await validateConnectorAuthoring(input)).toMatchObject({
      success: false,
      report: { status: 'waiting', blockedBy: ['decouvrir'] }
    })
    await recordConnectorWorkflowObservation({ ...context, role: 'account', state: 'verified' })
    await recordConnectorWorkflowObservation({ ...context, role: 'catalogue', state: 'verified' })
    expect(await validateConnectorAuthoring({ ...input, phase: 'fictive' })).toMatchObject({
      success: false,
      report: { code: 'cart-qualification-required' }
    })
    await recordConnectorWorkflowSource({
      ...context,
      sourceUrl: `${origin}/catalogue`,
      authenticated: true
    })
    await recordConnectorCartReview(context, {
      classification: 'absent',
      sources: [{ path: '/catalogue', digest: 'c'.repeat(64) }],
      reason:
        'Cette fixture expose uniquement le catalogue authentifié après examen du parcours de commande.'
    })
    const fictive = await validateConnectorAuthoring({ ...input, phase: 'fictive' })
    expect(fictive).toMatchObject({ success: true, report: { status: 'fixtures-validated' } })
    await recordConnectorWorkflowObservation({
      ...context,
      role: 'catalogue',
      state: 'verified',
      evidenceDigest: 'b'.repeat(64)
    })
    expect(
      (await store.readWorkflow(taskId, origin))?.roles
        .find(({ role }) => role === 'catalogue')
        ?.steps.find(({ phase }) => phase === 'recette-fictive')?.state
    ).toBe('verified')
    portal.fail = false
    expect(
      await validateConnectorAuthoring({ ...input, phase: 'portail', tests: undefined })
    ).toMatchObject({ success: true })
    expect(
      (await store.readWorkflow(taskId, origin))?.fixture?.recipeProof?.liveRead
    ).toMatchObject({
      accountKey: 'fixture-account',
      catalogueRead: { complete: true, pages: 2, products: 2 }
    })
    const historical = store.readWorkflow(taskId, origin)!
    Object.assign(connectorWorkflowStep(historical, 'decouvrir', 'catalogue'), {
      state: 'ready',
      blockedBy: []
    })
    delete connectorWorkflowStep(historical, 'decouvrir', 'catalogue').proofKind
    store.saveWorkflow(historical, historical.revision)
    expect(
      store
        .readWorkflow(taskId, origin)
        ?.roles.find(({ role }) => role === 'catalogue')
        ?.steps.find(({ phase }) => phase === 'decouvrir')
    ).toMatchObject({ state: 'verified', proofKind: 'native-read' })
    portal.fail = true
    expect(
      await validateConnectorAuthoring({ ...input, phase: 'portail', tests: undefined })
    ).toMatchObject({
      success: false,
      report: { code: 'portal-read-failed' }
    })
    const saved = await store.readWorkflow(taskId, origin)
    expect(saved?.steps.find(({ phase }) => phase === 'recette-fictive')?.state).toBe('verified')
    expect(saved?.steps.find(({ phase }) => phase === 'recette-portail')?.state).toBe('needs-fix')
    expect(saved?.portal).toBeUndefined()
    expect(
      saved?.roles.every(
        ({ steps }) => steps.find(({ phase }) => phase === 'recette-portail')?.state !== 'verified'
      )
    ).toBe(true)
    expect(saved?.draft?.manifest).toBe(JSON.stringify(manifest))
    expect(
      await validateConnectorAuthoring({ ...input, blob: '{"version":1}', phase: 'fictive' })
    ).toMatchObject({
      success: false,
      report: { code: 'manifest-invalid', failurePhase: 'construire' }
    })
    const invalid = await store.readWorkflow(taskId, origin)
    expect(invalid?.steps.find(({ phase }) => phase === 'construire')?.state).toBe('needs-fix')
    expect(invalid?.steps.find(({ phase }) => phase === 'recette-fictive')?.state).toBe('locked')
    expect(invalid?.steps.find(({ phase }) => phase === 'recette-portail')?.state).toBe('locked')
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
})
