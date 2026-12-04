import { expect, it } from 'vitest'
import { AgentSessionAcquisitionRefusal } from '../providers/structured-agent-session-adapter-errors'
import { structuredAgentSessionStartFailureFact } from './structured-agent-session-failure-text'

it('keeps the actionable sharing refusal through startup cleanup and wire refusal projection', () => {
  const error = new AggregateError(
    [
      new Error('Acquisition cleanup', {
        cause: new AgentSessionAcquisitionRefusal('Private diagnostic', 'aiSharingConsentRequired')
      })
    ],
    'Acquisition did not finish'
  )
  expect(structuredAgentSessionStartFailureFact({ error })).toEqual({
    kind: 'aiSharingConsentRequired'
  })
  expect(
    structuredAgentSessionStartFailureFact({
      refusal: {
        code: 'agent_session_operation_invalid',
        details: { reason: 'aiSharingConsentRequired' },
        message: 'Private diagnostic'
      }
    })
  ).toEqual({ kind: 'aiSharingConsentRequired' })
})
