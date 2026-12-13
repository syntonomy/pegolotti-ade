import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionHistoryResult } from '../../shared/agent-session/agent-session-wire'
import { connectorProgressEvent } from './connector-progress-events'
import { projectConnectorProgress, type ConnectorProgressScope } from './connector-progress'

export const scope: ConnectorProgressScope = {
  profileId: 'restaurant',
  taskId: 'task_111111111111',
  dispatchId: 'ctx_111111111111',
  sessionId: 'worker',
  startedAt: 50,
  state: 'dispatched',
  receipt: null
}
const manifest = { version: 1, programs: { catalogue: { source: 'return input' } } }
export function tool(
  sequence: number,
  name: string,
  result: unknown,
  input: unknown = { manifeste: JSON.stringify(manifest) }
): AgentJournalRenderItem {
  const head = JSON.stringify(result)
  return {
    itemId: `tool-${sequence}`,
    revision: 1,
    sequence,
    observedAt: sequence * 100,
    body: {
      kind: 'tool-call',
      name,
      input,
      state: 'completed',
      output: { head, digest: 'fictional', truncated: false, byteLength: head.length }
    }
  }
}
export function nativeReport() {
  return {
    status: 'validated',
    source: 'fixture-and-native-read',
    portal: { catalogue: { complete: true, products: 10, imageUrls: 10 } },
    coverage: [
      { capability: 'catalogue', state: 'verified', source: 'native-live-read' },
      { capability: 'photos', state: 'verified', reason: 'private@example.invalid?token=secret' },
      { capability: 'invoices', state: 'unsupported', source: 'native-document-read' }
    ]
  }
}

export function documentProof() {
  return {
    accountPath: '/account',
    historyPath: '/history',
    orderCount: 12,
    historyPages: 1,
    checkedOrderDetails: 1,
    details: 'verified',
    invoices: 'unavailable',
    incomplete: false,
    invoiceUnavailableReason: 'disabled-by-supplier'
  }
}
export function project(items: AgentJournalRenderItem[]) {
  return projectConnectorProgress(
    scope,
    items.flatMap((item) => {
      const event = connectorProgressEvent(item)
      return event ? [event] : []
    })
  )
}
export function page(
  sessionId: string,
  items: AgentJournalRenderItem[],
  direction: 'tail' | 'after' | 'before' = 'tail',
  hasOlder = false
): AgentSessionHistoryResult {
  return {
    ok: true,
    page: {
      sessionId,
      epoch: 'fixture',
      direction,
      items,
      removedItemIds: [],
      submissions: [],
      hasOlder,
      hasNewer: false,
      window: {
        oldest: { epoch: 'fixture', sequence: 10 },
        newest: { epoch: 'fixture', sequence: 99 },
        nextCursor: { epoch: 'fixture', sequence: 99 }
      },
      liveCursor: { epoch: 'fixture', sequence: 99 }
    }
  }
}
