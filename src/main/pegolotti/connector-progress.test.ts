import { expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionHistoryResult } from '../../shared/agent-session/agent-session-wire'
import { connectorProgressEvent } from './connector-progress-events'
import { createConnectorProgressReader } from './connector-progress-reader'
import { projectConnectorProgress, type ConnectorProgressScope } from './connector-progress'

const scope: ConnectorProgressScope = {
  profileId: 'restaurant',
  taskId: 'task_111111111111',
  dispatchId: 'ctx_111111111111',
  sessionId: 'worker',
  startedAt: 50,
  state: 'dispatched',
  receipt: null
}
const manifest = { version: 1, programs: { catalogue: { source: 'return input' } } }
function tool(
  sequence: number,
  name: string,
  result: unknown,
  input: unknown = { manifeste: JSON.stringify(manifest) }
): AgentJournalRenderItem {
  const head = JSON.stringify(result)
  return {
    itemId: `tool-${sequence}`,
    revision: 1,
    sequence,
    observedAt: sequence * 100,
    body: {
      kind: 'tool-call',
      name,
      input,
      state: 'completed',
      output: { head, digest: 'fictional', truncated: false, byteLength: head.length }
    }
  }
}
function nativeReport() {
  return {
    status: 'validated',
    source: 'fixture-and-native-read',
    portal: { catalogue: { complete: true, products: 10, imageUrls: 10 } },
    coverage: [
      { capability: 'catalogue', state: 'verified', source: 'native-live-read' },
      { capability: 'photos', state: 'verified', reason: 'private@example.invalid?token=secret' },
      { capability: 'invoices', state: 'unsupported', source: 'native-document-read' }
    ]
  }
}
function project(items: AgentJournalRenderItem[]) {
  return projectConnectorProgress(
    scope,
    items.flatMap((item) => {
      const event = connectorProgressEvent(item)
      return event ? [event] : []
    })
  )
}
function page(
  sessionId: string,
  items: AgentJournalRenderItem[],
  direction: 'tail' | 'after' | 'before' = 'tail',
  hasOlder = false
): AgentSessionHistoryResult {
  return {
    ok: true,
    page: {
      sessionId,
      epoch: 'fixture',
      direction,
      items,
      removedItemIds: [],
      submissions: [],
      hasOlder,
      hasNewer: false,
      window: {
        oldest: { epoch: 'fixture', sequence: 10 },
        newest: { epoch: 'fixture', sequence: 99 },
        nextCursor: { epoch: 'fixture', sequence: 99 }
      },
      liveCursor: { epoch: 'fixture', sequence: 99 }
    }
  }
}

