import type Database from '../sqlite/sync-database'
import {
  readActiveConnectorDelivery,
  type ActiveConnectorDelivery
} from './connector-activation-record'
import { readConnectorDocumentRecoveries } from './connector-document-recoveries'

export function activeConnectorDeliveries(db: Database): ActiveConnectorDelivery[] {
  const recoveries = readConnectorDocumentRecoveries(db)
  return db
    .prepare(`SELECT active.*,
      (SELECT COUNT(*) FROM pegolottiConnectorDeliveries AS archived
       WHERE archived.origin = active.origin AND archived.status = 'archived') AS revision
      FROM pegolottiConnectorDeliveries AS active WHERE active.status = 'activated'
      ORDER BY active.origin`)
    .all()
    .flatMap((row) => {
      const delivery = readActiveConnectorDelivery(row, recoveries(String(row.dispatchId)))
      return delivery ? [delivery] : []
    })
}
