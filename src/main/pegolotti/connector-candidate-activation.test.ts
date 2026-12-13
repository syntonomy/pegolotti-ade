import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { agentSessionConversationView } from '../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import type {
  PegolottiConnectorPortalPreviewStatus,
  PegolottiConnectorReceipt
} from '../../shared/pegolotti-maintenance-validation'
import type { PegolottiLog } from '../../shared/pegolotti-logs'
import { worktreeWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import type * as pdfClient from '../google/google-pdf-text-client'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type * as workerThreadChildProcess from '../worker-thread-child-process/worker-thread-child-process'
import {
  PegolottiConnectorActivationStore,
  readActivatedPegolottiConnectors
} from './database-worker/connector-storage-client'
import { followPegolottiConnectorActivations } from './connector-candidate-activation'
import { parseConnectorCandidateManifest } from './connector-candidate-manifest'
import {
  pegolottiConnectorManifestPath,
  readPegolottiConnectorRepairTask,
  readPegolottiConnectorTaskRequest,
  requestPegolottiConnector,
  requestPegolottiConnectorRepair
} from './connector-onboarding'
import {
  foreignPortalManualInvoiceRecipe,
  foreignPortalRecipe
} from './connector-recipe-foreign-portal.test-support'
import { foreignPortalDispatchRecipeWithoutVariant } from './connector-recipe-dispatch.test-support'
import { provisionPegolottiMaintenanceCoordinator } from './incident-orchestration'

const hostRef = vi.hoisted((): { current: unknown } => ({ current: null }))
vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => hostRef.current
}))

vi.mock('../worker-thread-child-process/worker-thread-child-process', async (importOriginal) => ({
  ...(await importOriginal<typeof workerThreadChildProcess>()),
  // The source runner has no compiled Electron worker entrypoint.
  canSpawnOnWorkerThread: () => false
}))

vi.mock('../google/google-pdf-text-client', async (original) => ({
  ...(await original<typeof pdfClient>()),
  pdfTextViaWorker: (await import('../google/google-pdf-text')).pdfText
}))

async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await gitExecFileAsync(args, { cwd })).stdout.trim()
}

