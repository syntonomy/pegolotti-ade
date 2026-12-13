import { z } from 'zod'
import type {
  PegolottiConnectorProgressCapability as Capability,
  PegolottiConnectorProgressCapabilityId as CapabilityId
} from '../../shared/pegolotti-connector-progress'

export const connectorProgressCapabilities: readonly CapabilityId[] = [
  'catalogue',
  'prices',
  'photos',
  'minQuantity',
  'quantityStep',
  'stock',
  'cart',
  'orders',
  'invoices',
  'promotions',
  'offer',
  'orderRequirements',
  'checkout'
]

export function connectorProgressRecord(value: unknown): Record<string, unknown> | undefined {
  const parsed = z.record(z.string(), z.unknown()).safeParse(value)
  return parsed.success ? parsed.data : undefined
}

export function connectorProgressJson(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'string' || value.length > 512 * 1024) {
    return undefined
  }
  try {
    return connectorProgressRecord(JSON.parse(value))
  } catch {
    return undefined
  }
}

export function emptyConnectorProgressCapability(id: CapabilityId): Capability {
  return {
    id,
    state: 'pending',
    phases: { discovery: 'pending', script: 'pending', test: 'pending' }
  }
}

const roleCapabilities: Record<string, readonly CapabilityId[]> = {
  catalogue: [
    'catalogue',
    'prices',
    'photos',
    'minQuantity',
    'quantityStep',
    'stock',
    'promotions'
  ],
  cart: ['cart'],
  cartChange: ['cart'],
  orders: ['orders'],
  invoices: ['invoices'],
  offer: ['offer'],
  orderConditions: ['orderRequirements']
}

export function connectorProgressRoleCapabilities(role: unknown): readonly CapabilityId[] {
  return typeof role === 'string' ? (roleCapabilities[role] ?? []) : []
}

export function connectorProgressPrograms(input: unknown): ReadonlySet<CapabilityId> | undefined {
  const manifest = connectorProgressJson(connectorProgressRecord(input)?.manifeste)
  if (!manifest || (manifest.version !== 1 && manifest.version !== 2)) {
    return undefined
  }
  const programs = connectorProgressRecord(manifest?.programs)
  return new Set(Object.keys(programs ?? {}).flatMap(connectorProgressRoleCapabilities))
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1e9
    ? value
    : undefined
}

export function connectorProgressNativeReport(
  report: Record<string, unknown>,
  programs: ReadonlySet<CapabilityId> | undefined
): Capability[] {
  if (report.status !== 'validated' || report.source !== 'fixture-and-native-read') {
    return []
  }
  const portal = connectorProgressRecord(report.portal)
  const catalogue = connectorProgressRecord(portal?.catalogue)
  const orders = connectorProgressRecord(portal?.ordersRead)
  const rows = Array.isArray(report.coverage) ? report.coverage.slice(0, 20) : []
  return connectorProgressCapabilities.flatMap((id) => {
    const row = rows.map(connectorProgressRecord).find((entry) => entry?.capability === id)
    if (!row || (row.state !== 'verified' && row.state !== 'unsupported')) {
      return []
    }
    const capability = emptyConnectorProgressCapability(id)
    if (row.state === 'unsupported') {
      // Only the native document check establishes this absence, not invoiceImport:manual.
      if (id !== 'invoices') {
        return []
      }
      return [
        {
          ...capability,
          state: 'unsupported',
          source: 'supplier-disabled',
          phases: { discovery: 'unsupported', script: 'unsupported', test: 'unsupported' }
        }
      ]
    }
    if (programs) {
      capability.implementation = programs.has(id) ? 'program' : 'native'
    }
    capability.source = id === 'cart' ? 'native-probe' : 'native-read'
    capability.phases = { discovery: 'verified', script: 'verified', test: 'verified' }
    capability.state = 'verified'
    if (id === 'photos' || id === 'checkout') {
      capability.state = 'pending'
      capability.phases.test = 'pending'
      capability.detail = id === 'photos' ? 'image-load-unverified' : 'checkout-unverified'
    }
    const amount =
      id === 'catalogue' || id === 'prices'
        ? catalogue?.products
        : id === 'photos'
          ? catalogue?.imageUrls
          : id === 'minQuantity'
            ? catalogue?.minimums
            : id === 'quantityStep'
              ? catalogue?.quantitySteps
              : id === 'stock'
                ? catalogue?.stockEvidence
                : id === 'orders'
                  ? orders?.listed
                  : undefined
    const known = count(amount)
    if (known !== undefined) {
      capability.count = known
    }
    if (id === 'orders' && orders?.sampled === true) {
      capability.detail = 'sampled'
    }
    if (id === 'catalogue' && catalogue?.complete !== true) {
      capability.state = 'pending'
      capability.phases.test = 'pending'
      capability.detail = 'partial'
    }
    return [capability]
  })
}
