import type { WebContents } from 'electron'
import { z } from 'zod'
import { acquireElectronDebugger } from '../browser/cdp/debugger/electron-debugger-lease'
import { sendGuestCdpCommand } from '../browser/cdp/debugger/guest-cdp-command'
import { isSupplierIdentityPath } from './supplier-portal-observation-data'

const requestEvent = z.object({
  requestId: z.string(),
  type: z.string().optional(),
  request: z.object({
    url: z.string(),
    method: z.string(),
    postData: z.string().optional(),
    hasPostData: z.boolean().optional()
  })
})
const responseEvent = z.object({
  requestId: z.string(),
  response: z.object({ url: z.string(), status: z.number(), mimeType: z.string() })
})
const finishedEvent = z.object({
  requestId: z.string(),
  encodedDataLength: z.number().optional(),
  errorText: z.string().optional()
})
const postResult = z.object({ postData: z.string() })
const bodyResult = z.object({ body: z.string(), base64Encoded: z.boolean().optional() })

export type SupplierObservedExchange = {
  method: string
  url: string
  type: 'document' | 'xhr' | 'fetch'
  status: number
  mime: string
  failed?: string
  // Request body as sent, absent for identity exchanges.
  postData?: string
  body?: string
}

const maximumExchanges = 200
const maximumBodies = 32
const maximumBodyBytes = 512 * 1024
const maximumPostBytes = 256 * 1024
const maximumScripts = 60
const longRunningMs = 5_000
const quietMs = 1_000
const textual = /^(?:text\/|application\/(?:[\w.+-]*\+)?(?:json|xml)\b)/i

/** Every exchange the page makes while it runs: methods, addresses, statuses and bounded bodies, never headers. */
export async function captureSupplierObservationNetwork(
  contents: WebContents,
  assertCurrent: () => void,
  // The agent's own choice of exchanges: their bodies take the whole budget.
  wanted?: (url: URL) => boolean
) {
  const lease = acquireElectronDebugger(contents)
  const exchanges = new Map<string, SupplierObservedExchange>()
  const inflight = new Map<string, number>()
  const pending = new Set<Promise<void>>()
  const scripts = new Set<string>()
  let closed = false
  let truncated = false
  let unavailable = false
  let bodies = 0
  let lastActivity = Date.now()
  const collect = async (id: string, entry: SupplierObservedExchange) => {
    try {
      const raw = bodyResult.parse(
        await sendGuestCdpCommand(contents, 'Network.getResponseBody', { requestId: id })
      )
      if (!closed) {
        entry.body = Buffer.from(raw.body, raw.base64Encoded ? 'base64' : 'utf8').toString('utf8')
      }
    } catch {
      unavailable ||= !closed
    }
  }
  const track = (promise: Promise<void>) => {
    pending.add(promise)
    void promise.finally(() => pending.delete(promise))
  }
  const listener = (_event: unknown, method: string, params: unknown) => {
    if (closed) {
      return
    }
    if (method === 'Network.requestWillBeSent') {
      const result = requestEvent.safeParse(params)
      if (!result.success) {
        return
      }
      const { requestId, type, request } = result.data
      inflight.set(requestId, Date.now())
      lastActivity = Date.now()
      const url = URL.parse(request.url)
      if (type === 'Script' && url?.protocol === 'https:' && scripts.size < maximumScripts) {
        scripts.add(url.origin + url.pathname)
      }
      if (!url || url.protocol !== 'https:' || !/^(?:Document|XHR|Fetch)$/.test(type ?? '')) {
        return
      }
      if (!exchanges.has(requestId) && exchanges.size >= maximumExchanges) {
        truncated = true
        return
      }
      const sends = request.method !== 'GET' && !isSupplierIdentityPath(url.pathname)
      const entry: SupplierObservedExchange = {
        method: request.method,
        url: request.url,
        type: type === 'Document' ? 'document' : type === 'XHR' ? 'xhr' : 'fetch',
        status: 0,
        mime: '',
        ...(sends &&
          request.postData !== undefined && {
            postData: request.postData.slice(0, maximumPostBytes)
          })
      }
      exchanges.set(requestId, entry)
      // A large body is not inlined in the event: it is asked for.
      if (sends && request.postData === undefined && request.hasPostData) {
        track(
          sendGuestCdpCommand(contents, 'Network.getRequestPostData', { requestId }).then(
            (raw) => {
              const sent = postResult.safeParse(raw)
              if (sent.success && !closed) {
                entry.postData = sent.data.postData.slice(0, maximumPostBytes)
              }
            },
            () => undefined
          )
        )
      }
    } else if (method === 'Network.responseReceived') {
      const result = responseEvent.safeParse(params)
      const entry = result.success && exchanges.get(result.data.requestId)
      if (entry && result.success) {
        entry.status = result.data.response.status
        entry.mime = result.data.response.mimeType
      }
    } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
      const result = finishedEvent.safeParse(params)
      if (!result.success) {
        return
      }
      inflight.delete(result.data.requestId)
      lastActivity = Date.now()
      const entry = exchanges.get(result.data.requestId)
      if (!entry) {
        return
      }
      if (method === 'Network.loadingFailed') {
        entry.failed = result.data.errorText?.slice(0, 80) || 'failed'
        return
      }
      const path = URL.parse(entry.url)?.pathname ?? ''
      const address = URL.parse(entry.url)
      if (
        !textual.test(entry.mime) ||
        isSupplierIdentityPath(path) ||
        (wanted && !(address && wanted(address)))
      ) {
        return
      }
      if ((result.data.encodedDataLength ?? 0) > maximumBodyBytes || ++bodies > maximumBodies) {
        truncated = true
        return
      }
      track(collect(result.data.requestId, entry))
    }
  }
  contents.debugger.on('message', listener)
  const close = () => {
    if (closed) {
      return
    }
    closed = true
    contents.debugger.off('message', listener)
    lease.release()
  }
  try {
    await sendGuestCdpCommand(contents, 'Network.enable', {
      maxTotalBufferSize: 16 * 1024 * 1024,
      maxResourceBufferSize: 2 * 1024 * 1024
    })
  } catch (error) {
    close()
    throw error
  }
  return {
    close,
    /** Nothing recent is in flight; streams and long polls older than a few seconds do not count. */
    idle(): boolean {
      const now = Date.now()
      return (
        pending.size === 0 &&
        now - lastActivity >= quietMs &&
        ![...inflight.values()].some((started) => now - started < longRunningMs)
      )
    },
    async settle(signal: AbortSignal) {
      const deadline = Date.now() + 2_000
      while (!closed && pending.size && Date.now() < deadline) {
        signal.throwIfAborted()
        assertCurrent()
        await new Promise<void>((resolve) => setTimeout(resolve, 50))
      }
      signal.throwIfAborted()
      assertCurrent()
      return {
        exchanges: [...exchanges.values()],
        scripts: [...scripts],
        truncated,
        unavailableResponses: unavailable
      }
    }
  }
}
