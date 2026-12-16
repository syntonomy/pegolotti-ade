import { expect, it } from 'vitest'
import { connectorWorkflowStep, newConnectorWorkflow } from './connector-workflow-plan'
import {
  connectorRecoveryDecision,
  connectorRecoveryWaitCode,
  reserveConnectorRecovery,
  scheduleConnectorTransientRecovery
} from './connector-workflow-recovery-policy'

const origin = 'https://grossiste.example.com'
const owner = { dispatchId: 'ctx_111111111111', sessionId: 'worker', fence: 3 }
const settled = (key: string) => ({ state: 'settled' as const, key })
const hour = 60 * 60_000

function failedWorkflow(code: string) {
  const record = newConnectorWorkflow('task_111111111111', origin, owner)
  Object.assign(connectorWorkflowStep(record, 'recette-portail'), {
    state: 'needs-fix',
    diagnosticCode: code
  })
  return record
}

it('retries a supplier outage for hours without spending the recovery budget', () => {
  const record = failedWorkflow('temporary-unavailable')
  record.recovery = { attempts: 8, limit: 8, signature: 'spent', nextAt: 0, state: 'running' }
  const now = 1_800_000_000_000

  expect(connectorRecoveryDecision(record, settled('outage'), now)).toBe('retry-later')
  scheduleConnectorTransientRecovery(record, settled('outage'), now)
  expect(record.recovery).toMatchObject({ attempts: 8, state: 'scheduled', nextAt: now + 300_000 })
  expect(connectorRecoveryDecision(record, settled('outage'), now + 60_000)).toBe('wait')
  expect(connectorRecoveryDecision(record, settled('outage'), now + 300_000)).toBe('resume')

  reserveConnectorRecovery(record, settled('outage'), now + 300_000)
  expect(record.recovery).toMatchObject({
    attempts: 8,
    state: 'running',
    nextAt: now + 900_000,
    transient: { since: now, attempts: 1 }
  })
  expect(connectorRecoveryDecision(record, settled('still-down'), now + 12 * hour)).toBe('blocked')
})

it('starts a fresh recovery budget a day after the budget pause', () => {
  const record = failedWorkflow('catalogue-timeout')
  const blockedAt = 1_800_000_000_000
  record.recovery = {
    attempts: 8,
    limit: 8,
    signature: 'spent',
    nextAt: blockedAt,
    state: 'blocked',
    code: 'recovery-engine-check-required'
  }

  expect(connectorRecoveryDecision(record, settled('paused'), blockedAt + 23 * hour)).toBe(
    'blocked'
  )
  expect(connectorRecoveryDecision(record, settled('paused'), blockedAt + 24 * hour)).toBe('resume')
  reserveConnectorRecovery(record, settled('paused'), blockedAt + 24 * hour)
  expect(record.recovery).toMatchObject({ attempts: 1, state: 'running' })
})

it('retries an app correction once on a newly installed build', () => {
  const record = failedWorkflow('catalogue-timeout')
  const blocked = { ...settled('limit'), workerBlock: 'app-correction-required' }
  record.recovery = {
    attempts: 8,
    limit: 8,
    signature: 'spent',
    nextAt: 0,
    state: 'blocked',
    code: 'app-correction-required',
    build: 'aaaaaaaaaaaa'
  }

  expect(connectorRecoveryDecision(record, { ...blocked, build: 'aaaaaaaaaaaa' }, 1)).toBe(
    'blocked'
  )
  expect(connectorRecoveryDecision(record, { ...blocked, build: 'bbbbbbbbbbbb' }, 1)).toBe('resume')
  reserveConnectorRecovery(record, { ...blocked, build: 'bbbbbbbbbbbb' }, 1)
  expect(record.recovery).toMatchObject({ attempts: 1, state: 'running' })
})

it('keeps the new build attempt across a wait for the owner and spends it once', () => {
  const record = failedWorkflow('app-correction-required')
  const onB = { ...settled('limit'), build: 'bbbbbbbbbbbb' }
  record.recovery = {
    attempts: 8,
    limit: 8,
    signature: 'spent',
    nextAt: 0,
    state: 'waiting-user',
    code: 'portal-user-action-required',
    build: 'aaaaaaaaaaaa'
  }

  expect(connectorRecoveryDecision(record, onB, 1)).toBe('resume')
  reserveConnectorRecovery(record, onB, 1)
  expect(record.recovery).toMatchObject({ attempts: 1, build: 'bbbbbbbbbbbb' })
  record.recovery = {
    ...record.recovery!,
    state: 'waiting-user',
    code: 'portal-user-action-required'
  }
  expect(connectorRecoveryDecision(record, onB, 2)).toBe('blocked')
  delete record.recovery.build
  expect(connectorRecoveryDecision(record, onB, 2)).toBe('blocked')
})

it('gives an app correction its build attempt after a pause that never judged it', () => {
  const record = failedWorkflow('app-correction-required')
  const onB = { ...settled('limit'), build: 'bbbbbbbbbbbb' }
  record.recovery = {
    attempts: 2,
    limit: 8,
    signature: 'paused',
    nextAt: 0,
    state: 'waiting-user',
    code: 'worker-authority-unverified'
  }

  expect(connectorRecoveryDecision(record, onB, 1)).toBe('resume')
  reserveConnectorRecovery(record, onB, 1)
  expect(record.recovery).toMatchObject({ state: 'running', build: 'bbbbbbbbbbbb' })
  expect(connectorRecoveryDecision(record, { ...onB, build: 'cccccccccccc' }, 99_999)).toBe(
    'resume'
  )
  expect(connectorRecoveryDecision(record, onB, 99_999)).toBe('blocked')
})

it('parks a worker stopped on the owner sign-in until ADE proves that sign-in', () => {
  const record = failedWorkflow('catalogue-timeout')
  record.recovery = { attempts: 8, limit: 8, signature: 'spent', nextAt: 0, state: 'running' }
  const stopped = { ...settled('owner'), workerBlock: 'portal-user-action-required' }

  expect(connectorRecoveryDecision(record, stopped, 1)).toBe('waiting-user')
  expect(connectorRecoveryWaitCode(record, stopped)).toBe('portal-user-action-required')
  expect(connectorRecoveryDecision(record, { ...stopped, portalSignedIn: true }, 1)).toBe('blocked')
})
