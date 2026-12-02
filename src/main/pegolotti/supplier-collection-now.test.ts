import { expect, it, vi } from 'vitest'
import type { Automation } from '../../shared/automations/automation-definition'
import type { PegolottiSnapshot } from '../../shared/pegolotti'
import { runSupplierCollectionNow } from './supplier-collection-now'

const supplierId = 'connector-0123456789abcdef'

function collection(id: string, action: NonNullable<Automation['action']>): Automation {
  return {
    id,
    action,
    name: 'Relevé fournisseur de recette',
    prompt: '',
    precheck: null,
    agentId: 'codex',
    projectId: '',
    executionTargetType: 'local',
    executionTargetId: '',
    schedulerOwner: 'local_host_service',
    workspaceMode: 'existing',
    workspaceId: null,
    baseBranch: null,
    reuseSession: false,
    timezone: 'UTC',
    rrule: 'FREQ=DAILY',
    dtstart: 1,
    enabled: false,
    nextRunAt: 0,
    missedRunPolicy: 'run_once_within_grace',
    missedRunGraceMinutes: 60,
    createdAt: 1,
    updatedAt: 1
  }
}

it('acknowledges the exact native manual collect run for a dynamic supplier', async () => {
  const sync = vi.fn()
  const runAutomationNow = vi.fn(async () => ({
    id: 'pending-run',
    automationId: 'collect-supplier',
    status: 'pending' as const
  }))
  await expect(
    runSupplierCollectionNow(supplierId, {
      service: { sync },
      store: {
        listAutomations: () => [
          collection('promo-supplier', {
            kind: 'supplier-collection',
            supplierId,
            scope: 'promotions'
          }),
          collection('collect-bullays', { kind: 'supplier-collection', supplierId: 'bullays' }),
          collection('collect-supplier', { kind: 'supplier-collection', supplierId })
        ]
      },
      runAutomationNow,
      isCurrentProfile: () => true
    })
  ).resolves.toEqual({
    kind: 'automation',
    run: { id: 'pending-run', automationId: 'collect-supplier', status: 'pending' }
  })
  expect(runAutomationNow).toHaveBeenCalledWith('collect-supplier')
  expect(sync).not.toHaveBeenCalled()
})

it('returns the actual service result if no native collection is defined', async () => {
  const snapshot: PegolottiSnapshot = { suppliers: [], prices: [], invoices: [], orders: [] }
  const sync = vi.fn(async () => snapshot)
  const runAutomationNow = vi.fn()
  await expect(
    runSupplierCollectionNow(supplierId, {
      service: { sync },
      store: { listAutomations: () => [] },
      runAutomationNow,
      isCurrentProfile: () => true
    })
  ).resolves.toEqual({ kind: 'local', snapshot })
  expect(sync).toHaveBeenCalledWith(supplierId)
  expect(runAutomationNow).not.toHaveBeenCalled()
})

it('withholds a pending acknowledgement if the profile changes while it is returned', async () => {
  let active = true
  const launched = Promise.withResolvers<void>()
  const reply = Promise.withResolvers<{ id: string; automationId: string; status: 'pending' }>()
  const result = runSupplierCollectionNow(supplierId, {
    service: { sync: vi.fn() },
    store: {
      listAutomations: () => [
        collection('collect-supplier', { kind: 'supplier-collection', supplierId })
      ]
    },
    runAutomationNow: () => {
      launched.resolve()
      return reply.promise
    },
    isCurrentProfile: () => active
  })
  const rejected = expect(result).rejects.toThrow()
  await launched.promise
  active = false
  reply.resolve({ id: 'pending-run', automationId: 'collect-supplier', status: 'pending' })
  await rejected
})
