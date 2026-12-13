import { readConnectorReceipt } from './connector-activation-record'
import {
  connectorDeliveriesTable,
  connectorRegistryPath,
  withRegistryTable
} from './connector-activation-schema'

/** A connector attempt's outcome by its receipt key: the dispatch id, or the Easy CMD activation key. */
export type ConnectorDeliveryOutcome = { key: string; state: 'completed' | 'failed' }

export function readConnectorDeliveryOutcomes(
  profileDirectory: string
): ConnectorDeliveryOutcome[] {
  return withRegistryTable<ConnectorDeliveryOutcome[]>(
    connectorRegistryPath(profileDirectory),
    connectorDeliveriesTable,
    [],
    (db) =>
      db
        .prepare('SELECT * FROM pegolottiConnectorDeliveries')
        .all()
        .flatMap((row): ConnectorDeliveryOutcome[] => {
          const receipt = readConnectorReceipt(row)
          return receipt && typeof row.dispatchId === 'string'
            ? [
                {
                  key: row.dispatchId,
                  state: receipt.status === 'activated' ? 'completed' : 'failed'
                }
              ]
            : []
        })
  )
}
