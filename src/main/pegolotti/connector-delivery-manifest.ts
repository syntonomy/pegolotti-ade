import { z } from 'zod'
import {
  pegolottiConnectorManifestSchema,
  pegolottiEasyCmdSupplierManifestSchema
} from '../../shared/pegolotti-connector-manifest'

export const connectorDeliveryManifestSchema = z.union([
  pegolottiConnectorManifestSchema,
  pegolottiEasyCmdSupplierManifestSchema
])

export type ConnectorDeliveryManifest = z.infer<typeof connectorDeliveryManifestSchema>