it('activates a replacement from the native task and keeps the last working connector when a repair is rejected', async () => {
  const temp = await realpath(tmpdir())
  const root = await realpath(await mkdtemp(join(temp, 'pegolotti-connector-activation-')))
  const db = new OrchestrationDb(':memory:')
  let activation: ReturnType<typeof followPegolottiConnectorActivations> | undefined
  try {
    const parent = join(root, 'source')
    const profileDirectory = join(root, 'profile')
    const active = new PegolottiConnectorActivationStore(profileDirectory)
    const chat = {
      sessionId: 'dffe8466-0379-4352-b22e-9225746c0cb1',
      workspaceId: 'source'
    }
    const manifest = {
      version: 1,
      name: 'Grossiste de recette',
      origin: 'https://grossiste.example.com',
      loginPath: '/compte',
      routes: {
        account: '/api/me',
        catalogue: '/api/catalogue',
        orders: '/api/orders',
        invoices: '/api/invoices',
        invoicePdf: '/api/invoice/pdf',
        cart: '/api/cart',
        cartMutation: '/api/cart/lines'
      },
      orderSource: 'portal'
    } as const
    await git(root, 'init', '--quiet', parent)
    await git(parent, 'config', 'user.name', 'Maintenance fixture')
    await git(parent, 'config', 'user.email', 'fixture@example.test')
    await git(parent, 'config', 'core.hooksPath', join(root, 'no-hooks'))
    await git(parent, 'config', 'commit.gpgsign', 'false')
    await git(parent, 'commit', '--quiet', '--allow-empty', '-m', 'Base')
    const baseCommit = await git(parent, 'rev-parse', 'HEAD')
    const record = agentSessionRecordFixture(agentSessionLeaseFixture(chat))
    record.location.workspaceId = chat.workspaceId
    record.provider = 'codex'
    hostRef.current = {
      deps: {
        store: {
          requireWritableRecord: () => record,
          getConversation: () => agentSessionConversationView(record),
          listConversations: () => [agentSessionConversationView(record)]
        }
      }
    }

    const workers = new Map<string, { path: string; taskId: string; runId: string }>()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture implements the runtime boundaries that native task admission and connector validation use.
    const runtime = {
      getOrchestrationDb: () => db,
      ensureStructuredAgentSessionHost: async () => {},
      cancelMessageWaiters: () => {},
      showManagedWorktree: async (selector: string) => {
        const id = selector.slice('id:'.length)
        const worker = workers.get(id)
        return {
          id,
          path: worker?.path ?? parent,
          instanceId: `${id}-instance`,
          repoId: 'repo',
          hostId: 'local',
          isArchived: false,
          git: { isMainWorktree: !worker, isBare: false },
          workspaceLineage: worker
            ? {
                origin: 'orchestration',
                taskId: worker.taskId,
                orchestrationRunId: worker.runId,
                parentWorkspaceKey: worktreeWorkspaceKey(chat.workspaceId),
                parentInstanceId: 'source-instance',
                childInstanceId: `${id}-instance`
              }
            : null
        }
      }
    } as unknown as OrcaRuntimeService
    const coordinator = await provisionPegolottiMaintenanceCoordinator(runtime, chat)
    const events = new EventEmitter()
    const watch = () =>
      followPegolottiConnectorActivations({
        runtime,
        store: active,
        coordinator: () => coordinator,
        verifyLiveRead: async () => true,
        onReceipt: (result) => events.emit('activation', result)
      })
    const request = () =>
      requestPegolottiConnector(
        runtime,
        coordinator,
        { name: manifest.name, portal: manifest.origin },
        '1.4.265',
        () => false,
        active
      )

    const deliver = async (
      taskId: string,
      worktreeId: string,
      candidate: unknown,
      expected?:
        | PegolottiConnectorPortalPreviewStatus
        | Extract<PegolottiConnectorReceipt, { status: 'rejected' }>,
      supplierId: Extract<
        PegolottiConnectorReceipt,
        { status: 'activated' }
      >['supplierId'] = 'connector-97850c1158aeaedb'
    ) => {
      const child = join(root, worktreeId)
      workers.set(worktreeId, { path: child, taskId, runId: coordinator.runId })
      await git(parent, 'worktree', 'add', '--quiet', '-b', worktreeId, child, baseCommit)
      const path = pegolottiConnectorManifestPath(taskId)
      await mkdir(join(child, 'connectors'))
      const artifact = join(child, path)
      await writeFile(artifact, JSON.stringify(candidate))
      await git(child, 'add', '--', path)
      await git(child, 'commit', '--quiet', '-m', 'Connecteur')
      const commit = await git(child, 'rev-parse', 'HEAD')
      await writeFile(artifact, JSON.stringify({ wrong: 'uncommitted worktree change' }))

      const { dispatch } = db.createStartingWorkerDispatch({
        creator: { kind: 'system' },
        maxDepth: Number.MAX_SAFE_INTEGER,
        taskId,
        startOptions: {
          worktree: 'new-child',
          agent: 'codex',
          setup: 'skip',
          baseBranch: baseCommit
        }
      })
      db.prepareStartingWorkerAuthority({
        dispatchId: dispatch.id,
        handle: `term_${worktreeId}`,
        paneKey: `tab_${worktreeId}:${randomUUID()}`,
        processIncarnation: `pty-1:${randomUUID()}`,
        worktreeId,
        setupState: 'skipped',
        effects: [],
        terminalOwnership: 'created'
      })
      db.markWorkerDispatchReady(dispatch.id)
      const complete = once(events, 'activation', { signal: AbortSignal.timeout(45_000) })
      db.settleWorkerReport({
        taskId,
        dispatchId: dispatch.id,
        outcome: 'succeeded',
        result: 'Manifest prepared'
      })
      const receipt: PegolottiConnectorReceipt = (await complete)[0]
      if (expected?.status === 'rejected') {
        expect(receipt).toEqual(expected)
      } else {
        expect(receipt).toMatchObject({
          status: 'activated',
          supplierId,
          commit,
          ...(expected && { portalPreview: expected })
        })
      }
      return dispatch.id
    }

    activation = watch()
    const marker = `Connecteur Pegolotti ADE ${manifest.origin}`
    const olderKey = JSON.stringify([coordinator.runId, marker, 'manifest-v1'])
    const olderTask = `task_${createHash('sha256').update(olderKey).digest('hex').slice(0, 12)}`
    db.createTask({
      id: olderTask,
      runId: coordinator.runId,
      spec: `${marker}\nFournisseur demandé ${manifest.name}`
    })
    await expect(request()).resolves.toMatchObject({ task: { taskId: olderTask, status: 'ready' } })
    db.updateTaskStatus(olderTask, 'failed')
    const previousProtocolKey = JSON.stringify([coordinator.runId, marker, 'portal-adapter-v1'])
    const previousProtocolTask = `task_${createHash('sha256').update(previousProtocolKey).digest('hex').slice(0, 12)}`
    db.createTask({
      id: previousProtocolTask,
      runId: coordinator.runId,
      spec: `${marker}\nFournisseur demandé ${manifest.name}`
    })
    const initial = await request()
    if (!('task' in initial)) {
      throw new Error('La première tâche de connecteur a échoué.')
    }
    expect(initial.task.taskId).toBe(previousProtocolTask)
    expect(readPegolottiConnectorTaskRequest(runtime, initial.task.taskId)).toMatchObject({
      requiresPortalPreview: false
    })
    expect(await readActivatedPegolottiConnectors(profileDirectory)).toEqual([])
    const previousDispatch = await deliver(initial.task.taskId, 'worker-first', manifest)
    expect(await readActivatedPegolottiConnectors(profileDirectory)).toEqual([
      { id: 'connector-97850c1158aeaedb', manifest }
    ])
    await deliver(
      await repairTask(incident()),
      'worker-variant-capability-downgrade',
      {
        ...manifest,
        cartVariants: foreignPortalDispatchRecipeWithoutVariant.cartVariants,
        portalPreview: { kind: 'unsupported', reason: 'La boutique ne montre pas le compte lié.' }
      },
      { status: 'rejected', reason: 'repair-contract-changed' }
    )
    expect((await active.activeDelivery('connector-97850c1158aeaedb'))?.dispatchId).toBe(
      previousDispatch
    )
    const preserved = {
      ...manifest,
      name: 'Fournisseur conservé',
      origin: 'https://conserve.example.fr'
    }
    await active.complete(
      { taskId: 'task_preserved', dispatchId: 'dispatch_preserved', commit: baseCommit },
      preserved
    )
    activation.stop()
    const retiring = (await active.activeDelivery('connector-97850c1158aeaedb'))!
    expect(
      await active.archiveOrigin(manifest.origin, { ...retiring, revision: retiring.revision ?? 0 })
    ).toBe(true)
    expect(await readActivatedPegolottiConnectors(profileDirectory)).toMatchObject([
      { manifest: preserved }
    ])
    expect((await active.read(previousDispatch))?.status).toBe('activated')

    activation = watch()
    const recreated = await request()
    if (!('task' in recreated)) {
      throw new Error('La deuxième tâche de connecteur a échoué.')
    }
    expect(recreated.task).toMatchObject({ runId: initial.task.runId, status: 'ready' })
    expect(recreated.task.taskId).not.toBe(initial.task.taskId)
    expect(readPegolottiConnectorTaskRequest(runtime, recreated.task.taskId)).toMatchObject({
      requiresPortalPreview: true,
      requiresCheckout: true
    })
    await expect(request()).resolves.toEqual(recreated)
    expect(await readActivatedPegolottiConnectors(profileDirectory)).toMatchObject([
      { manifest: preserved }
    ])
    const replacement = {
      ...manifest,
      ...foreignPortalRecipe,
      routes: { ...manifest.routes, catalogue: '/api/products' },
      checkout: { state: 'supported', cartPath: '/panier', reviewPath: '/commander/recapitulatif' },
      portalPreview: {
        kind: 'html',
        path: '/boutique',
        account: { kind: 'get', scriptId: 'buyer-state', path: ['buyer', 'key'] },
        products: { className: 'product' },
        recipe: {
          authenticatedHtml: `<title>Catalogue de recette</title>
            <script type="application/json" id="buyer-state">{"buyer":{"key":42}}</script>
            <h2 class="product">Riz basmati 5 kg</h2><h2 class="product">Riz basmati 10 kg</h2>`,
          signedOutHtml: `<title>Catalogue de recette</title>
            <h2 class="product">Riz basmati 5 kg</h2><h2 class="product">Riz basmati 10 kg</h2>`
        }
      }
    }
    expect(
      parseConnectorCandidateManifest(
        JSON.stringify({ ...replacement, checkout: undefined }),
        readPegolottiConnectorTaskRequest(runtime, recreated.task.taskId)!
      )
    ).toMatchObject({ routes: { catalogue: '/api/products' } })
    const recreatedDispatch = await deliver(
      recreated.task.taskId,
      'worker-recreated',
      replacement,
      {
        status: 'recipe-verified'
      }
    )
    expect(await active.read(recreatedDispatch)).toMatchObject({
      portalPreview: { status: 'recipe-verified' },
      recipeProof: { checkout: replacement.checkout }
    })
    expect(await readActivatedPegolottiConnectors(profileDirectory)).toMatchObject([
      { manifest: preserved },
      { id: 'connector-97850c1158aeaedb', manifest: replacement }
    ])

    function incident(
      supplierId: PegolottiLog['supplierId'] = 'connector-97850c1158aeaedb',
      operation: PegolottiLog['operation'] = 'catalogue'
    ): PegolottiLog {
      return {
        id: randomUUID(),
        code: 'incompatible-response',
        operation,
        supplierId,
        category: 'incident',
        build: '1.4.265',
        firstAt: '2026-01-01T00:00:00.000Z',
        lastAt: '2026-01-01T00:00:00.000Z',
        occurrences: 1,
        runId: null,
        httpStatus: 200,
        retryAt: null
      }
    }
    async function repairTask(log: PegolottiLog) {
      const staged = await requestPegolottiConnectorRepair(
        runtime,
        coordinator,
        log,
        () => readPegolottiConnectorRepairTask(runtime, coordinator, log) === null,
        active
      )
      if (!staged || !('task' in staged)) {
        throw new Error('La tâche de réparation du connecteur n’a pas été créée.')
      }
      return staged.task.taskId
    }
    const source = (await active.activeDelivery('connector-97850c1158aeaedb'))!
    const nativeReview: PegolottiLog = {
      ...incident(),
      httpStatus: null,
      connectorReview: {
        id: randomUUID(),
        source: 'agent',
        reason: 'Le format affiché est absent de la référence importée.',
        replacesDispatchId: source.dispatchId,
        proof: {
          taskId: recreated.task.taskId,
          dispatchId: source.dispatchId,
          query: 'fr11',
          scanId: '550e8400-e29b-41d4-a716-446655440000',
          productIds: ['125:0'],
          observedAt: '2026-12-08T10:00:00.000Z',
          commit: source.commit,
          origin: manifest.origin
        }
      }
    }
    if (nativeReview.connectorReview?.source !== 'agent') {
      throw new Error('Missing native review provenance')
    }
    const review = nativeReview.connectorReview
    for (const mismatch of [
      { dispatchId: 'ctx_222222222222' },
      { commit: 'a'.repeat(40) },
      { origin: 'https://other.example.com' },
      { taskId: 'task_333333333333' }
    ]) {
      await expect(
        requestPegolottiConnectorRepair(
          runtime,
          coordinator,
          {
            ...nativeReview,
            connectorReview: { ...review, proof: { ...review.proof, ...mismatch } }
          },
          () => true,
          active
        )
      ).resolves.toBeNull()
    }
    const nativeRepair = await repairTask(nativeReview)
    expect(db.getTask(nativeRepair)?.spec).toContain(JSON.stringify(review.proof))
    expect(readPegolottiConnectorTaskRequest(runtime, nativeRepair)?.repair?.reviewOrigin).toEqual({
      source: 'agent',
      proof: review.proof
    })
    expect(readPegolottiConnectorRepairTask(runtime, coordinator, nativeReview)).toMatchObject({
      taskId: nativeRepair
    })
    // Another incident on the same delivery joins the open repair instead of opening a rival one.
    const joining = incident()
    await requestPegolottiConnectorRepair(runtime, coordinator, joining, () => true, active).catch(
      () => null
    )
    expect(readPegolottiConnectorRepairTask(runtime, coordinator, joining)).toBeNull()
    // An incident of another operation is not covered by that repair, so it gets its own.
    const otherOperation = incident(undefined, 'orders')
    await requestPegolottiConnectorRepair(
      runtime,
      coordinator,
      otherOperation,
      () => true,
      active
    ).catch(() => null)
    expect(readPegolottiConnectorRepairTask(runtime, coordinator, otherOperation)).not.toBeNull()
    db.updateTaskStatus(nativeRepair, 'blocked')
    const forbidden = await repairTask(incident())
    await deliver(
      forbidden,
      'worker-forbidden-repair',
      { ...replacement, routes: { ...replacement.routes, cartMutation: '/api/cart/new-line' } },
      { status: 'rejected', reason: 'repair-contract-changed' }
    )
    const refusedInvoiceDowngrade = await repairTask(incident())
    const { invoices: _invoiceList, invoicePdf: _invoiceFile, ...routes } = replacement.routes
    await deliver(
      refusedInvoiceDowngrade,
      'worker-invoice-mode-downgrade',
      { ...replacement, ...foreignPortalManualInvoiceRecipe, routes },
      { status: 'rejected', reason: 'repair-contract-changed' }
    )
    expect(await active.activeDelivery('connector-97850c1158aeaedb')).toMatchObject({
      dispatchId: recreatedDispatch,
      manifest: replacement
    })

    const staleTask = await repairTask(incident())
    db.updateTaskStatus(staleTask, 'blocked')
    const fixIncident = incident()
    const fixTask = await repairTask(fixIncident)
    db.updateTaskStatus(staleTask, 'ready')
    const repaired = {
      ...replacement,
      routes: { ...replacement.routes, catalogue: '/api/products-v2' }
    }
    const repairedDispatch = await deliver(fixTask, 'worker-valid-repair', repaired, {
      status: 'recipe-verified'
    })
    expect(await active.activeDelivery('connector-97850c1158aeaedb')).toMatchObject({
      dispatchId: repairedDispatch,
      revision: 2,
      manifest: repaired
    })
    await expect(
      requestPegolottiConnectorRepair(runtime, coordinator, nativeReview, () => true, active)
    ).resolves.toBeNull()
    await expect(
      requestPegolottiConnectorRepair(runtime, coordinator, fixIncident, () => true, active)
    ).resolves.toMatchObject({ task: { taskId: fixTask, status: 'completed' } })
    const brokeAgain = { ...fixIncident, lastAt: '2999-01-01T00:00:00.000Z' }
    const episode = await requestPegolottiConnectorRepair(
      runtime,
      coordinator,
      brokeAgain,
      () => readPegolottiConnectorRepairTask(runtime, coordinator, brokeAgain)?.taskId === fixTask,
      active
    )
    const nextEpisode = episode && 'task' in episode ? episode.task.taskId : undefined
    expect(nextEpisode).toMatch(/^task_/)
    expect(nextEpisode).not.toBe(fixTask)
    expect(readPegolottiConnectorTaskRequest(runtime, nextEpisode!)?.repair).toMatchObject({
      incidentId: fixIncident.id,
      replacesDispatchId: repairedDispatch
    })
    expect(readPegolottiConnectorRepairTask(runtime, coordinator, brokeAgain)).toMatchObject({
      taskId: nextEpisode
    })

    await deliver(staleTask, 'worker-stale-repair', replacement, {
      status: 'rejected',
      reason: 'replacement-stale'
    })
    expect(await active.activeDelivery('connector-97850c1158aeaedb')).toMatchObject({
      dispatchId: repairedDispatch,
      manifest: repaired
    })

    const retiringAgain = (await active.activeDelivery('connector-97850c1158aeaedb'))!
    expect(
      await active.archiveOrigin(manifest.origin, {
        ...retiringAgain,
        revision: retiringAgain.revision ?? 0
      })
    ).toBe(true)
    const incomplete = await request()
    if (!('task' in incomplete)) {
      throw new Error('La tâche de vérification du manifeste incomplet a échoué.')
    }
    expect(incomplete.task.taskId).not.toBe(recreated.task.taskId)
    await deliver(incomplete.task.taskId, 'worker-incomplete', manifest, {
      status: 'rejected',
      reason: 'portal-preview-missing'
    })
    expect(await readActivatedPegolottiConnectors(profileDirectory)).toEqual([
      { id: expect.any(String), manifest: preserved }
    ])

    const manual = {
      ...replacement,
      ...foreignPortalDispatchRecipeWithoutVariant,
      name: 'Grossiste sans PDF',
      origin: 'https://grossiste-sans-pdf.example.com',
      routes,
      portalPreview: { kind: 'unsupported', reason: 'Le compte ne figure pas dans le catalogue.' }
    }
    const manualId = 'connector-73a7fc0bd48d09f5'
    const manualPreview = {
      status: 'unsupported',
      reason: 'Le compte ne figure pas dans le catalogue.'
    } as const
    const recipeProof = {
      source: 'fixture',
      session: 'verified',
      catalogue: ['pagination', 'references', 'variants', 'packaging', 'prices', 'attributes'],
      invoices: { mode: 'manual', reason: 'Les factures sont envoyées séparément du portail.' },
      promotions: { mode: 'catalogue', coverage: 'listed' },
      dispatchOffer: 'recipe-verified',
      orders: 'portal',
      cart: ['read', 'add', 'set-quantity', 'remove'],
      cartVariants: {
        mode: 'unavailable',
        reason: 'Le portail demande de choisir la variante avant l’ajout.'
      },
      portalPreview: manualPreview
    }
    let firstManualTask: string | undefined
    for (const worker of ['worker-manual-invoices', 'worker-manual-invoices-reinstalled']) {
      const requested = await requestPegolottiConnector(
        runtime,
        coordinator,
        { name: manual.name, portal: manual.origin },
        '1.4.265',
        () => false,
        active
      )
      if (!('task' in requested)) {
        throw new Error('La tâche du fournisseur sans PDF n’a pas été créée.')
      }
      const { taskId } = requested.task
      await deliver(taskId, worker, manual, manualPreview, manualId)
      const receipt = await activation.status(taskId)
      expect(receipt).toMatchObject({ status: 'activated', supplierId: manualId, recipeProof })
      activation.stop()
      if (!firstManualTask) {
        firstManualTask = taskId
        const retiringManual = (await active.activeDelivery(manualId))!
        expect(
          await active.archiveOrigin(manual.origin, {
            ...retiringManual,
            revision: retiringManual.revision ?? 0
          })
        ).toBe(true)
        expect(await active.activeDelivery(manualId)).toBeNull()
      } else {
        expect(taskId).not.toBe(firstManualTask)
        expect(await active.activeDelivery(manualId)).toMatchObject({
          manifest: manual,
          revision: 1
        })
      }
      activation = watch()
      expect(await activation.status(taskId)).toEqual(receipt)
    }
  } finally {
    activation?.stop()
    db.close()
    hostRef.current = null
    if (dirname(root) === temp) {
      await rm(root, { recursive: true, force: true })
    }
  }
})
