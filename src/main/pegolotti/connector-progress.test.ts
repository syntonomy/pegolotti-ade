import { expect, it } from 'vitest'
import { connectorProgressEvent } from './connector-progress-events'
import { createConnectorProgressReader } from './connector-progress-reader'
import { projectConnectorProgress } from './connector-progress'
import {
  scope,
  tool,
  nativeReport,
  documentProof,
  project,
  page
} from './connector-progress.test-fixture'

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
  const failedEvent = connectorProgressEvent(failed)
  const stopped = projectConnectorProgress(
    { ...scope, state: 'failed' },
    failedEvent ? [failedEvent] : []
  )
  expect(stopped.capabilities.find((entry) => entry.id === 'catalogue')?.phases).toEqual({
    discovery: 'pending',
    script: 'pending',
    test: 'failed'
  })
  const succeeded = tool(3, 'tester_manifeste_connecteur', nativeReport())
  const result = project([failed, succeeded])
  expect(result.capabilities.find((entry) => entry.id === 'catalogue')).toMatchObject({
    state: 'verified',
    implementation: 'program',
    count: 10,
    phases: { discovery: 'verified', script: 'verified', test: 'verified' }
  })
  expect(result.capabilities.find((entry) => entry.id === 'invoices')?.state).toBe('unsupported')
  expect(result.capabilities.find((entry) => entry.id === 'promotions')).toMatchObject({
    state: 'pending',
    phases: { discovery: 'pending', script: 'pending', test: 'pending' }
  })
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
  const delivery = connectorProgressEvent(
    tool(7, 'livrer_manifeste_connecteur', {
      status: 'candidate-recorded',
      validation: { ...nativeReport(), coverage: [] }
    })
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
    delivery ? [delivery] : []
  )
  expect(activated.steps.map(({ state }) => state)).toEqual([
    'verified',
    'verified',
    'verified',
    'verified',
    'verified'
  ])
  expect(activated.capabilities.find((entry) => entry.id === 'invoices')?.state).toBe('pending')
  expect(activated.lastActivity).toEqual({ kind: 'activation', state: 'verified', observedAt: 700 })
})

it('projects only the native document action as discovery and distinguishes disabled PDFs from an unverified absence', () => {
  const action = { documentsPrestaShop: { compte: '/account', commandes: '/history' } }
  const proof = documentProof()
  const running = tool(1, 'observer_portail_fournisseur', {}, action)
  if (running.body.kind === 'tool-call') {
    running.body.state = 'running'
  }
  const inFlight = project([running])
  for (const id of ['orders', 'invoices']) {
    expect(inFlight.capabilities.find((entry) => entry.id === id)?.phases).toEqual({
      discovery: 'running',
      script: 'pending',
      test: 'pending'
    })
  }
  const failed = tool(
    1,
    'observer_portail_fournisseur',
    { code: 'login-required' },
    { connexion: true }
  )
  const complete = project([failed, tool(2, 'observer_portail_fournisseur', proof, action)])
  expect(complete.steps[0]).toMatchObject({ state: 'verified', observedAt: 200 })
  const publicOnly = project([
    failed,
    tool(
      2,
      'observer_portail_fournisseur',
      {
        capabilities: [{ capability: 'cart', state: 'verified' }]
      },
      { sitePublic: { siteRef: 'public' } }
    )
  ])
  expect(publicOnly.steps[0]?.state).toBe('failed')
  expect(complete.capabilities.find((entry) => entry.id === 'orders')).toMatchObject({
    count: 12,
    source: 'native-read',
    phases: { discovery: 'verified', script: 'pending', test: 'pending' }
  })
  expect(complete.capabilities.find((entry) => entry.id === 'invoices')).toMatchObject({
    state: 'unsupported',
    source: 'supplier-disabled'
  })
  const pdf = project([
    tool(
      3,
      'observer_portail_fournisseur',
      {
        ...proof,
        invoices: 'verified',
        invoiceUnavailableReason: undefined
      },
      action
    )
  ])
  expect(pdf.capabilities.find((entry) => entry.id === 'invoices')).toMatchObject({
    count: 1,
    phases: { discovery: 'verified', script: 'pending', test: 'pending' }
  })
  const absent = project([
    tool(
      4,
      'observer_portail_fournisseur',
      {
        ...proof,
        invoiceUnavailableReason: undefined
      },
      action
    )
  ])
  expect(absent.capabilities.find((entry) => entry.id === 'invoices')?.state).toBe('pending')
  expect(
    project([tool(5, 'observer_portail_fournisseur', proof, {})]).capabilities.find(
      (entry) => entry.id === 'orders'
    )?.phases.discovery
  ).toBe('pending')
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
  const older = [
    [],
    [
      tool(1, 'observer_portail_fournisseur', documentProof(), {
        documentsPrestaShop: { compte: '/account', commandes: '/history' }
      })
    ]
  ]
  const terminal = createConnectorProgressReader(
    async ({ sessionId, direction }) =>
      direction === 'before'
        ? page(sessionId, older.shift() ?? [], 'before', older.length > 0)
        : page(sessionId, [], direction, direction === 'tail'),
    () => time
  )
  const ended = { ...scope, state: 'failed' }
  expect((await terminal(ended)).historyPending).toBe(true)
  time = 5_000
  const recovered = await terminal(ended)
  expect(recovered.historyPending).toBeUndefined()
  expect(recovered.capabilities.find(({ id }) => id === 'orders')).toMatchObject({
    count: 12,
    phases: { discovery: 'verified', script: 'pending', test: 'pending' }
  })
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
