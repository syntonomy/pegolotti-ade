import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  PEGOLOTTI_PROMOTION_RUN_TOOL,
  pegolottiPromotionRunIdSchema,
  type PegolottiPromotionRunCard
} from '../../shared/pegolotti-promotion-run-card'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import type { SupplierCollectionAcknowledgement } from '../pegolotti/supplier-collection-now'
import type { pegolottiToolReader } from './pegolotti-supplier-mcp-access'

export type ReadPegolottiPromotionRun = (
  supplierId: PegolottiLiveSupplierId,
  runId?: string
) => Promise<PegolottiPromotionRunCard | null>
export type StartPegolottiPromotionRun = (
  supplierId: PegolottiLiveSupplierId,
  signal: AbortSignal
) => Promise<SupplierCollectionAcknowledgement | null>

export function registerPegolottiPromotionRunTool<Service>(
  server: McpServer,
  read: ReturnType<typeof pegolottiToolReader<Service>>,
  readPromotionRun: ReadPegolottiPromotionRun,
  startPromotionRun?: StartPegolottiPromotionRun
): void {
  server.registerTool(
    PEGOLOTTI_PROMOTION_RUN_TOOL,
    {
      description:
        'Consulte le résultat conservé d’un relevé des promotions. Avec un identifiant de relevé, renvoie uniquement cette occurrence. Sinon consulte la plus récente. Ne déclenche aucune collecte.',
      inputSchema: {
        fournisseur: pegolottiLiveSupplierIdSchema,
        releve: pegolottiPromotionRunIdSchema.optional()
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    ({ fournisseur, releve }) =>
      read(
        fournisseur,
        async () =>
          (await readPromotionRun(fournisseur, releve)) ??
          'Aucune occurrence de promotion disponible pour ce fournisseur et cette demande.',
        (result) => (typeof result === 'string' ? undefined : result)
      )
  )
  if (startPromotionRun) {
    server.registerTool(
      'lancer_releve_promotions_fournisseur',
      {
        description:
          'À la demande du restaurateur, lance maintenant l’automatisation native des promotions du fournisseur autorisé. Renvoie l’occurrence à suivre, qui peut être en attente.',
        inputSchema: { fournisseur: pegolottiLiveSupplierIdSchema },
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
      },
      ({ fournisseur }, { signal }) =>
        read(
          fournisseur,
          async () => {
            const run = await startPromotionRun(fournisseur, signal)
            return run
              ? { run, detail: await readPromotionRun(fournisseur, run.id) }
              : { status: 'unavailable', message: 'Aucun relevé de promotions n’est configuré.' }
          },
          (result) => ('detail' in result ? result.detail : undefined)
        )
    )
  }
}
