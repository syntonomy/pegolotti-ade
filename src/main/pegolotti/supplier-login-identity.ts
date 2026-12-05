import {
  fetchSupplierLoginOidcMetadata,
  supplierLoginIssuerFromDiscovery,
  type SupplierLoginOidcMetadata
} from './supplier-login-oidc-metadata'
import {
  isSupplierLoginAuthorizationPending,
  matchesSupplierLoginTokenExchange,
  parseSupplierLoginCodeAuthorization,
  receiveSupplierLoginCallback,
  supplierLoginAuthAddress,
  type SupplierLoginOidcFlow
} from './supplier-login-oidc-request'
import {
  resolveSupplierDirectAuthorization,
  supplierDirectAuthorization
} from './supplier-login-direct-authorization'
import { SupplierLoginObservedNavigation } from './supplier-login-observed-navigation'
import {
  supplierLoginDeclaredOrigins,
  supplierLoginSiblingDomains
} from './supplier-login-static-resources'

const connectionDirectives = new Set(['connect-src', 'default-src'])
const identityAssets = new Set(['script', 'stylesheet', 'font', 'image', 'xhr'])
const maxProviderCandidates = 4
const maxLoginAge = 15 * 60 * 1000

type PortalRequest = Electron.OnBeforeRequestListenerDetails
type Navigation = Pick<
  Electron.WebContentsWillFrameNavigateEventParams,
  'url' | 'isMainFrame' | 'frame' | 'initiator'
>
function initiatorOrigin(frame: Electron.WebFrameMain | null | undefined) {
  return frame && URL.parse(frame.url)?.origin
}

export class SupplierLoginIdentity {
  private declared: ReadonlySet<string> = new Set()
  private siblingDomains: readonly string[] = []
  private readonly candidates = new Map<string, Promise<SupplierLoginOidcMetadata | null>>()
  private readonly providers = new Map<string, SupplierLoginOidcMetadata>()
  private main: SupplierLoginOidcFlow | undefined
  private silent: SupplierLoginOidcFlow | undefined
  private pendingDirectRequest: number | undefined
  private readonly observed: SupplierLoginObservedNavigation

  constructor(
    private readonly portalOrigin: string,
    private readonly signal: AbortSignal,
    private readonly load = fetchSupplierLoginOidcMetadata
  ) {
    this.observed = new SupplierLoginObservedNavigation(portalOrigin, signal)
  }

  observePortal(headers: Record<string, string[]>) {
    this.declared = supplierLoginDeclaredOrigins(headers, connectionDirectives)
    this.siblingDomains = supplierLoginSiblingDomains(
      headers,
      connectionDirectives,
      this.portalOrigin
    )
  }

  private declaresIdentity(target: URL) {
    return (
      this.declared.has(target.origin) ||
      this.siblingDomains.some((host) => target.hostname.endsWith(`.${host}`))
    )
  }

  currentFlow(mainFrame: boolean) {
    const flow = mainFrame ? this.main : this.silent
    return flow && flow.expiresAt > Date.now() ? flow : undefined
  }

  activeIdentityOrigin() {
    const flow = this.currentFlow(true)
    return flow && !this.signal.aborted && isSupplierLoginAuthorizationPending(flow)
      ? flow.metadata.issuer.origin
      : this.observed.activeOrigin()
  }

  allowsNavigation(event: Navigation, priorUrl: string, redirect?: true): boolean {
    const target = supplierLoginAuthAddress(event.url)
    if (!target) {
      return false
    }
    const source = initiatorOrigin(event.initiator ?? event.frame) ?? URL.parse(priorUrl)?.origin
    if (this.observed.allowsNavigation(target, source, event.isMainFrame)) {
      return true
    }
    const flow = this.currentFlow(event.isMainFrame)
    if (
      flow?.metadata.issuer.origin === target.origin &&
      isSupplierLoginAuthorizationPending(flow) &&
      (source === target.origin || redirect === true)
    ) {
      return true
    }
    if (
      event.isMainFrame &&
      source === this.portalOrigin &&
      !event.initiator?.parent &&
      supplierDirectAuthorization(target, this.portalOrigin)
    ) {
      return true
    }
    const direct = this.currentFlow(true)?.metadata
    const provider =
      this.providers.get(target.origin) ??
      (direct?.issuer.origin === target.origin ? direct : undefined)
    return Boolean(
      source === this.portalOrigin &&
      provider &&
      (this.declaresIdentity(target) || provider === direct) &&
      ((!event.isMainFrame && provider.sessionFrames.includes(target.href)) ||
        parseSupplierLoginCodeAuthorization(target, provider, this.portalOrigin, event.isMainFrame))
    )
  }

