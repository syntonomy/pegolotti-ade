import { useEffect, useState } from 'react'
import { z } from 'zod'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { AgentSessionSubscribeEvent } from '../../../../shared/agent-session/agent-session-wire'
import {
  EMPTY_STRUCTURED_AGENT_SESSION,
  reduceStructuredAgentSession,
  type StructuredAgentSessionState
} from '../../../../shared/agent-session/view/live-read/structured-agent-session-reducer'
import type { WebRuntimeClient } from '../runtime/client/web-runtime-client'
import type { WebRuntimeTransportSubscriptionHandle } from '../runtime/client/web-runtime-subscription-contract'
import { callPegolottiWeb } from './pegolotti-web-rpc'

const botList = z.object({
  bots: z.array(z.object({ id: z.string(), pegolottiManagedRole: z.string().nullish() }))
})
const openedChat = z.object({ sessionId: z.string().min(1) })

type AssistantView = {
  state: StructuredAgentSessionState
  sessionId: string | null
  current: boolean
  error: boolean
}

const emptyView: AssistantView = {
  state: EMPTY_STRUCTURED_AGENT_SESSION,
  sessionId: null,
  current: false,
  error: false
}

function isAssistantEvent(value: unknown): value is AgentSessionSubscribeEvent {
  if (!value || typeof value !== 'object' || !('type' in value)) {
    return false
  }
  return (
    value.type === 'snapshot' ||
    value.type === 'batch' ||
    value.type === 'reset' ||
    value.type === 'end'
  )
}

async function openAssistant(
  client: WebRuntimeClient,
  signal: AbortSignal
): Promise<string | null> {
  const { bots } = botList.parse(await callPegolottiWeb(client, 'bots.list', undefined, signal))
  const bot = bots.find((entry) => entry.pegolottiManagedRole === 'main-assistant')
  if (!bot) {
    return null
  }
  const { sessionId } = openedChat.parse(
    await callPegolottiWeb(client, 'bots.chat.open', { botId: bot.id }, signal)
  )
  return sessionId
}

export function usePegolottiWebAssistant(client: WebRuntimeClient, readOnlySessionId?: string) {
  const [owner, setOwner] = useState<{
    client: WebRuntimeClient
    readOnlySessionId?: string
    view: AssistantView
  }>()
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let subscription: WebRuntimeTransportSubscriptionHandle | undefined
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let generation = 0

    const publish = (update: (view: AssistantView) => AssistantView): void => {
      setOwner((previous) => {
        if (signal.aborted) {
          return previous
        }
        const view =
          previous?.client === client && previous.readOnlySessionId === readOnlySessionId
            ? previous.view
            : emptyView
        return { client, readOnlySessionId, view: update(view) }
      })
    }
    const unavailable = () => publish((view) => ({ ...view, current: false, error: true }))
    const denyAccess = () => {
      setOwner((previous) =>
        previous?.client === client && previous.readOnlySessionId === readOnlySessionId
          ? { ...previous, view: { ...emptyView, error: true } }
          : previous
      )
      clearTimeout(retryTimer)
      controller.abort()
    }
    const handleFailure = (code: string) => {
      if (signal.aborted) {
        return
      }
      if (code === 'unauthorized' || code === 'forbidden') {
        denyAccess()
      } else {
        unavailable()
      }
    }
    const scheduleReconnect = () => {
      unavailable()
      if (!signal.aborted && retryTimer === undefined) {
        retryTimer = setTimeout(() => {
          retryTimer = undefined
          generation += 1
          subscription?.unsubscribe()
          subscription = undefined
          void connectWhenAvailable()
        }, 4000)
      }
    }
    publish((view) => ({ ...view, current: false, error: false }))

    const connect = async (): Promise<void> => {
      const openedGeneration = generation
      const isCurrent = () => !signal.aborted && openedGeneration === generation
      const id = readOnlySessionId ?? (await openAssistant(client, signal))
      if (!isCurrent()) {
        return
      }
      if (!id) {
        unavailable()
        return
      }
      publish((view) => (view.sessionId === id ? view : { ...emptyView, sessionId: id }))
      const handle = await client.subscribe(
        'agentSession.subscribe',
        { sessionId: id },
        {
          onResponse: (response) => {
            if (!isCurrent()) {
              return
            }
            if (!response.ok) {
              handleFailure(response.error.code)
              return
            }
            const event = response.result
            if (isAssistantEvent(event) && (event.type === 'end' || event.sessionId === id)) {
              publish((view) => ({
                ...view,
                state: reduceStructuredAgentSession(view.state, { type: 'event', event }),
                current: event.type !== 'end',
                error: event.type === 'end'
              }))
            }
          },
          onError: (error) => {
            if (isCurrent()) {
              handleFailure(error.code)
            }
          },
          onClose: () => {
            if (isCurrent()) {
              scheduleReconnect()
            }
          }
        },
        { signal, timeoutMs: 15_000 }
      )
      if (isCurrent()) {
        subscription = handle
      } else {
        handle.unsubscribe()
      }
    }

    async function connectWhenAvailable(): Promise<void> {
      try {
        await connect()
      } catch (error) {
        if (signal.aborted) {
          return
        }
        if (error instanceof RuntimeRpcCallError) {
          handleFailure(error.code)
        } else if (error instanceof z.ZodError) {
          unavailable()
        } else {
          scheduleReconnect()
        }
      }
    }
    void connectWhenAvailable()
    return () => {
      controller.abort()
      clearTimeout(retryTimer)
      subscription?.unsubscribe()
    }
  }, [client, readOnlySessionId, attempt])

  const view =
    owner?.client === client && owner.readOnlySessionId === readOnlySessionId
      ? owner.view
      : emptyView
  return { ...view, retry: () => setAttempt((value) => value + 1) }
}
