import { getDomain } from 'tldts'
import { isPublicAddress, systemAddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import { isConnectorSignInPath } from './connector-portal-route-policy'
import {
  supplierLoginAuthAddress,
  parseSupplierLoginCodeRequest
} from './supplier-login-oidc-request'

const authorizationPath = /(?:^|\/)(?:authorize|authorization|oauth\d*)(?:[/.\-_]|$)/i

/** A same-site sign-in or authorization page reached from the portal, never a token or PKCE exchange. */
export function observedLoginTarget(target: URL, portalOrigin: string): boolean {
  const domain = getDomain(new URL(portalOrigin).hostname, { allowPrivateDomains: true })
  return Boolean(
    domain &&
    target.origin !== portalOrigin &&
    !target.hash &&
    (!target.searchParams.has('response_type') ||
      target.searchParams.get('response_type') === 'code') &&
    !target.searchParams.has('code_challenge') &&
    !target.searchParams.has('code_challenge_method') &&
    !target.searchParams.has('code_verifier') &&
    getDomain(target.hostname, { allowPrivateDomains: true }) === domain &&
    (isConnectorSignInPath(target.pathname) || authorizationPath.test(target.pathname))
  )
}

async function publicLoginHost(target: URL, lifetime: AbortSignal): Promise<boolean> {
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(6_000)])
  return new Promise((resolve) => {
    const finish = (allowed: boolean) => {
      signal.removeEventListener('abort', abort)
      resolve(allowed && !signal.aborted)
    }
    const abort = () => finish(false)
    if (signal.aborted) {
      finish(false)
      return
    }
    signal.addEventListener('abort', abort, { once: true })
    void systemAddressLookup(target.hostname).then(
      (addresses) => finish(addresses.length > 0 && addresses.every(isPublicAddress)),
      () => finish(false)
    )
  })
}

export class SupplierLoginObservedNavigation {
  private flow: { origin: string; requestId: number; expiresAt: number } | undefined
  private pending: number | undefined

  constructor(
    private readonly portalOrigin: string,
    private readonly signal: AbortSignal,
    private readonly verifyPublic = publicLoginHost
  ) {}

  activeOrigin(): string | undefined {
    return !this.signal.aborted && this.flow && this.flow.expiresAt > Date.now()
      ? this.flow.origin
      : undefined
  }

  allowsNavigation(target: URL, source: string | null | undefined, mainFrame: boolean): boolean {
    if (this.signal.aborted || !mainFrame) {
      return false
    }
    const origin = this.activeOrigin()
    return (
      (source === this.portalOrigin && observedLoginTarget(target, this.portalOrigin)) ||
      (origin !== undefined && source === origin && target.origin === origin)
    )
  }

  decideRequest(
    request: Electron.OnBeforeRequestListenerDetails,
    source: string | null | undefined
  ): boolean | Promise<boolean> | undefined {
    const target = supplierLoginAuthAddress(request.url)
    if (!target || this.signal.aborted) {
      return undefined
    }
    const active = this.activeOrigin()
    const mainFrame = request.resourceType === 'mainFrame'
    if (active && source === active) {
      if (mainFrame && target.origin === this.portalOrigin) {
        return request.method === 'GET' || request.method === 'POST'
      }
      if (target.origin === active) {
        return request.method === 'GET' || request.method === 'HEAD' || request.method === 'POST'
      }
    }
    if (active === target.origin && request.id === this.flow?.requestId && mainFrame) {
      return request.method === 'GET'
    }
    if (
      !mainFrame ||
      request.frame?.parent ||
      request.method !== 'GET' ||
      source !== this.portalOrigin ||
      !observedLoginTarget(target, this.portalOrigin) ||
      parseSupplierLoginCodeRequest(target, this.portalOrigin, true)
    ) {
      return undefined
    }
    this.pending = request.id
    return this.verifyPublic(target, this.signal).then(
      (allowed) => {
        if (!allowed || this.signal.aborted || this.pending !== request.id) {
          return false
        }
        this.flow = {
          origin: target.origin,
          requestId: request.id,
          expiresAt: Date.now() + 15 * 60 * 1000
        }
        this.pending = undefined
        return true
      },
      () => false
    )
  }
}
