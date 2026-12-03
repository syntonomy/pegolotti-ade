export const SUPPLIER_PDF_MAX_BYTES = 10 * 1024 * 1024

export function isSupplierPdf(bytes: Uint8Array): boolean {
  return (
    bytes.length > 5 &&
    bytes.length <= SUPPLIER_PDF_MAX_BYTES &&
    Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-'
  )
}

export function encodeSupplierPdf(bytes: Uint8Array): string {
  if (!isSupplierPdf(bytes)) {
    throw new Error('Le document enregistré n’est pas un PDF valide.')
  }
  return Buffer.from(bytes).toString('base64')
}
