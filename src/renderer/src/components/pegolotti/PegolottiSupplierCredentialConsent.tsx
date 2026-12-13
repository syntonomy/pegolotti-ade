import { useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiSupplierCredentialConsentState } from '../../../../shared/pegolotti-supplier-credentials'
import { SettingsSwitchRow } from '../settings/form-controls/SettingsFormControls'
import { finishPegolottiAction } from './pegolotti-action-lifecycle'

/** The profile's one answer about remembering supplier sign-ins; shown only with the system keychain. */
export function PegolottiSupplierCredentialConsent(): React.JSX.Element | null {
  const t = useTranslate()
  const api = window.api?.pegolotti?.supplierCredentials
  const [state, setState] = useState<PegolottiSupplierCredentialConsentState | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    void api?.consent().then(
      (next) => active && setState(next),
      () => active && setState(null)
    )
    return () => {
      active = false
    }
  }, [api])
  if (!api || state?.vault !== 'available') {
    return null
  }
  const credentials = api
  const granted = state.consent === 'granted'

  async function save(next: boolean): Promise<void> {
    setSaving(true)
    setFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          setState(await credentials.setConsent(next))
        } catch {
          setFailed(true)
        }
      },
      () => setSaving(false)
    )
  }

  return (
    <section className="space-y-1 rounded-lg border border-border p-4">
      <SettingsSwitchRow
        label={t('pegolotti.setup.supplierCredentialsTitle', 'Automatic supplier reconnection')}
        description={t(
          'pegolotti.setup.supplierCredentialsDescription',
          'Keep the credentials you type in supplier portals in the keychain of this computer. You can turn this off at any time.'
        )}
        checked={granted}
        disabled={saving}
        onChange={() => void save(!granted)}
      />
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {t(
            'pegolotti.supplierCredentials.offer.failed',
            'This choice could not be saved. Try again.'
          )}
        </p>
      )}
    </section>
  )
}
