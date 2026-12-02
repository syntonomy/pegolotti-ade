import { expect, it } from 'vitest'
import {
  filterTeamActorActivity,
  hasTeamActivity,
  teamActivitySuppliers
} from './pegolotti-team-activity-filters'
import type { PegolottiWorldActor } from './world/usePegolottiWorldActors'

it('keeps the exact supplier occurrence when several operations share one assistant', () => {
  const actor: PegolottiWorldActor = {
    id: 'suppliers',
    profileId: 'restaurant',
    hostId: 'local',
    name: 'Agent Fournisseurs',
    color: '#38578e',
    state: 'busy',
    session: { hostId: 'local', sessionId: 'other-chat', worktreeId: 'folder:suppliers' },
    portalSupplierId: 'bullays',
    sessionObservedAt: 1_700_000_009_000,
    supplierWork: [
      {
        key: 'dated-metro',
        supplierId: 'metro',
        supplierName: 'METRO',
        kind: 'catalogue',
        phase: 'running',
        observedAt: 1_700_000_009_000
      },
      {
        key: 'undated-metro',
        supplierId: 'metro',
        supplierName: 'METRO',
        kind: 'promotions',
        phase: 'queued'
      },
      {
        key: 'old-metro',
        supplierId: 'metro',
        supplierName: 'METRO',
        kind: 'orders',
        phase: 'complete',
        observedAt: 1_700_000_000_000
      },
      {
        key: 'dated-bullays',
        supplierId: 'bullays',
        supplierName: 'Bullay’s',
        kind: 'orders',
        phase: 'running',
        observedAt: 1_700_000_009_000
      }
    ]
  }
  const scoped = filterTeamActorActivity(actor, 'metro', {
    from: 1_700_000_008_000,
    through: 1_700_000_010_000
  })

  expect(scoped.supplierWork?.map(({ key }) => key)).toEqual(['dated-metro'])
  expect(scoped.session).toBeUndefined()
  expect(filterTeamActorActivity(actor, 'metro', null).supplierWork?.map(({ key }) => key)).toEqual(
    ['dated-metro', 'undated-metro', 'old-metro']
  )
  expect(hasTeamActivity(filterTeamActorActivity(actor, 'halal-food-service', null))).toBe(false)
})

it('includes the current supplier of a cart that has no verified lines yet', () => {
  const actor: PegolottiWorldActor = {
    id: 'purchasing',
    profileId: 'restaurant',
    hostId: 'local',
    name: 'Agent Achats',
    color: '#38578e',
    state: 'busy',
    worksite: { supplierId: 'metro', supplierName: 'METRO' },
    basketCartActivity: {
      phase: 'running',
      targets: 3,
      verified: [],
      currentStep: { supplierId: 'metro', supplierName: 'METRO', operation: 'read-cart' }
    }
  }
  expect(teamActivitySuppliers([actor])).toEqual([['metro', 'METRO']])
  expect(filterTeamActorActivity(actor, 'metro', null).basketCartActivity?.currentStep).toEqual({
    supplierId: 'metro',
    supplierName: 'METRO',
    operation: 'read-cart'
  })
  expect(hasTeamActivity(filterTeamActorActivity(actor, 'bullays', null))).toBe(false)
})
