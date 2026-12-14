import { access, mkdtemp, realpath, rm } from 'node:fs/promises'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { AgentSessionMutationEnvelope } from '../../shared/agent-session/agent-session-wire'
import { getFolderWorkspaceWorktree } from '../../shared/folder-workspaces/folder-workspace-worktree'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { HOST_TEST_NOW } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { createRestTestRig } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-rest-test-rig.test-fixture'
import { Store } from '../persistence/loading-store/store'
import { ProfileStateSqliteAuthority } from '../persistence/profile-state/profile-state-sqlite-authority'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { RuntimeProjectGroupController } from '../runtime/repositories/runtime-project-group-controller'
import '../runtime/rpc/dispatch/testing/unused-default-rpc-methods.test-fixture'
import { runtimeStub } from '../runtime/rpc/methods/agent-launch/agent-launch.test-fixture'
import type * as workerThreadChildProcess from '../worker-thread-child-process/worker-thread-child-process'
import type * as pdfClient from '../google/google-pdf-text-client'
import { verifySyntheticNativeConnectorJourney } from './connector-native-journey.test-fixture'
import { preparePegolottiConnectorCoordinator } from './connector-authoring-coordinator'
import { readPegolottiConnectorCoordinator } from './connector-authoring-registration'
import {
  readPegolottiConnectorTaskRequest,
  requestPegolottiConnector
} from './connector-onboarding'

vi.mock('../worker-thread-child-process/worker-thread-child-process', async (original) => ({
  ...(await original<typeof workerThreadChildProcess>()),
  canSpawnOnWorkerThread: () => false
}))

vi.mock('../google/google-pdf-text-client', async (original) => ({
  ...(await original<typeof pdfClient>()),
  pdfTextViaWorker: (await import('../google/google-pdf-text')).pdfText
}))
const syntheticPortal: Record<string, unknown> = {
  '/api/account': { id: 'synthetic-buyer', authenticated: true },
  '/api/catalogue': {
    products: [
      {
        id: 'CARROT-1',
        reference: 'CARROT-1',
        name: 'Carottes synthétiques',
        amountCents: 249,
        taxBasis: 'HT',
        minQuantity: 4,
        quantityStep: 2
      }
    ],
    nextCursor: null
  },
  '/api/orders': {
    orders: [
      {
        id: 'CMD-71',
        reference: 'CMD-71',
        orderedOn: '2026-12-01',
        status: 'Livrée',
        totalCents: 996,
        sourceUrl: '/commandes/71',
        detailsStatus: 'available',
        lines: [
          {
            name: 'Carottes synthétiques',
            reference: 'CARROT-1',
            quantity: 4,
            unitPriceCents: 249,
            totalCents: 996,
            taxBasis: 'HT'
          }
        ]
      }
    ]
  },
  '/api/cart': { lines: [], totalCents: null }
}
vi.mock('electron', () => ({
  BrowserWindow: class {},
  session: {
    fromPartition: () =>
      Object.assign(new EventEmitter(), {
        setPermissionCheckHandler() {},
        setPermissionRequestHandler() {},
        webRequest: { onBeforeRequest() {}, onBeforeSendHeaders() {}, onHeadersReceived() {} },
        clearStorageData: () => Promise.resolve()
      })
  },
  net: {
    request: ({ url, method }: { url: string; method: string }) => {
      const location = new URL(url)
      if (method !== 'GET' || location.origin !== 'https://comptoir-independent.example.com') {
        throw new Error('The synthetic portal permits only its own GET requests')
      }
      const path = location.pathname
      const body = syntheticPortal[path]
      if (!body) {
        throw new Error('The synthetic portal has no such route')
      }
      const request = Object.assign(new EventEmitter(), {
        abort() {},
        setHeader() {},
        end() {
          request.emit(
            'response',
            Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
              statusCode: 200,
              headers: { 'content-type': 'application/json' }
            })
          )
        }
      })
      return request
    }
  }
}))

