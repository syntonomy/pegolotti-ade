import type { PegolottiSupplierOrderCondition } from './pegolotti-supplier-order-conditions'
import type { PegolottiSupplierOrderRequirement } from './pegolotti-supplier-order-requirements'

export type SupplierPortalObservedValue =
  | null
  | boolean
  | number
  | string
  | SupplierPortalObservedValue[]
  | { [key: string]: SupplierPortalObservedValue }

export type SupplierPortalRenderedRequest = (
  | { kind: 'open'; url: string }
  | { kind: 'follow'; reference: string }
  | { kind: 'search'; reference: string; text: string }
) & {
  // Text of the host and path of the exchanges whose bodies the caller wants in full.
  responses?: string
}

export type SupplierPortalRenderedResponse = {
  reference: string
  url: string
  queryKeys: string[]
  // The query as sent, secret-like values masked.
  query?: string
  method: string
  type?: 'document' | 'xhr' | 'fetch'
  // 0 when the request got no response; `failed` then says why.
  status: number
  contentType?: string
  // What the page sent with a non-GET request: parsed JSON, or the field names of a form.
  requestBody?: SupplierPortalObservedValue
  failed?: string
  // The body was cut to fit the reply: reopen with a responses filter to read it whole.
  shortened?: true
  body?:
    | { kind: 'json'; value: SupplierPortalObservedValue }
    | { kind: 'html'; text: string; structure: string[] }
    | { kind: 'text'; text: string }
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
  // Links to other sites the page points to (documents, APIs): readable by GET with chemin.
  externalLinks?: { url: string; label: string }[]
  // The page is where the site's own sign-in redirects ended, in a hidden window.
  followedSignIn?: true
  // With needs-login: the address the owner's sign-in window opens on.
  loginPage?: string
  responses: SupplierPortalRenderedResponse[]
  // Scripts the page loaded, dynamic modules included: host and path, readable with script.
  scripts?: string[]
  // Requests ADE cancelled in this window, with the reason code.
  blocked?: { method: string; url: string; reason: string }[]
  limits: {
    truncated: boolean
    unavailableResponses: boolean
    nonReadRequestsBlocked: boolean
    // The page was still loading or fetching when the bounded wait ended.
    settleTimedOut?: boolean
  }
}

export type SupplierPortalObservationContext = {
  profileId: string
  scope: string
  signal: AbortSignal
  isCurrent: () => boolean
  // `url` keeps the query of the page that asked to sign in; it is never returned or logged.
  onSignInPage?: (page: { page: string; url: string }) => void
  // An origin the page itself called while it ran.
  onRequestHost?: (origin: string) => void
}
