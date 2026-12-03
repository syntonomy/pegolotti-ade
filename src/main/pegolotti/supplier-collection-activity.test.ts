import { expect, it, vi } from 'vitest'
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiMetroInvoiceBackfill } from '../../shared/pegolotti-metro-invoice-backfill'
import {
  readSupplierCollectionActivity,
  readSupplierWorkDetail
} from './supplier-collection-activity'

function automation(
  id: string,
  supplierId: PegolottiLiveSupplierId,
  scope?: 'promotions'
): Automation {
  return {
    id,
    executionTargetType: 'local',
    action: { kind: 'supplier-collection', supplierId, scope }
  } as Automation
}

function nativeRun(
  id: string,
  automationId: string,
  status: AutomationRun['status']
): AutomationRun {
  return { id, automationId, status } as AutomationRun
}

it('projects simultaneous native collection work and keeps a METRO slot distinct from its persisted backfill', async () => {
  const metro: PegolottiMetroInvoiceBackfill = {
    jobId: 'bulk-1',
    status: 'running',
    startedAt: '2026-11-22T11:00:00Z',
    finishedAt: null,
    nextRunAt: '2099-11-22T11:50:00Z',
    expected: 12,
    saved: 8,
    remaining: 4,
    unavailable: 0,
    downloaded: 8,
    reason: null,
    httpStatus: null,
    consecutiveFailures: 0
  }
  const dynamicId = 'connector-a0a0a0a0a0a0a0a0'
  let activeMetro = false
  const service = {
    liveSupplierIds: () => ['metro', dynamicId] as PegolottiLiveSupplierId[],
    supplierName: (id: PegolottiLiveSupplierId) => (id === 'metro' ? 'METRO' : 'Marché de recette'),
    activeSupplierCollection: (id: PegolottiLiveSupplierId) =>
      id === 'metro'
        ? activeMetro
          ? { id: 'metro-attempt', kind: 'metro-backfill' }
          : undefined
        : { id: 'supplier-now', kind: 'collection' },
    commerce: {
      catalogueImportActivity: (id: PegolottiLiveSupplierId) =>
        id === dynamicId
          ? { status: 'running', inspectedCount: 9, expectedCount: null }
          : { status: 'idle', inspectedCount: 0, expectedCount: null },
      promotions: { activeRun: () => undefined }
    },
    metroInvoiceBackfill: { read: () => metro }
  } as unknown as Parameters<typeof readSupplierCollectionActivity>[0]
  const store = {
    listAutomations: () => [
      automation('collection', dynamicId),
      automation('metro-periodic', 'metro'),
      automation('promo', 'metro', 'promotions'),
      automation('old-disabled-connector', 'bullays')
    ],
    listAutomationRunsByAutomation: vi.fn(
      () =>
        new Map([
          ['collection', [nativeRun('supplier-now', 'collection', 'dispatching')]],
          ['metro-periodic', [nativeRun('next-periodic', 'metro-periodic', 'pending')]],
          [
            'promo',
            [nativeRun('promo-now', 'promo', 'dispatching'), nativeRun('old', 'promo', 'completed')]
          ],
          ['old-disabled-connector', [nativeRun('old-stale', 'old-disabled-connector', 'pending')]]
        ])
    )
  }

  expect(await readSupplierCollectionActivity(service, store)).toEqual([
    {
      key: 'metro:metro-backfill:bulk-1',
      supplierId: 'metro',
      supplierName: 'METRO',
      kind: 'metro-backfill',
      phase: 'waiting',
      observedAt: 1795345200000,
      nextRunAt: '2099-11-22T11:50:00Z',
      progress: { count: 8, total: 12, unit: 'pdf' }
    },
    {
      key: 'connector-a0a0a0a0a0a0a0a0:collection:supplier-now',
      supplierId: dynamicId,
      supplierName: 'Marché de recette',
      kind: 'collection',
      phase: 'running',
      automation: { id: 'collection', runId: 'supplier-now' }
    },
    {
      key: 'connector-a0a0a0a0a0a0a0a0:catalogue',
      supplierId: dynamicId,
      supplierName: 'Marché de recette',
      kind: 'catalogue',
      phase: 'running',
      progress: { count: 9, total: null, unit: 'reference' }
    },
    {
      key: 'metro:collection:next-periodic',
      supplierId: 'metro',
      supplierName: 'METRO',
      kind: 'collection',
      phase: 'queued',
      automation: { id: 'metro-periodic', runId: 'next-periodic' }
    },
    {
      key: 'metro:promotions:promo-now',
      supplierId: 'metro',
      supplierName: 'METRO',
      kind: 'promotions',
      phase: 'starting',
      automation: { id: 'promo', runId: 'promo-now' }
    }
  ])
  activeMetro = true
  expect((await readSupplierCollectionActivity(service, null))[0]).toMatchObject({
    phase: 'running'
  })
  metro.status = 'complete'
  metro.saved = 12
  expect((await readSupplierCollectionActivity(service, null))[0]).toMatchObject({
    phase: 'complete',
    progress: { count: 12 }
  })
})

