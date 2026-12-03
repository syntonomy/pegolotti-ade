import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { publishFileWithoutOverwrite } from '../filesystem/atomic-file-publication'

export function publishSupplierInvoice(
  root: string,
  invoice: { id: string; pdf: Uint8Array }
): string {
  const folder = join(root, 'factures')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const path = join(folder, `${invoice.id}.pdf`)
  const draft = `${path}.${randomUUID()}.tmp`
  try {
    writeFileSync(draft, invoice.pdf, { flag: 'wx', mode: 0o600 })
    if (!publishFileWithoutOverwrite(draft, path)) {
      const existing = lstatSync(path)
      if (
        !existing.isFile() ||
        existing.size !== invoice.pdf.length ||
        !readFileSync(path).equals(invoice.pdf)
      ) {
        throw new Error('Un autre fichier occupe le chemin de cette facture.')
      }
    }
  } finally {
    rmSync(draft, { force: true })
  }
  return path
}
