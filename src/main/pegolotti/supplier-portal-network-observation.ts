import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'
import type { SupplierPortalRenderedResponse } from '../../shared/supplier-portal-rendered-observation'
import {
  captureSupplierObservationNetwork,
  type SupplierObservedExchange
} from './supplier-portal-observation-capture'
import {
  supplierObservationAddress,
  supplierObservationHtml,
  supplierObservationJson,
  supplierObservationQuery,
  supplierObservationText
} from './supplier-portal-observation-data'

function requestBody(postData: string): SupplierPortalRenderedResponse['requestBody'] {
  try {
    return supplierObservationJson(JSON.parse(postData), { productKeys: true })
  } catch {
    // A form body names its fields; its values may be the account's own data.
    return /^[\w.%+~[\]-]+=/.test(postData)
      ? { formKeys: [...new Set(new URLSearchParams(postData).keys())].slice(0, 40) }
      : { text: supplierObservationText(postData.slice(0, 16 * 1024), 8000, true) }
  }
}

function responseBody(entry: SupplierObservedExchange): SupplierPortalRenderedResponse['body'] {
  if (entry.body === undefined) {
    return undefined
  }
  if (/json/i.test(entry.mime)) {
    try {
      return {
        kind: 'json',
        value: supplierObservationJson(JSON.parse(entry.body), { productKeys: true })
      }
    } catch {
      // Mislabelled JSON reads as text.
    }
  }
  return /html/i.test(entry.mime)
    ? { kind: 'html', ...supplierObservationHtml(entry.body) }
    : { kind: 'text', text: supplierObservationText(entry.body, 2000) }
}

/** The page's network exchanges as the agent reads them to identify the portal's protocol. */
export async function observeSupplierPortalNetwork(
  contents: WebContents,
  assertCurrent: () => void,
  // Lower-case text of the host and path the agent wants the bodies of.
  wanted?: string
) {
  const capture = await captureSupplierObservationNetwork(
    contents,
    assertCurrent,
    wanted ? (url) => (url.host + url.pathname).toLowerCase().includes(wanted) : undefined
  )
  return {
    close: capture.close,
    idle: capture.idle,
    async settle(signal: AbortSignal) {
      const { exchanges, ...result } = await capture.settle(signal)
      const addresses = new Map<string, string>()
      const responses = exchanges.flatMap((entry): SupplierPortalRenderedResponse[] => {
        const url = URL.parse(entry.url)
        if (!url) {
          return []
        }
        const reference = randomUUID()
        addresses.set(reference, entry.url)
        const body = responseBody(entry)
        const sent = entry.postData === undefined ? undefined : requestBody(entry.postData)
        return [
          {
            reference,
            ...supplierObservationAddress(url),
            ...(url.search.length > 1 && { query: supplierObservationQuery(url.search) }),
            method: entry.method,
            type: entry.type,
            status: entry.status,
            ...(entry.mime && { contentType: entry.mime }),
            ...(sent !== undefined && { requestBody: sent }),
            ...(entry.failed && { failed: entry.failed }),
            ...(body && { body })
          }
        ]
      })
      return { ...result, responses, addresses }
    }
  }
}
