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

function issuerMarks({ name, origin }: InvoiceIssuerCandidate): string[] {
  const marks = [folded(name)]
  const host = origin ? URL.parse(origin)?.hostname.replace(/^www\./, '') : undefined
  if (host) {
    marks.push(folded(host))
    const stem = host.split('.')[0]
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
