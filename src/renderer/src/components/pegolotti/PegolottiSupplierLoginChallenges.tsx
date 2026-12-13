import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import {
  allowsSupplierLoginChallenges,
  withSupplierLoginChallenges
} from '../../../../shared/pegolotti-supplier-login-challenges'
import { SettingsSwitchRow } from '../settings/form-controls/SettingsFormControls'

/** Per-supplier choice to load known anti-bot challenges in its login window; the owner solves them. */
export function PegolottiSupplierLoginChallenges({
  supplierId
}: {
  supplierId: PegolottiLiveSupplierId
}): React.JSX.Element {
  const t = useTranslate()
  const settings = useAppStore((state) => state.settings)
  const updateSettings = useAppStore((state) => state.updateSettingsOrThrow)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const allowed = allowsSupplierLoginChallenges(settings, supplierId)

  function save(next: boolean): void {
    setSaving(true)
    setFailed(false)
    void updateSettings({
      pegolottiSupplierLoginChallengesOff: withSupplierLoginChallenges(settings, supplierId, next)
    })
      .catch(() => setFailed(true))
      .then(() => setSaving(false))
  }

  return (
    <section className="space-y-1">
      <SettingsSwitchRow
        label={t('pegolotti.supplierLoginChallenges.label', 'Allow anti-bot checks at sign-in')}
        description={t(
          'pegolotti.supplierLoginChallenges.description',
          'The supplier login window may show a reCAPTCHA, hCaptcha or Cloudflare Turnstile check. You complete it yourself; Pegolotti never solves it and does not open Google sign-in. Automatic reconnection stops and alerts you when a check appears.'
        )}
        checked={allowed}
        disabled={saving}
        onChange={() => save(!allowed)}
      />
      {failed && (
        <p role="alert" className="text-sm">
          {t(
            'pegolotti.supplierLoginChallenges.saveError',
            'This choice could not be saved. Try again.'
          )}
        </p>
      )}
    </section>
  )
}
