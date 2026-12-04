import { createHash } from 'node:crypto'
import type { CodexAppServerRpc } from '../../app-server/codex-app-server-session'
import type { AgentSessionSharingDestination } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-sharing-guard'
import type {
  CodexAcquisitionAttempt,
  CodexAcquisitionRegistry,
  CodexSession,
  CodexStructuredLaunch
} from '../session-lifecycle/codex-structured-session-state'
import { initializeCodexAppServerConnection } from '../../app-server/codex-app-server-handshake'
import { waitForPromiseWithSignal } from '../../../../shared/concurrency/abort-signal-reason'
import {
  CodexAppServerUnsupportedError,
  isCodexAppServerRequestError
} from '../../app-server/codex-app-server-request-error'

type JsonRecord = Record<string, unknown>

function record(value: unknown): JsonRecord | null {
  return isRecord(value) ? value : null
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function codexAiSharingDestination(input: {
  providers: unknown
  config: unknown
  account: unknown
  thread?: unknown
}): { display: { providerName: string; endpoint: string }; identity: string[] } | null {
  const providers = record(input.providers)
  const config = record(record(input.config)?.config)
  const account = record(record(input.account)?.account)
  const thread = record(record(input.thread)?.thread)
  const id = 'thread' in input ? thread?.modelProvider : providers?.defaultProviderId
  if (!providers || !config || typeof id !== 'string' || !Array.isArray(providers.data)) {
    return null
  }
  const provider = providers.data.map(record).find((candidate) => candidate?.id === id)
  if (!provider || typeof provider.name !== 'string') {
    return null
  }
  let baseUrl = provider.baseUrl
  if (baseUrl === null && id === 'openai') {
    // Codex 0.173 packaged defaults include this URL for every auth mode (model-provider/chatgpt_base_url.rs).
    if (
      config.openai_base_url ||
      (config.chatgpt_base_url && config.chatgpt_base_url !== 'https://chatgpt.com/backend-api/')
    ) {
      return null
    }
    if (account?.type === 'chatgpt') {
      baseUrl = 'https://chatgpt.com/backend-api/codex'
    } else if (account?.type === 'apiKey') {
      baseUrl = 'https://api.openai.com/v1'
    } else {
      return null
    }
  }
  if (typeof baseUrl !== 'string') {
    return null
  }
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    return null
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    return null
  }
  const name = provider.name.trim()
  if (
    !name ||
    name.length > 100 ||
    [...name].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
  ) {
    return null
  }
  return {
    display: { providerName: name, endpoint: url.origin },
    identity: [id, name, url.href]
  }
}

async function readCodexSharingAccount(
  request: (method: string, params: Record<string, unknown>) => Promise<unknown>
): Promise<unknown> {
  try {
    // account/read also discovers workspace routing over the network; only the auth mode is needed.
    const status = record(
      await request('getAuthStatus', { includeToken: false, refreshToken: false })
    )
    const mode = status?.authMethod
    return {
      account:
        mode === 'chatgpt' ? { type: 'chatgpt' } : mode === 'apikey' ? { type: 'apiKey' } : null
    }
  } catch (error) {
    if (
      (isCodexAppServerRequestError(error) || error instanceof CodexAppServerUnsupportedError) &&
      error.method === 'getAuthStatus' &&
      error.code === -32601
    ) {
      return request('account/read', { refreshToken: false })
    }
    throw error
  }
}

export async function readCodexSharingDestination(
  rpc: Pick<CodexAppServerRpc, 'request'>,
  input: { home: string; cwd: string; threadId?: string; threadModelProvider?: string }
): Promise<AgentSessionSharingDestination | null> {
  try {
    const request = (method: string, params: Record<string, unknown>) =>
      rpc.request(method, params, { timeoutMs: 3_000 })
    const [providers, config, account, thread] = await Promise.all([
      request('modelProvider/list', {}),
      request('config/read', { cwd: input.cwd }),
      readCodexSharingAccount(request),
      input.threadModelProvider
        ? Promise.resolve({ thread: { modelProvider: input.threadModelProvider } })
        : input.threadId
          ? request('thread/read', { threadId: input.threadId, includeTurns: false })
          : Promise.resolve(undefined)
    ])
    const destination = codexAiSharingDestination({
      providers,
      config,
      account,
      ...(input.threadId || input.threadModelProvider ? { thread } : {})
    })
    if (!destination) {
      return null
    }
    return {
      ...destination.display,
      destinationKey: createHash('sha256')
        .update(JSON.stringify(['codex', input.home, destination.identity]))
        .digest('hex')
    }
  } catch {
    return null
  }
}

export async function readCodexThreadSharingProvider(
  rpc: Pick<CodexAppServerRpc, 'request'>,
  threadId: string
): Promise<string | null> {
  const response = await rpc.request(
    'thread/read',
    { threadId, includeTurns: false },
    { timeoutMs: 3_000 }
  )
  const provider = record(record(response)?.thread)?.modelProvider
  return typeof provider === 'string' && provider.trim() ? provider : null
}

export function readCodexAcquisitionSharingDestination(
  context: {
    acquisitions: CodexAcquisitionRegistry
    input: { identity: { sessionId: string }; signal?: AbortSignal }
  },
  attempt: CodexAcquisitionAttempt,
  launch: Pick<CodexStructuredLaunch, 'codexHome' | 'cwd' | 'resumeThreadId'>
) {
  const { acquisitions, input } = context
  const { sessionId } = input.identity
  const { signal } = input
  const connection = attempt.window.connection
  const generation = attempt.acquisitionGeneration
  return async (): Promise<AgentSessionSharingDestination | null> => {
    if (!connection || !generation || !launch.codexHome) {
      return null
    }
    const current = (): void => {
      signal?.throwIfAborted()
      acquisitions.assertCurrent(sessionId, attempt)
      if (
        attempt.acquisitionGeneration !== generation ||
        attempt.window.connection !== connection ||
        attempt.exitError ||
        connection.closed
      ) {
        throw new Error('codex sharing destination acquisition ended')
      }
    }
    try {
      current()
      await waitForPromiseWithSignal(initializeCodexAppServerConnection(connection, null), signal)
      current()
      const destination = await readCodexSharingDestination(connection, {
        home: launch.codexHome,
        cwd: launch.cwd,
        ...(launch.resumeThreadId ? { threadId: launch.resumeThreadId } : {})
      })
      current()
      return destination
    } catch {
      return null
    }
  }
}

export function readCodexSessionSharingDestination(
  sessions: ReadonlyMap<string, CodexSession>,
  acquisitions: CodexAcquisitionRegistry
) {
  return async (sessionId: string): Promise<AgentSessionSharingDestination | null> => {
    const pending = acquisitions.get(sessionId)
    if (pending) {
      return pending.readAiSharingDestination?.() ?? null
    }
    const session = sessions.get(sessionId)
    const cwd = session?.permissions?.cwd
    if (!session || session.ended || !session.codexHome || !cwd) {
      return null
    }
    const destination = await readCodexSharingDestination(session.connection, {
      home: session.codexHome,
      cwd,
      threadId: session.threadId
    })
    return sessions.get(sessionId) === session && !session.ended ? destination : null
  }
}
