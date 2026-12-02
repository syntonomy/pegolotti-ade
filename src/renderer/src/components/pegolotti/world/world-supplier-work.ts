import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { openSupplierAutomation } from '@/components/automations/open-supplier-automation'
import { useAppStore } from '@/store'
import {
  supplierWorkKindLabel,
  supplierWorkPhase,
  type PegolottiSupplierWork
} from '../../../../../shared/pegolotti-supplier-collection-activity'
import type { Bot } from '../../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { PegolottiWorldActor } from './usePegolottiWorldActors'
import { worldRoleStation, type PegolottiWorldRole } from './world-role-stations'

export { supplierWorkKindLabel, supplierWorkPhase }

const destination = {
  collection: 'suppliers',
  catalogue: 'catalogue',
  promotions: 'suppliers',
  invoices: 'invoices',
  orders: 'orders',
  'metro-backfill': 'invoices'
} as const

const responsibleRole: Record<PegolottiSupplierWork['kind'], PegolottiWorldRole> = {
  collection: 'suppliers',
  catalogue: 'suppliers',
  promotions: 'price-watch',
  invoices: 'invoices',
  orders: 'orders',
  'metro-backfill': 'invoices'
}

export function groupSupplierWorkByBot(
  bots: readonly Bot[],
  work: readonly PegolottiSupplierWork[]
): Map<string, PegolottiSupplierWork[]> {
  const specialists = new Map<PegolottiWorldRole, Bot>()
  for (const bot of bots) {
    if (bot.hostId !== LOCAL_EXECUTION_HOST_ID || bot.firstRun) {
      continue
    }
    const role = worldRoleStation(bot)?.role
    const previous = role && specialists.get(role)
    if (
      role &&
      (!previous || (!previous.pegolottiManagedRole && bot.pegolottiManagedRole === role))
    ) {
      specialists.set(role, bot)
    }
  }
  const assignments = new Map<string, PegolottiSupplierWork[]>()
  for (const item of work) {
    const owner = specialists.get(responsibleRole[item.kind]) ?? specialists.get('suppliers')
    if (owner) {
      const queue = assignments.get(owner.id) ?? []
      queue.push(item)
      assignments.set(owner.id, queue)
    }
  }
  return assignments
}

export const supplierWorkLabel = (work: PegolottiSupplierWork): string =>
  `${supplierWorkKindLabel(work.kind)} · ${work.supplierName}`

export function primarySupplierWork(
  work?: readonly PegolottiSupplierWork[]
): PegolottiSupplierWork | undefined {
  return (
    work
      ?.filter(({ phase }) => phase === 'running')
      .reduce<PegolottiSupplierWork | undefined>(
        (current, next) =>
          !current || (next.observedAt ?? 0) < (current.observedAt ?? 0) ? next : current,
        undefined
      ) ??
    work?.find(({ phase }) => phase === 'starting') ??
    work?.find(({ phase }) => phase !== 'complete' && phase !== 'unavailable')
  )
}

export function supplierWorkStatus(
  work: PegolottiSupplierWork
): Pick<PegolottiWorldActor, 'state' | 'action' | 'activity' | 'observedAt' | 'worksite'> {
  return {
    state: work.phase === 'running' || work.phase === 'starting' ? 'busy' : 'waiting',
    action: `${supplierWorkLabel(work)} · ${supplierWorkPhase(work)}`,
    activity:
      destination[work.kind] === 'invoices' || work.kind === 'orders' ? 'document' : 'catalog',
    ...(work.phase === 'running' &&
      work.kind !== 'metro-backfill' && {
        worksite: { supplierId: work.supplierId, supplierName: work.supplierName }
      }),
    observedAt: work.observedAt
  }
}

export async function openSupplierWork(
  profileId: string,
  work: PegolottiSupplierWork,
  onOpened?: () => void
): Promise<void> {
  const current = () => {
    const state = useAppStore.getState()
    return state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  }
  if (!current()) {
    return
  }
  if (work.automation && (work.kind === 'collection' || work.kind === 'promotions')) {
    const opened = await openSupplierAutomation(
      work.supplierId,
      work.kind === 'promotions' ? 'promotions' : undefined,
      { profileId, runId: work.automation.runId, automationId: work.automation.id }
    )
    if (opened) {
      onOpened?.()
      return
    }
  }
  if (!current()) {
    return
  }
  const opened = work.promotionCheck
    ? requestPegolottiNavigation({
        destination: 'catalogue',
        supplierId: work.supplierId,
        promotionFocus: { profileId }
      })
    : requestPegolottiNavigation({
        destination: destination[work.kind],
        supplierId: work.supplierId
      })
  if (opened) {
    onOpened?.()
  }
}
