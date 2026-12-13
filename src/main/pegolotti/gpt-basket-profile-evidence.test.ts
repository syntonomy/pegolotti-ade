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

it('never prices a real calculation with fictitious example conditions', async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the evidence reader only touches the members stubbed here.
  const service = {
    ...profile({}, new Set()),
    liveSupplierIds: () => ['metro'],
    declaredCommercialConditions: {
      dispatchFor: () => ({
        condition: {
          supplierId: 'metro',
          text: 'Exemple fictif. Remise de 5 % sur les produits.',
          program: { supplier: 'metro', rules: [] },
          revision: 1,
          updatedAt: '2026-11-20T08:00:00.000Z',
          example: true
        },
        validUntil: Infinity
      })
    },
    commerce: { portalOrderTerms: () => null },
    basketDraft: {
      readPreferences: async () => ({ offerPrices: 'same-day-catalogue', minimumScopes: {} })
    }
  } as unknown as PegolottiService
  const { snapshot } = buildGptBasketConditionFixture()
  const commercial = await readPegolottiProfileCommercialEvidence(service)
  const applied = commercial.apply(snapshot.data, '2026-11-20')
  expect(applied.data.scenario.suppliers[0]?.agreementText.split('\n')[0]).toBe(
    'Aucune condition de commande relevée sur le portail du fournisseur.'
  )
})
