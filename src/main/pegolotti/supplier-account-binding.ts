import type { PegolottiSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import { SupplierLoginRequired } from './supplier-adapter'

export function readBoundSupplierAccount(
  db: Database,
  id: PegolottiSupplierId
): string | undefined {
  const row = db.prepare('SELECT accountKey FROM supplierAccounts WHERE supplierId = ?').get(id)
  return typeof row?.accountKey === 'string' ? row.accountKey : undefined
}

export function bindSupplierAccount(
  db: Database,
  id: PegolottiSupplierId,
  accountKey: string,
  alreadyBound: boolean
): void {
  if (!alreadyBound) {
    db.prepare('INSERT OR IGNORE INTO supplierAccounts (supplierId, accountKey) VALUES (?, ?)').run(
      id,
      accountKey
    )
  }
  if (readBoundSupplierAccount(db, id) !== accountKey) {
    throw new SupplierLoginRequired(
      'Ce profil utilise un autre compte pour ce fournisseur. Reconnecte-toi au compte d’origine ou utilise un autre profil ADE.'
    )
  }
}
