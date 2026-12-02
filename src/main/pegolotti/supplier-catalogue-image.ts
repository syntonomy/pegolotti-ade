import { detectImageFileSignature } from '../../shared/file-content/image-file-signature'
import { assertRasterImagePreviewWithinLimits } from '../../shared/file-preview/raster-image-preview-limits'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import { fetchRemoteRasterImage } from '../runtime/sidebar-inputs/repo-icons/repo-icon-remote-fetch'

const cache = new Map<string, { until: number; pending: Promise<string | null> }>()
const odooProductImagePath = /^\/web\/image\/product\.(?:product|template)\//

export function readSupplierCatalogueImage(
  { supplierId, imageUrl }: PegolottiCatalogueProduct,
  connectorOrigin?: string
): Promise<string | null> {
  if (!imageUrl || !connectorOrigin) {
    return Promise.resolve(null)
  }
  const key = JSON.stringify([supplierId, imageUrl, connectorOrigin])
  const fresh = cache.get(key)
  if (fresh && fresh.until > Date.now()) {
    return fresh.pending
  }
  const pending = fetchRemoteRasterImage(imageUrl, fetch, {
    maxBytes: 384 * 1024,
    timeoutMs: 5000,
    allows(url) {
      return (
        url.origin === connectorOrigin &&
        !url.search &&
        !url.hash &&
        (/\.(?:jpe?g|png|webp)$/i.test(url.pathname) || odooProductImagePath.test(url.pathname))
      )
    }
  })
    .then((image) => {
      if (image) {
        const signature = detectImageFileSignature(image.bytes)
        if (signature) {
          assertRasterImagePreviewWithinLimits(image.bytes, signature.mimeType)
          return `data:${signature.mimeType};base64,${Buffer.from(image.bytes).toString('base64')}`
        }
      }
      return null
    })
    .catch(() => null)
  cache.delete(key)
  cache.set(key, { until: Date.now() + 5 * 60_000, pending })
  if (cache.size > 48) {
    cache.delete(cache.keys().next().value!)
  }
  return pending
}
