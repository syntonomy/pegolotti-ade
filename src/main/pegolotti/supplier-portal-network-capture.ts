import type { WebContents } from 'electron'
import { z } from 'zod'
import { acquireElectronDebugger } from '../browser/cdp/debugger/electron-debugger-lease'
import { sendGuestCdpCommand } from '../browser/cdp/debugger/guest-cdp-command'

const requestEvent = z.object({
  requestId: z.string(),
  type: z.string().optional(),
  request: z.object({ url: z.string(), method: z.string() })
})
const responseEvent = z.object({
  requestId: z.string(),
  response: z.object({ url: z.string(), status: z.number(), mimeType: z.string() })
})
const finishedEvent = z.object({ requestId: z.string(), encodedDataLength: z.number().optional() })
const bodyResult = z.object({ body: z.string(), base64Encoded: z.boolean().optional() })
type CapturedResponse = { url: string; status: number; mime: string }
type PendingResponse = { response?: CapturedResponse }

export async function captureSupplierPortalNetwork(
  contents: WebContents,
  options: {
    allowed: (url: string) => boolean
    assertCurrent: () => void
    maximumBodyBytes: number
    maximumResponses: number
    accepts: (response: CapturedResponse) => boolean
    consume: (response: CapturedResponse, body: string) => void
  }
) {
  const lease = acquireElectronDebugger(contents)
  const reads = new Map<string, PendingResponse>()
  const pending = new Set<Promise<void>>()
  let closed = false
  let unavailable = false
  let nonRead = false
  let truncated = false
  let collected = 0
  let collectedBytes = 0
  let lastActivity = Date.now()
  const collect = async (id: string, entry: CapturedResponse) => {
    try {
      options.assertCurrent()
      const raw = bodyResult.parse(
        await sendGuestCdpCommand(contents, 'Network.getResponseBody', { requestId: id })
      )
      options.assertCurrent()
      if (closed) {
        return
      }
      const bytes = Buffer.from(raw.body, raw.base64Encoded ? 'base64' : 'utf8')
      collectedBytes += bytes.length
      if (collectedBytes > options.maximumBodyBytes) {
        truncated = true
        return
      }
      options.consume(entry, bytes.toString('utf8'))
    } catch {
      if (!closed) {
        unavailable = true
      }
    }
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
      reads.delete(result.data.requestId)
      if (
        !options.allowed(result.data.request.url) ||
        !/^(Document|XHR|Fetch)$/.test(result.data.type ?? '')
      ) {
        return
      }
      if (result.data.request.method !== 'GET') {
        nonRead ||= result.data.request.method !== 'HEAD'
        return
      }
      if (reads.size >= 64) {
        truncated = true
        return
      }
      reads.set(result.data.requestId, {})
      lastActivity = Date.now()
    } else if (method === 'Network.responseReceived') {
      const result = responseEvent.safeParse(params)
      const entry = result.success && reads.get(result.data.requestId)
      if (entry && result.success && options.allowed(result.data.response.url)) {
        entry.response = {
          url: result.data.response.url,
          status: result.data.response.status,
          mime: result.data.response.mimeType
        }
      } else if (result.success) {
        reads.delete(result.data.requestId)
      }
    } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
      const result = finishedEvent.safeParse(params)
      if (!result.success) {
        return
      }
      const entry = reads.get(result.data.requestId)
      reads.delete(result.data.requestId)
      if (!entry) {
        return
      }
      lastActivity = Date.now()
      if (method === 'Network.loadingFailed') {
        unavailable = true
        return
      }
      if (!entry.response || !options.accepts(entry.response)) {
        return
      }
      if (
        ++collected > options.maximumResponses ||
        (result.data.encodedDataLength ?? 0) > options.maximumBodyBytes
      ) {
        truncated = true
        return
      }
      const promise = collect(result.data.requestId, entry.response)
      pending.add(promise)
      void promise.finally(() => pending.delete(promise))
    }
  }
  contents.debugger.on('message', listener)
  const close = () => {
    if (closed) {
      return
    }
    closed = true
    contents.debugger.off('message', listener)
    reads.clear()
    lease.release()
  }
  try {
    await sendGuestCdpCommand(contents, 'Network.enable', {
      maxTotalBufferSize: options.maximumBodyBytes,
      maxResourceBufferSize: options.maximumBodyBytes
    })
  } catch (error) {
    close()
    throw error
  }
  return {
    close,
    async settle(signal: AbortSignal) {
      while (!closed && (reads.size || pending.size || Date.now() - lastActivity < 300)) {
        signal.throwIfAborted()
        options.assertCurrent()
        await new Promise<void>((resolve) => setTimeout(resolve, 50))
      }
      signal.throwIfAborted()
      options.assertCurrent()
      return {
        unavailableResponses: unavailable,
        nonReadRequestsBlocked: nonRead,
        truncated
      }
    }
  }
}
