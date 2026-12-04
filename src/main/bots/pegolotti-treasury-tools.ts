import type { PegolottiAssistantInstructionsReader } from './pegolotti-assistant-instructions'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { PEGOLOTTI_MCP_NAME } from '../../shared/pegolotti-supplier-chat'
import {
  PEGOLOTTI_PROPOSE_TREASURY_TOOL,
  pegolottiTreasuryProposalRequest
} from '../../shared/pegolotti-treasury-budget'
import type { PegolottiService } from '../pegolotti'
import { treasuryBudgetInput } from '../pegolotti/commercial-module-input'
import { assertPegolottiCommercialModuleWritable } from '../pegolotti/commercial-module-write'
import { readTreasuryPreparationEvidence } from '../pegolotti/treasury-preparation-evidence'
import { readPegolottiTreasuryProfileReceipt } from '../pegolotti/treasury-profile-receipt'
import { pegolottiToolReader } from './pegolotti-supplier-mcp-access'
import { servePegolottiMcpHttp } from './pegolotti-supplier-mcp-http'

export function registerPegolottiTreasuryTools(
  server: McpServer,
  getService: () => PegolottiService,
  canReadSupplier: (supplierId: PegolottiLiveSupplierId) => boolean,
  profileId: string
): void {
  const read = pegolottiToolReader(getService, canReadSupplier)
  const annotations = { readOnlyHint: true, openWorldHint: false }
  const readProjection = (service: PegolottiService, receiptId: string) =>
    readPegolottiTreasuryProfileReceipt(
      service,
      { receiptId, profileId },
      {
        source: 'assistant',
        profileId,
        isCurrent: () => getService() === service,
        canReadSupplier
      }
    )

  server.registerTool(
    'consulter_projection_tresorerie',
    {
      description:
        'Lit la projection enregistrée pour un reçu exact. Renvoie les chiffres connus, leurs limites et le statut actuel ou historique.',
      inputSchema: z.strictObject({ receiptId: z.uuid() }),
      annotations
    },
    ({ receiptId }) =>
      read(
        undefined,
        (service) => readProjection(service, receiptId),
        (view) =>
          view.status === 'unavailable'
            ? undefined
            : {
                kind: 'basket-receipt',
                receiptId,
                profileId,
                calculatedAt: view.calculatedAt
              }
      )
  )
  server.registerTool(
    'consulter_tresorerie_preparation',
    {
      description:
        'Consulte la projection associée à la préparation courante, comme dans Trésorerie. Signale si le calcul ou les droits manquent ; n’estime pas les valeurs inconnues.',
      inputSchema: z.strictObject({}),
      annotations
    },
    () =>
      read(undefined, async (service) => {
        const evidence = await readTreasuryPreparationEvidence(service, profileId, () => {
          if (getService() !== service) {
            throw new Error('Le profil Pegolotti a changé.')
          }
        })
        if (evidence?.kind === 'receipt') {
          return readProjection(service, evidence.target.receiptId)
        }
        if (evidence?.kind === 'saved-quote') {
          const quote = (await service.basketDraft.carts.read())?.result
          if (quote?.lines.every(({ supplierId }) => canReadSupplier(supplierId))) {
            return evidence
          }
          return { status: 'supplier-access-required' as const }
        }
        return { status: 'no-projection' as const }
      })
  )
  server.registerTool(
    'lire_budget_tresorerie',
    {
      description:
        'Lit le disponible et la réserve du restaurant et leur version actuelle. Les montants sont déclarés en euros TTC.',
      inputSchema: z.strictObject({}),
      annotations
    },
    () =>
      read(undefined, async ({ commercialModules }) => {
        const { treasuryBudget, treasury } = await commercialModules.readTreasury(profileId)
        return { ...treasuryBudget, revision: treasury?.revision ?? 0 }
      })
  )
  server.registerTool(
    PEGOLOTTI_PROPOSE_TREASURY_TOOL,
    {
      description:
        'Prépare dans Trésorerie les montants explicitement demandés avec la version qui vient d’être lue. Le formulaire permet de les vérifier et de les enregistrer.',
      inputSchema: pegolottiTreasuryProposalRequest,
      annotations
    },
    (input) =>
      read(
        undefined,
        async ({ commercialModules }) => {
          const { treasuryBudget } = await commercialModules.readTreasury(profileId)
          if (treasuryBudget.status === 'unavailable') {
            return { status: 'unavailable' as const }
          }
          if (treasuryBudget.version !== input.expectedView) {
            return { status: 'stale' as const }
          }
          return {
            status: 'proposed' as const,
            proposal: { ...input, kind: 'treasury-budget-proposal' as const, profileId }
          }
        },
        (result) => result.proposal
      )
  )
  server.registerTool(
    'enregistrer_budget_tresorerie',
    {
      description:
        'Après demande explicite du restaurateur, enregistre ses montants exacts en euros TTC avec la version et la révision effectivement lues. Conserve le montant courant d’un champ que le restaurateur ne change pas. Le disponible null signifie non renseigné. La confirmation native porte sur les deux montants.',
      inputSchema: treasuryBudgetInput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    ({ expectedView, ...values }, { signal }) =>
      read(undefined, async (service) => {
        const saved = await service.commercialModules.saveTreasury(
          values,
          () => {
            signal.throwIfAborted()
            if (getService() !== service) {
              throw new Error('Le profil Pegolotti a changé.')
            }
            assertPegolottiCommercialModuleWritable(service)
          },
          { profileId, expectedView }
        )
        return saved.treasuryBudget
      })
  )
}

export function servePegolottiTreasuryTools(
  req: IncomingMessage,
  res: ServerResponse,
  getService: () => PegolottiService,
  canReadSupplier: (supplierId: PegolottiLiveSupplierId) => boolean,
  profileId: string,
  readInstructions?: PegolottiAssistantInstructionsReader
): Promise<void> {
  return servePegolottiMcpHttp(
    req,
    res,
    () => {
      const server = new McpServer({ name: PEGOLOTTI_MCP_NAME, version: '1.1.0' })
      registerPegolottiTreasuryTools(server, getService, canReadSupplier, profileId)
      return server
    },
    readInstructions
  )
}
