import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'

export type InvoiceIssuerCandidate = {
  id: PegolottiLiveSupplierId
  name: string
  origin: string | null
}

function folded(value: string): string {
  return ` ${value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `
}

// Subdomain words every French invoice may print; they name the portal, not the supplier.
const GENERIC_HOST_LABELS = new Set([
  'achat',
  'achats',
  'boutique',
  'client',
  'clients',
  'commande',
  'commandes',
  'espace',
  'extranet',
  'order',
  'orders',
  'portail',
  'portal',
  'store'
])

function issuerMarks({ name, origin }: InvoiceIssuerCandidate): string[] {
  const marks = [folded(name)]
  const host = origin ? URL.parse(origin)?.hostname.replace(/^www\./, '') : undefined
  if (host) {
    marks.push(folded(host))
    const stem = host
      .split('.')
      .slice(0, -1)
      .find((label) => !GENERIC_HOST_LABELS.has(label))
    if (stem && stem.length >= 5) {
      marks.push(folded(stem))
    }
  }
  return marks.filter((mark) => mark.trim().length >= 3)
}

/** Picks the only supplier whose name or portal domain is printed on the document. */
export function invoiceIssuer(
  text: string,
  candidates: readonly InvoiceIssuerCandidate[]
): PegolottiLiveSupplierId | null {
  const document = folded(text)
  const matches = candidates.filter((candidate) =>
    issuerMarks(candidate).some((mark) => document.includes(mark))
  )
  return matches.length === 1 ? matches[0]!.id : null
}
