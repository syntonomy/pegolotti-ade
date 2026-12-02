import { z } from 'zod'
import type {
  CodexStructuredDynamicToolCall,
  CodexStructuredDynamicToolOrigin,
  CodexStructuredDynamicToolResolver
} from '../codex/structured/tools/codex-structured-dynamic-tool'
import type { SupplierOrderCatalogueCaseRef } from '../pegolotti/supplier-order-catalogue-cases'
import {
  pegolottiProductCaseConclusionSchema,
  readPegolottiProductCaseInput,
  type PegolottiProductCaseConclusion
} from './pegolotti-product-case-input'

const descriptor = {
  name: 'conclure_examen_commande',
  description:
    'Conclut le dossier Commandes exact avec des références attestées et non signalées indisponibles. Si une proposition est refusée avant publication, retire les références indiquées et réessaie dans le même tour, ou enregistre des preuves insuffisantes.',
  inputSchema: z.toJSONSchema(pegolottiProductCaseConclusionSchema)
}

export type PegolottiProductCaseConclusionHandler = {
  conclude: (
    input: PegolottiProductCaseConclusion,
    call: CodexStructuredDynamicToolCall
  ) => Promise<{ success: boolean; text: string }>
  recordValidationVeto: (
    ref: SupplierOrderCatalogueCaseRef,
    call: CodexStructuredDynamicToolCall
  ) => Promise<boolean>
}

export function pegolottiCodexProductCaseTool(
  resolveHandler: (
    origin: CodexStructuredDynamicToolOrigin
  ) => PegolottiProductCaseConclusionHandler | undefined
): CodexStructuredDynamicToolResolver {
  return (origin) => {
    const handler = resolveHandler(origin)
    if (!handler) {
      return undefined
    }
    return {
      descriptor,
      async invoke(call) {
        if (
          call.signal.aborted ||
          call.sessionId !== origin.sessionId ||
          call.workspaceId !== origin.workspaceId ||
          call.fence !== origin.fence
        ) {
          return { success: false, text: 'Cette conversation a changé.' }
        }
        const input = readPegolottiProductCaseInput(call.arguments)
        if (input.kind === 'valid') {
          return handler.conclude(input.conclusion, call)
        }
        if (input.kind === 'pre-handler-veto') {
          await handler.recordValidationVeto(input.ref, call)
        }
        return {
          success: false,
          text: 'Vérifie la référence du dossier et les preuves du résultat.'
        }
      }
    }
  }
}
