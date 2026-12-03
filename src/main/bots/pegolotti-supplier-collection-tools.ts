import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type {
  PegolottiLiveSupplierId,
  PegolottiSupplierAutomation,
  PegolottiSupplierDirectoryEntry
} from '../../shared/pegolotti'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import type {
  readNativeSupplierCollectionHistory,
  SupplierCollectionAcknowledgement
} from '../pegolotti/supplier-collection-now'
import { pegolottiToolReader } from './pegolotti-supplier-mcp-access'
import { readSupplierStatus } from './pegolotti-supplier-readings'

export type SupplierCollectionToolReadings = {
  readSupplierAutomation?: (id: PegolottiLiveSupplierId) => Promise<PegolottiSupplierAutomation>
  supplierDirectory?: (previewOnly?: boolean) => readonly PegolottiSupplierDirectoryEntry[]
  supportsSupplierCollection?: (id: PegolottiLiveSupplierId) => boolean
}

type SupplierCollectionStatus = Pick<
  PegolottiSupplierAutomation['supplier'],
  | 'id'
  | 'name'
  | 'status'
  | 'connectionStatus'
  | 'lastSyncedAt'
  | 'nextRunAt'
  | 'monitoring'
  | 'error'
  | 'invoiceImport'
  | 'orderSource'
>

export type StartPegolottiSupplierCollection = (
  supplierId: PegolottiLiveSupplierId,
  signal: AbortSignal
) => Promise<
  | { kind: 'automation'; run: SupplierCollectionAcknowledgement }
  | { kind: 'local'; supplier: SupplierCollectionStatus }
  | { kind: 'unavailable'; reason: 'connection' | 'collection'; supplierName: string }
>

export type PegolottiSupplierCollectionOperations = {
  start: StartPegolottiSupplierCollection
  readNative: (
    supplierId: PegolottiLiveSupplierId
  ) => ReturnType<typeof readNativeSupplierCollectionHistory>
}

export function supplierCollectionStatus(
  supplier: PegolottiSupplierAutomation['supplier']
): SupplierCollectionStatus {
  const {
    id,
    name,
    status,
    connectionStatus,
    lastSyncedAt,
    nextRunAt,
    monitoring,
    error,
    invoiceImport,
    orderSource
  } = supplier
  return {
    id,
    name,
    status,
    connectionStatus,
    lastSyncedAt,
    nextRunAt,
    monitoring,
    error,
    invoiceImport,
    orderSource
  }
}

export function registerPegolottiSupplierStatusTools(
  server: McpServer,
  read: ReturnType<
    typeof pegolottiToolReader<
      Parameters<typeof readSupplierStatus>[0] &
        Pick<SupplierCollectionToolReadings, 'supplierDirectory'>
    >
  >,
  canRead: (supplierId: PegolottiLiveSupplierId) => boolean
): void {
  server.registerTool(
    'etat_releve_fournisseur',
    {
      description:
        'Sans identifiant, liste les fournisseurs autorisés dans ce profil. Avec un identifiant, indique l’état du compte, les derniers relevés et la disponibilité des factures.',
      inputSchema: { fournisseur: pegolottiLiveSupplierIdSchema.optional() },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async ({ fournisseur }) =>
      fournisseur
        ? await read(fournisseur, (service) => readSupplierStatus(service, fournisseur))
        : await read(undefined, (service) => authorizedSuppliers(service, canRead))
  )
}

function authorizedSuppliers(
  service: Pick<SupplierCollectionToolReadings, 'supplierDirectory'>,
  canRead: (supplierId: PegolottiLiveSupplierId) => boolean
) {
  return { suppliers: service.supplierDirectory?.().filter(({ id }) => canRead(id)) ?? [] }
}

export function registerPegolottiSupplierCollectionTools(
  server: McpServer,
  getReadings: () => SupplierCollectionToolReadings,
  canRead: (supplierId: PegolottiLiveSupplierId) => boolean,
  operations?: PegolottiSupplierCollectionOperations
): void {
  const read = pegolottiToolReader(getReadings, canRead)
  const inputSchema = { fournisseur: pegolottiLiveSupplierIdSchema }
  server.registerTool(
    'etat_releve_fournisseur',
    {
      description:
        'Sans identifiant, liste les fournisseurs autorisés. Avec un identifiant, consulte la connexion, le relevé actif, les trois derniers relevés et le prochain passage.',
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: { fournisseur: pegolottiLiveSupplierIdSchema.optional() }
    },
    ({ fournisseur }) =>
      read(fournisseur, async (service) => {
        if (!fournisseur) {
          return authorizedSuppliers(service, canRead)
        }
        const status = await service.readSupplierAutomation?.(fournisseur)
        if (!status) {
          throw new Error('L’état du relevé est indisponible.')
        }
        return {
          supplier: supplierCollectionStatus(status.supplier),
          canCollect: service.supportsSupplierCollection?.(fournisseur),
          runs: status.runs.slice(0, 3),
          automation: operations?.readNative(fournisseur)
        }
      })
  )
  if (operations) {
    server.registerTool(
      'lancer_releve_fournisseur',
      {
        description:
          'À la demande du restaurateur, lance Relever maintenant pour ce fournisseur autorisé. Un relevé en file conserve son identifiant et reste à suivre.',
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
        inputSchema
      },
      ({ fournisseur }, { signal }) =>
        read(fournisseur, () => operations.start(fournisseur, signal))
    )
  }
}
