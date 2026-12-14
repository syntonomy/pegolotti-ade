export function supplierInvoicePdfFilename(supplierName: string, invoiceId: string): string {
  const name =
    supplierName
      .normalize('NFKD')
      .replace(/[^A-Za-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'facture'
  return `${name}-${invoiceId.slice(0, 64)}.pdf`
}
