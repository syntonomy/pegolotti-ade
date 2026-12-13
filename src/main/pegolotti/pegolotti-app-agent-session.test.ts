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
import {
  pegolottiAppAgentSession,
  pegolottiConnectorToolLimits
} from './pegolotti-app-agent-session'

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

it('takes the shell from connector workers and hidden subagents from the whole connector folder', async () => {
  const connectors = await folder('{"kind":"pegolotti-native-connectors","profile":"p"}')
  const project = await folder()
  const worker = structuredWorkerIdentities.register({
    handle: mintStructuredWorkerHandle(),
    sessionId: 'connector-worker',
    agent: 'codex',
    paneKey: mintStructuredWorkerPaneKey('connector-worker'),
    processIncarnation: structuredWorkerProcessIncarnation('connector-worker'),
    worktreeId: 'folder:connectors',
    hostScope: { kind: 'local', hostId: 'local' }
  })
  try {
    const limits = pegolottiConnectorToolLimits(() => null)
    expect(await limits({ sessionId: 'connector-worker' }, connectors)).toEqual({
      shell: true,
      subagents: true
    })
    expect(await limits({ sessionId: 'connector-coordinator' }, connectors)).toEqual({
      shell: false,
      subagents: true
    })
    expect(await limits({ sessionId: 'connector-worker' }, project)).toBeNull()
  } finally {
    structuredWorkerIdentities.forget(worker.handle)
  }
})
