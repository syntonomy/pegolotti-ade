import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useState } from 'react'
import { toast } from 'sonner'
import { usePegolottiConversationsMode } from '@/app-shell/use-pegolotti-conversations-mode'
import { usePegolottiExpertMode } from '@/app-shell/use-pegolotti-expert-mode'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { matchesSettingsSearch } from '../search/settings-search'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import {
  getPegolottiConversationsSearchEntry,
  getPegolottiExpertModeSearchEntry
} from './general-search'

export function PegolottiExpertModeSetting({ query }: { query: string }): React.JSX.Element | null {
  const t = useTranslate()
  const { isPegolotti, expertMode, setExpertMode } = usePegolottiExpertMode()
  const [saving, setSaving] = useState(false)
  const { conversations, setConversations } = usePegolottiConversationsMode()
  const entry = getPegolottiExpertModeSearchEntry()
  const conversationsEntry = getPegolottiConversationsSearchEntry()
  const showExpert = matchesSettingsSearch(query, entry)
  const showConversations = matchesSettingsSearch(query, conversationsEntry)
  if (!isPegolotti || (!showExpert && !showConversations)) {
    return null
  }

  async function save(apply: () => Promise<void>, error: string): Promise<void> {
    setSaving(true)
    await finishPegolottiAction(
      async () => {
        try {
          await apply()
        } catch {
          toast.error(error)
        }
      },
      () => {
        setSaving(false)
      }
    )
  }

  return (
    <SettingsGroup title={t('settings.pegolotti.experience', 'Pegolotti')}>
      {showExpert ? (
        <SettingsSwitchRow
          label={entry.title}
          description={entry.description}
          checked={expertMode}
          disabled={saving}
          onChange={() =>
            void save(
              () => setExpertMode(!expertMode),
              t('settings.pegolotti.expertMode.saveError', 'Could not save expert mode.')
            )
          }
        />
      ) : null}
      {showConversations ? (
        <SettingsSwitchRow
          label={conversationsEntry.title}
          description={conversationsEntry.description}
          checked={conversations}
          disabled={saving}
          onChange={() =>
            void save(
              () => setConversations(!conversations),
              t(
                'settings.pegolotti.conversations.saveError',
                'Could not save the conversations interface.'
              )
            )
          }
        />
      ) : null}
    </SettingsGroup>
  )
}
