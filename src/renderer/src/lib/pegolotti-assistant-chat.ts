import type { Bot } from '../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { PegolottiChatDraft } from '../../../shared/pegolotti-chat-draft'
import { installManagedRuntime } from '@/runtime/hosts/installation/managed-runtime-install-status'
import { useAppStore } from '@/store'
import { openBotHomeTab } from './bot-catalog'

export async function openPegolottiAssistantChat(
  bot: Bot,
  draft?: string | PegolottiChatDraft,
  { resumeConversation = false, separateDraft = false } = {}
): Promise<boolean> {
  const api = window.api.pegolotti
  const profileId = useAppStore.getState().activeOrcaProfileId
  if (
    api?.codexReadiness &&
    !bot.paused &&
    bot.agent === 'codex' &&
    bot.hostId === LOCAL_EXECUTION_HOST_ID
  ) {
    void api
      .codexReadiness()
      .then(async ({ runtime }) => {
        if (runtime.state === 'missing' || runtime.state === 'incompatible') {
          await installManagedRuntime({
            target: { kind: 'local' },
            runtimeId: null,
            agent: 'codex'
          })
        }
      })
      .catch(() => {
        // The native chat install slot owns progress, retry, and sign-in.
      })
  }
  return openBotHomeTab(
    bot,
    {
      draft: typeof draft === 'string' ? draft : draft?.text,
      deduplicateDraft: true,
      requireChat: true,
      resumeConversation: resumeConversation && draft === undefined,
      separateDraft
    },
    typeof draft === 'object'
      ? async (sessionId) => {
          const currentProfile = () => useAppStore.getState().activeOrcaProfileId === profileId
          if (!profileId || !api?.registerChatDraft || !currentProfile()) {
            throw new Error('La fiche ou la conversation a changé.')
          }
          await api.registerChatDraft({ profileId, botId: bot.id, sessionId, draft })
          if (!currentProfile()) {
            throw new Error('Le profil a changé.')
          }
        }
      : undefined
  )
}
