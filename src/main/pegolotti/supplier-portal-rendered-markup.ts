import type { SupplierPortalPolicy } from './supplier-portal-browser-policy'
import type { SupplierPortalResourcePolicy } from './supplier-portal-readonly-page'
import type { SupplierReadOnlyPreviewOptions } from './supplier-portal-preview-requests'
import { allowsSupplierRenderedReadResource } from './supplier-rendered-read-resource'
import type { WebContents } from 'electron'
import type { SupplierBrowserProvider } from './browser-extension/supplier-browser-provider'
import { supplierObservationResourceUrl } from './supplier-portal-observation-data'
import { mayNavigateSupplierPortal } from './supplier-portal-origin'
import { captureSupplierPortalNetwork } from './supplier-portal-network-capture'
import { readSupplierRenderedMarkup } from './supplier-portal-rendered-document'

export async function readSupplierPortalRenderedMarkup(
  path: string,
  policy: SupplierPortalPolicy,
  lifetime: AbortSignal,
  external: SupplierBrowserProvider | undefined,
  open: (
    url: string,
    allowResource: SupplierPortalResourcePolicy,
    signal: AbortSignal,
    options: SupplierReadOnlyPreviewOptions
  ) => Promise<{ contents: WebContents; close: () => void }>
): Promise<string> {
  const target = policy.readUrl(path)
  if (!target) {
    throw new Error('Cette page de lecture ne fait pas partie du connecteur.')
  }
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(15_000)])
  if (external) {
    throw new Error(
      'Ce navigateur ne fournit pas encore de rendu fournisseur protégé en lecture seule.'
    )
  }
  const page = await open(
    target.href,
    (resource, type) => allowsSupplierRenderedReadResource(policy, resource, type),
    signal,
    { enableScripts: true }
  )
  let capture: Awaited<ReturnType<typeof captureSupplierPortalNetwork>> | undefined
  try {
    capture = await captureSupplierPortalNetwork(page.contents, {
      allowed: (url) => {
        const origin = supplierObservationResourceUrl(url)?.origin
        return origin !== undefined && mayNavigateSupplierPortal(policy, origin)
      },
      assertCurrent: () => signal.throwIfAborted(),
      maximumBodyBytes: 128 * 1024,
      maximumResponses: 8,
      accepts: () => false,
      consume: () => undefined
    })
    await capture.settle(signal)
    signal.throwIfAborted()
    if (page.contents.getURL() !== target.href) {
      throw new Error('Le document fournisseur a changé pendant sa lecture.')
    }
    return await readSupplierRenderedMarkup(page.contents)
  } finally {
    capture?.close()
    page.close()
  }
}
