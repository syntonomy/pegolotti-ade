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
  // The site's own sign-in links and buttons; following one navigates or clicks it once and never types credentials.
  signInLinks?: { reference: string; url: string; label: string }[]
  // The page is where the site's own sign-in redirects ended, in a hidden window.
  followedSignIn?: true
  // With needs-login: the address the owner's sign-in window opens on.
  loginPage?: string
  responses: SupplierPortalRenderedResponse[]
  limits: { truncated: boolean; unavailableResponses: boolean; nonReadRequestsBlocked: boolean }
}

export type SupplierPortalObservationContext = {
  profileId: string
  scope: string
  signal: AbortSignal
  isCurrent: () => boolean
  // `url` keeps the query of the page that asked to sign in; it is never returned or logged.
  onSignInPage?: (page: { page: string; url: string }) => void
}
