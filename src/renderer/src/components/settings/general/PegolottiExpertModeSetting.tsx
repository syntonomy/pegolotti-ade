import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useState } from 'react'
import { toast } from 'sonner'
import { usePegolottiExpertMode } from '@/app-shell/use-pegolotti-expert-mode'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { matchesSettingsSearch } from '../search/settings-search'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { getPegolottiExpertModeSearchEntry } from './general-search'

export function PegolottiExpertModeSetting({ query }: { query: string }): React.JSX.Element | null {
  const t = useTranslate()
  const { isPegolotti, expertMode, setExpertMode } = usePegolottiExpertMode()
  const [saving, setSaving] = useState(false)
  const entry = getPegolottiExpertModeSearchEntry()
  if (!isPegolotti || !matchesSettingsSearch(query, entry)) {
    return null
  }

  async function save(enabled: boolean): Promise<void> {
    setSaving(true)
    await finishPegolottiAction(
      async () => {
        try {
          await setExpertMode(enabled)
        } catch {
          toast.error(t('settings.pegolotti.expertMode.saveError', 'Could not save expert mode.'))
        }
      },
      () => {
        setSaving(false)
      }
    )
  }

  return (
    <SettingsGroup title={t('settings.pegolotti.experience', 'Pegolotti')}>
      <SettingsSwitchRow
        label={entry.title}
        description={entry.description}
        checked={expertMode}
        disabled={saving}
        onChange={() => void save(!expertMode)}
      />
    </SettingsGroup>
  )
}
