import { isSupplierPdf, SUPPLIER_PDF_MAX_BYTES } from './supplier-invoice-file'

export async function readSupplierPortalPdf(
  response: Response,
  expected: URL
): Promise<Uint8Array | null> {
  if (!response.ok || response.url !== expected.href || response.redirected) {
    return null
  }
  const length = Number(response.headers.get('content-length'))
  if (length > SUPPLIER_PDF_MAX_BYTES || !response.body) {
    return null
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let received = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) {
        break
      }
      received += chunk.value.byteLength
      if (received > SUPPLIER_PDF_MAX_BYTES) {
        return null
      }
      chunks.push(chunk.value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  const bytes = Buffer.concat(chunks, received)
  return isSupplierPdf(bytes) ? bytes : null
}
