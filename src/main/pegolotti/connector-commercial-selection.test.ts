import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as oauthEndpointAddress from '../bots/tool-oauth/oauth-endpoint-address'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { recordConnectorCommercialSelection } from './connector-commercial-selection'
import { readPegolottiConnectorTaskRequest } from './connector-onboarding'
import {
  inspectConnectorPublicPortal,
  prepareConnectorPortal,
  releaseConnectorPortalsForProfile
} from './connector-portal-onboarding'
import { nextConnectorRequestTask } from './connector-request-selection'

const network = vi.hoisted(() => ({
  replies: new Map<string, Response | Promise<Response>>(),
  started: new Map<string, () => void>()
}))

vi.mock('electron', () => ({}))
vi.mock('./supplier-portal-session', async () => ({
  sameSupplierOrigin: (await import('./supplier-portal-origin')).sameSupplierOrigin,
  SupplierPortalSession: class {
    close() {}
  }
}))
vi.mock('../network/http-client', () => ({
  getMainHttpClient: () => ({
    fetch: async (url: string) => {
      network.started.get(url)?.()
      const response = network.replies.get(url)
      if (!response) {
        throw new Error('Unplanned public fixture URL')
      }
      return response
    }
  })
}))
vi.mock('../bots/tool-oauth/oauth-endpoint-address', async (original) => ({
  ...(await original<typeof oauthEndpointAddress>()),
  systemAddressLookup: async () => ['8.8.8.8']
}))

let root: string
let db: OrchestrationDb
const runtime = { getOrchestrationDb: () => db }
const authority = { current: true }

function prepare() {
  return prepareConnectorPortal({
    profileId: 'commercial-selection',
    taskId: 'task_a06ff6b75a8c',
    name: 'Fournisseur de recette',
    origin: 'https://www.example.com',
    portal: 'https://www.example.com/',
    isCurrent: () => authority.current,
    onConnected: () => {},
    onDestinationSelected: (candidate) =>
      recordConnectorCommercialSelection(
        runtime,
        'task_a06ff6b75a8c',
        'https://www.example.com',
        candidate,
        () => authority.current
      )
  })
}

function inspect(action: { siteRef?: string; select?: boolean }) {
  return inspectConnectorPublicPortal(
    'commercial-selection',
    'task_a06ff6b75a8c',
    action,
    new AbortController().signal,
    () => authority.current
  )
}

function publicPage() {
  return new Response(
    '<nav><a href="https://orders.example.com/shop">Boutique professionnelle</a></nav>',
    { headers: { 'content-type': 'text/html' } }
  )
}

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'pegolotti-commercial-selection-'))
  db = new OrchestrationDb(join(root, 'orchestration.db'))
  db.insertRunRow('run_123456789abc', {
    objective: 'Connecteur de recette',
    coordinatorHandle: null,
    coordinatorPaneKey: null
  })
  db.createTask({
    id: 'task_a06ff6b75a8c',
    runId: 'run_123456789abc',
    spec: [
      'Connecteur Pegolotti ADE https://www.example.com',
      'Fournisseur demandé Fournisseur de recette',
      '',
      'Adresse de départ du portail https://www.example.com/'
    ].join('\n')
  })
  authority.current = true
  network.replies.clear()
  network.started.clear()
  network.replies.set('https://www.example.com/', publicPage())
})

afterEach(async () => {
  releaseConnectorPortalsForProfile('commercial-selection')
  db.close()
  await rm(root, { recursive: true, force: true })
})

it('persists an observed commercial destination while keeping the original request identity after reopening', async () => {
  prepare()
  const observed = await inspect({})
  if (!('candidates' in observed)) {
    throw new Error('Public discovery must return its candidates')
  }
  const destination = observed.candidates.find(
    (entry) => entry.url === 'https://orders.example.com/shop'
  )
  if (!destination) {
    throw new Error('The public fixture must expose its commercial link')
  }

  await expect(inspect({ siteRef: 'ffffffffffffffffffffffff', select: true })).rejects.toThrow(
    Error
  )
  expect(readPegolottiConnectorTaskRequest(runtime, 'task_a06ff6b75a8c')).toMatchObject({
    origin: 'https://www.example.com',
    portal: 'https://www.example.com/'
  })
  await expect(inspect({ siteRef: destination.siteRef, select: true })).resolves.toEqual({
    selected: true,
    origin: 'https://orders.example.com',
    portal: 'https://orders.example.com/shop'
  })

  db.close()
  db = new OrchestrationDb(join(root, 'orchestration.db'))
  expect(readPegolottiConnectorTaskRequest(runtime, 'task_a06ff6b75a8c')).toMatchObject({
    taskId: 'task_a06ff6b75a8c',
    runId: 'run_123456789abc',
    seedOrigin: 'https://www.example.com',
    origin: 'https://orders.example.com',
    portal: 'https://orders.example.com/shop',
    status: 'ready'
  })
  const spec = db.getTask('task_a06ff6b75a8c')!.spec
  expect(spec).toContain('"sourceUrl":"https://www.example.com/"')
  expect(spec).toContain('"proof":"link"')
  expect(spec).toContain(`"siteRef":"${destination.siteRef}"`)
  await expect(
    nextConnectorRequestTask(
      runtime,
      'https://www.example.com',
      'run_123456789abc',
      'https://www.example.com/'
    )
  ).resolves.toEqual({ id: 'task_a06ff6b75a8c', revision: 0 })
})

it('does not publish or persist a destination when profile authority expires during public discovery', async () => {
  const started = Promise.withResolvers<void>()
  const response = Promise.withResolvers<Response>()
  network.started.set('https://www.example.com/', () => started.resolve())
  network.replies.set('https://www.example.com/', response.promise)
  prepare()
  const reading = inspect({})
  await started.promise
  authority.current = false
  response.resolve(publicPage())
  await expect(reading).rejects.toThrow(Error)
  await expect(inspect({ siteRef: 'ffffffffffffffffffffffff', select: true })).rejects.toThrow(
    Error
  )
  expect(readPegolottiConnectorTaskRequest(runtime, 'task_a06ff6b75a8c')).toMatchObject({
    seedOrigin: 'https://www.example.com',
    origin: 'https://www.example.com',
    portal: 'https://www.example.com/'
  })
})
