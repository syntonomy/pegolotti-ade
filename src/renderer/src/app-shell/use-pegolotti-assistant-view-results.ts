import { useEffect } from 'react'
import { getStructuredAgentSessionReadOwner } from '@/components/native-chat/session/structured/read/structured-agent-session-read-owner'
import { selectFocusedChatTab } from '@/lib/focused-chat-workers'
import {
  structuredAgentSessionOwnerForTab,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store'
import { latestStructuredAgentSessionTurn } from '../../../shared/agent-session/view/structured-agent-session-live-turn'
import { pegolottiAssistantTurnView } from './pegolotti-assistant-turn-view'
import { requestPegolottiNavigation } from './pegolotti-navigation-intent'

export function usePegolottiAssistantViewResults(
  profileId: string | null,
  hostId: string | undefined,
  sessionId: string | undefined
): void {
  useEffect(() => {
    const target = structuredAgentSessionTargetForHost(hostId)
    if (!profileId || !sessionId || !target) {
      return
    }
    const owner = getStructuredAgentSessionReadOwner(sessionId, target)
    let observed: { epoch: string; sequence: number } | null = null
    let revisions = new Map<string, number>()
    let pendingView: { turnItemId: string; itemId: string } | null = null
    const update = () => {
      const { current, state } = owner.getSnapshot()
      const profile = useAppStore.getState()
      const tab = selectFocusedChatTab(profile, profile.activeWorktreeId)
      if (
        !current ||
        !state.cursor ||
        profile.orcaProfileSwitching ||
        profile.activeOrcaProfileId !== profileId ||
        tab?.entityId !== sessionId ||
        structuredAgentSessionOwnerForTab(profile, tab) !== hostId
      ) {
        return
      }
      const previous = observed
      observed = state.cursor
      const previousRevisions = revisions
      revisions = new Map(state.items.map(({ itemId, revision }) => [itemId, revision]))
      if (!previous || previous.epoch !== observed.epoch) {
        pendingView = null
        return
      }
      const turn =
        state.latestTurn === undefined
          ? latestStructuredAgentSessionTurn(state.items)
          : state.latestTurn
      const candidate = turn && pegolottiAssistantTurnView(state.items, turn.itemId, profileId)
      if (!candidate || !turn) {
        pendingView = null
        return
      }
      const { item, view, explicit } = candidate.request
      const lastRevision = previousRevisions.get(item.itemId)
      const arrived =
        lastRevision === undefined
          ? item.sequence > previous.sequence
          : lastRevision !== item.revision
      if (explicit) {
        pendingView = null
        if (arrived) {
          requestPegolottiNavigation(view)
        }
        return
      }
      if (arrived) {
        pendingView = { turnItemId: turn.itemId, itemId: item.itemId }
      }
      if (pendingView?.turnItemId !== turn.itemId || pendingView.itemId !== item.itemId) {
        pendingView = null
        return
      }
      if (turn.turn.state !== 'running') {
        pendingView = null
        if (turn.turn.state === 'completed' && !candidate.hasWidget) {
          requestPegolottiNavigation(view)
        }
      }
    }
    const unsubscribe = owner.subscribe(update)
    update()
    return unsubscribe
  }, [hostId, profileId, sessionId])
}
