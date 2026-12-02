import { isRootAgentJournalItem } from '../../../shared/agent-session/journal/agent-session-journal-producer'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { itemBlocks } from '../../../shared/agent-session/view/structured-agent-session-item-blocks'
import {
  pegolottiAssistantView,
  type PegolottiAssistantView
} from '../../../shared/pegolotti-assistant-view'

type ViewRequest = {
  item: AgentJournalRenderItem
  view: PegolottiAssistantView
  explicit: boolean
}

function coversView(widget: PegolottiAssistantView, requested: PegolottiAssistantView): boolean {
  const supplier = (view: PegolottiAssistantView) =>
    'supplierId' in view ? view.supplierId : undefined
  const requestedSupplier = supplier(requested)
  return (
    widget.destination === requested.destination &&
    (!requestedSupplier || supplier(widget) === requestedSupplier) &&
    Object.entries(requested.filters ?? {}).every(
      ([key, value]) =>
        JSON.stringify(widget.filters?.[key as keyof typeof widget.filters]) ===
        JSON.stringify(value)
    )
  )
}

export function pegolottiAssistantTurnView(
  items: readonly AgentJournalRenderItem[],
  turnItemId: string,
  profileId: string
): { request: ViewRequest; hasWidget: boolean } | undefined {
  let fallback: ViewRequest | undefined
  const widgets: PegolottiAssistantView[] = []
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]
    if (
      item.turnScope?.kind !== 'turn' ||
      item.turnScope.turnItemId !== turnItemId ||
      !isRootAgentJournalItem(item) ||
      !('pegolottiSupplierResult' in item.body) ||
      !item.body.pegolottiSupplierResult
    ) {
      continue
    }
    for (const block of itemBlocks(item)?.blocks ?? []) {
      if (block.type !== 'tool-result' || block.isError || !block.pegolottiSupplierResult) {
        continue
      }
      const result = block.pegolottiSupplierResult
      const view = pegolottiAssistantView(result, profileId)
      if (!view) {
        continue
      }
      if (result.kind === 'assistant-view') {
        if (result.motif === 'demande-explicite') {
          return { request: { item, view, explicit: true }, hasWidget: false }
        }
        fallback ??= { item, view, explicit: false }
      } else {
        widgets.push(view)
      }
    }
  }
  if (fallback) {
    const { view } = fallback
    return { request: fallback, hasWidget: widgets.some((widget) => coversView(widget, view)) }
  }
  return undefined
}
