import { expect, it, vi } from 'vitest'
import { formatOrcaSessionAddress, isOrcaSessionId } from '../identity/orca-session-address'
import {
  openStructuredAgentSession,
  type StructuredSessionOpenDeps
} from './open-structured-agent-session'

it('opens only the exact session recorded by an orchestration receipt', async () => {
  const sessionId = '01d5452f-b2e8-4c40-bdb8-919695c3301a'
  if (!isOrcaSessionId(sessionId)) {
    throw new Error('Expected a native session ID')
  }
  const target = { worktreeId: 'folder:agent-factures', sessionId }
  const source = {
    kind: 'sender',
    party: {
      address: formatOrcaSessionAddress(sessionId),
      orcaSessionId: sessionId,
      terminalHandle: null
    },
    messageIds: [],
    requireExactSession: { worktreeId: target.worktreeId }
  } as const
  const locate = vi
    .fn<StructuredSessionOpenDeps['locate']>()
    .mockResolvedValueOnce({
      location: { kind: 'chat', ...target, sessionId: '01d5452f-b2e8-4c40-bdb8-919695c3301b' }
    })
    .mockResolvedValueOnce({ location: { kind: 'chat', ...target, worktreeId: 'folder:wrong' } })
    .mockResolvedValueOnce({ location: { kind: 'chat', ...target } })
  const open = vi.fn<NonNullable<StructuredSessionOpenDeps['open']>>()
  const activate = vi.fn<StructuredSessionOpenDeps['activate']>().mockReturnValue(true)
  const deps = {
    locate,
    open,
    activate,
    tabs: () => [{ id: 'recipient-tab', sessionId }],
    refresh: async () => {},
    reveal: async () => target
  }

  await expect(openStructuredAgentSession(source, deps)).resolves.toMatchObject({ kind: 'failed' })
  await expect(openStructuredAgentSession(source, deps)).resolves.toMatchObject({ kind: 'failed' })
  expect(activate).not.toHaveBeenCalled()
  await expect(openStructuredAgentSession(source, deps)).resolves.toMatchObject({
    kind: 'opened',
    target
  })
  expect(open).not.toHaveBeenCalled()
})
