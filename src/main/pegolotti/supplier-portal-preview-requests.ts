import type { BrowserWindow } from 'electron'
import { isAbortedNavigationError } from '../browser/agent-browser/commands/agent-browser-navigation-settle'
import { createSupplierPortalDocumentReadiness } from './supplier-portal-document-readiness'
import { SupplierPortalHttpError } from './supplier-failure-log'
import type { SupplierObservationWindow } from './supplier-portal-observation-requests'
import {
  SupplierPreviewLoadError,
  type SupplierPreviewLoadFailure
} from './supplier-preview-load-error'

const previewCsp = "worker-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'"

const returnWaitMs = 10_000
const maximumSessionProofBytes = 16 * 1024
type PortalRequestDetails = Electron.OnBeforeRequestListenerDetails

export type SupplierPreviewRequestPolicy = {
  allows: (request: PortalRequestDetails) => boolean
  frameSources: readonly string[]
  temporaryStorage: boolean
  // Replaces the read-only document policy appended to the main frame.
  documentPolicy?: string
}

export type SupplierReadOnlyPreviewOptions = {
  enableScripts?: boolean
  documentStartScript?: string
  sessionReuseUrl?: string
  matchesDocument?: (candidate: string) => boolean
  identity?: SupplierPreviewIdentity
  observation?: SupplierObservationWindow
}

export type SupplierPreviewIdentity = {
  frameSources: readonly string[]
  authorizeUrl: string
  callbackUrl: string
  allowFrame: (url: URL) => boolean
  allowResource: (url: URL, type: string) => boolean
  tokenUrl: string
  allowTokenBody: (body: Buffer, code: string) => boolean
}

export function canOpenSupplierPreviewFrame(
  identity: SupplierPreviewIdentity | undefined,
  address: string
): boolean {
  const url = URL.parse(address)
  return Boolean(identity && url && !url.username && !url.password && identity.allowFrame(url))
}

export function createSupplierPreviewRequestGuard({
  storefront,
  activeDocument,
  allowResource,
  sessionReuseUrl,
  identity
}: {
  storefront: string
  activeDocument: () => string
  allowResource: (
    url: string,
    type: Electron.OnBeforeRequestListenerDetails['resourceType']
  ) => boolean
  sessionReuseUrl?: string
  identity?: SupplierPreviewIdentity
}): (request: Electron.OnBeforeRequestListenerDetails) => boolean {
  const sessionReuse = sessionReuseUrl && new URL(sessionReuseUrl)
  let permittedSessionReuse =
    sessionReuse &&
    sessionReuse.origin === new URL(storefront).origin &&
    !sessionReuse.username &&
    !sessionReuse.password &&
    !sessionReuse.hash
      ? sessionReuse.href
      : null
  let identityExchangeUsed = false
  let identityState: string | null = null
  let identityCode: string | null = null
  return (request) => {
    const document = activeDocument()
    const storefrontActive = document === storefront
    const url = identity && storefrontActive ? URL.parse(request.url) : null
    if (request.method === 'GET' || request.method === 'HEAD') {
      if (request.resourceType === 'mainFrame') {
        return request.url === document
      }
      if (request.resourceType === 'subFrame') {
        if (
          !url ||
          !identity ||
          request.method !== 'GET' ||
          !canOpenSupplierPreviewFrame(identity, request.url)
        ) {
          return false
        }
        const destination = url.origin + url.pathname
        const state = url.searchParams.get('state')
        if (destination === identity.authorizeUrl && !identityState && state) {
          identityState = state
          return true
        }
        if (
          destination === identity.callbackUrl &&
          identityState &&
          identityState === state &&
          !identityCode
        ) {
          identityCode = url.searchParams.get('code')
          return Boolean(identityCode)
        }
        return false
      }
      return (
        storefrontActive &&
        ((url && request.method === 'GET' && identity?.allowResource(url, request.resourceType)) ||
          allowResource(request.url, request.resourceType))
      )
    }
    if (url && request.method === 'OPTIONS' && request.resourceType === 'xhr') {
      return Boolean(request.url === identity?.tokenUrl || identity?.allowResource(url, 'xhr'))
    }
    if (
      !storefrontActive ||
      request.method !== 'POST' ||
      request.resourceType !== 'xhr' ||
      request.uploadData?.length !== 1
    ) {
      return false
    }
    const body = request.uploadData[0]?.bytes
    if (!body?.length || body.length > maximumSessionProofBytes) {
      return false
    }
    if (identity && request.url === identity.tokenUrl) {
      if (identityExchangeUsed || !identityCode || !identity.allowTokenBody(body, identityCode)) {
        return false
      }
      identityExchangeUsed = true
      identityCode = null
      return true
    }
    if (request.url !== permittedSessionReuse) {
      return false
    }
    permittedSessionReuse = null
    return true
  }
}

