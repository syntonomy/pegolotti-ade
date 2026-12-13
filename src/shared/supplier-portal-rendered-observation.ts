import type { PegolottiSupplierOrderCondition } from './pegolotti-supplier-order-conditions'
import type { PegolottiSupplierOrderRequirement } from './pegolotti-supplier-order-requirements'

export type SupplierPortalObservedValue =
  | null
  | boolean
  | number
  | string
  | SupplierPortalObservedValue[]
  | { [key: string]: SupplierPortalObservedValue }

export type SupplierPortalRenderedRequest =
  | { kind: 'open'; url: string }
  | { kind: 'follow'; reference: string }
  | { kind: 'search'; reference: string; text: string }

export type SupplierPortalRenderedResponse = {
  reference: string
  url: string
  queryKeys: string[]
  method: 'GET'
  status: number
  body:
    | { kind: 'json'; value: SupplierPortalObservedValue }
    | { kind: 'html'; text: string; structure: string[] }
}

export type SupplierPortalRenderedObservation = {
  status: 'observed' | 'needs-login'
  url: string
  queryKeys: string[]
  title: string
  text: string
  orderConditions?: PegolottiSupplierOrderCondition[]
  orderRequirements?: PegolottiSupplierOrderRequirement[]
  checkoutPath?: string
  structure: { selector: string; text: string }[]
  links: { reference: string; url: string; queryKeys: string[]; label: string }[]
  searches: { reference: string; name: string; label: string }[]
  responses: SupplierPortalRenderedResponse[]
  limits: { truncated: boolean; unavailableResponses: boolean; nonReadRequestsBlocked: boolean }
}

export type SupplierPortalObservationContext = {
  profileId: string
  scope: string
  signal: AbortSignal
  isCurrent: () => boolean
}
