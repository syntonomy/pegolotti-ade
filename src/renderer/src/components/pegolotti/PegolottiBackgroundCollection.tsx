import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import desktopProduct from '../../../../shared/distribution/desktop-product'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import {
  canKeepCollectingWhenClosed,
  keepsCollectingWhenClosed
} from '../../../../shared/pegolotti-background-collection'
import { SettingsSwitchRow } from '../settings/form-controls/SettingsFormControls'
import { finishPegolottiAction } from './pegolotti-action-lifecycle'
import { usePegolottiOpenAtLogin } from './use-pegolotti-open-at-login'

/** Owner choices that let scheduled supplier collections run without the window open. */
export function PegolottiBackgroundCollection() {
  const t = useTranslate()
  const keepCollecting = useAppStore((state) => keepsCollectingWhenClosed(state.settings))
  const updateSettings = useAppStore((state) => state.updateSettingsOrThrow)
  const [savingKeep, setSavingKeep] = useState(false)
  const [keepFailed, setKeepFailed] = useState(false)
  const login = usePegolottiOpenAtLogin()
  const appName = desktopProduct.displayName

  async function saveKeepCollecting(enabled: boolean): Promise<void> {
    setSavingKeep(true)
    setKeepFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          await updateSettings({ pegolottiKeepCollectingWhenClosed: enabled })
        } catch {
          setKeepFailed(true)
        }
      },
      () => {
        setSavingKeep(false)
      }
    )
  }

  const showKeep = canKeepCollectingWhenClosed(getShortcutPlatform())
  const showLogin = login.status !== null && login.status !== 'unsupported'
  return (
    <div className="space-y-1">
      {showKeep && (
        <SettingsSwitchRow
          label={t(
            'pegolotti.backgroundCollection.keepLabel',
            'Keep collecting when the window is closed'
          )}
          description={t(
            'pegolotti.backgroundCollection.keepDescription',
            '{{appName}} keeps running after you close its window, so scheduled supplier collections still happen. When off, closing the last window quits {{appName}}.',
            { appName }
          )}
          checked={keepCollecting}
          disabled={savingKeep}
          onChange={() => void saveKeepCollecting(!keepCollecting)}
        />
      )}
      {showLogin && (
        <SettingsSwitchRow
          label={t(
            'pegolotti.backgroundCollection.loginLabel',
            'Open {{appName}} when you sign in',
            {
              appName
            }
          )}
          description={t(
            'pegolotti.backgroundCollection.loginDescription',
            '{{appName}} opens when you sign in to this computer, so daily collections happen without you opening it.',
            { appName }
          )}
          checked={login.status === 'enabled' || login.status === 'requires-approval'}
          disabled={login.saving}
          onChange={() => void login.setEnabled(login.status === 'disabled')}
        />
      )}
      {login.status === 'requires-approval' && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <p className="text-muted-foreground">
            {t(
              'pegolotti.backgroundCollection.loginApproval',
              'macOS is waiting for your approval. In Login Items, turn on {{appName}}, then return here.',
              { appName }
            )}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={login.openLoginItems}>
            {t('pegolotti.backgroundCollection.openLoginItems', 'Open Login Items')}
          </Button>
        </div>
      )}
      {(keepFailed || login.failed) && (
        <p role="alert" className="text-sm">
          {t(
            'pegolotti.backgroundCollection.saveError',
            'This choice could not be saved. Try again.'
          )}
        </p>
      )}
    </div>
  )
}