it('creates a native connector, then imports its orders, prices, order rules and next collection after reopening', async () => {
  const temporary = await realpath(tmpdir())
  const profile = await realpath(await mkdtemp(join(temporary, 'pegolotti-connectors-native-')))
  expect(dirname(profile)).toBe(temporary)
  vi.useFakeTimers({ now: HOST_TEST_NOW, toFake: ['Date'] })
  const rig = await createRestTestRig({ idleSweep: { intervalMs: 60_000 } })
  const db = new OrchestrationDb(':memory:')
  const openStore = () =>
    new Store({
      dataFile: join(profile, 'orca-data.json'),
      pegolottiDesktop: true,
      profileStateAuthority: new ProfileStateSqliteAuthority(
        join(profile, 'profile-state.db'),
        'connector-coordinator'
      )
    })
  let store = openStore()
  try {
    setStructuredAgentSessionHost(rig.host)
    const unused = (): never => {
      throw new Error('unused')
    }
    const folders = new RuntimeProjectGroupController({
      getStore: () => store,
      resolveRepo: unused,
      notifyReposChanged: () => {},
      resolveFolderConnectionId: () => null,
      teardownFolderWorkspacePtys: async () => {},
      acquireFileWatcherRemoval: unused,
      cleanupRemovedFolderWorkspaceState: () => {},
      emitWorktreeLifecycle: () => {}
    })
    const runtime = Object.assign(new OrcaRuntimeService(), runtimeStub(), {
      getOrchestrationDb: () => db,
      ensureStructuredAgentSessionHost: async () => {},
      cancelMessageWaiters: () => {},
      listProjectGroups: () => folders.listGroups(),
      listFolderWorkspaces: () => folders.listFolderWorkspaces(),
      createProjectGroup: folders.createGroup.bind(folders),
      createFolderWorkspace: folders.createFolderWorkspace.bind(folders),
      showManagedTerminalWorkspace: async (selector: string) => {
        const folder = folders
          .listFolderWorkspaces()
          .find((entry) => `id:${folderWorkspaceKey(entry.id)}` === selector)
        if (!folder) {
          throw new Error('selector_not_found')
        }
        return getFolderWorkspaceWorktree(folder)
      },
      resolveStructuredAgentSessionCreateIntent: async (input: {
        envelope: AgentSessionMutationEnvelope
        worktree: string
      }) => ({
        envelope: input.envelope,
        location: {
          executionHostId: 'local',
          wslDistro: null,
          workspaceId: input.worktree.slice('id:'.length),
          workspaceKind: 'folder'
        },
        provider: 'codex',
        agent: 'codex',
        accountHome: { variable: 'CODEX_HOME', path: join(profile, 'codex-fixture') },
        options: { model: 'gpt-5.6-sol' },
        runtimeKind: 'native'
      })
    })
    const prepare = () =>
      preparePegolottiConnectorCoordinator(runtime, 'restaurant-a', profile, () => {})
    const [coordinator, repeated] = await Promise.all([prepare(), prepare()])
    expect(repeated).toEqual(coordinator)
    const workspace = store
      .getFolderWorkspaces()
      .find((entry) => entry.folderPath === join(profile, 'connector-authoring'))
    expect(workspace).toMatchObject({ isArchived: false })
    if (!workspace) {
      throw new Error('The connector workspace must be persisted.')
    }
    const workspaceId = folderWorkspaceKey(workspace.id)
    expect(coordinator.workspaceId).toBe(workspaceId)
    await expect(access(join(workspace.folderPath, '.git'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
    store.flushOrThrow()
    store.freezeWrites()
    store = openStore()
    setStructuredAgentSessionHost(await rig.restart())
    expect(rig.store.getConversation(coordinator.sessionId)).toMatchObject({
      neverStarted: true,
      location: { workspaceId, workspaceKind: 'folder' },
      ownerObservation: { claimStatus: 'released', ownerProcess: null }
    })
    expect(await prepare()).toEqual(coordinator)
    expect(readPegolottiConnectorCoordinator(profile)).toEqual({
      sessionId: coordinator.sessionId,
      workspaceId,
      runId: coordinator.runId,
      connectorMode: 'native'
    })
    expect(db.getRun(coordinator.runId)).toMatchObject({
      coordinator_orca_session_id: coordinator.sessionId
    })

    const request = await requestPegolottiConnector(
      runtime,
      coordinator,
      { name: 'Comptoir indépendant', portal: 'https://comptoir-independent.example.com/b2b/shop' },
      'inconnue',
      () => true,
      undefined,
      undefined,
      { waitForPortal: true }
    )
    expect(request).toMatchObject({
      task: { runId: coordinator.runId, status: 'ready' },
      agent: 'waiting'
    })
    if (!('task' in request)) {
      throw new Error('La demande doit avoir une tâche native.')
    }
    expect(readPegolottiConnectorTaskRequest(runtime, request.task.taskId)).toMatchObject({
      origin: 'https://comptoir-independent.example.com',
      portal: 'https://comptoir-independent.example.com/b2b/shop',
      status: 'ready'
    })
    await verifySyntheticNativeConnectorJourney(
      runtime,
      profile,
      coordinator,
      request.task.taskId,
      store
    )
  } finally {
    store.freezeWrites()
    setStructuredAgentSessionHost(null)
    await rig.dispose()
    db.close()
    vi.useRealTimers()
    if (dirname(profile) === temporary) {
      await rm(profile, { recursive: true, force: true })
    }
  }
})
