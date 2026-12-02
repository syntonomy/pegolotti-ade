import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { AgentSessionMutationEnvelope } from '../../shared/agent-session/agent-session-wire'
import { getRepoMainWorktreeId } from '../../shared/worktree/id'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { HOST_TEST_NOW } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { createRestTestRig } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-rest-test-rig.test-fixture'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import '../runtime/rpc/dispatch/testing/unused-default-rpc-methods.test-fixture'
import { runtimeStub } from '../runtime/rpc/methods/agent-launch/agent-launch.test-fixture'
import type * as workerThreadChildProcess from '../worker-thread-child-process/worker-thread-child-process'
import { preparePegolottiConnectorCoordinator } from './connector-authoring-coordinator'
import { readPegolottiConnectorCoordinator } from './connector-authoring-registration'
import {
  readPegolottiConnectorTaskRequest,
  requestPegolottiConnector
} from './connector-onboarding'
import * as connectorWorker from './connector-onboarding-worker'

vi.mock('../worker-thread-child-process/worker-thread-child-process', async (original) => ({
  ...(await original<typeof workerThreadChildProcess>()),
  canSpawnOnWorkerThread: () => false
}))

it('keeps the same native connector task ready for portal login after reopening the coordinator', async () => {
  const startWorker = vi
    .spyOn(connectorWorker, 'startConnectorTask')
    .mockImplementation(async (_runtime, _coordinator, task) => ({
      task: { ...task, status: 'dispatched' },
      agent: 'started'
    }))
  const temporary = await realpath(tmpdir())
  const profile = await realpath(await mkdtemp(join(temporary, 'pegolotti-connectors-native-')))
  expect(dirname(profile)).toBe(temporary)
  vi.useFakeTimers({ now: HOST_TEST_NOW, toFake: ['Date'] })
  const rig = await createRestTestRig({ idleSweep: { intervalMs: 60_000 } })
  const db = new OrchestrationDb(':memory:')
  try {
    setStructuredAgentSessionHost(rig.host)
    const repo = { id: 'connector-fixture-project', path: join(profile, 'connector-sources') }
    const workspaceId = getRepoMainWorktreeId(repo)
    const runtime = {
      ...runtimeStub(),
      addRepo: async () => repo,
      getOrchestrationDb: () => db,
      ensureStructuredAgentSessionHost: async () => {},
      cancelMessageWaiters: () => {},
      showManagedWorktree: async () => ({
        id: workspaceId,
        repoId: repo.id,
        hostId: 'local',
        path: repo.path,
        isArchived: false,
        git: { isMainWorktree: true, isBare: false },
        head: (await gitExecFileAsync(['rev-parse', 'HEAD'], { cwd: repo.path })).stdout.trim()
      }),
      resolveStructuredAgentSessionCreateIntent: async (input: {
        envelope: AgentSessionMutationEnvelope
        worktree: string
      }) => ({
        envelope: input.envelope,
        location: {
          executionHostId: 'local',
          wslDistro: null,
          workspaceId: input.worktree.slice('id:'.length),
          workspaceKind: 'git-worktree'
        },
        provider: 'codex',
        agent: 'codex',
        accountHome: { variable: 'CODEX_HOME', path: join(profile, 'codex-fixture') },
        options: { model: 'gpt-5.6-sol' },
        runtimeKind: 'native'
      })
    } as unknown as Parameters<typeof preparePegolottiConnectorCoordinator>[0]
    const prepare = () =>
      preparePegolottiConnectorCoordinator(runtime, 'restaurant-a', profile, () => {})
    const [coordinator, repeated] = await Promise.all([prepare(), prepare()])
    expect(repeated).toEqual(coordinator)
    setStructuredAgentSessionHost(await rig.restart())
    expect(await prepare()).toEqual(coordinator)
    expect(readPegolottiConnectorCoordinator(profile)).toEqual({
      sessionId: coordinator.sessionId,
      workspaceId,
      runId: coordinator.runId
    })
    expect(db.getRun(coordinator.runId)).toMatchObject({
      objective: 'Création des connecteurs Pegolotti',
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
  } finally {
    startWorker.mockRestore()
    setStructuredAgentSessionHost(null)
    await rig.dispose()
    db.close()
    vi.useRealTimers()
    if (dirname(profile) === temporary) {
      await rm(profile, { recursive: true, force: true })
    }
  }
}, 60_000)
