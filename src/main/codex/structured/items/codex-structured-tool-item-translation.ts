import { readRecord, readString, readTextContent } from '../../app-server/codex-item-field-readers'
import { journalPayload } from '../../../native-chat/agent-session-journal/item-lifecycle/journal-payload-bounds'
import { pegolottiProposalMatchesCall } from '../../../../shared/pegolotti-chat-proposal'
import { PEGOLOTTI_DELEGATE_CATALOGUE_SEARCH_TOOL } from '../../../../shared/pegolotti-catalogue-search'
import { PEGOLOTTI_REQUEST_CONNECTOR_TOOL } from '../../../../shared/pegolotti-connector-checklist'
import { readPegolottiConnectorRequestCard } from '../../../../shared/pegolotti-connector-request-card'
import {
  PEGOLOTTI_PREPARE_CONNECTOR_LIFECYCLE_TOOL,
  readPegolottiConnectorLifecycleChatCard
} from '../../../../shared/pegolotti-connector-lifecycle-chat'
import {
  PEGOLOTTI_PREPARE_SIGNED_INSTALL_TOOL,
  readPegolottiSignedInstallChatCard
} from '../../../../shared/pegolotti-signed-install-chat'
import { readPegolottiPurchasingAccessCard } from '../../../../shared/pegolotti-purchasing-access'
import {
  PEGOLOTTI_COMPLETE_RESTAURANT_MENU_TOOL,
  readRestaurantMenuCompletionResult
} from '../../../../shared/pegolotti-restaurant-menu'
import {
  recipeCardMatchesCall,
  recipeImportCardMatchesCall
} from '../../../../shared/pegolotti-recipe-chat'
import {
  PEGOLOTTI_PREPARE_ATTACHED_INVOICE_TOOL,
  readInvoiceChatImportCandidate
} from '../../../../shared/pegolotti-invoice-chat-import'
import {
  PEGOLOTTI_DELEGATE_INVOICE_PROGRESS_TOOL,
  PEGOLOTTI_DELEGATE_ORDER_REPORT_TOOL,
  PEGOLOTTI_DELEGATE_PURCHASING_TOOL,
  PEGOLOTTI_DELEGATE_STOCK_REPORT_TOOL,
  PEGOLOTTI_MCP_NAME,
  readPegolottiCatalogueDelegationChatResult,
  readPegolottiInvoiceDelegationChatResult,
  readPegolottiOrderDelegationChatResult,
  readPegolottiPurchasingDelegationChatResult,
  readPegolottiStockDelegationChatResult,
  readPegolottiSupplierChatResult,
  type PegolottiSupplierChatResult
} from '../../../../shared/pegolotti-supplier-chat'
import { mcpToolArguments, mcpToolOutput } from './codex-item-result-readers'
import { codexItemRunState } from './codex-item-run-state'
import type { CodexJournalItem } from './codex-structured-item-translation'
import type { CodexThreadItem } from './codex-thread-item-identity'

/** Preserve names for exact dispatch; qualify by server to avoid tool collisions. */
function mcpToolCallName(item: CodexThreadItem): string {
  const tool = readString(item, 'tool')
  const server = readString(item, 'server')
  return tool === null ? 'mcp' : server === null ? tool : `${server}/${tool}`
}

/** Labels read top-level keys; wrap non-object arguments and omit empty objects. */
export function mcpToolCallItem(item: CodexThreadItem): CodexJournalItem {
  const server = readString(item, 'server')
  const tool = readString(item, 'tool')
  const failure = readString(readRecord(item.error), 'message')
  const text = mcpToolOutput(item)
  const state = failure === null ? codexItemRunState(item) : 'failed'
  const result = readRecord(item.result)
  const candidate =
    server === PEGOLOTTI_MCP_NAME && tool && state === 'completed' && result.isError !== true
      ? readPegolottiSupplierChatResult(
          readRecord(result.structuredContent).pegolottiSupplierResult
        )
      : undefined
  const pegolottiSupplierResult =
    tool &&
    (candidate?.kind !== 'recipe-detail' ||
      recipeCardMatchesCall(candidate, tool, item.arguments)) &&
    (candidate?.kind !== 'recipe-import' ||
      recipeImportCardMatchesCall(candidate, tool, item.arguments)) &&
    pegolottiProposalMatchesCall(candidate, tool, item.arguments)
      ? candidate
      : undefined
  return {
    body: {
      kind: 'tool-call',
      name: mcpToolCallName(item),
      callId: item.id,
      ...(server && tool ? { mcpIdentity: { server, tool } } : {}),
      input: mcpToolArguments(item.arguments),
      state,
      ...(text === null ? {} : { output: journalPayload(text) }),
      ...(pegolottiSupplierResult ? { pegolottiSupplierResult } : {})
    },
    handled: true
  }
}

export function dynamicToolCallItem(item: CodexThreadItem, localOutput?: string): CodexJournalItem {
  const tool = readString(item, 'tool') ?? 'dynamic-tool'
  const namespace = readString(item, 'namespace')
  const output = readTextContent(item, 'contentItems')
  const state = item.success === false ? 'failed' : codexItemRunState(item)
  const parseLocalResult = localResultReaders.get(tool)
  const pegolottiSupplierResult =
    item.namespace == null &&
    item.success === true &&
    state === 'completed' &&
    localOutput !== undefined
      ? parseLocalResult?.(localOutput, item.arguments)
      : undefined
  return {
    body: {
      kind: 'tool-call',
      name: namespace ? `${namespace}/${tool}` : tool,
      callId: item.id,
      input: mcpToolArguments(item.arguments),
      state,
      ...(output === null ? {} : { output: journalPayload(output) }),
      ...(pegolottiSupplierResult ? { pegolottiSupplierResult } : {})
    },
    handled: true
  }
}

const localResultReaders = new Map<
  string,
  (text: string, input: unknown) => PegolottiSupplierChatResult | undefined
>([
  [PEGOLOTTI_COMPLETE_RESTAURANT_MENU_TOOL, readRestaurantMenuCompletionResult],
  [PEGOLOTTI_PREPARE_CONNECTOR_LIFECYCLE_TOOL, readPegolottiConnectorLifecycleChatCard],
  [
    PEGOLOTTI_PREPARE_SIGNED_INSTALL_TOOL,
    (text, input) => {
      const card = readPegolottiSignedInstallChatCard(text)
      return card?.incidentId === readString(readRecord(input), 'incident') ? card : undefined
    }
  ],
  [PEGOLOTTI_DELEGATE_INVOICE_PROGRESS_TOOL, readPegolottiInvoiceDelegationChatResult],
  [PEGOLOTTI_DELEGATE_ORDER_REPORT_TOOL, readPegolottiOrderDelegationChatResult],
  [PEGOLOTTI_DELEGATE_CATALOGUE_SEARCH_TOOL, readPegolottiCatalogueDelegationChatResult],
  [
    PEGOLOTTI_DELEGATE_PURCHASING_TOOL,
    (text) =>
      readPegolottiPurchasingAccessCard(text) ?? readPegolottiPurchasingDelegationChatResult(text)
  ],
  [PEGOLOTTI_DELEGATE_STOCK_REPORT_TOOL, readPegolottiStockDelegationChatResult],
  [PEGOLOTTI_REQUEST_CONNECTOR_TOOL, readPegolottiConnectorRequestCard],
  [PEGOLOTTI_PREPARE_ATTACHED_INVOICE_TOOL, readInvoiceChatImportCandidate]
])
