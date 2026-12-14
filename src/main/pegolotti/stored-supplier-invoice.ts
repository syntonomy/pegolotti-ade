import type { PegolottiSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'

export function readStoredSupplierInvoice(
  db: Database,
  id: string,
  ids: readonly PegolottiSupplierId[],
  supplierId?: PegolottiSupplierId,
  includeTitle = false
): { id: string; pdf: Uint8Array; title?: string; source?: 'portal' | 'manual' } {
  const titleColumn = includeTitle
    ? ", COALESCE(NULLIF(number, ''), NULLIF(fileName, '')) AS title"
    : ''
  const row = db
    .prepare(`
    SELECT id, supplierId, pdf, source${titleColumn}
    FROM invoices WHERE id = ? AND supplierId IN (${ids.map(() => '?').join(', ')})
  `)
    .get(id, ...ids)
  if (
    !row ||
    (supplierId !== undefined && row.supplierId !== supplierId) ||
    typeof row.id !== 'string' ||
    !/^[a-z0-9-]+$/.test(row.id) ||
    !(row.pdf instanceof Uint8Array)
  ) {
    throw new Error('Facture introuvable.')
  }
  const title = includeTitle && typeof row.title === 'string' ? row.title : undefined
  const source = row.source === 'manual' || row.source === 'portal' ? row.source : undefined
  return { id: row.id, pdf: row.pdf, ...(title && { title }), ...(source && { source }) }
}
