import type { AgentJournalRenderItem } from '../journal/agent-session-journal-types'
import type { NativeChatBlock, NativeChatMessage } from '../../native-chat/native-chat-types'
import { agentJournalToolCallLifecycle } from '../journal/agent-journal-tool-call-lifecycle'
import { connectorMessageShown } from '../../connector-asker-prompt'
import { recipeCardMatchesCall, recipeImportCardMatchesCall } from '../../pegolotti-recipe-chat'
import {
  PEGOLOTTI_COMPLETE_RESTAURANT_MENU_TOOL,
  PEGOLOTTI_PREVIEW_RESTAURANT_MENU_TOOL,
  restaurantMenuCardMatchesCall
} from '../../pegolotti-restaurant-menu'
import { pegolottiProposalMatchesCall } from '../../pegolotti-chat-proposal'
import { PEGOLOTTI_DELEGATE_CATALOGUE_SEARCH_TOOL } from '../../pegolotti-catalogue-search'
import { PEGOLOTTI_REQUEST_CONNECTOR_TOOL } from '../../pegolotti-connector-checklist'
import { PEGOLOTTI_PREPARE_CONNECTOR_LIFECYCLE_TOOL } from '../../pegolotti-connector-lifecycle-chat'
import { PEGOLOTTI_PREPARE_SIGNED_INSTALL_TOOL } from '../../pegolotti-signed-install-chat'
import { PEGOLOTTI_PREPARE_ATTACHED_INVOICE_TOOL } from '../../pegolotti-invoice-chat-import'
import {
  PEGOLOTTI_REVIEW_INVOICE_TOOL,
  pegolottiInvoiceReviewToolInputSchema
} from '../../pegolotti-invoice-review'
import {
  PEGOLOTTI_DELEGATE_INVOICE_PROGRESS_TOOL,
  PEGOLOTTI_DELEGATE_ORDER_REPORT_TOOL,
  PEGOLOTTI_DELEGATE_PURCHASING_TOOL,
  PEGOLOTTI_DELEGATE_STOCK_REPORT_TOOL,
  PEGOLOTTI_MCP_NAME,
  readPegolottiSupplierChatResult,
  type PegolottiInvoiceReviewChatResult,
  type PegolottiSupplierChatResult
} from '../../pegolotti-supplier-chat'
import { structuredAgentSessionStatusBlock } from './structured-agent-session-status-block'
import {
  isStructuredAgentSessionToolAction,
  structuredAgentSessionToolCallBlock
} from './messages/structured-agent-session-tool-call-block'

const supplierLocalTools: Partial<Record<PegolottiSupplierChatResult['kind'], string>> = {
  'basket-delegation': PEGOLOTTI_DELEGATE_PURCHASING_TOOL,
  'catalogue-delegation': PEGOLOTTI_DELEGATE_CATALOGUE_SEARCH_TOOL,
  'connector-lifecycle': PEGOLOTTI_PREPARE_CONNECTOR_LIFECYCLE_TOOL,
  'connector-request': PEGOLOTTI_REQUEST_CONNECTOR_TOOL,
  'invoice-chat-import': PEGOLOTTI_PREPARE_ATTACHED_INVOICE_TOOL,
  'invoice-delegation': PEGOLOTTI_DELEGATE_INVOICE_PROGRESS_TOOL,
  'order-delegation': PEGOLOTTI_DELEGATE_ORDER_REPORT_TOOL,
  'signed-install': PEGOLOTTI_PREPARE_SIGNED_INSTALL_TOOL,
  'stock-delegation': PEGOLOTTI_DELEGATE_STOCK_REPORT_TOOL
}

/** Only transport-clipped output has a fetchable remainder; older saved truncations have none. */
function toolResult(
  item: AgentJournalRenderItem,
  payload: { head: string; truncated: boolean; byteLength: number },
  callId: string | undefined
) {
  return {
    type: 'tool-result' as const,
    output: payload.truncated ? `${payload.head}\n… (${payload.byteLength} bytes)` : payload.head,
    callId,
    ...(item.shortened && payload.truncated ? { fullOutputItemId: item.itemId } : {})
  }
}

function invoiceReviewMatchesCall(
  review: PegolottiInvoiceReviewChatResult,
  tool: string,
  input: unknown
): boolean {
  if (tool !== PEGOLOTTI_REVIEW_INVOICE_TOOL) {
    return false
  }
  const args = pegolottiInvoiceReviewToolInputSchema.safeParse(input).data
  return args?.fournisseur === review.supplierId && args.facture === review.invoiceId
}