export async function loadSupplierPreviewDocument(
  window: BrowserWindow,
  url: string,
  supplierName: string,
  {
    matchesDocument = (candidate: string) => candidate === url,
    observation
  }: SupplierReadOnlyPreviewOptions
): Promise<void> {
  const contents = window.webContents
  const captureDocument = createSupplierPortalDocumentReadiness(window)
  const opened = Promise.withResolvers<() => boolean>()
  let committed = false
  const unavailable = (code: SupplierPreviewLoadFailure = 'not-ready', location?: string) => {
    const target = location ? URL.parse(location) : null
    return new SupplierPreviewLoadError(
      supplierName,
      code,
      target ? { host: target.host, path: target.pathname } : undefined
    )
  }
  const observeReady = (): boolean => {
    const current = captureDocument()
    if (!committed || !current || contents.isCrashed() || !matchesDocument(contents.getURL())) {
      return false
    }
    opened.resolve(current)
    return true
  }
  // An observed page may cross another host for the site's own sign-in round trip: bounded wait.
  let away: ReturnType<typeof setTimeout> | undefined
  const transit = (location: string): boolean => {
    if (!observation || URL.parse(location)?.protocol !== 'https:') {
      return false
    }
    away ??= setTimeout(
      () =>
        opened.reject(
          unavailable('navigated-away', contents.isDestroyed() ? location : contents.getURL())
        ),
      returnWaitMs
    )
    return true
  }
  const onNavigation = (_event: Electron.Event, location: string, status: number): void => {
    const expected = location === url || matchesDocument(location)
    committed = expected && status >= 200 && status < 300
    if (!committed && !(!expected && status >= 200 && status < 400 && transit(location))) {
      opened.reject(
        expected && status > 0
          ? new SupplierPortalHttpError('Le portail a refusé la lecture rendue.', status)
          : unavailable('navigated-away', location)
      )
    }
  }
  const onStarted = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
    if (event.isMainFrame) {
      // A router's own history update is the same document: it stays committed.
      if (!event.isSameDocument) {
        committed = false
      }
      if (!matchesDocument(event.url) && !transit(event.url)) {
        opened.reject(unavailable('navigated-away', event.url))
      }
    }
  }
  const onReady = () => {
    observeReady()
  }
  const onClosed = () => opened.reject(unavailable('closed'))
  const onGone = () => opened.reject(unavailable('renderer-gone'))
  contents.on('did-start-navigation', onStarted)
  contents.on('did-navigate', onNavigation)
  contents.on('dom-ready', onReady)
  contents.on('destroyed', onClosed)
  contents.on('render-process-gone', onGone)
  try {
    // An observed page may move itself inside the site while loading: the next document is awaited.
    const moving = () => Boolean(observation) && !contents.isDestroyed() && contents.isLoading()
    void window.loadURL(url).then(
      () => {
        if (!observeReady() && !moving() && !away) {
          opened.reject(unavailable())
        }
      },
      (error: unknown) => {
        if (!observeReady() && !away && !(moving() && isAbortedNavigationError(error))) {
          opened.reject(error)
        }
      }
    )
    const current = await opened.promise
    if (!committed || !current() || contents.isCrashed() || !matchesDocument(contents.getURL())) {
      throw unavailable(contents.isCrashed() ? 'renderer-gone' : 'not-ready')
    }
  } finally {
    clearTimeout(away)
    contents.off('did-start-navigation', onStarted)
    contents.off('did-navigate', onNavigation)
    contents.off('dom-ready', onReady)
    contents.off('destroyed', onClosed)
    contents.off('render-process-gone', onGone)
  }
}

export function restrictSupplierPreviewDocument(
  webRequest: Electron.WebRequest,
  policyFor: (id: number) => SupplierPreviewRequestPolicy | undefined,
  observeHeaders?: (details: Electron.OnHeadersReceivedListenerDetails) => void
): void {
  webRequest.onHeadersReceived((details, answer) => {
    observeHeaders?.(details)
    const policy = policyFor(details.webContentsId ?? -1)
    if (!policy) {
      answer({})
      return
    }
    const { frameSources } = policy
    const headers = { ...details.responseHeaders }
    for (const key of Object.keys(headers)) {
      if (!policy.temporaryStorage && key.toLowerCase() === 'set-cookie') {
        delete headers[key]
      }
    }
    if (details.resourceType === 'mainFrame') {
      const key =
        Object.keys(headers).find((name) => name.toLowerCase() === 'content-security-policy') ??
        'Content-Security-Policy'
      headers[key] = [
        ...(headers[key] ?? []),
        policy.documentPolicy ??
          `${previewCsp}; frame-src ${frameSources.length ? frameSources.join(' ') : "'none'"}`
      ]
    }
    answer({ responseHeaders: headers })
  })
}
