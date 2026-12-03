import {
  finishPegolottiAction,
  failPegolottiAction
} from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useCallback, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'

export function useOpenMainAssistant() {
  const [assistantOpening, setAssistantOpening] = useState(false)
  const assistantRequest = useRef(0)
  const openAssistant = useCallback((draft?: string): void => {
    const api = window.api?.pegolotti
    const profileId = useAppStore.getState().activeOrcaProfileId
    if (!api?.prepareMainAssistant || !profileId) {
      return
    }
    const request = ++assistantRequest.current
    const isCurrent = () => {
      const state = useAppStore.getState()
      return (
        request === assistantRequest.current &&
        state.activeOrcaProfileId === profileId &&
        !state.orcaProfileSwitching
      )
    }
    setAssistantOpening(true)
    void (async () => {
      return await finishPegolottiAction(
        async () => {
          try {
            const [{ openPegolottiAssistantChat }, bot] = await Promise.all([
              loadAssistantChat(),
              api.prepareMainAssistant()
            ])
            if (!isCurrent()) {
              return
            }
            if (!(await openPegolottiAssistantChat(bot, draft, { resumeConversation: !draft }))) {
              failPegolottiAction('Conversation indisponible')
            }
          } catch {
            if (isCurrent()) {
              toast.error(
                translate(
                  'pegolotti.assistants.b34f61e5f1b2',
                  'The conversation could not be opened. Try again.'
                )
              )
            }
          }
        },
        () => {
          if (request === assistantRequest.current) {
            setAssistantOpening(false)
          }
        }
      )
    })()
  }, [])
  return { openAssistant, assistantOpening }
}

function loadAssistantChat() {
  return import('../lib/pegolotti-assistant-chat')
}