export function itemBlocks(item: AgentJournalRenderItem): {
  role: NativeChatMessage['role']
  blocks: NativeChatBlock[]
  drawnMarkdown?: string
} | null {
  const body = item.body
  if (body.kind === 'message') {
    return { role: body.role, ...connectorMessageShown(body) }
  }
  if (isStructuredAgentSessionToolAction(body)) {
    const call = structuredAgentSessionToolCallBlock(body, item.itemId)
    // Call/result share one row; use its call ID to pair them.
    if (body.kind === 'diff') {
      return { role: 'assistant', blocks: [call, toolResult(item, body.patch, call.callId)] }
    }
    const supplierResult =
      body.state === 'completed'
        ? readPegolottiSupplierChatResult(body.pegolottiSupplierResult)
        : undefined
    const registeredLocalTool =
      supplierResult?.kind === 'basket-supplier-access' && !body.mcpIdentity
        ? PEGOLOTTI_DELEGATE_PURCHASING_TOOL
        : (supplierResult?.kind === 'restaurant-menu-import' ||
              supplierResult?.kind === 'restaurant-menu-source') &&
            !body.mcpIdentity &&
            restaurantMenuCardMatchesCall(supplierResult, body.input) &&
            (supplierResult.kind === 'restaurant-menu-source' || supplierResult.saved)
          ? PEGOLOTTI_COMPLETE_RESTAURANT_MENU_TOOL
          : supplierResult && supplierLocalTools[supplierResult.kind]
    const pegolottiSupplierResult = registeredLocalTool
      ? !body.mcpIdentity && body.name === registeredLocalTool
        ? supplierResult
        : undefined
      : body.mcpIdentity?.server === PEGOLOTTI_MCP_NAME &&
          (supplierResult?.kind !== 'recipe-detail' ||
            recipeCardMatchesCall(supplierResult, body.mcpIdentity.tool, body.input)) &&
          (supplierResult?.kind !== 'recipe-import' ||
            recipeImportCardMatchesCall(supplierResult, body.mcpIdentity.tool, body.input)) &&
          ((supplierResult?.kind !== 'restaurant-menu-import' &&
            supplierResult?.kind !== 'restaurant-menu-source') ||
            (body.mcpIdentity.tool === PEGOLOTTI_PREVIEW_RESTAURANT_MENU_TOOL &&
              restaurantMenuCardMatchesCall(supplierResult, body.input))) &&
          (supplierResult?.kind !== 'invoice-review' ||
            invoiceReviewMatchesCall(supplierResult, body.mcpIdentity.tool, body.input)) &&
          pegolottiProposalMatchesCall(supplierResult, body.mcpIdentity.tool, body.input)
        ? supplierResult
        : undefined
    if (!body.output && !pegolottiSupplierResult) {
      return { role: 'assistant', blocks: [call] }
    }
    const result = body.output
      ? toolResult(item, body.output, call.callId)
      : { type: 'tool-result' as const, output: '', callId: call.callId }
    return {
      role: 'assistant',
      blocks: [
        call,
        {
          ...result,
          // Interrupted output is not an error reported by the tool.
          isError: agentJournalToolCallLifecycle(body) === 'failed',
          ...(pegolottiSupplierResult ? { pegolottiSupplierResult } : {})
        }
      ]
    }
  }
  if (body.kind === 'approval') {
    if (body.resolution.state === 'pending') {
      return null
    }
    return {
      role: 'system',
      blocks: [
        {
          type: 'text',
          text: `${body.title}\n${body.detail ?? ''}\n${body.resolution.state}`.trim()
        }
      ]
    }
  }
  if (body.kind === 'question') {
    if (body.resolution.state === 'pending') {
      return null
    }
    const choices = body.options.map((option) => option.label).join(' · ')
    return {
      role: 'system',
      blocks: [{ type: 'text', text: `${body.question}\n${choices}`.trim() }]
    }
  }
  // Turn records are timing only; unknown newer-host kinds must not become text.
  if (body.kind !== 'status' || body.turnLifecycle) {
    return null
  }
  return {
    role: 'system',
    blocks: [structuredAgentSessionStatusBlock(body, item.turnScope, item.itemId)]
  }
}
