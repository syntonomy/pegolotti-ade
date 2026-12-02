import { useContext, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { openPegolottiAssistantChat } from '@/lib/pegolotti-assistant-chat'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { PegolottiChatDraft } from '../../../../shared/pegolotti-chat-draft'
import type { PegolottiBusinessAssistantRole } from '../../../../shared/pegolotti-business-modules'
import { PegolottiBusinessWorkspace } from './pegolotti-business-workspace'
import { PegolottiChatButton } from './PegolottiChatButton'

export function PegolottiAgentButton({
  name,
  prepare,
  draft,
  role,
  iconOnly,
  onOpened
}: {
  name: string
  prepare: () => Promise<Bot | { bot: Bot; draft: string | PegolottiChatDraft }>
  draft?: string | PegolottiChatDraft
  role?: PegolottiBusinessAssistantRole
  iconOnly?: boolean
  onOpened: () => void
}): React.JSX.Element | null {
  const [opening, setOpening] = useState(false)
  const inFlight = useRef(false)
  const mounted = useMountedRef()
  const workspace = useContext(PegolottiBusinessWorkspace)
  const toggle = Boolean(role && workspace && !iconOnly && !draft)
  const current = toggle && role === workspace?.assistantRole

  async function open(): Promise<void> {
    const profileId = useAppStore.getState().activeOrcaProfileId
    const isCurrent = () => {
      const state = useAppStore.getState()
      return (
        mounted.current && !state.orcaProfileSwitching && state.activeOrcaProfileId === profileId
      )
    }
    if (inFlight.current || !isCurrent()) {
      return
    }
    inFlight.current = true
    setOpening(true)
    try {
      const prepared = await prepare()
      if (!isCurrent()) {
        return
      }
      const contextual = 'bot' in prepared
      const bot = contextual ? prepared.bot : prepared
      const chatDraft = contextual ? prepared.draft : draft
      if (
        !(await openPegolottiAssistantChat(bot, chatDraft, {
          resumeConversation: Boolean(role),
          separateDraft: Boolean(chatDraft)
        }))
      ) {
        throw new Error('Conversation indisponible')
      }
      if (isCurrent()) {
        onOpened()
      }
    } catch {
      if (isCurrent()) {
        toast.error(`Impossible d’ouvrir la conversation · ${name}`)
      }
    } finally {
      inFlight.current = false
      if (mounted.current) {
        setOpening(false)
      }
    }
  }

  return workspace?.inMainAssistant ? null : (
    <PegolottiChatButton
      label={name}
      showLabel={!iconOnly}
      expanded={toggle ? current && workspace?.assistantOpen : undefined}
      pending={opening}
      onClick={() => {
        if (current && workspace) {
          if (workspace.assistantOpen) {
            workspace.closeAssistant()
          } else {
            workspace.reopenAssistant()
          }
        } else {
          void open()
        }
      }}
    />
  )
}
