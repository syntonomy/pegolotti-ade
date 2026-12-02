import { expect, it } from 'vitest'
import type {
  PegolottiCommercialRecordModuleId,
  PegolottiCommercialSettings
} from '../../shared/pegolotti-commercial-modules'
import { buildGptBasketConditionFixture } from './gpt-basket-condition-proof.test-fixture'
import { readPegolottiProfileCommercialEvidence } from './gpt-basket-profile-evidence'
import type { PegolottiService } from './index'

function profile(
  modules: Partial<PegolottiCommercialSettings>,
  enabled: ReadonlySet<PegolottiCommercialRecordModuleId>
): PegolottiService {
  return {
    commercialModules: {
      readSettings: async () => ({
        status: 'ready',
        binding: null,
        capturedAt: null,
        stock: null,
        treasury: null,
        ...modules
      })
    },
    prepareCommercialAccess: async (id: PegolottiCommercialRecordModuleId) => () => enabled.has(id)
  } as unknown as PegolottiService
}

it('blocks dispatch and expires its commercial evidence when a configured module is deactivated', async () => {
  const enabled = new Set<PegolottiCommercialRecordModuleId>(['stocks', 'treasury'])
  const service = profile(
    {
      stock: {
        revision: 3,
        updatedAt: null,
        settings: {
          zones: [
            {
              id: 'frozen',
              name: 'Congélateur',
              capacity: 80,
              occupied: 60,
              storageRegime: 'frozen',
              unit: 'kg'
            }
          ],
          offerFootprints: [],
          productStorage: []
        }
      },
      treasury: {
        revision: 2,
        updatedAt: null,
        settings: { availableAmount: 0, reserveAmount: 0, taxBasis: 'TTC' }
      }
    },
    enabled
  )
  const { snapshot } = buildGptBasketConditionFixture()
  const data = { ...snapshot.data, scenario: { ...snapshot.data.scenario, suppliers: [] } }
  const now = new Date('2026-11-20T12:00:00Z')
  const active = await readPegolottiProfileCommercialEvidence(service, now)
  expect(active.apply(data, '2026-11-20')).toMatchObject({
    settings: {
      stock: { enabled: true, zones: [{ id: 'frozen', capacity: 80 }] },
      treasury: { enabled: true, availableAmount: 0 }
    },
    blockers: []
  })

  enabled.delete('treasury')
  expect(active.moduleBlockers()).toHaveLength(1)
  expect(active.apply(data, '2026-11-20').blockers).toHaveLength(1)
  const inactive = await readPegolottiProfileCommercialEvidence(service, now)
  expect(inactive.revision).not.toBe(active.revision)
  expect(inactive.apply(data, '2026-11-20').blockers).toHaveLength(1)

  enabled.delete('stocks')
  expect(active.apply(data, '2026-11-20').blockers).toHaveLength(2)
  enabled.add('treasury')
  expect(active.apply(data, '2026-11-20').blockers).toHaveLength(1)
  enabled.add('stocks')
  const restored = await readPegolottiProfileCommercialEvidence(service, now)
  expect(restored.apply(data, '2026-11-20')).toMatchObject({
    settings: {
      stock: { enabled: true, zones: [{ id: 'frozen', capacity: 80 }] },
      treasury: { enabled: true, availableAmount: 0 }
    },
    blockers: []
  })
})

it('keeps dispatch available after a module is deactivated with no configured constraint', async () => {
  const service = profile(
    {
      treasury: {
        revision: 2,
        updatedAt: null,
        settings: { availableAmount: null, reserveAmount: 0, taxBasis: 'TTC' }
      }
    },
    new Set()
  )
  const { snapshot } = buildGptBasketConditionFixture()
  const data = { ...snapshot.data, scenario: { ...snapshot.data.scenario, suppliers: [] } }
  const commercial = await readPegolottiProfileCommercialEvidence(service)
  expect(commercial.moduleBlockers()).toEqual([])
  expect(commercial.apply(data, '2026-11-20')).toMatchObject({ settings: {}, blockers: [] })
})
