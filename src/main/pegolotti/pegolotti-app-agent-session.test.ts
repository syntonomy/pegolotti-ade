import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import {
  mintStructuredWorkerHandle,
  mintStructuredWorkerPaneKey,
  structuredWorkerIdentities,
  structuredWorkerProcessIncarnation
} from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { checkoutConnectorProtocol, connectorTaskId } from './connector-request-selection'
import {
  pegolottiAgentToolLimits,
  pegolottiAppAgentSession,
  pegolottiConnectorToolLimits
} from './pegolotti-app-agent-session'

const coordinatorId = createOrcaSessionId(() => 'e7e51caf-e6a1-4ca7-a423-07d34ef4866d')
const folders: string[] = []
afterEach(async () => {
  await Promise.all(folders.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function folder(owner?: string): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'pegolotti-app-agent-'))
  folders.push(path)
  if (owner) {
    await writeFile(join(path, '.pegolotti-owner.json'), owner)
  }
  return path
}

function record(workspaceId: string): AgentSessionRecord {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the predicate reads only the workspace.
  return { location: { workspaceId } } as AgentSessionRecord
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the predicate reads only these fields.
const assistant = { folderWorkspaceId: 'home-1', pegolottiManagedRole: 'orders' } as Bot
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the predicate reads only these fields.
const otherBot = { folderWorkspaceId: 'home-2' } as Bot

it('marks the Pegolotti assistants and connector agents, not the owner coding chats', async () => {
  const isAppAgent = pegolottiAppAgentSession(() => [assistant, otherBot])
  const project = await folder()
  const connectors = await folder('{"kind":"pegolotti-native-connectors","profile":"p"}')
  expect(await isAppAgent(record('folder:home-1'), project)).toBe(true)
  expect(await isAppAgent(record('folder:project'), connectors)).toBe(true)
  expect(await isAppAgent(record('folder:home-2'), project)).toBe(false)
  expect(await isAppAgent(record('worktree:repo'), project)).toBe(false)
})

it('takes the shell only from workers of an app-created connector request', async () => {
  const connectors = await folder('{"kind":"pegolotti-native-connectors","profile":"p"}')
  const project = await folder()
  const db = new OrchestrationDb(':memory:')
  const runtime = { getOrchestrationDb: () => db }
  const run = db.createRun({
    objective: 'Créer le connecteur',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorOrcaSessionId: coordinatorId
  })
  const marker = 'Connecteur Pegolotti ADE https://supplier.example.com'
  const connectorTask = db.createTask({
    id: connectorTaskId(marker, run.id, checkoutConnectorProtocol),
    runId: run.id,
    spec: `${marker}\nFournisseur demandé Grossiste`
  })
  const ownTask = db.createTask({ runId: run.id, spec: 'Analyse ce format de facture.' })
  const workers = [
    { sessionId: 'connector-worker', taskId: connectorTask.id },
    { sessionId: 'coordinator-helper', taskId: ownTask.id }
  ].map(({ sessionId, taskId }) => {
    const identity = structuredWorkerIdentities.register({
      handle: mintStructuredWorkerHandle(),
      sessionId,
      agent: 'codex',
      paneKey: mintStructuredWorkerPaneKey(sessionId),
      processIncarnation: structuredWorkerProcessIncarnation(sessionId),
      worktreeId: 'folder:connectors',
      hostScope: { kind: 'local', hostId: 'local' }
    })
    const { dispatch } = db.createStartingWorkerDispatch({
      taskId,
      creator: { kind: 'session', orcaSessionId: coordinatorId },
      maxDepth: 8,
      startOptions: { agent: 'codex' }
    })
    db.prepareStartingWorkerAuthority({
      dispatchId: dispatch.id,
      handle: identity.handle,
      paneKey: identity.paneKey,
      processIncarnation: identity.processIncarnation,
      worktreeId: 'folder:connectors',
      effects: [],
      setupState: 'not_configured'
    })
    return identity
  })
  try {
    const limits = pegolottiConnectorToolLimits(runtime)
    expect(await limits({ sessionId: 'connector-worker' }, connectors)).toEqual({
      shell: true,
      subagents: true
    })
    expect(await limits({ sessionId: 'coordinator-helper' }, connectors)).toEqual({
      shell: false,
      subagents: true
    })
    expect(await limits({ sessionId: 'connector-coordinator' }, connectors)).toEqual({
      shell: false,
      subagents: true
    })
    expect(await limits({ sessionId: 'connector-worker' }, project)).toBeNull()
  } finally {
    workers.forEach((identity) => structuredWorkerIdentities.forget(identity.handle))
    db.close()
  }
})

it('withholds hidden subagents but not the shell from the Pegolotti assistants', async () => {
  const project = await folder()
  const runtime = { getOrchestrationDb: () => new OrchestrationDb(':memory:') }
  const limits = pegolottiAgentToolLimits(() => [assistant, otherBot], runtime)
  expect(await limits(record('folder:home-1'), project)).toEqual({ shell: false, subagents: true })
  expect(await limits(record('folder:home-2'), project)).toBeNull()
})