  decideRequest(request: PortalRequest): boolean | Promise<boolean> | undefined {
    const target = supplierLoginAuthAddress(request.url)
    if (!target || this.signal.aborted) {
      return
    }
    const source = request.initiatorOrigin ?? initiatorOrigin(request.frame)
    const observed = this.observed.decideRequest(request, source)
    if (observed !== undefined) {
      return observed
    }
    const mainFrame = request.resourceType === 'mainFrame'
    const navigation = mainFrame || request.resourceType === 'subFrame'
    if (target.origin === this.portalOrigin) {
      const flow = this.currentFlow(mainFrame)
      return navigation && flow && (source !== this.portalOrigin || request.id === flow.requestId)
        ? receiveSupplierLoginCallback(target, request.method, flow)
        : undefined
    }
    if (
      source === this.portalOrigin &&
      request.resourceType === 'xhr' &&
      request.method === 'GET' &&
      this.declaresIdentity(target) &&
      supplierLoginIssuerFromDiscovery(target)
    ) {
      return this.discover(target)
    }
    if (navigation) {
      return this.identityNavigation(target, request, source, mainFrame)
    }
    if (
      source === target.origin &&
      identityAssets.has(request.resourceType) &&
      [this.currentFlow(true), this.currentFlow(false)].some(
        (flow) =>
          flow?.metadata.issuer.origin === source && isSupplierLoginAuthorizationPending(flow)
      ) &&
      (request.method === 'GET' || (request.resourceType === 'xhr' && request.method === 'POST'))
    ) {
      return true
    }
    if (source !== this.portalOrigin || request.resourceType !== 'xhr') {
      return
    }
    for (const flow of [this.currentFlow(true), this.currentFlow(false)]) {
      if (!flow || flow.metadata.issuer.origin !== target.origin) {
        continue
      }
      const { token, jwks, userinfo } = flow.metadata
      if (flow.kind === 'code' && target.href === token.href) {
        if (request.method === 'OPTIONS' && flow.code && !flow.token) {
          return true
        }
        if (
          request.method === 'POST' &&
          !flow.token &&
          matchesSupplierLoginTokenExchange(flow, request)
        ) {
          flow.token = request.id
          return true
        }
      }
      if (
        (flow.kind === 'code' ? flow.token : flow.returned) &&
        (request.method === 'GET' || request.method === 'OPTIONS') &&
        [jwks?.href, userinfo?.href].includes(target.href)
      ) {
        return true
      }
    }
    return undefined
  }

  private discover(target: URL) {
    return (
      this.loadProvider(target)?.then((provider) => {
        if (!provider || this.signal.aborted || !this.declaresIdentity(target)) {
          return false
        }
        this.providers.set(target.origin, provider)
        return true
      }) ?? false
    )
  }

  private loadProvider(target: URL) {
    let pending = this.candidates.get(target.href)
    if (!pending && this.candidates.size < maxProviderCandidates) {
      pending = this.load(this.portalOrigin, target, this.signal).catch(() => null)
      this.candidates.set(target.href, pending)
    }
    return pending
  }

  private async beginDirectAuthorization(target: URL, requestId: number) {
    this.pendingDirectRequest = requestId
    const flow = await resolveSupplierDirectAuthorization(target, this.portalOrigin, (url) =>
      this.loadProvider(url)
    )
    if (!flow || this.signal.aborted || this.pendingDirectRequest !== requestId) {
      return false
    }
    this.pendingDirectRequest = undefined
    this.main = { ...flow, expiresAt: Date.now() + maxLoginAge, requestId }
    return true
  }

  private identityNavigation(
    target: URL,
    request: PortalRequest,
    source: string | null | undefined,
    mainFrame: boolean
  ) {
    const flow = this.currentFlow(mainFrame)
    if (
      flow?.metadata.issuer.origin === target.origin &&
      isSupplierLoginAuthorizationPending(flow)
    ) {
      if (source === target.origin) {
        return request.method === 'GET' || request.method === 'POST'
      }
      if (request.id === flow.requestId && request.method === 'GET') {
        return true
      }
    }
    if (source !== this.portalOrigin || request.method !== 'GET') {
      return
    }
    if (mainFrame && !request.frame?.parent) {
      if (supplierDirectAuthorization(target, this.portalOrigin)) {
        return this.beginDirectAuthorization(target, request.id)
      }
    }
    const direct = this.currentFlow(true)?.metadata
    const provider =
      this.providers.get(target.origin) ??
      (direct?.issuer.origin === target.origin ? direct : undefined)
    if (!provider || (!this.declaresIdentity(target) && provider !== direct)) {
      return
    }
    if (!mainFrame && provider.sessionFrames.includes(target.href)) {
      return true
    }
    const parameters = parseSupplierLoginCodeAuthorization(
      target,
      provider,
      this.portalOrigin,
      mainFrame
    )
    if (!parameters) {
      return false
    }
    const next = {
      ...parameters,
      metadata: provider,
      expiresAt: Date.now() + maxLoginAge,
      requestId: request.id
    }
    if (mainFrame) {
      this.main = next
    } else {
      this.silent = next
    }
    return true
  }
}
