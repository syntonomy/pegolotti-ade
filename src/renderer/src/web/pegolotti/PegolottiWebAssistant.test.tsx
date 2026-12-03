// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { StructuredAgentSessionSendMutation } from '../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { WebRuntimeClient } from '../runtime/client/web-runtime-client'
import PegolottiWebAssistant from './PegolottiWebAssistant'
import { installFrenchPegolottiUi } from '../../components/pegolotti/pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const mock = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('./pegolotti-web-rpc', () => ({ callPegolottiWeb: mock.rpc }))
vi.mock('./use-pegolotti-web-assistant', async () => {
  const { EMPTY_STRUCTURED_AGENT_SESSION } =
    await import('../../../../shared/agent-session/view/live-read/structured-agent-session-reducer')
  return {
    usePegolottiWebAssistant: () => ({
      state: { ...EMPTY_STRUCTURED_AGENT_SESSION, fence: 7 },
      sessionId: 'session-recipe',
      current: true,
      error: false,
      retry: () => {}
    })
  }
})

afterEach(() => {
  cleanup()
  mock.rpc.mockReset()
})

it('reuses the native send identity for the same message after the response is lost', async () => {
  mock.rpc
    .mockRejectedValueOnce(new Error('connection interrupted'))
    .mockResolvedValueOnce({ ok: true })
  const client = {} as WebRuntimeClient
  render(<PegolottiWebAssistant client={client} />)
  const draft = screen.getByRole('textbox', {
    name: 'Message à l’Assistant Pegolotti'
  }) as HTMLTextAreaElement
  const send = screen.getByRole('button', { name: 'Envoyer' })
  fireEvent.change(draft, { target: { value: 'Combien de factures METRO ?' } })
  fireEvent.click(send)
  await screen.findByText(/L’envoi n’a pas pu être confirmé/)
  expect(draft.value).toBe('Combien de factures METRO ?')
  fireEvent.click(send)
  await waitFor(() => expect(draft.value).toBe(''))
  const sent = mock.rpc.mock.calls.map(([, method, payload]) => ({
    method,
    envelope: (payload as StructuredAgentSessionSendMutation).envelope
  }))
  expect(sent).toHaveLength(2)
  expect(sent[0]).toMatchObject({
    method: 'agentSession.send',
    envelope: { sessionId: 'session-recipe', expectedRuntimeFence: 7 }
  })
  expect(sent[1]).toEqual(sent[0])
})

it('keeps a typed message inside the paired client that owns it', () => {
  const first = {} as WebRuntimeClient
  const second = {} as WebRuntimeClient
  const { rerender } = render(<PegolottiWebAssistant client={first} />)
  const draft = screen.getByRole('textbox', {
    name: 'Message à l’Assistant Pegolotti'
  }) as HTMLTextAreaElement
  fireEvent.change(draft, { target: { value: 'Question privée du premier restaurant' } })
  rerender(<PegolottiWebAssistant client={second} />)
  expect(draft.value).toBe('')
})
