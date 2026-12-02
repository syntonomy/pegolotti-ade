// Count only rendered rows: virtualized entries reserve height even when React would render null.

import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { nativeChatAutomationTurnKeys } from '../../../../../../shared/native-chat/transcript/turns/native-chat-automation-turns'
import { nativeChatActingTurnKeys } from '../../../../../../shared/native-chat/transcript/turns/native-chat-acting-turns'
import { isNativeChatOrcaCard } from '../../../../../../shared/native-chat/native-chat-orca-card'
import { isNativeChatRowInLiveWorkingTurn } from '../../../../../../shared/native-chat/transcript/turns/native-chat-live-turn-membership'
import { nativeChatTurnBarRows } from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-grouping'
import {
  nativeChatTurnFold,
  nativeChatTurnFoldRow
} from '../../../../../../shared/native-chat/transcript/folding/native-chat-turn-fold'
import { nativeChatRowRendersContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import { nativeChatMarkdownImageSources } from '../../markdown/native-chat-markdown-image-sources'
import {
  estimateNativeChatRowHeight,
  nativeChatRowContentMetrics,
  NATIVE_CHAT_SUBAGENT_HEAD_PX
} from '../../viewport/virtualization/native-chat-row-height-estimate'
import type { NativeChatSubagentHead } from '../../subagents/native-chat-subagent-scope'
import { compareNativeChatDisplayMessages as compareMessages } from '../../../../../../shared/native-chat/transcript/messages/native-chat-message-order'
import { isImageOperation } from '../../../../../../shared/native-chat/transcript/images/native-chat-generated-image'
import {
  nativeChatRowRendersProse,
  nativeChatRowSpeaksOrActs
} from '../../../../../../shared/native-chat/transcript/folding/native-chat-trailing-run'
import { nativeChatTranscriptWorkRuns } from '../../tools/runs/native-chat-transcript-work-runs'
import { nativeChatBotItemNoteClusters } from '../../bot-items/native-chat-bot-item-note-clusters'
import {
  nativeChatAgentRowHasImages,
  nativeChatAgentRowWords
} from '../../messages/rows/native-chat-message-row-words'

import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import {
  nativeChatSideChatForkPoint,
  nativeChatSlotOffersFork,
  type NativeChatSideChatForkPoint
} from '../../messages/actions/native-chat-side-chat-fork-point'
import { markNativeChatResponseActionsHang } from './native-chat-response-actions-hang'
import { nativeChatShownRows } from './native-chat-quiet-turn-rows'
import type { Translate } from '../../../../i18n/use-translate'
import {
  estimatePegolottiSupplierCards,
  nativeChatPegolottiSupplierCards,
  pegolottiSupplierCardAnchor
} from '../../pegolotti/native-chat-pegolotti-supplier-results'

import type {
  NativeChatMessageSlot,
  NativeChatTranscriptSlot
} from './native-chat-transcript-slot-types'

export type {
  NativeChatMessageSlot,
  NativeChatSubagentHeadSlot,
  NativeChatTranscriptSlot
} from './native-chat-transcript-slot-types'

const NO_SUBAGENT_HEADS: readonly NativeChatSubagentHead[] = []

export function buildNativeChatTranscriptSlots(
  input: NativeChatTranscriptSlotsInput,
  t?: Translate
): NativeChatTranscriptSlot[] {
  return buildNativeChatTranscript(input, t).slots
}

/** The transcript's slots and, when asked (`forkOffer`), where a side chat forks. */
export function buildNativeChatTranscript(
  input: NativeChatTranscriptSlotsInput,
  t?: Translate
): {
  slots: NativeChatTranscriptSlot[]
  forkPoint: NativeChatSideChatForkPoint | null
} {
  const {
    imageSources = nativeChatMarkdownImageSources,
    unresolvedRowIds,
    typography,
    turnKeys,
    liveTurnKey,
    receipts,
    turnStatuses,
    turnDiffs,
    openedPullRequests: openedPullRequestsByTurn,
    expandedTurnKeys,
    isWorking,
    lifecycleWorking,
    subagentHeads = NO_SUBAGENT_HEADS,
    liveReasoningId = null,
    forkOffer
  } = input
  const settledTurnKeys = new Set(
    Object.entries(turnStatuses.completedByTurn)
      .filter(([, status]) => status.workedSeconds != null)
      .map(([turnKey]) => turnKey)
  )
  const supplierCards = input.showPegolottiSupplierCards
    ? nativeChatPegolottiSupplierCards(input.messages, turnKeys)
    : undefined
  const { quiet, messages } = nativeChatShownRows(
    input,
    settledTurnKeys,
    imageSources,
    (key) => supplierCards?.has(pegolottiSupplierCardAnchor(key, '')) === true
  )
  // Share row rendering facts with fold selection so answer detection agrees with visible prose.
  const foldRows = messages.map((message, index) =>
    nativeChatTurnFoldRow(message, turnKeys[index], receipts.get(message.id))
  )
  // Liveness follows the turn frontier, not a call’s stale running flag.
  const trailingRunIndex = messages.findLastIndex((message) =>
    nativeChatRowSpeaksOrActs(message, nativeChatRowRendersProse(message), receipts)
  )
  const { foldedRows, foldableTurnKeys } = nativeChatTurnFold({
    rows: foldRows,
    settledTurnKeys,
    expandedTurnKeys
  })
  const bars = nativeChatTurnBarRows(messages, turnKeys)
  const automationTurns = nativeChatAutomationTurnKeys(messages, turnKeys)
  const actingTurns = nativeChatActingTurnKeys(messages, turnKeys)
  // Turn rows can interleave with other prompts; emit one rollup after their last row.
  const lastRowByTurn = new Map<string, number>()
  turnKeys.forEach((turnKey, index) => {
    if (turnKey !== undefined) {
      lastRowByTurn.set(turnKey, index)
    }
  })
  const slots: NativeChatTranscriptSlot[] = []
  let nextHead = 0
  /** Heads whose first row comes before `message`; undefined flushes the rest. */
  const pushHeadsBefore = (message: NativeChatMessage | undefined): void => {
    for (; nextHead < subagentHeads.length; nextHead += 1) {
      const head = subagentHeads[nextHead]!
      if (message !== undefined && compareMessages(head.first.message, message) >= 0) {
        return
      }
      slots.push({
        kind: 'subagent',
        agentId: head.agentId,
        turnKey: head.first.turnKey,
        entry: head.entry,
        estimatedHeight: NATIVE_CHAT_SUBAGENT_HEAD_PX * (typography?.spacingScale ?? 1)
      })
    }
  }
  for (const [index, message] of messages.entries()) {
    if (quiet.rows.has(index)) {
      continue
    }
    pushHeadsBefore(message)
    const turnKey = turnKeys[index]
    const receipt = receipts.get(message.id)
    const bar = turnKey === undefined ? undefined : bars.get(turnKey)
    // A turn's bar draws at its first row, so a message folded into it (a steer) carries none.
    const status =
      turnKey === undefined || bar?.index !== index || quiet.turns.has(turnKey)
        ? undefined
        : turnKey === liveTurnKey
          ? (turnStatuses.active ?? undefined)
          : (turnStatuses.completedByTurn[turnKey] ?? undefined)
    const endsTurn = turnKey !== undefined && lastRowByTurn.get(turnKey) === index
    const turnDiff = endsTurn ? turnDiffs.get(turnKey) : undefined
    const openedPullRequests = endsTurn ? openedPullRequestsByTurn?.get(turnKey) : undefined
    const pegolottiSupplierCards =
      endsTurn || turnKey === undefined
        ? supplierCards?.get(pegolottiSupplierCardAnchor(turnKey, message.id))
        : undefined
    const folded = foldedRows.has(index)
    // Exclude nondrawing folded rows so virtualized estimates cannot leave empty gaps.
    const activeTurnIsWorking = isNativeChatRowInLiveWorkingTurn(
      turnKey,
      liveTurnKey,
      isWorking || lifecycleWorking,
      unresolvedRowIds?.has(message.id)
    )
    const drawsRow =
      receipt !== undefined ||
      (!folded &&
        message.mergedInto === undefined &&
        (isNativeChatOrcaCard(message) || nativeChatRowRendersContent(message.blocks)) &&
        message.id !== liveReasoningId)
    if (
      drawsRow ||
      status !== undefined ||
      turnDiff !== undefined ||
      openedPullRequests !== undefined ||
      pegolottiSupplierCards !== undefined
    ) {
      slots.push({
        kind: 'message',
        message,
        turnKey,
        activeTurnIsWorking,
        trailingRun: index === trailingRunIndex,
        receipt,
        status: status ?? undefined,
        statusAbove: bar?.above === true && status !== undefined,
        folded,
        drawsMessage: drawsRow,
        turnFolds: turnKey !== undefined && foldableTurnKeys.has(turnKey),
        ...(turnKey !== undefined && automationTurns.has(turnKey) && { inAutomationTurn: true }),
        ...(turnKey !== undefined && actingTurns.has(turnKey) && { inActingTurn: true }),
        turnDiff,
        openedPullRequests,
        ...(pegolottiSupplierCards && { pegolottiSupplierCards }),
        estimatedHeight: estimateNativeChatRowHeight(
          nativeChatRowContentMetrics(message, typography),
          {
            hasReceipt: receipt !== undefined,
            hasStatus: status !== undefined,
            hasTurnDiff: turnDiff !== undefined,
            turnDiffFileCount: turnDiff?.files.length,
            hasOpenedPullRequests: (openedPullRequests?.length ?? 0) > 0,
            folded
          },
          typography
        )
      })
    }
  }
  pushHeadsBefore(undefined)
  const drawn = nativeChatBotItemNoteClusters(
    nativeChatTranscriptWorkRuns(slots, typography),
    typography
  )
  // One action holder per turn: its last drawn response with words, else (when folding hid them)
  // its last drawn image response. Tools and thoughts never hold them.
  const lastWordsByTurn = new Map<string, NativeChatMessageSlot>()
  const lastImageByTurn = new Map<string, NativeChatMessageSlot>()
  let newestOffered: NativeChatMessageSlot | undefined
  for (const slot of drawn) {
    if (slot.kind !== 'message') {
      continue
    }
    if (slot.pegolottiSupplierCards) {
      slot.estimatedHeight +=
        estimatePegolottiSupplierCards(slot.pegolottiSupplierCards) *
        (typography?.spacingScale ?? 1)
    }
    if (forkOffer && nativeChatSlotOffersFork(slot, forkOffer)) {
      newestOffered = slot
    }
    if (slot.turnKey === undefined) {
      continue
    }
    slot.endsResponse = false
    if (!slot.drawsMessage || slot.message.role !== 'assistant') {
      continue
    }
    if (
      !slot.message.blocks.some(isImageOperation) &&
      nativeChatAgentRowWords(slot.message, t).length > 0
    ) {
      lastWordsByTurn.set(slot.turnKey, slot)
    } else if (nativeChatAgentRowHasImages(slot.message, t)) {
      lastImageByTurn.set(slot.turnKey, slot)
    }
  }
  for (const slot of lastWordsByTurn.values()) {
    slot.endsResponse = true
  }
  for (const [turnKey, slot] of lastImageByTurn) {
    if (!lastWordsByTurn.has(turnKey)) {
      slot.endsResponse = true
    }
  }
  const latestResponse = drawn.findLast(
    (slot) =>
      slot.kind === 'message' &&
      slot.drawsMessage &&
      !slot.receipt &&
      slot.message.role === 'assistant' &&
      (slot.endsResponse === true ||
        (slot.endsResponse === undefined && nativeChatAgentRowWords(slot.message, t).length > 0))
  )
  if (latestResponse?.kind === 'message') {
    latestResponse.latestResponse = true
  }
  for (let index = 0; index < drawn.length - 1; index += 1) {
    const slot = drawn[index]!
    const next = drawn[index + 1]!
    if (
      slot.kind === 'message' &&
      next.kind === 'message' &&
      slot.turnKey !== undefined &&
      next.turnKey === slot.turnKey &&
      // The agent's own next step, not a notice or task row that trails its answer.
      (next.message.role === 'assistant' || next.message.role === 'reasoning') &&
      next.drawsMessage
    ) {
      slot.continuesTurn = true
    }
  }
  markNativeChatResponseActionsHang(drawn, typography)
  return {
    slots: drawn,
    forkPoint: forkOffer
      ? nativeChatSideChatForkPoint(newestOffered, isWorking || lifecycleWorking)
      : null
  }
}