it('projects only the selected supplier’s stored coverage and native schedule facts', async () => {
  const promotionCheck = {
    status: 'done',
    checkedAt: '2026-11-19T06:00:00.000Z',
    lastSuccessAt: '2026-11-19T06:00:00.000Z',
    coverage: 'partial',
    count: 0
  } as const
  const catalogue = {
    status: 'partial',
    runId: 'example-import',
    count: 11,
    batches: 3,
    inspectedCount: 8,
    expectedCount: 12,
    progressUnit: 'variants',
    importedCount: 7,
    missingCount: 1,
    partialReason: 'portal-limit',
    error: null,
    updatedAt: '2026-11-19T06:00:00.000Z'
  } as const
  const service = {
    liveSupplierIds: () => ['halal-food-service', 'bullays'] as PegolottiLiveSupplierId[],
    supplierName: () => 'Halal Food Service',
    activeSupplierCollection: () => undefined,
    commerce: {
      state: () => ({ ...catalogue, promotionCheck }),
      catalogueImportActivity: () => catalogue,
      promotions: { activeRun: () => undefined, observations: { latest: () => promotionCheck } }
    },
    metroInvoiceBackfill: { read: () => null }
  } as unknown as Parameters<typeof readSupplierWorkDetail>[0]
  const store = {
    listAutomations: (): Automation[] => [
      {
        ...automation('halal-collect', 'halal-food-service'),
        executionTargetType: 'local',
        enabled: false,
        nextRunAt: 1763539200000
      },
      {
        ...automation('halal-promo', 'halal-food-service', 'promotions'),
        executionTargetType: 'local',
        enabled: true,
        nextRunAt: 1763542800000
      },
      {
        ...automation('bullays-collect', 'bullays'),
        executionTargetType: 'local',
        enabled: true,
        nextRunAt: 1763546400000
      },
      {
        ...automation('other-host', 'halal-food-service', 'promotions'),
        executionTargetType: 'ssh',
        enabled: true,
        nextRunAt: 1763549999000
      }
    ],
    listAutomationRunsByAutomation: () =>
      new Map([
        [
          'halal-promo',
          [
            {
              ...nativeRun('awaiting-promo', 'halal-promo', 'pending'),
              scheduledFor: 1763542800000
            }
          ]
        ],
        ['halal-collect', [nativeRun('old-collection', 'halal-collect', 'completed')]],
        ['bullays-collect', [nativeRun('another-supplier', 'bullays-collect', 'dispatching')]],
        ['other-host', [nativeRun('ssh-promo', 'other-host', 'pending')]]
      ])
  }
  expect(await readSupplierWorkDetail(service, store, 'halal-food-service')).toEqual({
    supplierId: 'halal-food-service',
    catalogue,
    promotionCheck,
    schedules: [
      { automationId: 'halal-collect', kind: 'collection', enabled: false, nextRunAt: null },
      { automationId: 'halal-promo', kind: 'promotions', enabled: true, nextRunAt: 1763542800000 }
    ],
    work: [
      {
        key: 'halal-food-service:promotions',
        supplierId: 'halal-food-service',
        supplierName: 'Halal Food Service',
        kind: 'promotions',
        phase: 'complete',
        observedAt: 1795068000000,
        promotionCheck
      },
      {
        key: 'halal-food-service:promotions:awaiting-promo',
        supplierId: 'halal-food-service',
        supplierName: 'Halal Food Service',
        kind: 'promotions',
        phase: 'queued',
        scheduledFor: 1763542800000,
        automation: { id: 'halal-promo', runId: 'awaiting-promo' }
      }
    ]
  })
  expect(await readSupplierWorkDetail(service, store, 'metro')).toBeNull()
})
