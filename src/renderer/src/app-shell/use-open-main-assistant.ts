import { useCallback, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'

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
      try {
        const [{ openPegolottiAssistantChat }, bot] = await Promise.all([
          import('../lib/pegolotti-assistant-chat'),
          api.prepareMainAssistant()
        ])
        if (!isCurrent()) {
          return
        }
        if (!(await openPegolottiAssistantChat(bot, draft, { resumeConversation: !draft }))) {
          throw new Error('Conversation indisponible')
        }
      } catch {
        if (isCurrent()) {
          toast.error('La conversation n’a pas pu s’ouvrir. Réessaie.')
        }
      } finally {
        if (request === assistantRequest.current) {
          setAssistantOpening(false)
        }
      }
    })()
  }, [])
  return { openAssistant, assistantOpening }
}
