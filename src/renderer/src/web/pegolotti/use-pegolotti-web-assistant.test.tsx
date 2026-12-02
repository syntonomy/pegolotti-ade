// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentSessionSubscribeEvent } from '../../../../shared/agent-session/agent-session-wire'
import type { WebRuntimeClient } from '../runtime/client/web-runtime-client'
import type { WebRuntimeSubscriptionCallbacks } from '../runtime/client/web-runtime-subscription-contract'
import { usePegolottiWebAssistant } from './use-pegolotti-web-assistant'

const mock = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('./pegolotti-web-rpc', () => ({ callPegolottiWeb: mock.rpc }))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  mock.rpc.mockReset()
})

function snapshot(sessionId: string): AgentSessionSubscribeEvent {
  return {
    type: 'snapshot',
    sessionId,
    fence: 9,
    page: {
      sessionId,
      epoch: 'epoch-test',
      direction: 'tail',
      items: [],
      removedItemIds: [],
      submissions: [],
      window: { oldest: null, newest: null, nextCursor: { epoch: 'epoch-test', sequence: 0 } },
      hasOlder: false,
      hasNewer: false
    }
  }
}

it('resumes the same assistant after a missed opening and isolates another paired client', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const admittedBot = { bots: [{ id: 'assistant', pegolottiManagedRole: 'main-assistant' }] }
  mock.rpc
    .mockRejectedValueOnce(new Error('desktop unavailable'))
    .mockResolvedValueOnce(admittedBot)
    .mockResolvedValueOnce({ sessionId: 'chat-current' })
    .mockResolvedValueOnce(admittedBot)
    .mockResolvedValueOnce({ sessionId: 'chat-current' })
    .mockResolvedValueOnce({ bots: [] })
  const streams: WebRuntimeSubscriptionCallbacks[] = []
  const subscribe = vi.fn<WebRuntimeClient['subscribe']>(async (_method, _params, callbacks) => {
    streams.push(callbacks)
    return { unsubscribe: vi.fn(), sendBinary: vi.fn() }
  })
  const first = { subscribe } as unknown as WebRuntimeClient
  const second = {} as WebRuntimeClient
  const { result, rerender } = renderHook(({ client }) => usePegolottiWebAssistant(client), {
    initialProps: { client: first }
  })
  await act(async () => {})
  expect(result.current.error).toBe(true)

  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000)
  })
  const frame = (sessionId: string) => ({
    id: 'activity',
    ok: true as const,
    _meta: { runtimeId: 'desktop' },
    result: snapshot(sessionId)
  })
  act(() => streams[0]!.onResponse(frame('other-chat')))
  expect(result.current.state.fence).toBeNull()
  act(() => streams[0]!.onResponse(frame('chat-current')))
  expect(result.current).toMatchObject({ sessionId: 'chat-current', current: true, error: false })
  expect(result.current.state.fence).toBe(9)

  act(() => streams[0]!.onClose?.())
  expect(result.current.current).toBe(false)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000)
  })
  act(() => streams[0]!.onResponse(frame('chat-current')))
  expect(result.current.current).toBe(false)
  act(() => streams[1]!.onResponse(frame('chat-current')))
  expect(result.current.current).toBe(true)
  act(() => streams[1]!.onError?.({ code: 'unauthorized', message: 'pairing revoked' }))
  expect(result.current.sessionId).toBeNull()
  expect(result.current.state.fence).toBeNull()

  await act(async () => {
    rerender({ client: second })
  })
  act(() => streams[1]!.onResponse(frame('chat-current')))
  expect(result.current.sessionId).toBeNull()
  expect(result.current.state.fence).toBeNull()
  expect(result.current.current).toBe(false)
})

it('reads only the chosen native conversation and drops late messages after switching channels', async () => {
  const streams: WebRuntimeSubscriptionCallbacks[] = []
  const subscribe = vi.fn<WebRuntimeClient['subscribe']>(async (_method, _params, callbacks) => {
    streams.push(callbacks)
    return { unsubscribe: vi.fn(), sendBinary: vi.fn() }
  })
  const client = { subscribe } as unknown as WebRuntimeClient
  const { result, rerender } = renderHook(
    ({ sessionId }) => usePegolottiWebAssistant(client, sessionId),
    {
      initialProps: { sessionId: 'factures' }
    }
  )
  const reply = (sessionId: string) => ({
    id: 'history',
    ok: true as const,
    _meta: { runtimeId: 'desktop' },
    result: snapshot(sessionId)
  })
  await act(async () => {})
  act(() => streams[0]!.onResponse(reply('factures')))
  expect(result.current.current).toBe(true)
  rerender({ sessionId: 'commandes' })
  act(() => streams[0]!.onResponse(reply('factures')))
  expect(result.current.state.fence).toBeNull()
  act(() => streams[1]!.onResponse(reply('commandes')))
  expect(result.current).toMatchObject({ sessionId: 'commandes', current: true })
  expect(mock.rpc).not.toHaveBeenCalled()
})
