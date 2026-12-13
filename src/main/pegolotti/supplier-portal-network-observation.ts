import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'
import type { SupplierPortalRenderedResponse } from '../../shared/supplier-portal-rendered-observation'
import { captureSupplierPortalNetwork } from './supplier-portal-network-capture'
import {
  supplierObservationHtml,
  supplierObservationJson,
  supplierObservationResourceUrl,
  supplierObservationAddress
} from './supplier-portal-observation-data'

export async function observeSupplierPortalNetwork(
  contents: WebContents,
  allowed: (url: string) => boolean,
  assertCurrent: () => void,
  readUrl: (value: string) => URL | null = supplierObservationResourceUrl
) {
  const responses: SupplierPortalRenderedResponse[] = []
  const addresses = new Map<string, string>()
  const capture = await captureSupplierPortalNetwork(contents, {
    allowed: (url) => allowed(url) && readUrl(url) !== null,
    assertCurrent,
    maximumBodyBytes: 128 * 1024,
    maximumResponses: 8,
    accepts: ({ mime }) =>
      /^(application\/(?:[^;]+\+)?json|text\/html|application\/xhtml\+xml)$/i.test(mime),
    consume: (entry, text) => {
      const body = /json/i.test(entry.mime)
        ? { kind: 'json' as const, value: supplierObservationJson(JSON.parse(text)) }
        : { kind: 'html' as const, ...supplierObservationHtml(text) }
      const reference = randomUUID()
      addresses.set(reference, entry.url)
      responses.push({
        reference,
        ...supplierObservationAddress(new URL(entry.url)),
        method: 'GET',
        status: entry.status,
        body
      })
    }
  })
  return {
    close() {
      capture.close()
      addresses.clear()
      responses.length = 0
    },
    async settle(signal: AbortSignal) {
      const result = await capture.settle(signal)
      return { ...result, responses: [...responses], addresses: new Map(addresses) }
    }
  }
}