it('distinguishes native proof, unsupported and corrected tool failures and invalidates a changed script', () => {
  const claim = tool(1, 'exec_command', nativeReport())
  const failed = tool(2, 'tester_manifeste_connecteur', {
    code: 'program-test-failed',
    role: 'catalogue'
  })
  expect(project([claim]).capabilities.find((entry) => entry.id === 'catalogue')?.state).toBe(
    'pending'
  )
  expect(project([failed]).capabilities.find((entry) => entry.id === 'orders')?.state).toBe(
    'pending'
  )
  const succeeded = tool(3, 'tester_manifeste_connecteur', nativeReport())
  const result = project([failed, succeeded])
  expect(result.capabilities.find((entry) => entry.id === 'catalogue')).toMatchObject({
    state: 'verified',
    implementation: 'program',
    count: 10,
    phases: { discovery: 'verified', script: 'verified', test: 'verified' }
  })
  expect(result.capabilities.find((entry) => entry.id === 'invoices')?.state).toBe('unsupported')
  expect(result.capabilities.find((entry) => entry.id === 'photos')).toMatchObject({
    state: 'pending',
    detail: 'image-load-unverified',
    phases: { test: 'pending' }
  })
  expect(JSON.stringify(result)).not.toContain('private@example.invalid')
  expect(JSON.stringify(result)).not.toContain('secret')
  const changed = tool(
    4,
    'tester_manifeste_connecteur',
    { code: 'program-tests-required' },
    {
      manifeste: JSON.stringify({ version: 1, programs: { catalogue: { source: 'return []' } } })
    }
  )
  const revision = project([succeeded, changed])
  expect(revision.capabilities.find((entry) => entry.id === 'catalogue')?.phases.test).toBe(
    'pending'
  )
  expect(revision.capabilities.find((entry) => entry.id === 'invoices')?.state).toBe('pending')
  const cartFailure = tool(5, 'tester_manifeste_connecteur', {
    code: 'portal-read-failed',
    diagnostic: { stage: 'cart', request: { role: 'orderConditions' } }
  })
  expect(
    project([cartFailure]).capabilities.find((entry) => entry.id === 'orderRequirements')?.state
  ).toBe('failed')
  expect(project([cartFailure]).capabilities.find((entry) => entry.id === 'orders')?.state).toBe(
    'pending'
  )
  const activated = projectConnectorProgress(
    {
      ...scope,
      receipt: {
        status: 'activated',
        commit: 'sha256:fixture',
        supplierId: 'connector-fixture',
        recipeProof: {
          source: 'fixture',
          session: 'verified',
          catalogue: ['references', 'prices'],
          cart: [],
          orders: 'invoice',
          invoices: { mode: 'manual', reason: 'Inconnu' },
          liveRead: { accountKey: 'private-account' }
        }
      }
    },
    []
  )
  expect(activated.steps.map(({ state }) => state)).toEqual([
    'verified',
    'verified',
    'verified',
    'verified',
    'verified'
  ])
  expect(activated.capabilities.find((entry) => entry.id === 'invoices')?.state).toBe('pending')
})

it('isolates cached proof by attempt and profile and ignores earlier results from a reused chat', async () => {
  const old = tool(1, 'tester_manifeste_connecteur', nativeReport())
  const read = createConnectorProgressReader(async ({ sessionId }) => page(sessionId, [old]))
  expect((await read(scope)).capabilities.find((entry) => entry.id === 'catalogue')?.state).toBe(
    'verified'
  )
  const retry = await read({ ...scope, dispatchId: 'ctx_222222222222', startedAt: 200 })
  expect(retry.capabilities.find((entry) => entry.id === 'catalogue')?.state).toBe('pending')
  const other = await read({ ...scope, profileId: 'other' }, false)
  expect(other.capabilities.find((entry) => entry.id === 'catalogue')?.state).toBe('pending')
})

it('recovers earlier native evidence beyond the tail and retains it through later observations', async () => {
  let time = 0
  const recent = Array.from({ length: 128 }, (_, i) =>
    tool(i + 10, 'observer_portail_fournisseur', {})
  )
  const later = Array.from({ length: 128 }, (_, i) =>
    tool(i + 150, 'observer_portail_fournisseur', {})
  )
  const changed = tool(
    300,
    'tester_manifeste_connecteur',
    { code: 'program-tests-required' },
    {
      manifeste: JSON.stringify({ version: 1, programs: { catalogue: { source: 'return []' } } })
    }
  )
  const subsequent = [
    later,
    [changed],
    Array.from({ length: 128 }, (_, i) => tool(i + 400, 'observer_portail_fournisseur', {}))
  ]
  const read = createConnectorProgressReader(
    async ({ sessionId, direction }) =>
      direction === 'before'
        ? page(sessionId, [tool(1, 'tester_manifeste_connecteur', nativeReport())], 'before')
        : direction === 'after'
          ? page(sessionId, subsequent.shift() ?? [], 'after')
          : page(sessionId, recent, 'tail', true),
    () => time
  )
  expect((await read(scope)).capabilities.find((entry) => entry.id === 'catalogue')?.state).toBe(
    'verified'
  )
  time = 10_000
  expect((await read(scope)).capabilities.find((entry) => entry.id === 'catalogue')?.state).toBe(
    'verified'
  )
  time = 20_000
  expect(
    (await read(scope)).capabilities.find((entry) => entry.id === 'catalogue')?.phases.test
  ).toBe('pending')
  time = 30_000
  expect(
    (await read(scope)).capabilities.find((entry) => entry.id === 'catalogue')?.phases.test
  ).toBe('pending')
})
