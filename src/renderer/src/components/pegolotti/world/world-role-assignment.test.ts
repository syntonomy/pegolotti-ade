import { expect, it, vi } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import { PEGOLOTTI_CONNECTORS_TEMPLATE } from '../../../../../shared/bots/bot-template-catalog/pegolotti'
import type { PegolottiOrchestratedWork } from '../../../../../shared/pegolotti-orchestrated-work'
import type { PegolottiSupplierWork } from '../../../../../shared/pegolotti-supplier-collection-activity'
import { mergeWorldOrchestratedActors } from './world-orchestrated-work'
import { projectWorldRoleActivity } from './world-role-activity'
import { worldRoleStation } from './world-role-stations'
import {
  groupSupplierWorkByBot,
  primarySupplierWork,
  supplierWorkStatus
} from './world-supplier-work'

vi.mock('@/store', () => ({ useAppStore: {} }))
vi.mock('@/components/automations/open-supplier-automation', () => ({
  openSupplierAutomation: vi.fn()
}))

function local(id: string, pegolottiManagedRole: Bot['pegolottiManagedRole']): Bot {
  return { id, pegolottiManagedRole, hostId: 'local' } as Bot
}

function collection(
  kind: PegolottiSupplierWork['kind'],
  phase: PegolottiSupplierWork['phase']
): PegolottiSupplierWork {
  return { kind, key: kind, supplierId: 'metro', supplierName: 'METRO', phase }
}

it('places simultaneous collections at the responsible local desk and keeps completed work out of active motion', () => {
  const suppliers = local('suppliers', 'suppliers')
  const invoices = local('invoices', 'invoices')
  const remoteInvoices = {
    ...invoices,
    id: 'remote-invoices',
    hostId: 'runtime:other'
  } as unknown as Bot
  const orders = local('orders', 'orders')
  const watch = local('watch', 'price-watch')
  const work = [
    collection('collection', 'running'),
    collection('catalogue', 'running'),
    collection('metro-backfill', 'waiting'),
    collection('invoices', 'running'),
    collection('orders', 'starting'),
    collection('promotions', 'complete')
  ]
  expect(
    groupSupplierWorkByBot([remoteInvoices, suppliers, invoices, orders, watch], work)
  ).toEqual(
    new Map([
      ['suppliers', [work[0], work[1]]],
      ['invoices', [work[2], work[3]]],
      ['orders', [work[4]]],
      ['watch', [work[5]]]
    ])
  )
  expect(primarySupplierWork(work.slice(5))).toBeUndefined()
  expect(supplierWorkStatus(work[4]!)).toMatchObject({ state: 'busy', activity: 'document' })
})

it('attaches a dispatched connector worker to the existing local agent without opening another station', () => {
  const profileId = 'restaurant'
  const bot = {
    id: 'connector-desk',
    botId: 'connector',
    profileId,
    hostId: 'local' as const,
    name: 'Agent Connecteurs',
    color: '#000',
    state: 'idle' as const,
    station: worldRoleStation({ templateId: PEGOLOTTI_CONNECTORS_TEMPLATE })
  }
  const work: PegolottiOrchestratedWork = {
    role: 'connectors',
    profileId,
    runId: 'run',
    taskId: 'task',
    dispatchId: 'dispatch',
    state: 'working',
    observedAt: 123,
    conversation: { sessionId: 'session', worktreeId: 'worktree' },
    task: {
      kind: 'connector-request',
      card: {
        kind: 'connector-request',
        profileId,
        name: 'Marché test',
        agent: 'started',
        task: { runId: 'run', taskId: 'task', status: 'dispatched' }
      }
    }
  }
  expect(mergeWorldOrchestratedActors([bot], profileId, [work])).toMatchObject([
    {
      id: bot.id,
      state: 'busy',
      observedAt: 123,
      taskBrowser: { dispatchId: 'dispatch', sessionId: 'session', worktreeId: 'worktree' },
      orchestratedWork: [work]
    }
  ])
  expect(mergeWorldOrchestratedActors([bot], 'different-profile', [work])).toEqual([bot])
})

it('moves price watch only as live work passes from one supplier to the next', () => {
  const metro = { ...collection('promotions', 'running'), observedAt: 100 }
  const bullays: PegolottiSupplierWork = {
    ...collection('promotions', 'running'),
    supplierId: 'bullays',
    supplierName: 'Bullay’s',
    observedAt: 110
  }
  const project = (supplierWork: readonly PegolottiSupplierWork[]) =>
    projectWorldRoleActivity({ hostId: 'local', offline: false, supplierWork })
  expect(project([bullays, metro])).toMatchObject({
    worksite: { supplierId: 'metro', supplierName: 'METRO' }
  })
  expect(project([bullays, { ...metro, phase: 'complete' }])).toMatchObject({
    worksite: { supplierId: 'bullays', supplierName: 'Bullay’s' }
  })
  expect(project([{ ...bullays, phase: 'complete' }])).toEqual({ state: 'idle' })
})
