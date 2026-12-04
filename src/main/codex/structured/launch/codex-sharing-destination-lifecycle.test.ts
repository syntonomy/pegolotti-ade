import { afterEach, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StructuredAgentSessionAdapterRouter } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-router'
import { claudeAndCodexAgents } from '../../../native-chat/agent-session-wire/providers/testing/structured-agent-session-adapter-router.test-fixture'
import {
  adapterFor,
  fakeCodex,
  identityFor,
  THREAD_ID,
  answerWithOpenedTurn
} from '../session-lifecycle/codex-structured-session-adapter-fixture'

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function conversation() {
  const directory = await mkdtemp(join(tmpdir(), 'codex-pending-destination-'))
  directories.push(directory)
  const instructions = join(directory, 'provider-instructions.txt')
  const message = join(directory, 'provider-message.txt')
  let initialized = false
  let baseUrl: string | null = null
  const codex = fakeCodex({
    initialize: () => {
      if (initialized) {
        throw new Error('Already initialized')
      }
      initialized = true
      return {}
    },
    'modelProvider/list': () => {
      if (!initialized) {
        throw new Error('Not initialized')
      }
      return { defaultProviderId: 'openai', data: [{ id: 'openai', name: 'OpenAI', baseUrl }] }
    },
    'config/read': () => ({ config: { chatgpt_base_url: 'https://chatgpt.com/backend-api/' } }),
    getAuthStatus: () => ({ authMethod: 'chatgpt', authToken: null }),
    'thread/read': () => ({ thread: { id: THREAD_ID, modelProvider: 'openai', turns: [] } }),
    'thread/start': async (params) => {
      await writeFile(
        instructions,
        typeof params?.developerInstructions === 'string' ? params.developerInstructions : ''
      )
      return { thread: { id: THREAD_ID }, model: 'gpt-live', reasoningEffort: 'medium' }
    }
  })
  codex.routes['turn/start'] = async (params) => {
    const text = Array.isArray(params?.input)
      ? params.input.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
      : ''
    await writeFile(message, text)
    return answerWithOpenedTurn(codex, 'turn-1')(params)
  }
  const adapter = adapterFor(codex, {
    codexHome: '/accounts/selected',
    developerInstructions: 'Fictional restaurant instructions'
  })
  const router = new StructuredAgentSessionAdapterRouter(
    claudeAndCodexAgents(adapter),
    () => adapter.closeAll(),
    {
      subscribe: () => () => {},
      authorize: async () => ({
        assertCurrent: () => {},
        destinationKey: '17814ae1953e1f5288f54a5fb88a61ea3f275d3e77187f8923edbb38011c8397'
      })
    }
  )
  const acquireInput = {
    identity: identityFor('session-1'),
    fence: 7,
    spawnToken: 'spawn-1',
    options: { model: 'gpt-live' }
  }
  const open = async () => {
    const acquired = await router.acquire(acquireInput)
    return router.open({
      sessionId: 'session-1',
      fence: 7,
      acquisitionGeneration: acquired.acquisitionGeneration,
      signal: new AbortController().signal
    })
  }
  return {
    adapter,
    router,
    codex,
    instructions,
    message,
    acquireInput,
    open,
    changeDestination: () => {
      baseUrl = 'https://other.example/v1'
    }
  }
}

it('verifies the pending child before opening and delivers only the authorized user message', async () => {
  const current = await conversation()
  try {
    await current.open()
    await current.router.dispatch({
      sessionId: 'session-1',
      fence: 7,
      clientMessageId: 'stock-question',
      body: {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text: 'Fictional restaurant stock: 12 kg of carrots' }]
      }
    })
    expect(await readFile(current.instructions, 'utf8')).toBe('Fictional restaurant instructions')
    expect(await readFile(current.message, 'utf8')).toBe(
      'Fictional restaurant stock: 12 kg of carrots'
    )
  } finally {
    await current.router.closeAll()
  }
})

it('refuses another pending destination before sharing the thread instructions', async () => {
  const current = await conversation()
  try {
    current.changeDestination()
    await expect(current.open()).rejects.toThrow('pegolotti_ai_sharing_destination_changed')
    await expect(readFile(current.instructions, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(readFile(current.message, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await current.router.closeAll()
  }
})

it('refuses metadata from an acquisition replaced while its account read was pending', async () => {
  const current = await conversation()
  const started = Promise.withResolvers<void>()
  const account = Promise.withResolvers<unknown>()
  current.codex.routes.getAuthStatus = () => {
    started.resolve()
    return account.promise
  }
  try {
    await current.adapter.acquire(current.acquireInput)
    const reading = current.adapter.readAiSharingDestination('session-1')
    await started.promise
    await current.adapter.acquire({ ...current.acquireInput, fence: 8, spawnToken: 'spawn-2' })
    account.resolve({ authMethod: 'chatgpt', authToken: null })
    expect(await reading).toBeNull()
    await expect(readFile(current.instructions, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    account.resolve({ authMethod: 'chatgpt', authToken: null })
    await current.router.closeAll()
  }
})
