import { translateMain } from '../i18n/main-i18n'
import { z } from 'zod'
import type {
  AsyncCodexStructuredDynamicToolResolver,
  CodexStructuredDynamicTool,
  CodexStructuredDynamicToolCall,
  CodexStructuredDynamicToolOrigin,
  CodexStructuredDynamicToolResolver
} from '../codex/structured/tools/codex-structured-dynamic-tool'
import type { SupplierOrderCatalogueConclusionIssue } from '../pegolotti/supplier-order-catalogue-case-result-contract'
import type { SupplierOrderCatalogueCaseRef } from '../pegolotti/supplier-order-catalogue-cases'
import {
  describePegolottiConclusionIssue,
  pegolottiProductCaseConclusionSchema,
  readPegolottiProductCaseInput,
  type PegolottiProductCaseConclusion
} from './pegolotti-product-case-input'

const descriptor = {
  name: 'conclure_examen_commande',
  get description() {
    return translateMain(
      'pegolotti.startup.pegolotti.codex.product.case.tool.1b30f9fd9f',
      'Conclude the exact Orders case with verified references that are not reported as unavailable. If a proposal is rejected before publication, remove the indicated references and retry in the same turn, or record insufficient evidence.'
    )
  },
  inputSchema: z.toJSONSchema(pegolottiProductCaseConclusionSchema)
}

export type PegolottiProductCaseConclusionHandler = {
  conclude: (
    input: PegolottiProductCaseConclusion,
    call: CodexStructuredDynamicToolCall
  ) => Promise<{ success: boolean; text: string }>
  recordValidationVeto: (
    ref: SupplierOrderCatalogueCaseRef,
    call: CodexStructuredDynamicToolCall,
    issues: readonly SupplierOrderCatalogueConclusionIssue[]
  ) => Promise<boolean>
}

export function pegolottiCodexProductCaseTool(
  resolveHandler: (
    origin: CodexStructuredDynamicToolOrigin
  ) => PegolottiProductCaseConclusionHandler | undefined
): CodexStructuredDynamicToolResolver
export function pegolottiCodexProductCaseTool(
  resolveHandler: (
    origin: CodexStructuredDynamicToolOrigin
  ) => Promise<PegolottiProductCaseConclusionHandler | undefined>
): AsyncCodexStructuredDynamicToolResolver
export function pegolottiCodexProductCaseTool(
  resolveHandler: (
    origin: CodexStructuredDynamicToolOrigin
  ) =>
    | PegolottiProductCaseConclusionHandler
    | undefined
    | Promise<PegolottiProductCaseConclusionHandler | undefined>
) {
  return (origin: CodexStructuredDynamicToolOrigin) => {
    const resolved = resolveHandler(origin)
    return resolved instanceof Promise
      ? resolved.then((handler) => productCaseTool(origin, handler))
      : productCaseTool(origin, resolved)
  }
}

function productCaseTool(
  origin: CodexStructuredDynamicToolOrigin,
  handler: PegolottiProductCaseConclusionHandler | undefined
): CodexStructuredDynamicTool | undefined {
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
        await handler.recordValidationVeto(input.ref, call, input.issues)
      }
      return {
        success: false,
        text: [
          'Arguments refusés, corrige-les puis rappelle cet outil :',
          ...input.issues.map((issue) => `- ${describePegolottiConclusionIssue(issue)}`)
        ].join('\n')
      }
    }
  }
}
