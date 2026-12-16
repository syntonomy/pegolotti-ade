import { z } from 'zod'
import { isConnectorSignInPath } from './connector-portal-route-policy'
import {
  supplierPortalLoginFlags,
  supplierPortalLoginObservation
} from './supplier-portal-login-observation'
import { includesSupplierSiteHost } from './supplier-portal-origin'

export type SupplierLinkedProof = 'sign-out' | 'identity-return' | 'shop-session'

// `returned`: the settled document was committed on the shop after crossing an identity host.
// `direct`: the only document committed is the recorded address itself, without redirect.
export type SupplierLinkedJourney = 'returned' | 'direct' | 'other'

export const supplierLinkedPageObservation = `(() => ({
  ...(${supplierPortalLoginObservation}),
  content: (document.body?.innerText ?? '').trim().length > 0
}))()`
export const supplierLinkedPageFlags = supplierPortalLoginFlags.extend({ content: z.boolean() })

export type SupplierLinkedPage = {
  location: URL
  target: URL
  status: number
  journey: SupplierLinkedJourney
  flags: z.infer<typeof supplierLinkedPageFlags>
  identityHosts: readonly string[]
  // An identity host was crossed in this relay, so hidden logout markup counts.
  hopped: boolean
  // The page stayed on this document for the settle delay; page proofs need it.
  settled: boolean
}

/** Follows main-frame commits and redirects to tell how the relay reached the shop's document. */
export function createSupplierLinkedJourney(target: URL, identity: (url: URL) => boolean) {
  const crosses = (url: URL | null) => !!url && url.origin !== target.origin && identity(url)
  let commits = 0
  let status = 0
  let redirected = false
  let viaIdentity = false
  let identityAt = -1
  let returnAt = -1
  let direct = false
  return {
    commits: () => commits,
    status: () => status,
    redirect(value: string) {
      redirected = true
      viaIdentity ||= crosses(URL.parse(value))
    },
    commit(value: string, code: number) {
      const url = URL.parse(value)
      commits += 1
      status = code
      direct = commits === 1 && !redirected && value === target.href
      if (crosses(url)) {
        identityAt = commits
        returnAt = -1
      } else if (url?.origin === target.origin && returnAt < 0 && (viaIdentity || identityAt > 0)) {
        returnAt = commits
      }
      viaIdentity = false
    },
    journey: (): SupplierLinkedJourney => (returnAt > 0 ? 'returned' : direct ? 'direct' : 'other')
  }
}

function withinTarget(location: URL, target: URL): boolean {
  const scope = target.pathname.replace(/\/?$/, '/')
  return (
    target.pathname === '/' ||
    location.pathname === target.pathname ||
    location.pathname.startsWith(scope)
  )
}

/** Which proof shows the shop accepted the supplier session on this page, if any. */
export function supplierLinkedProof(page: SupplierLinkedPage): SupplierLinkedProof | null {
  const { location, target, flags } = page
  if (
    location.origin !== target.origin ||
    flags.challenge ||
    isConnectorSignInPath(location.pathname)
  ) {
    return null
  }
  if (
    flags.signOut ||
    (page.hopped && includesSupplierSiteHost(flags.signOutHosts, target.origin))
  ) {
    return 'sign-out'
  }
  const signInHosts = flags.signInHosts ?? []
  const fragment = new URLSearchParams(location.hash.slice(1))
  if (
    !page.settled ||
    !flags.content ||
    page.journey === 'other' ||
    page.status < 200 ||
    page.status >= 300 ||
    location.searchParams.has('error') ||
    fragment.has('error') ||
    !withinTarget(location, target) ||
    includesSupplierSiteHost(signInHosts, target.origin) ||
    signInHosts.some((host) => page.identityHosts.includes(host))
  ) {
    return null
  }
  return page.journey === 'returned' ? 'identity-return' : 'shop-session'
}
